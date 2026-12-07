#!/usr/bin/env node
/**
 * 自动编排回归（「除了确认以外都自动」）。
 *
 * 覆盖：
 *   1. 有确认项 → 立即停下问人，不再继续堆工作；
 *   2. 上下文过期 / 成稿缺失 → 确定性步骤，可自动执行；
 *   3. 分支无产出 → 模型步骤，标记为 model 档（不当作可以静默跑）；
 *   4. 执行器只跑确定性步骤，尊重 limit，失败要如实记录；
 *   5. 人的步骤永远不会被自动执行。
 */
import assert from 'node:assert/strict'

import {
  STEP_AWAIT_CONFIRM,
  STEP_DISPATCH_BRANCH,
  STEP_IDLE,
  STEP_REBUILD_SPINE,
  STEP_REFRESH_CONTEXT,
  TIER_DETERMINISTIC,
  TIER_HUMAN,
  TIER_MODEL,
  executeAutoflow,
  executeModelSteps,
  isAutoExecutable,
  planAutoflow,
  requiresHuman,
} from '../lib/v4/autoflow.mjs'

/* ------------------------- 1. 有确认项就先问人 ------------------------- */

const withPending = planAutoflow({
  pending: [{ path: 'modules/M20/handoffs/HANDOFF-a-v1.md', module: 'M20', branch: 'B1' }],
  staleContexts: [{ key: 'M20/B2', module: 'M20', branch: 'B2' }],
  stages: [{ id: 's1', stageId: 's1', hasDraft: false, status: 'current' }],
  branches: [{ id: 'B3', module: 'M20', status: 'EMPTY' }],
})
assert.equal(withPending.steps.length, 1, '有确认项时只应给出一个「等确认」步骤')
assert.equal(withPending.steps[0].kind, STEP_AWAIT_CONFIRM)
assert.equal(withPending.steps[0].tier, TIER_HUMAN, '确认必须是人档')
assert.match(withPending.steps[0].question, /等待你确认/, '必须给出一个具体问题')
assert.equal(requiresHuman(withPending.steps[0]), true)
assert.equal(isAutoExecutable(withPending.steps[0]), false, '人的步骤绝不能被自动执行')
assert.deepEqual(withPending.next, withPending.steps[0])

/* ------------------------- 2. 确定性步骤可自动 ------------------------- */

const auto = planAutoflow({
  pending: [],
  staleContexts: [{ key: 'M20/B2', module: 'M20', branch: 'B2', reason: '上游更新' }],
  stages: [{ id: 's1', stageId: 's1', hasDraft: false, status: 'current' }],
  branches: [],
})
assert.deepEqual(
  auto.steps.map((step) => step.kind),
  [STEP_REFRESH_CONTEXT, STEP_REBUILD_SPINE],
  '过期上下文应排在成稿重建之前',
)
for (const step of auto.steps) {
  assert.equal(step.tier, TIER_DETERMINISTIC, `${step.kind} 应是确定性档`)
  assert.equal(isAutoExecutable(step), true, `${step.kind} 应可自动执行`)
  assert.equal(requiresHuman(step), false)
}

/* ------------------------- 3. 模型步骤单独归档 ------------------------- */

const modelStep = planAutoflow({
  pending: [],
  staleContexts: [],
  stages: [],
  branches: [{ id: 'B9', module: 'M40', status: 'EMPTY' }],
})
assert.equal(modelStep.steps.length, 1)
assert.equal(modelStep.steps[0].kind, STEP_DISPATCH_BRANCH)
assert.equal(modelStep.steps[0].tier, TIER_MODEL, '派发执行是模型档（会花 token）')
assert.equal(isAutoExecutable(modelStep.steps[0]), false, '模型步骤不由确定性执行器直接跑')

// 已有交接的分支不再派发首轮
const already = planAutoflow({
  pending: [],
  staleContexts: [],
  stages: [],
  branches: [{ id: 'B9', module: 'M40', status: 'EMPTY', stream: 'linked' }],
})
assert.equal(already.next.kind, STEP_IDLE, '分支已有交接时不应重复派发')

/* ------------------------- 4. 空计划 ------------------------- */

const idle = planAutoflow({ pending: [], staleContexts: [], stages: [], branches: [] })
assert.equal(idle.steps.length, 0)
assert.equal(idle.next.kind, STEP_IDLE)
assert.equal(isAutoExecutable(idle.next), false, 'idle 不算可执行步骤')

/* ------------------------- 5. 执行器 ------------------------- */

