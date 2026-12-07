#!/usr/bin/env node
/**
 * 自动推进触发判定回归（事件驱动 + 打开时补跑）。
 *
 * 核心：把「什么时候跑」和「跑什么」分开，避免无人值守地烧 token。
 */
import assert from 'node:assert/strict'

import {
  DEFAULT_COOLDOWN_MS,
  DEFAULT_MAX_DISPATCH_PER_DAY,
  dayKey,
  defaultAutoflowState,
  evaluateTick,
  normalizeAutoflowState,
  recordTick,
} from '../lib/v4/trigger.mjs'

const NOW = Date.parse('2026-01-02T10:00:00.000Z')
const deterministicStep = { kind: 'refresh-context', tier: 'deterministic' }
const modelStep = { kind: 'dispatch-branch', tier: 'model' }
const humanStep = { kind: 'await-confirm', tier: 'human' }

const planOf = (...steps) => ({ steps, next: steps[0] || null })

/* --------------------------- 1. 模式决定一切 --------------------------- */

assert.equal(
  evaluateTick({ mode: 'observe', plan: planOf(deterministicStep), now: NOW }).run,
  false,
  '观察模式不得执行',
)
assert.equal(evaluateTick({ mode: 'off', plan: planOf(deterministicStep), now: NOW }).run, false, '关闭模式不得执行')
assert.match(
  evaluateTick({ mode: 'observe', plan: planOf(deterministicStep), now: NOW }).reason,
  /观察模式/,
  '必须说明为什么没跑',
)

const autoRun = evaluateTick({ mode: 'auto', plan: planOf(deterministicStep), now: NOW })
assert.equal(autoRun.run, true, 'auto 模式有确定性步骤就应执行')
assert.equal(autoRun.dispatch, false, '没有模型步骤时不派发')

/* ------------------------- 2. 有确认项就先让人处理 ------------------------- */

const waiting = evaluateTick({ mode: 'auto', plan: planOf(humanStep, modelStep), now: NOW })
assert.equal(waiting.run, false, '有确认项时必须暂停自动推进（不能越堆越多）')
assert.equal(waiting.dispatch, false)
assert.match(waiting.reason, /等待研究者确认/)

/* --------------------------- 3. 冷却 --------------------------- */

const recently = { lastRunAt: NOW - 60 * 1000, day: '2026-01-02', dispatched: 0 }
const cooling = evaluateTick({ mode: 'auto', plan: planOf(deterministicStep), state: recently, now: NOW })
assert.equal(cooling.run, false, '冷却期内不得重复跑')
assert.match(cooling.reason, /冷却中/)

const afterCooldown = evaluateTick({
  mode: 'auto',
  plan: planOf(deterministicStep),
  state: { lastRunAt: NOW - DEFAULT_COOLDOWN_MS - 1000, day: '2026-01-02', dispatched: 0 },
  now: NOW,
})
assert.equal(afterCooldown.run, true, '冷却结束后可以再跑')

/* ------------------------- 4. 每日派发上限 ------------------------- */

const modelPlan = planOf(modelStep, modelStep, modelStep)
const withBudget = evaluateTick({
  mode: 'auto',
  plan: modelPlan,
  state: { lastRunAt: 0, day: dayKey(NOW), dispatched: 0 },
  now: NOW,
  maxDispatchPerDay: 2,
})
assert.equal(withBudget.run, true)
assert.equal(withBudget.willDispatch, 2, '一次最多按上限派发')
assert.equal(withBudget.dispatch, true)

const outOfBudget = evaluateTick({
  mode: 'auto',
  plan: modelPlan,
  state: { lastRunAt: 0, day: dayKey(NOW), dispatched: DEFAULT_MAX_DISPATCH_PER_DAY },
  now: NOW,
})
assert.equal(outOfBudget.run, true, '确定性步骤仍可执行')
assert.equal(outOfBudget.willDispatch, 0, '当日派发预算用尽后不再派发')
assert.equal(outOfBudget.dispatch, false)

// 跨天重置
const yesterday = { lastRunAt: 0, day: '2026-01-01', dispatched: 99 }
const reset = evaluateTick({ mode: 'auto', plan: modelPlan, state: yesterday, now: NOW, maxDispatchPerDay: 2 })
assert.equal(reset.willDispatch, 2, '跨天后派发计数必须重置')

/* --------------------------- 5. 无活可干 --------------------------- */

const idle = evaluateTick({ mode: 'auto', plan: planOf(), now: NOW })
assert.equal(idle.run, false)
assert.match(idle.reason, /没有待处理的步骤/)

/* --------------------------- 6. 状态归一化与记录 --------------------------- */

assert.deepEqual(normalizeAutoflowState(null), defaultAutoflowState())
assert.deepEqual(
  normalizeAutoflowState({ lastRunAt: 'x', day: 123, dispatched: -5 }),
  { lastRunAt: 0, day: '', dispatched: 0 },
  '脏数据必须回落安全值',
)

const nextState = recordTick(
  { lastRunAt: 0, day: dayKey(NOW), dispatched: 1 },
  { dispatched: [{ runId: 'a' }, { runId: 'b' }] },
  NOW,
)
assert.equal(nextState.lastRunAt, NOW, '必须记录上次运行时间（供冷却判定）')
assert.equal(nextState.dispatched, 3, '当日派发计数必须累加')
assert.equal(nextState.day, dayKey(NOW))

// 跨天记录：计数从 0 开始重新累加
const crossDay = recordTick({ lastRunAt: 0, day: '2020-01-01', dispatched: 50 }, { dispatched: [{}] }, NOW)
assert.equal(crossDay.dispatched, 1, '跨天时不得继承昨日计数')

console.log(
  'Trigger checks passed: mode gate, confirm-first pause, cooldown, per-day dispatch budget with day rollover, idle detection, state normalization.',
)
