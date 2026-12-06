#!/usr/bin/env node
/**
 * 节点谱系回归（递归分支结果）。
 *
 * 需求：每个主支 / 分支 / 研究目标都有独立上下文历史窗口，但都必须能看到
 * 逐级递归的分支结果，才知道上级做了什么、有什么结论。
 *
 * 本门禁覆盖：
 *   1. 只有 ACCEPTED 才算「可继承成果」（未验收不得当事实下传）；
 *   2. 同一分支多个版本只取最新；
 *   3. 前序主支 / 本主支兄弟 / 祖先分支链 三级都能被正确挑出来；
 *   4. 祖先链顺序是「根 → 直接父」；
 *   5. 谱系文本限长、结构完整、缺失时不编造结论；
 *   6. 目标节点给的是目标卡 + 全局成果，不伪造主支继承链。
 */
import assert from 'node:assert/strict'

import {
  acceptedHandoffs,
  ancestorChain,
  buildBranchLineage,
  buildGoalLineage,
  computeContextStaleness,
  groupAcceptedByBranch,
  lineageFingerprint,
  oneLine,
  parseNodeKey,
  precedingModules,
  renderGoalPrompt,
  renderLineagePrompt,
  summarizeHandoff,
} from '../lib/node-lineage.mjs'

/* ----------------------------- 0. 节点键 ----------------------------- */

assert.deepEqual(parseNodeKey('goal'), { kind: 'goal', module: '', branch: '' })
assert.deepEqual(parseNodeKey('module:M20'), { kind: 'module', module: 'M20', branch: '' })
assert.deepEqual(parseNodeKey('branch:M20/B20-03'), {
  kind: 'branch',
  module: 'M20',
  branch: 'B20-03',
})
assert.equal(parseNodeKey('branch:M20'), null, '分支键缺分支 id 必须解析失败')
assert.equal(parseNodeKey(''), null)

/* ------------------------------ 1. 数据构造 ------------------------------ */

const HANDOFFS = {
  'modules/M10/handoffs/HANDOFF-A-v2.md': `# 交接

## 1. 本分支解决的问题
M10 的 A 分支：确定入排队列的时间零点。

## 4. 关键结果
采用 ICU 入院 24 小时内首次补磷记录；缺失率 3.1%。
`,
  'modules/M10/handoffs/HANDOFF-A-v1.md': `# 交接

## 4. 关键结果
旧版结论：采用首次化验时间。
`,
  'modules/M20/handoffs/HANDOFF-B-v1.md': `# 交接

## 1. 本分支解决的问题
M20 的 B 分支：构建检索式。

## 4. 关键结果
PubMed 检索式覆盖 1,842 篇；去重后 1,203 篇。
`,
  'modules/M30/handoffs/HANDOFF-C-v1.md': `# 交接

## 4. 关键结果
M30 的 C 分支：完成协变量平衡表（SMD < 0.1）。
`,
  'modules/M30/handoffs/HANDOFF-PENDING.md': `# 交接

## 4. 关键结果
这条还没被研究者确认，绝不能当成果下传。
`,
}

const readText = (rel) => HANDOFFS[rel] || ''

const LEDGER = {
  handoffs: [
    { module: 'M10', branch: 'A', stream: 'A', version: 1, status: 'ACCEPTED', path: 'modules/M10/handoffs/HANDOFF-A-v1.md' },
    { module: 'M10', branch: 'A', stream: 'A', version: 2, status: 'ACCEPTED', path: 'modules/M10/handoffs/HANDOFF-A-v2.md' },
    { module: 'M20', branch: 'B', stream: 'B', version: 1, status: 'ACCEPTED', path: 'modules/M20/handoffs/HANDOFF-B-v1.md' },
    { module: 'M30', branch: 'C', stream: 'C', version: 1, status: 'ACCEPTED', path: 'modules/M30/handoffs/HANDOFF-C-v1.md' },
    { module: 'M30', branch: 'PENDING', stream: 'PENDING', version: 1, status: 'PROVISIONAL', path: 'modules/M30/handoffs/HANDOFF-PENDING.md' },
    { module: 'M40', branch: 'D', stream: 'D', version: 1, status: 'DRAFT', path: 'modules/M40/handoffs/HANDOFF-D-v1.md' },
  ],
}

const STATE = {
  project: { id: 'p', title: '示例课题', goal: '早期补磷是否改善预后' },
  modules: [
    { id: 'M10', name: '方案设计' },
    { id: 'M20', name: '文献检索' },
    { id: 'M30', name: '队列定义' },
    { id: 'M40', name: '统计分析' },
  ],
  branches: [
    { id: 'A', module: 'M10' },
    { id: 'B', module: 'M20' },
    { id: 'C', module: 'M30' },
    { id: 'C1', module: 'M30', parent: 'C' },
    { id: 'C2', module: 'M30', parent: 'C1' },
    { id: 'D', module: 'M40' },
  ],
}

