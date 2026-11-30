#!/usr/bin/env node
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { allocateMainlineIds, validateMainlinePlan, validatePlanDraft } from '../lib/ai-mainline.js'

const ok = (label) => console.log(`  OK   ${label}`)
function expectCode(fn, code) {
  assert.throws(fn, (error) => error && error.code === code)
}
const modules = [
  { name: '筛选', objective: '按预注册标准筛选随机试验', branch: { name: '构建筛选式', prompt: '形成可复现检索式与筛选日志' }, id: 'M10', path: '../../outside', command: 'rm -rf /' },
  { name: '提取', objective: '提取比较级结局数据', branch: { name: '双人提取', prompt: '完成独立提取并记录分歧' } },
  { name: '合成', objective: '按临床可比域进行定量合成', branch: { name: '主分析', prompt: '明确 estimand、模型和诊断' } },
]
const validated = validateMainlinePlan(JSON.stringify({ modules }), [{ id: 'M10', name: '现有方案' }])
assert.equal(validated.modules.length, 3)
assert.ok(validated.modules.every((module) => !('id' in module) && !('path' in module) && !('command' in module)))
ok('plan validation returns 3-6 normalized modules and drops model-supplied IDs/paths/commands')

expectCode(() => validateMainlinePlan(JSON.stringify({ modules: modules.slice(0, 2) })), 'E_AI_PLAN')
expectCode(() => validateMainlinePlan(JSON.stringify({ modules: [modules[0], modules[0], modules[2]] })), 'E_AI_PLAN')
expectCode(() => validateMainlinePlan(JSON.stringify({ modules: [modules[0], { ...modules[1], name: '  筛  选 ' }, modules[2]] })), 'E_AI_PLAN')
ok('plan validator rejects short plans and duplicate normalized module or branch names')

const draft = validatePlanDraft(JSON.stringify({
  profile: { type: '系统评价与 Meta 分析', rationale: '研究目标明确要求汇总随机试验。' },
  modules,
}))
assert.equal(draft.profile.type, '系统评价与 Meta 分析')
assert.equal(draft.modules.length, 3)
expectCode(() => validatePlanDraft(JSON.stringify({ profile: { type: ' ', rationale: 'x' }, modules })), 'E_AI_PLAN')
ok('discussion draft requires a research-type profile and validates modules')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rdw-mainline-id-'))
try {
  fs.mkdirSync(path.join(root, 'modules', 'M10', 'branches', 'B20-02'), { recursive: true })
  fs.mkdirSync(path.join(root, 'modules', 'M30-old'), { recursive: true })
  const allocated = allocateMainlineIds({ modules: validated.modules }, {
    modules: [{ id: 'M10', branches: [] }],
    branches: [{ id: 'B20-01' }],
  }, root)
  assert.deepEqual(allocated.modules.map((item) => item.id), ['M20', 'M40', 'M50'])
  assert.equal(allocated.modules[0].branch.id, 'B20-03')
  assert.equal(allocated.modules[1].branch.id, 'B40-01')
  assert.equal(allocated.modules[2].branch.id, 'B50-01')
  ok('ID allocator avoids registered nodes, orphan module dirs, and orphan branch dirs')
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}
console.log('PASS AI mainline validation and ID allocation')
