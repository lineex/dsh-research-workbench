/**
 * 研究项目 DAG 工作台 — 侧栏面板根组件（v2.1 内容优先）。
 *
 * 数据流：
 *   fetchHealth → fetchState（自动加载配置项目）→（/results、/content、/runs）
 *   顶层页签：内容（默认）/ 网络 / 工程。
 *   旧宿主（/health.actions 无 content）：内容页黄色提示并回退旧 renderResultsView；
 *   网络页提示需重启；工程页照常（新客户端不得在旧宿主上崩溃）。
 *
 * 写操作：
 *   - /run 白名单动作：postAction → settleRun → 刷新 state/results/content/runs；
 *   - 内容/网络动作（publish/idea/review/pull）：postBridge → settleRun → 刷新 content/state/results/runs。
 *
 * 组件层是普通渲染函数；只有本文件与 index.js 使用 React.*。
 */
import {
  ACTION_LABELS,
  BRIDGE_LABELS,
  CONTENT_UPGRADE_NOTICE,
  CREATE_FIELD_SPECS,
  HOST_UPGRADE_NOTICE,
  NETWORK_UPGRADE_NOTICE,
  SHELL_CSS,
  STYLES,
  WELCOME_COPY,
  handoffName,
  hostSupportsAction,
  hostSupportsCreate,
  isAbsoluteProjectPath,
  isValidNodeId,
  isValidSlug,
  isValidStream,
  suggestNextBranchId,
  suggestNextModuleId,
} from './core/constants.js'
import { clearSavedGoalDraft, pendingGoalDraft, storeGoalDraft } from './core/goal-drafts.js'
import { actionKeyOf, describeSessionKey, ensureNodeSession } from './core/node-sessions.js'
import { RDW_SKELETON_CSS, RDW_THEME_CSS, RDW_THEME_PRESET_CSS, RDW_THEME_IDS } from './core/theme.js'
import {
  fetchBranchWork,
  fetchContent,
  fetchFile,
  fetchFishbone,
  fetchHandoff,
  fetchHealth,
  fetchLeaderLog,
  fetchNodeLineage,
  fetchNotices,
  fetchApprovals,
  fetchGates,
  fetchChannel,
  saveChannel,
  testChannel,
  restartChannel,
  fetchResults,
  fetchRuns,
  fetchState,
  fetchZotero,
  postAction,
  postBranchDirective,
  postBridge,
  postAutoflowTick,
  postMountContext,
  postOpenExternal,
  postOpenSidebar,
  postRibOp,
  postZoteroOp,
  saveConfig,
  settleRun,
  fetchGoalCard,
  postGoalCard,
  postMainlineCreate,
  postMainlinePlan,
} from './core/api.js'
import { renderHeader } from './components/Header.js'
import { renderCommandBar } from './components/CommandBar.js'
import { renderContextMenu, renderHoverCard, renderInlineSprout, mi, sep, sub } from './components/ContextMenu.js'
import { renderToast } from './components/Toast.js'
import { renderProjectBar } from './components/ProjectBar.js'
import { renderCreateDialog, renderReasonDialog } from './components/ReasonDialog.js'
import { renderSproutDialog, renderGraftDialog, renderModuleDialog, renderMainlinePlanDialog } from './components/FishboneDialogs.js'
import { renderResultsView } from './views/ResultsView.js'
import { renderContentView, renderIdeaDialog, renderFileModal, renderBranchWorkModal } from './views/ContentView.js'
import { renderFishboneView } from './views/FishboneView.js'
import { renderLeaderLogView } from './views/LeaderLogView.js'
import { renderBranchSessionView } from './views/BranchSessionView.js'
import { renderNetworkView } from './views/NetworkView.js'
import { renderOverviewView } from './views/OverviewView.js'
import { renderDagView } from './views/DagView.js'
import { renderHandoffsView } from './views/HandoffsView.js'
import { renderControlView } from './views/ControlView.js'
import { renderEngineeringView } from './views/EngineeringView.js'
import { renderChannelView } from './views/ChannelView.js'
import { renderProjectsHubView } from './views/ProjectsHubView.js'
import { renderGoalCardView } from './components/GoalCardView.js'
import { buildGoalDiscussionPrompt, buildMainlineDiscussionPrompt } from './core/goal-skills.js'
import { goalDraftBelongsToProject, normalizeProjectRootIdentity, projectRootIdentityChanged, selectGoalDraftForProject } from './core/goal-drafts.js'
import { createRequestGeneration } from './core/request-generation.js'

function normalizeProjectRoot(root) {
  return normalizeProjectRootIdentity(root)
}

function sameProjectRoot(left, right) {
  const normalizedLeft = normalizeProjectRoot(left)
  const normalizedRight = normalizeProjectRoot(right)
  return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight)
}

/** 从 /state 响应里取出项目快照；缺字段时用 statusRaw 兜底。 */
function extractProjectState(server) {
  if (!server || typeof server !== 'object') return null
  const base = server.project && typeof server.project === 'object' ? server.project : null
  const raw = server.statusRaw && typeof server.statusRaw === 'object' ? server.statusRaw : null
  if (!base && !raw) return null

  const project = Object.assign({}, raw || {}, base || {})
  const rawProject = raw && raw.project && typeof raw.project === 'object' ? raw.project : null

  if (!Array.isArray(project.pending_decisions)) {
    project.pending_decisions = raw && Array.isArray(raw.pending_decisions) ? raw.pending_decisions : []
  }
  if (!Array.isArray(project.accepted)) {
    project.accepted = raw && Array.isArray(raw.accepted) ? raw.accepted : []
  }
  if (!Array.isArray(project.modules)) {
    project.modules = raw && Array.isArray(raw.modules) ? raw.modules : []
  }
  if (!Array.isArray(project.handoffs)) project.handoffs = []
  if (!Array.isArray(project.branches)) {
    project.branches = raw && Array.isArray(raw.branches) ? raw.branches : []
  }
  if (!Array.isArray(project.next_steps)) {
    project.next_steps = raw && Array.isArray(raw.next_steps) ? raw.next_steps : []
  }
  if (!Array.isArray(project.blockers)) {
    project.blockers = raw && Array.isArray(raw.blockers) ? raw.blockers : []
  }
  if (!project.id && rawProject && rawProject.id) project.id = rawProject.id
  if (!project.title && rawProject && rawProject.title) project.title = rawProject.title
  if (!project.phase && raw && raw.phase) project.phase = raw.phase
  if (!project.counts || typeof project.counts !== 'object') project.counts = {}
  return project
}

/** 错误对象 → 可展示文本。 */
function networkMessage(problem) {
  if (problem && problem.message) return String(problem.message)
  return String(problem)
}

/** 宿主 {ok:false, code, message} → 可展示文本。 */
function hostMessage(payload) {
  if (!payload || typeof payload !== 'object') return ''
  const parts = []
  if (payload.code) parts.push(String(payload.code))
  if (payload.message) parts.push(String(payload.message))
  if (payload.error) parts.push(String(payload.error))
  // v3.14：把 CLI 的 stderr/exit code 带出来——否则失败时只剩「未成功」，无从诊断。
  if (payload.exitCode !== undefined && payload.exitCode !== null && payload.exitCode !== 0) {
    parts.push(`exit=${payload.exitCode}`)
  }
  const stderr = typeof payload.stderr === 'string' ? payload.stderr.trim() : ''
  if (stderr) parts.push(stderr.replace(/\s+/g, ' ').trim())
  if (parts.length === 0 && typeof payload.status === 'string') parts.push(`状态：${payload.status}`)
  return parts.join('：')
}

/** 从 /state 响应里推项目根路径。 */
function rootFromPayload(payload, fallback) {
  const info = extractProjectState(payload)
  if (info && info.root) return info.root
  return typeof fallback === 'string' ? fallback.trim() : ''
}

