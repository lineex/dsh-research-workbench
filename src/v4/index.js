/**
 * v4 自动驾驶 — 客户端入口（标准 Web Client 槽位）。
 *
 * 关键背景（真机排查结论）：
 *   `desktopWorkbenches` 是 **外部插件 dsh-desktop-workbenches 提供的服务**，
 *   本机 DSH 的内置包里完全没有它（全量 grep app.asar 结果 0 命中）。
 *   把它写进模块级 `inject` 会让 Cordis 永远等待该服务 → `apply()` 从不执行
 *   → 工作台永远不出现（用户实际遇到的现象）。
 *
 * 现在的做法：只用本机真实存在的槽位
 *   · `sidebar.panellist`（list, root）—— 侧栏面板图标，`id` 必须与 main 的 key 对应
 *   · `main`（keyed, root）—— 按 key 切换的中央主面板；key 不是 `conversation`
 *     时宿主不注入 Session，正好用于「看结果」这类不绑定会话的业务页
 *
 * 对话保持原生：工作台只占一个 main 面板，用户随时切回 `conversation` 主面板，
 * 两侧互不侵入 —— 比 v3 的 customFrame 自绘聊天更符合「原生对话」要求。
 */

import { createV4Panel } from './v4/Panel.js'
import { V4_CSS } from './v4/constants.js'

const PANEL_KEY = 'research-workbench'
const TITLE = '研究项目工作台'
const ICON_ORDER = 21

/** 侧栏图标：一束「想法 → 任务 → 结果」的收敛箭头。 */
export function WorkbenchIcon(React) {
  const h = React.createElement
  return function Icon(props) {
    // 槽位会传 size（边长像素）；没有时退回 16。
    const size = (props && typeof props.size === 'number' && props.size > 0 && props.size) || 16
    return h(
      'svg',
      { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, fill: 'none' },
      h('path', { d: 'M3 6h6M3 12h9M3 18h6', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
      h('path', {
        d: 'M14 6l3 6-3 6',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
      h('circle', { cx: 20, cy: 12, r: 1.8, fill: 'currentColor' }),
    )
  }
}

/** 创建 Cordis 客户端插件描述。 */
export function createClientPlugin(React) {
  const Panel = createV4Panel(React)
  const Icon = WorkbenchIcon(React)

  /** 错误边界：面板崩溃不白屏。仅真 React 才套（shim 无 Component 语义）。 */
  const createBoundary = () => {
    if (!React || typeof React.Component !== 'function') return null
    const proto = React.Component.prototype
    if (!proto || !proto.isReactComponent) return null
    return class V4Boundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }
      static getDerivedStateFromError(error) {
        return { error }
      }
      componentDidCatch(error) {
        try {
          console.error('[dsh-research-workbench/v4] 面板渲染崩溃：', error)
        } catch {
          /* ignore */
        }
      }
      render() {
        if (!this.state.error) return this.props.children
        return React.createElement(
          'div',
          { style: { padding: 18, fontSize: 12.5, lineHeight: 1.6, overflow: 'auto' } },
          React.createElement('div', { style: { fontWeight: 700, marginBottom: 6 } }, '工作台这一块渲染出错（对话与数据未受影响）'),
          React.createElement('div', { style: { opacity: 0.8, marginBottom: 10 } }, String(this.state.error.message || this.state.error)),
          React.createElement(
            'button',
            {
              type: 'button',
              className: 'rdw4-btn',
              style: { padding: '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' },
              onClick: () => this.setState({ error: null }),
            },
            '重试渲染',
          ),
        )
      }
    }
  }

  const Boundary = createBoundary()
  const isRealReact = Boolean(React && typeof React.version === 'string' && /^\d+\./.test(React.version))
  const Guarded = isRealReact && Boundary ? (props) => React.createElement(Boundary, null, React.createElement(Panel, props)) : Panel

  /** 面板在非 conversation 主面板里渲染：自己铺满，并注入主题样式。 */
  function MainPanelView(props) {
    return React.createElement(
      'div',
      {
        style: {
          height: '100%',
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        },
      },
      React.createElement('style', null, V4_CSS),
      React.createElement(Guarded, props),
    )
  }

  return {
    name: 'dsh-research-workbench',

    /**
     * 只声明本机真实存在的客户端服务。
     * `slots` 是整个 Web Client 的槽位注册表，任何 UI 插件都靠它。
     */
    inject: ['slots'],

    apply(ctx) {
      if (!ctx || !ctx.slots || typeof ctx.slots.register !== 'function') return

      // ① 侧栏图标：id 必须与下面 main 面板的 key 一致，点击即切到该主面板。
      ctx.effect(
        () =>
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_KEY,
                order: ICON_ORDER,
                label: () => TITLE,
              },
              Icon,
            ),
          ),
        'dsh-research-workbench: 侧栏图标',
      )

      // ② 中央主面板：key = PANEL_KEY；非 conversation key 不绑定 Session。
      ctx.effect(
        () =>
          ctx.slots.inject('main', () =>
            ctx.slots.register(
              {
                name: 'main',
                key: PANEL_KEY,
                locale: 'common',
              },
              MainPanelView,
            ),
          ),
        'dsh-research-workbench: 主面板',
      )
    },
  }
}

export { V4_CSS }