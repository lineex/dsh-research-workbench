#!/usr/bin/env node
/**
 * 独立会话键回归：研究目标 / 主支 / 分支 / **动作按钮** 四类都要能各自绑定会话。
 *
 * 需求原文：每个分支、主支、研究目标，以及工作台任何一个可与人沟通的按钮，
 * 都可以创建一个单独的会话（单独的智能体）。因此键语法必须覆盖 action:，
 * 并且与宿主 normalizeSessionKey 完全一致——否则查不到已绑定会话。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ACTION_ID_RE,
  NODE_ACTION,
  NODE_BRANCH,
  NODE_GOAL,
  NODE_MODULE,
  actionKeyOf,
  describeSessionKey,
  nodeKeyOf,
  parseNodeKey,
  sanitizeActionId,
} from '../src/core/node-sessions.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..')

/* ------------------------- 1. 生成键 ------------------------- */

assert.equal(nodeKeyOf({ kind: NODE_GOAL }), 'goal')
assert.equal(nodeKeyOf({ kind: NODE_MODULE, module: 'M40' }), 'module:M40')
assert.equal(nodeKeyOf({ kind: NODE_BRANCH, module: 'M40', branch: 'B40-01' }), 'branch:M40/B40-01')
assert.equal(nodeKeyOf({ kind: NODE_ACTION, action: 'graft' }), 'action:graft')
assert.equal(nodeKeyOf({ kind: NODE_ACTION, action: 'cohort-audit' }), 'action:cohort-audit')

// 参数不完整必须返回空串（不能造出半截键）
assert.equal(nodeKeyOf({ kind: NODE_ACTION }), '')
assert.equal(nodeKeyOf({ kind: NODE_ACTION, action: '  ' }), '')
assert.equal(nodeKeyOf({ kind: NODE_BRANCH, module: 'M40' }), '')

/* ------------------------- 2. 解析键 ------------------------- */

assert.deepEqual(parseNodeKey('goal'), { kind: NODE_GOAL, module: '', branch: '' })
assert.deepEqual(parseNodeKey('action:graft'), { kind: NODE_ACTION, module: '', branch: '', action: 'graft' })
assert.equal(parseNodeKey('action:'), null, '空动作键必须判非法')
assert.equal(parseNodeKey('module:M40').kind, NODE_MODULE)
assert.equal(parseNodeKey('branch:M40/B40-01').kind, NODE_BRANCH)
assert.equal(parseNodeKey('branch:M40/B40-01').branch, 'B40-01')
assert.equal(parseNodeKey('nonsense'), null)

// 往返一致
for (const input of [
  { kind: NODE_GOAL },
  { kind: NODE_MODULE, module: 'M10' },
  { kind: NODE_BRANCH, module: 'M10', branch: 'B10-02' },
  { kind: NODE_ACTION, action: 'review-r1' },
]) {
  const key = nodeKeyOf(input)
  const parsed = parseNodeKey(key)
  assert.ok(parsed, `键必须可解析：${key}`)
  assert.equal(parsed.kind, input.kind, `往返后种类一致：${key}`)
}

/* --------------- 3. 与宿主 normalizeSessionKey 完全一致 --------------- */

const hostSource = fs.readFileSync(path.join(repo, 'lib', 'host.js'), 'utf8')
const start = hostSource.indexOf('function normalizeSessionKey(value) {')
assert.ok(start > 0, 'host.js 必须保留 normalizeSessionKey')
let depth = 0
let end = start
for (let i = start; i < hostSource.length; i += 1) {
  const ch = hostSource[i]
  if (ch === '{') depth += 1
  else if (ch === '}') {
    depth -= 1
    if (depth === 0) {
      end = i + 1
      break
    }
  }
}
const idReLine = hostSource.match(/const ID_RE = .+/)[0]
const actionReLine = hostSource.match(/const ACTION_ID_RE = .+/)[0]
const fnSource = `${idReLine}\n${actionReLine}\n${hostSource.slice(start, end)}\nreturn normalizeSessionKey`

// eslint-disable-next-line no-new-func
const hostNormalize = new Function(fnSource)()

const keys = ['goal', 'module:M40', 'branch:M40/B40-01', 'action:graft', 'action:review-r1']
for (const key of keys) {
  assert.equal(hostNormalize(key), key, `宿主必须接受键：${key}（实际 ${hostNormalize(key)}）`)
}