/** 创建面板组件（在 factory 作用域内可用 React）。 */
export function createWorkbenchPanel(React) {
  const h = React.createElement

  /**
   * 量业务容器的真实宽度（规范 4.1：按业务区自身宽度重排，而不是只看窗口）。
   * 宿主未挂载（单元测试的渲染桩）时 ref 为空，宽度保持 0，调用方按「宽」处理，
   * 这样测试断言的是完整宽屏结构，与真实首屏一致。
   */
  function useContainerWidth() {
    const ref = React.useRef(null)
    const [width, setWidth] = React.useState(0)
    React.useEffect(() => {
      const node = ref.current
      if (!node || typeof node.clientWidth !== 'number') return undefined
      const apply = () => setWidth(node.clientWidth || 0)
      apply()
      if (typeof ResizeObserver === 'function') {
        const observer = new ResizeObserver(apply)
        observer.observe(node)
        return () => observer.disconnect()
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('resize', apply)
        return () => window.removeEventListener('resize', apply)
      }
      return undefined
    }, [])
    return [ref, width]
  }

  /** 基于模块和现有分支，自动计算下一个合规、递增的分支 ID（如 M40 下已有 B40-01~03 则生成 B40-04）。 */
  function generateNextBranchId(moduleId, parentId, existingBranches) {
    const list = Array.isArray(existingBranches) ? existingBranches : []
    const mMatch = String(moduleId || '').match(/^[A-Za-z]?(\d+)/)
    if (mMatch) {
      const numPart = mMatch[1]
      const prefix = `B${numPart}-`
      let maxSeq = 0
      for (const b of list) {
        if (b && typeof b.id === 'string' && b.id.startsWith(prefix)) {
          const seqMatch = b.id.slice(prefix.length).match(/^(\d+)/)
          if (seqMatch) {
            const val = parseInt(seqMatch[1], 10)
            if (val > maxSeq) maxSeq = val
          }
        }
      }
      const nextSeq = String(maxSeq + 1).padStart(2, '0')
      return `${prefix}${nextSeq}`
    }
    const modClean = String(moduleId || 'br').replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
    const modBranches = list.filter((b) => b && b.module === moduleId)
    return `${modClean}-s${modBranches.length + 1}`
  }

  return function WorkbenchPanel(props) {
    const injected = props && typeof props === 'object' ? props : {}
    const initialServer = injected.server && typeof injected.server === 'object' ? injected.server : null
    const initialProject = extractProjectState(initialServer)
    // 宿主 desktopWorkbenches 服务（整页框架下由宿主注入）；旧槽位路径没有它。
    const hostService = injected.service && typeof injected.service === 'object' ? injected.service : null
    // 宿主传入的原生会话节点：旧 desktopWorkbenches 整页框架下由宿主提供。
    const injectedConversationNode = injected.conversation || null

    // 会话切换后强制重读宿主当前会话（订阅不可用的旧宿主/验收桩也能刷新状态）。
    const [, setHostSessionTick] = React.useState(0)

    const [projectInput, setProjectInput] = React.useState(
      typeof injected.project === 'string' && injected.project ? injected.project : initialProject && initialProject.root ? initialProject.root : '',
    )
    const [server, setServer] = React.useState(initialServer)
    const [health, setHealth] = React.useState(null)
    const [config, setConfig] = React.useState(
      injected.config && typeof injected.config === 'object'
        ? injected.config
        : initialServer && initialServer.config && typeof initialServer.config === 'object'
          ? initialServer.config
          : null,
    )
    const [view, setView] = React.useState('fishbone')
    const [engTab, setEngTab] = React.useState('dag')
    const [busy, setBusy] = React.useState('')
    const [error, setError] = React.useState('')
    const [loading, setLoading] = React.useState(false)
    const [run, setRun] = React.useState(null)
    const [runs, setRuns] = React.useState([])
    const [content, setContent] = React.useState(null)
    const [contentLoading, setContentLoading] = React.useState(false)
    const [contentError, setContentError] = React.useState('')
    const [results, setResults] = React.useState(null)
    const [resultsLoading, setResultsLoading] = React.useState(false)
    const [resultsError, setResultsError] = React.useState('')
    const [expandedResults, setExpandedResults] = React.useState({})
    const [expandedLimitations, setExpandedLimitations] = React.useState({})
    const [dialog, setDialog] = React.useState(null)
    const [reason, setReason] = React.useState('')
    const [createDialog, setCreateDialog] = React.useState(null)
    const [detail, setDetail] = React.useState(null)
    const [contentDetail, setContentDetail] = React.useState(null)
    const [fileModal, setFileModal] = React.useState(null)
    const [branchWorkModal, setBranchWorkModal] = React.useState(null)
    /* v3.10 研究目标 · 好问题卡：goalOpen 控制中栏是否切到目标卡编辑器。 */
    const [goalOpen, setGoalOpen] = React.useState(false)
    const [goalDraft, setGoalDraft] = React.useState({ card: {}, layers: [] })
    const [goalMeta, setGoalMeta] = React.useState({ goal: '', missing: [], falsifiable: false, loaded: false })
    const [goalBusy, setGoalBusy] = React.useState(false)
    const goalDraftRef = React.useRef({ project: '', draft: goalDraft, dirty: false })
    const goalDraftCacheRef = React.useRef(new Map())
    const goalCardRequestGate = React.useRef(createRequestGeneration())
    const goalSaveRequestGate = React.useRef(createRequestGeneration())
    const goalSaveInFlightRef = React.useRef(new Set())
    const mainlineRequestGate = React.useRef(createRequestGeneration())
    const [mainlineBusy, setMainlineBusy] = React.useState(false)
    const [mainlineRun, setMainlineRun] = React.useState(null)
    const mainlineRequestRef = React.useRef(null)
    // v3.11 讨论式主线：null=关闭；打开后保存研究类型、草案、讨论记录与阶段。
    const [mainlinePlan, setMainlinePlan] = React.useState(null)
    const [fishbone, setFishbone] = React.useState(null)
    const [fishboneLoading, setFishboneLoading] = React.useState(false)
    const [fishboneError, setFishboneError] = React.useState('')
    const [leaderLog, setLeaderLog] = React.useState(null)
    /**
     * 主动提示（只读）：当前策略下「本可提示」的节点，如递归上下文过期。
     * 只是展示与跳转，不写项目、不调模型。
     */
    const [notices, setNotices] = React.useState([])
    const [noticesObserveOnly, setNoticesObserveOnly] = React.useState(true)
    /**
     * 已过期的确认：上游（交接/队列/运行）变化后，旧批准不能再当有效。
     * 只做展示，不自动撤销、不自动重新确认。
     */
    const [staleApprovals, setStaleApprovals] = React.useState([])
    /** 科研门禁汇总（只读）：分析可复现 / 队列闭合 / 确认有效性。 */
    const [evidenceGates, setEvidenceGates] = React.useState(null)
    /* Bot 通道（借鉴 MyAgents Channel）：状态、表单、测试命令。 */
    const [channelData, setChannelData] = React.useState(null)
    const [channelLoading, setChannelLoading] = React.useState(false)
    const [channelError, setChannelError] = React.useState('')
    const [channelBusy, setChannelBusy] = React.useState(false)
    const [channelForm, setChannelForm] = React.useState({ token: '', chatIds: '', webhookToken: '', enabled: false })
    const [channelTestText, setChannelTestText] = React.useState('/status')
    const [channelTestReply, setChannelTestReply] = React.useState('')
    const [channelTestBusy, setChannelTestBusy] = React.useState(false)
    const noticesRequestGate = React.useRef(createRequestGeneration())
    /** 已经补跑过的项目根：打开工作台时每个项目只敲一次自动推进。 */
    const autoflowTickedRef = React.useRef(new Set())
    const [leaderLogLoading, setLeaderLogLoading] = React.useState(false)
    const [leaderLogError, setLeaderLogError] = React.useState('')
    const [leaderFilter, setLeaderFilter] = React.useState('all')
    const [selectedModule, setSelectedModule] = React.useState(null)
    const [selectedRib, setSelectedRib] = React.useState(null)
    /**
     * 中栏当前聚焦的会话键（覆盖按节点自动推导的那个）。
     *
     * 需求：工作台里**任何能与研究者沟通的入口**都应有自己的原生会话与智能体。
     * 点节点时聚焦该节点键；点「讨论/方案/指令」等入口时聚焦 `action:<id>`。
     * 空串 = 跟随当前选中的节点。
     */
    const [sessionFocus, setSessionFocus] = React.useState('')
    /** 中栏会话连不上的真实原因（显示在中间栏，不静默失败）。 */
    const [sessionIssue, setSessionIssue] = React.useState(null)
    /** 手动重试计数：让绑定 effect 重新跑一次。 */
    const [sessionRetryNonce, setSessionRetryNonce] = React.useState(0)
    /** 动作入口键 → 展示名（中栏徽标用；与 actionSessionsRef 同步写入）。 */
    const [actionSessionLabels, setActionSessionLabels] = React.useState({})
    /** 动作入口键 → { label, contextText }（动作会话首次创建时要注入的上下文）。 */
    const actionSessionsRef = React.useRef(new Map())
    /** 等待某个会话就绪的调用方（入口按钮）：key → { resolve, timer }。 */
    const sessionWaitersRef = React.useRef(new Map())

    const [sproutDialog, setSproutDialog] = React.useState(null)
    // v3.9：主支维护弹窗（新增 / 重命名）
    const [moduleDialog, setModuleDialog] = React.useState(null)
    // v3.9：主题预设（存 localStorage，跨会话记住；未知值回落默认 apple）
    const [rdwTheme, setRdwTheme] = React.useState(() => {
      try {
        const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('rdw-theme') : null
        if (saved && RDW_THEME_IDS.includes(saved)) return saved
      } catch {
        /* 隐私模式下 localStorage 不可用 */
      }
      return 'apple'
    })
    const changeRdwTheme = React.useCallback((next) => {
      if (!RDW_THEME_IDS.includes(next)) return
      setRdwTheme(next)
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem('rdw-theme', next)
      } catch {
        /* 写不进去也不影响本次会话 */
      }
    }, [])
    const [sessionView, setSessionView] = React.useState(null)
    const [sessionDraft, setSessionDraft] = React.useState('')
    const [sessionSending, setSessionSending] = React.useState(false)
    const [composerModel, setComposerModel] = React.useState('Gemini 3.8 Flash High')
    const [composerPermission, setComposerPermission] = React.useState('完全权限')
    const [activeDropdown, setActiveDropdown] = React.useState(null)
    const [openSections, setOpenSections] = React.useState({ brief: true })
    const [sidebarHint, setSidebarHint] = React.useState(null)
    const [ribMessage, setRibMessage] = React.useState(null)
    const [graftDialog, setGraftDialog] = React.useState(null)
    const [ideaDialog, setIdeaDialog] = React.useState(null)
    const [statusFilter, setStatusFilter] = React.useState('all')
    const [moduleFilter, setModuleFilter] = React.useState('all')
    const [stateForm, setStateForm] = React.useState({ phase: '', next: '', blocker: '' })
    // v3.8 · Zotero 文献面板：数据 / 检索词 / 合集抽屉 / 忙碌标记
    const [zoteroData, setZoteroData] = React.useState(null)
    const [zoteroError, setZoteroError] = React.useState('')
    const [zoteroLoading, setZoteroLoading] = React.useState(false)
    const [zoteroBusy, setZoteroBusy] = React.useState(false)
    const [zoteroSearch, setZoteroSearch] = React.useState('')
    const [zoteroCollectionOpen, setZoteroCollectionOpen] = React.useState(false)
    const [selectedRunId, setSelectedRunId] = React.useState('')
    const [expandedProjects, setExpandedProjects] = React.useState({})
    const [toast, setToast] = React.useState('')
    // 对话区默认收起：业务优先，会话由用户按需打开（规范 4.2/4.3）。
    const [chatOpen, setChatOpen] = React.useState(false)
    const [projectsRegistry, setProjectsRegistry] = React.useState(() => {
      try {
        if (typeof localStorage !== 'undefined') {
          const raw = localStorage.getItem('rdw_projects_registry')
          if (raw) {
            const parsed = JSON.parse(raw)
            if (Array.isArray(parsed) && parsed.length > 0) {
              return parsed.map((p) => {
                if ((!p.completion || p.completion === 0) && Number(p.ribsCount) > 0 && Number(p.acceptedCount) > 0) {
                  return Object.assign({}, p, { completion: Math.round((Number(p.acceptedCount) / Number(p.ribsCount)) * 100) })
                }
                return p
              })
            }
          }
        }
      } catch {}
      return []
    })
    const [projectsTrash, setProjectsTrash] = React.useState(() => {
      try {
        if (typeof localStorage !== 'undefined') {
          const raw = localStorage.getItem('rdw_projects_trash')
          if (raw) {
            const parsed = JSON.parse(raw)
            if (Array.isArray(parsed)) return parsed
          }
        }
      } catch {}
      return []
    })
    const [projectDeleteDialog, setProjectDeleteDialog] = React.useState(null)
    const [projectPurgeDialog, setProjectPurgeDialog] = React.useState(null)
    const [hubSearch, setHubSearch] = React.useState('')
    const [hubPhaseFilter, setHubPhaseFilter] = React.useState('all')
    const [hubCategoryFilter, setHubCategoryFilter] = React.useState('all')
    const [importDialog, setImportDialog] = React.useState(null)
    const [fishboneDisplayMode, setFishboneDisplayMode] = React.useState('canvas')
    /* v4 交互层状态：全景抽屉 / 命令面板 / 侧滑管理面板（低频操作按需展开）。 */
    const [drawerOpen, setDrawerOpen] = React.useState(false)
    const [paletteOpen, setPaletteOpen] = React.useState(false)
    // v3.9：主题选择器浮层开关
    const [themeOpen, setThemeOpen] = React.useState(false)
    const [paletteQuery, setPaletteQuery] = React.useState('')
    const [slideTab, setSlideTab] = React.useState(null)
    const [recycleOpen, setRecycleOpen] = React.useState(false)
    const [shortcutsOpen, setShortcutsOpen] = React.useState(false)
    const [msgSprout, setMsgSprout] = React.useState(null)   // { excerpt, x, y }
    const [middleTab, setMiddleTab] = React.useState('chat') // 'chat' | 'trace'
    const [middleMode, setMiddleMode] = React.useState('auto') // 'auto' | 'native'
    // v3.10.2 长文本折叠：目标卡目标正文与任务综合条任务说明默认收起，避免挤占版面。
    const [collapsedText, setCollapsedText] = React.useState({ goal: true, brief: true })
    const toggleCollapsedText = (key) => {
      if (key !== 'goal' && key !== 'brief') return
      setCollapsedText((previous) => Object.assign({}, previous, { [key]: !previous[key] }))
    }
    const [ribWorkData, setRibWorkData] = React.useState(null) // 当前激活分支的工作区数据（指令/轨迹/产物）

    /* v3.5 交互系统 2.0：右键菜单 / 速览卡 / 内联分叉 / 回收站 / 撤销栈 */
    const [ctxMenu, setCtxMenu] = React.useState(null)          // { x, y, target }
    const [hoverCard, setHoverCard] = React.useState(null)      // { x, y, rib, module }
    const [inlineSprout, setInlineSprout] = React.useState(null) // { x, y, moduleId, moduleName, fromRib, name, error }
    const [undoStack, setUndoStack] = React.useState([])        // [{ label, inverse: {op,...} }]
    const [redoStack, setRedoStack] = React.useState([])
    const hoverTimerRef = React.useRef(null)
    const [shellRef, shellWidth] = useContainerWidth()
    const alive = React.useRef(true)
    const sessionRequestId = React.useRef(0)
    const ribWorkRequestId = React.useRef(0)
    /**
     * 节点递归谱系缓存（key = `goal` / `module:<id>` / `branch:<mod>/<id>`）。
     *
     * 用 ref 而非 state：谱系只在「注入上下文提示词」时被读取，
     * 不需要触发重渲染；放进 state 会让每次切节点都多一轮整树渲染。
     */
    const nodeLineageRef = React.useRef({})
    /**
     * 每个节点「上一次注入时」的谱系指纹。
     *
     * 上级成果被验收后指纹会变；下次打开该节点时据此判断上下文是否过期，
     * 过期才把最新递归上下文重新注入该节点会话，避免每次点击都重复刷屏。
     */
    const lineageFingerprintRef = React.useRef({})
    const [nodeLineage, setNodeLineage] = React.useState(null)
    const projectContextVersion = React.useRef(0)
    const stateRequestGate = React.useRef(createRequestGeneration())
    const refreshDataRequestGate = React.useRef(createRequestGeneration())
    const configRequestGate = React.useRef(createRequestGeneration())
    const resultsRequestGate = React.useRef(createRequestGeneration())
    const contentRequestGate = React.useRef(createRequestGeneration())
    const fishboneRequestGate = React.useRef(createRequestGeneration())
    const zoteroRequestGate = React.useRef(createRequestGeneration())
    const leaderLogRequestGate = React.useRef(createRequestGeneration())
    const refreshHostSession = () => {
      if (!alive.current) return
      setHostSessionTick((tick) => tick + 1)
    }

    const project = extractProjectState(server)
    const rootPath = (project && project.root) || String(projectInput || '').trim()

    /**
     * 当前选中节点对应的会话引用（SessionReference）。
     *
     * 工作台会顶替 Conversation，`session-maybe` 拿不到当前会话，
     * 所以中栏必须自己 retain 选中节点的会话，交给 SessionProvider 显式绑定。
     * 切换节点/项目时释放旧引用，避免一直占着上一个会话的历史流。
     */
    const [activeSessionReference, setActiveSessionReference] = React.useState(null)
    /** 中栏正在建立/切换绑定会话（用于徽标与引导页判定，避免切换瞬间闪「未连接」）。 */
    const [sessionPending, setSessionPending] = React.useState(false)
    /** 正在自动建会话的节点键，防止 effect 重放导致重复新建。 */
    const creatingNodeRef = React.useRef(new Set())
    const selectedNodeKey = React.useMemo(() => {
      if (selectedRib && selectedModule) return `branch:${selectedModule}/${selectedRib}`
      if (selectedModule === '__goal__') return 'goal'
      if (selectedModule) return `module:${selectedModule}`
      return ''
    }, [selectedRib, selectedModule])

    /**
     * 中栏当前应该绑定的会话键。
     *
     * 动作入口（sessionFocus 非空）优先——点「研究目标讨论 / AI 主线讨论」后，
     * 中栏要显示那个入口**自己的**会话，而不是继续显示选中节点的会话。
     * 没有动作入口时回落到选中节点，再回落到研究目标（中栏永不空着）。
     */
    const activeSessionKey = React.useMemo(
      () => sessionFocus || selectedNodeKey || (String(rootPath || '').trim() ? 'goal' : ''),
      [sessionFocus, selectedNodeKey, rootPath],
    )

    /** 唤醒等待某个会话就绪的入口按钮；重复唤醒/超时唤醒都安全。 */
    const resolveSessionWaiter = React.useCallback((key, sessionId) => {
      if (!key) return
      const waiter = sessionWaitersRef.current.get(key)
      if (!waiter) return
      sessionWaitersRef.current.delete(key)
      try {
        clearTimeout(waiter.timer)
      } catch {
        /* ignore */
      }
      waiter.resolve(sessionId || null)
    }, [])

    /** 等待某个会话就绪的入口按钮；超时后返回 null（绝不无限挂住点击）。 */
    const waitForSessionReady = React.useCallback((key) => {
      return new Promise((resolve) => {
        const previous = sessionWaitersRef.current.get(key)
        if (previous) {
          try {
            clearTimeout(previous.timer)
          } catch {
            /* ignore */
          }
          previous.resolve(null)
          sessionWaitersRef.current.delete(key)
        }
        const timer = setTimeout(() => {
          if (sessionWaitersRef.current.get(key)) sessionWaitersRef.current.delete(key)
          resolve(null)
        }, 30000)
        sessionWaitersRef.current.set(key, { timer, resolve })
      })
    }, [])

    /**
     * DOM 兜底预填：把上下文塞进中栏原生会话的输入框（只写草稿，不按回车）。
     *
     * 原生会话的草稿 store 由宿主管理；不同版本恢复时机不同，所以 localStorage
     * 写一份 + 这里再尝试直接写输入框。写不进去不影响会话打开，也绝不会发送。
     */
    const prefillComposerDraft = React.useCallback((text) => {
      const body = typeof text === 'string' ? text.trim() : ''
      if (!body || typeof document === 'undefined') return false
      try {
        const candidates = Array.from(
          document.querySelectorAll('.rdw-native-slot [contenteditable="true"], .rdw-native-slot textarea'),
        )
        const target = candidates.find((el) => el && (el.offsetWidth > 0 || el.offsetHeight > 0)) || candidates[0]
        if (!target) return false
        target.focus()
        if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') {
          target.value = body
          target.dispatchEvent(new Event('input', { bubbles: true }))
          target.dispatchEvent(new Event('change', { bubbles: true }))
          return true
        }
        const sel = window.getSelection()
        const range = document.createRange()
        range.selectNodeContents(target)
        sel.removeAllRanges()
        sel.addRange(range)
        const ok = document.execCommand('insertText', false, body)
        if (!ok) {
          target.innerText = body
          target.dispatchEvent(new Event('input', { bubbles: true }))
        }
        return true
      } catch {
        return false
      }
    }, [])

    /**
     * 原生会话桥与 SessionProvider。
     *
     * 这两个值只从宿主 kit 里取一次引用：effect 依赖它们而不是整个 `injected`
     * 对象——宿主每次渲染都可能给新的 kit 对象，依赖整个对象会让绑定 effect
     * 反复取消重跑，表现就是「点分支一直连不上 / 没反应」。
     */
    const sessionBridgeRef = injected && injected.sessionBridge ? injected.sessionBridge : null
    const sessionProviderAvailable = Boolean(injected && typeof injected.SessionProvider === 'function')

    React.useEffect(() => {
      const bridge = sessionBridgeRef
      const targetRoot = String(rootPath || '').trim()
      // 动作入口优先；否则没有明确选中节点时默认落到「研究目标」——
      // 中栏永远有一个原生会话窗口，而不是空着或消失。
      const nodeKey = sessionFocus || selectedNodeKey || (targetRoot ? 'goal' : '')
      /**
       * 只是「打开工作台」时的默认会话：新建它，但不自动给模型发 prompt。
       * 否则每次打开项目都会白烧一轮模型调用；用户点目标/节点时才注入上下文。
       */
      const implicitDefault = !sessionFocus && !selectedNodeKey && Boolean(targetRoot)
      const actionEntry = sessionFocus ? actionSessionsRef.current.get(sessionFocus) || null : null
      const settle = (sessionId) => resolveSessionWaiter(nodeKey, sessionId)
      if (!nodeKey || !targetRoot || !bridge || typeof bridge.retainSession !== 'function') {
        setActiveSessionReference(null)
        setSessionPending(false)
        settle(null)
        return undefined
      }
      let cancelled = false
      let reference = null
      setActiveSessionReference(null)
      setSessionPending(true)
      /** 本次绑定结束（成功/失败/取消都要收尾）：清 pending 并唤醒等待的入口按钮。 */
      const finish = (sessionId) => {
        if (!cancelled) setSessionPending(false)
        settle(sessionId)
      }
      /**
       * 客户端诊断：会话绑定失败/过期替换/成功都写一份到项目 control/rdw-diag.json。
       * 这样「点了没反应」时不用翻浏览器控制台，直接看项目里的诊断记录即可。
       */
      const reportSessionDiag = (payload) => {
        try {
          postRibOp({
            project: targetRoot,
            op: 'diag-write',
            payload: Object.assign(
              {
                key: nodeKey,
                bridgeAvailable: Boolean(bridge && bridge.available),
                providerAvailable: sessionProviderAvailable,
              },
              payload || {},
            ),
          }).catch(() => {})
        } catch {
          /* 诊断失败不能影响主流程 */
        }
      }
      ;(async () => {
        try {
          const got = await postRibOp({ project: targetRoot, op: 'session-get', key: nodeKey })
          if (cancelled) {
            finish(null)
            return
          }
          let sessionId = got && got.ok && typeof got.sessionId === 'string' ? got.sessionId : ''
          let staleReplaced = ''
          let createdSaved = true
          let createdInjected = false
          /** 本次预填进输入框的上下文（不发送；只用于界面提示/DOM 兜底预填）。 */
          let draftText = ''

          /**
           * 先用官方 `sessions.retain` 直接绑定已有会话。
           *
           * 这是判定「会话是否还在」最可靠的方式：宿主内部解析目标，不存在时
           * 抛 `unknown session`。不要用会话列表来判断——列表可能尚未加载或
           * 延迟更新，误判会不断新建会话（用户真机就出现过连点生成多个会话）。
           */
          if (sessionId) {
            reference = bridge.retainSession(sessionId)
            if (cancelled) {
              bridge.releaseSession(reference)
              finish(null)
              return
            }
            if (!reference) {
              const reason = bridge.lastRetainError || ''
              if (!/unknown session/i.test(reason)) {
                setSessionIssue({
                  key: nodeKey,
                  message: `会话无法绑定：${reason || 'sessions.retain 不可用'}`,
                })
                reportSessionDiag({ stage: 'retain-failed', sessionId, reason })
                finish(null)
                return
              }
              // 绑定已过期：重建会话并覆盖项目里的旧绑定。
              staleReplaced = sessionId
              reportSessionDiag({ stage: 'stale-replaced', oldSessionId: sessionId })
              sessionId = ''
            }
          }

          /**
           * 没有可用绑定 → **必须新建一个带上下文的新原生会话**，
           * 不能消失、也不能拿别的会话顶替。
           *
           * 流程：建会话 → 注入上下文 → 落盘绑定 → 再 retain。
           * creatingRef 防止同一键被并发重复创建（effect 重放 / 快速切换）。
           */
          if (!sessionId) {
            if (creatingNodeRef.current.has(nodeKey)) {
              finish(null)
              return
            }
            creatingNodeRef.current.add(nodeKey)
            try {
              let contextText = ''
              if (implicitDefault) {
                contextText = ''
              } else if (actionEntry && typeof actionEntry.contextText === 'string') {
                contextText = actionEntry.contextText
              } else {
                const lineage = await fetchNodeLineage(targetRoot, nodeKey).catch(() => null)
                if (cancelled) {
                  finish(null)
                  return
                }
                contextText = lineage && lineage.ok && lineage.prompt ? lineage.prompt : ''
              }
              sessionId = await bridge.createSession(targetRoot)
              if (cancelled) {
                finish(null)
                return
              }
              if (contextText) {
                // 用户要求：点开节点/入口**不自动开始**（太费 token）。
                // 只把递归上下文预填进输入框草稿，等研究者自己检查后按回车。
                draftText = contextText
                createdInjected =
                  typeof bridge.setSessionDraft === 'function'
                    ? bridge.setSessionDraft(sessionId, contextText)
                    : false
                if (cancelled) {
                  finish(null)
                  return
                }
              }
              try {
                await postRibOp({ project: targetRoot, op: 'session-bind', key: nodeKey, sessionId })
              } catch {
                createdSaved = false
              }
              reportSessionDiag({
                stage: 'created',
                sessionId,
                injected: createdInjected,
                saved: createdSaved,
                staleReplaced: staleReplaced || undefined,
              })
              if (!cancelled && !implicitDefault) {
                const name = (actionEntry && actionEntry.label) || '该节点'
                setToast(
                  createdSaved === false
                    ? `已为${name}新建独立会话，但绑定未能写入项目；重启后需重新点开（本次可正常使用）`
                    : staleReplaced
                      ? `原绑定的会话已不存在，已为${name}新建独立原生会话（上下文已预填，未自动发送）`
                      : createdInjected
                        ? `已为${name}新建独立原生会话，上下文已预填进输入框（未自动发送，按回车才开始）`
                        : `已为${name}新建独立原生会话；上下文预填未成功，可手动补充`,
                )
              }
            } catch (problem) {
              if (!cancelled) {
                setSessionIssue({
                  key: nodeKey,
                  message: `新建原生会话失败：${problem && problem.message ? problem.message : String(problem || '未知错误')}`,
                })
              }
              finish(null)
              return
            } finally {
              creatingNodeRef.current.delete(nodeKey)
            }

            if (!sessionId) {
              finish(null)
              return
            }
            reference = bridge.retainSession(sessionId)
            if (cancelled) {
              bridge.releaseSession(reference)
              finish(null)
              return
            }
            if (!reference) {
              setSessionIssue({
                key: nodeKey,
                message: `新会话无法绑定：${bridge.lastRetainError || 'sessions.retain 不可用'}`,
              })
              reportSessionDiag({
                stage: 'new-session-retain-failed',
                sessionId,
                reason: bridge.lastRetainError || '',
              })
              finish(null)
              return
            }
          } else if (actionEntry && actionEntry.alwaysInject && actionEntry.contextText) {
            // 已绑定：历史直接恢复。入口要求「每次点开都带脚手架」时只预填草稿，
            // 绝不自动发送——自动 prompt 会直接烧掉一轮模型调用。
            draftText = actionEntry.contextText
            if (typeof bridge.setSessionDraft === 'function') {
              bridge.setSessionDraft(sessionId, actionEntry.contextText)
            }
            if (cancelled) {
              finish(null)
              return
            }
          }

          if (cancelled || !sessionId || !reference) {
            finish(null)
            return
          }
          reportSessionDiag({ stage: 'bound', sessionId, draftPrefilled: Boolean(draftText) })
          setActiveSessionReference(reference)
          setSessionIssue(null)
          // 只预填草稿，不发送：原生输入框渲染出来后再写一次，确保用户能直接看到。
          if (draftText) {
            const textToPrefill = draftText
            setTimeout(() => {
              if (!cancelled) prefillComposerDraft(textToPrefill)
            }, 400)
          }
          finish(sessionId)
        } catch (problem) {
          /* 后端不可用等异常：如实报错，conversationNode 仍回退到「当前会话」兜底。 */
          if (!cancelled) {
            setSessionIssue({
              key: nodeKey,
              message: problem && problem.message ? String(problem.message) : '原生会话连接失败',
            })
          }
          reportSessionDiag({
            stage: 'error',
            message: problem && problem.message ? String(problem.message) : String(problem || 'unknown'),
          })
          finish(null)
        }
      })()
      return () => {
        cancelled = true
        if (reference) bridge.releaseSession(reference)
        setActiveSessionReference(null)
        // 切换/卸载时唤醒还在等这个会话的入口按钮，避免点击一直挂着。
        resolveSessionWaiter(nodeKey, null)
      }
    }, [activeSessionKey, sessionFocus, rootPath, sessionBridgeRef, sessionRetryNonce, resolveSessionWaiter, prefillComposerDraft])

    /**
     * 中栏原生会话节点。
     *
     * 关键：工作台是全局 `main` 面板，打开它会顶替 Conversation。
     * 这时 `session-maybe` 的「当前会话」不可靠，中栏会话会空白
     * （用户反馈的「中间栏没有同步显示对应会话内容」）。
     *
     * 因此照官方 ui-subagent 的嵌入式做法：
     *   sessions.retain(节点会话id) → SessionReference
     *   → <SessionProvider session={reference}>{renderSlot('workbench.conversation')}</SessionProvider>
     * 槽位在 index.js 声明为 `scope: 'session'`，必须由外层显式给绑定。
     */
    const conversationNode = React.useMemo(() => {
      if (injectedConversationNode) return injectedConversationNode
      const renderSlot = injected.renderSlot
      if (typeof renderSlot !== 'function') return null

      /**
       * ① 优先：显式绑定该节点的会话。
       * 只有拿到 SessionReference 且宿主给了 SessionProvider 才渲染 session 作用域槽位；
       * 否则渲染器会在装配期抛错（缺 scope binding），那是上一版把窗口弄丢的原因之一。
       */
      const SessionProvider = injected.SessionProvider
      if (activeSessionReference && SessionProvider) {
        try {
          const slot = renderSlot('workbench.conversation', {})
          if (slot) {
            return React.createElement(SessionProvider, { session: activeSessionReference }, slot)
          }
        } catch {
          /* 落到 ② 回退 */
        }
      }

      /**
       * ② 回退：渲染「宿主当前会话」的嵌入式原生对话。
       *
       * 这是必须保留的兜底——节点还没绑定会话、或宿主不支持 retain 时，
       * 中栏仍然是一个可以正常输入的原生会话窗口，绝不会变成空白/消失。
       */
      try {
        return renderSlot('workbench.conversation.current', {})
      } catch {
        return null
      }
    }, [injectedConversationNode, injected.renderSlot, injected.SessionProvider, activeSessionReference])
    const currentRootRef = React.useRef(rootPath)
    const renderedRootRef = React.useRef(rootPath)
    const cleanedProjectContextRef = React.useRef(rootPath)
    // 导航开始即可更新 currentRootRef；旧页面的中间重绘不能把它改回旧项目。
    if (renderedRootRef.current !== rootPath) {
      renderedRootRef.current = rootPath
      if (!sameProjectRoot(currentRootRef.current, rootPath)) {
        // This catches host-driven identity changes that did not pass through an
        // explicit navigation handler (including A → hub → A).
        projectContextVersion.current += 1
        stateRequestGate.current.invalidate()
        refreshDataRequestGate.current.invalidate()
        currentRootRef.current = rootPath
      }
    }
    const getWorkbenchId = () => {
      // 与宿主 Frame 同源：会话归属按目录身份 entry.id 判定，active 只作兜底。
      const entryId = injected.entry?.id
      if (typeof entryId === 'string' && entryId) return entryId
      const active = hostService?.state?.active
      if (typeof active === 'string' && active) return active
      return 'lineex/dsh-research-workbench'
    }
    const createEnabled = hostSupportsCreate(health)
    const showHostUpgradeNotice = Boolean(health && Array.isArray(health.actions) && !createEnabled)
    const resultsAvailable = hostSupportsAction(health, 'results')
    const contentAvailable = hostSupportsAction(health, 'content')
    const fishboneAvailable = hostSupportsAction(health, 'fishbone') || fishbone !== null

    const busyLabel = busy.startsWith('bridge:')
      ? BRIDGE_LABELS[busy.slice('bridge:'.length)] || busy
      : busy === 'content'
        ? '刷新内容'
        : busy === 'mainline-auto'
          ? 'AI 创建研究主线'
          : ACTION_LABELS[busy] || busy

    const applyState = React.useCallback((payload) => {
      if (!payload || typeof payload !== 'object' || payload.ok === false) return
      const info = extractProjectState(payload)
      const nextRoot = info && typeof info.root === 'string' ? info.root : ''
      const previousRoot = renderedRootRef.current
      if (projectRootIdentityChanged(previousRoot, nextRoot)) {
        // Any identity change, including project -> hub -> project, must close
        // the old editor before its state can be mistaken for the new project.
        resetGoalEditorContext()
        cleanedProjectContextRef.current = nextRoot
      }
      setServer(payload)
      setConfig(payload.config && typeof payload.config === 'object' ? payload.config : null)
      if (info) {
        if (info.root) setProjectInput(info.root)
        if (info.phase) {
          setStateForm((previous) => {
            const current = previous && typeof previous === 'object' ? previous : {}
            return current.phase ? current : Object.assign({}, current, { phase: info.phase })
          })
        }
      }
    }, [])

    const refresh = React.useCallback(
      async (target) => {
        const requested = typeof target === 'string' ? target.trim() : ''
        if (requested && !sameProjectRoot(currentRootRef.current, requested)) {
          projectContextVersion.current += 1
          resetGoalEditorContext()
          refreshDataRequestGate.current.invalidate()
          currentRootRef.current = requested
        }
        const contextVersion = projectContextVersion.current
        const requestId = stateRequestGate.current.begin()
        const isCurrent = () => alive.current && stateRequestGate.current.isCurrent(requestId) && projectContextVersion.current === contextVersion && (!requested || sameProjectRoot(currentRootRef.current, requested))
        let applied = false
        if (alive.current) {
          setLoading(true)
          setError('')
        }
        try {
          const payload = await fetchState(requested)
          if (!isCurrent()) return payload
          if (!payload || payload.ok === false) {
            setError(hostMessage(payload) || '读取项目状态失败')
            return payload
          }
          currentRootRef.current = rootFromPayload(payload, requested)
          applied = true
          applyState(payload)
          return payload
        } catch (problem) {
          if (isCurrent()) setError(networkMessage(problem))
          return null
        } finally {
          if (isCurrent()) {
            setLoading(false)
            if (!applied && !sameProjectRoot(currentRootRef.current, renderedRootRef.current)) {
              switchProjectContext(renderedRootRef.current)
            }
          }
        }
      },
      [applyState],
    )

    const loadRuns = React.useCallback(async () => {
      try {
        const payload = await fetchRuns()
        if (!alive.current) return
        if (payload && payload.ok && Array.isArray(payload.runs)) setRuns(payload.runs)
      } catch (problem) {
        /* 运行记录属于附属信息，读取失败不打断主流程 */
      }
    }, [])

    const loadResults = React.useCallback(async (target) => {
      const requested = typeof target === 'string' ? target.trim() : ''
      if (!requested || !sameProjectRoot(currentRootRef.current, requested)) return null
      const contextVersion = projectContextVersion.current
      const requestId = resultsRequestGate.current.begin()
      const isCurrent = () => alive.current && resultsRequestGate.current.isCurrent(requestId) && projectContextVersion.current === contextVersion && sameProjectRoot(currentRootRef.current, requested)
      if (alive.current) setResultsLoading(true)
      try {
        const payload = await fetchResults(requested)
        if (!isCurrent()) return payload
        if (payload && payload.ok !== false) {
          setResults(payload)
          setResultsError('')
        } else {
          setResultsError(hostMessage(payload) || '读取结果失败')
        }
        return payload
      } catch (problem) {
        if (isCurrent()) setResultsError(networkMessage(problem))
        return null
      } finally {
        if (isCurrent()) setResultsLoading(false)
      }
    }, [])

    const loadContent = React.useCallback(async (target) => {
      const requested = typeof target === 'string' ? target.trim() : ''
      if (!requested || !sameProjectRoot(currentRootRef.current, requested)) return null
      const contextVersion = projectContextVersion.current
      const requestId = contentRequestGate.current.begin()
      const isCurrent = () => alive.current && contentRequestGate.current.isCurrent(requestId) && projectContextVersion.current === contextVersion && sameProjectRoot(currentRootRef.current, requested)
      if (alive.current) setContentLoading(true)
      try {
        const payload = await fetchContent(requested)
        if (!isCurrent()) return payload
        if (payload && payload.ok !== false) {
          setContent(payload)
          setContentError('')
        } else {
          setContentError(hostMessage(payload) || '读取内容失败')
        }
        return payload
      } catch (problem) {
        if (isCurrent()) setContentError(networkMessage(problem))
        return null
      } finally {
        if (isCurrent()) setContentLoading(false)
      }
    }, [])

    const loadFishbone = React.useCallback(async (target) => {
      const requested = typeof target === 'string' ? target.trim() : ''
      if (!requested || !sameProjectRoot(currentRootRef.current, requested)) return null
      const contextVersion = projectContextVersion.current
      const requestId = fishboneRequestGate.current.begin()
      const isCurrent = () => alive.current && fishboneRequestGate.current.isCurrent(requestId) && projectContextVersion.current === contextVersion && sameProjectRoot(currentRootRef.current, requested)
      if (alive.current) setFishboneLoading(true)
      try {
        const payload = await fetchFishbone(requested)
        if (!isCurrent()) return payload
        if (payload && payload.ok !== false) {
          setFishbone(payload)
          setFishboneError('')
        } else {
          setFishboneError(hostMessage(payload) || '读取项目流程主线失败')
        }
        return payload
      } catch (problem) {
        if (isCurrent()) setFishboneError(networkMessage(problem))
        return null
      } finally {
        if (isCurrent()) setFishboneLoading(false)
      }
    }, [])

    /**
     * v3.8 · 加载当前分支的 Zotero 文献面板数据。
     * 该请求失败不致命：Zotero 没开机时宿主返回 available:false，
     * 面板显示「未连接」，项目流程主线照常可用。
     */
    const loadZotero = React.useCallback(async (target, ribId, query, silent) => {
      const requested = typeof target === 'string' ? target.trim() : ''
      if (!requested || !sameProjectRoot(currentRootRef.current, requested)) return null
      const contextVersion = projectContextVersion.current
      const requestId = zoteroRequestGate.current.begin()
      const isCurrent = () => alive.current && zoteroRequestGate.current.isCurrent(requestId) && projectContextVersion.current === contextVersion && sameProjectRoot(currentRootRef.current, requested)
      // v3.9 · 静默模式：后台自动刷新时不占用 loading 标记，
      // 面板不会每 20 秒闪一次「读取中」，只在数据真的变化时才重绘。
      if (alive.current && !silent) setZoteroLoading(true)
      else if (alive.current && silent) setZoteroLoading(false)
      try {
        const payload = await fetchZotero(requested, ribId || '', query || '', '')
        if (!isCurrent()) return payload
        if (payload && payload.ok !== false) {
          setZoteroData(payload)
          setZoteroError('')
        } else {
          setZoteroError(hostMessage(payload) || '读取 Zotero 文献失败')
        }
        return payload
      } catch (problem) {
        if (isCurrent()) {
          setZoteroData({ ok: true, available: false, error: networkMessage(problem), items: [], linked: [] })
          setZoteroError('')
        }
        return null
      } finally {
        if (isCurrent() && !silent) setZoteroLoading(false)
      }
    }, [])

    const loadLeaderLog = React.useCallback(async (target) => {
      const requested = typeof target === 'string' ? target.trim() : ''
      if (!requested || !sameProjectRoot(currentRootRef.current, requested)) return null
      const contextVersion = projectContextVersion.current
      const requestId = leaderLogRequestGate.current.begin()
      const isCurrent = () => alive.current && leaderLogRequestGate.current.isCurrent(requestId) && projectContextVersion.current === contextVersion && sameProjectRoot(currentRootRef.current, requested)
      if (alive.current) setLeaderLogLoading(true)
      try {
        const payload = await fetchLeaderLog(requested)
        if (!isCurrent()) return payload
        if (payload && payload.ok !== false) {
          setLeaderLog(payload)
          setLeaderLogError('')
        } else {
          setLeaderLogError(hostMessage(payload) || '读取主智能体记录失败')
        }
        return payload
      } catch (problem) {
        if (isCurrent()) setLeaderLogError(networkMessage(problem))
        return null
      } finally {
        if (isCurrent()) setLeaderLogLoading(false)
      }
    }, [])

    /**
     * 读主动提示（只读）。失败时清空并保持安静——提示是辅助，
     * 不能因为读不到就扰乱主流程。
     */
    const loadNotices = React.useCallback(async (target) => {
      const requested = typeof target === 'string' ? target.trim() : ''
      if (!requested || !sameProjectRoot(currentRootRef.current, requested)) return null
      const contextVersion = projectContextVersion.current
      const requestId = noticesRequestGate.current.begin()
      const isCurrent = () =>
        alive.current &&
        noticesRequestGate.current.isCurrent(requestId) &&
        projectContextVersion.current === contextVersion &&
        sameProjectRoot(currentRootRef.current, requested)
      try {
        const payload = await fetchNotices(requested)
        if (!isCurrent()) return payload
        if (payload && payload.ok !== false) {
          setNotices(Array.isArray(payload.notices) ? payload.notices : [])
          setNoticesObserveOnly(payload.observeOnly !== false)
        } else {
          setNotices([])
        }
        return payload
      } catch {
        if (isCurrent()) setNotices([])
        return null
      }
    }, [])

    /**
     * 读确认有效性。失败时清空——过期提示是辅助，不能扰乱主流程。
     */
    const loadApprovals = React.useCallback(async (target) => {
      const requested = typeof target === 'string' ? target.trim() : ''
      if (!requested || !sameProjectRoot(currentRootRef.current, requested)) return null
      try {
        const payload = await fetchApprovals(requested)
        if (!alive.current) return payload
        if (payload && payload.ok !== false && Array.isArray(payload.approvals)) {
          setStaleApprovals(
            payload.approvals.filter((item) => item && item.evaluation && item.evaluation.stale === true),
          )
        } else {
          setStaleApprovals([])
        }
        return payload
      } catch {
        if (alive.current) setStaleApprovals([])
        return null
      }
    }, [])

    /** 读科研门禁（只读）。失败时清空，不扰乱主流程。 */
    const loadGates = React.useCallback(async (target) => {
      const requested = typeof target === 'string' ? target.trim() : ''
      if (!requested || !sameProjectRoot(currentRootRef.current, requested)) return null
      try {
        const payload = await fetchGates(requested)
        if (!alive.current) return payload
        setEvidenceGates(payload && payload.ok !== false && payload.summary ? payload : null)
        return payload
      } catch {
        if (alive.current) setEvidenceGates(null)
        return null
      }
    }, [])

    /**
     * 读 Bot 通道状态（借鉴 MyAgents Channel）。
     *
     * 只读；失败不阻塞主流程。配置里的 token 由宿主掩码后返回，前端拿不到明文。
     */
    const loadChannel = React.useCallback(async (target) => {
      const requested = typeof target === 'string' ? target.trim() : ''
      if (!requested || !sameProjectRoot(currentRootRef.current, requested)) return null
      setChannelLoading(true)
      try {
        const payload = await fetchChannel(requested)
        if (!alive.current) return payload
        if (payload && payload.ok !== false) {
          setChannelData(payload)
          setChannelError('')
          const cfg = payload.config && typeof payload.config === 'object' ? payload.config : {}
          const ids = cfg.telegram && Array.isArray(cfg.telegram.chatIds) ? cfg.telegram.chatIds.join(',') : ''
          // 只回填开关与 chatId；token 输入框保持空（掩码不回传，避免误覆盖）。
          setChannelForm((previous) => ({ ...previous, enabled: cfg.enabled === true, chatIds: ids }))
        } else {
          setChannelData(null)
          setChannelError((payload && payload.message) || '读取 Bot 通道失败')
        }
        return payload
      } catch (problem) {
        if (alive.current) {
          setChannelError(networkMessage(problem))
          setChannelData(null)
        }
        return null
      } finally {
        if (alive.current) setChannelLoading(false)
      }
    }, [])

    const updateChannelForm = React.useCallback((patch) => {
      setChannelForm((previous) => Object.assign({}, previous, patch && typeof patch === 'object' ? patch : {}))
    }, [])

    /** 保存 Bot 通道配置；token 留空表示沿用已保存值（宿主不会回传明文）。 */
    const saveChannelConfig = async () => {
      const target = String(rootPath || '').trim()
      if (!target) {
        setToast('请先打开项目')
        return
      }
      setChannelBusy(true)
      try {
        const chatIds = String(channelForm.chatIds || '')
          .split(/[,，\s]+/)
          .map((id) => id.trim())
          .filter(Boolean)
        const patch = { enabled: channelForm.enabled === true, telegram: { chatIds } }
        if (String(channelForm.token || '').trim()) patch.telegram.token = String(channelForm.token).trim()
        if (String(channelForm.webhookToken || '').trim()) patch.webhook = { token: String(channelForm.webhookToken).trim() }
        const payload = await saveChannel(target, patch)
        if (!alive.current) return
        if (payload && payload.ok !== false) {
          setToast('Bot 通道配置已保存')
          setChannelForm((previous) => ({ ...previous, token: '', webhookToken: '' }))
          await loadChannel(target)
        } else {
          setToast(hostMessage(payload) || '保存 Bot 通道配置失败')
        }
      } catch (problem) {
        if (alive.current) setToast(networkMessage(problem))
      } finally {
        if (alive.current) setChannelBusy(false)
      }
    }

    /** 本地执行一条 IM 命令（不经过平台，不消耗额外 token 之外的模型调用）。 */
    const runChannelTest = async () => {
      const target = String(rootPath || '').trim()
      const text = String(channelTestText || '').trim()
      if (!target || !text) return
      setChannelTestBusy(true)
      setChannelTestReply('')
      try {
        const payload = await testChannel(target, text)
        if (!alive.current) return
        setChannelTestReply(
          payload && typeof payload.reply === 'string'
            ? payload.reply
            : hostMessage(payload) || '没有返回内容',
        )
        await loadChannel(target)
      } catch (problem) {
        if (alive.current) setChannelTestReply(networkMessage(problem))
      } finally {
        if (alive.current) setChannelTestBusy(false)
      }
    }

    const restartChannelPolling = async () => {
      const target = String(rootPath || '').trim()
      if (!target) return
      setChannelBusy(true)
      try {
        const payload = await restartChannel(target)
        if (!alive.current) return
        if (payload && payload.ok !== false) setToast('Bot 通道已按当前配置重启')
        else setToast(hostMessage(payload) || '重启失败')
        await loadChannel(target)
      } catch (problem) {
        if (alive.current) setToast(networkMessage(problem))
      } finally {
        if (alive.current) setChannelBusy(false)
      }
    }

    /** 刷新 /state，并按宿主能力顺带刷新 /results、/content、/fishbone、/leader-log。 */    const refreshStateAndData = async (target) => {
      const requested = typeof target === 'string' ? target.trim() : rootPath
      if (!requested || !sameProjectRoot(currentRootRef.current, requested)) return null
      const contextVersion = projectContextVersion.current
      const requestId = refreshDataRequestGate.current.begin()
      const isCurrent = () => alive.current && refreshDataRequestGate.current.isCurrent(requestId) && projectContextVersion.current === contextVersion && sameProjectRoot(currentRootRef.current, requested)
      const payload = await refresh(requested)
      if (!isCurrent()) return payload
      const root = rootFromPayload(payload, requested) || requested || rootPath
      if (!isCurrent()) return payload
      if (resultsAvailable) {
        await loadResults(root)
        if (!isCurrent()) return payload
      }
      if (contentAvailable) {
        await loadContent(root)
        if (!isCurrent()) return payload
      }
      await loadFishbone(root)
      if (!isCurrent()) return payload
      await loadNotices(root)
      if (!isCurrent()) return payload
      await loadApprovals(root)
      if (!isCurrent()) return payload
      await loadGates(root)
      if (!isCurrent()) return payload
      await loadChannel(root)
      if (!isCurrent()) return payload
      /**
       * 打开工作台时补跑一轮自动推进。
       *
       * 只敲一次（每个项目每会话一次）；是否真的执行由服务端决定：
       * 模式、冷却、每日派发上限、是否有确认项在等，前端不做判断。
       */
      if (root && !autoflowTickedRef.current.has(root)) {
        autoflowTickedRef.current.add(root)
        postAutoflowTick(root)
          .then((tick) => {
            if (!alive.current || !tick || tick.ok === false || tick.ran !== true) return
            const executed = Array.isArray(tick.executed) ? tick.executed.length : 0
            const dispatched = Array.isArray(tick.dispatched) ? tick.dispatched.length : 0
            if (executed + dispatched > 0) {
              setToast(`已自动推进：确定性 ${executed} 步，派发 ${dispatched} 个分支`)
            }
          })
          .catch(() => {})
      }
      await loadLeaderLog(root)
      return payload
    }

    React.useEffect(() => {
      alive.current = true
      return () => {
        alive.current = false
      }
    }, [])

    React.useEffect(() => {
      if (!toast) return undefined
      const timer = setTimeout(() => {
        if (alive.current) setToast('')
      }, 4000)
      return () => clearTimeout(timer)
    }, [toast])

    React.useEffect(() => {
      let disposed = false
      const boot = async () => {
        let meta = null
        try {
          meta = await fetchHealth()
          if (disposed || !alive.current) return
          if (meta && meta.ok !== false) setHealth(meta)
          else if (meta && (meta.message || meta.error)) setError(hostMessage(meta) || networkMessage(meta.message || meta.error))
        } catch (problem) {
          if (!disposed && alive.current) setError(networkMessage(problem))
        }
        if (disposed || !alive.current) return
        const statePayload = await refresh(injected.project || '')
        if (disposed || !alive.current) return
        await loadRuns()
        const actions = meta && Array.isArray(meta.actions) ? meta.actions : []
        const root = rootFromPayload(statePayload, injected.project || '')
        if (actions.includes('results')) await loadResults(root)
        if (actions.includes('content')) await loadContent(root)
        // /fishbone 是 v2.4 新增路由：health.actions 未声明也尝试一次（旧宿主返回 404 由降级处理）
        await loadFishbone(root)
        await loadLeaderLog(root)
      }
      boot()
      return () => {
        disposed = true
      }
    }, [refresh, loadRuns, loadResults, loadContent, loadFishbone, loadLeaderLog, injected.project])

    /**
     * v3.8 · 分支切换 / 项目切换时，重取该分支的 Zotero 文献。
     * 单独一个 effect：文献面板不该拖慢项目流程首屏，也不该因 Zotero 掉线而阻塞主线。
     *
     * 解析当前分支必须和舞台的默认选中规则一致：selectedRib 为空时
     * （刚挂载、用户还没点任何分支）要退到「该主支第一个分支 → 全库第一个分支」，
     * 否则首屏右栏永远空着 —— 面板看上去像坏了。
     */
    React.useEffect(() => {
      if (!rootPath) {
        setZoteroData(null)
        return
      }
      const spineList = fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : []
      const ribList = fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []
      const candidates = selectedModule ? ribList.filter((rib) => rib && rib.module === selectedModule) : ribList
      const ribId =
        selectedRib ||
        (sessionView && sessionView.branch) ||
        (candidates[0] && candidates[0].id) ||
        (ribList[0] && ribList[0].id) ||
        (spineList[0] && spineList[0].id) ||
        ''
      // 只要有项目就探活并加载 Zotero 库状态，即使新项目暂时还没有分支，
      // 也能正确连接并显示合集列表，绝不因未选分支而误报「未连接 Zotero」。
      loadZotero(rootPath, ribId || '', zoteroSearch)
      // 只跟随「当前该看哪根分支」变化；搜索词由 submit 自己触发，避免打字即请求。
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rootPath, selectedRib, selectedModule, sessionView, fishbone, loadZotero])

    /**
     * v3.9 · Zotero 连接状态自动刷新。
     *
     * 用户抱怨的场景：先开工作台、后开 Zotero —— 面板一直停在「未连接」，
     * 必须手动点 ↻ 才能连上。这里改为每 20 秒静默重取一次：
     *   · 静默：不置 loading，不闪「读取中」，只在数据有变时重绘；
     *   · 省电：页面不可见（切后台 / 最小化）时跳过，回来立刻补一次；
     *   · 不动界面：不加任何按钮、不改文案，只是让状态自己跟上。
     */
    React.useEffect(() => {
      if (!rootPath) return undefined
      let cancelled = false
      const pickRib = () => {
        const ribs = fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []
        const spine = fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : []
        const candidates = selectedModule ? ribs.filter((rib) => rib && rib.module === selectedModule) : ribs
        return (
          selectedRib ||
          (sessionView && sessionView.branch) ||
          (candidates[0] && candidates[0].id) ||
          (ribs[0] && ribs[0].id) ||
          (spine[0] && spine[0].id) ||
          ''
        )
      }
      const tick = () => {
        if (cancelled) return
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
        const ribId = pickRib()
        loadZotero(rootPath, ribId || '', zoteroSearch, true)
      }
      const timer = setInterval(tick, 20000)
      // 从后台切回前台时立刻补一次，避免用户盯着旧的「未连接」等待下一个周期。
      const onVisible = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') tick()
      }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
      return () => {
        cancelled = true
        clearInterval(timer)
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
      }
      // zoteroSearch 刻意不进依赖：轮询只负责「连接是否恢复」，
      // 搜索词仍由 zoteroSearchSubmit 显式触发，避免打字过程中被轮询覆盖。
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rootPath, selectedRib, selectedModule, sessionView, fishbone, loadZotero])

    /* v4 快捷键：⌘/Ctrl+K 打开命令面板；Esc 逐层关闭（命令面板 → 侧滑面板 → 对话框）。 */
    React.useEffect(() => {
      const onKeyDown = (event) => {
        if (!event) return
        const isK = (event.metaKey || event.ctrlKey) && String(event.key || '').toLowerCase() === 'k'
        if (isK) {
          event.preventDefault()
          setPaletteOpen((prev) => {
            if (prev) return false
            setPaletteQuery('')
            return true
          })
          return
        }
        if (event.key !== 'Escape') return
        if (msgSprout) {
          setMsgSprout(null)
          return
        }
        if (ctxMenu) {
          setCtxMenu(null)
          return
        }
        if (inlineSprout) {
          setInlineSprout(null)
          return
        }
        if (recycleOpen) {
          setRecycleOpen(false)
          return
        }
        if (shortcutsOpen) {
          setShortcutsOpen(false)
          return
        }
        if (paletteOpen) {
          setPaletteOpen(false)
          return
        }
        if (slideTab) {
          setSlideTab(null)
          return
        }
        if (themeOpen) {
          setThemeOpen(false)
          return
        }
        if (sproutDialog) {
          setSproutDialog(null)
          return
        }
        // 方案讨论弹窗：正在写入时不允许用 Esc 关闭，避免半途丢失进度。
        if (mainlinePlan && mainlinePlan.phase !== 'creating') {
          setMainlinePlan(null)
          return
        }
        if (moduleDialog) {
          setModuleDialog(null)
          return
        }
        if (graftDialog) {
          setGraftDialog(null)
          return
        }
        if (fileModal) {
          setFileModal(null)
          return
        }
        if (sessionView) {
          closeSessionView()
          return
        }
        if (branchWorkModal) {
          setBranchWorkModal(null)
          return
        }
        if (ideaDialog) {
          setIdeaDialog(null)
          return
        }
        if (contentDetail) {
          setContentDetail(null)
          return
        }
        if (createDialog) {
          setCreateDialog(null)
          return
        }
        if (dialog) {
          setDialog(null)
          setReason('')
          return
        }
        if (detail) setDetail(null)
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }
      return undefined
    }, [sproutDialog, graftDialog, moduleDialog, themeOpen, fileModal, branchWorkModal, sessionView, ideaDialog, contentDetail, createDialog, dialog, detail, paletteOpen, slideTab, ctxMenu, inlineSprout, recycleOpen, shortcutsOpen, msgSprout, mainlinePlan])

    // 项目切换后关闭旧项目的方案讨论：旧草案不属于新项目，不能当作新项目方案确认。
    const planRootRef = React.useRef(rootPath)
    React.useEffect(() => {
      if (planRootRef.current === rootPath) return
      planRootRef.current = rootPath
      setMainlinePlan((previousPlan) => (previousPlan && previousPlan.phase !== 'creating' ? null : previousPlan))
    }, [rootPath])

    /* --------------------------------------------------- /run 动作执行 */

    const execute = async (body, executeOptions) => {
      const source = body && typeof body === 'object' ? body : {}
      const action = String(source.action || '')
      if (!action) return { ok: false, run: null }
      const options = executeOptions && typeof executeOptions === 'object' ? executeOptions : {}
      const target = typeof source.project === 'string' && source.project.trim() ? source.project.trim() : rootPath
      const outgoing = Object.assign({}, source)
      if (action === 'init') delete outgoing.project
      else outgoing.project = target || undefined
      setBusy(action)
      setError('')
      setRun({ id: '', action, status: 'running', exitCode: null, stdout: '', stderr: '' })
      try {
        const started = await postAction(outgoing)
        if (!alive.current) return { ok: false, run: null }
        if (!started || started.ok === false) {
          const message = hostMessage(started) || `执行「${ACTION_LABELS[action] || action}」失败`
          setError(message)
          setRun(null)
          return { ok: false, run: null, error: started, message }
        }
        setRun(started.run || null)
        let finished = started.run || null
        if (started.run && started.run.id) {
          finished = await settleRun(started.run.id, (tick) => {
            if (alive.current) setRun(tick)
          })
          if (alive.current && finished) setRun(finished)
        }
        if (options.skipRefresh !== true) await refreshStateAndData(target)
        await loadRuns()
        if (!finished || finished.status !== 'succeeded') {
          const message = finished && finished.status === 'running'
            ? '运行仍在进行，尚未确认创建成功；请稍后检查运行记录'
            : hostMessage(finished) || `执行「${ACTION_LABELS[action] || action}」未成功`
          setError(message)
          return { ok: false, run: finished, error: finished, message }
        }
        return { ok: true, run: finished }
      } catch (problem) {
        const message = networkMessage(problem)
        if (alive.current) setError(message)
        return { ok: false, run: null, message }
      } finally {
        if (alive.current) setBusy('')
      }
    }

    /* ------------------------------------------------- /bridge 桥动作 */

    const runBridge = async (action, extra) => {
      const target = rootPath
      if (!target) {
        setError('请先加载项目，再执行网络操作')
        return { ok: false }
      }
      setBusy(`bridge:${action}`)
      setError('')
      try {
        const payload = await postBridge(Object.assign({ action, project: target }, extra && typeof extra === 'object' ? extra : {}))
        if (!alive.current) return { ok: false }
        if (!payload || payload.ok === false) {
          setError(hostMessage(payload) || payload.error || '网络操作失败')
          return { ok: false, payload }
        }
        let finished = payload.run || null
        if (finished && alive.current) setRun(finished)
        if (payload.run && payload.run.id) {
          finished = await settleRun(payload.run.id, (tick) => {
            if (alive.current) setRun(tick)
          })
          if (alive.current && finished) setRun(finished)
        }
        await refreshStateAndData(target)
        await loadRuns()
        if (!finished || finished.status !== 'succeeded') {
          if (finished && finished.status === 'failed') {
            const detailText = finished.stderr || finished.stdout || ''
            setError(`网络操作失败：${String(detailText) || '请检查运行记录'}`)
          } else {
            const runId = (finished && finished.id) || (payload.run && payload.run.id)
            setError(`网络操作结果尚未确认${runId ? `（运行 ${runId}）` : ''}；请检查运行记录后再重试`)
          }
          return { ok: false, run: finished || payload.run || null }
        }
        return { ok: true, run: finished }
      } catch (problem) {
        if (alive.current) setError(networkMessage(problem))
        return { ok: false }
      } finally {
        if (alive.current) setBusy('')
      }
    }

    const publishProject = async () => {
      const result = await runBridge('publish')
      if (result && result.ok) setToast('已发布到项目网络')
    }

    const pullMessages = async () => {
      const result = await runBridge('pull')
      if (result && result.ok) setToast('已拉取网络消息')
    }

    const reviewStream = async (stream, version, moduleId, satisfied) => {
      let targetStream = stream
      let targetVersion = version
      if (!targetStream && moduleId) {
        /* 模块级「满意」：由 ContentView 传入最新结果，因此这里应有 stream；兜底为重载内容 */
        await loadContent(rootPath)
        return
      }
      const extra = { stream: targetStream, satisfied: satisfied !== false }
      if (version !== undefined && version !== null && String(version) !== '') extra.version = Number(version)
      if (moduleId) extra.module = moduleId
      const result = await runBridge('review', extra)
      if (result && result.ok) {
        setToast(satisfied === false ? '已标记待复核' : '已标记满意')
        setContentDetail(null)
      }
    }

    const reviewResult = async (result, satisfied) => {
      if (!result) return
      await reviewStream(result.stream, result.version, result.module, satisfied)
    }

    const reviewPendingItem = async (item, satisfied) => {
      if (!item) return
      await reviewStream(item.stream, item.version, item.module, satisfied)
    }

    /* ------------------------------------------------------------ 内容详情 */

    const openContentResult = (result) => {
      if (!result) return
      setContentDetail({ type: 'result', result })
    }

    const openContentHandoff = async (pathValue) => {
      const relative = String(pathValue === undefined || pathValue === null ? '' : pathValue).trim()
      if (!relative) return
      setContentDetail({ type: 'handoff', path: relative, loading: true, data: null, error: '' })
      try {
        const payload = await fetchHandoff(rootPath, relative)
        if (!alive.current) return
        if (payload && payload.ok !== false) {
          setContentDetail({ type: 'handoff', path: relative, loading: false, data: payload, error: '' })
        } else {
          setContentDetail({ type: 'handoff', path: relative, loading: false, data: null, error: hostMessage(payload) || '读取交接失败' })
        }
      } catch (problem) {
        if (alive.current) {
          setContentDetail({ type: 'handoff', path: relative, loading: false, data: null, error: networkMessage(problem) })
        }
      }
    }

    /* ------------------------------------------------------------ 记想法 */

    const openIdea = (context) => {
      const source = context && typeof context === 'object' ? context : {}
      const parts = []
      if (source.module) parts.push(String(source.module))
      if (source.stream) parts.push(`${source.stream}${source.version ? ` v${source.version}` : ''}`)
      setIdeaDialog({
        text: '',
        tag: '',
        error: '',
        module: source.module || '',
        stream: source.stream || '',
        version: source.version || '',
        context: parts.join(' · '),
      })
    }

    const submitIdea = async () => {
      const current = ideaDialog
      if (!current) return
      const text = String(current.text || '').trim()
      const tag = String(current.tag || '').trim()
      if (!text) {
        setIdeaDialog(Object.assign({}, current, { error: '想法内容不能为空' }))
        return
      }
      if (tag && !/^[A-Za-z0-9._-]{1,40}$/.test(tag)) {
        setIdeaDialog(Object.assign({}, current, { error: '标签只能包含字母、数字、点、下划线、连字符（≤40 字）' }))
        return
      }
      const payload = { text }
      if (tag) payload.tag = tag
      const result = await runBridge('idea', payload)
      if (result && result.ok) {
        setIdeaDialog(null)
        setToast('想法已记录到项目内容')
      }
    }

    /* ----------------------------------------------------- 文件与智能体工作区 */

    const openFileModal = async (relPath) => {
      const target = String(relPath || '').trim()
      if (!target) return
      setFileModal({ path: target, loading: true, data: null, error: '' })
      try {
        const payload = await fetchFile(rootPath, target)
        if (!alive.current) return
        if (payload && payload.ok) {
          setFileModal({ path: target, loading: false, data: payload, error: '' })
        } else {
          setFileModal({ path: target, loading: false, data: null, error: hostMessage(payload) || '读取文件失败' })
        }
      } catch (problem) {
        if (alive.current) setFileModal({ path: target, loading: false, data: null, error: networkMessage(problem) })
      }
    }

    const closeFileModal = () => setFileModal(null)

    const openModuleWorkspace = (moduleId) => {
      const id = String(moduleId || '').trim()
      if (!id) {
        setSelectedModule(null)
        return
      }
      const spine = (Array.isArray(fishbone && fishbone.spine) ? fishbone.spine : []).find((item) => item && item.id === id) || { id }
      const ribs = (Array.isArray(fishbone && fishbone.ribs) ? fishbone.ribs : []).filter((item) => item && item.module === id)
      setSelectedModule(id)
      if (view === 'fishbone' && conversationNode) {
        if (ribs.length > 0) {
          // The selected-module effect owns the fetch and its generation guard.
          setSelectedRib(ribs[0].id)
        } else {
          setSelectedRib(null)
          setRibWorkData(null)
        }
        // 点主支 → 切到**这个主支自己的会话**（有历史恢复，没有就新建并注入继承链）
        if (rootPath) {
          const key = `module:${id}`
          const reveal = (lineagePrompt, fingerprint) => {
            const contextText = buildModuleContextText(id, lineagePrompt)
            return openSessionForNode(key, {
              label: `主支 ${spine.name || id}`,
              contextText,
              lineageFingerprint: fingerprint,
            })
          }
          // 每次点开都现取谱系（顺带拿指纹，判断上级成果是否已更新）。
          fetchNodeLineage(rootPath, key)
            .then((payload) => {
              const lineageText = payload && payload.ok && payload.prompt ? payload.prompt : ''
              const fingerprint = payload && typeof payload.fingerprint === 'string' ? payload.fingerprint : ''
              if (alive.current) reveal(lineageText, fingerprint)
            })
            .catch(() => {
              if (alive.current) reveal('', '')
            })
        }
        return
      }
      setSelectedRib(null)
      setSessionDraft('')
      setOpenSections({ brief: true })
      setSessionView({ mode: 'module', module: id, branch: '', data: { module: { id, name: spine.name || id }, spine, ribs }, error: '' })
    }

    const closeSessionView = () => {
      setSessionView(null)
      setSessionDraft('')
      setSessionSending(false)
      setSelectedRib(null)
      setSelectedModule(null)
    }

    const openBranchWorkModal = async (args) => {
      const source = args && typeof args === 'object' ? args : {}
      const modId = String(source.module || '').trim()
      const brId = String(source.branch || '').trim()
      if (!modId || !brId) return
      // v2.7：整页会话视图取代弹窗；请求序号守卫：快速切换分支时丢弃过期响应
      const requestId = ++sessionRequestId.current
      const targetRoot = rootPath
      const isCurrent = () => alive.current && requestId === sessionRequestId.current && sameProjectRoot(currentRootRef.current, targetRoot)
      setSessionView({ module: modId, branch: brId, data: null, error: '' })
      setOpenSections({ brief: true })
      try {
        const payload = await fetchBranchWork(targetRoot, modId, brId)
        if (!isCurrent()) return
        if (payload && payload.ok) {
          setSessionView({ module: modId, branch: brId, data: payload, error: '' })
        } else {
          setSessionView({ module: modId, branch: brId, data: null, error: hostMessage(payload) || '读取工作区失败' })
        }
      } catch (problem) {
        if (isCurrent()) {
          setSessionView({ module: modId, branch: brId, data: null, error: networkMessage(problem) })
        }
      }
    }

    const closeBranchWorkModal = () => setBranchWorkModal(null)

    /* ---------------------------------------- v3.10 研究目标 · 好问题卡 */

    /**
     * 打开目标卡编辑器：拉一次 /goal-card，把卡与八层审计灌进 draft。
     * 旧宿主没有该路由时降级：只显示「当前 goal」，不显示编辑器，并明确提示。
     */
    const openGoalCard = async () => {
      const requestId = goalCardRequestGate.current.begin()
      const target = rootPath
      const isCurrentRequest = () =>
        alive.current &&
        goalCardRequestGate.current.isCurrent(requestId) &&
        sameProjectRoot(currentRootRef.current, target)
      // Editor is a middle/right-pane overlay; preserve branch selection/data.
      setGoalOpen(true)
      if (!target) {
        const emptyDraft = { card: {}, layers: [] }
        goalDraftRef.current = { project: '', draft: emptyDraft, dirty: false }
        setGoalDraft(emptyDraft)
        setGoalMeta({ goal: '', missing: [], falsifiable: false, loaded: true })
        setGoalBusy(false)
        return
      }
      const cachedDraft = pendingGoalDraft(goalDraftCacheRef.current, target)
      if (cachedDraft) {
        goalDraftRef.current = cachedDraft
        setGoalDraft(cachedDraft.draft)
        if (cachedDraft.meta) setGoalMeta(cachedDraft.meta)
      } else {
        const emptyDraft = { card: {}, layers: [] }
        goalDraftRef.current = { project: target, draft: emptyDraft, dirty: false }
        setGoalDraft(emptyDraft)
        setGoalMeta({ goal: '', missing: [], falsifiable: false, loaded: false })
      }
      setGoalBusy(true)
      try {
        const payload = await fetchGoalCard(target)
        if (!isCurrentRequest()) return
        if (payload && payload.ok) {
          const remoteDraft = {
            card: payload.card && typeof payload.card === 'object' ? payload.card : {},
            layers: Array.isArray(payload.layers) ? payload.layers : [],
          }
          // Use the live project cache/ref, never an older open's captured fallback.
          const cachedNow = pendingGoalDraft(goalDraftCacheRef.current, target)
          const liveEntry = goalDraftRef.current
          const selectedEntry = selectGoalDraftForProject(cachedNow, liveEntry, remoteDraft, target)
          const draft = selectedEntry.draft
          const meta = {
            project: target,
            goal: typeof payload.goal === 'string' ? payload.goal : '',
            missing: Array.isArray(payload.missing) ? payload.missing : [],
            falsifiable: Boolean(payload.falsifiable),
            loaded: true,
          }
          const entry = Object.assign({}, selectedEntry, { project: target, draft, meta })
          goalDraftRef.current = entry
          if (entry.dirty) storeGoalDraft(goalDraftCacheRef.current, entry)
          else clearSavedGoalDraft(goalDraftCacheRef.current, target, goalDraftRef.current.draft)
          setGoalDraft(draft)
          setGoalMeta(meta)
        } else {
          const cachedNow = pendingGoalDraft(goalDraftCacheRef.current, target)
          if (!cachedNow && goalDraftBelongsToProject(goalDraftRef.current, target) && !goalDraftRef.current.dirty) {
            const emptyDraft = { card: {}, layers: [] }
            goalDraftRef.current = { project: target, draft: emptyDraft, dirty: false }
            setGoalDraft(emptyDraft)
          }
          setGoalMeta((previous) => previous.loaded ? previous : { project: target, goal: '', missing: [], falsifiable: false, loaded: true })
          const message = hostMessage(payload) || ''
          if (/未知路由|404/.test(message)) {
            setToast('当前宿主还不支持目标卡（需要 v3.10 宿主）')
          } else if (message) {
            setError(message)
          }
        }
      } catch (problem) {
        if (isCurrentRequest()) setError(networkMessage(problem))
      } finally {
        if (isCurrentRequest()) setGoalBusy(false)
      }
    }

    const closeGoalCard = () => {
      goalCardRequestGate.current.invalidate()
      setGoalOpen(false)
      setGoalBusy(false)
    }

    const resetGoalEditorContext = () => {
      goalCardRequestGate.current.invalidate()
      goalSaveRequestGate.current.invalidate()
      mainlineRequestGate.current.invalidate()
      resultsRequestGate.current.invalidate()
      contentRequestGate.current.invalidate()
      fishboneRequestGate.current.invalidate()
      zoteroRequestGate.current.invalidate()
      leaderLogRequestGate.current.invalidate()
      sessionRequestId.current += 1
      ribWorkRequestId.current += 1
      mainlineRequestRef.current = null
      setGoalOpen(false)
      setGoalBusy(false)
      setGoalDraft({ card: {}, layers: [] })
      setGoalMeta({ goal: '', missing: [], falsifiable: false, loaded: false })
      goalDraftRef.current = { project: '', draft: { card: {}, layers: [] }, dirty: false }
      setSelectedModule(null)
      setSelectedRib(null)
      // 动作入口会话属于旧项目：清空聚焦与上下文，避免新项目里恢复出旧项目的讨论。
      setSessionFocus('')
      actionSessionsRef.current.clear()
      setActionSessionLabels({})
      // 递归谱系缓存/指纹按裸键保存：不清会在新项目里复读旧项目的主支上下文。
      nodeLineageRef.current = {}
      lineageFingerprintRef.current = {}
      setRibWorkData(null)
      setSessionView(null)
      setSessionDraft('')
      setSessionSending(false)
      setMainlinePlan(null)
      setMainlineBusy(false)
      setBusy((previous) => previous.startsWith('mainline-') ? '' : previous)
      setResults(null)
      setResultsLoading(false)
      setResultsError('')
      setContent(null)
      setContentLoading(false)
      setContentError('')
      setFishbone(null)
      setFishboneLoading(false)
      setFishboneError('')
      setZoteroData(null)
      setZoteroLoading(false)
      setLeaderLog(null)
      setLeaderLogLoading(false)
      setLeaderLogError('')
    }

    React.useEffect(() => {
      if (!projectRootIdentityChanged(cleanedProjectContextRef.current, rootPath)) return
      cleanedProjectContextRef.current = rootPath
      resetGoalEditorContext()
    }, [rootPath])

    const switchProjectContext = (target) => {
      const nextRoot = String(target || '').trim()
      if (sameProjectRoot(currentRootRef.current, nextRoot)) return false
      projectContextVersion.current += 1
      resetGoalEditorContext()
      stateRequestGate.current.invalidate()
      refreshDataRequestGate.current.invalidate()
      currentRootRef.current = nextRoot
      cleanedProjectContextRef.current = nextRoot
      return true
    }

    /** 编辑一个卡字段（只改本地草稿，不落盘——落盘由 onSyncGoal / 失焦自动保存触发）。 */
    const changeGoalField = (key, value) => {
      if (!goalDraftBelongsToProject(goalDraftRef.current, rootPath) || !sameProjectRoot(currentRootRef.current, rootPath)) {
        setError('目标草稿与当前项目不匹配，请重新打开目标卡')
        return
      }
      const previous = goalDraftRef.current.draft
      const draft = {
        card: Object.assign({}, previous.card, { [key]: value }),
        layers: previous.layers.slice(),
      }
      const entry = { project: rootPath, draft, dirty: true, meta: goalMeta }
      goalDraftRef.current = entry
      storeGoalDraft(goalDraftCacheRef.current, entry)
      setGoalDraft(draft)
    }

    /** 编辑某层的假设或翻转（同时存在 entry 里，key 是层 id）。 */
    const changeGoalLayer = (layerId, patch) => {
      if (!goalDraftBelongsToProject(goalDraftRef.current, rootPath) || !sameProjectRoot(currentRootRef.current, rootPath)) {
        setError('目标草稿与当前项目不匹配，请重新打开目标卡')
        return
      }
      const previous = goalDraftRef.current.draft
      const list = previous.layers.slice()
      const index = list.findIndex((entry) => entry && entry.id === layerId)
      const merged = Object.assign({ id: layerId }, index >= 0 ? list[index] : {}, patch || {})
      if (index >= 0) list[index] = merged
      else list.push(merged)
      const draft = { card: previous.card, layers: list }
      const entry = { project: rootPath, draft, dirty: true, meta: goalMeta }
      goalDraftRef.current = entry
      storeGoalDraft(goalDraftCacheRef.current, entry)
      setGoalDraft(draft)
    }

    /**
     * 把草稿 POST 到 /goal-card，并把摘要回写 project.goal。
     * 失败时不改动本地草稿（用户输入不丢）。
     */
    const saveGoalCard = async (options) => {
      if (!rootPath) {
        setError('请先加载项目，再编辑研究目标')
        return
      }
      const settings = options && typeof options === 'object' ? options : {}
      const target = rootPath
      const entry = goalDraftRef.current
      if (!goalDraftBelongsToProject(entry, target) || !sameProjectRoot(currentRootRef.current, target)) {
        setError('目标草稿与当前项目不匹配，请重新打开目标卡')
        return
      }
      const saveKey = normalizeProjectRootIdentity(target)
      if (goalSaveInFlightRef.current.has(saveKey)) {
        setError('该项目已有目标保存进行中；当前草稿保留，请保存完成后重试')
        return
      }
      goalSaveInFlightRef.current.add(saveKey)
      const requestId = goalSaveRequestGate.current.begin()
      const isCurrentSave = () => alive.current && goalSaveRequestGate.current.isCurrent(requestId) && sameProjectRoot(currentRootRef.current, target)
      setGoalBusy(true)
      setError('')
      try {
        const draft = entry.draft
        const payload = await postGoalCard({
          project: target,
          card: draft.card,
          layers: draft.layers,
          // syncGoal=false 只存卡（自动保存用），true 时把摘要写回 project.goal
          syncGoal: settings.syncGoal !== false,
        })
        if (!isCurrentSave()) return
        if (payload && payload.ok) {
          const meta = {
            project: target,
            goal: typeof payload.goal === 'string' ? payload.goal : goalMeta.goal,
            missing: Array.isArray(payload.missing) ? payload.missing : [],
            falsifiable: Boolean(payload.falsifiable),
            loaded: true,
          }
          const sameDraftSnapshot = goalDraftRef.current.draft === draft && goalDraftBelongsToProject(goalDraftRef.current, target)
          if (sameDraftSnapshot) {
            goalDraftRef.current.dirty = false
            goalDraftRef.current.meta = meta
            clearSavedGoalDraft(goalDraftCacheRef.current, target, draft)
            setGoalMeta(meta)
          }
          if (settings.toast !== false) {
            setToast(payload.goalSynced ? '研究目标已更新（已写回 project.goal）' : '好问题卡已保存')
          }
          // 目标写回后，项目流程左侧的目标卡片要跟着变
          if (payload.goalSynced) await refreshStateAndData(target)
        } else if (isCurrentSave()) {
          setError(hostMessage(payload) || '保存好问题卡失败')
        }
      } catch (problem) {
        if (isCurrentSave()) setError(networkMessage(problem))
      } finally {
        goalSaveInFlightRef.current.delete(saveKey)
        if (isCurrentSave()) setGoalBusy(false)
      }
    }

    /** 「生成研究目标」：先落盘，再明确回写 goal。 */
    const syncGoalFromCard = async () => {
      await saveGoalCard({ syncGoal: true })
    }

    /**
     * 组件级的「把文本写进宿主会话输入框」：多通道尽力而为。
     * 只接受显式且当前激活的目标会话；失败恢复由调用方负责，不隐式改写剪贴板。
     * 返回是否至少写成功一处。
     */
    const injectTextToComposer = React.useCallback(
      (text, sessionIdHint) => {
        if (!text || typeof text !== 'string') return false
        let done = false
        // v3.29：优先用**调用方指定的目标会话**。
        // 之前只用「当前会话」，而切换会话是异步的——点分支后立刻注入，
        // 文本会落到上一个会话的草稿里，表现为「对话框默认输入的上下文错误」。
        const explicitSession = typeof sessionIdHint === 'string' && sessionIdHint.trim() ? sessionIdHint.trim() : ''
        const curSession = explicitSession || null
        const isTargetActive = () => {
          try {
            return Boolean(explicitSession && hostService &&
              typeof hostService.currentSession === 'function' &&
              hostService.currentSession() === explicitSession)
          } catch {
            return false
          }
        }
        // Only the host's current-session API confirms activation; last/native IDs are stale-prone.
        // Refuse every channel, including localStorage and Cordis, without an explicit active target.
        if (!isTargetActive()) return false
        // 1. localStorage 草案（DSH 的持久化 store 会读它）
        if (typeof localStorage !== 'undefined' && curSession) {
          try {
            const key = `dsh.conversation.${curSession}`
            const raw = localStorage.getItem(key)
            let stored = {}
            try {
              if (raw) stored = JSON.parse(raw)
            } catch {}
            stored.draft = text
            localStorage.setItem(key, JSON.stringify(stored))
          } catch {}
        }
        // 2. Cordis 内部 conversation.input.setDraft
        try {
          if (isTargetActive() && hostService && hostService.ctx && curSession) {
            const sessions = hostService.ctx.get('sessions')
            if (sessions && typeof sessions.binding === 'function') {
              const binding = sessions.binding(curSession)
              const actx = binding && binding.ctx
              if (actx) {
                const conv = actx.get('conversation')
                const shell = conv && conv.input && typeof conv.input.for === 'function' ? conv.input.for(actx) : null
                if (shell && typeof shell.setDraft === 'function') {
                  shell.setDraft(text)
                  done = true
                }
              }
            }
          }
        } catch {}
        // 3. DOM 注入（textarea / Lexical contenteditable）。
        if (typeof document !== 'undefined' && isTargetActive()) {
          const candidates = Array.from(
            document.querySelectorAll(
              [
                '.rdw-native-slot [contenteditable="true"]',
                '.rdw-native-slot [role="textbox"]',
                '.rdw-native-slot textarea',
                '[data-composer-card] [contenteditable="true"]',
                '[data-input-scroll] [contenteditable="true"]',
                'div[contenteditable="true"][role="textbox"]',
                'div[contenteditable="true"]',
                'textarea',
              ].join(', '),
            ),
          )
          const target =
            candidates.find((el) => el && (el.offsetWidth > 0 || el.offsetHeight > 0)) || candidates[0] || null
          if (target) {
            try {
              target.focus()
              if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') {
                target.value = text
                target.dispatchEvent(new Event('input', { bubbles: true }))
                target.dispatchEvent(new Event('change', { bubbles: true }))
                done = true
              } else {
                try {
                  const sel = window.getSelection()
                  const range = document.createRange()
                  range.selectNodeContents(target)
                  sel.removeAllRanges()
                  sel.addRange(range)
                  done = document.execCommand('insertText', false, text) || done
                } catch {}
                if (!done) {
                  try {
                    target.innerText = text
                    target.dispatchEvent(new Event('input', { bubbles: true }))
                    done = true
                  } catch {}
                }
              }
            } catch {}
          }
        }
        return done
      },
      [hostService],
    )

    /**
     * 把两套技能的讨论脚手架复制到剪贴板。
     * 复制的内容是「诊断 → 收敛」的完整提示词，粘进宿主会话即可开跑。
     */
    const copyGoalPrompt = async () => {
      const fishboneHead = fishbone && fishbone.head && typeof fishbone.head === 'object' ? fishbone.head : {}
      const prompt = buildGoalDiscussionPrompt({
        title: fishboneHead.title || (server && server.project && server.project.title) || '',
        goal: goalMeta.goal || (goalDraft.card && goalDraft.card.question) || '',
        draft: (goalDraft.card && goalDraft.card.title) || '',
      })
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(prompt)
          setToast('讨论提示词已复制，粘进会话即可开始')
          return
        }
      } catch {
        /* 剪贴板不可用 → 回退到文件弹层展示 */
      }
      setFileModal({
        path: '研究目标讨论提示词.md',
        loading: false,
        data: { content: prompt, encoding: 'utf8', size: prompt.length },
        error: '',
      })
    }

    /**
     * v3.12：在工作台内直接发起「研究目标讨论会话」。
     *
     * 与 copyGoalPrompt 的区别：先恢复或新建目标绑定会话，只有确认其已激活后才注入脚手架；
     * 会话无法创建或确认时，仅复制提示词或展示在文件弹层，供用户手动粘贴。
     * 用户按回车开始讨论，结论再回到目标卡「好问题卡」字段，最后由 composeGoalFromCard
     * 写成正式研究目标。
     */
    const startGoalDiscussion = async () => {
      const target = rootPath
      const contextVersion = projectContextVersion.current
      const isCurrentContext = () => alive.current && projectContextVersion.current === contextVersion && sameProjectRoot(currentRootRef.current, target)
      if (!target || !isCurrentContext()) return
      const fishboneHead = fishbone && fishbone.head && typeof fishbone.head === 'object' ? fishbone.head : {}
      const basePrompt = buildGoalDiscussionPrompt({
        title: fishboneHead.title || (server && server.project && server.project.title) || '',
        goal: goalMeta.goal || (goalDraft.card && goalDraft.card.question) || '',
        draft: (goalDraft.card && goalDraft.card.title) || '',
      })
      // 目标节点同样要看到「全局已验收成果」：先取谱系再注入，失败则只用基础提示词。
      // 用 typeof 守卫：部分门禁会把本函数单独取出在沙箱里执行，
      // 那时这些模块级符号不存在，不能因此把整段讨论流程打挂。
      const lineageRef = typeof nodeLineageRef !== 'undefined' ? nodeLineageRef : null
      const lineageFetcher = typeof fetchNodeLineage === 'function' ? fetchNodeLineage : null
      const cachedGoalLineage = lineageRef ? lineageRef.current.goal : ''
      let goalFingerprint = ''
      const goalLineage = cachedGoalLineage || (lineageFetcher
        ? await lineageFetcher(target, 'goal')
            .then((payload) => {
              const text = payload && payload.ok && payload.prompt ? payload.prompt : ''
              if (payload && typeof payload.fingerprint === 'string') goalFingerprint = payload.fingerprint
              if (text && lineageRef) lineageRef.current.goal = text
              return text
            })
            .catch(() => '')
        : '')
      if (!isCurrentContext()) return
      const prompt = goalLineage ? `${basePrompt}\n\n${goalLineage}` : basePrompt
      // 讨论入口拥有**自己**的会话（`action:goal-discussion`），
      // 不再与「AI 主线讨论」共用研究目标节点的会话。
      const goalSession = await openActionSession('goal-discussion', {
        label: '研究目标讨论',
        contextText: prompt,
        alwaysInject: true,
      })
      if (!isCurrentContext()) return
      if (goalSession) {
        setToast('研究目标讨论：已打开该入口自己的独立会话，脚手架已预填到输入框（未发送；按回车才开始，省 token）')
        return
      }
      // 目标会话创建、激活或注入失败时，只提供提示词供手动恢复。
      // 不绑定任意当前会话，也不向当前/最近会话自动写入目标上下文。
      let copied = false
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(prompt)
          copied = true
        }
      } catch {
        /* clipboard unavailable; show the complete prompt below */
      }
      if (!isCurrentContext()) return
      if (copied) {
        setToast('未能创建或确认研究目标专属会话；讨论提示词已复制，请打开并绑定目标会话后手动粘贴')
      } else {
        setFileModal({
          path: '研究目标讨论提示词.md',
          loading: false,
          data: { content: prompt, encoding: 'utf8', size: prompt.length },
          error: '',
        })
        setToast('未能创建或确认研究目标专属会话；已打开提示词，请先绑定目标会话再手动粘贴')
      }
    }

    const onDirectiveChange = (text) => {
      setSessionDraft(text)
    }

    const sendBranchDirective = async (text) => {
      const spineList = fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : []
      const ribList = fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []
      const directiveText = String(text || '').trim()
      const mod = (ribWorkData && ribWorkData.module && ribWorkData.module.id) || (sessionView && sessionView.module) || selectedModule || (spineList[0] && spineList[0].id) || 'M10'
      const br = (ribWorkData && ribWorkData.branch && ribWorkData.branch.id) || (sessionView && sessionView.branch) || selectedRib || (ribList[0] && ribList[0].id) || 'B10-01'
      if (!mod || !br || !directiveText) return
      setSessionSending(true)
      try {
        const payload = await postBranchDirective(rootPath, mod, br, directiveText, 'human')
        if (!alive.current) return
        if (payload && payload.ok) {
          // 「发送指令」= 与该分支自己的智能体对话：除了落盘 DIRECTIVES.md，
          // 还要投递给它自己的会话（有绑定才投递，绝不改投到别的会话）。
          const delivered = await promptBoundNodeSession(
            `branch:${mod}/${br}`,
            `【研究者指令】\n${directiveText}\n\n请按此指令推进本分支；完成或受阻时在交接里说明。`,
          )
          if (!alive.current) return
          setToast(
            delivered
              ? '指令已送达工作区 DIRECTIVES.md，并已投递给该分支自己的独立智能体'
              : '指令已送达工作区 DIRECTIVES.md（该分支独立会话尚未创建；点开分支即可创建）',
          )
          setSessionDraft('')
          const updated = await fetchBranchWork(rootPath, mod, br)
          if (alive.current && updated && updated.ok) {
            setRibWorkData(updated)
            if (sessionView && sessionView.branch === br) {
              setSessionView({ module: mod, branch: br, data: updated, error: '' })
            }
          }
        } else {
          setToast(hostMessage(payload) || '发送指令失败')
        }
      } catch (err) {
        setToast(networkMessage(err))
      } finally {
        if (alive.current) setSessionSending(false)
      }
    }

    React.useEffect(() => {
      const requestId = ++ribWorkRequestId.current
      const targetRoot = rootPath
      const isCurrentRequest = () =>
        alive.current &&
        ribWorkRequestId.current === requestId &&
        sameProjectRoot(currentRootRef.current, targetRoot)
      const ribs = fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []
      // Goal discussion is not a branch selection; do not silently fall back to ribs[0].
      if (selectedModule === '__goal__') {
        return () => {
          if (ribWorkRequestId.current === requestId) ribWorkRequestId.current += 1
        }
      }
      const ribId = selectedRib || (ribs[0] && ribs[0].id) || null
      const rib = ribs.find((r) => r.id === ribId)
      if (rib && rib.module && targetRoot && (!ribWorkData || ribWorkData.branch?.id !== rib.id)) {
        fetchBranchWork(targetRoot, rib.module, rib.id)
          .then((payload) => {
            if (isCurrentRequest() && payload && payload.ok) setRibWorkData(payload)
          })
          .catch(() => {})
      }
      return () => {
        if (ribWorkRequestId.current === requestId) ribWorkRequestId.current += 1
      }
    }, [selectedRib, selectedModule, fishbone, rootPath, ribWorkData])

    /**
     * 将分支上下文（意图、阶段主支、已接受输入、CONTEXT.md 快照）挂载并同步到会话中。
     * 1. 调用 POST /mount-context 将 ACTIVE_CONTEXT.md 同步至项目根与工作区；
     * 2. 将包含上下文引导的提示词写入 DSH 会话输入框。
     */
    const mountContextToSession = React.useCallback(async (opts = {}) => {
      const ribs = fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []
      const spine = fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : []
      const ribId = opts.branch || selectedRib || (ribWorkData && ribWorkData.branch && ribWorkData.branch.id) || (ribs[0] && ribs[0].id) || ''
      const rib = ribs.find((r) => r.id === ribId)
      const moduleId = opts.module || (rib && rib.module) || selectedModule || (spine[0] && spine[0].id) || ''
      if (!moduleId || !ribId) return null

      const myId = getWorkbenchId()
      const activeSession = () => {
        try {
          return typeof hostService?.currentSession === 'function' ? hostService.currentSession() : ''
        } catch {
          return ''
        }
      }
      const ownsActiveSession = (sessionId) => {
        if (!sessionId || activeSession() !== sessionId) return false
        const owner = hostService?.state?.sessionBindings?.[sessionId]
        if (owner !== undefined && owner !== null && owner !== '' && owner !== myId) return false
        try {
          return owner === myId ||
            (typeof hostService?.ownsSession === 'function' && hostService.ownsSession(sessionId))
        } catch {
          return false
        }
      }
      const currentSession = activeSession()
      const curSession = currentSession

      // 快速前置构造 prompt（确保点击后 0ms 立即注入输入框）
      const modObj = spine.find((m) => m.id === moduleId) || {}
      const modName = modObj.name || moduleId
      const ribObj = rib || (ribWorkData && ribWorkData.branch) || {}
      const ribName = ribObj.name || ribId
      const brief = (ribWorkData && ribWorkData.brief) || ribObj.brief || ''
      const ctxText = (ribWorkData && ribWorkData.context) || ''
      const projTitle = (fishbone && fishbone.head && fishbone.head.title) || '科研项目'

      let fallbackPrompt = [
        `【科研分支上下文已挂载】`,
        `项目：${projTitle}`,
        `当前阶段主支：${modName} [${moduleId}]`,
        `当前探索分支：${ribName} [${ribId}]`,
        brief ? `任务目标简报：\n${brief}` : '',
        ctxText ? `\n--- 上下文档案核心快照 (CONTEXT.md) ---\n${ctxText}` : '',
        `\n请依据上述已挂载的研究上下文与输入产物，开始推进该分支的分析任务。`,
      ].filter(Boolean).join('\n')

      const applyToComposer = (text) => {
        if (!ownsActiveSession(curSession)) return false
        return injectTextToComposer(text, curSession)
      }

      /**
       * Web 槽位路径：没有 hostService 的「当前会话」概念，
       * 直接投递给**该节点自己的独立会话**（动作入口会话优先，否则该分支节点会话）。
       * 绝不改投到别的会话，避免把分支上下文串进别的研究对话。
       */
      if (!hostService) {
        const bridge = injected && injected.sessionBridge ? injected.sessionBridge : null
        // 「注入上下文」的目标是**当前分支节点会话**；动作入口会话是讨论入口，
        // 不能把分支上下文灌进里面（那会把两段对话混在一起）。
        const targetKey = moduleId && ribId ? `branch:${moduleId}/${ribId}` : sessionFocus
        if (!bridge || typeof bridge.promptSession !== 'function' || !targetKey) {
          setToast('宿主未提供原生会话能力；请在该分支自己的会话里手动粘贴上下文')
          return false
        }
        let bound = ''
        try {
          const got = await postRibOp({ project: rootPath, op: 'session-get', key: targetKey })
          bound = got && got.ok && typeof got.sessionId === 'string' ? got.sessionId : ''
        } catch {
          bound = ''
        }
        if (!bound) {
          setToast('该节点还没有自己的独立会话；先点开该节点（会自动建会话）再注入上下文')
          return false
        }
        const ok =
          typeof bridge.setSessionDraft === 'function'
            ? bridge.setSessionDraft(bound, fallbackPrompt)
            : false
        if (ok) setToast(`已将 [${ribId} · ${ribName}] 上下文预填到该节点会话输入框（未发送，按回车才开始）`)
        else setToast('宿主未能预填输入框；请在该节点会话里手动粘贴上下文')
        return ok
      }

      if (!ownsActiveSession(currentSession)) {
        setToast('当前会话未绑定到本工作台；为避免串入其他对话，未注入分支上下文，请先绑定目标会话')
        return false
      }

      // 立即在前端注入预备 prompt；每次写入都重新确认目标仍是当前会话。
      const injected = applyToComposer(fallbackPrompt)
      if (!injected) {
        setToast('目标会话已切换或未确认，未注入分支上下文；请先回到已绑定会话后重试')
        return false
      }

      // 后台异步请求后端生成更完整的上下文并同步工作区文件
      if (rootPath) {
        postMountContext(rootPath, moduleId, ribId)
          .then((res) => {
            if (res && res.ok && res.promptDraft) {
              applyToComposer(res.promptDraft)
            }
          })
          .catch(() => {})
      }

      if (!opts.auto) {
        setToast(`已将 [${ribId} · ${ribName}] 上下文注入会话框`)
      }
      return true
    }, [rootPath, selectedRib, selectedModule, fishbone, ribWorkData, hostService, injected, sessionFocus])

    /**
     * 对话选区或消息一键自动创建分支（无需复杂弹窗，全自动推导模块、序号并创建）。
     */
    const autoSproutFromMessage = React.useCallback(async (rawText, opts = {}) => {
      const ribs = fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []
      const spineList = fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : []
      const excerpt = String(rawText || '').trim()
      if (!excerpt) return

      // 当前激活父分支与主支
      const parentId = opts.fromRib || selectedRib || (ribs[0] && ribs[0].id) || ''
      const parentRib = ribs.find((r) => r.id === parentId)
      const moduleId = (parentRib && parentRib.module) || opts.module || selectedModule || (spineList[0] && spineList[0].id) || 'M10'
      const mod = spineList.find((m) => m.id === moduleId)
      const moduleName = mod ? (mod.name || mod.id) : moduleId

      // 自动提取名称
      let autoName = excerpt.replace(/^[#\s*`>-]+/, '').split(/[\n。！？!?]/)[0].trim()
      if (!autoName) autoName = '对话分叉探索'

      // 自动生成下一个合规分支 ID（如 B40-04）
      const newId = generateNextBranchId(moduleId, parentId, ribs)

      setBusy('sprout')
      setError('')
      setMsgSprout(null)
      try {
        const payload = await postAction({
          action: 'sprout',
          project: rootPath,
          module: moduleId,
          id: newId,
          name: autoName,
          prompt: `基于会话上下文自动分叉探索：\n"${excerpt}"`,
          from: parentId || undefined,
          mode: 'spike',
        })
        if (!payload || payload.ok === false || !payload.run) {
          setError(hostMessage(payload) || '自动建分支失败')
          return
        }
        setRun(payload.run)
        const finished = await settleRun(payload.run.id, (tick) => {
          if (alive.current) setRun(tick)
        })
        if (finished && finished.status === 'succeeded') {
          // 关联会话消息锚点
          await postRibOp({
            project: rootPath,
            op: 'anchor',
            ribId: newId,
            origin: {
              kind: 'message',
              anchor: {
                messageExcerpt: excerpt,
                createdAt: new Date().toISOString(),
              },
            },
          })
          pushUndo(`创建分支 ${newId}`, { op: 'delete', ribId: newId })
          setToast(`🌱 已自动创建新分支 [${newId} · ${autoName}]`)
          setSelectedRib(newId)
          setSelectedModule(moduleId)
          await loadFishbone(rootPath)
          const workPayload = await fetchBranchWork(rootPath, moduleId, newId)
          if (alive.current && workPayload && workPayload.ok) {
            setRibWorkData(workPayload)
          }
          // v3.18：新分支 → 切到它自己的独立会话，并按继承链注入上下文
          // （不能 mountContextToSession 写进「当前」会话，那会把分支内容混进别的对话）
          openSessionForNode(`branch:${moduleId}/${newId}`, {
            label: `分支 ${autoName || newId}`,
            contextText: buildBranchContextText(moduleId, newId, autoName),
          })
        } else {
          setError(hostMessage(finished) || '创建分支未成功')
        }
      } catch (err) {
        if (alive.current) setError(networkMessage(err))
      } finally {
        if (alive.current) setBusy('')
      }
    }, [fishbone, selectedRib, selectedModule, rootPath, mountContextToSession])

    /**
     * 在 DSH 侧边栏编辑器里打开项目内文件/目录。
     *
     * 说明：DSH 的 `sidebar_open` 是面向模型的工具（要求发起方是 agent），
     * Web 面板没有直接调用它的入口。宿主若开放了面板直开能力，
     * POST /open-sidebar 会真的打开；否则返回 501 + 已解析的绝对路径，
     * 这里如实告诉用户「让模型用 sidebar_open 打开这个路径」，
     * 而不是弹个小窗假装成功。
     */
    /** 给同伴分支投递消息（v3.2）：POST /run {action:'message'} → dag message。 */
    const sendRibMessage = async (target, text) => {
      const to = String((target && target.id) || '').trim()
      const from = String((sessionView && sessionView.branch) || '').trim()
      const toModule = String((target && target.module) || (sessionView && sessionView.module) || selectedModule || '').trim()
      const body = String(text || '').trim()
      if (!to || !from || !body) return
      const result = await execute({ action: 'message', to, from, text: body })
      if (result && result.ok) {
        // 同伴通讯 = 与目标分支自己的智能体对话：已建会话才投递，绝不改投别的会话。
        const delivered = toModule
          ? await promptBoundNodeSession(
              `branch:${toModule}/${to}`,
              `【来自分支 ${from} 的同伴消息】\n${body}`,
            )
          : false
        setRibMessage(null)
        setToast(delivered ? `已投递消息到 ${to}，并送达该分支自己的独立智能体` : `已投递消息到 ${to}（该分支独立会话尚未创建）`)
        const current = sessionView
        if (current && current.branch === from) {
          const updated = await fetchBranchWork(rootPath, current.module, current.branch)
          if (alive.current && updated && updated.ok) {
            setSessionView({ module: current.module, branch: current.branch, data: updated, error: '' })
          }
        }
      }
    }

    /** 打开同伴分支的工作区（分支之间互相查看）。 */
    const openSiblingRib = (row) => {
      if (!row || !row.id) return
      const siblings = sessionView && sessionView.data && Array.isArray(sessionView.data.siblings)
        ? sessionView.data.siblings
        : []
      const known = siblings.find((item) => item && item.id === row.id)
      if (!known) return
      openBranchWorkModal({ module: sessionView.module, branch: known.id })
    }

    /** 清除分支上下文档案（v3.2）：POST /run {action:'context', clear:true}。 */
    const clearRibContext = async (branchId) => {
      const id = String(branchId || (sessionView && sessionView.branch) || '').trim()
      if (!id) return
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const ok = window.confirm(
          `确定清除分支 ${id} 的上下文档案（CONTEXT.md）吗？\n\n` +
            '会保留一份 CONTEXT.md.bak 备份，随时可以用 `dag context` 重新补建。',
        )
        if (!ok) return
      }
      const result = await execute({ action: 'context', clear: true, branch: id })
      if (result && result.ok) {
        setToast(`已清除 ${id} 的上下文档案（留有 .bak 备份）`)
        const current = sessionView
        if (current && current.branch === id) {
          const updated = await fetchBranchWork(rootPath, current.module, current.branch)
          if (alive.current && updated && updated.ok) {
            setSessionView({ module: current.module, branch: current.branch, data: updated, error: '' })
          }
        }
      }
    }

    /**
     * 补建分支的 CONTEXT.md（v3.1）。
     * 旧分支创建于上下文档案机制之前，打开后智能体看不到主支脉络；
     * 这里通过 POST /run {action:'context', branch} 触发 `dag context --branch`。
     */
    const buildContext = async (branchId) => {
      const id = String(branchId || '').trim()
      if (!id) return
      const result = await execute({ action: 'context', branch: id })
      if (result && result.ok) {
        setToast(`已补建 ${id} 的 CONTEXT.md`)
        const current = sessionView
        if (current && current.branch === id) {
          const updated = await fetchBranchWork(rootPath, current.module, current.branch)
          if (alive.current && updated && updated.ok) {
            setSessionView({ module: current.module, branch: current.branch, data: updated, error: '' })
          }
        }
        await loadFishbone(rootPath)
      }
    }

    const openSidebar = async (relPath) => {
      const target = String(relPath || '').trim()
      if (!target) return
      try {
        const payload = await postOpenSidebar(rootPath, target)
        if (payload && payload.ok) {
          setToast('已在 DSH 侧边栏打开')
          return
        }
        const code = payload && payload.code ? payload.code : ''
        if (code === 'E_SIDEBAR_UNAVAILABLE') {
          const abs = payload && payload.path ? payload.path : ''
          setToast(`当前宿主不支持面板直开侧边栏。可让模型执行：sidebar_open("${abs}")`)
          setSidebarHint({ path: abs, rel: target })
          return
        }
        setToast(hostMessage(payload) || '在侧边栏打开失败')
      } catch (problem) {
        setToast(networkMessage(problem))
      }
    }

    const openExternal = async (relPath) => {
      const target = String(relPath || '').trim()
      if (!target) return
      try {
        const payload = await postOpenExternal(rootPath, target)
        if (payload && payload.ok) {
          setToast('已在系统文件管理器中定位')
        } else {
          setToast(hostMessage(payload) || '定位文件失败')
        }
      } catch (err) {
        setToast(networkMessage(err))
      }
    }

    /* ----------------------------------------------------- 项目加载/配置 */

    const loadProject = async (target) => {
      const root = String(target === undefined || target === null ? projectInput : target).trim()
      if (!root) {
        setError('请先填写 DAG 项目的绝对路径')
        return
      }
      switchProjectContext(root)
      setProjectInput(root)
      setContentDetail(null)
      await refreshStateAndData(root)
    }

    const loadExample = async (example) => {
      const target = String(example || (health && health.example) || '').trim()
      if (!target) {
        setError('宿主未提供示例项目路径（research-dag/examples/early-phosphate 不存在）')
        return
      }
      switchProjectContext(target)
      setProjectInput(target)
      setContentDetail(null)
      await refreshStateAndData(target)
    }

    const saveProjectConfig = async (target) => {
      const root = String(target === undefined || target === null ? rootPath : target).trim()
      if (!root) {
        setError('请先填写项目绝对路径，再保存配置')
        return
      }
      switchProjectContext(root)
      const requestId = configRequestGate.current.begin()
      const isCurrent = () => alive.current && configRequestGate.current.isCurrent(requestId) && sameProjectRoot(currentRootRef.current, root)
      setBusy('config')
      setError('')
      try {
        const payload = await saveConfig(root)
        if (!isCurrent()) return
        if (payload && payload.ok) {
          setConfig(payload.config && typeof payload.config === 'object' ? payload.config : { version: 1, projectRoot: root })
          await refreshStateAndData(root)
        } else {
          setError(hostMessage(payload) || '保存配置失败')
        }
      } catch (problem) {
        if (isCurrent()) setError(networkMessage(problem))
      } finally {
        if (isCurrent()) setBusy('')
      }
    }

    // 同步项目登记簿
    React.useEffect(() => {
      if (project && project.root && project.exists !== false && project.isDag !== false) {
        const root = String(project.root).trim()
        // 关键防护 1：若已被移入回收站，严禁将其自动加回登记簿
        const inTrash = projectsTrash.some((tp) => tp && sameProjectRoot(tp.root, root))
        if (inTrash) return

        setProjectsRegistry((prev) => {
          const existing = prev.filter((p) => !sameProjectRoot(p && p.root, root))
          const totalRibsCount = (project.branches && project.branches.length) || (fishbone && fishbone.totals && fishbone.totals.ribs) || 13
          const acceptedRibsCount = (project.accepted && project.accepted.length) || (fishbone && fishbone.totals && fishbone.totals.accepted) || 8
          const completion = totalRibsCount > 0 ? Math.round((acceptedRibsCount / totalRibsCount) * 100) : 62
          const item = {
            id: project.id || 'dag-project',
            title: project.title || project.id || '未命名研究项目',
            goal: project.goal || '',
            root: project.root,
            phase: project.phase || 'analysis',
            modulesCount: (project.modules && project.modules.length) || 6,
            ribsCount: (project.branches && project.branches.length) || (fishbone && fishbone.ribs && fishbone.ribs.length) || 13,
            acceptedCount: (project.accepted && project.accepted.length) || (fishbone && fishbone.totals && fishbone.totals.accepted) || 8,
            attentionCount: (project.blockers && project.blockers.length) || 0,
            completion,
            lastOpenedAt: new Date().toISOString(),
          }
          const next = [item, ...existing]
          try {
            if (typeof localStorage !== 'undefined') localStorage.setItem('rdw_projects_registry', JSON.stringify(next))
          } catch {}
          return next
        })
      }
    }, [project, fishbone, projectsTrash])

    React.useEffect(() => {
      if (health && health.example) {
        setProjectsRegistry((prev) => {
          if (prev.length > 0) return prev
          const exampleItem = {
            id: 'early-phosphate',
            title: '重症低磷血症患者早期补磷的 target trial emulation',
            goal: '在成人 ICU 低磷血症患者中评估入 ICU 24 小时内启动静脉补磷对 30 天全因死亡的影响',
            root: health.example,
            phase: 'analysis',
            modulesCount: 6,
            ribsCount: 13,
            acceptedCount: 8,
            attentionCount: 1,
            completion: 62,
            lastOpenedAt: new Date().toISOString(),
          }
          return [exampleItem]
        })
      }
    }, [health])

    const openProjectFromHub = async (targetRoot) => {
      const root = String(targetRoot || '').trim()
      if (!root) return
      switchProjectContext(root)
      const contextVersion = projectContextVersion.current
      setProjectInput(root)
      setContentDetail(null)
      setSessionView(null)
      await refreshStateAndData(root)
      if (!alive.current || projectContextVersion.current !== contextVersion || !sameProjectRoot(currentRootRef.current, root)) return
      setView('fishbone')
      setToast(`已加载项目：${root}`)
    }

    /** 点击课题卡片右上角 X：打开防误触确认弹窗 */
    const requestRemoveProject = (proj) => {
      if (!proj) return
      setProjectDeleteDialog(proj)
    }

    /** 用户在确认弹窗点击“移入回收站” */
    const confirmRemoveProject = async (proj) => {
      if (!proj) return
      const targetProj = Object.assign({}, proj, {
        deletedAt: new Date().toISOString(),
      })
      // 1. 存入回收站
      setProjectsTrash((prev) => {
        const filtered = prev.filter((p) => !sameProjectRoot(p && p.root, targetProj.root))
        const next = [targetProj, ...filtered]
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem('rdw_projects_trash', JSON.stringify(next))
        } catch {}
        return next
      })
      // 2. 从活跃登记簿移除
      setProjectsRegistry((prev) => {
        const next = prev.filter((p) => !sameProjectRoot(p && p.root, targetProj.root))
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem('rdw_projects_registry', JSON.stringify(next))
        } catch {}
        return next
      })
      // 3. 若当前活跃项目就是被移除的项目，卸载上下文并清除持久化默认路径
      const removingActiveProject = sameProjectRoot(rootPath, targetProj.root)
      if (removingActiveProject) {
        resetGoalEditorContext()
        setProjectInput('')
        setServer(null)
        setConfig(null)
        setFishbone(null)
        setResults(null)
        setContent(null)
        setLeaderLog(null)
        setContentDetail(null)
        setSessionView(null)
        setSelectedModule(null)
        setSelectedRib(null)
        setView('hub')
      }
      setProjectDeleteDialog(null)
      setToast(`已将「${targetProj.title || targetProj.id}」移入回收站（可随时在左侧回收站还原）`)
      if (removingActiveProject) {
        try {
          const payload = await saveConfig('')
          if (alive.current && (!payload || !payload.ok)) {
            setError(`${hostMessage(payload) || '清除默认项目配置失败'}；重新打开工作台时可能再次加载该项目`)
          }
        } catch (problem) {
          if (alive.current) setError(`${networkMessage(problem)}；重新打开工作台时可能再次加载该项目`)
        }
      }
    }

    /** 从回收站还原课题 */
    const restoreProjectFromTrash = (proj) => {
      if (!proj) return
      // 1. 从回收站移除
      setProjectsTrash((prev) => {
        const next = prev.filter((p) => !sameProjectRoot(p && p.root, proj.root))
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem('rdw_projects_trash', JSON.stringify(next))
        } catch {}
        return next
      })
      // 2. 加回活跃登记簿
      setProjectsRegistry((prev) => {
        const existing = prev.filter((p) => !sameProjectRoot(p && p.root, proj.root))
        const restored = Object.assign({}, proj)
        delete restored.deletedAt
        const next = [restored, ...existing]
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem('rdw_projects_registry', JSON.stringify(next))
        } catch {}
        return next
      })
      setHubCategoryFilter('all')
      setToast(`已从回收站还原课题「${proj.title || proj.id}」`)
    }

    /** 点击彻底清除：打开确认弹窗 */
    const requestPurgeProject = (proj) => {
      if (!proj) return
      setProjectPurgeDialog(proj)
    }

    /** 确认彻底清除记录 */
    const confirmPurgeProject = (proj) => {
      if (!proj) return
      setProjectsTrash((prev) => {
        const next = prev.filter((p) => !sameProjectRoot(p && p.root, proj.root))
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem('rdw_projects_trash', JSON.stringify(next))
        } catch {}
        return next
      })
      setProjectPurgeDialog(null)
      setToast(`已彻底清除「${proj.title || proj.id}」（本地文件完整保留）`)
    }

    const removeProjectFromRegistry = requestRemoveProject

    const importProjectSubmit = async (targetRoot) => {
      const root = String(targetRoot || '').trim()
      if (!root) return
      setImportDialog(null)
      await openProjectFromHub(root)
    }

    const crossProjectSharedItems = React.useMemo(() => {
      const list = []
      if (project && Array.isArray(project.accepted)) {
        for (const item of project.accepted) {
          list.push({
            project: project.id || '当前课题',
            title: item.stream || '已沉淀成果',
            summary: item.path || '',
            at: item.acceptedAt || '已沉淀',
          })
        }
      }
      if (content && content.network && Array.isArray(content.network.projects)) {
        for (const netP of content.network.projects) {
          if (Array.isArray(netP.results)) {
            for (const r of netP.results) {
              list.push({
                project: netP.projectId || '网络课题',
                title: r.stream,
                summary: r.summary || r.path,
                at: r.acceptedAt || '',
              })
            }
          }
          if (Array.isArray(netP.ideas)) {
            for (const idea of netP.ideas) {
              list.push({
                project: netP.projectId || '网络课题',
                title: `💡 想法 · ${idea.tag || '研究'}`,
                summary: idea.text,
                at: idea.at || '',
              })
            }
          }
        }
      }
      return list
    }, [project, content])

    /* ------------------------------------------------------- 旧视图动作 */

    const openActionDialog = (payload) => {
      const source = payload && typeof payload === 'object' ? payload : {}
      const action = source.action
      if (!action) return
      if (action === 'accept' || action === 'reject') {
        setReason('')
        setDialog({
          action,
          handoff: source.handoff,
          path: source.handoff,
          fileName: handoffName(source.handoff),
        })
        return
      }
      execute(source)
    }

    const cancelDialog = () => {
      setDialog(null)
      setReason('')
    }

    const confirmDialog = async () => {
      const pendingDialog = dialog
      const trimmed = String(reason || '').trim()
      if (!pendingDialog || !trimmed) return
      const payload = { action: pendingDialog.action, handoff: pendingDialog.handoff, reason: trimmed }
      payload.by = pendingDialog.action === 'accept' ? 'main' : 'main'
      setDialog(null)
      setReason('')
      await execute(payload)
    }

    const openDetail = async (pathValue) => {
      const relative = String(pathValue === undefined || pathValue === null ? '' : pathValue).trim()
      if (!relative) return
      setDetail({ path: relative, loading: true, data: null, error: '' })
      try {
        const payload = await fetchHandoff(rootPath, relative)
        if (!alive.current) return
        if (payload && payload.ok) {
          setDetail({ path: relative, loading: false, data: payload, error: '' })
        } else {
          setDetail({ path: relative, loading: false, data: null, error: hostMessage(payload) || '读取交接详情失败' })
        }
      } catch (problem) {
        if (alive.current) setDetail({ path: relative, loading: false, data: null, error: networkMessage(problem) })
      }
    }

    const closeDetail = () => setDetail(null)

    const submitStateForm = async () => {
      const form = stateForm && typeof stateForm === 'object' ? stateForm : {}
      const phase = String(form.phase || '').trim()
      const next = String(form.next || '').trim()
      const blocker = String(form.blocker || '').trim()
      if (!phase && !next && !blocker) {
        setError('项目状态设置至少需要一项：阶段 / 下一步 / 阻塞')
        return
      }
      const payload = { action: 'state-set' }
      if (phase) payload.phase = phase
      if (next) payload.next = next
      if (blocker) payload.blocker = blocker
      await execute(payload)
      if (alive.current) setStateForm({ phase: '', next: '', blocker: '' })
    }

    /* ------------------------------------------------------------ 创建流 */

    /**
     * 选择项目根文件夹：供新建项目弹窗中的「📁 选择文件夹」按钮调用。
     * 1. 优先调用宿主桌面 uiWorkspace.pickDirectory()；
     * 2. Electron window.electron.invoke('directory-picker:open')；
     * 3. DOM 动态 input[webkitdirectory] 兜底。
     */
    const pickProjectFolder = React.useCallback(async () => {
      try {
        const uiWorkspace =
          (hostService && hostService.ctx && typeof hostService.ctx.get === 'function'
            ? hostService.ctx.get('uiWorkspace')
            : null) ||
          (hostService && hostService.ctx && hostService.ctx.uiWorkspace)
        if (uiWorkspace && typeof uiWorkspace.pickDirectory === 'function') {
          const picked = await uiWorkspace.pickDirectory()
          if (picked && typeof picked === 'string' && picked.trim()) return picked.trim()
        }
      } catch {}
      try {
        if (typeof window !== 'undefined' && window.electron && typeof window.electron.invoke === 'function') {
          const picked = await window.electron.invoke('directory-picker:open')
          if (picked && typeof picked === 'string' && picked.trim()) return picked.trim()
        }
      } catch {}
      return new Promise((resolve) => {
        if (typeof document === 'undefined') return resolve('')
        const input = document.createElement('input')
        input.type = 'file'
        input.webkitdirectory = true
        input.style.position = 'fixed'
        input.style.left = '-9999px'
        input.style.opacity = '0'
        input.onchange = () => {
          try {
            const files = input.files
            if (files && files.length > 0) {
              const f = files[0]
              if (f.path) {
                const folder = f.path.replace(/[/\\][^/\\]+$/, '')
                resolve(folder || f.path)
              } else {
                resolve(f.webkitRelativePath ? f.webkitRelativePath.split('/')[0] : '')
              }
            } else {
              resolve('')
            }
          } catch {
            resolve('')
          } finally {
            if (input.parentNode) input.parentNode.removeChild(input)
          }
        }
        input.oncancel = () => {
          resolve('')
          if (input.parentNode) input.parentNode.removeChild(input)
        }
        document.body.appendChild(input)
        input.click()
      })
    }, [hostService])

    const openCreate = (payload) => {
      const source = payload && typeof payload === 'object' ? payload : {}
      const kind = source.kind
      if (!CREATE_FIELD_SPECS[kind]) return
      const values = {}
      if (kind === 'module-add') values.id = suggestNextModuleId(getKnownModules())
      if (kind === 'branch-add') {
        values.module = source.module || ''
        values.id = suggestNextBranchId(values.module, getKnownBranches())
      }
      if (kind === 'handoff-new') values.branch = source.branch || ''
      setCreateDialog({ kind, values, error: '' })
    }

    const changeCreateField = (name, value) => {
      setCreateDialog((previous) => {
        if (!previous) return previous
        const values = Object.assign({}, previous.values, { [name]: value })
        if (name === 'root' && value && !values.id) {
          const trimmed = String(value).trim().replace(/[/\\]+$/, '')
          const base = trimmed.split(/[/\\]/).pop() || ''
          if (base && isValidNodeId(base)) {
            values.id = base
          }
        }
        return Object.assign({}, previous, { values, error: '' })
      })
    }

    const buildCreatePayload = (create) => {
      const kind = create && create.kind
      const values = create && create.values && typeof create.values === 'object' ? create.values : {}
      const text = (key) => String(values[key] === undefined || values[key] === null ? '' : values[key]).trim()

      if (kind === 'init') {
        const root = text('root')
        const id = text('id')
        const title = text('title')
        const goal = text('goal')
        if (!root) return { error: '项目根路径不能为空（必须是绝对路径，例如 D:\\papers\\my-project）' }
        if (!isAbsoluteProjectPath(root)) return { error: '项目根路径必须是绝对路径（例如 D:\\papers\\my-project 或 /home/me/project）' }
        if (!id) return { error: '项目 id 不能为空（任意唯一名称即可，不需要编号）' }
        if (!isValidNodeId(id)) return { error: '项目 id 只能包含字母、数字、点、下划线、连字符，且以字母或数字开头（1–64 字）' }
        if (!title) return { error: '项目标题不能为空' }
        const body = { action: 'init', root, id, title }
        if (goal) body.goal = goal
        return { body }
      }

      if (kind === 'module-add') {
        const id = text('id')
        const name = text('name')
        const slug = text('slug')
        if (!id) return { error: '模块 id 不能为空（任意唯一名称即可，如 literature、pilot-a）' }
        if (!isValidNodeId(id)) return { error: '模块 id 只能包含字母、数字、点、下划线、连字符，且以字母或数字开头（1–64 字）' }
        if (!name) return { error: '模块显示名不能为空' }
        const duplicate = getKnownModules().some((module) => String(module.id).toLowerCase() === id.toLowerCase())
        if (duplicate) return { error: `主支 id「${id}」已存在；建议使用 ${suggestNextModuleId(getKnownModules())}` }
        if (!isValidSlug(slug)) return { error: 'slug 只能包含字母、数字、点、下划线、连字符（≤40 字）' }
        const body = { action: 'module-add', id, name }
        if (slug) body.slug = slug
        return { body }
      }

      if (kind === 'branch-add') {
        const module = text('module')
        const id = text('id')
        const name = text('name')
        const slug = text('slug')
        if (!module) return { error: '缺少所属模块' }
        if (!id) return { error: '分支 id 不能为空（任意唯一名称即可，如 pilot-a）' }
        if (!isValidNodeId(id)) return { error: '分支 id 只能包含字母、数字、点、下划线、连字符，且以字母或数字开头（1–64 字）' }
        if (!name) return { error: '分支显示名不能为空' }
        const duplicate = getKnownBranches().some((branch) => String(branch.id).toLowerCase() === id.toLowerCase())
        if (duplicate) return { error: `分支 id「${id}」已存在；建议使用 ${suggestNextBranchId(module, getKnownBranches())}` }
        if (!isValidSlug(slug)) return { error: 'slug 只能包含字母、数字、点、下划线、连字符（≤40 字）' }
        const body = { action: 'branch-add', module, id, name }
        if (slug) body.slug = slug
        return { body }
      }

      if (kind === 'handoff-new') {
        const branch = text('branch')
        const stream = text('stream')
        const slug = text('slug')
        if (!branch) return { error: '缺少所属分支' }
        if (!isValidStream(stream)) return { error: 'stream 只能包含小写字母、数字、连字符，且以字母或数字开头' }
        if (!isValidSlug(slug)) return { error: '文件名标签只能包含字母、数字、点、下划线、连字符（≤40 字）' }
        const body = { action: 'handoff-new', branch }
        if (stream) body.stream = stream
        if (slug) body.slug = slug
        return { body }
      }

      return { error: '未知的创建类型' }
    }

    const activateNewProject = (details) => {
      const root = String(details && details.root || '').trim()
      if (!root) return
      const created = {
        id: details.id,
        title: details.title,
        goal: details.goal || '',
        root,
        exists: true,
        isDag: true,
        branches: [],
        accepted: [],
        modules: [],
        pending_decisions: [],
        blockers: [],
      }
      const item = {
        id: created.id,
        title: created.title || created.id,
        goal: created.goal,
        root,
        phase: 'analysis',
        modulesCount: 0,
        ribsCount: 0,
        acceptedCount: 0,
        attentionCount: 0,
        completion: 0,
        lastOpenedAt: new Date().toISOString(),
      }
      setProjectsTrash((previous) => {
        const next = previous.filter((projectItem) => !sameProjectRoot(projectItem && projectItem.root, root))
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem('rdw_projects_trash', JSON.stringify(next))
        } catch {}
        return next
      })
      setProjectsRegistry((previous) => {
        const next = [item, ...previous.filter((projectItem) => !sameProjectRoot(projectItem && projectItem.root, root))]
        try {
          if (typeof localStorage !== 'undefined') localStorage.setItem('rdw_projects_registry', JSON.stringify(next))
        } catch {}
        return next
      })
      switchProjectContext(root)
      setProjectInput(root)
      setServer({ ok: true, project: created })
      setContent(null)
      setResults(null)
      setFishbone(null)
      setLeaderLog(null)
      setContentDetail(null)
      setSessionView(null)
      setSelectedModule(null)
      setSelectedRib(null)
      setError('')
      setView('content')
    }

    const persistNewProject = async (root) => {
      try {
        const payload = await saveConfig(root)
        if (!alive.current) return ''
        if (payload && payload.ok) {
          setConfig(payload.config && typeof payload.config === 'object' ? payload.config : { version: 1, projectRoot: root })
          return ''
        }
        const message = hostMessage(payload) || '新项目已创建，但保存配置失败'
        setError(message)
        return message
      } catch (problem) {
        const message = networkMessage(problem)
        if (alive.current) setError(message)
        return message
      }
    }

    const submitCreate = async () => {
      const current = createDialog
      if (!current) return
      const kind = current.kind
      const built = buildCreatePayload(current)
      if (built.error) {
        const values = Object.assign({}, current.values || {})
        let error = built.error
        if (kind === 'module-add' && /已存在|重复/u.test(error)) {
          values.id = suggestNextModuleId(getKnownModules())
          error += `；已建议改用 ${values.id}`
        } else if (kind === 'branch-add' && /已存在|重复/u.test(error)) {
          values.id = suggestNextBranchId(values.module, getKnownBranches())
          error += `；已建议改用 ${values.id}`
        }
        setCreateDialog(Object.assign({}, current, { values, error }))
        return
      }
      const body = built.body
      setCreateDialog((previous) => previous ? Object.assign({}, previous, { error: '' }) : previous)
      const result = await execute(body, kind === 'init' ? { skipRefresh: true } : undefined)
      if (!alive.current) return
      if (!result || !result.ok) {
        setCreateDialog((previous) => {
          if (!previous) return previous
          const values = Object.assign({}, previous.values || {})
          const message = (result && result.message) || (result && result.run && (hostMessage(result.run) || result.run.stdout)) || '创建未完成；表单已保留，请修正后重试'
          const duplicate = /DAG-E007|已存在|重复/u.test(message)
          if (duplicate && kind === 'module-add') values.id = suggestNextModuleId(getKnownModules())
          if (duplicate && kind === 'branch-add') values.id = suggestNextBranchId(values.module, getKnownBranches())
          const error = duplicate && values.id ? `${message}；已建议改用 ${values.id}` : message
          return Object.assign({}, previous, { values, error })
        })
        return
      }
      setCreateDialog(null)
      if (kind === 'init') {
        const root = String(body.root || '').trim()
        activateNewProject(body)
        const configError = await persistNewProject(root)
        try {
          await refreshStateAndData(root)
        } catch (problem) {
          if (alive.current) setError(networkMessage(problem))
        }
        if (alive.current) {
          if (configError) setError(configError)
          setView('content')
        }
        return
      }
      if (kind === 'module-add' || kind === 'branch-add') {
        setEngTab('dag')
        setView('engineering')
        return
      }
      if (kind === 'handoff-new') {
        setEngTab('handoffs')
        setView('engineering')
      }
    }

    const toggleResultExpanded = (pathValue) => {
      const key = String(pathValue === undefined || pathValue === null ? '' : pathValue)
      if (!key) return
      setExpandedResults((previous) => Object.assign({}, previous, { [key]: !previous[key] }))
    }
    const toggleResultLimitations = (pathValue) => {
      const key = String(pathValue === undefined || pathValue === null ? '' : pathValue)
      if (!key) return
      setExpandedLimitations((previous) => Object.assign({}, previous, { [key]: !previous[key] }))
    }
    const toggleNetworkProject = (projectIdValue) => {
      const key = String(projectIdValue === undefined || projectIdValue === null ? '' : projectIdValue)
      if (!key) return
      setExpandedProjects((previous) => Object.assign({}, previous, { [key]: !previous[key] }))
    }

    const refreshContent = async () => {
      setBusy('content')
      setError('')
      try {
        await loadContent(rootPath)
        await loadRuns()
      } finally {
        if (alive.current) setBusy('')
      }
    }

    const unsubmitHandoff = async (pathValue) => {
      const target = String(pathValue || '').trim()
      if (!target) return
      setBusy('unsubmit')
      setError('')
      try {
        const payload = await postAction({ action: 'unsubmit', handoff: target, project: rootPath })
        if (!payload || payload.ok === false || !payload.run) {
          setError(hostMessage(payload) || '撤回失败')
          return
        }
        setRun(payload.run)
        const finished = await settleRun(payload.run.id, (r) => {
          if (alive.current) setRun(r)
        })
        if (finished && finished.status === 'succeeded') {
          setToast('已撤回至草稿状态（DRAFT），正文已解冻')
          await Promise.all([loadState(rootPath), loadContent(rootPath)])
        } else {
          setError(hostMessage(finished) || '撤回未成功')
        }
      } catch (err) {
        if (alive.current) setError(networkMessage(err))
      } finally {
        if (alive.current) setBusy('')
      }
    }

    /* ------------------------------------------------------- 项目流程主线动作 */

    /**
     * v3.25：自适应找出「新建会话」的真实 API。
     *
     * 背景（真实故障链）：
     *   - 插件里曾写死 newSession / ensureSession 的**错误调用形态**（参数/时机不对），
     *     导致「点分支永远是同一个对话」或「弹 Select Workspace Directory」；
     *     （宿主客户端 bundle 方法名被压缩，静态搜不到），于是「点分支永远是同一个对话」；
     *   - 而某些调用会让宿主索要工作区目录，弹出 Select Workspace Directory。
     *
     * 做法：运行时在 hostService 自身与 Cordis 服务里，找出**看起来能建会话**的方法
     * （名字含 create/new/open/spawn/start/ensure + session/chat/conversation），
     * 逐个试调用，只有「返回了新的会话 id 且不等于当前会话」才算成功，并把成功的
     * 「服务.方法」缓存下来。找不到就返回 null，调用方退回复用当前对话（不弹框）。
     */
    const sessionCreatorRef = React.useRef(null) // { target, method, viaArgs }

    const discoverSessionCreator = React.useCallback(() => {
      if (sessionCreatorRef.current) return sessionCreatorRef.current
      if (!hostService) return null
      const sources = []
      const pushSource = (label, obj) => {
        if (obj && (typeof obj === 'object' || typeof obj === 'function')) sources.push({ label, obj })
      }
      pushSource('hostService', hostService)
      try {
        const ctx = hostService.ctx
        if (ctx && typeof ctx.get === 'function') {
          // 只探「会话/对话」类服务：工作区服务的方法可能触发目录选择流程
          // （Select Workspace Directory），因此不纳入候选。
          for (const name of ['sessions', 'conversation', 'chat', 'desktopSessions', 'sessionManager']) {
            let svc = null
            try {
              svc = ctx.get(name)
            } catch {
              svc = null
            }
            pushSource(`ctx.get(${name})`, svc)
          }
        }
      } catch {
        /* ignore */
      }
      const NAME_RE = /(create|new|open|spawn|start|ensure|begin)/i
      const OBJ_RE = /(session|chat|conversation|thread)/i
      const found = []
      for (const { label, obj } of sources) {
        let keys = []
        try {
          keys = Object.keys(obj)
        } catch {
          keys = []
        }
        for (const key of keys) {
          if (typeof obj[key] !== 'function') continue
          if (!NAME_RE.test(key) || !OBJ_RE.test(key)) continue
          found.push({ target: obj, method: key, label })
        }
      }
      if (found.length === 0) return null
      // 记录下来，等第一次真正调用时验证（探测阶段不调用，避免副作用/弹框）
      sessionCreatorRef.current = found
      return found
    }, [hostService])

    /** 把候选 API 清单与一次探测结果落盘，供实现时按真实名字对接。 */
    const reportHostDiagnostics = React.useCallback(async () => {
      if (!hostService || !rootPath) return
      const describe = (label, obj) => {
        const out = { label, keys: [], functions: [] }
        try {
          out.keys = Object.keys(obj || {}).slice(0, 200)
          out.functions = out.keys.filter((k) => {
            try {
              return typeof obj[k] === 'function'
            } catch {
              return false
            }
          })
        } catch {
          /* ignore */
        }
        return out
      }
      const payload = { services: [], candidates: [] }
      try {
        payload.hostService = describe('hostService', hostService)
        const ctx = hostService.ctx
        if (ctx && typeof ctx.get === 'function') {
          for (const name of ['sessions', 'conversation', 'uiWorkspace', 'chat', 'workspace']) {
            let svc = null
            try {
              svc = ctx.get(name)
            } catch {
              svc = null
            }
            if (svc) payload.services.push(describe(name, svc))
          }
        }
        const found = discoverSessionCreator()
        payload.candidates = Array.isArray(found) ? found.map((f) => `${f.label}.${f.method}`) : []
        payload.currentSession = (() => {
          try {
            return (typeof hostService.currentSession === 'function' && hostService.currentSession()) || null
          } catch {
            return null
          }
        })()
      } catch (error) {
        payload.error = String(error && error.message)
      }
      try {
        await postRibOp({ project: rootPath, op: 'diag-write', payload })
      } catch {
        /* 诊断失败不影响使用 */
      }
    }, [hostService, rootPath, discoverSessionCreator])

    /**
     * 把**当前对话**绑定到某个节点（分支/主支/研究目标）。
     *
     * 这是「每个节点独立对话」的安全实现路径：宿主负责建对话（用户在右侧点新建，
     * 不会弹工作区目录选择框），插件只记录「这个节点 → 那个会话 id」的映射。
     * 绑定之后，再点该节点就会 `showSession` 切到它自己的那轮对话。
     */
    const bindCurrentSessionTo = async (key, label) => {
      const normalized = typeof key === 'string' ? key.trim() : ''
      if (!normalized) return
      if (!rootPath) {
        setToast('请先打开一个项目')
        return
      }
      let cur = ''
      try {
        cur = hostService && typeof hostService.currentSession === 'function'
          ? hostService.currentSession() || ''
          : ''
      } catch {
        cur = ''
      }
      if (!cur) {
        setToast('当前没有可绑定的对话：请先打开右侧对话区')
        return
      }
      try {
        const saved = await postRibOp({ project: rootPath, op: 'session-bind', key: normalized, sessionId: cur })
        if (saved && saved.ok === true && saved.key === normalized && saved.sessionId === cur) {
          setToast(`${label}：已绑定当前对话（之后再点它会切回这轮对话）`)
        } else {
          setToast(`${label}：绑定失败`)
        }
      } catch (problem) {
        setToast(`${label}：绑定失败（${networkMessage(problem)}）`)
      }
    }

    const getKnownModules = () => {
      const modules = [
        ...(Array.isArray(project && project.modules) ? project.modules : []),
        ...(Array.isArray(fishbone && fishbone.spine) ? fishbone.spine : []),
        ...(Array.isArray(fishbone && fishbone.hiddenSpine) ? fishbone.hiddenSpine : []),
      ]
      const byId = new Map()
      for (const module of modules) {
        if (module && module.id) byId.set(String(module.id).toLowerCase(), module)
      }
      return [...byId.values()]
    }

    const getKnownBranches = () => {
      const branches = [
        ...(Array.isArray(project && project.branches) ? project.branches : []),
        ...(Array.isArray(fishbone && fishbone.ribs) ? fishbone.ribs : []),
        ...(Array.isArray(fishbone && fishbone.hiddenRibs) ? fishbone.hiddenRibs : []),
      ]
      const byId = new Map()
      for (const branch of branches) {
        if (branch && branch.id) byId.set(String(branch.id).toLowerCase(), branch)
      }
      return [...byId.values()]
    }

    const openAddModuleDialog = () => {
      const knownModules = getKnownModules()
      setModuleDialog({ mode: 'add', id: suggestNextModuleId(knownModules), name: '', error: '' })
    }

    const restoreHiddenModules = async () => {
      const hidden = fishbone && Array.isArray(fishbone.hiddenSpine) ? fishbone.hiddenSpine : []
      if (!rootPath || hidden.length === 0) return null
      try {
        const restored = await postRibOp({ project: rootPath, op: 'module-show' })
        if (!restored || restored.ok !== true) {
          setToast(`恢复主支失败：${hostMessage(restored) || '宿主操作未成功'}`)
          return null
        }
        const refreshed = await loadFishbone(rootPath)
        setToast(`已恢复 ${restored.count || hidden.length} 个主支到项目流程视图`)
        return refreshed
      } catch (problem) {
        setToast(`恢复主支失败：${networkMessage(problem)}`)
        return null
      }
    }

    const openSproutDialog = async (moduleHint, fromRib) => {
      let modules = Array.isArray(fishbone && fishbone.spine) ? fishbone.spine : []
      if (modules.length === 0 && fishbone && Array.isArray(fishbone.hiddenSpine) && fishbone.hiddenSpine.length > 0) {
        const restored = await restoreHiddenModules()
        if (!restored || !Array.isArray(restored.spine) || restored.spine.length === 0) {
          setToast('项目已有主支但当前被收起；恢复失败，请先在项目流程左侧重试“全部恢复”')
          return
        }
        modules = restored.spine
      }
      // v3.14：项目还没有任何主支时，分支无处可挂——CLI 会报「模块不存在」。
      // 与其让用户撞一个看不懂的错误，不如直接把下一步说清楚并给出入口。
      if (modules.length === 0) {
        setToast('这个项目还没有主支：请先在左侧新增一个主支（研究阶段），分支要挂在主支下面')
        openAddModuleDialog()
        return
      }
      const actualModule = (selectedModule && selectedModule !== '__goal__') ? selectedModule : ''
      const preferred = (moduleHint && moduleHint !== '__goal__' ? moduleHint : '') || actualModule || (modules[0] && modules[0].id) || ''
      const suggestedBranchId = suggestNextBranchId(preferred, getKnownBranches())
      setSproutDialog({
        module: preferred,
        id: suggestedBranchId,
        name: '',
        prompt: '',
        mode: 'standard',
        noHandoff: false,
        // v3.2：空 = 从主支分；指定父分支 id = 从那根分支分
        from: fromRib ? String(fromRib) : '',
        error: '',
      })
    }

    const changeSproutField = (name, value) => {
      setSproutDialog((previous) => {
        if (!previous) return previous
        const next = Object.assign({}, previous, { [name]: value, error: '' })
        if (name === 'module') {
          const currentSuggestion = suggestNextBranchId(previous.module, getKnownBranches())
          if (!previous.id || previous.id === currentSuggestion) {
            next.id = suggestNextBranchId(value, getKnownBranches())
          }
        }
        return next
      })
    }

    const submitSprout = async () => {
      const current = sproutDialog
      if (!current) return
      const moduleId = String(current.module || '').trim()
      const branchId = String(current.id || '').trim()
      const name = String(current.name || '').trim() || branchId
      const prompt = String(current.prompt || '').trim()
      if (!moduleId) {
        setSproutDialog(
          Object.assign({}, current, {
            error: '请选择分支要挂载的主支（研究阶段）；若下拉是空的，说明项目还没有主支，先新增主支',
          }),
        )
        return
      }
      if (!branchId) {
        setSproutDialog(Object.assign({}, current, { error: '请填写分支 id（如 B10-01）' }))
        return
      }
      const knownBranches = getKnownBranches()
      if (knownBranches.some((branch) => String(branch.id || '').toLowerCase() === branchId.toLowerCase())) {
        const suggested = suggestNextBranchId(moduleId, knownBranches)
        const message = `分支 id「${branchId}」已在项目中使用；已建议改为 ${suggested}，请确认后重试`
        setSproutDialog(Object.assign({}, current, { id: suggested, error: message }))
        setToast(message)
        return
      }
      setSproutDialog((previous) => previous ? Object.assign({}, previous, { error: '' }) : previous)
      setBusy('sprout')
      setError('')
      try {
        const payload = await postAction({
          action: 'sprout',
          project: rootPath,
          module: moduleId,
          id: branchId,
          name,
          prompt,
          mode: current.mode === 'spike' ? 'spike' : 'standard',
          noHandoff: current.noHandoff === true,
          from: current.from ? String(current.from) : undefined,
        })
        if (!payload || payload.ok === false || !payload.run) {
          const message = hostMessage(payload) || '宿主未返回分支创建运行记录'
          const duplicate = /DAG-E007|已存在|重复/u.test(message)
          const suggested = duplicate ? suggestNextBranchId(moduleId, [...getKnownBranches(), { id: branchId }]) : branchId
          setSproutDialog(Object.assign({}, current, {
            id: suggested,
            error: duplicate ? `${message}；已建议改用 ${suggested}` : message,
          }))
          setToast(`创建分支失败：${message}`)
          return
        }
        setRun(payload.run)
        const finished = await settleRun(payload.run.id, (tick) => {
          if (alive.current) setRun(tick)
        })
        if (finished && finished.status === 'succeeded') {
          const fromRib = current.from ? `（从分支 ${current.from} 分出）` : '（从主支分出）'
          setSproutDialog(null)
          setToast(`已长出分支 ${branchId}${fromRib}，智能体可开工`)
          setSelectedRib(branchId)
          setSelectedModule(moduleId)
          await loadFishbone(rootPath)
          if (rootPath) {
            fetchBranchWork(rootPath, moduleId, branchId)
              .then((p) => {
                if (alive.current && p && p.ok) {
                  setRibWorkData(p)
                }
              })
              .catch(() => {})
          }
        } else {
          const latest = await loadFishbone(rootPath)
          const latestBranches = [
            ...getKnownBranches(),
            ...((latest && Array.isArray(latest.ribs)) ? latest.ribs : []),
          ]
          const message = finished && finished.status === 'running'
            ? '分支创建仍在运行，暂未确认结果；请先检查运行记录，不要重复提交相同 ID'
            : hostMessage(finished) || String(finished && finished.stdout || '').trim() || '创建分支未成功；项目状态已刷新'
          const branchAlreadyRegistered = latestBranches.some((branch) => String(branch && branch.id || '').toLowerCase() === branchId.toLowerCase())
          const duplicate = /DAG-E007|已存在|重复/u.test(message)
          const suggested = duplicate && !branchAlreadyRegistered
            ? suggestNextBranchId(moduleId, [...latestBranches, { id: branchId }])
            : branchId
          const error = branchAlreadyRegistered
            ? `分支 ${branchId} 已写入项目，但后续步骤未完整成功；已刷新列表，请先检查该分支与交接文件，不要重复创建。原始错误：${message}`
            : duplicate ? `${message}；已建议改用 ${suggested}` : message
          setSproutDialog(Object.assign({}, current, { id: suggested, error }))
          setToast(`创建分支未完整成功：${error}`)
        }
      } catch (problem) {
        if (alive.current) {
          const message = networkMessage(problem)
          setSproutDialog(Object.assign({}, current, { error: message }))
          setToast(`创建分支失败：${message}`)
        }
      } finally {
        if (alive.current) setBusy('')
      }
    }

    const openGraftDialog = (ribId, options = {}) => {
      const rib = (Array.isArray(fishbone && fishbone.ribs) ? fishbone.ribs : []).find((item) => item && item.id === ribId)
      if (!rib) return
      // chain=true 表示「逐级回连到主支」：本分支 → 父分支 → … → 主支成稿，每级先备份
      setGraftDialog({ rib, reason: '', error: '', chain: Boolean(options.chain), quality: null, qualityLoading: true })
      /**
       * 确认前先取该交接的质量卡（六维确定性检查）。
       * 取不到不影响回连——质量卡只是参考，不是门禁。
       */
      const targetRoot = rootPath
      const handoffPath = rib.dir ? `${rib.dir}/handoffs/HANDOFF-${rib.id}-v${rib.version || 1}.md` : ''
      if (!targetRoot || !handoffPath) {
        setGraftDialog((current) => (current ? { ...current, qualityLoading: false } : current))
        return
      }
      fetchHandoff(targetRoot, handoffPath)
        .then((payload) => {
          if (!alive.current) return
          setGraftDialog((current) => {
            if (!current || current.rib !== rib) return current
            return {
              ...current,
              qualityLoading: false,
              quality: payload && payload.ok && payload.quality ? payload.quality : null,
            }
          })
        })
        .catch(() => {
          if (!alive.current) return
          setGraftDialog((current) => (current && current.rib === rib ? { ...current, qualityLoading: false } : current))
        })
    }

    const submitGraft = async () => {
      const current = graftDialog
      if (!current || !current.rib) return
      const rib = current.rib
      const reason = String(current.reason || '').trim() || '成果满意，回连主支'
      if (!rib.stream) {
        setGraftDialog(Object.assign({}, current, { error: '这根分支还没有交接文件，先让智能体产出再回连' }))
        return
      }
      setGraftDialog(null)
      setBusy('graft')
      setError('')
      try {
        const handoffPath = rib.dir ? `${rib.dir}/handoffs/HANDOFF-${rib.id}-v${rib.version || 1}.md` : ''
        const payload = await postAction({
          action: 'graft',
          project: rootPath,
          handoff: handoffPath,
          reason,
          ...(current.chain ? { chain: true } : {}),
        })
        if (!payload || payload.ok === false || !payload.run) {
          setError(hostMessage(payload) || '回连失败')
          return
        }
        setRun(payload.run)
        const finished = await settleRun(payload.run.id, (tick) => {
          if (alive.current) setRun(tick)
        })
        if (finished && finished.status === 'succeeded') {
          setToast(`分支 ${rib.id} 已回连主支`)
          await Promise.all([loadFishbone(rootPath), loadContent(rootPath)])
        } else {
          setError(hostMessage(finished) || '回连未成功')
        }
      } catch (problem) {
        if (alive.current) setError(networkMessage(problem))
      } finally {
        if (alive.current) setBusy('')
      }
    }

    /** 主支成稿文件（相对项目）与状态，供继承链清单渲染。 */
    const stageDocLine = (stage) => {
      const dir = stage.stageId ? `spine/stages/${stage.stageId}/` : ''
      const status = stage.stageStatus || (stage.hasDraft ? 'current' : 'empty')
      const doc = stage.stageId ? `${dir}DRAFT.md` : '（该主支尚未建阶段，无成稿）'
      return `${stage.id}${stage.name && stage.name !== stage.id ? `（${stage.name}）` : ''} → ${doc} · 状态 ${status}`
    }

    /**
     * v3.19：生成「该分支独立会话」的继承链起点文本。
     *
     * 每个主支/分支都是**独立对话**；这里只给新对话一个合规的上下文起点，且必须
     * **递归列出所有前序结果**，而不只是本主支：
     *
     *   前序主支 1..N（按主支顺序，全部列出成稿路径）
     *   → 本主支成稿
     *   → 祖先分支链（根分支 → 直接父分支，全部列出）
     *   → 本分支任务（CONTEXT.md 内含等价继承链）
     *
     * 不读其它主支、不读旁系分支（避免污染）。
     */
    const buildBranchContextText = (moduleId, branchId, branchName, lineage) => {
      const spineAll = Array.isArray(fishbone && fishbone.spine) ? fishbone.spine : []
      const idx = spineAll.findIndex((m) => m && m.id === moduleId)
      const preceding = idx > 0 ? spineAll.slice(0, idx) : []
      const own = idx >= 0 ? spineAll[idx] : { id: moduleId, name: moduleId }
      const ribs = Array.isArray(fishbone && fishbone.ribs) ? fishbone.ribs : []
      const rib = ribs.find((r) => r && r.id === branchId) || {}
      // 祖先分支链：顺着 parent 一路向上再反转成「根 → 直接父」
      const ancestors = []
      const seen = new Set()
      let cursor = rib.parent || ''
      while (cursor && !seen.has(cursor)) {
        seen.add(cursor)
        const parentRib = ribs.find((r) => r && r.id === cursor)
        if (!parentRib) break
        ancestors.push(`${parentRib.id}${parentRib.name && parentRib.name !== parentRib.id ? `（${parentRib.name}）` : ''}`)
        cursor = parentRib.parent || ''
      }
      ancestors.reverse()

      return [
        `【科研分支上下文】`,
        `项目：${rootPath}（本对话与项目同目录，无需另设会话文件夹）`,
        `本分支：${branchId}${branchName && branchName !== branchId ? `（${branchName}）` : ''}`,
        ``,
        `继承顺序（唯一来源，逐级向下）：`,
        `① 前序主支结果（本主支之前的所有主支，共 ${preceding.length} 个）`,
        ...(preceding.length
          ? preceding.map((s, i) => `   ${i + 1}. ${stageDocLine(s)}`)
          : ['   （本主支已是第一个主支，无前序主支）']),
        `② 本主支结果`,
        `   ${own.id}${own.name && own.name !== own.id ? `（${own.name}）` : ''} → ${
          own.stageId ? `spine/stages/${own.stageId}/DRAFT.md` : '（尚未建阶段，无成稿）'
        } · 状态 ${own.stageStatus || (own.hasDraft ? 'current' : 'empty')}`,
        `③ 祖先分支链（根分支 → 直接父分支，共 ${ancestors.length} 级）`,
        ...(ancestors.length
          ? ancestors.map((a, i) => `   ${i + 1}. ${a}`)
          : ['   （本分支直接从主支分出，无祖先分支）']),
        `④ 本分支任务：modules/${moduleId}/branches/${branchId}/CONTEXT.md（含同一份继承链）`,
        ``,
        // 递归分支结果：把上级/祖先链的**已验收结论**直接给出来，而不是只给文件路径。
        lineage ? `\n${lineage}` : `\n【递归分支结果】（尚未加载；点开本分支后会自动获取）`,
        ``,
        `本分支与本对话一对一独立；请**按 ①→②→③ 顺序**读取全部上下文再开始推进，不要读取其它主支或旁系分支。`,
      ]
        .filter((line) => line !== undefined && line !== null)
        .join('\n')
    }

    /** 主支独立会话的上下文：列出**该主支之前的所有主支结果** + 本主支。 */
    const buildModuleContextText = (moduleId, lineage) => {
      const spineAll = Array.isArray(fishbone && fishbone.spine) ? fishbone.spine : []
      const idx = spineAll.findIndex((m) => m && m.id === moduleId)
      const preceding = idx > 0 ? spineAll.slice(0, idx) : []
      const own = idx >= 0 ? spineAll[idx] : { id: moduleId, name: moduleId }
      const cached = lineage || nodeLineageRef.current[`module:${moduleId}`]
      return [
        `【主支（研究阶段）上下文】`,
        `项目：${rootPath}（本对话与项目同目录，无需另设会话文件夹）`,
        `本主支：${own.id}${own.name && own.name !== own.id ? `（${own.name}）` : ''}`,
        ``,
        `继承顺序（唯一来源，逐级向下）：`,
        `① 前序主支结果（本主支之前的所有主支，共 ${preceding.length} 个）`,
        ...(preceding.length
          ? preceding.map((s, i) => `   ${i + 1}. ${stageDocLine(s)}`)
          : ['   （本主支已是第一个主支，无前序主支）']),
        `② 本主支结果`,
        `   ${own.id} → ${
          own.stageId ? `spine/stages/${own.stageId}/DRAFT.md` : '（尚未建阶段，先建链再成稿）'
        } · 状态 ${own.stageStatus || (own.hasDraft ? 'current' : 'empty')}`,
        ``,
        // 递归分支结果：前序主支与兄弟分支的**已验收**结论（不是文件路径）。
        cached ? `\n${cached}` : `\n【递归分支结果】（尚未加载；点开本主支后会自动获取）`,
        ``,
        `本主支与本对话一对一独立；请先读全部前序主支成稿，再推进本主支，不要读取后续主支。`,
      ].join('\n')
    }

    const selectRib = (rib) => {
      if (!rib) {
        setSelectedRib(null)
        return
      }
      // 立即给反馈：绑定会话是异步的，不能点了像没反应。
      setToast('正在打开分支 ' + (rib.name || rib.id) + ' 的独立会话…')
      setSelectedRib(rib.id)
      if (rib.module) setSelectedModule(rib.module)
      if (view === 'fishbone' && conversationNode) {
        if (rib.module && rib.id && rootPath) {
          fetchBranchWork(rootPath, rib.module, rib.id)
            .then((payload) => {
              if (alive.current && payload && payload.ok) {
                setRibWorkData(payload)
              }
            })
            .catch(() => {})
          // 切到**这根分支自己的独立会话**（有历史就恢复，没有就新建并注入继承链）。
          // 每次点开都现取谱系：顺便拿到指纹，用于判断上级成果是否已更新。
          const key = `branch:${rib.module}/${rib.id}`
          const reveal = (lineagePrompt, fingerprint) =>
            openSessionForNode(key, {
              label: `分支 ${rib.name || rib.id}`,
              contextText: buildBranchContextText(rib.module, rib.id, rib.name, lineagePrompt),
              lineageFingerprint: fingerprint,
            })
          fetchNodeLineage(rootPath, key)
            .then((payload) => {
              const lineageText = payload && payload.ok && payload.prompt ? payload.prompt : ''
              const fingerprint = payload && typeof payload.fingerprint === 'string' ? payload.fingerprint : ''
              if (alive.current) reveal(lineageText, fingerprint)
            })
            .catch(() => {
              if (alive.current) reveal('', '')
            })
        }
        return
      }
      openBranchWorkModal({ module: rib.module, branch: rib.id })
    }

    /* ------------------------------------------------- v3.8 Zotero 文献挂载 */

    /** 当前该对哪根分支操作：优先显式选中，其次侧栏会话，最后第一根。 */
    const currentZoteroRib = () => {
      if (selectedRib) return selectedRib
      if (sessionView && sessionView.branch) return sessionView.branch
      const ribs = fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []
      return (ribs[0] && ribs[0].id) || ''
    }

    /** 统一出口：挂载类动作成功后刷新文献面板（项目流程顺带刷新以更新计数）。 */
    const zoteroOp = async (body, successMessage) => {
      const ribId = String((body && body.ribId) || currentZoteroRib() || '').trim()
      if (!rootPath || !ribId) {
        setToast('请先选择一根分支')
        return null
      }
      setZoteroBusy(true)
      try {
        const result = await postZoteroOp(Object.assign({ project: rootPath }, body, { ribId }))
        if (!result || result.ok === false) {
          setToast(`Zotero 操作失败：${(result && result.message) || '未知错误'}`)
          return null
        }
        if (successMessage) {
          const detail = typeof successMessage === 'function' ? successMessage(result) : successMessage
          if (detail) setToast(detail)
        }
        await Promise.all([loadFishbone(rootPath), loadZotero(rootPath, ribId, zoteroSearch)])
        return result
      } catch (problem) {
        setToast(`Zotero 操作失败：${networkMessage(problem)}`)
        return null
      } finally {
        if (alive.current) setZoteroBusy(false)
      }
    }

    const zoteroAttach = (key) => zoteroOp({ op: 'attach', keys: [key] }, '已挂到本分支')

    const zoteroDetach = (key) => zoteroOp({ op: 'detach', keys: [key] }, '已移出本分支')

    const zoteroImportCollection = (collectionKey, name) =>
      zoteroOp(
        { op: 'import-collection', collectionKey },
        (result) =>
          result && typeof result.added === 'number'
            ? `已从「${name || '合集'}」导入 ${result.added} 条${result.truncated ? `（合集共 ${result.collectionTotal} 条，超出上限只取前 200 条）` : ''}`
            : '合集已挂载',
      )

    const zoteroLocate = async (key, kind) => {
      try {
        const result = await postZoteroOp({ project: rootPath, op: 'open', key, kind: kind || 'item' })
        if (!result || result.ok === false) {
          setToast(`定位失败：${(result && result.message) || 'Zotero 未能打开'}`)
        }
      } catch (problem) {
        setToast(`定位失败：${networkMessage(problem)}`)
      }
    }

    const zoteroRefresh = () => {
      const ribId = currentZoteroRib()
      if (!rootPath || !ribId) return
      loadZotero(rootPath, ribId, zoteroSearch)
    }

    const zoteroSearchSubmit = () => {
      const ribId = currentZoteroRib()
      if (!rootPath || !ribId) return
      loadZotero(rootPath, ribId, zoteroSearch)
    }

    /* ------------------------------------------------------- v3.5 交互系统 */

    /** 所有 rib-op 的统一出口：乐观刷新项目流程 + 失败提示。 */
    const ribOp = async (op, ribId, extra) => {
      const result = await postRibOp(Object.assign({ project: rootPath, op, ribId }, extra || {}))
      if (!result || result.ok === false) {
        setToast(`操作失败：${(result && result.message) || '未知错误'}`)
        return null
      }
      await loadFishbone(rootPath)
      return result
    }

    /**
     * 主支（module）操作：新增 / 重命名 / 删除 / 上移下移。
     *
     * 与分支不同，主支的「新增」必须走 DAG CLI（要在磁盘上建 modules/<id> 目录与 BRIEF），
     * 所以复用 action='module-add'；重命名与排序只改 control/rdw-rib-meta.json；
     * 删除是「从工作台视图收起」（协议文件里的模块由 CLI 管理，宿主不物理删除目录）。
     */
    const moduleOp = async (op, payload) => {
      try {
        const result = await postRibOp(Object.assign({ project: rootPath, op }, payload || {}))
        if (!result || result.ok === false) {
          setToast(`操作失败：${(result && result.message) || '未知错误'}`)
          return null
        }
        await loadFishbone(rootPath)
        return result
      } catch (problem) {
        setToast(`操作失败：${networkMessage(problem)}`)
        return null
      }
    }

    /** 新增主支：预检全量项目 ID，走 module-add 落盘；失败不关闭表单。 */
    const addModule = async (idInput, nameInput) => {
      const id = String(idInput || '').trim()
      const name = String(nameInput || '').trim() || id
      const knownModules = getKnownModules()
      if (!id) {
        setToast('请填写主支 id（如 M10）')
        return null
      }
      if (knownModules.some((module) => String(module.id || '').toLowerCase() === id.toLowerCase())) {
        const suggested = suggestNextModuleId(knownModules)
        const message = `主支 id「${id}」已存在；已改为建议编号 ${suggested}，请确认名称后重试`
        setModuleDialog((previous) => previous ? Object.assign({}, previous, { id: suggested, error: message }) : previous)
        setToast(message)
        return null
      }
      try {
        const result = await execute({ action: 'module-add', id, name })
        if (!result || result.ok === false || (result.run && result.run.status === 'failed')) {
          const runMessage = result && result.run ? hostMessage(result.run) || String(result.run.stdout || '').trim() : ''
          const errMsg = (result && result.message) || runMessage || '执行失败；主支数据已重新读取，请检查后重试'
          const duplicate = /DAG-E007|已存在|重复/u.test(errMsg)
          const suggested = duplicate ? suggestNextModuleId([...getKnownModules(), { id }]) : id
          setModuleDialog((previous) => previous ? Object.assign({}, previous, {
            id: suggested,
            error: duplicate ? `${errMsg}；已建议改用 ${suggested}` : errMsg,
          }) : previous)
          setToast(`新增主支失败：${errMsg}`)
          return null
        }
        await loadFishbone(rootPath)
        setSelectedModule(id)
        setModuleDialog(null)
        setToast(`已新增主支 ${name}`)
        return result
      } catch (problem) {
        const message = networkMessage(problem)
        setModuleDialog((previous) => previous ? Object.assign({}, previous, { error: message }) : previous)
        setToast(`新增主支失败：${message}`)
        return null
      }
    }

    /** AI 规划与创建由宿主 run 完成；客户端只保存草稿、跟踪落盘进度和刷新。 */
    /* ------------------------------------------------------------------
     * v3.11 讨论式 AI 主线
     *
     * 旧版「AI 创建」直接调用 /mainline-auto 生成并写入，用户没有反悔机会。
     * 现在改为三段：
     *   ① /mainline-plan 只返回「研究类型判断 + 主支草案」，不写项目；
     *   ② 用户在弹窗里继续提意见，每次带上一版方案重新生成；
     *   ③ 只有点「确认创建」才调用 /mainline-create 真正落盘。
     * 取消或一直讨论都不会产生任何主支/分支（宿主端也不写）。
     * ------------------------------------------------------------------ */
    const mainlinePlanBusy = Boolean(mainlinePlan && (mainlinePlan.phase === 'planning' || mainlinePlan.phase === 'creating'))

    /** 规划前落盘最新目标草稿；失败必须阻止用旧目标出方案。 */
    const saveLatestGoalDraft = async (target) => {
      const savedDraft = goalDraftRef.current
      if (!savedDraft.dirty) return { ok: true }
      if (!goalMeta.loaded) {
        return { ok: false, message: '研究目标尚未成功加载；已编辑的草稿不会用于旧目标规划，请重新加载目标卡后再生成方案' }
      }
      if (!goalDraftBelongsToProject(savedDraft, target) || !sameProjectRoot(currentRootRef.current, target)) {
        return { ok: false, message: '当前目标草稿不属于所选项目，请重新打开目标卡' }
      }
      const saveKey = normalizeProjectRootIdentity(target)
      if (goalSaveInFlightRef.current.has(saveKey)) {
        return { ok: false, message: '该项目已有目标保存进行中；请等待保存完成后再生成方案' }
      }
      goalSaveInFlightRef.current.add(saveKey)
      const requestId = goalSaveRequestGate.current.begin()
      const isCurrentSave = () => alive.current && goalSaveRequestGate.current.isCurrent(requestId) && sameProjectRoot(currentRootRef.current, target)
      try {
        const saved = await postGoalCard({
          project: target,
          card: savedDraft.draft.card,
          layers: savedDraft.draft.layers,
          syncGoal: true,
        })
        if (!isCurrentSave()) return { ok: false, message: '项目已切换或有更新的保存请求，已取消目标保存' }
        if (!saved || saved.ok !== true) return { ok: false, message: hostMessage(saved) || '保存最新研究目标失败' }
        const sameDraftSnapshot = goalDraftRef.current.draft === savedDraft.draft && sameProjectRoot(goalDraftRef.current.project, target)
        if (!sameDraftSnapshot) {
          return { ok: false, message: '保存期间研究目标又有修改；最新草稿已保留，请再次生成方案以确保使用最新目标' }
        }
        const meta = {
          project: target,
          goal: typeof saved.goal === 'string' ? saved.goal : goalMeta.goal,
          missing: Array.isArray(saved.missing) ? saved.missing : [],
          falsifiable: Boolean(saved.falsifiable),
          loaded: true,
        }
        goalDraftRef.current.dirty = false
        goalDraftRef.current.meta = meta
        clearSavedGoalDraft(goalDraftCacheRef.current, target, savedDraft.draft)
        if (alive.current) setGoalMeta(meta)
        return { ok: true }
      } catch (problem) {
        return { ok: false, message: networkMessage(problem) }
      } finally {
        goalSaveInFlightRef.current.delete(saveKey)
      }
    }

    /** 请求一版方案（可带用户意见与上一版），只读，不写项目。 */
    const runMainlinePlan = async ({ target, feedback, previous }) => {
      if (mainlineRequestRef.current) return
      if (!alive.current || !sameProjectRoot(currentRootRef.current, target)) return
      const contextVersion = projectContextVersion.current
      const requestId = mainlineRequestGate.current.begin()
      const request = { project: target, kind: 'plan', requestId }
      mainlineRequestRef.current = request
      const isCurrent = () => alive.current && mainlineRequestGate.current.isCurrent(requestId) && projectContextVersion.current === contextVersion && sameProjectRoot(currentRootRef.current, target)
      setMainlinePlan((previousPlan) => Object.assign({}, previousPlan || {}, {
        phase: 'planning', feedback: '', error: '', partial: null,
      }))
      setMainlineBusy(true)
      setBusy('mainline-plan')
      setError('')
      try {
        const saved = await saveLatestGoalDraft(target)
        if (!isCurrent()) return
        if (!saved.ok) throw new Error(saved.message)
        const started = await postMainlinePlan({
          project: target,
          feedback: feedback || undefined,
          previous: previous || undefined,
        })
        if (!started || started.ok !== true || !started.run || !started.run.id) {
          throw new Error(hostMessage(started) || 'AI 规划未返回有效运行记录')
        }
        const finished = await settleRun(started.run.id)
        if (!isCurrent()) return
        const json = finished && finished.json && typeof finished.json === 'object' ? finished.json : {}
        if (!finished || finished.status !== 'succeeded' || json.ok !== true ||
            !json.profile || !Array.isArray(json.modules) || json.modules.length < 3) {
          throw new Error(hostMessage(json) || hostMessage(finished) || 'AI 未返回可用的主线方案')
        }
        setMainlinePlan((previousPlan) => {
          const base = previousPlan || { messages: [] }
          const text = feedback
            ? `已按你的意见更新到第 ${json.revision || 1} 版，共 ${json.modules.length} 个主支。`
            : `已判断为「${json.profile.type}」，起草第 ${json.revision || 1} 版方案，共 ${json.modules.length} 个主支。`
          return Object.assign({}, base, {
            phase: 'ready', profile: json.profile, modules: json.modules,
            revision: json.revision || 1, feedback: '', error: '', partial: null,
            messages: [...((base && base.messages) || []), { role: 'assistant', text }].slice(-14),
          })
        })
      } catch (problem) {
        if (!isCurrent()) return
        const message = networkMessage(problem)
        setMainlinePlan((previousPlan) => Object.assign({}, previousPlan || { messages: [], modules: [] }, {
          phase: previousPlan && Array.isArray(previousPlan.modules) && previousPlan.modules.length ? 'ready' : 'failed',
          error: message,
          messages: [...((previousPlan && previousPlan.messages) || []), { role: 'assistant', text: `这次没有生成可用方案：${message}` }].slice(-14),
        }))
        setToast(`AI 规划未完成：${message}`)
      } finally {
        if (mainlineRequestRef.current === request) {
          mainlineRequestRef.current = null
          if (alive.current && isCurrent()) {
            setMainlineBusy(false)
            setBusy((previousBusy) => previousBusy === 'mainline-plan' ? '' : previousBusy)
          }
        }
      }
    }

    /** 打开讨论弹窗并生成第一版方案。 */
    const openMainlinePlan = () => {
      if (mainlineRequestRef.current || mainlinePlanBusy || busy || goalBusy) return
      const target = rootPath
      if (!target) {
        setToast('请先打开或创建一个课题项目')
        return
      }
      if (!sameProjectRoot(currentRootRef.current, target)) {
        setToast('正在切换项目，请稍后开始讨论研究主线')
        return
      }
      setMainlinePlan({
        phase: 'planning', profile: null, modules: [], revision: 0,
        messages: [{ role: 'assistant', text: '正在根据研究目标判断研究类型并起草主线方案…' }],
        feedback: '', error: '', partial: null,
      })
      void runMainlinePlan({ target, feedback: '', previous: null })
    }

    /** 把当前意见发给 AI，带上一版方案做增量修改。 */
    const sendMainlineFeedback = () => {
      if (mainlineRequestRef.current || mainlinePlanBusy) return
      const text = String(mainlinePlan && mainlinePlan.feedback ? mainlinePlan.feedback : '').trim()
      if (!text) {
        setToast('请先写下你的修改意见，例如希望增加或拆分的阶段')
        return
      }
      const target = rootPath
      if (!target || !sameProjectRoot(currentRootRef.current, target)) {
        setToast('项目已切换，请重新打开方案讨论')
        return
      }
      const previous = mainlinePlan && Array.isArray(mainlinePlan.modules) && mainlinePlan.modules.length
        ? { profile: mainlinePlan.profile, modules: mainlinePlan.modules, revision: mainlinePlan.revision || 1 }
        : null
      setMainlinePlan((previousPlan) => Object.assign({}, previousPlan || {}, {
        phase: 'planning',
        feedback: '',
        messages: [...((previousPlan && previousPlan.messages) || []), { role: 'user', text }].slice(-14),
      }))
      void runMainlinePlan({ target, feedback: text, previous })
    }

    /** 重新生成一版（不带意见，从头分析）。 */
    const replanMainline = () => {
      if (mainlineRequestRef.current || mainlinePlanBusy) return
      const target = rootPath
      if (!target || !sameProjectRoot(currentRootRef.current, target)) {
        setToast('项目已切换，请重新打开方案讨论')
        return
      }
      setMainlinePlan((previousPlan) => Object.assign({}, previousPlan || {}, {
        phase: 'planning', feedback: '', error: '', partial: null, modules: [], profile: null, revision: 0,
        messages: [...((previousPlan && previousPlan.messages) || []), { role: 'user', text: '请换一版方案。' }].slice(-14),
      }))
      void runMainlinePlan({ target, feedback: '', previous: null })
    }

    /** 用户确认满意后，按这一版方案真正创建。 */
    const confirmMainlineCreate = async () => {
      const draft = mainlinePlan
      if (!draft || draft.phase !== 'ready' || !Array.isArray(draft.modules) || draft.modules.length < 3) return
      if (mainlineRequestRef.current) return
      const target = rootPath
      if (!target || !sameProjectRoot(currentRootRef.current, target)) {
        setToast('项目已切换，请重新打开方案讨论')
        return
      }
      const contextVersion = projectContextVersion.current
      const requestId = mainlineRequestGate.current.begin()
      const request = { project: target, kind: 'create', requestId }
      mainlineRequestRef.current = request
      const isCurrent = () => alive.current && mainlineRequestGate.current.isCurrent(requestId) && projectContextVersion.current === contextVersion && sameProjectRoot(currentRootRef.current, target)
      let succeeded = false
      let failure = ''
      let createdModules = []
      let createdBranches = []
      setMainlinePlan((previousPlan) => Object.assign({}, previousPlan, { phase: 'creating', error: '', partial: null }))
      setMainlineBusy(true)
      setBusy('mainline-create')
      setError('')
      setMainlineRun({ project: target, run: { status: 'running', json: { phase: 'creating', message: '正在按已确认方案创建主支' } } })
      try {
        const started = await postMainlineCreate({
          project: target,
          confirmed: true,
          plan: { profile: draft.profile, modules: draft.modules },
        })
        if (!started || started.ok !== true || !started.run || !started.run.id) {
          throw new Error(hostMessage(started) || '创建未返回有效运行记录')
        }
        if (isCurrent()) setMainlineRun({ project: target, run: started.run })
        const finished = await settleRun(started.run.id, (next) => {
          if (next && isCurrent()) setMainlineRun({ project: target, run: next })
        })
        if (!isCurrent()) {
          if (mainlineRequestRef.current === request) mainlineRequestRef.current = null
          return
        }
        const json = finished && finished.json && typeof finished.json === 'object' ? finished.json : {}
        createdModules = Array.isArray(json.createdModules) ? json.createdModules : []
        createdBranches = Array.isArray(json.createdBranches) ? json.createdBranches : []
        succeeded = Boolean(finished && finished.status === 'succeeded' && json.ok === true)
        if (!succeeded) failure = hostMessage(json) || hostMessage(finished) || '创建未完成，请检查运行记录'
      } catch (problem) {
        failure = networkMessage(problem)
      }
      if (!isCurrent()) {
        if (mainlineRequestRef.current === request) mainlineRequestRef.current = null
        return
      }
      let refreshedFishbone = null
      try {
        const [statePayload, fishbonePayload, contentPayload] = await Promise.all([
          fetchState(target), fetchFishbone(target), fetchContent(target),
        ])
        if (isCurrent()) {
          if (statePayload && statePayload.ok) applyState(statePayload)
          if (fishbonePayload && fishbonePayload.ok) {
            refreshedFishbone = fishbonePayload
            setFishbone(fishbonePayload)
            setFishboneError('')
          }
          if (contentPayload && contentPayload.ok) {
            setContent(contentPayload)
            setContentError('')
          }
        }
      } catch {
        if (!succeeded) failure = `${failure || '创建结果待确认'}；数据刷新失败，请手动刷新`
      }
      if (isCurrent()) {
        if (succeeded) {
          const firstCreated = createdModules.find((item) => item && refreshedFishbone && (refreshedFishbone.spine || []).some((module) => module.id === item.id))
          if (firstCreated) {
            const branch = (refreshedFishbone.ribs || []).find((item) => item && item.module === firstCreated.id)
            setSelectedModule(firstCreated.id)
            setSelectedRib(branch ? branch.id : null)
            setSessionView(null)
            setRibWorkData(null)
          }
          setMainlinePlan(null)
          setToast(`已按确认方案创建 ${createdModules.length} 个主支、${createdBranches.length} 个初始分支`)
        } else {
          const partial = createdModules.length || createdBranches.length
            ? { modules: createdModules.length, branches: createdBranches.length }
            : null
          setMainlinePlan((previousPlan) => Object.assign({}, previousPlan, {
            phase: previousPlan && Array.isArray(previousPlan.modules) && previousPlan.modules.length ? 'ready' : 'failed',
            error: `${failure || '创建未完成'}${partial ? '；已写入的部分会保留，未创建部分可重新讨论方案后再试' : ''}`,
            partial,
          }))
          setError(failure || 'AI 主线创建未完成')
          setToast(`AI 主线创建未完成：${failure || '请检查运行记录'}`)
        }
        setMainlineBusy(false)
        setBusy((previousBusy) => previousBusy === 'mainline-create' ? '' : previousBusy)
      }
      if (mainlineRequestRef.current === request) mainlineRequestRef.current = null
    }

    /**
     * AI 创建主线：优先使用研究目标专属的原生 DSH 会话。
     *
     * 原生会话由宿主负责消息、工具权限和历史恢复；工作台只负责选中目标节点
     * 并注入带确认闸门的讨论脚手架。没有原生会话能力时，继续使用旧方案弹窗。
     */
    const startMainlineNativeDiscussion = async () => {
      if (mainlineRequestRef.current || busy || goalBusy) return
      const target = rootPath
      if (!target) {
        setToast('请先打开或创建一个课题项目')
        return
      }
      const contextVersion = projectContextVersion.current
      const isCurrentContext = () => alive.current && projectContextVersion.current === contextVersion && sameProjectRoot(currentRootRef.current, target)
      if (!isCurrentContext()) return
      if (!conversationNode) {
        openMainlinePlan()
        return
      }
      setSelectedModule('__goal__')
      setSelectedRib(null)
      setRibWorkData(null)
      setSessionView(null)
      setMiddleTab('chat')
      const fishboneHead = fishbone && fishbone.head && typeof fishbone.head === 'object' ? fishbone.head : {}
      const currentGoalEntry = goalDraftBelongsToProject(goalDraftRef.current, target) ? goalDraftRef.current : null
      const currentGoalMeta = goalDraftBelongsToProject({ project: goalMeta.project }, target) ? goalMeta : null
      const currentGoalCard = currentGoalEntry && currentGoalEntry.draft ? currentGoalEntry.draft.card || {} : {}
      const prompt = buildMainlineDiscussionPrompt({
        title: fishboneHead.title || (server && server.project && server.project.title) || '',
        goal: (currentGoalMeta && currentGoalMeta.goal) || currentGoalCard.question || '',
        draft: currentGoalCard.title || '',
        projectRoot: target,
        existingModules: getKnownModules().map((module) => ({
          id: module.id,
          name: module.name || module.id,
          hidden: Array.isArray(fishbone && fishbone.hiddenSpine) && fishbone.hiddenSpine.some((item) => item.id === module.id),
        })),
        existingBranches: getKnownBranches().map((branch) => ({ id: branch.id, module: branch.module })),
      })
      const opened = await openActionSession('mainline-plan', {
        label: 'AI 主线讨论',
        contextText: prompt,
        alwaysInject: true,
      })
      if (!isCurrentContext()) return
      if (opened) {
        setToast('已打开「AI 主线讨论」自己的独立会话：讨论脚手架已预填（未发送）；你们谈清楚并明确确认后，AI 才会创建主支与分支')
        return
      }
      // 会话确实不可用时才回退旧工作流（只读方案弹窗，确认后才创建）。
      if (alive.current) openMainlinePlan()
    }

    /** 旧入口保留同名：现在优先打开研究目标原生会话，旧宿主回退到讨论弹窗。 */
    const scaffoldRecommendedModules = async () => {
      if (mainlineRequestRef.current || busy || goalBusy) return
      await startMainlineNativeDiscussion()
    }
    const moveModule = async (moduleId, offset) => {
      if (!moduleId) return null
      return moduleOp('module-move', { moduleId, offset })
    }

    /**
     * 分支上移 / 下移：只改该主支下分支的显示顺序（写 control/rdw-rib-meta.json 的 ribOrder）。
     * offset=-1 上移，+1 下移；越界时宿主幂等返回当前顺序，不会报错。
     */
    const moveRib = async (rib, offset) => {
      if (!rib || !rib.id) return null
      const result = await ribOp('move', rib.id, { offset })
      if (result) setToast(`已${offset < 0 ? '上移' : '下移'}分支 ${rib.id}`)
      return result
    }

    /** 主支重命名：写入工作台偏好名，不改协议文件。 */
    const renameModule = async (moduleId, name) => {
      const text = String(name || '').trim()
      if (!moduleId || !text) return null
      const result = await moduleOp('module-rename', { moduleId, name: text })
      if (result) setToast(`已重命名主支：${text}`)
      return result
    }

    /** 提交主支弹窗（新增 / 重命名）。 */
    const submitModuleDialog = async () => {
      const current = moduleDialog
      if (!current) return
      const name = String(current.name || '').trim()
      if (!name) {
        setModuleDialog(Object.assign({}, current, { error: '请填写显示名' }))
        return
      }
      let result = null
      if (current.mode === 'add') {
        const id = String(current.id || '').trim()
        if (!id) {
          setModuleDialog(Object.assign({}, current, { error: '请填写主支 id' }))
          return
        }
        result = await addModule(id, name)
      } else {
        result = await renameModule(current.moduleId, name)
      }
      if (result) setModuleDialog(null)
    }

    /** 收起主支：若其下还有分支，先确认（cascade 级联，或取消）。 */
    const removeModule = async (moduleId) => {
      if (!moduleId) return null
      const node = (fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : []).find((m) => m.id === moduleId)
      const count = node && Array.isArray(node.ribs) ? node.ribs.length : 0
      if (count > 0 && typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const agrees = window.confirm(
          `主支「${node.name || moduleId}」下还有 ${count} 个分支。\n\n确定从工作台收起这个主支吗？（分支数据会保留，可重新展开）`,
        )
        if (!agrees) return null
      }
      const result = await moduleOp('module-remove', { moduleId, cascade: count > 0 })
      if (result) setToast(`已收起主支 ${moduleId}`)
      return result
    }

    /** 记录一次可撤销操作。inverse 描述「怎么回去」。 */
    const pushUndo = (label, inverse) => {
      setUndoStack((prev) => [...prev.slice(-49), { label, inverse }])
      setRedoStack([])
    }
    const doUndo = async () => {
      const top = undoStack[undoStack.length - 1]
      if (!top) {
        setToast('没有可撤销的操作')
        return
      }
      const inv = top.inverse
      if (inv && inv.op) {
        await ribOp(inv.op, inv.ribId, inv.extra)
      }
      setUndoStack((prev) => prev.slice(0, -1))
      setRedoStack((prev) => [...prev, top])
      setToast(`已撤销：${top.label}`)
    }
    const doRedo = async () => {
      const top = redoStack[redoStack.length - 1]
      if (!top) {
        setToast('没有可重做的操作')
        return
      }
      // 重做 = 重新执行原操作的正向（用 inverse 里存的 forward 字段）
      if (top.forward && top.forward.op) {
        await ribOp(top.forward.op, top.forward.ribId, top.forward.extra)
      }
      setRedoStack((prev) => prev.slice(0, -1))
      setUndoStack((prev) => [...prev, top])
      setToast(`已重做：${top.label}`)
    }

    /** 删除分支（软删进回收站）。 */
    const deleteRib = async (rib, options = {}) => {
      if (!rib || !rib.id) return
      const hasChildren = (fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []).some((r) => r && r.parent === rib.id)
      const fileCount = (rib.workFiles ? rib.workFiles.length : 0) + (rib.outputFiles ? rib.outputFiles.length : 0)
      let cascade = false
      if (hasChildren) {
        cascade = typeof window !== 'undefined' && window.confirm
          ? window.confirm(`「${rib.name}」还有下级分叉。\n\n确定 = 连同下级一起删\n取消 = 只删本分支（下级上移到主支）`)
          : false
      }
      if (fileCount > 0 && !options.skipConfirm) {
        const ok = typeof window !== 'undefined' && window.confirm
          ? window.confirm(`「${rib.name}」含 ${fileCount} 项产物。\n\n删除后移入回收站，30 天内可还原。确定删除？`)
          : true
        if (!ok) return
      }
      const result = await ribOp('delete', rib.id, { cascade })
      if (result) {
        pushUndo(`删除 ${rib.id}`, { op: 'restore', ribId: rib.id })
        setToast(`已删除 ${rib.id} 到回收站（30 天可还原）`)
      }
    }

    /** 重命名分支。 */
    const renameRib = async (rib) => {
      if (!rib || !rib.id) return
      const next = typeof window !== 'undefined' && window.prompt
        ? window.prompt(`重命名分支 ${rib.id}：`, rib.name || rib.id)
        : null
      if (!next || !String(next).trim()) return
      const oldName = rib.name || rib.id
      const result = await ribOp('rename', rib.id, { name: String(next).trim() })
      if (result) {
        pushUndo(`重命名 ${rib.id}`, { op: 'rename', ribId: rib.id, extra: { name: oldName } })
        setToast(`已重命名为「${String(next).trim()}」`)
      }
    }

    /** 受阻标记切换。 */
    const toggleBlockRib = async (rib) => {
      if (!rib || !rib.id) return
      if (rib.status === 'BLOCKED') {
        const result = await ribOp('unblock', rib.id)
        if (result) {
          pushUndo(`解除受阻 ${rib.id}`, { op: 'block', ribId: rib.id })
          setToast(`已解除 ${rib.id} 的受阻标记`)
        }
      } else {
        const note = typeof window !== 'undefined' && window.prompt
          ? window.prompt(`标记 ${rib.id} 受阻的原因（可留空）：`, '')
          : ''
        const result = await ribOp('block', rib.id, { note: note || '' })
        if (result) {
          pushUndo(`标记受阻 ${rib.id}`, { op: 'unblock', ribId: rib.id })
          setToast(`已标记 ${rib.id} 受阻`)
        }
      }
    }

    /** 幻影分支单击 → 弹出内联闪电分叉气泡。 */
    const onPhantomSprout = (node, point) => {
      setInlineSprout({
        x: Math.min(point.x, (typeof window !== 'undefined' ? window.innerWidth : 1280) - 230),
        y: point.y,
        moduleId: node.id,
        moduleName: node.name || node.id,
        fromRib: '',
        name: '',
        error: '',
      })
    }

    /** 内联闪电分叉：回车即建。 */
    const submitInlineSprout = async () => {
      const form = inlineSprout
      if (!form) return
      const name = String(form.name || '').trim()
      if (!name) {
        setInlineSprout(Object.assign({}, form, { error: '请填写分支名称' }))
        return
      }
      const id = generateNextBranchId(form.moduleId, form.fromRib, fishbone && fishbone.ribs)
      const msgExcerpt = form.messageExcerpt || ''
      setInlineSprout(null)
      setBusy('sprout')
      setError('')
      try {
        const payload = await postAction({
          action: 'sprout',
          project: rootPath,
          module: form.moduleId,
          id,
          name,
          prompt: msgExcerpt ? `基于会话上下文探索：\n"${msgExcerpt}"` : undefined,
          from: form.fromRib ? String(form.fromRib) : undefined,
          mode: 'spike',
        })
        if (!payload || payload.ok === false || !payload.run) {
          setError(hostMessage(payload) || '创建分支失败')
          return
        }
        setRun(payload.run)
        const finished = await settleRun(payload.run.id, (tick) => {
          if (alive.current) setRun(tick)
        })
        if (finished && finished.status === 'succeeded') {
          if (msgExcerpt) {
            await postRibOp({
              project: rootPath,
              op: 'anchor',
              ribId: id,
              origin: {
                kind: 'message',
                anchor: {
                  messageExcerpt: msgExcerpt,
                  createdAt: new Date().toISOString(),
                },
              },
            })
          }
          pushUndo(`创建分支 ${id}`, { op: 'delete', ribId: id })
          setToast(`已在「${form.moduleName}」长出分支 ${id} · ${name}`)
          setSelectedRib(id)
          setSelectedModule(form.moduleId)
          await loadFishbone(rootPath)
          const workPayload = await fetchBranchWork(rootPath, form.moduleId, id)
          if (alive.current && workPayload && workPayload.ok) {
            setRibWorkData(workPayload)
          }
          // v3.18：新分支 → 切到它自己的独立会话，并按继承链注入上下文
          openSessionForNode(`branch:${form.moduleId}/${id}`, {
            label: `分支 ${name || id}`,
            contextText: buildBranchContextText(form.moduleId, id, name),
          })
        } else {
          setError(hostMessage(finished) || '创建分支未成功')
        }
      } catch (problem) {
        if (alive.current) setError(networkMessage(problem))
      } finally {
        if (alive.current) setBusy('')
      }
    }

    /** 悬停速览卡：400ms 延迟触发。 */
    const onHoverRib = (rib, point) => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = setTimeout(() => {
        const module = (fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : []).find((m) => m.id === rib.module)
        setHoverCard({
          x: point.x, y: point.y, rib, module,
          onOpen: (r) => { setHoverCard(null); selectRib(r) },
          onGraft: (r) => { setHoverCard(null); openGraftDialog(r.id) },
          onDelete: (r) => { setHoverCard(null); deleteRib(r) },
        })
      }, 400)
    }
    const onHoverRibLeave = () => {
      if (hoverTimerRef.current) {
        clearTimeout(hoverTimerRef.current)
        hoverTimerRef.current = null
      }
      // 延迟关闭：让用户有机会把鼠标移进卡片（卡片有自己的 onMouseLeave）
      setTimeout(() => setHoverCard((prev) => prev), 180)
    }

    /* ------------------------------------------------------- v3.5 右键菜单构建 */

    /** 按对象类型构建菜单项列表。 */
    const buildMenuItems = (target) => {
      if (!target || !target.kind) return []
      const ribsList = fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []
      const spineList = fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : []
      const recycleCount = fishbone && Array.isArray(fishbone.recycleBin) ? fishbone.recycleBin.length : 0

      if (target.kind === 'rib') {
        const rib = target.rib
        const canGraft = Boolean(rib.stream && rib.status !== 'ACCEPTED' && rib.status !== 'REJECTED')
        const isBlocked = rib.status === 'BLOCKED'
        // 分支在所属主支下的位置决定上移/下移是否可用（同主支内首项不能再上移）
        const siblings = ribsList.filter((r) => r && r.module === rib.module)
        const siblingIdx = siblings.findIndex((r) => r && r.id === rib.id)
        const canRibUp = siblingIdx > 0
        const canRibDown = siblingIdx >= 0 && siblingIdx < siblings.length - 1
        return [
          mi('🔍', '打开工作区', 'Enter', () => selectRib(rib)),
          mi('🌱', '在此分支下再分叉', '⌘N', () => openSproutDialog(rib.module, rib.id)),
          sep(),
          mi('✏️', '重命名…', 'F2', () => renameRib(rib)),
          mi('📝', '编辑目标…', '', () => openSproutDialog(rib.module, rib.id)),
          sep(),
          // —— 分支自身的排序与增删（v3.11）——
          mi('＋', '在同一主支下新建分支', 'N', () => openSproutDialog(rib.module, null)),
          mi('↑', '上移分支', '⌥↑', () => moveRib(rib, -1), canRibUp ? {} : { disabled: true, reason: '已经是该主支下第一个分支' }),
          mi('↓', '下移分支', '⌥↓', () => moveRib(rib, 1), canRibDown ? {} : { disabled: true, reason: '已经是该主支下最后一个分支' }),
          sep(),
          mi('✅', '回连上一级', '⌘↵', () => openGraftDialog(rib.id), canGraft ? {} : { disabled: true, reason: rib.stream ? '该分支已回连或已修剪' : '还没有交接产物，先让智能体产出再回连' }),
          rib.parent
            ? mi('⤴', `逐级回连到主支（本分支 → ${rib.parent} → …）`, '', () => openGraftDialog(rib.id, { chain: true }), canGraft ? {} : { disabled: true, reason: '还没有交接产物' })
            : null,
          mi(isBlocked ? '🔓' : '🔒', isBlocked ? '解除受阻' : '标记受阻…', 'B', () => toggleBlockRib(rib)),
          mi('🔗', '把当前对话绑定到此分支', '', () => bindCurrentSessionTo(`branch:${rib.module}/${rib.id}`, `分支 ${rib.name || rib.id}`)),
          sep(),
          mi('🗑', '删除到回收站…', 'Del', () => deleteRib(rib), { danger: true }),
        ]
      }
      if (target.kind === 'module') {
        const mod = target.module
        // 主支在 spine 里的位置决定上移/下移是否可用（首项不能再上移）
        const modIdx = Number.isInteger(target.index)
          ? target.index
          : spineList.findIndex((m) => m && m.id === mod.id)
        const canUp = modIdx > 0
        const canDown = modIdx >= 0 && modIdx < spineList.length - 1
        return [
          mi('＋', '在此主支下新建分支', 'N', () => openSproutDialog(mod.id, null)),
          mi('📋', `查看该阶段全部分支 (${(mod.ribs || []).length})`, '', () => openModuleWorkspace(mod.id)),
          sep(),
          // —— 主支自身的增删改移（v3.9）——
          mi('✦', '新增主支…', '', () => openAddModuleDialog()),
          mi('✏️', '重命名主支…', 'F2', () => setModuleDialog({ mode: 'rename', moduleId: mod.id, id: mod.id, name: mod.name || mod.id, error: '' })),
          sep(),
          mi('↑', '上移主支', '⌥↑', () => moveModule(mod.id, -1), canUp ? {} : { disabled: true, reason: '已经是第一个主支' }),
          mi('↓', '下移主支', '⌥↓', () => moveModule(mod.id, 1), canDown ? {} : { disabled: true, reason: '已经是最后一个主支' }),
          sep(),
          mi('📊', '在该主支下新增分支并排序…', '', () => openModuleWorkspace(mod.id)),
          mi('🗑', '收起该主支…', '', () => removeModule(mod.id), { danger: true }),
        ]
      }
      if (target.kind === 'head') {
        return [
          mi('✏️', '编辑研究目标（好问题卡）…', '', () => openGoalCard()),
          mi('💬', '开始研究目标讨论（八层 + good-question）', '', () => startGoalDiscussion()),
          mi('📋', '只复制讨论提示词', '', () => copyGoalPrompt()),
          sep(),
          mi('🧭', '查看主智能体决策记录', '', () => setSlideTab('agent')),
          mi('🗂', '导出项目摘要', '', () => setToast('导出摘要：走工程页「报告」')),
        ]
      }
      if (target.kind === 'artifact') {
        const file = target.file
        // 必须是项目内相对路径；只有标题（裸文件名）时无法读取，宁可禁用也不要发错请求。
        const artifactPath = String(file.path || '').trim()
        const canOpen = Boolean(artifactPath)
        const unavailable = canOpen ? {} : { disabled: true, reason: '该产物条目还没有落盘文件' }
        return [
          mi('👁', '预览', 'Space', () => { if (canOpen) openFileModal(artifactPath) }, unavailable),
          mi('📂', '在系统文件管理器中显示', '', () => { if (canOpen) openExternal(artifactPath) }, unavailable),
          sep(),
          mi('📋', '复制路径', '', () => {
            if (!canOpen || typeof navigator === 'undefined' || !navigator.clipboard) return
            navigator.clipboard.writeText(artifactPath)
            setToast('已复制路径')
          }, unavailable),
        ]
      }
      if (target.kind === 'marker') {
        const ms = target.marker
        return [
          mi('🔍', '查看该版本交接详情', '', () => openDetail(ms.path || '')),
          mi('📊', '与当前状态对比', '', () => setToast('对比功能走工程页「DAG」')),
        ]
      }
      if (target.kind === 'conversation-message') {
        return [
          mi('🌱', '从此消息分叉新探索分支', '⌥N', () => sproutFromMessage({ excerpt: target.excerpt })),
          sep(),
          mi('📋', '复制消息内容', '', () => {
            if (typeof navigator !== 'undefined' && navigator.clipboard) {
              navigator.clipboard.writeText(target.excerpt)
              setToast('已复制消息内容')
            }
          }),
        ]
      }
      if (target.kind === 'gap' || target.kind === 'canvas') {
        const list = [
          mi('＋', '新建一个分支', 'N', () => openSproutDialog(selectedModule || (spineList[0] && spineList[0].id), selectedRib)),
          sep(),
          undoStack.length > 0
            ? mi('↩', `撤销：${undoStack[undoStack.length - 1].label}`, '⌘Z', doUndo)
            : mi('↩', '撤销', '⌘Z', null, { disabled: true, reason: '没有可撤销的操作' }),
          redoStack.length > 0
            ? mi('↪', `重做：${redoStack[redoStack.length - 1].label}`, '⇧⌘Z', doRedo)
            : mi('↪', '重做', '⇧⌘Z', null, { disabled: true, reason: '没有可重做的操作' }),
          sep(),
        ]
        if (recycleCount > 0) {
          list.push(mi('🗑', `回收站 (${recycleCount})`, '', () => setRecycleOpen(true)))
        } else {
          list.push(mi('🗑', '回收站（空）', '', null, { disabled: true, reason: '回收站是空的' }))
        }
        return list
      }
      return []
    }

    const onContextMenu = (payload) => {
      const items = buildMenuItems(payload.target)
      if (items.length === 0) return
      setCtxMenu({ x: payload.x, y: payload.y, items, title: payload.target.kind === 'rib' ? `${payload.target.rib.id} · ${payload.target.rib.name}` : undefined })
    }

    /* ------------------------------------------------------- v3.6 会话消息锚定分叉 */

    /**
     * 从会话消息分叉：打开内联闪电分叉气泡，预填从消息提取的主题与引用。
     * 回车即在当前阶段下创建分支，并写入消息锚点。
     * @param {{excerpt: string, x?: number, y?: number, sessionId?: string, messageId?: string, moduleHint?: string}} anchor
     */
    const sproutFromMessage = async (anchor) => {
      const spineList = fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : []
      const ribList = fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []
      const fromRibId = anchor.fromRib || selectedRib || (ribList[0] && ribList[0].id) || ''
      const fromRibObj = ribList.find((r) => r.id === fromRibId)
      // 主支阶段严格优先遵循父分支自身所属主支，杜绝跨模块校验失败
      const moduleId = (fromRibObj && fromRibObj.module) || anchor.moduleHint || selectedModule || (spineList[0] && spineList[0].id) || ''
      if (!moduleId) {
        setToast('请先选择或加载一个主支阶段')
        return
      }
      const rawText = String(anchor.excerpt || '').trim()
      let defaultName = rawText.replace(/^[#\s*`>-]+/, '').split(/[\n。！？!?]/)[0].trim()
      if (!defaultName) defaultName = '消息分叉探索'
      const mod = spineList.find((m) => m.id === moduleId)
      const moduleName = mod ? (mod.name || mod.id) : moduleId

      setInlineSprout({
        x: Math.min(anchor.x || 360, (typeof window !== 'undefined' ? window.innerWidth : 1280) - 260),
        y: Math.min(anchor.y || 240, (typeof window !== 'undefined' ? window.innerHeight : 800) - 200),
        moduleId,
        moduleName,
        fromRib: fromRibId,
        name: defaultName,
        messageExcerpt: rawText,
        error: '',
      })
    }

    /* ------------------------------------------------- 对话（宿主原生会话） */

    /**
     * 宿主主视图当前保留的会话。
     *
     * 必须订阅 sessions.list：宿主切换会话时 retainedBy.mainView 异步落定，
     * 只按一次渲染取值会永久停在「未连接」。
     */
    const readHostSession = React.useCallback(() => {
      try {
        return (typeof hostService?.currentSession === 'function' ? hostService.currentSession() : '') || ''
      } catch {
        return ''
      }
    }, [hostService])
    const subscribeHostSession = React.useCallback((onChange) => {
      const disposers = []
      try {
        const list = hostService?.ctx?.sessions?.list
        if (list && typeof list.subscribe === 'function') disposers.push(list.subscribe(onChange))
      } catch {
        /* 旧宿主没有会话列表 */
      }
      try {
        if (typeof hostService?.subscribe === 'function') disposers.push(hostService.subscribe(onChange))
      } catch {
        /* ignore */
      }
      return () => {
        for (const off of disposers) {
          try {
            if (typeof off === 'function') off()
          } catch {
            /* ignore */
          }
        }
      }
    }, [hostService])
    // 订阅只负责触发重绘；当前会话每次渲染现取，避免快照滞后。
    React.useEffect(() => subscribeHostSession(refreshHostSession), [subscribeHostSession])
    const legacyHostSessionId = readHostSession()

    /**
     * 当前会话 id（Web 槽位路径）。
     *
     * 槽位入口只拿到标准 hooks，没有 desktopWorkbenches。官方判定「主视图当前会话」
     * 的方式是读 sessions 列表里 retainedBy.mainView > 0 的那一条（见 ui-layout 的
     * SessionTitle）。这里按同一判据取；旧整页框架路径仍优先用它自己的 currentSession。
     */
    const useSessionsHook = typeof injected.useSessions === 'function' ? injected.useSessions : null
    const slotHostSessionId = useSessionsHook
      ? useSessionsHook((state) => {
          if (!state || !state.byId) return ''
          let picked = ''
          for (const [id, row] of Object.entries(state.byId)) {
            if (row && row.retainedBy && Number(row.retainedBy.mainView) > 0) {
              picked = id
              break
            }
          }
          return picked
        })
      : ''

    const hostSessionId = legacyHostSessionId || (typeof slotHostSessionId === 'string' ? slotHostSessionId : '')

    /**
     * 是否已有绑定到本工作台的会话。
     *
     * 与宿主 Frame 的判定保持同一判据：`state.sessionBindings[current] === entry.id`。
     * 不要改用 ownsSession()：仓库身份迁移后它可能解析失败，使宿主已打开的会话
     * 被工作台误判为「未连接」（正是用户看到的绿色提示与未连接并存）。
     */
    const sessionBound = (() => {
      /**
       * Web 槽位路径（无 desktopWorkbenches）：
       * 只要中栏真的渲染出了原生会话节点，就算「已连接」。
       * 绝不能因为宿主「主视图当前会话」为空（工作台顶替了 Conversation 时就是这样）
       * 就把已经渲染好的原生会话判成「未连接」——那会把窗口整块换成引导页，
       * 也就是用户报的「原生会话窗口不见了」。
       */
      if (!hostService) {
        const bridge = injected && injected.sessionBridge ? injected.sessionBridge : null
        // 有桥却还没拿到会话引用时，不能宣称「已连接」——那会把宿主当前会话
        //（甚至别的项目）当成这个节点的对话。
        if (bridge && bridge.available) return Boolean(activeSessionReference || sessionPending)
        return Boolean(conversationNode)
      }
      if (!hostService || !hostSessionId) return false
      const myId = getWorkbenchId()
      try {
        const bindings = hostService.state && hostService.state.sessionBindings
        if (bindings && typeof bindings === 'object' && myId) return bindings[hostSessionId] === myId
      } catch {
        /* 落到 ownsSession 兼容旧宿主 */
      }
      try {
        return typeof hostService.ownsSession === 'function' ? hostService.ownsSession(hostSessionId) === true : false
      } catch {
        return false
      }
    })()

    /**
     * 宿主是否提供「新建/连接会话」能力。
     *
     * 两条路径都算：
     *   - 整页框架路径（hostService）：showSession/openSession/ensureSession；
     *   - Web 槽位路径（sessionBridge）：sessions.create + retain/SessionProvider。
     * 旧实现只认 hostService，导致 Web 上「打开原生对话」按钮永远禁用。
     */
    const canStartChat = Boolean(
      rootPath &&
        (Boolean(hostService) ||
          Boolean(injected && injected.sessionBridge && injected.sessionBridge.available)),
    )

    /**
     * 开始一段关联到本工作台的对话。
     * 规范 4.2：不自动建会话——只有用户点了「开始对话」才建；
     * 会话本身交给宿主原生实现（不在这里另造聊天界面）。
     * v3.6 优化：优先使用 ensureSession 自动关联当前项目目录的工作区与原生会话。
     */
    const startChat = (target = {}) => {
      const bridge = injected && injected.sessionBridge ? injected.sessionBridge : null
      if (!rootPath || (!hostService && !(bridge && bridge.available))) {
        setToast('请先打开项目，并确认宿主支持原生会话')
        return
      }
      // 复用节点自己的会话恢复路径；不把任意当前会话当作本任务的会话。
      setMiddleTab('chat')
      const ribs = Array.isArray(fishbone && fishbone.ribs) ? fishbone.ribs : []
      const spine = Array.isArray(fishbone && fishbone.spine) ? fishbone.spine : []
      // 空项目的 B01/M10 仅作展示；显式打开时连接项目目标，不能绑定占位节点。
      if (selectedModule === '__goal__' || (ribs.length === 0 && spine.length === 0)) {
        setSelectedModule('__goal__')
        setSelectedRib(null)
        return openSessionForNode('goal', {
          label: '研究目标',
          contextText: buildGoalDiscussionPrompt({
            title: fishbone?.head?.title || server?.project?.title || '',
            goal: goalMeta.goal || goalDraft.card?.question || '',
            draft: goalDraft.card?.title || '',
          }),
        })
      }
      const moduleId = target.module || selectedModule || ''
      const branchId = target.branch || selectedRib || ''
      const rib = ribs.find((item) => item && item.id === branchId && item.module === moduleId)
      if (rib) return selectRib(rib)
      if (spine.some((item) => item && item.id === moduleId)) return openModuleWorkspace(moduleId)
      setToast('请先选择一个主支、分支或研究目标，再打开原生对话')
    }

    /** 将用户当前会话绑定到本工作台；拒绝覆盖其他工作台的归属。 */
    const attachCurrentSession = React.useCallback(async () => {
      if (!hostService || typeof hostService.currentSession !== 'function') return false
      try {
        const myId = getWorkbenchId()
        const cur = hostService.currentSession()
        if (!cur) return false
        let attached = false
        if (typeof hostService.commit === 'function') {
          await hostService.commit((state) => {
            if (!state) return
            const owner = state.sessionBindings?.[cur]
            if (owner && owner !== myId) throw new Error('该会话属于另一个工作台，不能在此处绑定')
            state.sessionBindings = state.sessionBindings || {}
            state.recentSessions = state.recentSessions || {}
            state.sessionBindings[cur] = myId
            state.recentSessions[myId] = cur
            attached = true
          })
        } else if (typeof hostService.ownsSession === 'function') {
          attached = hostService.ownsSession(cur)
        }
        if (!attached) return false
        if (typeof hostService.showSession === 'function') await hostService.showSession(cur)
        else if (typeof hostService.openSession === 'function') await hostService.openSession(cur)
        else if (typeof hostService.ensureSession === 'function') await hostService.ensureSession({ sessionId: cur })
        return true
      } catch (problem) {
        setToast(`无法打开当前会话：${networkMessage(problem)}`)
        return false
      }
    }, [hostService, injected.entry])

    const hasReportedHostDiagnostics = React.useRef(false)
    /** 正在进行会话切换的 key（避免连点重复建会话）。 */
    const switchingSessionFor = React.useRef('')

    /**
     * v3.18：点击任意一级（研究目标 / 主支 / 分支）→ 切到它**自己的**会话。
     *
     * 规则：
     *   ① 该级已绑定过会话 → 直接 `showSession` 恢复它的对话历史（这就是「点哪看哪」）；
     *   ② 没绑定过 → 新建一个会话、建立绑定，并把「前序主支结果 → 本主支结果 →
     *      祖先分支链 → 本分支任务」的继承链上下文注入输入框（空会话也有起点）。
     *
     * 绑定持久化在 `<project>/control/rdw-rib-meta.json` 的 `sessionOf`，
     * 换窗口/重启后仍然记得每个节点对应哪个会话。
     */
    const openSessionForNode = React.useCallback(
      async (key, options = {}) => {
        const targetRoot = String(rootPath || '').trim()
        if (!targetRoot) return null
        const normalized = typeof key === 'string' ? key.trim() : ''
        if (!normalized) return null

        // 点节点 = 回到这个节点自己的会话；退出「动作入口会话」的聚焦。
        if (!normalized.startsWith('action:')) {
          setSessionFocus('')
          // 目标卡编辑器只在「看目标」时需要；点开节点会话就收起它，让原生会话拿回整栏。
          setGoalOpen(false)
        }

        /**
         * Web 槽位路径（本机 DSH）：没有 desktopWorkbenches，但有官方
         * `sessions.create` / `uiWorkspace.openSession`。
         * 走桥：已绑定就切过去；没绑定就新建 → 注入递归上下文 → 落盘绑定 → 切过去。
         * 递归谱系由 host `/node-lineage` 编译，就在 options.contextText 里。
         */
        const bridge = typeof injected !== 'undefined' && injected ? injected.sessionBridge : null
        if (!hostService) {
          if (!bridge || bridge.available !== true) {
            setToast('宿主未提供原生会话能力；请在 DSH 原生对话里继续这个节点')
            return null
          }
          const contextVersion = projectContextVersion.current
          const isStillCurrent = () =>
            alive.current &&
            projectContextVersion.current === contextVersion &&
            sameProjectRoot(currentRootRef.current, targetRoot)
          try {
            // 与「选中节点自动绑定」effect 共用同一个在建标记：避免两边同时新建。
            if (creatingNodeRef.current.has(normalized)) return null
            creatingNodeRef.current.add(normalized)
            let result = null
            try {
              result = await ensureNodeSession(bridge, {
                key: normalized,
                cwd: targetRoot,
                // 不切换宿主主面板：openSession 会把工作台顶掉，中栏靠 SessionProvider 绑定。
                switchView: false,
                lookupBinding: async (nodeKey) => {
                  const got = await postRibOp({ project: targetRoot, op: 'session-get', key: nodeKey })
                  const id = got && got.ok && typeof got.sessionId === 'string' ? got.sessionId : ''
                  if (!id) return null
                  // 旧绑定可能已经失效：先试 retain，宿主明确说 unknown session 才当过期重建。
                  const probe = bridge.retainSession(id)
                  if (probe) {
                    bridge.releaseSession(probe)
                    return id
                  }
                  const reason = bridge.lastRetainError || ''
                  return /unknown session/i.test(reason) ? null : id
                },
                saveBinding: async (nodeKey, sessionId) => {
                  await postRibOp({ project: targetRoot, op: 'session-bind', key: nodeKey, sessionId })
                },
                buildContext: async () => (typeof options.contextText === 'string' ? options.contextText : ''),
              })
            } finally {
              creatingNodeRef.current.delete(normalized)
            }
            if (!isStillCurrent()) return null
            refreshHostSession()

            /**
             * 上下文过期检查（RSI 环的「结果更新 → 下级上下文更新」）。
             *
             * 只在「已绑定复用」时比对指纹：新建会话在建会话流程里已注入。
             * 指纹变化说明上级成果被验收了，此时把最新递归上下文重新注入同一会话
             * （queue 模式，不打断正在跑的轮次），并明确告知用户。
             */
            const fingerprint =
              typeof options.lineageFingerprint === 'string' ? options.lineageFingerprint : ''
            if (fingerprint) {
              const stored = lineageFingerprintRef.current[normalized]
              if (stored === undefined || result.created) {
                lineageFingerprintRef.current[normalized] = fingerprint
              } else if (stored !== fingerprint && typeof options.contextText === 'string' && options.contextText) {
                // 只预填草稿，不自动发送：用户明确要求点击不要自动开始（省 token）。
                const reinjected =
                  typeof bridge.setSessionDraft === 'function'
                    ? bridge.setSessionDraft(result.sessionId, options.contextText)
                    : false
                lineageFingerprintRef.current[normalized] = fingerprint
                if (isStillCurrent()) {
                  setToast(
                    reinjected
                      ? `${options.label || normalized}：上级分支成果已更新，最新递归上下文已预填到输入框（未发送）`
                      : `${options.label || normalized}：上级分支成果已更新，但预填输入框失败；请在该会话中手动补上下文`,
                  )
                }
                return result.sessionId
              }
            }
            if (result.created) {
              setToast(
                result.injected
                  ? `${options.label || normalized}：已新建独立会话，递归分支结果已预填到输入框（未发送）`
                  : `${options.label || normalized}：已新建独立会话，但上下文预填失败；可再次点开重试`,
              )
            } else if (options.alwaysInject && options.contextText) {
              // 入口要求每次点开都带脚手架：只预填草稿，等研究者按回车再发送。
              const reinjected =
                typeof bridge.setSessionDraft === 'function'
                  ? bridge.setSessionDraft(result.sessionId, options.contextText)
                  : false
              setToast(
                reinjected
                  ? `${options.label || normalized}：已切到该节点的独立会话，脚手架已预填（未发送，按回车才开始）`
                  : `${options.label || normalized}：已切到该节点的独立会话；脚手架预填失败`,
              )
            } else {
              setToast(`${options.label || normalized}：已切到该节点的独立会话（历史记录已恢复，未自动发送）`)
            }
            return result.sessionId
          } catch (problem) {
            if (isStillCurrent()) {
              setToast(`${options.label || normalized}：无法打开该节点会话（${networkMessage(problem)}）`)
            }
            return null
          }
        }

        const contextVersion = projectContextVersion.current
        const isProjectCurrent = () =>
          alive.current &&
          projectContextVersion.current === contextVersion &&
          sameProjectRoot(currentRootRef.current, targetRoot)
        const token = { project: normalizeProjectRootIdentity(targetRoot), contextVersion, key: normalized }
        const isCurrent = () => isProjectCurrent() && switchingSessionFor.current === token
        const assertCurrent = () => {
          if (!isCurrent()) {
            const problem = new Error('会话操作已因项目切换而取消')
            problem.code = 'E_STALE_SESSION_CONTEXT'
            throw problem
          }
        }
        const isStale = (problem) => problem && problem.code === 'E_STALE_SESSION_CONTEXT'
        const pending = switchingSessionFor.current
        if (pending && pending.project === token.project && pending.contextVersion === contextVersion && pending.key === normalized) return null
        if (!isProjectCurrent()) return null
        switchingSessionFor.current = token
        try {
          // ① 查已有绑定
          let bound = null
          try {
            assertCurrent()
            const got = await postRibOp({ project: targetRoot, op: 'session-get', key: normalized })
            assertCurrent()
            if (got && got.ok && got.sessionId) bound = got.sessionId
          } catch (problem) {
            assertCurrent()
            /* 查不到就按未绑定处理 */
          }
          // 兼容旧版 key：`branch:<id>` → 现在带主支前缀 `branch:<module>/<id>`
          if (!bound && normalized.startsWith('branch:')) {
            const legacy = `branch:${normalized.split('/').pop()}`
            if (legacy !== normalized) {
              try {
                assertCurrent()
                const got = await postRibOp({ project: targetRoot, op: 'session-get', key: legacy })
                assertCurrent()
                if (got && got.ok && got.sessionId) {
                  bound = got.sessionId
                  // 迁移到新 key，下次直接用
                  try {
                    assertCurrent()
                    await postRibOp({ project: targetRoot, op: 'session-bind', key: normalized, sessionId: bound })
                    assertCurrent()
                  } catch (problem) {
                    assertCurrent()
                    /* 迁移失败也照常使用 */
                  }
                }
              } catch (problem) {
                assertCurrent()
                /* ignore */
              }
            }
          }

          const myId = getWorkbenchId()
          const reveal = async (sessionId) => {
            assertCurrent()
            if (!sessionId) return false
            if (typeof hostService.commit === 'function') {
              assertCurrent()
              await hostService.commit((state) => {
                assertCurrent()
                if (!state) return
                const owner = state.sessionBindings?.[sessionId]
                if (owner && owner !== myId) {
                  throw new Error('该任务的历史会话属于另一个工作台，请在原工作台中打开')
                }
                state.sessionBindings = state.sessionBindings || {}
                state.recentSessions = state.recentSessions || {}
                state.sessionBindings[sessionId] = myId
                state.recentSessions[myId] = sessionId
              })
              assertCurrent()
            }
            if (typeof hostService.showSession === 'function') {
              assertCurrent()
              await hostService.showSession(sessionId)
              assertCurrent()
            } else if (typeof hostService.openSession === 'function') {
              assertCurrent()
              await hostService.openSession(sessionId)
              assertCurrent()
            } else if (typeof hostService.ensureSession === 'function') {
              assertCurrent()
              await hostService.ensureSession({ sessionId })
              assertCurrent()
            } else if (hostService.ctx?.uiWorkspace?.openSession) {
              assertCurrent()
              await hostService.ctx.uiWorkspace.openSession(sessionId)
              assertCurrent()
            }
            return isCurrent()
          }

          const currentId = () => {
            try {
              return typeof hostService.currentSession === 'function' ? hostService.currentSession() || '' : ''
            } catch {
              return ''
            }
          }
          /**
           * 等宿主真正把该会话保留到主视图。
           *
           * showSession/openSession 只是发起切换，retainedBy.mainView 稍后才落定；
           * 不等确认就提示「历史记录已恢复」，会出现绿色提示与「未连接」并存的假成功。
           */
          const waitForHostSession = async (sessionId, timeoutMs = 2500) => {
            assertCurrent()
            if (!sessionId) return false
            const startedAt = Date.now()
            for (;;) {
              assertCurrent()
              if (currentId() === sessionId) return true
              if (Date.now() - startedAt >= timeoutMs) return false
              await new Promise((done) => setTimeout(done, 100))
              assertCurrent()
            }
          }
          const writeContextTo = async (target, text) => {
            assertCurrent()
            if (typeof target !== 'string' || !target.trim() || !text) return false
            const sessionId = target.trim()
            for (let i = 0; i < 12 && currentId() !== sessionId; i += 1) {
              await new Promise((done) => setTimeout(done, 150))
              assertCurrent()
            }
            // Do not write through any channel until the host confirms the target is active.
            assertCurrent()
            if (currentId() !== sessionId) return false
            const body = String(text)
            const write = async (attempt = 0) => {
              assertCurrent()
              if (currentId() !== sessionId) return false
              if (injectTextToComposer(body, sessionId)) return true
              if (attempt >= 6) return false
              await new Promise((done) => setTimeout(done, 130))
              assertCurrent()
              return write(attempt + 1)
            }
            return write()
          }

          // ① 已绑定：直接切换并呈现历史，不注入、不覆盖任何上下文
          if (bound) {
            assertCurrent()
            let stillExists = true
            try {
              assertCurrent()
              const listed = hostService.ctx?.sessions?.list?.getSnapshot?.()
              const byId = listed && listed.byId ? listed.byId : null
              if (byId && Object.keys(byId).length > 0) {
                stillExists = Boolean(byId[bound])
              }
            } catch {
              stillExists = true
            }
            if (stillExists) {
              assertCurrent()
              const revealed = await reveal(bound)
              assertCurrent()
              if (!revealed) return null
              refreshHostSession()
              const activated = await waitForHostSession(bound)
              assertCurrent()
              refreshHostSession()
              if (!activated) {
                assertCurrent()
                setToast(
                  `${options.label || normalized}：已请求打开该节点已绑定的会话，但宿主尚未把该会话切到主视图；` +
                    `请确认会话存在后从左侧会话列表打开，或稍后再点一次`,
                )
                return null
              }
              let injected = false
              if (options.alwaysInject && options.contextText) {
                assertCurrent()
                injected = await writeContextTo(bound, options.contextText)
                assertCurrent()
              }
              assertCurrent()
              setToast(
                options.alwaysInject
                  ? injected
                    ? `${options.label || normalized}：已切到该节点的独立会话，讨论提示词已填入对话框`
                    : `${options.label || normalized}：已恢复独立会话，但未注入提示词；请在该会话中手动粘贴提示词`
                  : `${options.label || normalized}：已切到该节点的独立会话（历史记录已恢复）`,
              )
              return options.alwaysInject && options.contextText && !injected ? null : bound
            }
            bound = null
          }

          /**
           * ② 未绑定 → **按官方路径真正新建一个会话**。
           *
           * 依据 DSH 官方工作台参考实现（workbench/.ref/dwb-client.js）：
           *
           *   ensureSession({ folder }) 内部 =
           *     ctx.workspaces.create({ path: folder })   // 按项目目录建/取工作区（不弹框）
           *     ctx.sessions.create({ workspaceId })      // 每次新建一个会话
           *     uiWorkspace.openSession(sessionId)        // 打开它
           *
           * 会弹「Select Workspace Directory」的只有 `uiWorkspace.pickDirectory()`
           * （即 newWorkspaceSession 那条路），我们**绝不调用它**。
           * 所以用 ensureSession({folder: 项目目录}) 既能新建会话，又不会弹目录框。
           */
          const currentNow = (() => {
            try {
              return (
                (typeof hostService.currentSession === 'function' ? hostService.currentSession() : null) ||
                hostService.lastSession ||
                hostService.nativeLocation?.sessionId ||
                ''
              )
            } catch {
              return ''
            }
          })()
          const pickId = (payload) =>
            (payload &&
              (typeof payload === 'string'
                ? payload
                : payload.sessionId ||
                  payload.id ||
                  (payload.session && (payload.session.id || payload.session.sessionId)))) ||
            ''

          const tryCreateSession = async () => {
            // ① 官方封装：ensureSession({folder}) —— 首选
            if (typeof hostService.ensureSession === 'function' && targetRoot) {
              try {
                assertCurrent()
                const created = await hostService.ensureSession({ folder: targetRoot })
                assertCurrent()
                const id = pickId(created)
                if (id && id !== currentNow) return id
              } catch (problem) {
                assertCurrent()
                /* 落到下面的细粒度路径 */
              }
            }
            // ② 细粒度：按项目目录建/取工作区 → 建会话（同样不涉及目录选择框）
            const ctx = hostService.ctx
            if (ctx && ctx.workspaces && ctx.sessions && targetRoot) {
              try {
                assertCurrent()
                const workspace = await ctx.workspaces.create({ path: targetRoot })
                assertCurrent()
                const workspaceId =
                  (workspace && (workspace.workspaceId || workspace.id)) || ''
                if (workspaceId) {
                  assertCurrent()
                  const created = await ctx.sessions.create({ workspaceId })
                  assertCurrent()
                  const id = pickId(created)
                  if (id && id !== currentNow) return id
                }
              } catch (problem) {
                assertCurrent()
                /* ignore */
              }
            }
            // ③ 最后才用自适应候选（含兼容旧宿主）
            assertCurrent()
            const candidates = discoverSessionCreator()
            if (!Array.isArray(candidates)) return ''
            const score = (method) =>
              /create|new|spawn/i.test(method) ? 0 : /open|start|begin/i.test(method) ? 1 : 2
            for (const cand of candidates.slice().sort((a, b) => score(a.method) - score(b.method))) {
              for (const args of [[], [{ folder: targetRoot }], [targetRoot]]) {
                try {
                  assertCurrent()
                  const created = await cand.target[cand.method](...args)
                  assertCurrent()
                  const id = pickId(created)
                  if (id && id !== currentNow) return id
                } catch (problem) {
                  assertCurrent()
                  /* 试下一种形态 */
                }
              }
            }
            return ''
          }

          assertCurrent()
          let created = ''
          try {
            created = await tryCreateSession()
            assertCurrent()
          } catch (problem) {
            assertCurrent()
            created = ''
          }

          if (created) {
            let savedBinding = false
            try {
              assertCurrent()
              const saved = await postRibOp({ project: targetRoot, op: 'session-bind', key: normalized, sessionId: created })
              assertCurrent()
              savedBinding = Boolean(
                saved && saved.ok === true && saved.key === normalized && saved.sessionId === created,
              )
            } catch (problem) {
              assertCurrent()
              savedBinding = false
            }
            if (!savedBinding) {
              assertCurrent()
              setToast(
                `${options.label || normalized}：会话已创建，但节点绑定未能保存；未注入上下文，请检查项目状态后重试`,
              )
              return null
            }
            assertCurrent()
            const revealed = await reveal(created)
            assertCurrent()
            if (!revealed) return null
          }

          const activated = created ? await waitForHostSession(created) : false
          assertCurrent()
          refreshHostSession()
          let injected = false
          if (activated && options.contextText) {
            assertCurrent()
            injected = await writeContextTo(created, options.contextText)
            assertCurrent()
          }
          assertCurrent()
          if (created && activated) {
            setToast(
              injected
                ? `${options.label || normalized}：已新建该节点的独立对话，并按继承链注入上下文`
                : `${options.label || normalized}：已创建独立会话，但未注入上下文；请确认该会话已打开后手动粘贴`,
            )
          } else if (created) {
            setToast(
              `${options.label || normalized}：已创建独立会话，但宿主尚未把该会话切到主视图；` +
                `请从左侧会话列表打开，或稍后再点一次`,
            )
          } else {
            setToast(
              `${options.label || normalized}：未能创建或确认独立会话，未注入任何上下文；` +
                `请手动新建会话并绑定到该节点后，再将上下文粘贴到该会话`,
            )
          }
          return options.alwaysInject && options.contextText && !injected ? null : created || null
        } catch (problem) {
          if (isCurrent() && !isStale(problem)) setToast(`打开原生对话失败：${networkMessage(problem)}`)
          return null
        } finally {
          if (switchingSessionFor.current === token) switchingSessionFor.current = ''
        }
      },
      [hostService, injected.entry, rootPath, injectTextToComposer],
    )

    /**
     * 打开某个「沟通入口」自己的独立原生会话（独立智能体）。
     *
     * 需求：每个分支/主支/研究目标有独立会话之外，工作台里**任何一个能与研究者
     * 沟通的按钮**（研究目标讨论、AI 主线讨论、分支指令……）也要能拥有自己的会话，
     * 而不是全部复用节点会话或宿主的「当前会话」。
     *
     * 做法：
     *   ① 生成 `action:<id>` 键（与宿主 normalizeSessionKey 同一套规则）；
     *   ② 把入口自带上下文登记到 actionSessionsRef，中栏 effect 建会话时直接用它；
     *   ③ 把中栏聚焦到该键（覆盖当前选中节点），并等待会话就绪后返回 sessionId。
     *
     * 人类判断（满意/驳回/确认）仍走原来的弹窗与人工按钮，不会被这个会话替代。
     */
    const openActionSession = React.useCallback(
      async (actionId, options = {}) => {
        const targetRoot = String(rootPath || '').trim()
        if (!targetRoot) {
          setToast('请先打开一个课题项目')
          return null
        }
        const key = actionKeyOf(actionId)
        const label = String(options.label || '').trim() || '该入口'
        if (!key) {
          setToast(`${label}：入口标识不合法，无法创建独立会话`)
          return null
        }
        const entry = {
          label,
          contextText: typeof options.contextText === 'string' ? options.contextText : '',
          alwaysInject: options.alwaysInject === true,
        }
        actionSessionsRef.current.set(key, entry)
        const id = key.slice('action:'.length)
        setActionSessionLabels((previous) => (previous[id] === label ? previous : Object.assign({}, previous, { [id]: label })))
        // 目标卡编辑器占着中栏时先收起，否则用户看不到刚打开的会话。
        setGoalOpen(false)
        setMiddleTab('chat')
        // 已经停在这个入口：React 不会因为没有状态变化重跑 effect，先确认绑定。
        if (sessionFocus === key) {
          try {
            const got = await postRibOp({ project: targetRoot, op: 'session-get', key })
            if (got && got.ok && typeof got.sessionId === 'string' && got.sessionId) return got.sessionId
          } catch {
            /* 查不到就按「需要重试」处理 */
          }
          // 同一个入口但会话没建起来（上次失败/绑定丢失）：清空再设回，强制 effect 重建，
          // 否则用户再点一次按钮会完全没反应。
          setSessionFocus('')
          await new Promise((done) => setTimeout(done, 0))
          setSessionFocus(key)
          return waitForSessionReady(key)
        }
        setSessionFocus(key)
        return waitForSessionReady(key)
      },
      [rootPath, sessionFocus, waitForSessionReady],
    )

    /** 中栏当前会话的人类可读描述（徽标用）：动作入口显示入口名，节点显示节点名。 */
    const activeSessionInfo = React.useMemo(
      () => describeSessionKey(activeSessionKey, { labels: actionSessionLabels }),
      [activeSessionKey, actionSessionLabels],
    )

    /**
     * 传给中栏的会话问题：显式错误优先；已拿到引用但宿主没有 SessionProvider
     * 也要说清楚——否则界面看起来像「连上了但什么都不显示」。
     */
    const sessionIssueForView = React.useMemo(() => {
      if (sessionIssue && sessionIssue.message) return sessionIssue
      if (activeSessionReference && !sessionProviderAvailable) {
        return {
          key: activeSessionKey,
          message: '宿主未提供 SessionProvider，无法在面板内嵌入原生会话；请刷新页面或重启 DSH',
        }
      }
      return null
    }, [sessionIssue, activeSessionReference, sessionProviderAvailable, activeSessionKey])

    /** 退出动作入口会话，回到当前选中节点自己的会话。 */
    const exitActionSession = React.useCallback(() => {
      if (!sessionFocus) return
      setSessionFocus('')
      setToast('已回到当前节点自己的会话')
    }, [sessionFocus])

    /** 打开某节点已绑定的会话并投递一段文字（按钮 = 与该节点的智能体对话）。 */
    const promptBoundNodeSession = React.useCallback(
      async (key, text) => {
        const targetRoot = String(rootPath || '').trim()
        const body = typeof text === 'string' ? text.trim() : ''
        if (!targetRoot || !key || !body) return false
        const bridge = injected && injected.sessionBridge ? injected.sessionBridge : null
        if (!bridge || typeof bridge.promptSession !== 'function') return false
        try {
          const got = await postRibOp({ project: targetRoot, op: 'session-get', key })
          const sessionId = got && got.ok && typeof got.sessionId === 'string' ? got.sessionId : ''
          if (!sessionId) return false
          return await bridge.promptSession(sessionId, body).catch(() => false)
        } catch {
          return false
        }
      },
      [rootPath, injected],
    )

    // Host diagnostics are read-only; session activation must remain user-driven.
    React.useEffect(() => {
      if (!hostService || hasReportedHostDiagnostics.current) return
      hasReportedHostDiagnostics.current = true
      reportHostDiagnostics().catch(() => {})
    }, [hostService])

    /* --------------------------------------------------------------- 渲染 */

    const viewProps = {
      project,
      detail,
      onSelect: openDetail,
      onCloseDetail: closeDetail,
      onRetryDetail: openDetail,
      onAction: openActionDialog,
      onCreate: openCreate,
      createEnabled,
      busy,
    }

    const oldResultsViewProps = {
      project,
      results,
      resultsLoading,
      resultsError,
      resultsAvailable,
      busy,
      onSelect: openDetail,
      onAction: openActionDialog,
      detail,
      onCloseDetail: closeDetail,
      onRetryDetail: openDetail,
      expandedResults,
      expandedLimitations,
      onToggleKeyResults: toggleResultExpanded,
      onToggleLimitations: toggleResultLimitations,
    }

    const contentNode = h(
      'div',
      null,
      !contentAvailable
        ? h('div', { style: STYLES.noticeBanner }, CONTENT_UPGRADE_NOTICE)
        : null,
      !contentAvailable
        ? resultsAvailable
          ? renderResultsView(h, oldResultsViewProps)
          : h(
              'div',
              { style: { ...STYLES.muted, padding: '10px 0' } },
              '当前宿主没有提供 /results 与 /content，请重启 DSH 加载新版宿主后再使用内容页。',
            )
        : renderContentView(h, {
            content,
            contentLoading,
            contentError,
            busy,
            detail: contentDetail,
            networkError: content && typeof content.networkError === 'string' ? content.networkError : '',
            onRetry: () => loadContent(rootPath),
            onPublish: publishProject,
            onPull: pullMessages,
            onLoadExample: () => {
              const ex = (health && health.example) || ''
              if (ex) {
                setProjectInput(ex)
                saveProjectConfig(ex)
              }
            },
            onOpenDetail: openContentResult,
            onOpenHandoff: openContentHandoff,
            onUnsubmit: unsubmitHandoff,
            onReview: reviewResult,
            onReviewItem: reviewPendingItem,
            onIdea: openIdea,
            onCloseDetail: () => setContentDetail(null),
            onRetryHandoff: openContentHandoff,
            fileModal,
            onOpenFile: openFileModal,
            onCloseFileModal: closeFileModal,
            onOpenSidebar: openSidebar,
            onOpenBranchWork: openBranchWorkModal,
            onCloseBranchWorkModal: closeBranchWorkModal,
            onDirectiveChange,
            onSendDirective: sendBranchDirective,
            onOpenExternal: openExternal,
            onGoEngineering: () => {
              setContentDetail(null)
              setEngTab('handoffs')
              setView('engineering')
            },
          }),
    )

    const networkNode = !contentAvailable
      ? h(
          'div',
          null,
          h('div', { style: STYLES.noticeBanner }, NETWORK_UPGRADE_NOTICE),
          h(
            'div',
            { style: { ...STYLES.muted, padding: '6px 0' } },
            '项目网络需要新版宿主提供 /content（TeamMCP digest）。工程页与旧结果页仍可正常使用。',
          ),
        )
      : renderNetworkView(h, {
          content,
          contentLoading,
          contentError,
          busy,
          run,
          onRefresh: refreshContent,
          onPublish: publishProject,
          onPull: pullMessages,
          onReviewItem: reviewPendingItem,
          onOpenHandoff: openContentHandoff,
          expandedProjects,
          onToggleProject: toggleNetworkProject,
        })

    const engineeringNodes = {
      dag: renderDagView(h, viewProps),
      handoffs: renderHandoffsView(
        h,
        Object.assign({}, viewProps, {
          statusFilter,
          setStatusFilter,
          moduleFilter,
          setModuleFilter,
          plainStatus: true,
        }),
      ),
      control: renderControlView(
        h,
        Object.assign({}, viewProps, {
          health,
          config,
          verify: server && server.verify ? server.verify : null,
          cliError: server && typeof server.cliError === 'string' ? server.cliError : '',
          runs,
          run,
          selectedRunId,
          onSelectRun: setSelectedRunId,
          onVerify: () => execute({ action: 'verify' }),
          onReport: () => execute({ action: 'report' }),
          onStateSet: submitStateForm,
          stateForm,
          setStateForm,
          projectInput,
          setProject: setProjectInput,
          onSaveConfig: saveProjectConfig,
        }),
      ),
      overview: renderOverviewView(h, viewProps),
    }

    /* 项目流程视图的公共 props（三栏舞台与底部抽屉共用，避免两处参数漂移）。 */
    const goalCardNode = goalOpen
      ? renderGoalCardView(h, {
          card: goalDraft.card,
          layers: goalDraft.layers,
          goal: goalMeta.goal,
          missing: goalMeta.missing,
          falsifiable: goalMeta.falsifiable,
          busy: goalBusy || mainlineBusy,
          onField: changeGoalField,
          onLayer: changeGoalLayer,
          onSyncGoal: syncGoalFromCard,
          onCopyPrompt: async () => {
            closeGoalCard()
            setSelectedModule('__goal__')
            setSelectedRib(null)
            setRibWorkData(null)
            await startGoalDiscussion()
          },
          onClose: closeGoalCard,
        })
      : null

    const fishboneCommonProps = {
      goalCardNode,
      fishbone,
      loading: fishboneLoading,
      error: fishboneError,
      selectedModule,
      selectedRib,
      hiddenSpine: fishbone && Array.isArray(fishbone.hiddenSpine) ? fishbone.hiddenSpine : [],
      onRestoreHiddenModules: restoreHiddenModules,
      session: sessionView,
      displayMode: fishboneDisplayMode,
      setDisplayMode: setFishboneDisplayMode,
      onSelectModule: (moduleId) => openModuleWorkspace(moduleId),
      onSelectRib: selectRib,
      // v3.9：主支行内联操作（↑ ↓ ×）与右键菜单共用同一组处理函数
      onMoveModule: (moduleId, offset) => moveModule(moduleId, offset),
      onRemoveModule: (moduleId) => removeModule(moduleId),
      onAddModule: openAddModuleDialog,
      onRenameModule: (moduleId, currentName) =>
        setModuleDialog({ mode: 'rename', moduleId, id: moduleId, name: currentName || moduleId, error: '' }),
      onRefresh: () => loadFishbone(rootPath),
      onSprout: (moduleHint, fromRib) => openSproutDialog(moduleHint || selectedModule, fromRib),
      onSproutHere: (moduleId, fromRib) => openSproutDialog(moduleId, fromRib),
      onGraft: openGraftDialog,
      busy,
      conversationNode,
      // 中栏当前会话身份（节点 or 动作入口），用于徽标与「返回节点会话」。
      activeSession: activeSessionInfo,
      onExitActiveSession: exitActionSession,
      // 主动提示（只读）：点一条 → 选中对应节点并打开它的会话，触发上下文重新注入。
      notices,
      noticesObserveOnly,
      // 已过期的确认（上游变化）：只展示，需研究者重新审阅。
      staleApprovals,
      evidenceGates,
      onOpenNotice: (notice) => {
        if (!notice || typeof notice !== 'object') return
        const moduleId = String(notice.module || '')
        const branchId = String(notice.branch || '')
        if (!moduleId) return
        setSelectedModule(moduleId)
        if (branchId) {
          setSelectedRib(branchId)
          if (rootPath) {
            const key = `branch:${moduleId}/${branchId}`
            fetchNodeLineage(rootPath, key)
              .then((payload) => {
                const lineageText = payload && payload.ok && payload.prompt ? payload.prompt : ''
                const fingerprint = payload && typeof payload.fingerprint === 'string' ? payload.fingerprint : ''
                return openSessionForNode(key, {
                  label: `分支 ${branchId}`,
                  contextText: buildBranchContextText(moduleId, branchId, branchId, lineageText),
                  lineageFingerprint: fingerprint,
                })
              })
              .catch(() => {})
          }
        } else {
          setSelectedRib(null)
        }
      },
      onOpenFile: openFileModal,
      onOpenSidebar: openSidebar,
      chatOpen: false,
      // v3.24：右侧空壳侧栏移除，对话在中栏；按钮只提示定位
      onToggleChat: () => {
        setToast('对话区已在中栏（项目正文区），此处不再弹出右侧侧栏')
      },
      directiveDraft: sessionDraft,
      onDraftChange: onDirectiveChange,
      onSendDirective: sendBranchDirective,
      sending: sessionSending,
      composerModel,
      onSelectModel: setComposerModel,
      composerPermission,
      onSelectPermission: setComposerPermission,
      activeDropdown,
      onToggleDropdown: (name) => setActiveDropdown((prev) => (prev === name ? null : name)),
      /* v3.5 交互系统 2.0 回调 */
      onContextMenu,
      onHoverRib,
      onHoverRibLeave,
      onPhantomSprout,
      onDeleteRib: deleteRib,
      onUndo: doUndo,
      onRedo: doRedo,
      onShowShortcuts: () => setShortcutsOpen(true),
      inlineSprout: Boolean(inlineSprout),
      undoCount: undoStack.length,
      redoCount: redoStack.length,
      recycleCount: fishbone && Array.isArray(fishbone.recycleBin) ? fishbone.recycleBin.length : 0,
      onOpenRecycle: () => setRecycleOpen(true),
      sessionBound,
      // 中栏正在连接/切换绑定会话：界面显示「连接中…」并盖住回退槽位，避免露串台内容。
      sessionPending,
      // 连不上的真实原因 + 手动重试入口（不静默失败）。
      sessionIssue: sessionIssueForView,
      onRetrySession: () => setSessionRetryNonce((previous) => previous + 1),
      canStartChat,
      onStartChat: startChat,
      onAttachSession: attachCurrentSession,
      /* v3.10.2 长文本折叠：目标卡正文与任务综合条说明 */
      collapsedText,
      onToggleCollapsedText: toggleCollapsedText,
      middleTab,
      onSelectMiddleTab: setMiddleTab,
      middleMode,
      onSelectMiddleMode: setMiddleMode,
      ribWork: ribWorkData || (injected && injected.ribWork) || null,
      onSproutFromMessage: sproutFromMessage,
      onShowMessageSprout: (payload) => setMsgSprout(payload),
      onMountContext: mountContextToSession,
      onAutoSprout: autoSproutFromMessage,
      /* v3.8 · 本分支的文献（Zotero）：搜索挂载 / 合集导入 / 定位 */
      zotero: zoteroData,
      zoteroError,
      zoteroBusy: Boolean(zoteroBusy || zoteroLoading),
      zoteroSearch,
      zoteroCollectionOpen,
      onZoteroSearchChange: setZoteroSearch,
      onZoteroSearchSubmit: zoteroSearchSubmit,
      onZoteroAttach: zoteroAttach,
      onZoteroDetach: zoteroDetach,
      onZoteroLocate: zoteroLocate,
      onZoteroImportCollection: zoteroImportCollection,
      onZoteroToggleCollections: () => setZoteroCollectionOpen((prev) => !prev),
      onZoteroRefresh: zoteroRefresh,
      /* v3.10 · 研究目标点开 → 好问题卡编辑器（八层审计 + good-question） */
      onOpenGoalCard: openGoalCard,
      /* v3.27 · 研究目标作为「第 0 个主支」：点它切到**目标节点自己的**会话。
         注意：「开始研究目标讨论」是另一个入口，拥有自己的 action 会话。 */
      onSelectGoalSession: () => {
        setSelectedModule('__goal__')
        setSelectedRib(null)
        setRibWorkData(null)
        setSessionView(null)
        setMiddleTab('chat')
        if (!rootPath) return
        const fishboneHead = fishbone && fishbone.head && typeof fishbone.head === 'object' ? fishbone.head : {}
        return openSessionForNode('goal', {
          label: '研究目标',
          contextText: buildGoalDiscussionPrompt({
            title: fishboneHead.title || (server && server.project && server.project.title) || '',
            goal: goalMeta.goal || (goalDraft.card && goalDraft.card.question) || '',
            draft: (goalDraft.card && goalDraft.card.title) || '',
          }),
          // 点目标 = 明确要开始/继续讨论：即使已绑定也把脚手架再注入一次。
          alwaysInject: true,
        })
      },
      onScaffoldRecommended: scaffoldRecommendedModules,
      mainlineBusy,
      mainlineDisabled: Boolean(busy || goalBusy || mainlineBusy),
      mainlineProgress: mainlineRun && sameProjectRoot(mainlineRun.project, rootPath) ? mainlineRun.run.json : null,
    }

    /* v4：三栏舞台只渲染三栏（外壳 .rdw-stage 承载网格）。 */
    const fishboneStageProps = Object.assign({}, fishboneCommonProps, { mode: 'stage' })
    /* v4：底部抽屉只渲染全景骨架 + 分支表。 */
    const fishboneDrawerProps = Object.assign({}, fishboneCommonProps, { mode: 'drawer' })

    const fishboneNode = renderFishboneView(h, fishboneCommonProps)
    const fishboneStageNode = renderFishboneView(h, fishboneStageProps)
    const fishboneDrawerNode = renderFishboneView(h, fishboneDrawerProps)

    const leaderNode = renderLeaderLogView(h, {
      leaderLog,
      loading: leaderLogLoading,
      error: leaderLogError,
      filter: leaderFilter,
      onFilter: (next) => setLeaderFilter(next || 'all'),
      onRefresh: () => loadLeaderLog(rootPath),
      busy,
    })

    // v2.7：工作区会话视图 = 整页（取代弹窗）
    const sessionNode = renderBranchSessionView(h, {
      session: sessionView,
      loading: Boolean(sessionView && sessionView.data === null && !sessionView.error),
      error: sessionView ? sessionView.error : '',
      onBack: closeSessionView,
      onSend: sendBranchDirective,
      onOpenFile: openFileModal,
      onOpenSidebar: openSidebar,
      onBuildContext: buildContext,
      onClearContext: clearRibContext,
      onOpenSibling: openSiblingRib,
      onMessageSibling: (row) => setRibMessage({ target: row, text: '' }),
      onOpenBranch: (rib) => selectRib(rib),
      onSprout: (moduleHint, fromRib) => openSproutDialog(moduleHint || (sessionView && sessionView.module), fromRib),
      canGraft: Boolean(
        sessionView && sessionView.branch && Array.isArray(fishbone && fishbone.ribs) &&
        fishbone.ribs.some((item) => item && item.id === sessionView.branch && item.stream && item.status !== 'ACCEPTED' && item.status !== 'REJECTED'),
      ),
      onGraft: () => sessionView && sessionView.branch && openGraftDialog(sessionView.branch),
      busy,
      directiveDraft: sessionDraft,
      onDraftChange: onDirectiveChange,
      sending: sessionSending,
      openSections,
      onToggleSection: (key) => setOpenSections((prev) => Object.assign({}, prev, { [key]: !(prev && prev[key]) })),
    })

    const projectsHubNode = renderProjectsHubView(h, {
      projects: projectsRegistry,
      trashProjects: projectsTrash,
      activeProjectRoot: rootPath,
      currentProject: project,
      busy: Boolean(busy),
      searchQuery: hubSearch,
      onSearchChange: setHubSearch,
      phaseFilter: hubPhaseFilter,
      onPhaseFilterChange: setHubPhaseFilter,
      categoryFilter: hubCategoryFilter,
      onCategoryFilterChange: setHubCategoryFilter,
      sharedItems: crossProjectSharedItems,
      onOpenProject: openProjectFromHub,
      onRemoveProject: requestRemoveProject,
      onRequestRemoveProject: requestRemoveProject,
      onRestoreProject: restoreProjectFromTrash,
      onPurgeProject: requestPurgeProject,
      onCreateProject: () => openCreate({ kind: 'init' }),
      onImportProject: () => setImportDialog({ path: '', error: '' }),
      onLoadExample: () => loadExample(health && health.example),
      onRefresh: () => refreshStateAndData(rootPath),
      onIdea: openIdea,
    })

    /**
     * 首用 / 无项目引导。
     * 规范 4.2：工作台必须自己设计首次进入与无会话状态，不依赖宿主的通用引导；
     * 也不得在首次进入时自动创建会话——这里只给三条可执行的路。
     */
    const welcomeNode = h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
      projectsHubNode,
      h(
        'div',
        { style: { ...STYLES.card, marginTop: 4 } },
        h('div', { style: { fontSize: 15, fontWeight: 700, marginBottom: 4 } }, WELCOME_COPY.title),
        h('div', { style: { ...STYLES.muted, lineHeight: 1.7 } }, WELCOME_COPY.subtitle),
        h(
          'div',
          { style: { ...STYLES.contentGrid, marginBottom: 12 } },
          ...WELCOME_COPY.points.map(([name, description], index) =>
            h(
              'div',
              { key: `welcome-${index}`, style: STYLES.contentCard },
              h('div', { style: { fontSize: 12, fontWeight: 700 } }, name),
              h('div', { style: { ...STYLES.muted, lineHeight: 1.65 } }, description),
            ),
          ),
        ),
        h('div', { style: STYLES.sectionTitle }, '从这里开始'),
        ...[WELCOME_COPY.stepLoad, WELCOME_COPY.stepExample, WELCOME_COPY.stepCreate, WELCOME_COPY.stepChat].map(
          (line, index) => h('div', { key: `step-${index}`, style: { ...STYLES.listItem } }, `· ${line}`),
        ),
        h(
          'div',
          { style: { ...STYLES.row, gap: 8, marginTop: 10 } },
          health && health.example
            ? h(
                'button',
                { type: 'button', style: STYLES.primaryButton, disabled: Boolean(busy), onClick: () => loadExample(health.example) },
                '加载示例项目',
              )
            : null,
          createEnabled
            ? h('button', { type: 'button', style: STYLES.button, disabled: Boolean(busy), onClick: () => openCreate({ kind: 'init' }) }, '新建项目')
            : null,
        ),
      ),
    )

    const viewNode = sessionView
      ? sessionNode
      : !project
      // 首用引导由 welcomeNode 承担（规范 4.2：不用宿主通用引导）。
      ? welcomeNode
      : view === 'hub'
        ? projectsHubNode
        : view === 'fishbone'
          ? fishboneNode
          : view === 'leader'
            ? leaderNode
            : view === 'content'
              ? contentNode
              : view === 'network'
                ? fishboneNode
                : renderEngineeringView(h, {
                    tab: engTab,
                    setTab: setEngTab,
                    nodes: engineeringNodes,
                    busy,
                  })

    /* ── v4 命令面板（⌘K）：把「低频但要知道在哪」的跳转与命令集中到一处 ──
     * 动因：原设计把这些动作散在 6 个页签里，用户必须先想「这功能在哪个页签」
     * 才能操作。命令面板把「我想做什么」直接映射到「怎么执行」。 */
    const paletteItems = (() => {
      const list = []
      if (!project) return list
      // 命令
      list.push({ section: '命令', icon: '🌱', name: '新建一个分支', desc: '从当前主支或选中分支派生新分支', kbd: 'N', run: () => openSproutDialog(selectedModule, selectedRib) })
      if (selectedRib) {
        list.push({ section: '命令', icon: '↩', name: '回连当前分支', desc: '把成果接回主支', kbd: 'G', run: () => openGraftDialog(selectedRib) })
      }
      list.push({ section: '命令', icon: '⟳', name: '刷新项目流程主线', desc: '重新计算主支与分支状态', run: () => loadFishbone(rootPath) })
      list.push({ section: '命令', icon: '⚡', name: '查看待拍板项', desc: '查看需要你处理的决策', run: () => setSlideTab('agent') })
      list.push({ section: '命令', icon: '📊', name: '打开概览', desc: '统计与整体进度', run: () => setSlideTab('overview') })
      list.push({ section: '命令', icon: '⚙️', name: '打开工程（DAG/交接/校验）', desc: '工程建设视图', run: () => setSlideTab('engineering') })
      list.push({ section: '命令', icon: '🤖', name: '打开 Bot 通道（IM）', desc: 'Telegram / Webhook 远程操作项目', run: () => { setSlideTab('channel'); loadChannel(rootPath) } })
      // 跳转：主支
      const spineList = fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : []
      spineList.forEach((m) => {
        list.push({ section: '跳转 · 主支', icon: '🌿', name: `${m.id} ${m.name}`, desc: `${m.completion || 0}% 已回连 · ${(m.ribs || []).length} 根分支`, run: () => openModuleWorkspace(m.id) })
      })
      // 跳转：分支
      const ribList = fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs : []
      ribList.forEach((r) => {
        list.push({ section: '跳转 · 分支', icon: '🌱', name: `${r.id} ${r.name}`, desc: `状态 ${r.status || '—'}${r.parent ? ` · 父分支 ${r.parent}` : ''}`, run: () => selectRib(r) })
      })
      return list
    })()

    const paletteNode = paletteOpen && project
      ? h(
          'div',
          {
            className: 'rdw-palette-mask',
            role: 'presentation',
            onClick: (e) => {
              if (e && e.target === e.currentTarget) setPaletteOpen(false)
            },
          },
          h(
            'div',
            { className: 'rdw-palette', role: 'dialog', 'aria-modal': 'true', 'aria-label': '命令面板' },
            h('input', {
              className: 'rdw-palette-input',
              type: 'text',
              value: paletteQuery,
              placeholder: '跳转到项目、分支、文件，或执行命令…',
              autoFocus: true,
              'aria-label': '命令面板搜索',
              onChange: (e) => setPaletteQuery(e && e.target ? e.target.value : ''),
            }),
            h(
              'div',
              { className: 'rdw-palette-list' },
              ...(() => {
                const q = String(paletteQuery || '').trim().toLowerCase()
                const filtered = q === ''
                  ? paletteItems.slice(0, 12)
                  : paletteItems.filter((it) => `${it.name} ${it.desc} ${it.section}`.toLowerCase().includes(q)).slice(0, 16)
                if (filtered.length === 0) {
                  return [h('div', { key: 'none', className: 'rdw-pal-section', style: { padding: '14px 12px' } }, '没有匹配的项')]
                }
                let lastSection = ''
                const nodes = []
                filtered.forEach((it, idx) => {
                  if (it.section !== lastSection) {
                    lastSection = it.section
                    nodes.push(h('div', { key: `sec-${idx}`, className: 'rdw-pal-section' }, it.section))
                  }
                  nodes.push(
                    h(
                      'button',
                      {
                        key: `pal-${idx}`,
                        type: 'button',
                        className: 'rdw-pal-item',
                        onClick: () => {
                          setPaletteOpen(false)
                          setPaletteQuery('')
                          if (typeof it.run === 'function') it.run()
                        },
                      },
                      h('span', { className: 'rdw-pal-ico', 'aria-hidden': 'true' }, it.icon),
                      h(
                        'div',
                        { className: 'rdw-pal-main' },
                        h('div', { className: 'rdw-pal-name' }, it.name),
                        it.desc ? h('div', { className: 'rdw-pal-desc' }, it.desc) : null,
                      ),
                      it.kbd ? h('span', { className: 'rdw-kbd' }, it.kbd) : null,
                    ),
                  )
                })
                return nodes
              })(),
            ),
            h(
              'div',
              { className: 'rdw-palette-foot' },
              h('span', null, '↑↓ 选择'),
              h('span', null, '↵ 执行'),
              h('span', null, 'esc 关闭'),
            ),
          ),
        )
      : null

    /* ── v4 底部全景抽屉：把占首屏的 SVG 全景与分支表收进可收起抽屉 ──
     * 动因：全景图信息密度低但占高，原设计把真正要读的会话区挤到折叠线下。
     *
     * v3.7 修复（浏览器自动闭合导致的换行 bug）：
     * 旧写法把 `.rdw-drawer-acts`（含两个 <button>）嵌在**另一个 <button>** 里。
     * HTML 规范禁止 button 嵌套 button，浏览器解析时会**强制闭合外层 button**，
     * 于是操作区被抛到外壳之外、掉到第二行，视觉上抽屉栏凭空多出一行。
     * 修法：外层换成 div[role=button]，键盘可达性用 tabIndex + onKeyDown 补齐。 */
    const drawerNode = project && view === 'fishbone' && !sessionView
      ? h(
          'div',
          { className: drawerOpen ? 'rdw-drawer open' : 'rdw-drawer' },
          h(
            'div',
            {
              className: 'rdw-drawer-bar',
              role: 'button',
              tabIndex: 0,
              'aria-expanded': drawerOpen ? 'true' : 'false',
              onClick: () => setDrawerOpen((prev) => !prev),
              onKeyDown: (e) => {
                if (!e) return
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setDrawerOpen((prev) => !prev)
                }
              },
            },
            h('span', { className: 'rdw-drawer-caret', 'aria-hidden': 'true' }, '▶'),
            h('span', { className: 'rdw-drawer-title' }, '分支清单与全景骨架'),
            h(
              'span',
              { className: 'rdw-drawer-meta' },
              `${fishbone && Array.isArray(fishbone.ribs) ? fishbone.ribs.length : 0} 根分支 · Ishikawa 全景`,
            ),
            h(
              'div',
              { className: 'rdw-drawer-acts', onClick: (e) => e.stopPropagation() },
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn sm solid',
                  disabled: Boolean(busy),
                  onClick: () => openSproutDialog(selectedModule, selectedRib),
                },
                '🌱 新建一个分支',
              ),
            ),
          ),
          h('div', { className: 'rdw-drawer-content' }, fishboneDrawerNode),
        )
      : null

    /* ── v4 侧滑管理面板：低频管理（主智能体/内容/网络/工程/概览）── */
    const slideNode = slideTab && project
      ? (() => {
          const tabs = [
            ['agent', '🧠 主智能体'],
            ['content', '📄 内容'],
            // 先隐藏网络 TeamMCP 功能（避免连接报错干扰）
            ['engineering', '⚙️ 工程'],
            ['overview', '📊 概览'],
            ['channel', '🤖 Bot'],
          ]
          const bodyMap = {
            agent: leaderNode,
            content: contentNode,
            network: networkNode,
            // 工程页必须走 renderEngineeringView，才会带出 DAG/交接/校验/概览 子页签栏。
            engineering: renderEngineeringView(h, {
              tab: engTab,
              setTab: setEngTab,
              nodes: engineeringNodes,
              busy,
            }),
            overview: renderOverviewView(h, viewProps),
            channel: renderChannelView(h, {
              channel: channelData,
              loading: channelLoading,
              error: channelError,
              form: channelForm,
              busy: channelBusy,
              onForm: updateChannelForm,
              onSave: saveChannelConfig,
              onRestart: restartChannelPolling,
              testText: channelTestText,
              onTestText: setChannelTestText,
              testReply: channelTestReply,
              testBusy: channelTestBusy,
              onTest: runChannelTest,
            }),
          }
          return h(
            'div',
            { className: 'rdw-slide-mask', onClick: () => setSlideTab(null) },
            h(
              'div',
              {
                className: 'rdw-slide',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': '项目管理面板',
                onClick: (e) => e.stopPropagation(),
              },
              h(
                'div',
                { className: 'rdw-slide-head' },
                h('span', { className: 'rdw-slide-title' }, '项目面板'),
                h(
                  'div',
                  { className: 'rdw-slide-tabs' },
                  ...tabs.map(([id, label]) =>
                    h(
                      'button',
                      {
                        key: id,
                        type: 'button',
                        className: slideTab === id ? 'rdw-slide-tab on' : 'rdw-slide-tab',
                        onClick: () => {
                          setSlideTab(id)
                          if (id === 'channel') loadChannel(rootPath)
                        },
                      },
                      label,
                    ),
                  ),
                ),
                h('button', { type: 'button', className: 'rdw-slide-close', 'aria-label': '关闭面板', onClick: () => setSlideTab(null) }, '✕'),
              ),
              h('div', { className: 'rdw-slide-body' }, bodyMap[slideTab] || null),
            ),
          )
        })()
      : null

    const footer = h(
      'div',
      { style: STYLES.footer },
      h(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        h('span', {
          style: {
            width: 7,
            height: 7,
            borderRadius: 'var(--rdw-r-pill)',
            flex: '0 0 auto',
            background: loading || contentLoading
              ? 'var(--rdw-st-provisional)'
              : busy
                ? 'var(--rdw-st-provisional)'
                : error
                  ? 'var(--rdw-st-rejected)'
                  : 'var(--rdw-st-accepted)',
          },
        }),
        loading || contentLoading ? '加载中…' : busy ? `执行中：${busyLabel}` : error ? '出错' : '空闲',
      ),
      h('span', null, `项目：${rootPath || '未选择'}`),
      run && run.status ? h('span', null, `最近运行：${run.action || '—'} · ${run.status}`) : null,
    )

    /**
     * 整页框架（业务优先）。
     * 规范 4.1/4.2/4.3：
     *   - 业务区占满整个工作台，会话区按需在右侧（窄容器改上下）；
     *   - 无会话时不创建会话，业务页本身完整可用；
     *   - 断点绑在业务容器宽度上（container query），不是窗口。
     */
    return h(
      'div',
      {
        ref: shellRef,
        className: 'rdw-shell',
        'data-rdw-theme': rdwTheme,
        style: {
          fontFamily: 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
          // 对话区宽度跟着业务容器宽度走（容器查询之外再兜一层，避免首帧跳变）。
          '--rdw-chat-width': shellWidth >= 1180 ? '440px' : shellWidth >= 900 ? '380px' : '320px',
        },
      },
      h('style', { key: 'rdw-theme-css' }, RDW_THEME_CSS),
      h('style', { key: 'rdw-theme-preset-css' }, RDW_THEME_PRESET_CSS),
      h('style', { key: 'rdw-skeleton-css' }, RDW_SKELETON_CSS),
      h('style', { key: 'rdw-shell-css' }, SHELL_CSS),
      /* v4 命令栏：品牌 + 面包屑 + 全局搜索 + 状态指示器。
       * 首用引导 / 无项目时不渲染（此时没有可导航的上下文）。 */
      project
        ? h(
            'header',
            { key: 'rdw-cmdbar-host', 'data-dsh-workbench-toolbar': '' },
            renderCommandBar(h, {
              project,
              fishbone,
              selectedModule,
              selectedRib,
              attention: fishbone && Array.isArray(fishbone.attention) ? fishbone.attention : [],
              totals: fishbone && fishbone.totals ? fishbone.totals : {},
              busy,
              onOpenPalette: () => {
                setPaletteQuery('')
                setPaletteOpen(true)
              },
              onOpenSlide: (tab) => setSlideTab(tab || 'agent'),
              onFocusAttn: () => setSlideTab('agent'),
              onSelectModule: (moduleId) => openModuleWorkspace(moduleId),
              onSelectRib: selectRib,
              onBackToHub: () => setView('hub'),
              // 对话入口：与旧工具栏同语义（按需打开，不自动建会话）。
              // v3.24：右侧空壳侧栏已移除，对话在中栏；按钮只提示定位，不打开侧栏。
              chatOpen: false,
              chatAvailable: Boolean(hostService),
              onToggleChat: () => {
                setToast('对话区已在中栏（项目正文区），此处不再弹出右侧侧栏')
              },
            }),
          )
        : null,
      /* 首用 / 无项目时仍保留原紧凑工具栏（承载加载项目、新建等入口）。 */
      project
        ? null
        : h(
            'header',
            { className: 'rdw-toolbar', 'data-dsh-workbench-toolbar': '' },
            renderHeader(h, {
              health,
              project,
              view,
              setView,
              busy,
              busyLabel,
              contentAvailable,
              fishboneAvailable,
              chatOpen: false,
              canStartChat,
              scope: '',
              // v3.24：右侧空壳侧栏已移除。对话就在中栏（项目正文区），
              // 这里不再打开任何侧栏，只给一句定位提示，避免点了没反应。
              onToggleChat: () => {
                setToast('对话区已在中栏（项目正文区），此处不再弹出右侧侧栏')
              },
              // v3.9 主题选择器
              theme: rdwTheme,
              themeOpen,
              onToggleTheme: () => setThemeOpen((prev) => !prev),
              onPickTheme: (next) => {
                changeRdwTheme(next)
                setThemeOpen(false)
              },
            }),
          ),
      h(
        'div',
        { className: 'rdw-body' },
        h(
          'div',
          { className: 'rdw-business' },
          /* v4：有项目且处于项目流程视图时，业务区改为「三栏舞台 + 底部全景抽屉」的
           * 单页结构——左导航/中工作区/右结果常驻同屏，全景图收进可收起抽屉。
           * 其他视图（hub / 会话 / 首用）沿用原滚动容器。 */
          project && view === 'fishbone' && !sessionView
            ? h(
                'div',
                {
                  /* 三栏舞台的包裹层。
                   * 必须显式 width:'100%' + minWidth:0：
                   * 列向 flex 容器里，子项默认按 max-content 计算交叉轴宽度，
                   * 若不锁死，stage 的 grid 会收缩成"内容宽度"，
                   * 右侧因此留出大片空白（实测 1680 视口只用了 1232）。 */
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    flex: '1 1 auto',
                    width: '100%',
                    minWidth: 0,
                    minHeight: 0,
                  },
                },
                h(
                  'div',
                  { className: 'rdw-stage', 'data-dsh-no-drag': '' },
                  fishboneStageNode,
                ),
                drawerNode,
              )
            : h(
                'div',
                { className: 'rdw-business-scroll' },
                showHostUpgradeNotice ? h('div', { style: STYLES.noticeBanner }, HOST_UPGRADE_NOTICE) : null,
                error ? h('div', { style: STYLES.errorBanner }, `错误：${error}`) : null,
                viewNode,
              ),
          /* 页脚曾经放在这里 —— 但 .rdw-body 是 row 容器，
           * 页脚会被横排到业务区右侧，吃掉 ~448px 宽度（实测 1680 视口只剩 1232）。
           * 现已移到 .rdw-body 之后，作为 .rdw-shell 的纵向子项。 */
        ),
        // v3.24：右侧「AI 对话」空壳侧栏已**整个移除**（用户要求：老是弹出碍事）。
        // 宿主的原生会话已嵌入中栏（项目正文区），这个空 aside 没有任何作用。
      ),
      /* 页脚：必须作为 .rdw-shell（纵向 flex）的子项，排在 .rdw-body 之后，
       * 才会横跨整个宽度贴在底部。放进 row 容器会被挤成右侧一列。 */
      h('div', { className: 'rdw-foot' }, footer),
      paletteNode,
      slideNode,
      renderReasonDialog(h, {
        dialog,
        reason,
        setReason,
        onConfirm: confirmDialog,
        onCancel: cancelDialog,
        busy,
      }),
      renderCreateDialog(h, {
        create: createDialog,
        busy,
        onField: changeCreateField,
        onPickFolder: pickProjectFolder,
        onConfirm: submitCreate,
        onCancel: () => setCreateDialog(null),
      }),
      renderIdeaDialog(h, {
        dialog: ideaDialog,
        busy: busy === 'bridge:idea',
        onChange: (name, value) => {
          setIdeaDialog((previous) => {
            if (!previous) return previous
            return Object.assign({}, previous, { [name]: value, error: '' })
          })
        },
        onConfirm: submitIdea,
        onCancel: () => setIdeaDialog(null),
      }),
      renderSproutDialog(h, {
        dialog: sproutDialog,
        spine: fishbone && Array.isArray(fishbone.spine) ? fishbone.spine : [],
        branches: getKnownBranches(),
        // v3.2：可选父分支（分支之间也能分叉）
        parents:
          fishbone && Array.isArray(fishbone.ribs)
            ? fishbone.ribs.map((rib) => ({ id: rib.id, name: rib.name, module: rib.module, dir: rib.dir }))
            : [],
        busy: busy === 'sprout',
        onField: changeSproutField,
        onConfirm: submitSprout,
        onCancel: () => setSproutDialog(null),
      }),
      renderModuleDialog(h, {
        dialog: moduleDialog,
        modules: getKnownModules(),
        busy: Boolean(busy),
        onField: (name, value) => {
          setModuleDialog((previous) => (previous ? Object.assign({}, previous, { [name]: value, error: '' }) : previous))
        },
        onConfirm: submitModuleDialog,
        onCancel: () => setModuleDialog(null),
      }),
      // v3.11 讨论式主线：研究类型 + 草案 + 对话意见，确认后才创建
      renderMainlinePlanDialog(h, {
        plan: mainlinePlan,
        onFeedback: (value) => setMainlinePlan((previousPlan) => (
          previousPlan ? Object.assign({}, previousPlan, { feedback: value }) : previousPlan
        )),
        onSend: sendMainlineFeedback,
        onReplan: replanMainline,
        onConfirm: confirmMainlineCreate,
        onCancel: () => {
          if (mainlinePlanBusy) return
          setMainlinePlan(null)
        },
      }),
      // 文件预览弹窗挂在面板级（项目流程页与内容页共用；工作区会话已改为整页视图）
      fishboneAvailable || sessionView
        ? renderFileModal(h, fileModal, closeFileModal, openExternal, openSidebar)
        : null,
      // v3.2 分支通讯输入弹窗
      ribMessage
        ? h(
            'div',
            { style: STYLES.overlay, role: 'presentation' },
            h(
              'div',
              { style: STYLES.dialog, role: 'dialog', 'aria-modal': 'true', 'aria-label': '给其他分支发消息' },
              h('strong', { style: { fontSize: 14 } }, `✉ 投递给 ${ribMessage.target.name || ribMessage.target.id}`),
              h(
                'div',
                { style: { ...STYLES.muted, margin: '4px 0 8px' } },
                `收信方 ${ribMessage.target.id} 的智能体开工时会读到这条消息（写入它的 work/INBOX.md）。`,
              ),
              h('textarea', {
                value: ribMessage.text,
                placeholder: '例如：你那边的截尾敏感性分析出结果了吗？我需要它来决定主分析的权重方案。',
                style: { ...STYLES.textarea, minHeight: 90 },
                'aria-label': '消息内容',
                onChange: (event) =>
                  setRibMessage((prev) => (prev ? Object.assign({}, prev, { text: event && event.target ? event.target.value : '' }) : prev)),
              }),
              h(
                'div',
                { style: { ...STYLES.row, justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
                h('button', { type: 'button', style: STYLES.button, onClick: () => setRibMessage(null) }, '取消'),
                h(
                  'button',
                  {
                    type: 'button',
                    style: STYLES.primaryButton,
                    disabled: !String(ribMessage.text || '').trim() || busy === 'message',
                    onClick: () => sendRibMessage(ribMessage.target, ribMessage.text),
                  },
                  busy === 'message' ? '投递中…' : '投递消息',
                ),
              ),
            ),
          )
        : null,
      renderGraftDialog(h, {
        dialog: graftDialog,
        busy: busy === 'graft',
        onField: (name, value) => {
          setGraftDialog((previous) => (previous ? Object.assign({}, previous, { [name]: value, error: '' }) : previous))
        },
        onConfirm: submitGraft,
        onCancel: () => setGraftDialog(null),
      }),
      // 导入项目弹窗
      importDialog
        ? h(
            'div',
            { style: STYLES.overlay, role: 'presentation', onClick: () => setImportDialog(null) },
            h(
              'div',
              {
                style: STYLES.dialog,
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': '导入已有研究项目',
                onClick: (e) => e && e.stopPropagation && e.stopPropagation(),
              },
              h('div', { style: { fontSize: 15, fontWeight: 700, marginBottom: 6, color: 'var(--rdw-text)' } }, '📁 导入已有本地研究项目'),
              h('div', { style: { ...STYLES.muted, lineHeight: 1.6, marginBottom: 12 } }, '输入本地已存在的 DAG 研究项目绝对路径（含 control/ledger.json），工作台会将其登记到总控看板并切换：'),
              h('input', {
                autoFocus: true,
                value: typeof importDialog.path === 'string' ? importDialog.path : '',
                placeholder: '输入绝对目录，如 D:/Research/MyTrial 或 /Users/...',
                'aria-label': '项目绝对路径',
                onChange: (e) => {
                  const val = e && e.target ? e.target.value : ''
                  setImportDialog((prev) => Object.assign({}, prev || {}, { path: val, error: '' }))
                },
                style: { ...STYLES.input, width: '100%', marginBottom: 10 },
              }),
              importDialog.error ? h('div', { style: { ...STYLES.errorBanner, marginBottom: 10 } }, importDialog.error) : null,
              h(
                'div',
                { style: { ...STYLES.row, justifyContent: 'flex-end', gap: 8 } },
                h('button', { type: 'button', style: STYLES.button, onClick: () => setImportDialog(null) }, '取消'),
                h(
                  'button',
                  {
                    type: 'button',
                    style: STYLES.primaryButton,
                    onClick: async () => {
                      const target = String(importDialog.path || '').trim()
                      if (!target) {
                        setImportDialog((prev) => Object.assign({}, prev || {}, { error: '请输入有效的绝对路径' }))
                        return
                      }
                      await importProjectSubmit(target)
                    },
                  },
                  '导入并进入项目',
                ),
              ),
            ),
          )
        : null,
      // 总控台项目移入回收站确认弹窗
      projectDeleteDialog
        ? h(
            'div',
            { style: STYLES.overlay, role: 'presentation', onClick: () => setProjectDeleteDialog(null) },
            h(
              'div',
              {
                style: Object.assign({}, STYLES.dialog, { maxWidth: 440 }),
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': '移入回收站确认',
                onClick: (e) => e && e.stopPropagation && e.stopPropagation(),
              },
              h('div', { style: { fontSize: 15, fontWeight: 700, marginBottom: 8, color: 'var(--rdw-text)' } }, '🗑️ 移入总控台回收站确认'),
              h(
                'div',
                { style: { fontSize: 13, color: 'var(--rdw-text-2)', lineHeight: 1.6, marginBottom: 14 } },
                `确定要将课题「${projectDeleteDialog.title || projectDeleteDialog.id}」移入回收站吗？`,
                h(
                  'div',
                  { style: { marginTop: 8, padding: '8px 10px', background: 'var(--rdw-sunken)', borderRadius: 'var(--rdw-r-sm)', fontSize: 12, color: 'var(--rdw-text-3)' } },
                  '• 本地物理文件夹完好保留在磁盘，绝不破坏数据',
                  h('br', null),
                  '• 移入后可随时在左侧「🗑️ 回收站」中一键还原到看板',
                ),
              ),
              h(
                'div',
                { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                h('button', { type: 'button', style: STYLES.button, onClick: () => setProjectDeleteDialog(null) }, '取消'),
                h(
                  'button',
                  {
                    type: 'button',
                    style: Object.assign({}, STYLES.button, {
                      background: 'var(--rdw-warn)',
                      color: '#fff',
                      border: 'none',
                      fontWeight: 600,
                    }),
                    onClick: () => confirmRemoveProject(projectDeleteDialog),
                  },
                  '移入回收站',
                ),
              ),
            ),
          )
        : null,
      // 总控台项目彻底清除确认弹窗
      projectPurgeDialog
        ? h(
            'div',
            { style: STYLES.overlay, role: 'presentation', onClick: () => setProjectPurgeDialog(null) },
            h(
              'div',
              {
                style: Object.assign({}, STYLES.dialog, { maxWidth: 440 }),
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': '彻底清除确认',
                onClick: (e) => e && e.stopPropagation && e.stopPropagation(),
              },
              h('div', { style: { fontSize: 15, fontWeight: 700, marginBottom: 8, color: 'var(--rdw-st-rejected)' } }, '⚠️ 彻底清除记录确认'),
              h(
                'div',
                { style: { fontSize: 13, color: 'var(--rdw-text-2)', lineHeight: 1.6, marginBottom: 14 } },
                `确定从总控台彻底清除课题「${projectPurgeDialog.title || projectPurgeDialog.id}」的记录吗？`,
                h(
                  'div',
                  { style: { marginTop: 8, padding: '8px 10px', background: 'var(--rdw-sunken)', borderRadius: 'var(--rdw-r-sm)', fontSize: 12, color: 'var(--rdw-text-3)' } },
                  '• 本地磁盘文件依然完整保留，绝不删除任何代码与产物',
                  h('br', null),
                  '• 清除后该课题将从总控看板与回收站消失',
                ),
              ),
              h(
                'div',
                { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
                h('button', { type: 'button', style: STYLES.button, onClick: () => setProjectPurgeDialog(null) }, '取消'),
                h(
                  'button',
                  {
                    type: 'button',
                    style: Object.assign({}, STYLES.button, {
                      background: 'var(--rdw-st-rejected)',
                      color: '#fff',
                      border: 'none',
                      fontWeight: 600,
                    }),
                    onClick: () => confirmPurgeProject(projectPurgeDialog),
                  },
                  '彻底清除记录',
                ),
              ),
            ),
          )
        : null,
      // 轻提示：居中底部胶囊，pointer-events:none 不挡点击
      renderToast(h, {
        message: toast,
        tone: error ? 'danger' : 'ok',
        show: Boolean(toast) || Boolean(error),
      }),
      error ? h('div', { style: STYLES.errorBanner }, `错误：${error}`) : null,
      /* v3.5 交互层：右键菜单 / 速览卡 / 内联分叉 / 回收站（挂在面板级，覆盖整个工作台） */
      renderContextMenu(h, ctxMenu, () => setCtxMenu(null)),
      renderHoverCard(h, hoverCard, () => setHoverCard(null)),
      renderInlineSprout(
        h,
        inlineSprout,
        (value) => setInlineSprout((prev) => (prev ? Object.assign({}, prev, { name: value, error: '' }) : prev)),
        submitInlineSprout,
        () => setInlineSprout(null),
      ),
      /* v3.6 会话选中文本 → 消息分叉浮动条 */
      msgSprout
        ? h(
            'div',
            {
              className: 'rdw-inline-sprout',
              style: {
                left: Math.min(msgSprout.x, (typeof window !== 'undefined' ? window.innerWidth : 1280) - 220),
                top: msgSprout.y,
              },
              role: 'dialog',
              'aria-label': '以选中内容分叉',
              'data-dsh-no-drag': '',
            },
            h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 5, color: 'var(--rdw-organic-ink)' } }, '🌱 对话选区自动分叉'),
            h('div', {
              style: {
                fontSize: 11.5, color: 'var(--rdw-organic-ink-2)', maxWidth: 220, maxHeight: 180, overflowY: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                lineHeight: 1.4, marginBottom: 7, padding: '4px 7px', background: 'var(--rdw-fill-quat)', borderRadius: 'var(--rdw-r-pebble-sm)',
              },
            }, `"${String(msgSprout.excerpt)}"`),
            h('div', { className: 'row', style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h('button', {
                type: 'button',
                className: 'solid',
                style: { background: 'var(--rdw-soil)', color: '#faf6f1', fontWeight: 600 },
                title: '自动生成合规序号并直接创建新分支',
                onClick: () => {
                  autoSproutFromMessage(msgSprout.excerpt)
                  setMsgSprout(null)
                },
              }, '⚡ 自动创建分支'),
              h('button', {
                type: 'button',
                title: '打开命名弹窗自定义分支名称',
                onClick: () => {
                  sproutFromMessage({ excerpt: msgSprout.excerpt, x: msgSprout.x, y: msgSprout.y })
                  setMsgSprout(null)
                },
              }, '自定义…'),
              h('button', { type: 'button', onClick: () => setMsgSprout(null) }, '取消'),
            ),
          )
        : null,
      /* 回收站弹层 */
      recycleOpen
        ? h(
            'div',
            { className: 'rdw-ctxmask', role: 'presentation', onClick: () => setRecycleOpen(false) },
            h(
              'div',
              {
                className: 'rdw-ctxmenu',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': '回收站',
                style: { left: '50%', top: '18%', transform: 'translateX(-50%)', minWidth: 380, maxWidth: 480, padding: '12px 14px' },
                onClick: (e) => e.stopPropagation(),
              },
              h('div', { style: { fontSize: 14, fontWeight: 700, color: 'var(--rdw-organic-ink)', marginBottom: 4 } }, '🗑 回收站'),
              h('div', { style: { fontSize: 11.5, color: 'var(--rdw-organic-ink-3)', marginBottom: 10 } }, '软删的分支保留 30 天，可还原；到期自动彻底清除。'),
              (fishbone && Array.isArray(fishbone.recycleBin) ? fishbone.recycleBin : []).length === 0
                ? h('div', { style: { fontSize: 12, color: 'var(--rdw-organic-ink-3)', padding: '14px 0', textAlign: 'center' } }, '回收站是空的')
                : h(
                    'div',
                    { style: { display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 300, overflowY: 'auto' } },
                    ...(fishbone.recycleBin || []).map((entry) =>
                      h(
                        'div',
                        {
                          key: entry.rib.id,
                          style: {
                            display: 'flex', alignItems: 'center', gap: 8, padding: '6px 9px',
                            border: '1px solid var(--rdw-warm-line-2)', borderRadius: 'var(--rdw-r-pebble-sm)',
                            background: 'var(--rdw-organic-surface)',
                          },
                        },
                        h('span', { style: { fontFamily: 'var(--rdw-font-mono)', fontSize: 11, color: 'var(--rdw-organic-ink-3)' } }, entry.rib.id),
                        h('span', { style: { flex: 1, minWidth: 0, fontSize: 12, color: 'var(--rdw-organic-ink)', whiteSpace: 'normal', overflowWrap: 'anywhere' } }, entry.rib.name),
                        h('span', { style: { fontSize: 11, color: 'var(--rdw-organic-ink-3)', flex: '0 0 auto' } }, entry.deletedAt ? new Date(entry.deletedAt).toLocaleDateString() : ''),
                        h('button', {
                          type: 'button',
                          style: { padding: '2px 9px', fontSize: 11, borderRadius: 'var(--rdw-r-pebble-sm)', border: '1px solid var(--rdw-warm-line)', background: 'var(--rdw-organic-input)', color: 'var(--rdw-sage)', cursor: 'pointer' },
                          onClick: async () => {
                            const r = await ribOp('restore', entry.rib.id)
                            if (r) { setToast(`已还原 ${entry.rib.id}`); pushUndo(`还原 ${entry.rib.id}`, { op: 'delete', ribId: entry.rib.id }) }
                          },
                        }, '还原'),
                        h('button', {
                          type: 'button',
                          style: { padding: '2px 9px', fontSize: 11, borderRadius: 'var(--rdw-r-pebble-sm)', border: 'none', background: 'color-mix(in srgb,var(--rdw-st-rejected) 14%,transparent)', color: 'var(--rdw-st-rejected)', cursor: 'pointer' },
                          onClick: async () => {
                            if (typeof window !== 'undefined' && window.confirm && !window.confirm(`彻底删除 ${entry.rib.id}？此操作不可撤销。`)) return
                            await ribOp('purge', entry.rib.id, { confirm: true })
                          },
                        }, '彻底删除'),
                      ),
                    ),
                  ),
            ),
          )
        : null,
      /* 快捷键速查卡 */
      shortcutsOpen
        ? h(
            'div',
            { className: 'rdw-ctxmask', role: 'presentation', onClick: () => setShortcutsOpen(false) },
            h(
              'div',
              {
                className: 'rdw-ctxmenu',
                role: 'dialog',
                'aria-label': '快捷键',
                style: { left: '50%', top: '16%', transform: 'translateX(-50%)', minWidth: 340, padding: '13px 16px' },
                onClick: (e) => e.stopPropagation(),
              },
              h('div', { style: { fontSize: 14, fontWeight: 700, marginBottom: 8, color: 'var(--rdw-organic-ink)' } }, '⌨ 项目流程画布快捷键'),
              ...[
                ['N', '在选中阶段下分新分支'],
                ['Del', '删除选中分支到回收站'],
                ['⌘/Ctrl + Z', '撤销'],
                ['⇧⌘/Ctrl + Z 或 ⌘Y', '重做'],
                ['?', '打开本速查卡'],
                ['右键任意对象', '打开该对象的完整操作菜单'],
                ['悬停分支 0.4s', '速览卡（含回连/删除直操）'],
                ['悬停选中阶段的主体', '出现幻影分支，单击 = 闪电分叉'],
                ['选中会话里的一段文字', '浮出「以选中内容分叉」'],
                ['Esc', '关闭本卡'],
              ].map(([kbd, desc]) =>
                h('div', { key: kbd, style: { display: 'flex', gap: 10, padding: '3px 0', fontSize: 12 } },
                  h('span', { style: { fontFamily: 'var(--rdw-font-mono)', color: 'var(--rdw-sage)', minWidth: 110, fontWeight: 600 } }, kbd),
                  h('span', { style: { color: 'var(--rdw-organic-ink-2)' } }, desc),
                ),
              ),
            ),
          )
        : null,
    )
  }
}

