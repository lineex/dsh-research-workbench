/**
 * 中栏 · 原生会话挂载点（Web 槽位路径）。
 *
 * 背景（真机实测得到的根因）：
 *   - 旧路径依赖宿主的 `desktopWorkbenches` 整页框架，由宿主把原生会话节点当 props
 *     传进来（`injected.conversation`）。本机 DSH 没有这个服务，中栏于是永远显示
 *     「原生对话未连接」——原生会话窗口实际用不了。
 *   - 官方 Web 客户端的做法（`@deepseek-ai/dsh-client-ui-subagent` 的右栏会话）是：
 *       renderFactorySlot('conversation.content',
 *         { variant: 'embedded', phase, hero },
 *         { slots: { views: FixedChatView } })
 *     其中 FixedChatView 用**工厂 occurrence 自带的** renderSlot 渲染
 *     `conversation.session`，把视图固定为 Chat。
 *
 * 这里照抄同一套契约：本组件注册在 `workbench.conversation`（scope: session-maybe），
 * 拿到的是「当前选中会话」的绑定与标准 hooks，因此可以直接渲染嵌入式原生会话，
 * 不再需要宿主把节点传进来。
 *
 * 约定：任何一步取不到（旧宿主 / 精简 React shim / 工厂未注册）都必须安全退化，
 * 绝不能让整个工作台白屏——组件只返回可读提示。
 */

/** 取标准 hook；宿主没提供时用稳定空实现，保证 hook 调用顺序不变。 */
function pickHook(kit, name) {
  if (kit && typeof kit[name] === 'function') return kit[name]
  return function emptyHook(selector) {
    return typeof selector === 'function' ? selector(undefined) : undefined
  }
}

const identity = (value) => value

export function createNativeConversationPane(React) {
  const h = React.createElement

  /** 固定到 Chat 视图：嵌入式会话不需要轨迹页签与宽度手柄。 */
  function ChatOnlyView(props) {
    const renderSlot = props && props.renderSlot
    if (typeof renderSlot !== 'function') return null
    try {
      return renderSlot('conversation.session', { view: 'chat' })
    } catch {
      // 宿主没有该子槽位（版本差异）时不展示任何东西，避免把整块渲染炸掉。
      return null
    }
  }

  function Notice(message, detail) {
    return h(
      'div',
      {
        className: 'rdw-native-conversation-notice',
        style: {
          flex: '1 1 auto',
          minHeight: 0,
          padding: '22px 16px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 8,
          fontSize: 12.5,
          lineHeight: 1.65,
          color: 'var(--rdw-organic-ink-2)',
        },
      },
      h('strong', { style: { fontSize: 13 } }, message),
      detail ? h('div', null, detail) : null,
    )
  }

  return function NativeConversationPane(props) {
    const kit = props && typeof props === 'object' ? props : {}
    const renderFactorySlot = typeof kit.renderFactorySlot === 'function' ? kit.renderFactorySlot : null

    // 与官方实现一致：由会话状态推导 shell phase，保证首屏/空会话/进行中都不错位。
    const session = pickHook(kit, 'useSession')(identity)
    const conversation = pickHook(kit, 'useConversation')(identity)
    const sessionId = typeof kit.sessionId === 'string' ? kit.sessionId : ''
    const summary = pickHook(kit, 'useSessions')((state) =>
      state && state.byId && sessionId ? state.byId[sessionId] : undefined,
    )

    let phase = 'active'
    let hero = false
    if (session && typeof session === 'object') {
      const targetActive = Boolean(
        conversation && conversation.activeTargets && conversation.activeTargets.size > 0,
      )
      const started = session.blank === false && session.awaitingFirstTurn === false
      const shellPhase = targetActive || started || session.running === true
        ? 'active'
        : session.promptAttempted
          ? 'engaging'
          : 'blank'
      const summaryBlank = summary && typeof summary === 'object' ? summary.blank : undefined
      const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true
      hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
      phase = settling ? 'settling' : hero ? 'hero' : 'active'
    }

    if (!renderFactorySlot) {
      return Notice(
        '当前宿主不提供原生会话渲染能力',
        '请在 DSH 原生对话里继续这个分支；工作台左栏项目树与右栏结果照常可用。',
      )
    }

    try {
      return renderFactorySlot(
        'conversation.content',
        { variant: 'embedded', phase, hero },
        { slots: { views: ChatOnlyView } },
      )
    } catch (error) {
      const message = error && error.message ? String(error.message).slice(0, 240) : '未知错误'
      return Notice('原生会话渲染失败', message)
    }
  }
}