{
  const ran = []
  const result = await executeAutoflow({
    steps: auto.steps,
    runDeterministic: async (step) => {
      ran.push(step.kind)
      return true
    },
  })
  assert.deepEqual(ran, [STEP_REFRESH_CONTEXT, STEP_REBUILD_SPINE], '应依次执行确定性步骤')
  assert.equal(result.executed.length, 2)
  assert.equal(result.failed.length, 0)
  assert.equal(result.deferred.length, 0)
}

{
  // 模型/人的步骤必须 defer，不能被执行
  const ran = []
  const result = await executeAutoflow({
    steps: [withPending.steps[0], ...modelStep.steps],
    runDeterministic: async (step) => {
      ran.push(step.kind)
      return true
    },
  })
  assert.deepEqual(ran, [], '人的步骤与模型步骤都不得由确定性执行器执行')
  assert.equal(result.deferred.length, 2)
}

{
  // limit 生效：最多执行 N 步，其余 deferred
  const many = planAutoflow({
    pending: [],
    staleContexts: Array.from({ length: 5 }, (_, i) => ({ key: `M20/B${i}`, module: 'M20', branch: `B${i}` })),
    stages: [],
    branches: [],
  })
  const result = await executeAutoflow({
    steps: many.steps,
    limit: 2,
    runDeterministic: async () => true,
  })
  assert.equal(result.executed.length, 2, 'limit 必须生效')
  assert.equal(result.deferred.length, 3, '超出上限的步骤应留到下一轮')
}

{
  // 失败如实记录，不冒充成功
  const result = await executeAutoflow({
    steps: auto.steps,
    limit: 1,
    runDeterministic: async () => {
      throw new Error('dag 失败')
    },
  })
  assert.equal(result.executed.length, 0)
  assert.equal(result.failed.length, 1)
  assert.match(result.failed[0].error, /dag 失败/, '必须带回真实错误')
}

{
  // 执行器抛错不影响后续步骤
  const result = await executeAutoflow({
    steps: auto.steps,
    runDeterministic: async (step) => {
      if (step.kind === STEP_REFRESH_CONTEXT) throw new Error('boom')
      return true
    },
  })
  assert.equal(result.failed.length, 1)
  assert.equal(result.executed.length, 1, '前一步失败不应阻断后续确定性步骤')
}

/* ------------------------- 6. 模型档派发执行器 ------------------------- */

{
  const ran = []
  const result = await executeModelSteps({
    steps: [...auto.steps, ...modelStep.steps, withPending.steps[0]],
    runModel: async (step) => {
      ran.push(step.kind)
      return { id: 'br-1', status: 'running' }
    },
  })
  assert.deepEqual(ran, [STEP_DISPATCH_BRANCH], '只派发模型档，确定性步骤与人档都不进模型执行器')
  assert.equal(result.dispatched.length, 1)
  assert.equal(result.dispatched[0].runId, 'br-1', '必须回传可跟踪的运行 id')
  assert.equal(result.deferred.length, 3, '2 个确定性步骤 + 1 个人档步骤都应 deferred')
  assert.equal(result.failed.length, 0)
}

{
  // 派发即失败（例如无会话服务）：如实计入 failed，不冒充已派发
  const result = await executeModelSteps({
    steps: modelStep.steps,
    runModel: async () => ({ id: 'br-x', status: 'failed', error: '宿主未提供会话控制服务' }),
  })
  assert.equal(result.dispatched.length, 0, '失败的运行不得算已派发')
  assert.equal(result.failed.length, 1)
  assert.match(result.failed[0].error, /会话控制服务/, '必须带回真实原因')
}

{
  // 没有运行 id 也不许冒充成功
  const result = await executeModelSteps({ steps: modelStep.steps, runModel: async () => null })
  assert.equal(result.dispatched.length, 0)
  assert.equal(result.failed.length, 1)
}

{
  // 派发数量受 limit 限制
  const many = planAutoflow({
    pending: [],
    staleContexts: [],
    stages: [],
    branches: Array.from({ length: 4 }, (_, i) => ({ id: `B${i}`, module: 'M40', status: 'EMPTY' })),
  })
  const result = await executeModelSteps({
    steps: many.steps,
    limit: 2,
    runModel: async () => ({ id: 'br', status: 'running' }),
  })
  assert.equal(result.dispatched.length, 2, 'limit 必须生效，避免一次开太多会话')
  assert.equal(result.deferred.length, 2)
}

console.log(
  'Autoflow checks passed: confirm-first ordering, deterministic/model/human tiers, human steps never auto-executed, limit and honest failure reporting.',
)
