#!/usr/bin/env node
/** Focused UI regressions for goal-card mounting and pending-result actions. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { renderFishboneView } from '../src/views/FishboneView.js'
import { renderGraftDialog } from '../src/components/FishboneDialogs.js'
import { renderResultsView } from '../src/views/ResultsView.js'
import {
  clearSavedGoalDraft,
  goalDraftBelongsToProject,
  normalizeProjectRootIdentity,
  pendingGoalDraft,
  projectRootIdentityChanged,
  selectGoalDraftForProject,
  storeGoalDraft,
} from '../src/core/goal-drafts.js'
import { createRequestGeneration } from '../src/core/request-generation.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const panelSource = fs.readFileSync(path.join(here, '..', 'src', 'WorkbenchPanel.js'), 'utf8')
assert.notEqual(normalizeProjectRootIdentity('/data/StudyA'), normalizeProjectRootIdentity('/data/studya'), 'POSIX project roots are case-sensitive')
assert.equal(normalizeProjectRootIdentity('C:\\Research\\StudyA'), normalizeProjectRootIdentity('c:/research/studya'), 'Windows drive paths are case-insensitive')
assert.equal(normalizeProjectRootIdentity('C:'), normalizeProjectRootIdentity('c:'), 'Windows bare drive roots are case-insensitive')
assert.equal(normalizeProjectRootIdentity('\\\\Server\\Share\\StudyA'), normalizeProjectRootIdentity('\\\\server\\share\\studya'), 'Windows UNC paths are case-insensitive')
assert.notEqual(normalizeProjectRootIdentity('//server/share/StudyA'), normalizeProjectRootIdentity('//server/share/studya'), 'POSIX double-slash roots remain case-sensitive')

function h(type, props, ...children) {
  return {
    type,
    props: props || {},
    children: children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false),
  }
}

function walk(node, visitor) {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visitor)
    return
  }
  if (!node || typeof node !== 'object') return
  visitor(node)
  if (node.children) walk(node.children, visitor)
}

function findNode(root, predicate) {
  let found = null
  walk(root, (node) => {
    if (!found && predicate(node)) found = node
  })
  return found
}

// The Workbench must pass the stateful editor into the rendered fishbone stage,
// not merely create a detached React element.
assert.match(panelSource, /const goalCardNode = goalOpen[\s\S]*?const fishboneCommonProps = \{\s*goalCardNode,/, 'WorkbenchPanel should pass the open editor node into FishboneView')
assert.match(panelSource, /projectRootIdentityChanged\(previousRoot, nextRoot\)[\s\S]*?resetGoalEditorContext\(\)/, 'every identity transition, including an empty-root transition, should reset project UI context')
assert.match(panelSource, /goalCardRequestGate\.current\.begin\(\)[\s\S]*?goalCardRequestGate\.current\.isCurrent\(requestId\)/, 'goal-card loads should reject stale request generations')
assert.match(panelSource, /goalDraftBelongsToProject\(entry, target\)[\s\S]*?postGoalCard\(/, 'saving should verify draft ownership before POST')
assert.match(panelSource, /currentGoalMeta = goalDraftBelongsToProject\(\{ project: goalMeta\.project \}, target\)/, 'mainline prompt metadata should be scoped to its project')
assert.match(panelSource, /goalDraftRef\.current = \{ project: '', draft: \{ card: \{\}, layers: \[\] \}, dirty: false \}/, 'project reset should clear rendered goal state without clearing the per-project cache')

let editorOpened = false
const fishboneProps = {
  mode: 'stage',
  fishbone: {
    head: { title: 'Example', goal: 'Test a falsifiable research question' },
    spine: [],
    ribs: [],
    totals: {},
  },
  onOpenGoalCard: () => { editorOpened = true },
}
const initialStage = renderFishboneView(h, fishboneProps)
const goalTile = findNode(initialStage, (node) => node.props && node.props.className === 'rdw-goal-card')
assert.ok(goalTile && typeof goalTile.props.onClick === 'function', 'goal tile should have an interactive open handler')
assert.equal(findNode(initialStage, (node) => node.props && node.props.className === 'rdw-goal-editor-pane'), null, 'editor should be closed before the goal click')
goalTile.props.onClick()
assert.equal(editorOpened, true, 'clicking the goal tile should open the goal editor')
const goalEditor = h('div', { className: 'rdw-goal-card-view' }, 'goal editor')
const openedStage = renderFishboneView(h, Object.assign({}, fishboneProps, { goalCardNode: goalEditor }))
const goalPane = findNode(openedStage, (node) => node.props && node.props.className === 'rdw-pane-middle rdw-pane-focus rdw-goal-editor-pane')
assert.ok(goalPane, '打开目标卡时应把编辑器放进中栏（左右分栏）')
assert.ok(findNode(goalPane, (node) => node === goalEditor), 'goal editor node should be mounted inside the middle pane')
// 硬要求：原生会话窗口最重要——编辑目标卡时不能把会话窗口卸载/藏掉。
const sessionSlot = findNode(openedStage, (node) => node.props && node.props.key === 'middle-session-slot')
assert.ok(sessionSlot, '编辑器打开时中栏必须保留固定的原生会话槽位')
assert.ok(
  findNode(sessionSlot, (node) => node.props && node.props.className === 'rdw-chat-tabs-bar'),
  '编辑器打开时原生会话区（对话/轨迹与输入框）必须仍然渲染，不能被编辑器替换',
)
assert.ok(
  findNode(openedStage, (node) => node.props && node.props.className === 'rdw-chat-tabs-bar'),
  '中栏原生会话在编辑器打开时仍可见（不依赖条件渲染）',
)
const goalRightPane = findNode(openedStage, (node) => node.props && node.props.className === 'rdw-pane right rdw-goal-context-pane')
assert.ok(goalRightPane, 'goal editing should show contextual help rather than the branch result inspector')
assert.equal(findNode(goalRightPane, (node) => node.type === 'button'), null, 'goal edit mode must not expose branch merge actions')

// The goal editor is a view over the panel-owned draft. Closing/reopening must
// preserve unsaved text for this project, while a successful save clears only
// the exact version that was persisted (not a newer edit made in flight).
const goalDraftCache = new Map()
const projectDraft = { project: 'C:/project-a', draft: { card: { question: 'draft question' }, layers: [] }, dirty: true }
storeGoalDraft(goalDraftCache, projectDraft)
assert.equal(pendingGoalDraft(goalDraftCache, 'C:/project-a'), projectDraft, 'dirty draft should be available when editor reopens')
assert.equal(pendingGoalDraft(goalDraftCache, 'C:/project-b'), null, 'draft cache must be scoped to its project')
const newerDraft = { card: { question: 'newer edit' }, layers: [] }
storeGoalDraft(goalDraftCache, { ...projectDraft, draft: newerDraft })
assert.equal(clearSavedGoalDraft(goalDraftCache, 'C:/project-a', projectDraft.draft), false, 'saving an older snapshot must not clear newer edits')
assert.equal(pendingGoalDraft(goalDraftCache, 'C:/project-a').draft, newerDraft, 'newer edit remains cached')
assert.equal(clearSavedGoalDraft(goalDraftCache, 'C:/project-a', newerDraft), true, 'saved current draft should clear from cache')
assert.equal(pendingGoalDraft(goalDraftCache, 'C:/project-a'), null, 'saved draft is no longer pending')

assert.equal(normalizeProjectRootIdentity(' C:\\Research\\Project-A\\ '), 'c:/research/project-a', 'project identities should normalize case, separators, whitespace, and trailing slashes')
assert.equal(projectRootIdentityChanged('C:/Project-A/', 'c:\\project-a'), false, 'canonical equivalent roots should retain the same identity')
assert.equal(projectRootIdentityChanged('', 'C:/Project-A'), true, 'empty-root to project transition must be detected')
const slashCache = new Map()
const slashDraft = { project: 'C:\\Research\\Project-A\\', draft: { card: { question: 'preserve me' }, layers: [] }, dirty: true }
storeGoalDraft(slashCache, slashDraft)
assert.equal(pendingGoalDraft(slashCache, 'c:/research/project-a'), slashDraft, 'normalized cache keys should restore drafts across equivalent root spellings')
assert.equal(clearSavedGoalDraft(slashCache, 'c:/research/project-a/', slashDraft.draft), true, 'save completion should clear the normalized cache key')
assert.equal(goalDraftBelongsToProject({ project: 'C:/project-a/' }, 'c:\\PROJECT-A'), true, 'draft ownership should use canonical project identity')
const remoteDraft = { card: { question: 'server snapshot' }, layers: [] }
const oldCapturedDraft = { project: 'C:/project-a', draft: { card: { question: 'old captured draft' }, layers: [] }, dirty: true }
const newerLiveDraft = { project: 'C:/project-a', draft: { card: { question: 'new edit' }, layers: [] }, dirty: true }
assert.equal(selectGoalDraftForProject(null, oldCapturedDraft, remoteDraft, 'C:/project-a').draft.card.question, 'old captured draft', 'live unsaved draft should beat remote data')
assert.equal(selectGoalDraftForProject(null, { ...newerLiveDraft, project: 'C:/project-b' }, remoteDraft, 'C:/project-a').draft, remoteDraft, 'another project live draft must never leak into this project')
assert.equal(selectGoalDraftForProject(null, null, remoteDraft, 'C:/project-a').draft, remoteDraft, 'without a live or cached draft, the latest server snapshot wins rather than stale captured state')

// A deferred response from an earlier open must not apply after close/reopen.
const requestGate = createRequestGeneration()
const staleRequest = requestGate.begin()
let releaseStaleResponse
const staleResponse = new Promise((resolve) => { releaseStaleResponse = resolve })
const appliedResponses = []
const applyStale = async () => {
  const result = await staleResponse
  if (requestGate.isCurrent(staleRequest)) appliedResponses.push(result)
}
const staleApplyPromise = applyStale()
requestGate.invalidate()
requestGate.begin()
releaseStaleResponse('old response')
await staleApplyPromise
assert.deepEqual(appliedResponses, [], 'deferred response after close/reopen should be discarded')

const handoffPath = 'modules/M10/handoffs/HANDOFF-analysis-v1.md'
let selectedPath = ''
let actionPayload = null
const resultsTree = renderResultsView(h, {
  project: { exists: true, title: 'Example', accepted: [] },
  resultsAvailable: true,
  results: {
    ok: true,
    attention: [],
    pending: [{ path: handoffPath, module: 'M10', stream: 'analysis', version: 1, question: 'Does the result hold?' }],
    results: [],
    modules: [],
    counts: {},
  },
  detail: null,
  onSelect: (selected) => { selectedPath = selected },
  onAction: (payload) => { actionPayload = payload },
})
const reviewButton = findNode(resultsTree, (node) => node.type === 'button' && node.children.includes('逐项审阅'))
assert.ok(reviewButton && typeof reviewButton.props.onClick === 'function', 'pending item should expose the individual review action')
reviewButton.props.onClick()
assert.equal(selectedPath, handoffPath, 'individual review should request that handoff from the caller')
assert.equal(findNode(resultsTree, (node) => node.type === 'button' && node.children.includes('接受')), null, 'no decision control should appear before the caller loads a handoff detail')

// Simulate the caller updating detail state after the selection callback and
// rendering again, matching the actual select -> fetch -> detail -> action flow.
const reviewedTree = renderResultsView(h, {
  project: { exists: true, title: 'Example', accepted: [] },
  resultsAvailable: true,
  results: {
    ok: true,
    attention: [],
    pending: [{ path: handoffPath, module: 'M10', stream: 'analysis', version: 1, question: 'Does the result hold?' }],
    results: [],
    modules: [],
    counts: {},
  },
  detail: selectedPath === handoffPath ? { path: handoffPath, data: { frontmatter: { status: 'PROVISIONAL' }, body: 'Result body' } } : null,
  onSelect: (selected) => { selectedPath = selected },
  onAction: (payload) => { actionPayload = payload },
})
const acceptButton = findNode(reviewedTree, (node) => node.type === 'button' && node.children.includes('接受'))
assert.ok(acceptButton && typeof acceptButton.props.onClick === 'function', 'loaded PROVISIONAL detail should expose accept for an explicit caller decision')
acceptButton.props.onClick()
assert.deepEqual(actionPayload, { action: 'accept', handoff: handoffPath }, 'detail action should reach the caller for explicit handling')

/* ------------------ 主动提示（右栏）与质量卡（回连确认前） ------------------ */

