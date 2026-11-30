/**
 * v4 自动驾驶 — 客户端入口。
 *
 * 与 v3 的最大区别：**不再内嵌聊天，不再 customFrame**。
 * 面板以标准分栏出现在左侧（`businessSide: 'left'`, `businessWidth: 0.34`），
 * 右侧是宿主渲染的原生对话 —— 这是「对话界面保持原生」的实现方式
 * （V4-CONTRACT §6，依据 `.ref/development.md` 178–179 行的两种布局定义）。
 *
 * 兼容：宿主没有 `desktopWorkbenches` 时退回旧槽位注册（面板功能不变）。
 */

import { createV4Panel } from './v4/Panel.js'
import { V4_CSS } from './v4/constants.js'

const PANEL_KEY = 'research-workbench'
const REPOSITORY = 'https://github.com/lineex/dsh-research-workbench'
const TITLE = '研究项目工作台'
const DESCRIPTION =
  '自动驾驶式研究项目工作台：你只给想法和任务、只看结果；立项、拆主支、开分支、跑分析、写交接由 AI 用 rdw_* 工具推进。对话保持 DSH 原生界面，工作台只做侧边三栏（想法 / 任务 / 结果）。'

/** 侧栏图标：一束「想法 → 任务 → 结果」的收敛箭头。 */
export function WorkbenchIcon(React) {
  const h = React.createElement
  return function Icon() {
    return h(
      'svg',
      { viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true, fill: 'none' },
      h('path', {
        d: 'M3 6h6M3 12h9M3 18h6',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
      }),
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
  const Registered = isRealReact && Boundary ? (props) => React.createElement(Boundary, null, React.createElement(Panel, props)) : Panel

  return {
    name: 'dsh-research-workbench',

    apply(ctx) {
      if (ctx && ctx.desktopWorkbenches && typeof ctx.desktopWorkbenches.register === 'function') {
        ctx.effect(
          () =>
            ctx.desktopWorkbenches.register(
              {
                title: TITLE,
                repository: REPOSITORY,
                description: DESCRIPTION,
                panelTitle: TITLE,
                icon: Icon,
                audience: 'clinical-research',
                requirements: '需要一个 research-dag 研究项目目录（含 control/ledger.json）',
                // 关键：不接管整页框架 —— 右侧留给宿主原生对话。
                customFrame: false,
                layout: { businessSide: 'left', businessWidth: 0.34 },
              },
              Registered,
            ),
          'dsh-research-workbench: desktop workbench panel (native conversation layout)',
        )
        return
      }

      if (ctx && ctx.slots && typeof ctx.slots.register === 'function') {
        ctx.effect(
          () =>
            ctx.slots.inject('main', () =>
              ctx.slots.register({ name: 'main', key: PANEL_KEY, inject: () => ({}) }, Registered),
            ),
          'dsh-research-workbench: legacy main panel',
        )
        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                { name: 'sidebar.panellist', id: PANEL_KEY, order: 21, label: () => TITLE },
                Icon,
              ),
            ),
          'dsh-research-workbench: legacy sidebar entry',
        )
      }
    },

    inject: ['desktopWorkbenches', 'slots'],
  }
}

export { V4_CSS }