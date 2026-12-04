#!/usr/bin/env node
/**
 * 中栏原生会话接线回归。
 *
 * 背景：旧实现依赖宿主的 `desktopWorkbenches` 整页框架，把原生会话节点当 props 传入。
 * 本机 DSH 没有该服务，导致中栏永远「原生对话未连接」——原生会话窗口用不了。
 * 现在改为注册 `workbench.conversation` 子槽位（scope: session-maybe），
 * 由组件内部 renderFactorySlot('conversation.content') 渲染嵌入式原生会话。
 *
 * 本门禁检查三件事：
 *   1. 客户端入口在渲染器就绪时声明了该子槽位，且 scope 正确；
 *   2. 渲染器不可用时**不**声明 session 子槽位（否则装配期抛错会把 main 面板打掉）；
 *   3. 原生会话组件真的调用了 conversation.content 工厂，且失败时安全退化。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createClientPlugin } from '../src/index.js'
import { createNativeConversationPane } from '../src/components/NativeConversationPane.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')

/* ---------------------------- 1. 槽位声明 ---------------------------- */

function makeSlotHarness({ withRenderer, failSessionScope = false }) {
  const registered = []
  const injectedScopes = []
  const effects = []
  const ctx = {
    effect(factory) {
      effects.push(factory)
      return () => {}
    },
  }
  if (withRenderer) ctx.uiRenderer = { mount() {} }
  ctx.slots = {
    inject(owner, callback) {
      injectedScopes.push(owner)
      return callback()
    },
    register(entry, component) {
      // 模拟旧宿主：声明 session 作用域子槽位时装配期抛错。
      if (failSessionScope && (entry.scope === 'session-maybe' || entry.children)) {
        throw new Error("entry declares a session child without an installed 'session' scope adapter")
      }
      registered.push({ entry, component })
      return () => {}
    },
  }
  return { ctx, registered, injectedScopes, effects }
}

const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useMemo: (factory) => factory(),
  useRef: (value) => ({ current: value }),
  useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
}

const withRenderer = makeSlotHarness({ withRenderer: true })
const plugin = createClientPlugin(React)
plugin.apply(withRenderer.ctx)
for (const effect of withRenderer.effects) effect()

const mainEntry = withRenderer.registered.find((item) => item.entry.name === 'main')
assert.ok(mainEntry, '应注册 main 面板')
assert.ok(mainEntry.entry.children?.['workbench.conversation'], 'main 面板应声明 workbench.conversation 子槽位')
assert.equal(
  mainEntry.entry.children['workbench.conversation'].scope,
  'session',
  '原生会话子槽位必须是显式 session（面板自己 retain 引用后由 SessionProvider 绑定）',
)
// 回退槽位：节点还没绑会话时也必须能渲染原生会话，绝不让窗口消失。
assert.ok(
  mainEntry.entry.children?.['workbench.conversation.current'],
  'main 面板必须同时声明「当前会话」回退槽位，避免原生会话窗口消失',
)
assert.equal(
  mainEntry.entry.children['workbench.conversation.current'].scope,
  'session-maybe',
  '回退槽位必须是 session-maybe（绑定宿主当前会话）',
)

const fallbackEntry = withRenderer.registered.find((item) => item.entry.name === 'workbench.conversation.current')
assert.ok(fallbackEntry, '必须为回退槽位注册渲染器')
assert.equal(mainEntry.entry.scope, 'session-maybe', '面板自身需要 session-maybe 才能读当前会话')

const nativeEntry = withRenderer.registered.find((item) => item.entry.name === 'workbench.conversation')
assert.ok(nativeEntry, '应注册 workbench.conversation 渲染条目')
assert.equal(typeof nativeEntry.component, 'function', '原生会话条目必须是组件')

/* ------------------- 2. 缺 session 适配器时必须降级而非整体失败 ------------------- */