let openedNotice = null
const noticeStage = renderFishboneView(h, {
  mode: 'stage',
  fishbone: {
    head: { title: 'Example', goal: 'Goal' },
    spine: [{ id: 'M20', name: '检索' }],
    ribs: [{ id: 'B20-01', module: 'M20', name: '检索式', status: 'PROVISIONAL' }],
    totals: {},
  },
  selectedModule: 'M20',
  selectedRib: 'B20-01',
  notices: [
    {
      key: 'M20/B20-01',
      module: 'M20',
      branch: 'B20-01',
      reason: '上游成果 M10/A v1 于 ... 被验收，晚于本节点上下文',
    },
  ],
  noticesObserveOnly: true,
  onOpenNotice: (notice) => {
    openedNotice = notice
  },
})
const noticesBlock = findNode(noticeStage, (node) => node.props && node.props.className === 'rdw-notices')
assert.ok(noticesBlock, '右栏应渲染「上下文已过期」提示块')
const noticeRow = findNode(noticesBlock, (node) => node.props && node.props.role === 'button')
assert.ok(noticeRow && typeof noticeRow.props.onClick === 'function', '每条提示都必须可点击跳转到节点')
noticeRow.props.onClick()
assert.equal(openedNotice && openedNotice.key, 'M20/B20-01', '点击提示必须把该节点交给上层处理')

