#!/usr/bin/env node
/**
 * 门禁例外回归。
 *
 * 核心约束：例外只能把 fail 降级为「带例外的 warn」，**永远不能改成 pass**；
 * 没有截止条件的例外不允许；过期例外自动失效。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  EXCEPTION_ACTIVE,
  EXCEPTION_EXPIRED,
  EXCEPTION_REVOKED,
  applyExceptions,
  createException,
  evaluateException,
} from '../lib/v4/exceptions.mjs'
import { createGateException, listGateExceptions, runEvidenceGates } from '../lib/v4/engine.mjs'
import { registerTools, setProjectRootResolver } from '../lib/v4/tools.mjs'

const NOW = Date.parse('2026-06-01T00:00:00Z')

/* --------------------------- 1. 必填字段 --------------------------- */

const incomplete = createException({ gate: 'analysis-reproducibility' })
assert.equal(incomplete.valid, false)
assert.ok(incomplete.problems.length >= 5, '缺字段必须逐条列出')
assert.match(incomplete.problems.join(' '), /deadline/, '截止条件是必填项（不允许永久豁免）')
assert.match(incomplete.problems.join(' '), /approver/, '批准人是必填项')

const complete = createException({
  gate: 'analysis-reproducibility',
  scope: 'M40/B40-01/main',
  reason: '单中心数据无外部验证集',
  impact: '该结果无法独立核查',
  mitigation: '在限制节说明',
  deadline: '2027-01-01',
  approver: '研究者',
})
assert.equal(complete.valid, true)

/* --------------------------- 2. 有效期判定 --------------------------- */

assert.equal(evaluateException(complete, NOW).active, true)
assert.equal(evaluateException(complete, Date.parse('2027-06-01T00:00:00Z')).status, EXCEPTION_EXPIRED, '过期后失效')
assert.equal(evaluateException({ ...complete, revoked: true }, NOW).status, EXCEPTION_REVOKED)
assert.equal(evaluateException(null, NOW).active, false, '没有例外记录时不生效')

// 非日期型截止条件：按有效处理但要求人工确认
const conditional = createException({
  gate: 'cohort-closure',
  reason: 'r',
  impact: 'i',
  mitigation: 'm',
  deadline: '投稿前补齐',
  approver: '研究者',
})
const conditionalEval = evaluateException(conditional, NOW)
assert.equal(conditionalEval.active, true)
assert.match(conditionalEval.note, /人工确认/, '无法机械判断时必须标注需人工确认')

/* ------------------- 3. 例外绝不能把 fail 变成 pass ------------------- */

const failGate = { id: 'analysis-reproducibility', label: '分析可复现', status: 'fail', reasons: ['没有记录代码'] }
const applied = applyExceptions([failGate], [complete], NOW)
assert.equal(applied.gates[0].status, 'warn', '例外只能降级为 warn')
assert.notEqual(applied.gates[0].status, 'pass', '例外永远不能把 fail 改成 pass')
assert.equal(applied.gates[0].exceptionId, complete.id)
assert.match(applied.gates[0].exceptionNote, /研究者/, '必须注明批准人')
assert.equal(applied.applied.length, 1)

// pass 的门禁不受影响
const passGate = { id: 'cohort-closure', label: '队列闭合', status: 'pass', reasons: [] }
assert.equal(applyExceptions([passGate], [complete], NOW).gates[0].status, 'pass', '例外不影响已通过项')

// 过期例外不产生效果
const expired = applyExceptions([failGate], [complete], Date.parse('2027-06-01T00:00:00Z'))
assert.equal(expired.gates[0].status, 'fail', '过期例外不再降级')
assert.equal(expired.applied.length, 0)
assert.equal(expired.expired.length, 1, '过期例外必须被列出')

// 门禁 id 不匹配时不误伤
assert.equal(applyExceptions([failGate], [{ ...complete, gate: 'other' }], NOW).gates[0].status, 'fail')

/* ------------------------- 4. 引擎端到端 ------------------------- */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rdw-ex-'))
fs.mkdirSync(path.join(root, 'control', 'contracts'), { recursive: true })
fs.writeFileSync(path.join(root, 'control', 'ledger.json'), JSON.stringify({ handoffs: [] }), 'utf8')
fs.writeFileSync(path.join(root, 'control', 'contracts', 'data-contract.json'), JSON.stringify({ cohortVersion: 'v1' }), 'utf8')

// 先登记一条「有 run 但缺代码与产物」的结果 → 可复现门禁必然 fail
const reg = []
setProjectRootResolver(() => root)
registerTools({ tools: { register: (tool) => reg.push(tool) } })
const runTool = reg.find((item) => item.name === 'rdw_run')
const registryTool = reg.find((item) => item.name === 'rdw_registry')
const recordedRun = await runTool.execute(
  { root, action: 'record', module: 'M40', branch: 'B40-01', kind: 'analysis', command: 'Rscript a.R', inputs: [], code: [], outputs: [], env: { R: '4.4.1' } },
  {},
)
await registryTool.execute(
  {
    root,
    action: 'register',
    module: 'M40',
    branch: 'B40-01',
    stream: 'main',
    label: 'HR',
    value: '1',
    runId: recordedRun.run.id,
    evidenceLevel: 'computed',
    cohortVersion: 'v1',
  },
  {},
)

const before = await runEvidenceGates({ root })
assert.equal(before.summary.level, 'blocked', '无 run 时应阻断')
assert.ok(before.exceptions.applied.length === 0)

const recorded = createGateException({
  root,
  gate: 'analysis-reproducibility',
  scope: 'M40/B40-01/main',
  reason: '历史结果先登记后补 run',
  impact: '暂时无法回放',
  mitigation: '两周内补 run manifest',
  deadline: '2027-01-01',
  approver: '研究者',
})
assert.equal(recorded.ok, true)

const after = await runEvidenceGates({ root })
assert.equal(after.summary.exceptionCount, 1, '汇总必须标注例外数量')
assert.match(after.summary.summary, /依赖已批准例外/, '必须明确说明这不是「全部通过」')
assert.notEqual(after.summary.level, 'ready', '带例外也不等于 ready')

const listed = listGateExceptions({ root })
assert.equal(listed.exceptions.length, 1)
assert.equal(listed.active, 1)

// 缺字段的例外必须被拒绝
const bad = createGateException({ root, gate: 'analysis-reproducibility', reason: 'r' })
assert.equal(bad.ok, false)
assert.equal(bad.code, 'E_PARAM')

// 工具入口
const gateTool = reg.find((item) => item.name === 'rdw_gate')
const viaTool = await gateTool.execute({ root, action: 'exceptions' }, {})
assert.equal(viaTool.exceptions.length, 1, 'rdw_gate action=exceptions 应可读')
const viaToolRecord = await gateTool.execute(
  {
    root,
    action: 'record-exception',
    gate: 'cohort-closure',
    reason: 'r',
    impact: 'i',
    mitigation: 'm',
    deadline: '2027-01-01',
    approver: '研究者',
  },
  {},
)
assert.equal(viaToolRecord.ok, true, 'rdw_gate action=record-exception 应可用')

fs.rmSync(root, { recursive: true, force: true })

console.log(
  'Exception checks passed: mandatory deadline/approver, fail downgraded to warn never pass, expired exceptions inert, summary discloses exception count.',
)