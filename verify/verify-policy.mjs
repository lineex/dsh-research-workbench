#!/usr/bin/env node
/**
 * 授权与准入回归（参考 dsh-superagent-prototype 的 Eval / Mandate / Report）。
 *
 * 覆盖：
 *   1. 强度判定是确定性的：模型不能把「AI 推断」说成「用户明确要求」；
 *   2. 默认 observe：推断性工作只记录不执行；
 *   3. inferred 必须命中规则，否则忽略；
 *   4. 授权记录不可变、恢复前要重新校验（规则被删/模式降级 → 失效）；
 *   5. 汇报状态词表固定，且只有 waiting/blocked 才打扰人。
 */
import assert from 'node:assert/strict'

import {
  ACCEPT_MODES,
  BUILTIN_RULES,
  DECISION_ACCEPT,
  DECISION_IGNORE,
  REPORT_BLOCKED,
  REPORT_DROPPED,
  REPORT_FAILED,
  REPORT_PROGRESS,
  REPORT_READY,
  REPORT_STATES,
  REPORT_WAITING,
  RULE_EFFECT_NOTICE_ONLY,
  STRENGTH_EXPLICIT,
  STRENGTH_INFERRED,
  STRENGTH_NOT_ADMITTED,
  classifyStrength,
  builtinRule,
  noticeRules,
  createMandate,
  defaultPolicy,
  gate,
  isTerminalReport,
  needsHuman,
  normalizePolicy,
  reportToRunStatus,
  revalidateMandate,
} from '../lib/v4/policy.mjs'

/* ---------------------------- 1. 默认策略 ---------------------------- */

const base = defaultPolicy()
assert.equal(base.mode, 'observe', '默认必须是观察模式，不能一上来就自动执行')
assert.deepEqual(base.rules, [], '默认没有任何主动规则')
assert.deepEqual(ACCEPT_MODES, ['off', 'observe', 'auto'])

/* ---------------------------- 2. 强度判定 ---------------------------- */

assert.equal(
  classifyStrength({ addressed: true, senderAllowed: true }),
  STRENGTH_EXPLICIT,
  '用户点名要求 → explicit',
)
assert.equal(
  classifyStrength({ senderAllowed: true, followUp: true }),
  STRENGTH_EXPLICIT,
  '已授权工作上的追问 → explicit',
)
assert.equal(
  classifyStrength({ addressed: true, senderAllowed: false }),
  STRENGTH_INFERRED,
  '未授权者的点名 → inferred（不能算明确要求）',
)
assert.equal(
  classifyStrength({ machine: true, addressed: true, senderAllowed: true }),
  STRENGTH_INFERRED,
  '机器人/外部来源永远不能构成明确要求',
)
assert.equal(
  classifyStrength({ senderAllowed: false, addressed: false, mode: 'off' }),
  STRENGTH_NOT_ADMITTED,
  '未授权且未点名 → 不许',
)

/* ---------------------------- 3. 准入判定 ---------------------------- */

// 3.1 明确要求：任何模式都受理（off 也受理，因为是人直接要求的）
for (const mode of ACCEPT_MODES) {
  const result = gate({ strength: STRENGTH_EXPLICIT, policy: { ...base, mode } })
  assert.equal(result.decision, DECISION_ACCEPT, `explicit 在 ${mode} 模式都应受理`)
}

// 3.2 不许的强度：任何模式都忽略
for (const mode of ACCEPT_MODES) {
  const result = gate({ strength: STRENGTH_NOT_ADMITTED, policy: { ...base, mode } })
  assert.equal(result.decision, DECISION_IGNORE, `not_admitted 在 ${mode} 模式都应忽略`)
}

// 3.3 推断性：必须命中规则
const observe = normalizePolicy({ version: 3, mode: 'observe', rules: [{ id: 'r1', name: '例行检查', instruction: '每天检查一次' }] })
const noRule = gate({ strength: STRENGTH_INFERRED, policy: observe })
assert.equal(noRule.decision, DECISION_IGNORE)
assert.equal(noRule.wouldAccept, false, '没命中规则时连「本可受理」都不算')

const observeHit = gate({ strength: STRENGTH_INFERRED, policy: observe, matchedRules: ['r1'] })
assert.equal(observeHit.decision, DECISION_IGNORE, 'observe 模式不得执行')
assert.equal(observeHit.wouldAccept, true, 'observe 模式要记录「本可受理」以便复核')

const auto = normalizePolicy({ version: 3, mode: 'auto', rules: [{ id: 'r1' }] })
assert.equal(gate({ strength: STRENGTH_INFERRED, policy: auto, matchedRules: ['r1'] }).decision, DECISION_ACCEPT)
assert.equal(
  gate({ strength: STRENGTH_INFERRED, policy: auto, matchedRules: [] }).decision,
  DECISION_IGNORE,
  'auto 模式下也必须命中规则，不能凭推断直接执行',
)

