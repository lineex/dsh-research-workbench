/**
 * 节点级会话桥接 —— 「每个主支 / 分支 / 研究目标都是独立会话窗口」的落地层。
 *
 * 背景（真机根因）：
 *   旧实现把「打开节点会话 / 切换到该会话 / 注入上下文」全部挂在宿主
 *   `desktopWorkbenches`（整页框架）上。本机 DSH 没有这个服务，
 *   于是点任何节点都不会切会话，也就谈不上「每个节点一个窗口」。
 *
 * 本模块只依赖官方 Web 客户端服务：
 *   - `sessions`    ：create({cwd}) / list 快照（retainedBy.mainView 标记主视图会话）
 *   - `uiWorkspace` ：openSession(sessionId)（切主视图会话，等价 Sidebar 点击）
 * 全部通过参数注入，方便在没有浏览器的环境里做单元测试。
 *
 * 递归结果（RSI 环）：
 *   节点 → 会话 的绑定由宿主持久化（control/rdw-rib-meta.json 的 sessionOf）。
 *   首次打开某节点会话时，把「上游已验收成果 + 祖先分支链 + 本节点任务」拼成的
 *   上下文提示词发给该会话；成果被验收后，下游上下文过期，需要重新编译并再注入。
 *   本模块负责「取绑定 → 建会话 → 注入上下文 → 切过去」这条链，
 *   不负责上下文内容本身的业务计算（由 host 侧编译）。
 */

/** 节点种类。 */
export const NODE_GOAL = 'goal'
export const NODE_MODULE = 'module'
export const NODE_BRANCH = 'branch'
/** 动作/按钮种类：工作台任一个能与研究者沟通的控件都可拥有独立会话。 */
export const NODE_ACTION = 'action'

/**
 * 动作会话 id 约束 —— 必须与 lib/host.js 的 ACTION_ID_RE 逐字一致。
 *
 * 宿主用它校验 `session-get` / `session-bind` 里的 action 键；
 * 这里若放宽，前端能生成但宿主拒收，表现为「按钮点了没反应、每次重开都新建会话」。
 */
export const ACTION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/

/**
 * 把任意入口标识（可能是中文标签、带空格/斜杠的键）折叠成合法 actionId。
 *
 * 规则与宿主保持一致：只留 `[A-Za-z0-9._-]`，首字符必须是字母或数字，
 * 总长 ≤40。非法字符统一折叠成 `-`，避免「分支 A/B」这类标签直接拼进键。
 *
 * @returns {string} 合法 actionId；无法折叠时返回空串（调用方按无会话处理）。
 */
export function sanitizeActionId(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!raw) return ''
  const cleaned = raw
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 40)
    .replace(/[^A-Za-z0-9_]+$/, '')
  return ACTION_ID_RE.test(cleaned) ? cleaned : ''
}

/**
 * 生成「动作/按钮」会话键：`action:<actionId>`。
 *
 * 需求：工作台里任何一个能与研究者沟通的入口（讨论、下发指令、同伴通讯……）
 * 都可以拥有**自己**的原生会话与智能体，而不是全部挤进同一个全局会话。
 * 键与节点键（goal / module: / branch:）互不干扰：同一个分支的「讨论」不能
 * 覆盖该分支自己的会话。
 *
 * @returns {string} 合法动作键；actionId 非法时返回空串。
 */
export function actionKeyOf(actionId) {
  const id = sanitizeActionId(actionId)
  return id ? `action:${id}` : ''
}

/**
 * 已知动作入口的显示名。
 *
 * 动作键持久化在项目的 sessionOf 里，但「这个 action id 是哪个按钮」的标签
 * 只存在内存时，刷新后徽标会退化成 `入口 goal-discussion`。
 * 这里给内置入口一个稳定名字；动态入口仍可由调用方通过 labels 覆盖。
 */
