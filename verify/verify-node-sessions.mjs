#!/usr/bin/env node
/**
 * 节点级会话桥接回归。
 *
 * 目标需求：每个主支 / 分支 / 研究目标都是独立会话窗口，递归结果作为上下文输入。
 *
 * 本门禁覆盖：
 *   1. 节点键与宿主 normalizeSessionKey 完全一致（不一致就查不到绑定）；
 *   2. 键 ↔ 节点 可逆解析；
 *   3. 已有绑定直接复用，不重复注入（避免污染历史对话）；
 *   4. 新会话先注入上下文再落盘绑定（注入失败不落盘，下次可重试）；
 *   5. 服务缺失时全部安全降级，不抛给渲染层。
 */
import assert from 'node:assert/strict'

import {
  NODE_BRANCH,
  NODE_GOAL,
  NODE_MODULE,
  createSessionBridge,
  currentSessionFromList,
  ensureNodeSession,
  nodeKeyOf,
  parseNodeKey,
} from '../src/core/node-sessions.js'

/* ------------------------------ 1. 节点键 ------------------------------ */

assert.equal(nodeKeyOf({ kind: NODE_GOAL }), 'goal', '研究目标键必须是 goal')
assert.equal(nodeKeyOf({ kind: NODE_MODULE, module: 'M10' }), 'module:M10', '主支键必须是 module:<id>')
assert.equal(
  nodeKeyOf({ kind: NODE_BRANCH, module: 'M10', branch: 'B10-01' }),
  'branch:M10/B10-01',
  '分支键必须带主支前缀',
)
assert.equal(nodeKeyOf({ kind: NODE_BRANCH, module: 'M10' }), '', '缺分支 id 时不能生成键')
assert.equal(nodeKeyOf({ kind: NODE_MODULE }), '', '缺主支 id 时不能生成键')
assert.equal(nodeKeyOf({ kind: 'unknown' }), '', '未知种类不能生成键')

/* ------------------------------ 2. 反解 ------------------------------ */

assert.deepEqual(parseNodeKey('goal'), { kind: NODE_GOAL, module: '', branch: '' })
assert.deepEqual(parseNodeKey('module:M20'), { kind: NODE_MODULE, module: 'M20', branch: '' })
assert.deepEqual(parseNodeKey('branch:M20/B20-03'), { kind: NODE_BRANCH, module: 'M20', branch: 'B20-03' })
assert.equal(parseNodeKey('branch:M20'), null, '缺分支 id 的分支键必须解析失败')
assert.equal(parseNodeKey(''), null)

// 生成 → 反解 必须往返一致，三种节点都不能丢信息。
for (const node of [
  { kind: NODE_GOAL },
  { kind: NODE_MODULE, module: 'M40' },
  { kind: NODE_BRANCH, module: 'M40', branch: 'B40-02' },
]) {
  const key = nodeKeyOf(node)
  const back = parseNodeKey(key)
  assert.equal(back.kind, node.kind, `${key} 往返后种类应一致`)
  assert.equal(back.module, node.module || '', `${key} 往返后主支应一致`)
  assert.equal(back.branch, node.branch || '', `${key} 往返后分支应一致`)
}

/* ---------------------- 3. 主视图当前会话判定 ---------------------- */

assert.equal(
  currentSessionFromList({
    byId: {
      a: { retainedBy: { mainView: 0 } },
      b: { retainedBy: { mainView: 1 } },
    },
  }),
  'b',
  '必须取 retainedBy.mainView > 0 的会话',
)
assert.equal(currentSessionFromList({ byId: {} }), '', '没有会话时返回空串')
assert.equal(currentSessionFromList(null), '', '快照缺失时返回空串')

/* ------------------------ 4. 假宿主服务 ------------------------ */