// 没有提示时不渲染空块
const noNoticeStage = renderFishboneView(h, {
  mode: 'stage',
  fishbone: { head: { title: 'x' }, spine: [{ id: 'M10' }], ribs: [], totals: {} },
  selectedModule: 'M10',
  notices: [],
})
assert.equal(findNode(noNoticeStage, (node) => node.props && node.props.className === 'rdw-notices'), null, '没有提示时不占空间')

// 质量卡：确认回连前必须展示六维结论
const quality = {
  level: 'attention',
  summary: '1 项需要留意，请结合正文判断',
  dimensions: [
    { id: 'evidence', label: '证据可核验', status: 'pass', reason: '2 个文件均带 SHA-256' },
    { id: 'risk', label: '风险披露', status: 'fail', reason: '没有写限制，等于宣称结果无条件成立' },
  ],
}
const graftTree = renderGraftDialog(h, {
  dialog: { rib: { id: 'B20-01', module: 'M20', name: '检索式', status: 'PROVISIONAL', stream: 's1', version: 1 }, reason: '', quality },
  busy: false,
  onField: () => {},
  onCancel: () => {},
  onConfirm: () => {},
})
const graftText = JSON.stringify(graftTree)
assert.match(graftText, /质量卡/, '回连确认弹窗必须展示质量卡')
assert.match(graftText, /风险披露/, '质量卡必须列出各维度')
assert.match(graftText, /没有写限制/, '质量卡必须给理由（不能只给红绿灯）')
assert.match(graftText, /确认回连主支/, '质量卡不得替代确认按钮（仍由研究者决定）')

