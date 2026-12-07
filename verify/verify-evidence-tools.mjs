#!/usr/bin/env node
/**
 * 证据链工具回归：rdw_run / rdw_registry / rdw_gate。
 *
 * 这三件套的意义是让 AI 在对话里顺手记录证据，而不是靠人手动调 HTTP。
 * 因此这里直接调用工具（不经过 HTTP），验证参数透传与返回结构。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { registerTools, setProjectRootResolver, TOOL_NAMES } from '../lib/v4/tools.mjs'

/* ---------------------------- 临时项目 ---------------------------- */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rdw-tools-'))
fs.mkdirSync(path.join(root, 'control', 'contracts'), { recursive: true })
fs.mkdirSync(path.join(root, 'data'), { recursive: true })
fs.writeFileSync(path.join(root, 'control', 'ledger.json'), JSON.stringify({ handoffs: [] }), 'utf8')
fs.writeFileSync(path.join(root, 'data', 'cohort.csv'), 'id,x\n1,2\n', 'utf8')
fs.writeFileSync(path.join(root, 'control', 'contracts', 'data-contract.json'), JSON.stringify({ cohortVersion: 'v1' }), 'utf8')

/* ---------------------------- 注册工具 ---------------------------- */

const registered = []
const ctx = {
  tools: {
    register(tool) {
      registered.push(tool)
    },
  },
}
setProjectRootResolver(() => root)
const count = registerTools(ctx)
assert.equal(count, 9, `应注册 9 个工具（实际 ${count}）`)
assert.deepEqual(
  TOOL_NAMES,
  ['rdw_project', 'rdw_task', 'rdw_result', 'rdw_idea', 'rdw_goal', 'rdw_lit', 'rdw_run', 'rdw_registry', 'rdw_gate'],
  '工具名清单必须稳定',
)
const tool = (name) => {
  const found = registered.find((item) => item.name === name)
  assert.ok(found, `缺少工具 ${name}`)
  return found
}

/* ------------------------------ rdw_run ------------------------------ */

const runTool = tool('rdw_run')
const recorded = await runTool.execute(
  {
    root,
    action: 'record',
    module: 'M40',
    branch: 'B40-01',
    kind: 'analysis',
    command: 'Rscript analysis.R',
    inputs: ['data/cohort.csv'],
    code: [],
    outputs: [],
    env: { R: '4.4.1' },
  },
  {},
)
assert.equal(recorded.ok, true)
assert.match(recorded.run.id, /^RUN-/, '必须返回可追踪的 run id')
assert.equal(recorded.run.inputs[0].sha256.length, 64, '工具必须自动计算输入哈希')
assert.equal(recorded.run.code.length, 0, '未记录代码时保持为空（不能伪造）')

const listed = await runTool.execute({ root, action: 'list' }, {})
assert.equal(listed.ok, true)
assert.equal(listed.runs.length, 1)

const readBack = await runTool.execute({ root, action: 'read', id: recorded.run.id }, {})
assert.equal(readBack.run.id, recorded.run.id, '必须能按 id 回放')

/* --------------------------- rdw_registry --------------------------- */

const registryTool = tool('rdw_registry')
const registeredResult = await registryTool.execute(
  {
    root,
    action: 'register',
    module: 'M40',
    branch: 'B40-01',
    stream: 'main',
    label: '加权 HR',
    value: '0.82',
    runId: recorded.run.id,
    evidenceLevel: 'computed',
    cohortVersion: 'v1',
  },
  {},
)
assert.equal(registeredResult.ok, true)
assert.equal(registeredResult.result.evidenceLevel, 'computed', '有 run 时允许 computed')
assert.equal(registeredResult.result.status, 'PROVISIONAL', '登记后是待确认，不是已接受')

const cappedResult = await registryTool.execute(
  {
    root,
    action: 'register',
    module: 'M40',
    branch: 'B40-01',
    stream: 'doc',
    label: '文档值',
    value: '1',
    evidenceLevel: 'computed',
    cohortVersion: 'v1',
  },
  {},
)
assert.equal(cappedResult.result.evidenceLevel, 'documented', '没有 run 时申请 computed 必须被降级')
assert.equal(cappedResult.levelCapped, true)

const resultList = await registryTool.execute({ root, action: 'list' }, {})
assert.equal(resultList.ok, true)
assert.equal(resultList.results.length, 2, '两个不同 stream 各一条当前结果')

/* ----------------------------- rdw_gate ----------------------------- */

const gateTool = tool('rdw_gate')
const gates = await gateTool.execute({ root }, {})
assert.equal(gates.ok, true)
assert.ok(gates.summary && ['ready', 'attention', 'blocked'].includes(gates.summary.level), '必须给出汇总等级')
assert.equal(gates.cohortGate.status, 'pass', '队列版本一致应通过')
assert.ok(Array.isArray(gates.items) && gates.items.length === 2, '逐条结果都要检查')
// 该 run 没记录代码与产物 → 可复现门禁失败
assert.equal(gates.items[0].gates[0].status, 'fail')
assert.equal(gates.summary.level, 'blocked', '有失败门禁时整体阻断')
assert.ok(gates.approvalGate && gates.approvalGate.id === 'approval-freshness', '必须包含确认有效性门禁')

/* --------------------------- 参数校验 --------------------------- */

const badRegistry = await registryTool.execute({ root, action: 'register', module: 'M40', branch: 'B40-01' }, {})
assert.equal(badRegistry.ok, false, '缺 label 必须拒绝')
assert.equal(badRegistry.code, 'E_PARAM')

const badRun = await runTool.execute({ root, action: 'read', id: 'nope' }, {})
assert.equal(badRun.ok, false, '非法 run id 必须拒绝')

fs.rmSync(root, { recursive: true, force: true })

console.log(
  'Evidence tool checks passed: rdw_run records with auto hashes, rdw_registry caps evidence level without run, rdw_gate reports three gates and blocks on failure.',
)
