#!/usr/bin/env node
/**
 * v4 客户端验收门禁。
 *
 * 不启动浏览器：用轻量 React shim 装载 `lib/client.js` 的模块装配结果，
 * 覆盖：
 *   A. bundle 契约：模块清单、单文件、无外链、体积上限
 *   B. 注册契约：customFrame:false + 标准分栏（对话由宿主原生渲染）
 *   C. 面板渲染：三页签、空态、项目条、原生对话不内嵌
 *   D. 交互：记想法 → POST /v4/idea；满意 → POST /v4/confirm；执行分支 → POST /v4/run-branch
 *   E. 降级：无 slots / 无会话能力 / 无工具能力时的安全降级
 *
 * 用法：node verify/verify-v4-client.mjs
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BUNDLE = path.resolve(HERE, '..')
const CLIENT = path.join(BUNDLE, 'lib', 'client.js')

const failures = []
let okCount = 0
const ok = (message) => {
  okCount += 1
  console.log(`  OK   ${message}`)
}
const bad = (message) => {
  failures.push(message)
  console.log(`  FAIL ${message}`)
}
const check = (condition, okMessage, badMessage) => {
  if (condition) ok(okMessage)
  else bad(badMessage)
}

/* ---------------------------------------------------------------- shim */

/**
 * 极简 React shim：只实现本面板用到的部分
 * （createElement / useState / useEffect / useCallback / useRef / Component）。
 * 组件渲染是同步递归，足以断言"渲染出了什么文案"。
 */
function makeReactShim() {
  let hookStates = []
  let hookIndex = 0
  let effects = []
  let cleanups = []

  const createElement = (type, props, ...children) => ({
    type,
    props: props || {},
    children: children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false),
  })

  const mount = () => {
    hookStates = []
    hookIndex = 0
    effects = []
  }

  const React = {
    version: '18.0.0',
    createElement,
    Component: class Component {
      constructor(props) {
        this.props = props
        this.state = {}
      }
    },
    useState(initial) {
      const index = hookIndex
      hookIndex += 1
      if (!(index in hookStates)) hookStates[index] = typeof initial === 'function' ? initial() : initial
      const set = (next) => {
        hookStates[index] = typeof next === 'function' ? next(hookStates[index]) : next
      }
      return [hookStates[index], set]
    },
    useEffect(fn) {
      effects.push(fn)
    },
    useCallback(fn) {
      return fn
    },
    useRef(initial) {
      const index = hookIndex
      hookIndex += 1
      if (!(index in hookStates)) hookStates[index] = { current: initial }
      return hookStates[index]
    },
    __mount: mount,
    /** 保留状态、重置游标：用于 setState 之后重新渲染同一组件实例。 */
    __rerender: () => {
      hookIndex = 0
      effects = []
    },
    __runEffects: () => {
      const pending = effects
      effects = []
      // 不要立刻执行 cleanup：本面板的 effect cleanup 会置 alive=false，
      // 立即调用会让还在 await 的 refresh 提前退出（这正是真实 mock 常犯的错）。
      for (const fn of pending) {
        const cleanup = fn()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
      }
    },
    __cleanup: () => {
      for (const fn of cleanups) {
        try {
          fn()
        } catch {
          /* ignore */
        }
      }
      cleanups = []
    },
  }
  return React
}

/** 把渲染树拍平成纯文本，用于文案断言。 */
function flatten(node, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) {
    for (const item of node) flatten(item, out)
    return out
  }
  if (typeof node !== 'object') {
    out.push(String(node))
    return out
  }
  if (node.type === 'style') return out
  for (const child of node.children || []) flatten(child, out)
  return out
}

function findNodes(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  for (const child of node.children || []) findNodes(child, predicate, out)
  return out
}

/* ---------------------------------------------------------------- A. bundle */

console.log('\n== A. bundle 契约 ==')