const graftNoQuality = renderGraftDialog(h, {
  dialog: { rib: { id: 'B2', module: 'M20', name: 'x', status: 'PROVISIONAL', stream: 's', version: 1 }, reason: '' },
  busy: false,
  onField: () => {},
  onCancel: () => {},
  onConfirm: () => {},
})
assert.doesNotMatch(JSON.stringify(graftNoQuality), /质量卡/, '没有质量卡时不应渲染空卡')

// 已过期确认：必须出现在右栏，且给出原因（不能只显示一个红点）
const staleStage = renderFishboneView(h, {
  mode: 'stage',
  fishbone: { head: { title: 'x' }, spine: [{ id: 'M20' }], ribs: [], totals: {} },
  selectedModule: 'M20',
  staleApprovals: [
    {
      id: 'AP-1',
      target: { kind: 'handoff', id: 'modules/M20/handoffs/HANDOFF-B20-01-v2.md', version: '2' },
      evaluation: { stale: true, reasons: ['依赖已变化：handoff:modules/M10/handoffs/HANDOFF-A-v1.md'] },
    },
  ],
})
const staleBlock = findNode(staleStage, (node) => node.props && node.props.className === 'rdw-stale-approvals')
assert.ok(staleBlock, '右栏应渲染「确认已过期」提示块')
assert.match(JSON.stringify(staleBlock), /依赖已变化/, '过期确认必须给出原因')
assert.match(JSON.stringify(staleBlock), /HANDOFF-B20-01-v2/, '必须指出是哪条确认过期')