const off = normalizePolicy({ version: 3, mode: 'off', rules: [{ id: 'r1' }] })
assert.equal(
  gate({ strength: STRENGTH_INFERRED, policy: off, matchedRules: ['r1'] }).wouldAccept,
  false,
  'off 模式不下任何推断性候选',
)

/* ---------------------------- 4. 授权记录 ---------------------------- */

const mandate = createMandate({
  policy: auto,
  strength: STRENGTH_INFERRED,
  scope: 'branch:M40/B40-01',
  matchedRules: ['r1'],
  requestedBy: 'ai',
  createdAt: '2026-01-01T00:00:00.000Z',
})
assert.equal(mandate.policyVersion, 3)
assert.equal(mandate.scope, 'branch:M40/B40-01')
assert.equal(mandate.strength, STRENGTH_INFERRED)
assert.deepEqual(mandate.matchedRules, ['r1'])

// 4.1 明确授权在非 off 模式下仍然有效
assert.equal(revalidateMandate({ ...mandate, strength: STRENGTH_EXPLICIT }, observe).ok, true)
assert.equal(
  revalidateMandate({ ...mandate, strength: STRENGTH_EXPLICIT }, off).ok,
  true,
  '明确要求即使模式为 off 也来自人，不应被撤销；恢复与否由调用方决定',
)

// 4.2 推断性授权：模式降级或规则删除即失效
assert.equal(revalidateMandate(mandate, auto).ok, true, '规则仍在、模式仍 auto 时应通过')
assert.equal(revalidateMandate(mandate, observe).ok, false, '模式降级为 observe 后推断性授权失效')
assert.equal(
  revalidateMandate(mandate, normalizePolicy({ version: 4, mode: 'auto', rules: [] })).ok,
  false,
  '规则被删除后推断性授权失效',
)
assert.equal(revalidateMandate(null, auto).ok, false, '没有授权记录时不得恢复')

/* ---------------------------- 5. 汇报状态 ---------------------------- */

assert.deepEqual(REPORT_STATES, ['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped'])
assert.equal(needsHuman(REPORT_WAITING), true, 'waiting 需要人')
assert.equal(needsHuman(REPORT_BLOCKED), true, 'blocked 需要人')
assert.equal(needsHuman(REPORT_PROGRESS), false, '进行中不打扰人')
assert.equal(needsHuman(REPORT_READY), false, '就绪不需要人处理')
assert.equal(isTerminalReport(REPORT_READY), true)
assert.equal(isTerminalReport(REPORT_FAILED), true)
assert.equal(isTerminalReport(REPORT_DROPPED), true)
assert.equal(isTerminalReport(REPORT_BLOCKED), false, 'blocked 不是终态：等人解除后继续')

// blocked 与 failed 必须分开：前者等人，后者是失败
assert.notEqual(REPORT_BLOCKED, REPORT_FAILED)

// 映射到既有运行状态词表
assert.equal(reportToRunStatus(REPORT_PROGRESS), 'running')
assert.equal(reportToRunStatus(REPORT_WAITING), 'waiting')
assert.equal(reportToRunStatus(REPORT_BLOCKED), 'waiting')
assert.equal(reportToRunStatus(REPORT_READY), 'succeeded')
assert.equal(reportToRunStatus(REPORT_FAILED), 'failed')
assert.equal(reportToRunStatus(REPORT_DROPPED), 'cancelled')

/* --------------------- 6. 试点规则：只读提示白名单 --------------------- */

assert.deepEqual(
  BUILTIN_RULES.map((rule) => rule.id),
  ['context-stale-notice'],
  '内置规则只有一条试点规则，且必须是白名单里的 id',
)
assert.equal(builtinRule('context-stale-notice').effect, RULE_EFFECT_NOTICE_ONLY, '试点规则只能是只读提示')
assert.equal(builtinRule('made-up-rule'), null, '未登记的规则 id 必须取不到（防止策略文件变成隐式权限）')
assert.equal(builtinRule(''), null)

const withPilot = normalizePolicy({
  version: 2,
  mode: 'auto',
  rules: [{ id: 'context-stale-notice' }, { id: 'made-up-rule' }],
})
assert.deepEqual(
  noticeRules(withPilot).map((rule) => rule.id),
  ['context-stale-notice'],
  '只有白名单里的提示类规则会被启用，未知 id 一律忽略',
)

console.log(
  'Policy checks passed: deterministic strength, observe-mode recording, rule-gated inference, mandate revalidation on downgrade/rule removal, fixed report vocabulary with blocked≠failed.',
)