/* --------------------- 2. 只有已验收成果可被继承 --------------------- */

const accepted = acceptedHandoffs(LEDGER)
assert.equal(accepted.length, 4, '只有 4 条 ACCEPTED 可继承（PROVISIONAL/DRAFT 必须被排除）')
assert.ok(
  accepted.every((item) => item.status === 'ACCEPTED'),
  '继承集合里不能混入未验收交接',
)
assert.equal(accepted[0].version, 2, '同一分支应优先取最新版本')

const grouped = groupAcceptedByBranch(LEDGER)
assert.equal(grouped.size, 3, '按 module/branch 归组后应是 3 个分支')
assert.equal(grouped.get('M10/A').version, 2, 'A 分支必须取 v2 而不是 v1')
assert.equal(
  grouped.has('M30/PENDING'),
  false,
  '未验收的 PENDING 分支不能出现在可继承集合里',
)

/* ------------------------ 3. 祖先链与主支顺序 ------------------------ */

const chain = ancestorChain(STATE.branches, 'C2')
assert.deepEqual(chain.map((b) => b.id), ['C', 'C1'], '祖先链必须是「根 → 直接父」')
assert.deepEqual(ancestorChain(STATE.branches, 'A'), [], '直接从主支分出的分支没有祖先')
// 环形 parent 不得死循环
assert.doesNotThrow(
  () => ancestorChain([{ id: 'x', parent: 'y' }, { id: 'y', parent: 'x' }], 'x'),
  '环形 parent 必须能安全退出',
)

assert.deepEqual(
  precedingModules([], STATE.modules, 'M30').map((m) => m.id),
  ['M10', 'M20'],
  'M30 的前序主支必须是 M10、M20（不含自己与后续）',
)
assert.deepEqual(precedingModules([], STATE.modules, 'M10'), [], '第一个主支没有前序')
assert.deepEqual(
  precedingModules([{ module: 'M20' }, { module: 'M10' }], STATE.modules, 'M10').map((m) => m.id),
  ['M20'],
  '有 spine 时必须按 spine 顺序算，而不是按 modules 顺序',
)

/* -------------------------- 4. 分支谱系组装 -------------------------- */

const lineage = buildBranchLineage({
  node: { module: 'M30', branch: 'C2' },
  state: STATE,
  ledger: LEDGER,
  readText,
})

assert.deepEqual(lineage.node, { module: 'M30', branch: 'C2' })

// ① 前序主支：M10、M20 的已验收成果
assert.deepEqual(
  lineage.preceding.map((item) => `${item.module}/${item.branch}`),
  ['M10/A', 'M20/B'],
  '前序主支必须按主支先后顺序列出',
)
assert.match(lineage.preceding[0].result, /24 小时内首次补磷记录/, '必须取 A 分支 v2 的结论')
assert.doesNotMatch(lineage.preceding[0].result, /首次化验时间/, '绝不能混入被 v2 取代的旧结论')

// ② 本主支兄弟：M30 的 C（不含 C2 自己）
assert.deepEqual(
  lineage.siblings.map((item) => item.branch),
  ['C'],
  '本主支兄弟成果里不能包含自己',
)
assert.match(lineage.siblings[0].result, /SMD < 0\.1/, '必须取到 C 分支的结论')

// ③ 祖先链：C → C1（C 有成果，C1 没有）
assert.deepEqual(
  lineage.ancestors.map((item) => item.branch),
  ['C', 'C1'],
  '祖先链顺序必须是根 → 直接父',
)
assert.equal(lineage.ancestors[0].pending, undefined, 'C 有已验收成果，不应标 pending')
assert.equal(lineage.ancestors[1].pending, true, 'C1 无成果时必须标记 pending 而不是编造')

// ④ 自己还没有成果
assert.equal(lineage.self, null, 'C2 尚无已验收成果')
assert.deepEqual(lineage.counts, { preceding: 2, siblings: 1, ancestors: 2, hasSelf: false })

/* --------------------- 5. 未验收内容绝不进入谱系 --------------------- */

const flat = JSON.stringify(lineage)
assert.doesNotMatch(flat, /绝不能当成果下传/, '未验收的 PENDING 内容不得进入谱系')
assert.equal(lineage.preceding.some((item) => item.branch === 'D'), false, '后续主支 M40 不能被当前节点继承')

/* -------------------------- 6. 谱系提示文本 -------------------------- */