export const ACTION_SESSION_LABELS = {
  'goal-discussion': '研究目标讨论',
  'mainline-plan': 'AI 主线讨论',
  'branch-directive': '分支指令',
  'review-discussion': '结果审阅讨论',
}

/**
 * 会话键 → 人类可读描述（中栏徽标、提示文案用）。
 *
 * @param {string} key sessionOf 里的键
 * @param {{labels?: Record<string,string>}} [options] 动作键 → 入口显示名
 * @returns {{key:string, kind:string, id:string, label:string, isAction:boolean}|null}
 */
export function describeSessionKey(key, options = {}) {
  const parsed = parseNodeKey(key)
  if (!parsed) return null
  const labels = options && options.labels && typeof options.labels === 'object' ? options.labels : {}
  if (parsed.kind === NODE_GOAL) {
    return { key: 'goal', kind: NODE_GOAL, id: '', label: '研究目标', isAction: false }
  }
  if (parsed.kind === NODE_MODULE) {
    return { key: `module:${parsed.module}`, kind: NODE_MODULE, id: parsed.module, label: `主支 ${parsed.module}`, isAction: false }
  }
  if (parsed.kind === NODE_BRANCH) {
    return {
      key: `branch:${parsed.module}/${parsed.branch}`,
      kind: NODE_BRANCH,
      id: parsed.branch,
      label: `分支 ${parsed.branch}`,
      isAction: false,
    }
  }
  const label =
    (typeof labels[parsed.action] === 'string' && labels[parsed.action]) ||
    ACTION_SESSION_LABELS[parsed.action] ||
    `入口 ${parsed.action}`
  return { key: `action:${parsed.action}`, kind: NODE_ACTION, id: parsed.action, label, isAction: true }
}

/**
 * 生成宿主持久化用的节点键。
 *
 * 必须与 lib/host.js 的 normalizeSessionKey 完全一致，否则查不到已绑定的会话：
 *   - 研究目标          → `goal`
 *   - 主支              → `module:<moduleId>`
 *   - 分支              → `branch:<moduleId>/<branchId>`
 *   - 动作/按钮入口     → `action:<actionId>`（见 actionKeyOf）
 *
 * @returns {string} 合法键；参数不完整时返回空串。
 */
export function nodeKeyOf({ kind, module, branch, action } = {}) {
  const mod = typeof module === 'string' ? module.trim() : ''
  const rib = typeof branch === 'string' ? branch.trim() : ''
  const act = typeof action === 'string' ? action.trim() : ''
  if (kind === NODE_GOAL) return 'goal'
  if (kind === NODE_MODULE) return mod ? `module:${mod}` : ''
  if (kind === NODE_ACTION) return act ? `action:${act}` : ''
  if (kind === NODE_BRANCH) {
    if (!mod || !rib) return ''
    return `branch:${mod}/${rib}`
  }
  return ''
}

/**
 * 解析节点键，供「从键反推要注入什么上下文」用。
 * @returns {{kind:string, module:string, branch:string, action?:string}|null}
 */
export function parseNodeKey(key) {
  const text = typeof key === 'string' ? key.trim() : ''
  if (!text) return null
  if (text === 'goal') return { kind: NODE_GOAL, module: '', branch: '' }
  if (text.startsWith('action:')) {
    const act = text.slice('action:'.length).trim()
    return act ? { kind: NODE_ACTION, module: '', branch: '', action: act } : null
  }
  if (text.startsWith('module:')) {
    const mod = text.slice('module:'.length).trim()
    return mod ? { kind: NODE_MODULE, module: mod, branch: '' } : null
  }
  if (text.startsWith('branch:')) {
    const rest = text.slice('branch:'.length)
    const slash = rest.indexOf('/')
    if (slash <= 0) return null
    const mod = rest.slice(0, slash).trim()
    const rib = rest.slice(slash + 1).trim()
    return mod && rib ? { kind: NODE_BRANCH, module: mod, branch: rib } : null
  }
  return null
}

