/**
 * 模拟真机 Cordis ctx（对未 inject 的服务读即抛），验证客户端插件仍能完成注册。
 * 真机故障复现：v3.11.7 在 apply 开头裸读 ctx.desktopWorkbenches → 抛错 →
 * 后面的 slot 注册全部不执行 → 侧栏没有工作台入口。
 */
import fs from 'node:fs'
import vm from 'node:vm'

const text = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const factories = []
const sandbox = {
  window: {
    __ModuleLoader__: { load: ({ factory }) => factories.push(factory) },
    localStorage: { store: {}, getItem() { return null }, setItem() {}, removeItem() {} },
  },
  fetch: async () => ({ status: 200, json: async () => ({}) }),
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

const React = {
  version: '18.0.0',
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  Component: class { constructor(props) { this.props = props } },
  useState: (v) => [v, () => {}],
  useEffect: () => {},
  useCallback: (f) => f,
  useRef: (v) => ({ current: v }),
  useMemo: (f) => f(),
}
const plugin = factories[0](() => React)

const regs = []
const slotsStub = {
  inject(key, callback) {
    regs.push('hook:' + key)
    callback()
    return () => {}
  },
  register(options, component) {
    regs.push('reg:' + options.name + ' id=' + (options.id || options.key))
    return () => {}
  },
}
// 真机行为：读未 inject 的服务直接抛；但 `inject()` 是 Cordis 提供的标准
// 可选注入 API，本身不属于「服务」，真机上可以正常调用（host.js 同款用法）。
const ctx = new Proxy(
  {
    effect(fn) {
      fn()
    },
    inject(_deps, callback) {
      // 真机：依赖就绪时才回调；本桩没有 sessions/uiWorkspace，因此不回调。
      return () => {
        void callback
      }
    },
  },
  {
    get(target, key) {
      if (key in target) return target[key]
      if (key === 'slots') return slotsStub
      throw new Error('cannot get property "' + String(key) + '" without inject')
    },
  },
)

let threw = null
try {
  plugin.apply(ctx)
} catch (error) {
  threw = error
}

let fails = 0
const ck = (cond, msg) => {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${msg}`)
  if (!cond) fails += 1
}
ck(!threw, '对未 inject 的 ctx 读服务不得让 apply 抛错' + (threw ? `（${threw.message}）` : ''))
ck(
  JSON.stringify(plugin.inject) === '["slots","sessions","uiWorkspace"]',
  `inject 声明真实客户端服务（实际 ${JSON.stringify(plugin.inject)}）`,
)
// 中栏每个节点一个独立会话依赖这两个服务；缺一格就会静默回退到主会话（会话不同步）。
ck(plugin.inject.includes('sessions'), 'inject 含 sessions（建会话）')
ck(plugin.inject.includes('uiWorkspace'), 'inject 含 uiWorkspace（切主视图）')
ck(regs.includes('hook:sidebar.panellist'), '注册了 sidebar.panellist（侧栏入口）')
ck(regs.includes('hook:main'), '注册了 main（中央面板）')
ck(regs.some((r) => r.startsWith('reg:sidebar.panellist')), 'sidebar.panellist 有实际条目')
ck(regs.some((r) => r.startsWith('reg:main')), 'main 有实际条目')

console.log(fails === 0 ? '\nPROXY-CTX: ALL PASSED' : `\nPROXY-CTX: ${fails} FAILED`)
process.exitCode = fails === 0 ? 0 : 1