// 非法键两侧都必须拒绝，避免客户端造出宿主不认的键
// 注意 `branch:M40` 是宿主的历史兼容写法（无模块前缀），故不列入
for (const bad of ['', 'action:', 'nonsense', 'module:']) {
  assert.equal(hostNormalize(bad), null, `宿主必须拒绝：${JSON.stringify(bad)}`)
  assert.equal(parseNodeKey(bad), null, `客户端必须拒绝：${JSON.stringify(bad)}`)
}

/* --------------- 4. 动作入口 id 归一化（按钮 → 合法键） --------------- */

assert.equal(sanitizeActionId('graft'), 'graft')
assert.equal(sanitizeActionId('Review R1 / 成果'), 'review-r1', '空格、斜杠与中文必须折叠成合法 id')
assert.equal(sanitizeActionId('  GoAL-讨论  '), 'goal', '尾部非法字符要裁掉')
assert.equal(sanitizeActionId('---'), '', '全是非法字符时必须返回空串')
assert.equal(sanitizeActionId(''), '')
assert.equal(sanitizeActionId('研究目标讨论'), '', '纯中文标签不能直接当 id（必须由入口给 ASCII id）')
assert.equal(sanitizeActionId('a'.repeat(60)).length, 40, '超长 id 必须截断到宿主上限 40')
assert.ok(ACTION_ID_RE.test(sanitizeActionId('a'.repeat(60))), '截断后必须仍满足宿主 ACTION_ID_RE')
assert.ok(ACTION_ID_RE.test('a'), '单字符 id 合法')
assert.ok(!ACTION_ID_RE.test('a'.repeat(41)), '41 字符必须被宿主 regex 拒绝')

assert.equal(actionKeyOf('goal-discussion'), 'action:goal-discussion')
assert.equal(actionKeyOf('Mainline Plan'), 'action:mainline-plan')
assert.equal(actionKeyOf('研究目标讨论'), '', '无法归一化的入口不给键，避免造出半截键')

/* --------------- 5. 会话徽标描述（中栏显示「谁的会话」） --------------- */

assert.equal(describeSessionKey('goal').label, '研究目标')
assert.equal(describeSessionKey('module:M40').label, '主支 M40')
assert.equal(describeSessionKey('branch:M40/B40-01').label, '分支 B40-01')
assert.equal(describeSessionKey('branch:M40/B40-01').isAction, false)
const actionInfo = describeSessionKey('action:mainline-plan', { labels: { 'mainline-plan': 'AI 主线讨论' } })
assert.equal(actionInfo.label, 'AI 主线讨论', '动作入口必须显示入口名，而不是裸 id')
assert.equal(actionInfo.isAction, true)
// 刷新后内存标签丢失，内置入口仍必须显示稳定名字（不能退化成一串 id）
assert.equal(describeSessionKey('action:goal-discussion').label, '研究目标讨论')
assert.equal(describeSessionKey('action:mainline-plan').label, 'AI 主线讨论')
assert.equal(describeSessionKey('action:unknown-entry').label, '入口 unknown-entry')
assert.equal(describeSessionKey('nonsense'), null)

// 动作键必须与同名节点键互不覆盖（同一分支的「讨论」不能顶掉分支自己的会话）
assert.notEqual(actionKeyOf('branch:M40/B40-01'), 'branch:M40/B40-01')
assert.notEqual(nodeKeyOf({ kind: NODE_ACTION, action: 'goal' }), nodeKeyOf({ kind: NODE_GOAL }))

/* --------------- 6. 生成的动作键宿主必须全部接受 --------------- */

for (const actionId of ['goal-discussion', 'mainline-plan', 'branch-directive', 'review-r1']) {
  const key = actionKeyOf(actionId)
  assert.ok(key, `必须生成动作键：${actionId}`)
  assert.equal(hostNormalize(key), key, `宿主必须接受动作键：${key}`)
  assert.equal(parseNodeKey(key).kind, NODE_ACTION, `客户端必须解析动作键：${key}`)
}
assert.equal(hostNormalize(`action:${'x'.repeat(41)}`), null, '超过 40 字符的动作键宿主必须拒绝')

/* --------------- 7. 界面确实把入口接到独立会话 --------------- */

