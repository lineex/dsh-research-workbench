#!/usr/bin/env node
/**
 * 交接质量卡回归（参考 Sage-Med-Harness 的六维质量评估）。
 *
 * 原则：只做确定性检查，不给「通过」以外的含糊结论；
 * 质量卡是参考，不是门禁，也不代替研究者判断。
 */
import assert from 'node:assert/strict'

import { STATUS_FAIL, STATUS_PASS, STATUS_WARN, buildQualityCard, parseFileRows } from '../lib/v4/quality-card.mjs'

const SHA = 'a'.repeat(64)

/** 一份「全部达标」的交接。 */
function goodSections() {
  return {
    '1. 本分支解决的问题': '评估早期补磷与 28 天死亡率的关联',
    '2. 输入': '使用 cohort_definition_v2.csv 与 baseline r1',
    '3. 输出': '产出 iptw_results.csv',
    '4. 关键结果': '加权 HR 0.82（95%CI 0.70-0.96）',
    '5. 修改建议': '（无）',
    '6. 限制': '观察性数据存在未测量混杂，且仅覆盖单中心 ICU 人群，外推需谨慎。',
    '7. 主项目需要做的决定': '是否把加权 Cox 作为主分析，并提交敏感性分析结果',
  }
}

const goodCard = buildQualityCard({
  sections: goodSections(),
  files: [{ path: 'modules/M40/branches/B40-01/outputs/iptw_results.csv', sha256: SHA }],
  path: 'modules/M40/handoffs/HANDOFF-B40-01-v1.md',
  version: 1,
  stream: 'iptw',
  baseline: 'cohort-definition v2',
})
assert.equal(goodCard.level, 'ready', `齐全的交接应判 ready（实际 ${goodCard.level}）`)
assert.equal(goodCard.counts.fail, 0)
for (const dim of goodCard.dimensions) {
  assert.equal(dim.status, STATUS_PASS, `${dim.id} 应通过（${dim.reason}）`)
  assert.ok(dim.reason && dim.evidence, `${dim.id} 必须同时给理由与证据`)
}

/* ------------------------------ 证据可核验 ------------------------------ */

const noFiles = buildQualityCard({ sections: goodSections(), files: [], path: 'modules/M40/handoffs/HANDOFF-x-v1.md', version: 1, stream: 's' })
const evidenceDim = noFiles.dimensions.find((d) => d.id === 'evidence')
assert.equal(evidenceDim.status, STATUS_FAIL, '没有产出文件必须判失败')
assert.equal(noFiles.level, 'insufficient', '有失败项时整体必须是 insufficient')

const noSha = buildQualityCard({
  sections: goodSections(),
  files: [{ path: 'a.csv' }, { path: 'b.csv', sha256: SHA }],
  path: 'modules/M40/handoffs/HANDOFF-x-v1.md',
  version: 1,
  stream: 's',
})
assert.equal(noSha.dimensions.find((d) => d.id === 'evidence').status, STATUS_WARN, '缺哈希应判 warn 而不是通过')

/* ------------------------------ 文档完备 ------------------------------ */

const missing = buildQualityCard({
  sections: { '1. 本分支解决的问题': '', '2. 输入': 'x' },
  files: [{ path: 'a.csv', sha256: SHA }],
  path: 'modules/M40/handoffs/HANDOFF-x-v1.md',
  version: 1,
  stream: 's',
})
const docDim = missing.dimensions.find((d) => d.id === 'documentation')
assert.equal(docDim.status, STATUS_FAIL, '缺两个以上必填小节应判失败')
assert.match(docDim.reason, /缺少实质内容/, '必须指出缺什么')

// 占位符不算内容
const placeholder = buildQualityCard({
  sections: { ...goodSections(), '6. 限制': '（无）' },
  files: [{ path: 'a.csv', sha256: SHA }],
  path: 'modules/M40/handoffs/HANDOFF-x-v1.md',
  version: 1,
  stream: 's',
})
assert.equal(placeholder.dimensions.find((d) => d.id === 'risk').status, STATUS_FAIL, '「（无）」不算写了限制')

/* ------------------------------ 可复现 ------------------------------ */

