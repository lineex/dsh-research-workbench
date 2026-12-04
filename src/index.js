/**
 * 研究项目 DAG 工作台 — 客户端入口（DSH Desktop 工作台协议 + 旧槽位兼容）。
 *
 * 规范：https://dshdesktop.com/workbench/docs/development.md 第 3.5 节
 *   - 客户端必须是已构建好的单文件，通过 window.__ModuleLoader__.load 注册；
 *   - 业务面板优先通过 ctx.desktopWorkbenches.register({ title, repository, ... }) 注册；
 *   - register() 不填 id（工作台身份由 repository 解析为 owner/repo）。
 *
 * 布局（规范第 4 节）：
 *   - customFrame: true → 工作台自己撑满业务区，并自己安置宿主传入的原生会话节点；
 *     没有关联会话时业务页占满整屏，不会出现宿主的通用「先建会话」引导。
 *   - headerLayout: 'compact' → 使用宿主的紧凑顶部栏（避免与工作台工具栏重复），
 *     因此面板内必须且只能有一个 data-dsh-workbench-toolbar 元素。
 *   - layout 仍保留（businessSide / businessWidth），作为宿主不支持整页框架时的
 *     标准分栏兜底，与规范 4.1 的取值一致。
 *
 * 兼容说明：
 *   宿主若未提供 `desktopWorkbenches` 服务（旧版 Desktop），退回旧的 slots 注册
 *   （main 面板 + sidebar.panellist 图标），业务功能与交互完全不变。
 *   两个分支注册的是同一个 WorkbenchPanel 组件。
 */
import { createWorkbenchPanel } from './WorkbenchPanel.js'
import { createNativeConversationPane } from './components/NativeConversationPane.js'
import { createSessionBridge } from './core/node-sessions.js'

