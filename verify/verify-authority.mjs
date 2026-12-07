#!/usr/bin/env node
/**
 * 权限与状态契约回归。
 *
 * 验证四类权限判定、状态机的人工专属转换、以及「确认绑定版本后上游变化即过期」。
 */
import assert from 'node:assert/strict'

import {
  DECISION_ACCEPTED,
  HUMAN_ONLY_STATES,
  SCOPE_RESULT,
  STATE_DRAFT,
  STATE_EXECUTING,
  STATE_HUMAN_ACCEPTED,
  STATE_HUMAN_APPROVED,
  STATE_HUMAN_FINALIZED,
  STATE_MACHINE_CHECKED,
  STATE_PROPOSED,
  STATE_RELEASE_READY,
  STATE_STALE,
  TIER_AI_DRAFT,
  TIER_AUTO,
  TIER_BLOCKED,
  TIER_HUMAN_GATE,
  TIERS,
  aiCanProceed,
  canMachineCheckReplaceHumanAccept,
  canRunUnattended,
  canTransition,
  classifyOperation,
  createApproval,
  evaluateApproval,
  evidenceLevelAfterMachineCheck,
  isAuthoritative,
  staleApprovals,
} from '../lib/v4/authority.mjs'

/* ------------------------- 1. 四类权限判定 ------------------------- */

// 规则明确 + 可自动验证 + 可恢复 + 不改结论 → AUTO
assert.equal(
  classifyOperation({ rulesClear: true, autoVerifiable: true, recoverable: true, changesScience: false }).tier,
  TIER_AUTO,
  '文件哈希检查这类应判 AUTO',
)

// 会改变科学判断 → 一律 HUMAN_GATE（哪怕前三个条件都满足）
assert.equal(
  classifyOperation({ rulesClear: true, autoVerifiable: true, recoverable: true, changesScience: true }).tier,
  TIER_HUMAN_GATE,
  '改变科学判断的操作必须人确认，不能被前三个条件覆盖',
)

// 规则不明确 → 只能出草稿
assert.equal(
  classifyOperation({ rulesClear: false, autoVerifiable: true, recoverable: true, changesScience: false }).tier,
  TIER_AI_DRAFT,
)
assert.match(
  classifyOperation({ rulesClear: false, autoVerifiable: true, recoverable: true, changesScience: false }).reason,
  /规则不够明确/,
  '必须说明为什么不能自动',
)

// 前置条件缺失 → BLOCKED（不是 AUTO，也不是 AI_DRAFT）
const blocked = classifyOperation({ rulesClear: true, autoVerifiable: true, recoverable: true, changesScience: false, missing: ['队列人数未闭合'] })
assert.equal(blocked.tier, TIER_BLOCKED, '前置条件不足必须 BLOCKED，不能静默跳过')
assert.match(blocked.reason, /队列人数未闭合/)

// 只有 AUTO 能无人值守执行、产物才默认可信
assert.equal(canRunUnattended(TIER_AUTO), true)
for (const tier of [TIER_AI_DRAFT, TIER_HUMAN_GATE, TIER_BLOCKED]) {
  assert.equal(canRunUnattended(tier), false, `${tier} 不得无人值守执行`)
}
assert.equal(isAuthoritative(TIER_AUTO), true)
assert.equal(isAuthoritative(TIER_AI_DRAFT), false, 'AI 草稿默认不是权威内容')
assert.deepEqual(TIERS, ['AUTO', 'AI_DRAFT', 'HUMAN_GATE', 'BLOCKED'])

/* --------------------------- 2. 状态机 --------------------------- */

// 正常推进
assert.equal(canTransition(STATE_DRAFT, STATE_PROPOSED, 'ai').ok, true)
assert.equal(canTransition(STATE_PROPOSED, STATE_HUMAN_APPROVED, 'human').ok, true)
assert.equal(canTransition(STATE_HUMAN_APPROVED, STATE_EXECUTING, 'ai').ok, true)
assert.equal(canTransition(STATE_EXECUTING, STATE_MACHINE_CHECKED, 'ai').ok, true)
assert.equal(canTransition(STATE_MACHINE_CHECKED, STATE_HUMAN_ACCEPTED, 'human').ok, true)
assert.equal(canTransition(STATE_HUMAN_ACCEPTED, STATE_RELEASE_READY, 'ai').ok, true)
assert.equal(canTransition(STATE_RELEASE_READY, STATE_HUMAN_FINALIZED, 'human').ok, true)

// AI 不得触达人专属状态
for (const state of HUMAN_ONLY_STATES) {
  for (const actor of ['ai', 'system']) {
    const result = canTransition(STATE_MACHINE_CHECKED, state, actor)
    if (state === STATE_HUMAN_ACCEPTED) {
      assert.equal(result.ok, false, `${actor} 不得触发 ${state}`)
    }
  }
}
assert.equal(canTransition(STATE_PROPOSED, STATE_HUMAN_APPROVED, 'ai').ok, false, 'AI 不得自行批准方案')
assert.equal(canTransition(STATE_RELEASE_READY, STATE_HUMAN_FINALIZED, 'ai').ok, false, 'AI 不得自行冻结发布')

