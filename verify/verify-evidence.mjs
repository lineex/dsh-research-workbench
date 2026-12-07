#!/usr/bin/env node
/**
 * 科研证据链回归（第一阶段：run manifest + 结果登记 + 取代 + 两个门禁）。
 *
 * 重点验证方案 §14 的前两问，以及三条硬边界：
 *   1. 数字必须能追到具体 run；
 *   2. 被取代的旧结果不能再当权威；
 *   3. 没有证据就只能标 documented / not_checked，不许写成通过。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  EVIDENCE_LEVEL,
  RESULT_STATUS,
  canRaiseEvidenceLevel,
  createRunManifest,
  currentResultOf,
  currentResults,
  gateAnalysisReproducibility,
  gateCohortClosure,
  makeRunId,
  planRegistration,
  summarizeGates,
} from '../lib/v4/evidence.mjs'
import { createRun, listResults, listRuns, registerResult, runEvidenceGates } from '../lib/v4/engine.mjs'

const SHA = 'b'.repeat(64)

/* ------------------------------ 1. manifest ------------------------------ */

const manifest = createRunManifest({
  kind: 'analysis',
  command: 'Rscript analysis.R',
  inputs: [{ path: 'data/cohort.csv', sha256: SHA }],
  code: [{ path: 'code/analysis.R' }],
  outputs: [{ path: 'out/table1.csv', sha256: SHA }],
  env: { R: '4.4.1' },
  params: { model: 'iptw' },
})
assert.match(manifest.id, /^RUN-\d{8}-[0-9a-f]{8}$/, 'run id 必须可读且唯一')
assert.equal(manifest.status, 'RECORDED')
assert.equal(manifest.inputs[0].sha256, SHA)
assert.equal(manifest.code[0].sha256, '', '缺失的哈希必须保持为空，不能伪造')
assert.equal(makeRunId(Date.parse('2026-03-04T00:00:00Z'), 'x').slice(0, 13), 'RUN-20260304-'.slice(0, 13))

/* --------------------------- 2. 结果取代规则 --------------------------- */

const registry = [
  { id: 'r1', key: 'M40/B1/main', status: RESULT_STATUS.ACCEPTED, evidenceLevel: 'computed' },
  { id: 'r2', key: 'M40/B1/main', status: RESULT_STATUS.SUPERSEDED, evidenceLevel: 'computed' },
]
assert.equal(currentResultOf(registry, 'M40/B1/main').id, 'r1', '被取代的记录不能当当前结果')
assert.equal(currentResults(registry).length, 1)

const plan = planRegistration({ registry, key: 'M40/B1/main', evidenceLevel: 'computed', runId: 'RUN-1' })
assert.equal(plan.supersedes, 'r1', '新版本必须显式指向被替代项')
assert.equal(plan.evidenceLevel, 'computed', '有 run 才允许 computed')

const capped = planRegistration({ registry, key: 'M40/B1/main', evidenceLevel: 'computed' })
assert.equal(capped.evidenceLevel, 'documented', '没有 run 时不能声称已计算')
assert.equal(capped.levelCapped, true)

assert.equal(canRaiseEvidenceLevel('documented', 'computed'), true)
assert.equal(canRaiseEvidenceLevel('computed', 'documented'), false, '证据等级不能降级冒充')

/* ---------------------------- 3. 可复现门禁 ---------------------------- */

const notChecked = gateAnalysisReproducibility({ run: null })
assert.equal(notChecked.status, 'not_checked', '没有 run 必须写未检查，不能写通过')
assert.match(notChecked.reasons.join(' '), /没有关联 run/)

const incomplete = gateAnalysisReproducibility({
  run: { id: 'RUN-1', command: '', inputs: [], code: [], outputs: [], env: {} },
})
assert.equal(incomplete.status, 'fail')
assert.ok(incomplete.reasons.length >= 3, '必须逐条说明缺什么')

const warn = gateAnalysisReproducibility({
  run: {
    id: 'RUN-2',
    command: 'Rscript a.R',
    inputs: [{ path: 'a.csv', sha256: SHA }],
    code: [{ path: 'a.R' }],
    outputs: [{ path: 'o.csv', sha256: SHA }],
    env: {},
  },
})
assert.equal(warn.status, 'warn', '缺哈希/环境应是 warn 而不是 pass')

const pass = gateAnalysisReproducibility({
  run: {
    id: 'RUN-3',
    command: 'Rscript a.R',
    inputs: [{ path: 'a.csv', sha256: SHA }],
    code: [{ path: 'a.R', sha256: SHA }],
    outputs: [{ path: 'o.csv', sha256: SHA }],
    env: { R: '4.4.1' },
  },
})
assert.equal(pass.status, 'pass')

/* ---------------------------- 4. 队列闭合门禁 ---------------------------- */