const noStaleStage = renderFishboneView(h, {
  mode: 'stage',
  fishbone: { head: { title: 'x' }, spine: [{ id: 'M10' }], ribs: [], totals: {} },
  selectedModule: 'M10',
  staleApprovals: [],
})
assert.equal(
  findNode(noStaleStage, (node) => node.props && node.props.className === 'rdw-stale-approvals'),
  null,
  '没有过期确认时不占空间',
)

// 科研门禁：右栏必须显示三道门禁与汇总结论
const gatesStage = renderFishboneView(h, {
  mode: 'stage',
  fishbone: { head: { title: 'x' }, spine: [{ id: 'M40' }], ribs: [], totals: {} },
  selectedModule: 'M40',
  evidenceGates: {
    cohortVersion: 'v2',
    cohortGate: { id: 'cohort-closure', label: '队列闭合', status: 'pass', reasons: ['2 项结果均基于当前队列 v2'] },
    approvalGate: { id: 'approval-freshness', label: '确认有效性', status: 'not_checked', reasons: ['还没有任何确认记录'] },
    items: [
      {
        key: 'M40/B40-01/main',
        gates: [
          {
            id: 'analysis-reproducibility',
            label: '分析可复现',
            status: 'fail',
            reasons: ['没有记录代码/脚本'],
          },
        ],
      },
    ],
    summary: { level: 'blocked', summary: '1 项门禁未通过，禁止发布', exceptionCount: 0 },
  },
})
const gatesBlock = findNode(gatesStage, (node) => node.props && node.props.className === 'rdw-gates')
assert.ok(gatesBlock, '右栏应渲染科研门禁区块')
const gatesText = JSON.stringify(gatesBlock)
assert.match(gatesText, /门禁未通过/, '有 fail 时必须明确写「门禁未通过」')
assert.match(gatesText, /分析可复现/, '必须列出具体门禁名')
assert.match(gatesText, /没有记录代码/, '必须给出失败理由')
assert.match(gatesText, /禁止发布/, '必须说明后果')
assert.match(gatesText, /队列闭合/, 'pass 的门禁也要列出')

// 有例外时不能伪装成全绿
const gatesWithException = renderFishboneView(h, {
  mode: 'stage',
  fishbone: { head: { title: 'x' }, spine: [{ id: 'M40' }], ribs: [], totals: {} },
  selectedModule: 'M40',
  evidenceGates: {
    cohortGate: { id: 'cohort-closure', label: '队列闭合', status: 'pass', reasons: [] },
    approvalGate: { id: 'approval-freshness', label: '确认有效性', status: 'warn', reasons: ['1 条确认已过期'] },
    items: [],
    summary: { level: 'attention', summary: '1 项需留意', exceptionCount: 2 },
  },
})
const exceptionText = JSON.stringify(findNode(gatesWithException, (node) => node.props && node.props.className === 'rdw-gates'))
assert.match(exceptionText, /2 项依赖例外/, '必须显示例外数量（不能悄悄放行）')
assert.match(exceptionText, /门禁需留意/, 'attention 级不能显示为通过')

// 没有门禁数据时不占空间
const noGatesStage = renderFishboneView(h, {
  mode: 'stage',
  fishbone: { head: { title: 'x' }, spine: [{ id: 'M10' }], ribs: [], totals: {} },
  selectedModule: 'M10',
})
assert.equal(
  findNode(noGatesStage, (node) => node.props && node.props.className === 'rdw-gates'),
  null,
  '没有门禁数据时不渲染空块',
)

// ---------------------------------------------------------------- 中栏会话身份
//
// 用户要求「每个节点 / 每个沟通入口都有自己的独立会话」。界面必须如实说明当前
// 显示的是谁的会话，并且不能在「还没连上」时说成已连接（那会露出宿主当前会话）。