// 跳级不允许
assert.equal(canTransition(STATE_DRAFT, STATE_HUMAN_ACCEPTED, 'human').ok, false, '不能跳过执行与检查直接接受')

// 上游变化 → STALE 由系统触发
assert.equal(canTransition(STATE_HUMAN_ACCEPTED, STATE_STALE, 'system').ok, true)
assert.equal(canTransition(STATE_HUMAN_ACCEPTED, STATE_STALE, 'ai').ok, false, '只有系统能因上游变化标记过期')

// STALE 恢复要人
assert.equal(canTransition(STATE_STALE, STATE_HUMAN_ACCEPTED, 'ai').ok, false, '过期后不能由 AI 自动恢复')
assert.equal(canTransition(STATE_STALE, STATE_HUMAN_ACCEPTED, 'human').ok, true)

// AI 能否继续推进
assert.equal(aiCanProceed(STATE_HUMAN_APPROVED), true, '已批准方案下 AI 可执行')
assert.equal(aiCanProceed(STATE_PROPOSED), false, '未批准方案下 AI 不得执行')
assert.equal(aiCanProceed(STATE_STALE), false, '过期状态下 AI 不得推进')
assert.equal(aiCanProceed(STATE_HUMAN_FINALIZED), false, '已冻结后不再推进')

/* ------------------------ 3. 确认绑定版本 ------------------------ */

const good = createApproval({
  target: { kind: 'result', id: 'M40/B40-01/main', version: 'v2', hash: 'a'.repeat(64) },
  scope: SCOPE_RESULT,
  decision: DECISION_ACCEPTED,
  reason: '主分析采用加权 Cox',
  by: '研究者',
  dependsOn: [
    { kind: 'cohort', id: 'cohort-v2', hash: 'b'.repeat(64) },
    { kind: 'code', id: '05_model.R', hash: 'c'.repeat(64) },
  ],
})
assert.equal(good.valid, true, '信息齐全的确认应有效')

// 缺项必须判无效
const missingHash = createApproval({
  target: { kind: 'result', id: 'x', version: 'v1' },
  reason: 'r',
  by: 'me',
  dependsOn: [{ kind: 'cohort', id: 'c1', hash: 'b'.repeat(64) }],
})
assert.equal(missingHash.valid, false)
assert.match(missingHash.problems.join(' '), /内容哈希/, '必须指出缺哈希')

const noDeps = createApproval({
  target: { kind: 'result', id: 'x', version: 'v1', hash: 'a'.repeat(64) },
  decision: DECISION_ACCEPTED,
  reason: 'r',
  by: 'me',
})
assert.equal(noDeps.valid, false, '接受类决定必须记录依赖的上游版本')
assert.match(noDeps.problems.join(' '), /依赖的上游版本/)

// 依赖未变 → 仍然有效
const deps = [
  { kind: 'cohort', id: 'cohort-v2', hash: 'b'.repeat(64) },
  { kind: 'code', id: '05_model.R', hash: 'c'.repeat(64) },
]
assert.equal(evaluateApproval(good, deps).status, 'current')
assert.equal(evaluateApproval(good, deps).stale, false)

// 上游变化 → 过期
const changed = [
  { kind: 'cohort', id: 'cohort-v2', hash: 'd'.repeat(64) },
  { kind: 'code', id: '05_model.R', hash: 'c'.repeat(64) },
]
const evaluated = evaluateApproval(good, changed)
assert.equal(evaluated.status, 'stale')
assert.equal(evaluated.stale, true)
assert.match(evaluated.reasons.join(' '), /依赖已变化：cohort:cohort-v2/)

// 依赖消失 → 过期
assert.equal(evaluateApproval(good, [deps[1]]).stale, true, '依赖消失也算过期')

// 确认时就没记哈希 → 按过期处理（宁可重审）
const noHashDep = createApproval({
  target: { kind: 'result', id: 'x', version: 'v1', hash: 'a'.repeat(64) },
  decision: DECISION_ACCEPTED,
  reason: 'r',
  by: 'me',
  dependsOn: [{ kind: 'cohort', id: 'c1' }],
})
assert.equal(evaluateApproval(noHashDep, [{ kind: 'cohort', id: 'c1', hash: 'b'.repeat(64) }]).stale, true)

// 无关上游变化不影响本确认
const unrelated = [...deps, { kind: 'cohort', id: 'other-project', hash: 'e'.repeat(64) }]
assert.equal(evaluateApproval(good, unrelated).stale, false, '无关对象更新不得让确认失效')

// 批量只返回过期的
const staleList = staleApprovals([good, missingHash], changed)
assert.equal(staleList.length, 1)
assert.equal(staleList[0].approval.id, good.id)

/* -------------------- 4. 机械检查不得替代人工 -------------------- */

assert.equal(canMachineCheckReplaceHumanAccept(), false, '机械检查永远不能替代人工接受')
assert.equal(
  evidenceLevelAfterMachineCheck('documented'),
  'documented',
  '机械检查不改变证据等级（证据与决定必须分开）',
)

console.log(
  'Authority checks passed: four-tier classification by four questions, human-only states unreachable by AI, version-bound approvals that go stale on upstream change, machine checks never replacing human acceptance.',
)