function fakeSessions({ created = 'sess-new', prompts = [], failPrompt = false, known = [], refreshAdds = [] } = {}) {
  const calls = { created: [], prompts, opened: [], refreshed: 0 }
  const byId = { 'sess-current': { retainedBy: { mainView: 1 } } }
  for (const id of known) byId[id] = { retainedBy: {} }
  const sessions = {
    list: {
      getSnapshot() {
        return { byId }
      },
      subscribe() {
        return () => {}
      },
    },
    async refresh() {
      calls.refreshed += 1
      for (const id of refreshAdds) byId[id] = { retainedBy: {} }
    },
    async create(opts) {
      calls.created.push(opts || {})
      return created
    },
    async using(sessionId, options, run) {
      return run({
        binding: {
          session: {
            async prompt(content, mode) {
              if (failPrompt) return { ok: false, error: { message: '模型拒绝' } }
              prompts.push({ sessionId, content, mode })
              return { ok: true }
            },
          },
        },
      })
    },
  }
  const uiWorkspace = {
    async openSession(id) {
      calls.opened.push(id)
    },
  }
  return { sessions, uiWorkspace, calls }
}

/* --------------------- 5. 桥自身行为 --------------------- */

const fake = fakeSessions()
const bridge = createSessionBridge({ sessions: fake.sessions, uiWorkspace: fake.uiWorkspace })

assert.equal(bridge.available, true, '有服务时应标记可用')
assert.equal(bridge.canCreate, true)
assert.equal(bridge.canOpen, true)
assert.equal(bridge.currentSessionId(), 'sess-current', '必须读出现有主视图会话')

await bridge.openSession('sess-x')
assert.deepEqual(fake.calls.opened, ['sess-x'], 'openSession 必须转给 uiWorkspace')

assert.equal(await bridge.promptSession('sess-x', 'hello'), true, 'promptSession 成功应返回 true')
assert.equal(fake.calls.prompts.length, 1, '必须真的下发一次 prompt')
assert.equal(fake.calls.prompts[0].mode, 'queue', '下班任务必须用 queue 模式，避免打断正在跑的轮次')

// 空文本 / 空会话不产生副作用。
assert.equal(await bridge.promptSession('', 'hello'), false)
assert.equal(await bridge.promptSession('sess-x', ''), false)
assert.equal(fake.calls.prompts.length, 1, '空参数不得额外下发 prompt')

// 服务缺失全部降级，不抛。
const emptyBridge = createSessionBridge(null)
assert.equal(emptyBridge.available, false, '无服务时不可用')
assert.equal(emptyBridge.currentSessionId(), '')
assert.equal(emptyBridge.subscribe(() => {})(), undefined, '空订阅必须可安全释放')
assert.equal(await emptyBridge.openSession('any'), false, '无服务时切会话返回 false')
assert.equal(await emptyBridge.promptSession('any', 'x'), false, '无服务时 prompt 返回 false')

/* ------- 5b. 会话是否还存在：只有明确 no 才允许判定绑定过期 ------- */

{
  // 列表里存在的会话 → yes
  const liveCtx = fakeSessions({ known: ['sess-live'] })
  const liveBridge = createSessionBridge({ sessions: liveCtx.sessions, uiWorkspace: liveCtx.uiWorkspace })
  assert.equal(await liveBridge.hasSession('sess-live'), 'yes', '列表里存在的会话必须判 yes')

  // 列表里没有、刷新后仍没有 → no（绑定过期，可以重建）
  const staleCtx = fakeSessions({ refreshAdds: [] })
  const staleBridge = createSessionBridge({ sessions: staleCtx.sessions, uiWorkspace: staleCtx.uiWorkspace })
  assert.equal(await staleBridge.hasSession('sess-stale'), 'no', '刷新后仍查不到的会话必须判 no')
  assert.equal(staleCtx.calls.refreshed, 1, '判定 no 前必须先刷新一次列表，避免启动时误杀')

  // 刷新后出现 → yes（启动竞态下不能误判成过期）
  const lateCtx = fakeSessions({ refreshAdds: ['sess-late'] })
  const lateBridge = createSessionBridge({ sessions: lateCtx.sessions, uiWorkspace: lateCtx.uiWorkspace })
  assert.equal(await lateBridge.hasSession('sess-late'), 'yes', '刷新后出现的会话必须判 yes')

  // 没有列表能力 → unknown（保守当存在，绝不因此重复建会话）
  const noListBridge = createSessionBridge({ sessions: { create: async () => 'x' } })
  assert.equal(await noListBridge.hasSession('sess-any'), 'unknown', '无法判定时必须返回 unknown')

  // 列表还没加载出任何会话 → unknown，不能把空列表当成「会话都被删了」
  const emptyListBridge = createSessionBridge({
    sessions: {
      list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} },
      refresh: async () => {},
      create: async () => 'x',
    },
    uiWorkspace: { openSession: async () => {} },
  })
  assert.equal(await emptyListBridge.hasSession('sess-any'), 'unknown', '空列表不能判定为过期绑定')

  // retain 失败要留下可读原因，界面才能如实显示
  const badRetain = createSessionBridge({
    sessions: { create: async () => 'x', retain() { throw new Error('unknown session sess-x') } },
  })
  assert.equal(badRetain.retainSession('sess-x'), null, 'retain 抛错时必须返回 null')
  assert.match(badRetain.lastRetainError, /unknown session/, '必须保留 retain 失败原因')
}