const conversationMarker = h('div', { className: 'native-conversation-marker' }, 'native conversation')
const sessionStageProps = {
  mode: 'stage',
  fishbone: { head: { title: 'x' }, spine: [{ id: 'M40' }], ribs: [], totals: {} },
  selectedModule: 'M40',
  conversationNode: conversationMarker,
}

// ① 正在连接：显示「连接中…」并盖住回退槽位，不能显示成已连接。
const pendingStage = renderFishboneView(h, Object.assign({}, sessionStageProps, {
  sessionBound: false,
  sessionPending: true,
  activeSession: { key: 'action:goal-discussion', kind: 'action', id: 'goal-discussion', label: '研究目标讨论', isAction: true },
}))
const pendingText = JSON.stringify(pendingStage)
assert.match(pendingText, /研究目标讨论 · 连接中…/, '连接中必须如实显示，不能提前宣称「独立会话」')
assert.match(pendingText, /正在连接该节点自己的会话/, '连接中要盖住回退槽位，避免露出宿主当前会话')
assert.doesNotMatch(pendingText, /连接当前任务的原生对话/, '连接中不应同时显示「未连接」引导页')

// ② 连接失败：徽标写「未连接」，并给出重试入口（打开原生对话）。
const failedStage = renderFishboneView(h, Object.assign({}, sessionStageProps, {
  sessionBound: false,
  sessionPending: false,
  activeSession: { key: 'action:goal-discussion', kind: 'action', id: 'goal-discussion', label: '研究目标讨论', isAction: true },
}))
const failedText = JSON.stringify(failedStage)
assert.match(failedText, /研究目标讨论 · 未连接/, '没有绑定时必须写「未连接」，不能冒充独立会话')
assert.match(failedText, /连接当前任务的原生对话/, '未连接时要给出连接引导')
assert.doesNotMatch(failedText, /正在连接该节点自己的会话/, '已结束的连接不能继续显示「连接中」')

// ③ 已绑定：显示「独立会话」，动作入口额外给「返回节点会话」。
let exitCalls = 0
const boundStage = renderFishboneView(h, Object.assign({}, sessionStageProps, {
  sessionBound: true,
  sessionPending: false,
  activeSession: { key: 'action:mainline-plan', kind: 'action', id: 'mainline-plan', label: 'AI 主线讨论', isAction: true },
  onExitActiveSession: () => { exitCalls += 1 },
}))
const boundText = JSON.stringify(boundStage)
assert.match(boundText, /AI 主线讨论 · 独立会话/, '已绑定必须显示入口名 + 独立会话')
const exitButton = findNode(boundStage, (node) => node.type === 'button' && node.props && node.props.title === '回到当前选中节点自己的会话')
assert.ok(exitButton, '动作入口会话必须提供「返回节点会话」按钮')
exitButton.props.onClick()
assert.equal(exitCalls, 1, '「返回节点会话」必须真的触发退出动作入口会话')

// ④ 节点会话：同样显示节点名，但不显示「返回节点会话」。
const nodeStage = renderFishboneView(h, Object.assign({}, sessionStageProps, {
  sessionBound: true,
  sessionPending: false,
  activeSession: { key: 'branch:M40/B40-01', kind: 'branch', id: 'B40-01', label: '分支 B40-01', isAction: false },
  onExitActiveSession: () => {},
}))
const nodeText = JSON.stringify(nodeStage)
assert.match(nodeText, /分支 B40-01 · 独立会话/, '节点会话也要显示是谁的会话')
assert.equal(
  findNode(nodeStage, (node) => node.type === 'button' && node.props && node.props.title === '回到当前选中节点自己的会话'),
  null,
  '节点自己的会话不需要「返回节点会话」按钮',
)

// ⑤ 没有会话身份时不能凭空显示徽标。
const anonymousStage = renderFishboneView(h, Object.assign({}, sessionStageProps, { sessionBound: false }))
assert.doesNotMatch(JSON.stringify(anonymousStage), /· 独立会话/, '没有会话身份时不能显示「独立会话」徽标')

console.log(
  'UI regression checks passed: goal editor context and drafts; pending review selection and action forwarding; right-pane stale-context notices with jump; pre-graft quality card; stale approval banner with reasons; right-pane research gates with exception disclosure; middle-pane session identity (pending/not-connected/bound/action-exit).',
)