const prompt = renderLineagePrompt(lineage)
assert.match(prompt, /【递归分支结果（逐级继承，只含已验收成果）】/, '提示必须有明确标题')
assert.match(prompt, /① 前序主支成果（2 条）/, '必须标出前序主支条数')
assert.match(prompt, /② 本主支其它分支成果（1 条）/, '必须标出本主支兄弟条数')
assert.match(prompt, /③ 祖先分支链（根 → 直接父，共 2 级）/, '必须标出祖先链级数')
assert.match(prompt, /④ 本分支成果：（尚无已验收成果/, '自己没成果时必须说实话')
assert.match(prompt, /不要引用其它主支或旁系分支的未验收内容/, '必须写明引用边界')
assert.doesNotMatch(prompt, /DRAFT|PROVISIONAL/, '提示里不应出现未验收状态')

// 限长必须生效且不撕裂结构
const clipped = renderLineagePrompt(lineage, { maxChars: 200 })
assert.ok(clipped.length <= 200, `限长必须是硬上限（实际 ${clipped.length}）`)
assert.match(clipped, /已截断/, '截断必须显式标注')

// 空谱系也要给出可读结构，而不是空白
const emptyPrompt = renderLineagePrompt(
  buildBranchLineage({ node: { module: 'M10', branch: 'A' }, state: { modules: [], branches: [] }, ledger: { handoffs: [] }, readText }),
)
assert.match(emptyPrompt, /本主支是最早的主支，无前序/, '第一个主支必须说明无前序')
assert.match(emptyPrompt, /本分支直接从主支分出/, '无祖先时必须说明来源')

/* ---------------------- 7. 目标节点：不伪造继承链 ---------------------- */

const goal = buildGoalLineage({
  state: STATE,
  ledger: LEDGER,
  goalCard: {
    title: '早期补磷',
    question: '早期补磷是否降低 28 天死亡率',
    hypotheses: 'H1 有获益；H2 仅在高危亚组获益',
    falsifier: '若校正后 HR 跨 1 且 95%CI 上限 < 1.05 则推翻',
    nextAction: '补做 IPTW 截尾敏感性分析',
  },
  readText,
})

assert.equal(goal.counts.accepted, 3, '目标节点应汇总 3 个已验收分支')
assert.match(goal.falsifier, /HR 跨 1/, '目标必须带可观测推翻条件')
assert.match(goal.hypotheses, /H1/, '目标必须带竞争性解释')

const goalPrompt = renderGoalPrompt(goal)
assert.match(goalPrompt, /【研究目标与全局成果（只含已验收）】/)
assert.match(goalPrompt, /推翻条件：若校正后 HR 跨 1/, '提示里必须带推翻条件')
assert.match(goalPrompt, /已验收成果（3 条，按分支）/, '必须列出全局已验收成果')
assert.doesNotMatch(goalPrompt, /绝不能当成果下传/, '目标提示也不得混入未验收内容')
assert.doesNotMatch(goalPrompt, /① 前序主支/, '目标节点不能伪造主支继承链')

// 目标卡缺失时必须显式提示补推翻条件，而不是静默通过
const bareGoal = renderGoalPrompt(buildGoalLineage({ state: {}, ledger: { handoffs: [] }, readText }))
assert.match(bareGoal, /推翻条件：（缺失，必须补）/, '缺推翻条件必须显式提示')

/* ------------------------------ 8. 工具函数 ------------------------------ */

assert.equal(oneLine('a\n\nb   c', 100), 'a b c', 'oneLine 必须压成单行')
assert.equal(oneLine('abcdefghij', 5), 'abcd…', 'oneLine 必须在限长处加省略号')
assert.deepEqual(
  summarizeHandoff(readText, 'modules/M10/handoffs/HANDOFF-A-v2.md'),
  {
    problem: 'M10 的 A 分支：确定入排队列的时间零点。',
    result: '采用 ICU 入院 24 小时内首次补磷记录；缺失率 3.1%。',
  },
  '交接摘要必须取到 §1 与 §4',
)
assert.deepEqual(summarizeHandoff(() => '', 'x'), { problem: '', result: '' }, '读不到文件时必须返回空值而不是抛错')
assert.deepEqual(
  summarizeHandoff(() => { throw new Error('boom') }, 'x'),
  { problem: '', result: '' },
  '读取抛错必须被吞掉（谱系是辅助视图）',
)

/* ---------------------- 9. 谱系指纹（上下文过期判定） ---------------------- */

const fp1 = lineageFingerprint(lineage)
const fp2 = lineageFingerprint(buildBranchLineage({ node: { module: 'M30', branch: 'C2' }, state: STATE, ledger: LEDGER, readText }))
assert.equal(fp1, fp2, '同一条成果重复计算必须得到同一指纹（否则会误报过期）')