/** 从 sessions 列表快照里取「主视图当前会话」（与 ui-layout 的 SessionTitle 同一判据）。 */
export function currentSessionFromList(state) {
  if (!state || !state.byId) return ''
  for (const [id, row] of Object.entries(state.byId)) {
    if (row && row.retainedBy && Number(row.retainedBy.mainView) > 0) return id
  }
  return ''
}

/**
 * 用官方客户端服务组装一个统一桥。
 *
 * 支持两种装配方式：
 *   - 直接给服务对象：`{ sessions, uiWorkspace }`（单元测试、已知就绪时）；
 *   - 给惰性解析器：`{ resolve(name) }`。真实插件里服务可能晚于 apply 就绪，
 *     必须等到点击节点时再取，否则拿到的永远是 null。
 *
 * 返回的每个方法都自带降级：服务缺失时返回 null / false，绝不抛给渲染层。
 *
 * @param {{sessions?: any, uiWorkspace?: any, resolve?: (name: string) => any}} services
 */
export function createSessionBridge(services) {
  const source = services && typeof services === 'object' ? services : {}
  const resolve = typeof source.resolve === 'function' ? source.resolve : null
  /** 已释放的会话引用：重复释放直接忽略。 */
  const releasedReferences = new WeakSet()
  /** 最近一次 retain 失败原因（供界面如实显示，不吞异常）。 */
  let lastRetainError = ''

  /** 每次调用时现取服务，避免缓存住 apply 阶段的 null。 */
  const read = (name) => {
    if (resolve) {
      try {
        return resolve(name) || null
      } catch {
        return null
      }
    }
    return source[name] || null
  }

  return {
    /** 最近一次 retain 失败原因；空串表示没有失败。 */
    get lastRetainError() {
      return lastRetainError
    },

    /** 至少能建会话或切会话才算可用。 */
    get available() {
      const sessions = read('sessions')
      const uiWorkspace = read('uiWorkspace')
      return Boolean(
        (sessions && typeof sessions.create === 'function') ||
          (uiWorkspace && typeof uiWorkspace.openSession === 'function'),
      )
    },
    get canCreate() {
      const sessions = read('sessions')
      return Boolean(sessions && typeof sessions.create === 'function')
    },
    get canOpen() {
      const uiWorkspace = read('uiWorkspace')
      return Boolean(uiWorkspace && typeof uiWorkspace.openSession === 'function')
    },

    /** 主视图当前会话 id。 */
    currentSessionId() {
      try {
        const sessions = read('sessions')
        if (!sessions || !sessions.list || typeof sessions.list.getSnapshot !== 'function') return ''
        return currentSessionFromList(sessions.list.getSnapshot())
      } catch {
        return ''
      }
    },

    /** 订阅会话列表变化；服务缺失时返回空 disposer。 */
    subscribe(listener) {
      try {
        const sessions = read('sessions')
        if (!sessions || !sessions.list || typeof sessions.list.subscribe !== 'function') return () => {}
        return sessions.list.subscribe(listener)
      } catch {
        return () => {}
      }
    },

    /**
     * 在项目目录新建一个会话。
     * @returns {Promise<string>} sessionId；失败抛错由调用方转成可读提示。
     */
    async createSession(cwd) {
      const sessions = read('sessions')
      if (!sessions || typeof sessions.create !== 'function') {
        throw new Error('宿主未提供会话创建能力（sessions.create）')
      }
      const target = typeof cwd === 'string' ? cwd.trim() : ''
      const sessionId = await sessions.create(target ? { cwd: target } : {})
      if (!sessionId || typeof sessionId !== 'string') throw new Error('会话创建未返回 sessionId')
      return sessionId
    },

    /** 把主视图切到某个会话（等价于左侧列表点开）。 */
    async openSession(sessionId) {
      const id = typeof sessionId === 'string' ? sessionId.trim() : ''
      if (!id) return false
      const uiWorkspace = read('uiWorkspace')
      if (!uiWorkspace || typeof uiWorkspace.openSession !== 'function') return false
      await uiWorkspace.openSession(id)
      return true
    },

    /**
     * 判断某个 sessionId 现在是否真的还存在（`yes` / `no` / `unknown`）。
     *
     * 为什么需要：项目里持久化的 `sessionOf` 会保留历史会话 id，但宿主删掉会话、
     * 或换了 profile/数据目录后，旧 id 就查不到了。此时直接 retain 会抛
     * `unknown session`，界面只能显示「未连接」——点多少次都连不上。
     * 只有明确 `no` 才当作过期绑定、重建会话；`unknown`（服务不支持/刷新失败）
     * 一律保守当存在，避免把能用的绑定误判成过期而重复建会话。
     */
    async hasSession(sessionId) {
      const id = typeof sessionId === 'string' ? sessionId.trim() : ''
      if (!id) return 'no'
      let sessions = null
      try {
        sessions = read('sessions')
      } catch {
        return 'unknown'
      }
      if (!sessions || !sessions.list || typeof sessions.list.getSnapshot !== 'function') return 'unknown'
      /** 列表是否已经加载出内容；空列表不能当作「会话都被删了」。 */
      const snapshotLoaded = () => {
        try {
          const snapshot = sessions.list.getSnapshot()
          if (!snapshot) return false
          if (snapshot.byId && Object.keys(snapshot.byId).length > 0) return true
          return Array.isArray(snapshot.items) && snapshot.items.length > 0
        } catch {
          return false
        }
      }
      const present = () => {
        try {
          const snapshot = sessions.list.getSnapshot()
          if (!snapshot) return false
          if (snapshot.byId && snapshot.byId[id]) return true
          // 兼容只给 items 数组的宿主快照。
          const items = Array.isArray(snapshot.items) ? snapshot.items : []
          return items.some((item) => item && (item.sessionId === id || item.id === id))
        } catch {
          return false
        }
      }
      if (present()) return 'yes'
      // 列表可能还没加载完：刷新一次再判定，避免启动时误杀有效绑定。
      // 刷新可能挂住（连接异常），最多等 4s，超时按「无法判定」保守处理。
      if (typeof sessions.refresh === 'function') {
        try {
          await Promise.race([
            sessions.refresh(),
            new Promise((done) => setTimeout(done, 4000)),
          ])
        } catch {
          return 'unknown'
        }
        if (present()) return 'yes'
      }
      // 列表还没加载出任何会话：无法判定，保守当存在（避免启动时重复建会话）。
      if (!snapshotLoaded()) return 'unknown'
      return 'no'
    },

    /**
     * 取一个会话引用（SessionReference），供 `SessionProvider` 显式绑定。
     *
     * 为什么必须显式绑定：工作台是全局 `main` 面板，会顶替 Conversation，
     * 此时 `session-maybe` 作用域拿不到「当前会话」——中栏的原生会话于是空白。
     * 官方嵌入式会话的做法（ui-subagent）就是自己 retain 一个引用，
     * 再用 `<SessionProvider session={reference}>` 包住会话槽位。
     *
     * 引用必须 release，否则会一直占着该会话的历史流。
     */
    retainSession(sessionId) {
      const id = typeof sessionId === 'string' ? sessionId.trim() : ''
      if (!id) return null
      const sessions = read('sessions')
      if (!sessions || typeof sessions.retain !== 'function') {
        lastRetainError = '宿主未提供 sessions.retain'
        return null
      }
      try {
        const reference = sessions.retain(id, { source: 'researchWorkbench' }) || null
        lastRetainError = reference ? '' : 'sessions.retain 返回空引用'
        return reference
      } catch (error) {
        lastRetainError = error && error.message ? String(error.message) : String(error || 'retain 失败')
        return null
      }
    },

    /** 释放 retainSession 得到的引用；重复释放必须安全。 */
    releaseSession(reference) {
      if (!reference || typeof reference !== 'object') return
      // 宿主引用本身是幂等的，但这里再护一层：React effect 重放可能重复释放。
      if (releasedReferences.has(reference)) return
      releasedReferences.add(reference)
      try {
        if (typeof reference.release === 'function') reference.release()
      } catch {
        /* 已释放的引用再释放不应抛给渲染层 */
      }
    },

    /**
     * 把一段文字放进该会话的**输入框草稿**，不发送、不触发模型。
     *
     * 为什么需要：用户明确要求「每次点击不要自动开始，太费 token」。
     * 打开节点/讨论入口时只预填上下文，让研究者自己检查后按回车；
     * 自动 prompt 会直接烧掉一轮模型调用。
     *
     * 优先写宿主原生会话的草稿存储（Web 客户端用 localStorage 的
     * `dsh.conversation.<id>` 恢复草稿）；写不进去也不影响会话打开。
     *
     * @returns {boolean} 是否至少写入成功一处（失败不报错，仅返回 false）。
     */
    setSessionDraft(sessionId, text) {
      const id = typeof sessionId === 'string' ? sessionId.trim() : ''
      const body = typeof text === 'string' ? text : ''
      if (!id || !body) return false
      let written = false
      try {
        if (typeof localStorage !== 'undefined' && localStorage) {
          const key = `dsh.conversation.${id}`
          const raw = localStorage.getItem(key)
          let stored = {}
          try {
            stored = raw ? JSON.parse(raw) || {} : {}
          } catch {
            stored = {}
          }
          stored.draft = body
          localStorage.setItem(key, JSON.stringify(stored))
          written = true
        }
      } catch {
        /* 隐私模式 / 存储不可用时静默降级 */
      }
      return written
    },

    /**
     * 往指定会话发一条提示词（显式发送动作，会触发模型）。
     *
     * ⚠ 只允许在「用户明确按了发送/指令」时调用；打开节点、切换会话、
     * 预填上下文一律用 setSessionDraft，否则每次点击都会烧一轮 token。
     */
    async promptSession(sessionId, text) {
      const id = typeof sessionId === 'string' ? sessionId.trim() : ''
      const body = typeof text === 'string' ? text : ''
      if (!id || !body) return false
      try {
        const sessions = read('sessions')
        if (!sessions || typeof sessions.using !== 'function') return false
        await sessions.using(id, { source: 'researchWorkbench' }, async (reference) => {
          const binding = reference && reference.binding ? reference.binding : null
          const session = binding && binding.session ? binding.session : null
          if (!session || typeof session.prompt !== 'function') throw new Error('会话实例不支持 prompt')
          const result = await session.prompt([{ type: 'text', text: body }], 'queue')
          if (result && result.ok === false) throw new Error(result.error && result.error.message ? result.error.message : 'prompt 被拒绝')
        })
        return true
      } catch {
        return false
      }
    },
  }
}