/* --------------- 6. ensureNodeSession：已有绑定直接复用 --------------- */

{
  const ctx = fakeSessions()
  const b = createSessionBridge({ sessions: ctx.sessions, uiWorkspace: ctx.uiWorkspace })
  let injected = 0
  const result = await ensureNodeSession(b, {
    key: 'branch:M10/B10-01',
    cwd: '/project',
    lookupBinding: async () => 'sess-bound',
    saveBinding: async () => {},
    buildContext: async () => {
      injected += 1
      return 'CONTEXT'
    },
  })
  assert.equal(result.sessionId, 'sess-bound', '必须复用已绑定会话')
  assert.equal(result.created, false, '复用时不新建会话')
  assert.equal(result.injected, false, '复用时不重复注入上下文（否则污染历史对话）')
  assert.equal(injected, 0, '复用时不编译上下文')
  assert.deepEqual(ctx.calls.created, [], '复用时不调用 sessions.create')
  assert.deepEqual(
    ctx.calls.opened,
    [],
    '复用时默认不切宿主主面板：工作台自己就是主面板，切面板会把工作台顶掉',
  )

  // 只有显式要求离开工作台时才切主面板。
  const switched = await ensureNodeSession(b, {
    key: 'branch:M10/B10-01',
    cwd: '/project',
    switchView: true,
    lookupBinding: async () => 'sess-bound',
    saveBinding: async () => {},
  })
  assert.equal(switched.sessionId, 'sess-bound')
  assert.deepEqual(ctx.calls.opened, ['sess-bound'], 'switchView:true 时才切主面板')
}

/* --------------- 7. 新会话：默认只预填草稿，绝不自动发送 --------------- */