const legacy = makeSlotHarness({ withRenderer: false, failSessionScope: true })
createClientPlugin(React).apply(legacy.ctx)
for (const effect of legacy.effects) effect()

const degradedMain = legacy.registered.find((item) => item.entry.name === 'main')
assert.ok(degradedMain, '缺 session 适配器时仍必须注册 main 面板（否则整个工作台消失）')
assert.equal(
  degradedMain.entry.children,
  undefined,
  '降级后的 main 不能声明 session 子槽位',
)
assert.equal(degradedMain.entry.scope, undefined, '降级后的 main 不能声明 session-maybe 作用域')

/* ----------------------- 3. 组件渲染与安全退化 ----------------------- */

const Pane = createNativeConversationPane(React)

let captured = null
const okNode = Pane({
  sessionId: 'sess-1',
  renderFactorySlot(name, props, options) {
    captured = { name, props, options }
    return { type: 'embedded-conversation', props, children: [] }
  },
  useSession: (selector) => selector({ blank: false, awaitingFirstTurn: false, running: true, openState: 'open' }),
  useConversation: (selector) => selector({ activeTargets: new Set(['chat']) }),
  useSessions: (selector) => selector({ byId: { 'sess-1': { blank: false } } }),
})
assert.ok(captured, '组件必须调用 renderFactorySlot 才能渲染原生会话')
assert.equal(captured.name, 'conversation.content', '必须渲染 conversation.content 工厂')
assert.equal(captured.props.variant, 'embedded', '必须是嵌入式变体（中栏不是主会话）')
assert.equal(captured.props.phase, 'active', '运行中的会话 phase 应为 active')
assert.ok(captured.options?.slots?.views, '必须提供 views 覆盖，把视图固定为 Chat')

// 工厂内层视图只能渲染自己声明过的 conversation.session，且异常不外泄。
const fixedView = captured.options.slots.views
const viewNode = fixedView({ renderSlot: (key, owner) => ({ type: key, props: owner, children: [] }) })
assert.equal(viewNode.type, 'conversation.session', '内层视图应渲染 conversation.session')
assert.equal(viewNode.props.view, 'chat', '嵌入式会话必须固定为 chat 视图')
assert.equal(
  fixedView({}),
  null,
  '缺少 renderSlot 时必须返回 null 而不是抛错',
)
assert.equal(
  fixedView({ renderSlot: () => { throw new Error('boom') } }),
  null,
  '子槽位渲染异常必须被吞掉，避免打掉整块面板',
)

// 没有工厂能力时给可读提示，不能白屏。
const noFactory = Pane({ sessionId: 'sess-1', useSession: (s) => s(undefined) })
assert.ok(noFactory, '缺少 renderFactorySlot 时应返回提示节点')
const flatText = JSON.stringify(noFactory)
assert.match(flatText, /原生会话/, '提示里应说明原生会话状态')

// renderFactorySlot 本身抛错时也只能降级。
const throwing = Pane({
  sessionId: 'sess-1',
  renderFactorySlot() {
    throw new Error('factory exploded')
  },
  useSession: (s) => s(undefined),
})
assert.match(JSON.stringify(throwing), /渲染失败/, '工厂抛错时应显示可读失败提示')

/* ---------------------- 4. 面板侧读取当前会话 ---------------------- */

const panelSource = fs.readFileSync(path.join(root, 'src', 'WorkbenchPanel.js'), 'utf8')
assert.match(
  panelSource,
  /retainedBy\.mainView/,
  '面板必须按 retainedBy.mainView 判定主视图当前会话（与 ui-layout 同一判据）',
)
assert.match(
  panelSource,
  /renderSlot\('workbench\.conversation'/,
  '面板必须渲染自己声明的 workbench.conversation 子槽位',
)

console.log(
  'Native conversation wiring checks passed: explicit session-scoped child slot, degraded registration without renderer, embedded conversation.content rendering with safe fallbacks.',
)