const noBaseline = buildQualityCard({
  sections: goodSections(),
  files: [{ path: 'a.csv', sha256: SHA }],
  path: 'modules/M40/handoffs/HANDOFF-x-v1.md',
  version: 1,
  stream: 's',
  baseline: '',
})
assert.equal(noBaseline.dimensions.find((d) => d.id === 'reproducibility').status, STATUS_WARN, '有输入文件但缺基线应 warn')

const neither = buildQualityCard({
  sections: { ...goodSections(), '2. 输入': '（无）' },
  files: [{ path: 'a.csv', sha256: SHA }],
  path: 'modules/M40/handoffs/HANDOFF-x-v1.md',
  version: 1,
  stream: 's',
})
assert.equal(
  neither.dimensions.find((d) => d.id === 'reproducibility').status,
  STATUS_FAIL,
  '既无基线也无输入来源必须判失败',
)

/* ------------------------------ 风险披露 ------------------------------ */

const shortRisk = buildQualityCard({
  sections: { ...goodSections(), '6. 限制': '有偏倚' },
  files: [{ path: 'a.csv', sha256: SHA }],
  path: 'modules/M40/handoffs/HANDOFF-x-v1.md',
  version: 1,
  stream: 's',
  baseline: 'b v1',
})
assert.equal(shortRisk.dimensions.find((d) => d.id === 'risk').status, STATUS_WARN, '限制过短应提示补充')

/* ------------------------------ 决策清晰 ------------------------------ */

const vagueDecision = buildQualityCard({
  sections: { ...goodSections(), '7. 主项目需要做的决定': '看看' },
  files: [{ path: 'a.csv', sha256: SHA }],
  path: 'modules/M40/handoffs/HANDOFF-x-v1.md',
  version: 1,
  stream: 's',
  baseline: 'b v1',
})
assert.equal(vagueDecision.dimensions.find((d) => d.id === 'decision').status, STATUS_WARN, '决定过于笼统应提醒')

/* ------------------------------ 可追溯 ------------------------------ */

const badPath = buildQualityCard({
  sections: goodSections(),
  files: [{ path: 'a.csv', sha256: SHA }],
  path: 'not-a-handoff.md',
  version: 1,
  stream: 's',
  baseline: 'b v1',
})
assert.equal(badPath.dimensions.find((d) => d.id === 'traceability').status, STATUS_WARN, '非法路径应判 warn')

const untraceable = buildQualityCard({
  sections: goodSections(),
  files: [{ path: 'a.csv', sha256: SHA }],
  path: '',
  version: 0,
  stream: '',
  baseline: 'b v1',
})
assert.equal(untraceable.dimensions.find((d) => d.id === 'traceability').status, STATUS_FAIL, '路径/版本/stream 全缺应判失败')

/* ------------------------------ 文件清单解析 ------------------------------ */

const rows = parseFileRows(`| 文件 | SHA-256 | 说明 |
| --- | --- | --- |
| modules/a.csv | ${SHA} | 结果 |
| modules/b.csv | - | 无哈希 |`)
assert.equal(rows.length, 2, '应解析出两行文件')
assert.equal(rows[0].sha256, SHA)
assert.equal(rows[1].sha256, '', '占位 - 必须解析为空哈希（不能当成有效哈希）')
assert.deepEqual(parseFileRows(''), [], '空文本返回空数组')
assert.deepEqual(parseFileRows('没有表格'), [], '没有表格返回空数组')

/* ------------------------------ 结构稳定 ------------------------------ */

assert.equal(goodCard.dimensions.length, 6, '必须是六个维度')
assert.deepEqual(
  goodCard.dimensions.map((d) => d.id),
  ['evidence', 'documentation', 'reproducibility', 'risk', 'decision', 'traceability'],
  '维度顺序必须稳定',
)
const serialized = JSON.parse(JSON.stringify(goodCard))
assert.equal(serialized.level, 'ready', '质量卡必须可序列化（供工具返回与界面展示）')

console.log(
  'Quality card checks passed: six deterministic dimensions with reasons and evidence, placeholder sections rejected, warn/fail thresholds, non-blocking ready/attention/insufficient levels.',
)