/**
 * 确保某节点拥有自己的会话，并把它切到主视图。
 *
 * 递归结果（RSI 环）的做法：
 *   1. 已有绑定 → 直接切过去（历史立即回来，不再重复注入，避免污染对话）；
 *   2. 没有绑定 → 新建会话 → 注入递归上下文 → 落盘绑定 → 切过去。
 *      注入失败**仍然**落盘绑定：否则每次重试都会再建一个会话（会话泄漏），
 *      比「绑定成功但上下文没注入」更糟。此时返回 injected:false，
 *      由界面提示「重新注入上下文」，复用同一个会话重试。
 *
 * @param {object} bridge createSessionBridge 的产物
 * @param {object} options
 * @param {string} options.key 节点键（nodeKeyOf 生成）
 * @param {string} options.cwd 项目根（新会话的工作目录）
 * @param {(key:string)=>Promise<string|null>} options.lookupBinding 查已绑定会话
 * @param {(key:string, sessionId:string)=>Promise<void>} options.saveBinding 持久化绑定
 * @param {()=>Promise<string>} [options.buildContext] 编译递归上下文文本；可选
 * @param {boolean} [options.sendContext] true=把上下文作为消息发送（会触发模型）；
 *        缺省 false=只预填输入框草稿，用户自己按回车（避免每次点击都烧 token）。
 * @returns {Promise<{sessionId:string, created:boolean, injected:boolean, opened:boolean, saved?:boolean}>}
 */