check(fs.existsSync(CLIENT), 'lib/client.js 存在', 'lib/client.js 缺失')
const text = fs.readFileSync(CLIENT, 'utf8')
check(text.includes('window.__ModuleLoader__.load({'), '使用 ModuleLoader 加载协议', '缺 ModuleLoader 协议')
check(text.includes("id: 'dsh-research-workbench'"), 'bundle id 正确', 'bundle id 错误')
check(!/^\s*import\s+/m.test(text), '产物无 ESM import（单文件装配）', '产物残留 import')
check(!/\brequire\(['"]\./.test(text), '产物无相对 require', '产物存在相对 require')
const sizeKb = Math.round(Buffer.byteLength(text, 'utf8') / 1024)
check(sizeKb < 120, `bundle 体积 ${sizeKb}KB < 120KB（v3 为 ~960KB）`, `bundle 体积过大：${sizeKb}KB`)
check(text.includes('rdw4-root'), '含 v4 面板样式前缀', '缺 v4 样式')
check(!text.includes('rdw-chat'), '不含自绘聊天区（对话用宿主原生）', '仍含自绘聊天区')
check(text.includes('想法') && text.includes('任务') && text.includes('结果'), '含三页签文案', '缺三页签文案')

/* ---------------------------------------------------------------- B. 注册 */

console.log('\n== B. 注册契约（原生对话布局）==')

const factories = []
const sandbox = {
  window: {
    __ModuleLoader__: {
      load: ({ factory }) => factories.push(factory),
    },
    localStorage: {
      store: {},
      getItem(key) {
        return this.store[key] ?? null
      },
      setItem(key, value) {
        this.store[key] = String(value)
      },
      removeItem(key) {
        delete this.store[key]
      },
    },
    prompt: () => '补充置信区间',
  },
  fetch: async () => ({ status: 200, json: async () => ({ ok: true }) }),
  setTimeout,
  clearTimeout,
  console,
  URLSearchParams,
  Promise,
  JSON,
  Math,
  Date,
  String,
  Number,
  Boolean,
  Array,
  Object,
  Error,
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(text, sandbox, { filename: 'lib/client.js' })

check(factories.length === 1, 'factory 注册 1 次', `factory 注册次数异常：${factories.length}`)
const React = makeReactShim()
const plugin = factories[0](() => React)
check(plugin && plugin.name === 'dsh-research-workbench', '插件 name 正确', '插件 name 错误')

/**
 * 回归：绝不能把本机不存在的服务写进 inject。
 *
 * 真机故障：v4 早期版本声明 `inject: ['desktopWorkbenches', 'slots']`，
 * 但 `desktopWorkbenches` 由外部插件 dsh-desktop-workbenches 提供，本机 DSH
 * 内置包里 0 命中 —— Cordis 永远等不到该服务，apply() 从不执行，工作台不出现。
 * 这里锁死 inject 只能是本机真实存在的客户端服务。
 */
const ALLOWED_INJECT = ['slots', 'theme', 'locale', 'shortcuts', 'layout', 'sessions', 'workspaces', 'uiWorkspace', 'modules', 'remote']
const injectList = Array.isArray(plugin.inject) ? plugin.inject : []
check(injectList.includes('slots'), 'inject 含 slots（标准槽位注册表）', `inject 缺 slots：${JSON.stringify(injectList)}`)
check(
  !injectList.includes('desktopWorkbenches'),
  'inject 不含不存在的 desktopWorkbenches',
  'inject 仍声明 desktopWorkbenches（会导致插件永不激活）',
)
check(
  injectList.every((name) => ALLOWED_INJECT.includes(name)),
  `inject 全部是本机真实服务（${injectList.join(', ')}）`,
  `inject 含未知服务：${injectList.filter((n) => !ALLOWED_INJECT.includes(n)).join(', ')}`,
)

/* ------------------------------------------- B. 注册（标准 Web Client 槽位） */

console.log('\n== B. 注册契约（sidebar.panellist + main）==')

const registrations = []
const slotCtx = {
  effect(fn) {
    fn()
  },
  slots: {
    inject(key, callback) {
      registrations.push({ hookedSlot: key })
      callback()
      return () => {}
    },
    register(options, component) {
      registrations.push({ options, component })
      return () => {}
    },
  },
}
plugin.apply(slotCtx)

const hooks = registrations.filter((entry) => entry.hookedSlot)
const regs = registrations.filter((entry) => entry.options)
check(
  hooks.some((entry) => entry.hookedSlot === 'sidebar.panellist'),
  '注入 sidebar.panellist（侧栏图标槽）',
  `未注入 sidebar.panellist：${hooks.map((h) => h.hookedSlot).join(',')}`,
)
check(
  hooks.some((entry) => entry.hookedSlot === 'main'),
  '注入 main（中央主面板槽）',
  `未注入 main：${hooks.map((h) => h.hookedSlot).join(',')}`,
)
check(regs.length === 2, `注册 2 个槽位条目（${regs.length}）`, `注册条目数异常：${regs.length}`)

const sidebarReg = regs.find((entry) => entry.options.name === 'sidebar.panellist')
const mainReg = regs.find((entry) => entry.options.name === 'main')
check(Boolean(sidebarReg), '注册了 sidebar.panellist 条目', '缺 sidebar.panellist 注册')
check(Boolean(mainReg), '注册了 main 条目', '缺 main 注册')
check(
  sidebarReg && sidebarReg.options.id === 'research-workbench',
  '侧栏图标 id = research-workbench',
  `侧栏 id 错误：${sidebarReg && sidebarReg.options.id}`,
)
check(
  sidebarReg && typeof sidebarReg.options.order === 'number' && typeof sidebarReg.options.label === 'function',
  '侧栏条目带 order 与 label',
  '侧栏条目元数据不全',
)
// 关键：main 面板的 key 必须与侧栏 id 一致，否则点击图标切不到面板
check(
  mainReg && mainReg.options.key === sidebarReg.options.id,
  'main 面板 key 与侧栏图标 id 一致（点图标能切到面板）',
  `key 不一致：main=${mainReg && mainReg.options.key} sidebar=${sidebarReg && sidebarReg.options.id}`,
)
check(
  mainReg && mainReg.options.key !== 'conversation',
  'main 面板 key 不是 conversation（不抢占原生对话）',
  'main 面板占用了 conversation key',
)
check(typeof mainReg.component === 'function' && typeof sidebarReg.component === 'function', '两个槽位都注册了组件', '缺组件')

const registeredMain = mainReg.component
const IconComponent = sidebarReg.component
check(typeof IconComponent === 'function', '侧栏图标是组件', '侧栏图标不是组件')

/**
 * main 面板注册的是包装层（铺满 + 注入主题样式），真正的面板组件在它的 children 里。
 * 渲染断言要穿过这层拿内层面板，否则测到的只是外壳。
 *
 * 注意：这里不重置 hook 状态 —— 挂载/重渲染由调用方用 React.__mount / __rerender 控制，
 * 否则页签切换这类依赖状态的断言会失效。
 */
const component = (props) => {
  const outer = registeredMain(props)
  const innerEl = (outer && outer.children ? outer.children : []).find((child) => child && typeof child.type === 'function')
  return innerEl ? innerEl.type(innerEl.props) : outer
}
{
  React.__mount()
  const iconTree = IconComponent({ size: 20, active: false })
  check(
    iconTree && iconTree.type === 'svg' && iconTree.props.width === 20,
    '侧栏图标按槽位传入的 size 渲染',
    `图标尺寸未跟随 size：${iconTree && iconTree.props && iconTree.props.width}`,
  )
}

/* ---------------------------------------------------------------- C. 渲染 */

console.log('\n== C. 面板渲染 ==')

sandbox.window.localStorage.setItem('rdw4.project', 'D:\\research\\demo')
React.__mount()
let tree = component({ injected: {} })
const flat = flatten(tree).join(' | ')
check(flat.includes('想法') && flat.includes('任务') && flat.includes('结果'), '渲染出三页签', '三页签缺失')
check(flat.includes('刷新'), '渲染出刷新按钮', '缺刷新按钮')
check(flat.includes('流程由 AI 推进'), '底部说明「流程由 AI 推进」', '缺底部说明')
// 默认页签是「任务」；切到想法页需要点页签按钮 —— 这里直接检查「任务」页的主体
const taskBody = flatten(tree).join(' ')
check(taskBody.includes('这些是 AI 正在推进的分支') || taskBody.includes('还没有任务'), '默认渲染任务页主体', '任务页主体缺失')
check(!findNodes(tree, (node) => node.type === 'iframe').length, '不内嵌 iframe 聊天', '存在 iframe')

// 空态（无项目）
sandbox.window.localStorage.removeItem('rdw4.project')
React.__mount()
const emptyTree = component({ injected: {} })
const emptyFlat = flatten(emptyTree).join(' | ')
check(emptyFlat.includes('还没有打开研究项目'), '无项目时显示引导', '无项目时缺引导')
check(emptyFlat.includes('项目绝对路径'), '引导里提示可粘贴绝对路径', '引导缺路径输入')

/* ---------------------------------------------------------------- D. 交互 */

console.log('\n== D. 交互（HTTP 契约）==')

/** 装载面板并注入一份 feed 数据，返回渲染树与捕获到的请求。 */
async function renderWithFeed(feed, capability = { tools: true, systemPrompt: true, sessionController: true }) {
  const calls = []
  sandbox.fetch = async (url, init) => {
    calls.push({ url: String(url), init: init || {} })
    const target = String(url)
    if (target.includes('/v4/feed')) {
      return { status: 200, json: async () => ({ ok: true, feed, capability }) }
    }
    if (target.includes('/v4/goal')) {
      return { status: 200, json: async () => ({ ...demoGoal }) }
    }
    if (target.includes('/v4/health')) {
      return { status: 200, json: async () => ({ ok: true, version: 4, capability }) }
    }
    if (target.includes('/v4/idea')) {
      const body = JSON.parse(init.body)
      return {
        status: 200,
        json: async () => ({ ok: true, total: 1, items: [{ text: body.text, tag: body.tag || '', at: '2026-12-01', time: '10:00' }], feed }),
      }
    }
    if (target.includes('/v4/confirm')) {
      return { status: 200, json: async () => ({ ok: true, handoff: 'x', status: 'ACCEPTED', feed: { ...feed, pending: [] } }) }
    }
    if (target.includes('/v4/run-branch')) {
      return { status: 200, json: async () => ({ ok: true, run: { id: 'br-test', status: 'running' } }) }
    }
    if (target.includes('/v4/run?')) {
      return { status: 200, json: async () => ({ ok: true, run: { id: 'br-test', status: 'succeeded', message: '执行结束' } }) }
    }
    return { status: 404, json: async () => ({ ok: false, code: 'E_NOT_FOUND', message: 'no route' }) }
  }
  sandbox.window.localStorage.setItem('rdw4.project', 'D:\\research\\demo')
  React.__mount()
  let panelTree = component({ injected: {} })
  // 真实 React 会在 setState 后重渲染；shim 里用「跑 effect → 重渲染」循环模拟两轮。
  for (let round = 0; round < 4; round += 1) {
    React.__runEffects()
    await new Promise((resolve) => setTimeout(resolve, 25))
    React.__rerender()
    panelTree = component({ injected: {} })
  }
  return { tree: panelTree, calls, flatText: flatten(panelTree).join(' | ') }
}

/** 目标卡 fixture（/v4/goal 形状，与 lib/v4/goal-zotero.mjs 的 readGoalCard 一致）。 */
const demoGoal = {
  ok: true,
  filled: 2,
  total: 11,
  complete: false,
  card: {
    title: { label: '课题标题', value: '早期补磷与 30 天死亡' },
    question: { label: '要回答的研究问题', value: '早期补磷是否降低 30 天死亡' },
    falsifier: { label: '什么观测会推翻当前假设', value: '加权 HR 跨 1 且 CI 窄' },
    hypotheses: { label: '竞争性解释（至少两条）', value: '' },
  },
  layers: [
    { id: '0', name: '端点结构', ask: '起终点怎么设定？time zero 在哪？', answer: 't0 = 入 ICU' },
    { id: '4', name: '时间角色', ask: '时间是什么？', answer: '' },
  ],
  goalSummary: '早期补磷是否降低 30 天死亡；推翻条件：加权 HR 跨 1 且 CI 窄',
}

const demoFeed = {
  project: { root: 'D:\\research\\demo', id: 'demo', title: '演示课题', goal: '验证 v4', phase: 'analysis' },
  ideas: [{ at: '2026-12-01', time: '09:00', tag: 'iptw', text: '把截尾阈值提到 95%' }],
  tasks: [
    {
      module: 'M40',
      moduleName: '统计分析',
      branch: 'B40-01',
      branchName: '主分析',
      dir: 'modules/M40-statistics/branches/B40-01',
      status: 'pending',
      handoff: 'modules/M40-statistics/handoffs/HANDOFF-B40-01-MAIN-v1.md',
      stream: 'main-analysis',
      version: 1,
      blocked: false,
    },
    {
      module: 'M40',
      moduleName: '统计分析',
      branch: 'B40-02',
      branchName: '敏感性分析',
      dir: 'modules/M40-statistics/branches/B40-02',
      status: 'todo',
      handoff: '',
      stream: '',
      version: 0,
      blocked: false,
    },
  ],
  results: [{ path: 'a.md', module: 'M30', branch: 'B30-01', stream: 'cohort', version: 1, title: '队列定义', stale: false }],
  pending: [
    {
      path: 'modules/M40-statistics/handoffs/HANDOFF-B40-01-MAIN-v1.md',
      module: 'M40',
      branch: 'B40-01',
      stream: 'main-analysis',
      version: 1,
      title: '主分析结果',
      keyResults: '- 加权 HR 0.82（95% CI 0.71–0.95）',
      limitations: '- 未测量混杂',
    },
  ],
  attention: [{ kind: 'blocker', text: 'B30-03 缺失审计等待澄清' }],
  nextSteps: ['完成主分析'],
}

const rendered = await renderWithFeed(demoFeed)
check(rendered.calls.some((call) => call.url.includes('/v4/feed')), '面板启动即拉取 /v4/feed', '未拉取 feed')
check(rendered.calls.some((call) => call.url.includes('/v4/health')), '面板启动即拉取 /v4/health', '未拉取 health')
const renderedText = flatten(rendered.tree).join(' | ')
check(renderedText.includes('M40'), '任务页渲染主支分组', '缺主支分组')
check(renderedText.includes('在独立对话中执行'), '分支卡片带「在独立对话中执行」', '缺执行按钮')
check(renderedText.includes('待你确认') || renderedText.includes('需要你关注'), '结果页/关注区渲染', '结果页未渲染')

// 切到结果页并点「满意」
const panelInstance = rendered.tree
const tabs = findNodes(panelInstance, (node) => node.type === 'button' && String(node.children || '').includes('结果'))
check(tabs.length >= 1, '结果页签可点击', '结果页签缺失')

/** 每次渲染前必须重置 hook 游标，否则第二次渲染会读到错位的状态。 */
function renderPanel() {
  React.__rerender()
  return component({ injected: {} })
}

/** 在当前 tree 里按文案找按钮并"点击"（同步调用 onClick），然后重渲染。 */
async function clickButton(text, label) {
  let found = null
  findNodes(currentTree, (node) => {
    if (found || node.type !== 'button') return false
    const own = flatten(node).join(' ')
    if (own.includes(text)) found = node
    return false
  })
  if (!found) {
    bad(`${label}：找不到按钮「${text}」`)
    return null
  }
  ok(`${label}：找到按钮「${text}」`)
  const handler = found.props && found.props.onClick
  if (typeof handler !== 'function') {
    bad(`${label}：按钮没有 onClick`)
    return null
  }
  handler({})
  await new Promise((resolve) => setTimeout(resolve, 40))
  React.__runEffects()
  await new Promise((resolve) => setTimeout(resolve, 40))
  currentTree = renderPanel()
  if (process.env.RDW_VERIFY_DEBUG) {
    console.log('DEBUG-CLICK', text, '=>', flatten(currentTree).join(' | ').slice(0, 200))
  }
  return currentTree
}

let currentTree = rendered.tree

// 结果页
await clickButton('结果', '切结果页')
let resultsText = flatten(currentTree).join(' | ')
check(resultsText.includes('主分析结果'), '结果页显示待确认卡片标题', '结果页缺卡片标题')
check(resultsText.includes('加权 HR 0.82'), '结果页显示关键结果', '结果页缺关键结果')

// 满意 → 回连
await clickButton('满意', '点满意')
const confirmCall = rendered.calls.find((call) => call.url.includes('/v4/confirm'))
check(Boolean(confirmCall), '满意触发 POST /v4/confirm', '满意未触发 confirm')
if (confirmCall) {
  const body = JSON.parse(confirmCall.init.body || '{}')
  check(body.handoff === demoFeed.pending[0].path, 'confirm 带上正确的交接路径', `confirm 路径错误：${body.handoff}`)
  check(body.project === 'D:\\research\\demo', 'confirm 带上项目根', `confirm 项目根错误：${body.project}`)
}

// 想法页 → 记一条
await clickButton('想法', '切想法页')
currentTree = renderPanel()
const ideaTextarea = findNodes(currentTree, (node) => node.type === 'textarea')[0]
check(Boolean(ideaTextarea), '想法页有输入框', '想法页缺输入框')
if (ideaTextarea) {
  ideaTextarea.props.onChange({ target: { value: '把截尾阈值提到 95%' } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  currentTree = renderPanel()
  await clickButton('记下', '点记下')
  const ideaCall = rendered.calls.find((call) => call.url.includes('/v4/idea'))
  check(Boolean(ideaCall), '记想法触发 POST /v4/idea', '记想法未触发 idea')
  if (ideaCall) {
    const body = JSON.parse(ideaCall.init.body || '{}')
    check(body.text.includes('截尾阈值'), 'idea 带上正文', `idea 正文错误：${body.text}`)
  }
}

/* --------------------------------------------------- D2. 目标页（好问题卡） */

console.log('\n== D2. 目标页（好问题卡）==')

await clickButton('目标', '切目标页')
currentTree = renderPanel()
const goalText = flatten(currentTree).join(' | ')
check(rendered.calls.some((call) => call.url.includes('/v4/goal')), '面板启动即拉取 /v4/goal', '未拉取目标卡')
check(goalText.includes('好问题卡已填'), '目标页显示填写进度', '目标页缺进度')
check(goalText.includes('早期补磷与 30 天死亡'), '目标页显示卡片字段值', '目标页缺字段值')
check(goalText.includes('推翻条件'), '目标页显示写回的研究目标', '目标页缺 goalSummary')
check(goalText.includes('八层假设审计'), '目标页显示八层框架', '目标页缺八层框架')
check(goalText.includes('端点结构') && goalText.includes('时间角色'), '目标页逐层列出', '层列表缺失')
check(goalText.includes('（待补）'), '未填字段标「待补」（而不是空白）', '未填字段未标注')

/* ---------------------------------------------------------------- E. 降级 */

console.log('\n== E. 降级 ==')

const legacyRegistrations = []
const legacyCtx = {
  slots: {
    inject(_name, fn) {
      fn()
    },
    register(entry, comp) {
      legacyRegistrations.push({ entry, comp })
      return () => {}
    },
  },
  effect(fn) {
    fn()
  },
}
plugin.apply(legacyCtx)
check(legacyRegistrations.length >= 2, '最小 slots 实现下仍能注册 2 个槽位', `槽位注册次数异常：${legacyRegistrations.length}`)

// 宿主完全没有 slots 服务：apply 必须安全返回，不得抛异常
{
  let threw = false
  try {
    plugin.apply({})
  } catch {
    threw = true
  }
  check(!threw, '无 slots 服务时 apply 不抛异常（安全降级）', '无 slots 时 apply 抛异常')
}

// slots 存在但缺 register：也不能崩
{
  let threw = false
  try {
    plugin.apply({
      effect(fn) {
        fn()
      },
      slots: {
        inject(_name, fn) {
          fn()
        },
      },
    })
  } catch {
    threw = true
  }
  check(!threw, 'slots 缺 register 时安全降级', 'slots 不完整时 apply 抛异常')
}

const degraded = await renderWithFeed(demoFeed, { tools: false, systemPrompt: false, sessionController: false })
const degradedText = flatten(degraded.tree).join(' | ')
check(degradedText.includes('未暴露会话控制服务') || degradedText.includes('子代理'), '无会话能力时提示走子代理', '缺会话能力降级提示')
check(degradedText.includes('宿主未提供工具'), '无工具能力时提示只读', '缺工具能力降级提示')

/* ---------------------------------------------------------------- 汇总 */

console.log('')
if (failures.length > 0) {
  console.log(`RESULT: ${failures.length} 项失败 / ${okCount} 项通过`)
  for (const message of failures) console.log(`  - ${message}`)
  process.exit(1)
}
console.log(`RESULT: ALL CHECKS PASSED（${okCount} 项 OK）`)