assert.equal(gateCohortClosure({ currentCohortVersion: '', results: [] }).status, 'not_checked')
assert.equal(
  gateCohortClosure({ currentCohortVersion: 'v2', results: [] }).status,
  'not_checked',
  '没有结果时应写未检查，不能写通过',
)
const stale = gateCohortClosure({
  currentCohortVersion: 'v2',
  results: [{ id: 'r1', cohortVersion: 'v1' }],
})
assert.equal(stale.status, 'fail', '基于旧队列的结果必须判失败')
assert.match(stale.reasons.join(' '), /v1/)

const unknown = gateCohortClosure({ currentCohortVersion: 'v2', results: [{ id: 'r1' }] })
assert.equal(unknown.status, 'warn')

assert.equal(
  gateCohortClosure({ currentCohortVersion: 'v2', results: [{ id: 'r1', cohortVersion: 'v2' }] }).status,
  'pass',
)

/* ------------------------------ 5. 汇总 ------------------------------ */

assert.equal(summarizeGates([pass]).level, 'ready')
assert.equal(summarizeGates([pass, warn]).level, 'attention')
assert.equal(summarizeGates([pass, notChecked]).level, 'attention', '未检查也必须拉响警报')
assert.equal(summarizeGates([pass, incomplete]).level, 'blocked', '有失败项时必须阻断')

/* ------------------------ 6. 引擎端到端（临时项目） ------------------------ */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rdw-evidence-'))
fs.mkdirSync(path.join(root, 'control', 'contracts'), { recursive: true })
fs.mkdirSync(path.join(root, 'data'), { recursive: true })
// research-dag 项目标记：没有 control/ledger.json 会被 requireRoot 拒绝
fs.writeFileSync(path.join(root, 'control', 'ledger.json'), JSON.stringify({ handoffs: [] }), 'utf8')
fs.writeFileSync(path.join(root, 'data', 'cohort.csv'), 'id,x\n1,2\n', 'utf8')
fs.writeFileSync(
  path.join(root, 'control', 'contracts', 'data-contract.json'),
  JSON.stringify({ cohortVersion: 'v2' }),
  'utf8',
)

const created = createRun({
  root,
  kind: 'analysis',
  module: 'M40',
  branch: 'B40-01',
  command: 'Rscript analysis.R',
  inputs: [{ path: 'data/cohort.csv' }],
  code: [],
  outputs: [],
  env: { R: '4.4.1' },
})
assert.equal(created.ok, true)
assert.equal(created.run.inputs[0].sha256.length, 64, '输入哈希必须自动计算')

const runs = listRuns({ root })
assert.equal(runs.runs.length, 1, '运行索引必须可列出')

const registered = registerResult({
  root,
  module: 'M40',
  branch: 'B40-01',
  stream: 'main',
  label: '加权 HR',
  value: '0.82',
  runId: created.run.id,
  evidenceLevel: 'computed',
  cohortVersion: 'v2',
})
assert.equal(registered.ok, true)
assert.equal(registered.result.evidenceLevel, 'computed')
assert.equal(registered.result.status, RESULT_STATUS.PROVISIONAL)

// 再登记一次：必须取代上一条
const second = registerResult({
  root,
  module: 'M40',
  branch: 'B40-01',
  stream: 'main',
  label: '加权 HR（修订）',
  value: '0.84',
  runId: created.run.id,
  evidenceLevel: 'computed',
  cohortVersion: 'v2',
})
assert.equal(second.result.supersedes, registered.result.id, '新结果必须取代旧结果')

const current = listResults({ root })
assert.equal(current.results.length, 1, '当前有效结果只能有一条')
assert.equal(current.results[0].value, '0.84')

const gates = runEvidenceGates({ root })
assert.equal(gates.cohortVersion, 'v2')
assert.equal(gates.cohortGate.status, 'pass', '队列版本一致应通过')
// 该 run 没记录代码与产物 → 可复现门禁必须失败
assert.equal(gates.items[0].gates[0].status, 'fail')
assert.equal(gates.summary.level, 'blocked', '有失败门禁时整体必须阻断')

// 没有 run 的结果：证据等级自动降为 documented
const noRun = registerResult({
  root,
  module: 'M40',
  branch: 'B40-01',
  stream: 'doc',
  label: '文档报告值',
  value: '14870',
})
assert.equal(noRun.result.evidenceLevel, 'documented', '没有 run 不能声称已计算')
// 这里本来就没申请 computed，因此不算「被降级」；纯函数用例已覆盖申请 computed 被降级的情况
assert.equal(noRun.levelCapped, false)
const askedComputed = registerResult({
  root,
  module: 'M40',
  branch: 'B40-01',
  stream: 'doc2',
  label: '自称已计算',
  value: '1',
  evidenceLevel: 'computed',
})
assert.equal(askedComputed.result.evidenceLevel, 'documented', '没有 run 时申请 computed 必须被降级')
assert.equal(askedComputed.levelCapped, true)

fs.rmSync(root, { recursive: true, force: true })

console.log(
  'Evidence checks passed: run manifest with auto hashes, result supersede chain, evidence level capping without run, reproducibility/cohort gates with not_checked honesty, blocking summary.',
)