export async function ensureNodeSession(bridge, options) {
  const opts = options && typeof options === 'object' ? options : {}
  const key = typeof opts.key === 'string' ? opts.key.trim() : ''
  if (!key) throw new Error('缺少节点键')
  if (!bridge || typeof bridge.available !== 'boolean' || !bridge.available) {
    throw new Error('宿主未提供原生会话能力')
  }

  const lookup = typeof opts.lookupBinding === 'function' ? opts.lookupBinding : async () => null
  const save = typeof opts.saveBinding === 'function' ? opts.saveBinding : async () => {}

  let bound = null
  try {
    bound = await lookup(key)
  } catch {
    bound = null
  }

  if (bound) {
    /**
     * 复用已有绑定：默认**不**调用 `uiWorkspace.openSession`。
     *
     * 工作台本身就是宿主的主面板；openSession 会切主视图，把工作台顶掉。
     * 中栏用 SessionProvider 直接绑定引用即可恢复历史，不需要也不应该切面板。
     * 只有确实要离开工作台、回到原生会话时才显式传 switchView: true。
     */
    const wantSwitch = opts.switchView === true
    const opened = wantSwitch ? await bridge.openSession(bound).catch(() => false) : false
    return { sessionId: bound, created: false, injected: false, opened: Boolean(opened) }
  }

  const sessionId = await bridge.createSession(opts.cwd)

  // 新会话的上下文：用户要求点击不自动开始 → 默认只预填输入框草稿。
  let injected = false
  let contextText = ''
  try {
    if (typeof opts.buildContext === 'function') contextText = await opts.buildContext()
  } catch {
    contextText = ''
  }
  if (contextText) {
    if (opts.sendContext === true) {
      // 仅显式发送场景（如用户按了「发送指令」）才允许触发模型。
      injected = await bridge.promptSession(sessionId, contextText).catch(() => false)
    } else if (typeof bridge.setSessionDraft === 'function') {
      injected = bridge.setSessionDraft(sessionId, contextText)
    }
  }

  // 无论注入是否成功都要落盘：否则每次重试都会新建一个会话（会话泄漏）。
  // 注入失败时由调用方根据 injected=false 提示「重新注入上下文」，复用同一会话。
  //
  // saved=false 也必须如实上报：绑定写不进去时（项目只读 / 路由失败），
  // 每次点开都会新建会话并显示成功，用户看到的是「会话越点越多」。
  let saved = false
  try {
    await save(key, sessionId)
    saved = true
  } catch {
    /* 落盘失败不阻断本次使用 */
  }

  // 是否把主视图切到该会话。
  //
  // ⚠ 默认关闭：`uiWorkspace.openSession()` 内部会 `layout.selectPanel(null)`，
  // 把主面板切回原生 Conversation —— 工作台（全局 main 面板）会被顶掉。
  // 工作台内的中栏用 SessionProvider 显式绑定，不需要也不应该切主面板；
  // 只有在确实要离开工作台、回到原生会话时才显式传 switchView: true。
  const wantSwitch = opts.switchView === true
  const opened = wantSwitch ? await bridge.openSession(sessionId).catch(() => false) : false
  return { sessionId, created: true, injected, opened: Boolean(opened), saved }
}