const changedLedger = {
  handoffs: [
    ...LEDGER.handoffs,
    { module: 'M30', branch: 'C1', stream: 'C1', version: 1, status: 'ACCEPTED', path: 'modules/M30/handoffs/HANDOFF-C1-v1.md' },
  ],
}
const fp3 = lineageFingerprint(buildBranchLineage({ node: { module: 'M30', branch: 'C2' }, state: STATE, ledger: changedLedger, readText }))
assert.notEqual(fp1, fp3, '祖先分支新验收一条成果后指纹必须变化（触发下级重新注入）')

const fpPending = lineageFingerprint(
  buildBranchLineage({
    node: { module: 'M30', branch: 'C2' },
    state: STATE,
    ledger: { handoffs: [...LEDGER.handoffs, { module: 'M30', branch: 'C1', stream: 'C1', version: 2, status: 'PROVISIONAL', path: 'x' }] },
    readText,
  }),
)
assert.equal(fpPending, fp1, '未验收成果不得改变指纹（否则会无谓触发重新注入）')

/* --------------- 10. 上下文过期判定（试点主动提示规则） --------------- */

const DAY = 24 * 60 * 60 * 1000
const T0 = Date.parse('2026-01-01T00:00:00.000Z')

const staleState = {
  modules: [
    { id: 'M10', name: '方案' },
    { id: 'M20', name: '检索' },
  ],
  branches: [
    { id: 'A', module: 'M10' },
    { id: 'B', module: 'M20' },
    { id: 'B1', module: 'M20', parent: 'B' },
  ],
}
const staleLedger = {
  handoffs: [
    {
      module: 'M10',
      branch: 'A',
      stream: 'A',
      version: 1,
      status: 'ACCEPTED',
      path: 'modules/M10/handoffs/HANDOFF-A-v1.md',
      decided_at: new Date(T0).toISOString(),
    },
    {
      module: 'M20',
      branch: 'B',
      stream: 'B',
      version: 1,
      status: 'ACCEPTED',
      path: 'modules/M20/handoffs/HANDOFF-B-v1.md',
      decided_at: new Date(T0 + 3 * DAY).toISOString(),
    },
  ],
}

// B1 的上下文比上游 B 的验收时间更早 → 过期
const stale = computeContextStaleness({
  state: staleState,
  ledger: staleLedger,
  contexts: {
    'M20/B1': T0 + DAY, // 上游 B 在 T0+3d 验收，晚于它
    'M20/B': T0 + 10 * DAY, // 自己比上游新，不过期
    'M10/A': T0 + DAY, // 第一个主支没有上游，不过期
  },
})
assert.equal(stale.length, 1, '只有 B1 过期（M10/A 无上游、M20/B 自己最新）')
assert.equal(stale[0].key, 'M20/B1')
assert.match(stale[0].reason, /上游成果 M20\/B v1/, '必须指出是哪条上游成果导致的')
assert.equal(stale[0].newerAt, new Date(T0 + 3 * DAY).toISOString(), '必须给出上游验收时间')

// 没有 CONTEXT.md 的分支不参与判定（不猜测）
assert.deepEqual(
  computeContextStaleness({ state: staleState, ledger: staleLedger, contexts: {} }),
  [],
  '缺少 CONTEXT.md 的 mtime 时不得产过期提示',
)

// 未验收成果不得触发提示
const provisional = {
  handoffs: [
    ...staleLedger.handoffs.map((h) => ({ ...h, status: 'PROVISIONAL' })),
  ],
}
assert.deepEqual(
  computeContextStaleness({ state: staleState, ledger: provisional, contexts: { 'M20/B1': T0 + DAY } }),
  [],
  '未验收成果不能触发过期提示',
)

// 上限生效
const many = computeContextStaleness({
  state: { modules: [{ id: 'M10' }, { id: 'M20' }], branches: Array.from({ length: 5 }, (_, i) => ({ id: `X${i}`, module: 'M20' })) },
  ledger: {
    handoffs: [
      {
        module: 'M10',
        branch: 'A',
        version: 1,
        status: 'ACCEPTED',
        path: 'p',
        decided_at: new Date(T0 + 5 * DAY).toISOString(),
      },
    ],
  },
  contexts: Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`M20/X${i}`, T0])),
  limit: 2,
})
assert.equal(many.length, 2, 'limit 必须生效，避免一次刷出大量提示')

console.log(
  'Node lineage checks passed: accepted-only inheritance, latest-version grouping, preceding/sibling/ancestor levels, root-to-parent order, bounded prompt, goal lineage without fabricated chain.',
)