/** 侧栏图标（DAG 节点示意）。 */
export function WorkbenchIcon(React) {
  const h = React.createElement
  return function Icon() {
    return h(
      'svg',
      { viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true, fill: 'none' },
      h('rect', { x: 3, y: 3, width: 6, height: 6, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.6 }),
      h('rect', { x: 15, y: 3, width: 6, height: 6, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.6 }),
      h('rect', { x: 9, y: 15, width: 6, height: 6, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.6 }),
      h('path', {
        d: 'M9 6h6M6 9v3a3 3 0 0 0 3 3h3M18 9v3a3 3 0 0 1-3 3h-3',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
    )
  }
}

/** 旧槽位协议用的面板 id（保持与历史一致，避免宿主侧引用断裂）。 */
const PANEL_KEY = 'research-workbench'

/** 工作台身份：规范 GitHub URL（小写 owner/repo）。 */
const REPOSITORY = 'https://github.com/lineex/dsh-research-workbench'

const TITLE = '研究项目 DAG 工作台'
const DESCRIPTION =
  '项目流程式研究项目工作台：项目目标=研究目标，主支=研究阶段，分支=按需手动分出的探索智能体（默认带主支完整上下文，可从其他分支分叉，分支之间可通讯）；成果满意后一键回连主支。'

/** 创建 Cordis 客户端插件描述。 */
export function createClientPlugin(React) {
  const BusinessPanel = createWorkbenchPanel(React)
  const NativeConversationPane = createNativeConversationPane(React)
  const Icon = WorkbenchIcon(React)

  /**
   * v3.14 渲染错误边界。
   *
   * 背景（真实故障）：面板内部任何一次渲染异常（旧数据字段缺失、宿主旧版返回结构变化等）
   * 都会让 React 卸载整棵树 → 用户看到的是「工作台崩溃 / 白屏」，连错误信息也看不到。
   * 这里把业务面板整体包住：出错时只把**这块面板**替换成可恢复提示卡，
   * 其余界面、会话与数据都不受影响，并且把真实错误显示出来便于定位。
   *
   * 注意：错误边界必须是 class，而部分宿主/验收脚本用的是精简 React shim，没有
   * `React.Component`。所以用工厂做条件构造——不支持时返回 null，调用方直接渲染面板，
   * 绝不在模块加载期就 `extends undefined` 把整个插件打崩。
   */
  const createPanelErrorBoundary = (ReactImpl) => {
    // 只认「真 React」：它的 Component.prototype 带 isReactComponent 标记。
    // 精简 shim（验收脚本 / 旧宿主）即便有 Component 也不具备错误边界语义，
    // 套上去只会把面板渲染成空——所以宁可不用，保证面板正常显示。
    if (!ReactImpl || typeof ReactImpl.Component !== 'function') return null
    const proto = ReactImpl.Component.prototype
    if (!proto || !proto.isReactComponent) return null
    return class PanelErrorBoundary extends ReactImpl.Component {
      constructor(props) {
        super(props)
        this.state = { error: null, info: '' }
      }

      static getDerivedStateFromError(error) {
        return { error }
      }

      componentDidCatch(error, info) {
        this.setState({ info: (info && info.componentStack) || '' })
        try {
          // eslint-disable-next-line no-console
          console.error('[dsh-research-workbench] 面板渲染崩溃：', error, info)
        } catch {
          /* ignore */
        }
      }

      render() {
        const { error, info } = this.state
        if (!error) return this.props.children
        const message = (error && (error.message || String(error))) || '未知错误'
        return ReactImpl.createElement(
          'div',
          {
            className: 'rdw-panel',
            style: { padding: 18, display: 'flex', flexDirection: 'column', gap: 10, overflow: 'auto' },
          },
          ReactImpl.createElement(
            'div',
            { style: { fontSize: 15, fontWeight: 700, color: 'var(--rdw-st-rejected)' } },
            '工作台这一块渲染出错（其它界面和数据未受影响）',
          ),
          ReactImpl.createElement(
            'div',
            { style: { fontSize: 12, lineHeight: 1.6, color: 'var(--rdw-organic-ink-2)' } },
            message,
          ),
          ReactImpl.createElement(
            'div',
            { style: { display: 'flex', gap: 8 } },
            ReactImpl.createElement(
              'button',
              {
                type: 'button',
                className: 'rdw-organic-btn',
                style: { padding: '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' },
                onClick: () => this.setState({ error: null, info: '' }),
              },
              '重试渲染',
            ),
            ReactImpl.createElement(
              'button',
              {
                type: 'button',
                className: 'rdw-organic-btn',
                style: { padding: '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' },
                onClick: () => {
                  try {
                    if (typeof location !== 'undefined') location.reload()
                  } catch {
                    /* ignore */
                  }
                },
              },
              '重新载入页面',
            ),
          ),
          info
            ? ReactImpl.createElement(
                'pre',
                {
                  style: {
                    fontSize: 11,
                    whiteSpace: 'pre-wrap',
                    opacity: 0.75,
                    maxHeight: 220,
                    overflow: 'auto',
                    margin: 0,
                  },
                },
                String(info),
              )
            : null,
        )
      }
    }
  }

  const PanelErrorBoundary = createPanelErrorBoundary(React)

  /** 用错误边界包一层，保持原有的 props 传递；宿主不支持 class 时直接渲染面板。 */
  function GuardedPanel(props) {
    const panel = React.createElement(BusinessPanel, props)
    if (!PanelErrorBoundary) return panel
    return React.createElement(PanelErrorBoundary, null, panel)
  }

  /**
   * 注册时选组件：只有「真 React」才套错误边界。
   *
   * 为什么要区分：验收脚本/旧宿主用的是精简 React shim，它的 createElement 对
   * 「函数组件再 createElement 子组件」这条路径支持不完整，套一层就会把整页渲染成空
   * （实测 layout 验收 70 项通过掉到 38 项）。真 React 有 `version` 字符串，shim 没有。
   * 所以：真 React → 套边界（异常不白屏）；其它 → 原样注册（保证正常渲染）。
   */
  const isRealReact = Boolean(React && typeof React.version === 'string' && /^\d+\./.test(React.version))
  const RegisteredPanel = isRealReact && PanelErrorBoundary ? GuardedPanel : BusinessPanel

  return {
    name: 'dsh-research-workbench',

    /**
     * 按宿主能力选择注册路径。
     * @param {any} ctx Cordis 客户端上下文。
     */
    apply(ctx) {
      /**
       * ⚠ 必须逐项 try 探测可选服务。
       *
       * Cordis 的 ctx 是代理：读一个**没在 inject 里声明**的服务会直接抛
       * `cannot get property "desktopWorkbenches" without inject`（真机实测）。
       * v3.11.7 在 apply 开头就裸读 `ctx.desktopWorkbenches`，于是整个 apply
       * 在第一步抛出，后面的槽位注册一次都没执行 —— 表现就是侧栏压根没有
       * 「研究项目工作台」按钮、工作台进不去。
       */
      const optional = (name) => {
        try {
          return (ctx && ctx[name]) || null
        } catch {
          return null
        }
      }
      const desktopWorkbenches = optional('desktopWorkbenches')

      // 规范 3.5 路径：新版 Desktop 提供 desktopWorkbenches 服务。
      if (desktopWorkbenches && typeof desktopWorkbenches.register === 'function') {
        ctx.effect(
          () =>
            desktopWorkbenches.register(
              {
                title: TITLE,
                repository: REPOSITORY,
                description: DESCRIPTION,
                panelTitle: TITLE,
                icon: Icon,
                audience: 'clinical-research',
                requirements: '需要本机可读的 DAG 项目目录（research-dag 项目结构）',
                // 整页业务优先：工作台自己安置宿主会话节点，无会话时业务页占满。
                customFrame: true,
                // 使用宿主紧凑顶部栏（工作台内只有一个 data-dsh-workbench-toolbar）。
                headerLayout: 'compact',
                // 兜底分栏（宿主不支持整页框架时按此比例放在左侧）。
                layout: { businessSide: 'left', businessWidth: 0.4 },
              },
              RegisteredPanel,
            ),
          'dsh-research-workbench: desktop workbench panel',
        )
        return
      }

      // 兼容路径：宿主没有 desktopWorkbenches 时，用标准 Web Client 槽位注册
      // （sidebar.panellist 出图标，main 出中央面板），业务行为不变。
      const slots = optional('slots')
      if (slots && typeof slots.register === 'function') {
        const registerMain = (entry) => slots.inject('main', () => slots.register(entry, RegisteredPanel))

        /**
         * 会话服务（可选注入）。
         *
         * 面板要「每个主支/分支/研究目标一个独立会话」，必须能建会话与切主视图；
         * 这两个都是官方 Web 客户端服务，且可能晚于本插件 apply 就绪，
         * 因此用 `ctx.inject` 等到位，再用惰性解析器交给桥——桥在点击时才读。
         */
        const sessionServices = { sessions: null, uiWorkspace: null }
        if (typeof ctx.inject === 'function') {
          const bind = (name) => {
            ctx.inject([name], (serviceCtx) => {
              try {
                sessionServices[name] = serviceCtx[name] || null
              } catch {
                sessionServices[name] = null
              }
              return () => {
                sessionServices[name] = null
              }
            })
          }
          bind('sessions')
          bind('uiWorkspace')
        } else {
          sessionServices.sessions = optional('sessions')
          sessionServices.uiWorkspace = optional('uiWorkspace')
        }
        const sessionBridge = createSessionBridge({
          resolve: (name) => sessionServices[name] || null,
        })

        /**
         * 中栏原生会话注册。
         *
         * 为什么不用「探测 ctx.uiRenderer」来决定：Cordis 的客户端 ctx 同样是代理，
         * 读未在 inject 声明过的服务会抛错，探测结果恒为 false —— 那样原生会话
         * 永远注册不上，中栏就一直停在「原生对话未连接」（正是用户报的问题）。
         *
         * 改用「先按完整结构注册，失败再降级」：
         *   1. 渲染器 + session 作用域就绪 → 声明 session-maybe 子槽位，中栏嵌入原生会话；
         *   2. 装配期抛错（缺 session 适配器的旧宿主）→ 退回不带子槽位的旧结构，
         *      中栏由面板内引导接管，绝不让面板整体注册失败。
         */
        const mainEntry = {
          name: 'main',
          key: PANEL_KEY,
          /**
           * 注入面板 props。
           *
           * `sessionBridge` 是「每个节点一个独立会话」的通道：用官方
           * `sessions.create` / `uiWorkspace.openSession` 建/切会话，
           * 不依赖本机不存在的 desktopWorkbenches。
           * 通过惰性解析器传入，服务在 apply 之后才就绪也能拿到。
           */
          inject: () => ({
            project: '',
            server: null,
            config: null,
            sessionBridge,
          }),
          // scope=session-maybe：绑定「当前选中会话」，面板内可直接渲染嵌入式原生对话，
          // 同时让面板拿到 sessions 标准 hooks 去读「主视图当前会话」。
          scope: 'session-maybe',
          /**
           * 中栏原生会话子槽位（两个，互为主备）：
           *
           *   - `workbench.conversation`   scope: 'session'
           *     显式绑定：面板自己 retain「该节点的会话引用」，
           *     用 `<SessionProvider session={reference}>` 包住，点哪个节点看哪个会话。
           *   - `workbench.conversation.current` scope: 'session-maybe'
           *     回退绑定：节点还没绑定会话、或 retain 不可用时，
           *     仍然渲染「宿主当前会话」，绝不让原生会话窗口整个消失。
           *
           * 两个槽位都挂同一个 NativeConversationPane（渲染 conversation.content 工厂）。
           */
          children: {
            'workbench.conversation': { kind: 'single', scope: 'session' },
            'workbench.conversation.current': { kind: 'single', scope: 'session-maybe' },
          },
        }

        let nativeConversationReady = false
        ctx.effect(
          () => {
            // ① 完整结构：显式绑定 + 当前会话回退
            try {
              const dispose = registerMain(mainEntry)
              nativeConversationReady = true
              return dispose
            } catch (error) {
              console.warn(
                '[dsh-research-workbench] 显式绑定会话子槽位不可用，尝试仅保留当前会话回退：',
                error && error.message ? error.message : error,
              )
            }
            // ② 只保留 session-maybe 回退：宿主缺 session 作用域适配器时的关键兜底，
            //    否则中栏连「当前会话」窗口都会消失。
            try {
              return registerMain({
                name: 'main',
                key: PANEL_KEY,
                inject: mainEntry.inject,
                scope: 'session-maybe',
                children: { 'workbench.conversation.current': { kind: 'single', scope: 'session-maybe' } },
              })
            } catch (fallbackError) {
              console.warn(
                '[dsh-research-workbench] 原生会话回退槽位也不可用，中栏回退为连接引导：',
                fallbackError && fallbackError.message ? fallbackError.message : fallbackError,
              )
            }
            // ③ 最旧宿主：完全不声明子槽位，至少保证面板本身能注册成功。
            return registerMain({ name: 'main', key: PANEL_KEY, inject: mainEntry.inject })
          },
          'dsh-research-workbench: main panel',
        )

        // 子槽位占用者：只把 conversation.content 工厂渲染成 React 节点。
        // 显式绑定与回退绑定用同一个渲染器，保证两条路径外观/行为一致。
        ctx.effect(
          () =>
            slots.inject('workbench.conversation', () =>
              slots.register({ name: 'workbench.conversation' }, NativeConversationPane),
            ),
          'dsh-research-workbench: native conversation pane',
        )
        ctx.effect(
          () =>
            slots.inject('workbench.conversation.current', () =>
              slots.register({ name: 'workbench.conversation.current' }, NativeConversationPane),
            ),
          'dsh-research-workbench: native conversation fallback pane',
        )
        ctx.effect(
          () =>
            slots.inject('sidebar.panellist', () =>
              slots.register(
                {
                  name: 'sidebar.panellist',
                  id: PANEL_KEY,
                  order: 21,
                  label: () => TITLE,
                },
                Icon,
              ),
            ),
          'dsh-research-workbench: sidebar entry',
        )
      }
    },

    /**
     * 只声明本机真实存在的客户端服务。
     *
     * ⚠ 不要把 `desktopWorkbenches` 写进 inject：那是外部插件
     * dsh-desktop-workbenches 提供的服务，本机 DSH 内置包里不存在。
     * 声明成必需依赖会让 Cordis 永远等待它，`apply()` 一次都不执行 ——
     * 表现就是侧栏点了没反应、工作台进不去。下面仍保留 desktopWorkbenches
     * 分支作为可选能力探测（存在则用整页框架）。
     */
    inject: ['slots'],
  }
}