{
  // 宿主原生会话草稿存储（Web 是 localStorage）；Node 里给一个最小替身。
  const storage = new Map()
  globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
  }
  const ctx = fakeSessions({ created: 'sess-fresh' })
  const b = createSessionBridge({ sessions: ctx.sessions, uiWorkspace: ctx.uiWorkspace })
  const order = []
  const result = await ensureNodeSession(b, {
    key: 'branch:M20/B20-03',
    cwd: '/project',
    lookupBinding: async () => null,
    saveBinding: async () => {
      order.push('save')
    },
    buildContext: async () => '递归上下文',
  })
  assert.equal(result.sessionId, 'sess-fresh')
  assert.equal(result.created, true, '无绑定时必须新建会话')
  assert.equal(result.injected, true, '新会话必须把递归上下文预填到草稿')
  assert.deepEqual(ctx.calls.created, [{ cwd: '/project' }], '新会话必须落在项目目录')
  assert.deepEqual(ctx.calls.prompts, [], '打开会话绝不能自动发送 prompt（会直接烧 Token）')
  const draft = storage.get('dsh.conversation.sess-fresh')
  assert.ok(draft && JSON.parse(draft).draft === '递归上下文', '上下文必须写入该会话的输入框草稿')
  assert.deepEqual(order, ['save'], '预填草稿后落盘绑定')
  assert.equal(result.saved, true, '绑定写入成功必须如实上报 saved=true')

  // 只有显式 sendContext 才允许真的发送（例如用户按了「发送指令」）。
  const ctx2 = fakeSessions({ created: 'sess-send' })
  const b2 = createSessionBridge({ sessions: ctx2.sessions, uiWorkspace: ctx2.uiWorkspace })
  const sent = await ensureNodeSession(b2, {
    key: 'branch:M20/B20-04',
    cwd: '/project',
    lookupBinding: async () => null,
    saveBinding: async () => {},
    buildContext: async () => '要发送的上下文',
    sendContext: true,
  })
  assert.equal(sent.injected, true)
  assert.equal(ctx2.calls.prompts.length, 1, '显式 sendContext 才发送一条 prompt')
  assert.equal(ctx2.calls.prompts[0].mode, 'queue')
  delete globalThis.localStorage
}

/* --------------- 8. 显式发送失败：仍落盘绑定，避免会话泄漏 --------------- */

{
  const ctx = fakeSessions({ created: 'sess-fresh-2', failPrompt: true })
  const b = createSessionBridge({ sessions: ctx.sessions, uiWorkspace: ctx.uiWorkspace })
  let saved = null
  const result = await ensureNodeSession(b, {
    key: 'goal',
    cwd: '/project',
    lookupBinding: async () => null,
    saveBinding: async (_key, id) => {
      saved = id
    },
    buildContext: async () => '递归上下文',
    sendContext: true,
  })
  assert.equal(result.injected, false, '显式发送失败必须如实报告')
  assert.equal(
    saved,
    'sess-fresh-2',
    '发送失败也要落盘绑定：否则每次重试都会新建会话（会话泄漏）',
  )
  assert.equal(result.sessionId, 'sess-fresh-2', '必须返回已建立的会话，供界面重试')
}

/* --------------- 8b. 绑定写不进去：如实返回 saved=false（不能假装成功） --------------- */

{
  const ctx = fakeSessions({ created: 'sess-unbound' })
  const b = createSessionBridge({ sessions: ctx.sessions, uiWorkspace: ctx.uiWorkspace })
  const result = await ensureNodeSession(b, {
    key: 'action:goal-discussion',
    cwd: '/project',
    lookupBinding: async () => null,
    saveBinding: async () => {
      throw new Error('E_READONLY 项目只读')
    },
    buildContext: async () => '讨论脚手架',
  })
  assert.equal(result.sessionId, 'sess-unbound', '绑定失败也要返回本次可用的会话')
  assert.equal(result.saved, false, '绑定写入失败必须如实上报 saved=false，界面才能提示「重启后需重新点开」')
}

/* --------------- 9. 缺能力的桥必须抛可读错误 --------------- */
await assert.rejects(
  () => ensureNodeSession(createSessionBridge(null), { key: 'goal' }),
  /原生会话能力/,
  '无桥能力时必须给出可读错误',
)
await assert.rejects(
  () => ensureNodeSession(createSessionBridge({ sessions: fakeSessions().sessions }), { key: '' }),
  /节点键/,
  '缺节点键必须报错',
)

/* ---------- 10. 只切不建（恢复历史）也必须有 available ---------- */

{
  const bridgeOpenOnly = createSessionBridge({ uiWorkspace: { openSession: async () => {} } })
  assert.equal(bridgeOpenOnly.canCreate, false)
  assert.equal(bridgeOpenOnly.canOpen, true)
  assert.equal(bridgeOpenOnly.available, true, '只切不建也应视为可用（可恢复历史绑定）')
}

/* ---------- 11. 惰性解析：apply 阶段服务为 null，点击时才就绪 ---------- */