const panelSource = fs.readFileSync(path.join(repo, 'src', 'WorkbenchPanel.js'), 'utf8')
const fishboneSource = fs.readFileSync(path.join(repo, 'src', 'views', 'FishboneView.js'), 'utf8')
assert.ok(
  /openActionSession\('goal-discussion'/.test(panelSource),
  '「研究目标讨论」入口必须打开自己的 action 会话',
)
assert.ok(
  /openActionSession\('mainline-plan'/.test(panelSource),
  '「AI 主线讨论」入口必须打开自己的 action 会话',
)
assert.ok(/describeSessionKey\(/.test(panelSource), '中栏必须显示当前会话身份徽标')
assert.ok(
  /sessionFocus/.test(panelSource) && /setSessionFocus\(''\)/.test(panelSource),
  '必须有「退出动作入口会话、回到节点会话」的路径',
)

/* --------------- 8. 过期绑定必须能自愈（用户真机故障） --------------- */

assert.ok(
  /bridge\.retainSession\(sessionId\)/.test(panelSource) && /unknown session/i.test(panelSource),
  '绑定必须先用官方 sessions.retain 探测：unknown session 才说明旧绑定已过期',
)
assert.ok(
  /staleReplaced/.test(panelSource) && /原绑定的会话已不存在/.test(panelSource),
  '过期绑定被替换时必须如实告知用户，而不是显示「未连接」',
)
assert.ok(
  /setSessionIssue/.test(panelSource) && /lastRetainError/.test(panelSource),
  '连不上时要显示真实原因（retain 失败原因），不能静默失败',
)
assert.ok(/重试连接/.test(fishboneSource), '中间栏必须提供「重试连接」入口')
assert.ok(/sessionIssue/.test(fishboneSource), '中间栏必须显示连接失败原因')

/* --- 会话绑定 effect 不能依赖整个 injected 对象（宿主每次渲染都给新 kit 对象） --- */
assert.match(
  panelSource,
  /\[activeSessionKey, sessionFocus, rootPath, sessionBridgeRef, sessionRetryNonce, resolveSessionWaiter, prefillComposerDraft\]/,
  '绑定 effect 必须依赖稳定的 sessionBridgeRef，而不是整个 injected：否则每次宿主重渲染都会取消/释放引用，中栏永远显示不出来',
)
assert.doesNotMatch(
  panelSource,
  /\[activeSessionKey, sessionFocus, rootPath, injected,/,
  '绑定 effect 不得以整个 injected 对象为依赖',
)
const bridgeSource = fs.readFileSync(path.join(repo, 'src', 'core', 'node-sessions.js'), 'utf8')
assert.ok(/async hasSession\(/.test(bridgeSource), '桥必须提供 hasSession 判定')
assert.ok(
  /sessions\.retain\(id, \{ source: 'researchWorkbench' \}\)/.test(bridgeSource),
  '必须用官方 sessions.retain 获取 SessionReference',
)

/* --------- 9. 点击不自动开始：上下文只能预填草稿，不能自动发送 --------- */
assert.ok(
  /setSessionDraft\(sessionId, contextText\)/.test(panelSource),
  '打开节点只能把上下文预填到输入框草稿（setSessionDraft），不能自动 prompt',
)
assert.doesNotMatch(
  panelSource,
  /promptSession\(sessionId, contextText\)/,
  '绑定流程里不得把递归上下文直接发送给模型：每次点击都会烧一轮 token',
)
assert.doesNotMatch(
  panelSource,
  /promptSession\(result\.sessionId, options\.contextText\)/,
  '复用会话/上级成果更新时也只能预填草稿，不得自动发送上下文',
)
assert.ok(
  /sendContext: true[\s\S]{0,80}promptSession/.test(bridgeSource) || /opts\.sendContext === true/.test(bridgeSource),
  '只有显式 sendContext 才允许 promptSession（用户按发送/指令）',
)
assert.ok(
  /上下文已预填/.test(panelSource) && /未自动发送/.test(panelSource),
  '提示文案必须告诉用户「已预填、未发送」，否则用户会以为 AI 已开始',
)

console.log(
  'Node session key checks passed: goal/module/branch/action keys round-trip and match host normalizeSessionKey exactly, including action:<id> for any button-owned agent session.',
)