#!/usr/bin/env node
/**
 * 整块面板渲染冒烟（TDZ / 初始化顺序回归）。
 *
 * 真实事故：中栏会话引用改成「先取节点绑定再 retain」后，effect 的依赖数组
 * 里引用了尚未初始化的 `rootPath`，浏览器整块工作台变成
 * 「Cannot access 'rootPath' before initialization」错误页。
 * 之前的 UI 门禁只做源码静态断言与子视图渲染，没渲染整个面板，因此没拦住。
 *
 * 本门禁用最小 React 桩把 WorkbenchPanel 真正调用一次：
 *   - hooks 立即求值（useMemo/useCallback 执行工厂，useEffect 也同步执行）；
 *   - 依赖数组会在组件体里被求值，所以「引用后声明的 const」会立刻抛 TDZ；
 *   - 任何渲染期抛错都算失败。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createWorkbenchPanel } from '../src/WorkbenchPanel.js'

const here = path.dirname(fileURLToPath(import.meta.url))
void here

/* ------------------------------ React 桩 ------------------------------ */

const states = []
let stateIndex = 0
const effects = []

const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState(initial) {
    const index = stateIndex++
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
    return [states[index], (next) => {
      states[index] = typeof next === 'function' ? next(states[index]) : next
    }]
  },
  useRef(initial) {
    const index = stateIndex++
    if (!(index in states)) states[index] = { current: initial }
    return states[index]
  },
  // 立即执行工厂：让组件体里所有依赖计算都真实发生（TDZ 会在此暴露）。
  useMemo(factory) {
    stateIndex += 1
    return factory()
  },
  useCallback(fn) {
    stateIndex += 1
    return fn
  },
  useEffect(fn) {
    stateIndex += 1
    effects.push(fn)
    return undefined
  },
  useLayoutEffect(fn) {
    stateIndex += 1
    effects.push(fn)
    return undefined
  },
  Component: class {
    constructor(props) {
      this.props = props
    }
  },
  version: '18.2.0',
}

/* --------------------------- 全局环境桩 --------------------------- */

const originalFetch = globalThis.fetch
globalThis.fetch = async () => ({
  ok: false,
  status: 500,
  json: async () => ({ ok: false, message: 'stub' }),
})
if (typeof globalThis.localStorage === 'undefined') {
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  }
}
if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis
}

/* --------------------------- 渲染面板 --------------------------- */

let failed = null
try {
  const Panel = createWorkbenchPanel(React)
  assert.equal(typeof Panel, 'function', 'createWorkbenchPanel 必须返回组件')
  // 重置 hook 槽位，模拟一次全新挂载。
  stateIndex = 0
  states.length = 0
  effects.length = 0
  const tree = Panel({
    project: '',
    server: null,
    config: null,
    // 模拟「宿主提供会话桥 + 会话槽位」这条真机路径，
    // 正是这条路径引入了对 rootPath 的依赖。
    sessionBridge: {
      available: true,
      retainSession: () => ({ sessionId: 'sess-x', release() {} }),
      releaseSession: () => {},
      openSession: async () => true,
      createSession: async () => 'sess-x',
      promptSession: async () => true,
      currentSessionId: () => '',
      subscribe: () => () => {},
    },
    renderSlot: () => ({ type: 'slot', props: {}, children: [] }),
    SessionProvider: (props) => ({ type: 'provider', props, children: props.children }),
  })
  assert.ok(tree, '面板必须返回可渲染节点')
} catch (error) {
  failed = error
} finally {
  globalThis.fetch = originalFetch
}

assert.equal(
  failed,
  null,
  failed
    ? `面板渲染抛出：${failed && failed.message ? failed.message : failed}`
    : '',
)

/* ------------------------ 副作用也必须可安全初始化 ------------------------ */

let effectFailed = null
try {
  for (const fn of effects) {
    const cleanup = fn()
    if (typeof cleanup === 'function') cleanup()
  }
} catch (error) {
  effectFailed = error
}
assert.equal(
  effectFailed,
  null,
  effectFailed
    ? `面板副作用执行抛出：${effectFailed && effectFailed.message ? effectFailed.message : effectFailed}`
    : '',
)

console.log(
  `Panel render checks passed: full WorkbenchPanel render with ${effects.length} effects executed, no initialization-order (TDZ) errors.`,
)