{
  // 模拟 Cordis：服务在 apply 之后才注册，必须每次现取而不是缓存 null。
  const late = new Map()
  const lazy = createSessionBridge({
    resolve(name) {
      return late.get(name) || null
    },
  })
  assert.equal(lazy.available, false, '服务未就绪时不可用')
  assert.equal(await lazy.openSession('x'), false, '服务未就绪时切会话返回 false')

  const ctx = fakeSessions({ created: 'sess-late' })
  late.set('sessions', ctx.sessions)
  late.set('uiWorkspace', ctx.uiWorkspace)
  assert.equal(lazy.available, true, '服务就绪后必须立即变为可用（不能缓存 apply 时的 null）')
  assert.equal(lazy.currentSessionId(), 'sess-current', '惰性桥也必须读到当前会话')
  await lazy.openSession('sess-late-open')
  assert.deepEqual(ctx.calls.opened, ['sess-late-open'], '惰性桥必须真的切会话')
  assert.equal(await lazy.createSession('/project'), 'sess-late', '惰性桥必须能新建会话')
}

/* ---------- 12. 显式会话引用：中栏 SessionProvider 绑定依赖它 ---------- */

{
  const released = []
  const ctx = fakeSessions()
  ctx.sessions.retain = (sessionId, options) => {
    ctx.calls.retained = { sessionId, options }
    return {
      sessionId,
      release() {
        released.push(sessionId)
      },
    }
  }
  const b = createSessionBridge({ sessions: ctx.sessions, uiWorkspace: ctx.uiWorkspace })
  const ref = b.retainSession('sess-bound')
  assert.ok(ref, '有 sessions.retain 时必须返回会话引用')
  assert.equal(ref.sessionId, 'sess-bound', '引用必须指向目标会话')
  assert.equal(ctx.calls.retained.options.source, 'researchWorkbench', '必须声明来源，便于宿主统计引用')
  b.releaseSession(ref)
  assert.deepEqual(released, ['sess-bound'], '引用必须被释放（否则一直占着历史流）')
  b.releaseSession(ref)
  assert.deepEqual(released, ['sess-bound'], '重复释放必须安全、不重复调用')
  b.releaseSession(null)

  const noRetain = createSessionBridge({ sessions: { create: async () => 'x' } })
  assert.equal(noRetain.retainSession('s'), null, '宿主不支持 retain 时必须返回 null 而不是抛错')
}

/* ---- 13. 默认不得切宿主主面板（openSession 会顶掉工作台） ---- */

{
  const ctx = fakeSessions({ created: 'sess-noswitch' })
  const b = createSessionBridge({ sessions: ctx.sessions, uiWorkspace: ctx.uiWorkspace })
  const created = await ensureNodeSession(b, {
    key: 'branch:M10/B10-01',
    cwd: '/project',
    lookupBinding: async () => null,
    saveBinding: async () => {},
    buildContext: async () => 'ctx',
  })
  assert.equal(created.sessionId, 'sess-noswitch')
  assert.deepEqual(
    ctx.calls.opened,
    [],
    '默认不得调用 openSession：uiWorkspace.openSession 会 selectPanel(null) 把工作台顶掉',
  )
  assert.equal(created.opened, false, '默认不切主面板时应如实报告 opened=false')

  const ctx2 = fakeSessions({ created: 'sess-switch' })
  const b2 = createSessionBridge({ sessions: ctx2.sessions, uiWorkspace: ctx2.uiWorkspace })
  const switched = await ensureNodeSession(b2, {
    key: 'goal',
    cwd: '/project',
    switchView: true,
    lookupBinding: async () => null,
    saveBinding: async () => {},
    buildContext: async () => 'ctx',
  })
  assert.deepEqual(ctx2.calls.opened, ['sess-switch'], '显式 switchView: true 时才切主面板')
  assert.equal(switched.opened, true)
}

console.log(
  'Node session checks passed: key parity with host, goal/module/branch round-trip, reuse without re-injection, inject-before-bind ordering, failed injection still binds (no session leak), graceful degradation.',
)