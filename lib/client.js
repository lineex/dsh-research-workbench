/**
 * 研究项目 DAG 工作台 — 生产客户端 bundle（模块化装配）。
 *
 * AUTO-GENERATED from src/ via tools/build-client.mjs.
 * 不要直接编辑本文件；修改 src/ 后重新运行 node tools/build-client.mjs。
 *
 * 结构：
 *   - src/core/: 常量、状态主题、样式与宿主 HTTP API
 *   - src/components/: StatusBadge, Header, ProjectBar, StatCards, ReasonDialog,
 *                      HandoffTable, IssueList, RunConsole
 *   - src/views/: OverviewView（概览）, DagView（DAG）, HandoffsView（交接）,
 *                 ControlView（校验与运行）
 *   - src/WorkbenchPanel.js: 状态协调与生命周期
 *   - src/index.js: Cordis 客户端槽位注册
 */
window.__ModuleLoader__.load({
  id: 'dsh-research-workbench',

  factory(require) {
    const React = require('react')
    const h = React.createElement

    // --- Module: src/v4/constants.js ---
    /**
     * v4 自动驾驶 — 前端常量与样式。
     *
     * 只保留三页签需要的令牌；不引入第三方依赖，样式全部走宿主主题变量，
     * 明暗主题与主题切换由宿主统一处理（V4-CONTRACT §6）。
     */

    /** 宿主路由前缀（与 lib/host.js 的 ROUTE_PREFIX 一致）。 */
    const V4_ROUTE = '/research-workbench'

    /**
     * 页签（用户只关心这几种东西）。
     *
     * 默认停「任务」：那是用户最常看的一屏。目标卡放在「结果」之后而不是最前，
     * 因为它是立项时看一次的，不该占据每次打开工作台的视线。
     */
    const V4_TABS = [
      { id: 'ideas', label: '想法', icon: '💡', hint: '随手记下的判断、疑问、灵感，落盘到项目，不会随对话丢失' },
      { id: 'tasks', label: '任务', icon: '🌿', hint: 'AI 正在推进的分支；需要加速时可在独立对话里执行' },
      { id: 'results', label: '结果', icon: '✅', hint: '待你确认的成果与已回连主线的结果' },
      { id: 'goal', label: '目标', icon: '🎯', hint: '好问题卡与八层假设审计：这个课题能不能被观测推翻' },
    ]

    /** 分支状态 → 显示文案与色调。 */
    const V4_STATUS = {
      todo: { label: '待开始', tone: 'idle' },
      draft: { label: '草稿中', tone: 'draft' },
      pending: { label: '待你确认', tone: 'provisional' },
      accepted: { label: '已回连', tone: 'accepted' },
      rejected: { label: '已驳回', tone: 'rejected' },
      blocked: { label: '阻塞', tone: 'blocked' },
    }

    /** 分支执行状态 → 文案。 */
    const V4_RUN_STATUS = {
      running: '执行中',
      succeeded: '已结束',
      failed: '执行失败',
      timeout: '仍在后台',
      waiting: '等待输入',
    }

    /** 面板样式（全部使用宿主 CSS 变量，跟随明暗主题）。 */
    const V4_CSS = `
    .rdw4-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--rdw-bg,#fff);color:var(--rdw-text,#1f2328);font-size:13px;line-height:1.55}
    .rdw4-top{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--rdw-line,#e6e8eb);flex-wrap:wrap}
    .rdw4-title{font-weight:650;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px}
    .rdw4-sub{color:var(--rdw-text-3,#8b949e);font-size:11.5px;white-space:nowrap}
    .rdw4-spacer{flex:1}
    .rdw4-btn{appearance:none;border:1px solid var(--rdw-line-2,#d0d7de);background:var(--rdw-panel,#fff);color:inherit;border-radius:6px;padding:4px 10px;font-size:12px;font-family:inherit;cursor:pointer;transition:background .12s,border-color .12s}
    .rdw4-btn:hover:not(:disabled){background:var(--rdw-sunken,#f6f8fa);border-color:var(--rdw-line-3,#afb8c1)}
    .rdw4-btn:disabled{opacity:.5;cursor:not-allowed}
    .rdw4-btn.primary{background:var(--rdw-accent,#0969da);border-color:var(--rdw-accent,#0969da);color:#fff}
    .rdw4-btn.primary:hover:not(:disabled){filter:brightness(1.06);background:var(--rdw-accent,#0969da)}
    .rdw4-btn.ok{background:var(--rdw-ok-soft,#dafbe1);border-color:var(--rdw-ok,#1a7f37);color:var(--rdw-ok,#1a7f37)}
    .rdw4-btn.danger{background:var(--rdw-danger-soft,#ffebe9);border-color:var(--rdw-danger,#cf222e);color:var(--rdw-danger,#cf222e)}
    .rdw4-tabs{display:flex;gap:2px;padding:6px 8px 0;border-bottom:1px solid var(--rdw-line,#e6e8eb)}
    .rdw4-tab{appearance:none;border:none;background:transparent;color:var(--rdw-text-3,#8b949e);padding:5px 10px;border-radius:6px 6px 0 0;font-size:12.5px;font-family:inherit;cursor:pointer;border-bottom:2px solid transparent}
    .rdw4-tab:hover{color:var(--rdw-text,#1f2328);background:var(--rdw-sunken,#f6f8fa)}
    .rdw4-tab[data-active="1"]{color:var(--rdw-text,#1f2328);font-weight:600;border-bottom-color:var(--rdw-accent,#0969da)}
    .rdw4-tab-count{margin-left:4px;font-size:10.5px;padding:0 5px;border-radius:8px;background:var(--rdw-accent-soft,#ddf4ff);color:var(--rdw-accent,#0969da)}
    .rdw4-body{flex:1;min-height:0;overflow:auto;padding:10px 12px}
    .rdw4-hint{margin:0 0 8px;color:var(--rdw-text-3,#8b949e);font-size:11.5px}
    .rdw4-empty{border:1px dashed var(--rdw-line-2,#d0d7de);border-radius:8px;padding:18px 14px;text-align:center;color:var(--rdw-text-3,#8b949e);font-size:12px}
    .rdw4-card{border:1px solid var(--rdw-line-2,#d0d7de);border-radius:8px;padding:10px 11px;margin-bottom:8px;background:var(--rdw-panel,#fff)}
    .rdw4-card.pending{border-left:3px solid var(--rdw-st-provisional,#9a6700)}
    .rdw4-card.accepted{border-left:3px solid var(--rdw-ok,#1a7f37)}
    .rdw4-card.rejected{border-left:3px solid var(--rdw-danger,#cf222e)}
    .rdw4-card-top{display:flex;align-items:center;gap:6px;margin-bottom:5px;flex-wrap:wrap}
    .rdw4-mod{font-size:10.5px;font-weight:700;letter-spacing:.04em;color:var(--rdw-text-3,#8b949e);text-transform:uppercase}
    .rdw4-name{font-weight:600;font-size:12.5px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .rdw4-badge{font-size:10.5px;padding:1px 6px;border-radius:9px;white-space:nowrap;font-weight:600}
    .rdw4-text{color:var(--rdw-text-2,#57606a);font-size:12px;white-space:pre-wrap;word-break:break-word;margin:0}
    .rdw4-meta{color:var(--rdw-text-3,#8b949e);font-size:10.5px;margin-top:5px;word-break:break-all}
    .rdw4-actions{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap}
    .rdw4-group{margin-bottom:12px}
    .rdw4-group-head{display:flex;align-items:baseline;gap:6px;margin:0 0 6px;font-size:11.5px;font-weight:650;color:var(--rdw-text-2,#57606a)}
    .rdw4-group-head .rdw4-count{font-weight:400;color:var(--rdw-text-3,#8b949e);font-size:10.5px}
    .rdw4-input-row{display:flex;gap:6px;margin-bottom:10px}
    .rdw4-input{flex:1;min-width:0;border:1px solid var(--rdw-line-2,#d0d7de);border-radius:6px;padding:6px 9px;font-size:12.5px;font-family:inherit;background:var(--rdw-panel,#fff);color:inherit;resize:vertical;min-height:34px}
    .rdw4-input:focus{outline:none;border-color:var(--rdw-accent,#0969da);box-shadow:0 0 0 3px var(--rdw-accent-soft,#ddf4ff)}
    .rdw4-tag{width:88px;border:1px solid var(--rdw-line-2,#d0d7de);border-radius:6px;padding:6px 8px;font-size:12px;font-family:inherit;background:var(--rdw-panel,#fff);color:inherit}
    .rdw4-idea{border-left:3px solid var(--rdw-accent,#0969da);border-radius:6px;padding:7px 10px;margin-bottom:6px;background:var(--rdw-sunken,#f6f8fa)}
    .rdw4-idea-head{font-size:10.5px;color:var(--rdw-text-3,#8b949e);margin-bottom:3px}
    .rdw4-idea-tag{color:var(--rdw-accent,#0969da);font-weight:600}
    .rdw4-strip{display:flex;gap:10px;flex-wrap:wrap;padding:6px 12px;border-bottom:1px solid var(--rdw-line,#e6e8eb);background:var(--rdw-sunken,#f6f8fa);font-size:11px;color:var(--rdw-text-3,#8b949e)}
    .rdw4-strip b{color:var(--rdw-text,#1f2328);font-weight:650}
    .rdw4-muted{color:var(--rdw-text-3,#8b949e);font-style:italic}
    .rdw4-error{margin:0 0 8px;padding:7px 10px;border-radius:6px;background:var(--rdw-danger-soft,#ffebe9);color:var(--rdw-danger,#cf222e);font-size:11.5px}
    .rdw4-notice{margin:0 0 8px;padding:7px 10px;border-radius:6px;background:var(--rdw-warn-soft,#fff8c5);color:var(--rdw-warn,#9a6700);font-size:11.5px}
    .rdw4-foot{padding:6px 12px;border-top:1px solid var(--rdw-line,#e6e8eb);display:flex;align-items:center;gap:8px;font-size:11px;color:var(--rdw-text-3,#8b949e)}
    .rdw4-run{font-size:11px;color:var(--rdw-text-2,#57606a);margin-top:6px;padding:5px 8px;border-radius:5px;background:var(--rdw-accent-soft,#ddf4ff)}
    `

    /** 状态徽章颜色（用 RDW 语义色变量，避免硬编码）。 */
    const V4_TONE_CSS = {
      idle: { color: 'var(--rdw-st-draft)', bg: 'var(--rdw-st-draft-soft)' },
      draft: { color: 'var(--rdw-st-draft)', bg: 'var(--rdw-st-draft-soft)' },
      provisional: { color: 'var(--rdw-st-provisional)', bg: 'var(--rdw-st-provisional-soft)' },
      accepted: { color: 'var(--rdw-st-accepted)', bg: 'var(--rdw-st-accepted-soft)' },
      rejected: { color: 'var(--rdw-st-rejected)', bg: 'var(--rdw-st-rejected-soft)' },
      blocked: { color: 'var(--rdw-st-blocked)', bg: 'var(--rdw-st-blocked-soft)' },
    }

    // --- Module: src/v4/api.js ---
    /**
     * v4 自动驾驶 — 客户端 API 客户端。
     *
     * 只与宿主 `/v4/*` 路由通信；不实现业务规则，错误统一转成 `{ok:false,...}`。
     */


    const ROUTE = V4_ROUTE

    async function requestJson(url, options) {
      let response = null
      try {
        response = await fetch(url, options)
      } catch (problem) {
        const message = problem && problem.message ? problem.message : String(problem)
        return { ok: false, code: 'E_NETWORK', message: `无法连接工作台宿主：${message}` }
      }
      let payload = null
      try {
        payload = await response.json()
      } catch {
        return { ok: false, code: 'E_CLIENT', message: '宿主响应不是合法 JSON' }
      }
      if (!payload || typeof payload !== 'object') return { ok: false, code: 'E_CLIENT', message: '宿主响应为空' }
      if (response.status >= 400 && payload.ok !== false) {
        return { ok: false, code: payload.code || 'E_HTTP', message: payload.message || `HTTP ${response.status}` }
      }
      return payload
    }

    const withQuery = (base, project) => {
      const target = typeof project === 'string' ? project.trim() : ''
      return target ? `${base}?project=${encodeURIComponent(target)}` : base
    }

    /** GET /v4/health —— 版本与宿主能力（工具/提示段/分支会话是否可用）。 */
    async function fetchV4Health() {
      return requestJson(`${ROUTE}/v4/health`)
    }

    /** GET /v4/summary —— 限长项目摘要（面板顶部与「任务」页用）。 */
    async function fetchV4Summary(project) {
      return requestJson(withQuery(`${ROUTE}/v4/summary`, project))
    }

    /** GET /v4/feed —— 三页签原始数据（想法 / 任务 / 结果）。 */
    async function fetchV4Feed(project) {
      return requestJson(withQuery(`${ROUTE}/v4/feed`, project))
    }

    /** GET /v4/goal —— 好问题卡与八层框架当前内容。 */
    async function fetchV4Goal(project) {
      return requestJson(withQuery(`${ROUTE}/v4/goal`, project))
    }

    /** GET /v4/pending —— 待确认结果与草稿。 */
    async function fetchV4Pending(project) {
      return requestJson(withQuery(`${ROUTE}/v4/pending`, project))
    }

    /** GET /v4/handoff?path= —— 单个交接的要点（限长）。 */
    async function fetchV4Handoff(project, handoffPath) {
      const target = typeof project === 'string' ? project.trim() : ''
      const rel = encodeURIComponent(String(handoffPath || ''))
      return requestJson(`${ROUTE}/v4/handoff?path=${rel}${target ? `&project=${encodeURIComponent(target)}` : ''}`)
    }

    /** POST /v4/idea —— 记一条想法。 */
    async function postV4Idea(project, text, tag) {
      return requestJson(`${ROUTE}/v4/idea`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project, text, tag }),
      })
    }

    /** POST /v4/goal —— 写研究目标。 */
    async function postV4Goal(project, goal, title) {
      return requestJson(`${ROUTE}/v4/goal`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project, goal, title }),
      })
    }

    /** POST /v4/confirm —— 用户「满意」，回连主线（唯一回连入口）。 */
    async function postV4Confirm(project, handoff, reason) {
      return requestJson(`${ROUTE}/v4/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project, handoff, reason }),
      })
    }

    /** POST /v4/reject —— 用户「驳回」。 */
    async function postV4Reject(project, handoff, reason) {
      return requestJson(`${ROUTE}/v4/reject`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project, handoff, reason }),
      })
    }

    /** POST /v4/run-branch —— 在独立原生会话里执行分支任务。 */
    async function postV4RunBranch(project, module, branch, task) {
      return requestJson(`${ROUTE}/v4/run-branch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project, module, branch, task }),
      })
    }

    /** GET /v4/run?id= —— 轮询分支执行状态。 */
    async function fetchV4Run(runId) {
      return requestJson(`${ROUTE}/v4/run?id=${encodeURIComponent(String(runId || ''))}`)
    }

    /**
     * 轮询到落定（或被取消）。每 700ms 一次，最多 maxMs。
     * 返回最后一次 run；超时也返回当前状态，由界面提示「仍在后台」。
     */
    async function pollV4Run(runId, { maxMs = 10 * 60 * 1000, onTick } = {}) {
      const start = Date.now()
      let last = null
      while (Date.now() - start < maxMs) {
        const payload = await fetchV4Run(runId)
        if (payload && payload.ok && payload.run) {
          last = payload.run
          if (typeof onTick === 'function') onTick(last)
          if (['succeeded', 'failed', 'timeout', 'waiting'].includes(last.status)) return last
        } else if (payload && payload.ok === false) {
          return last || { id: runId, status: 'failed', error: payload.message || '轮询失败' }
        }
        await new Promise((resolve) => setTimeout(resolve, 700))
      }
      return last || { id: runId, status: 'timeout', message: '仍在后台运行' }
    }

    // --- Module: src/v4/Panel.js ---
    /**
     * v4 自动驾驶 — 三页签面板。
     *
     * 设计原则（V4-CONTRACT §6）：
     *   - 对话由宿主原生渲染（面板不内嵌聊天），本面板只做侧边「想法 / 任务 / 结果」；
     *   - 用户能做的动作只有三类：记想法、让分支在独立对话里跑、对结果满意/驳回；
     *   - 流程推进交给 AI（rdw_* 工具），界面不暴露建主支/交接/DAG 等工程操作。
     */



    const tone = (key) => V4_TONE_CSS[key] || V4_TONE_CSS.idle

    /** 项目根：优先外部传入，其次宿主的 localStorage 记忆。 */
    function readStoredProject() {
      try {
        return window.localStorage.getItem('rdw4.project') || ''
      } catch {
        return ''
      }
    }

    function storeProject(project) {
      try {
        if (project) window.localStorage.setItem('rdw4.project', project)
        else window.localStorage.removeItem('rdw4.project')
      } catch {
        /* 隐私模式忽略 */
      }
    }

    /**
     * 创建面板组件。
     * @param {any} React 宿主提供的 React（真 React 或精简 shim 均可）
     */
    function createV4Panel(React) {
      const h = React.createElement
      const useState = React.useState
      const useEffect = React.useEffect
      const useRef = React.useRef
      const useCallback = React.useCallback

      /** 小工具：状态徽章。 */
      const badge = (status) => {
        const info = V4_STATUS[status] || V4_STATUS.todo
        const colors = tone(info.tone)
        return h(
          'span',
          { className: 'rdw4-badge', style: { color: colors.color, background: colors.bg } },
          info.label,
        )
      }

      function V4Panel(props) {
        const injected = (props && props.injected) || props || {}
        const initialProject =
          (typeof injected.project === 'string' && injected.project.trim()) || readStoredProject()

        const [project, setProject] = useState(initialProject)
        const [tab, setTab] = useState('tasks')
        const [feed, setFeed] = useState(null)
        const [goalCard, setGoalCard] = useState(null)
        const [capability, setCapability] = useState(null)
        const [busy, setBusy] = useState('')
        const [error, setError] = useState('')
        const [notice, setNotice] = useState('')
        const [running, setRunning] = useState(null)
        const [ideaText, setIdeaText] = useState('')
        const [ideaTag, setIdeaTag] = useState('')
        const alive = useRef(true)

        useEffect(() => {
          alive.current = true
          return () => {
            alive.current = false
          }
        }, [])

        /** 拉取面板数据（失败不覆盖已有数据，只报错）。 */
        const refresh = useCallback(async () => {
          if (!project) return
          setBusy('refresh')
          setError('')
          try {
            const [feedPayload, healthPayload, goalPayload] = await Promise.all([
              fetchV4Feed(project),
              fetchV4Health(),
              fetchV4Goal(project),
            ])
            if (!alive.current) return
            if (feedPayload && feedPayload.ok === false) {
              setError(feedPayload.message || '读取项目数据失败')
            } else if (feedPayload && feedPayload.feed) {
              setFeed(feedPayload.feed)
            }
            if (healthPayload && healthPayload.ok) setCapability(healthPayload.capability || null)
            // 目标卡可选：读失败不影响其它页签
            if (goalPayload && goalPayload.ok) setGoalCard(goalPayload)
          } finally {
            if (alive.current) setBusy('')
          }
        }, [project])

        useEffect(() => {
          if (!project) return
          storeProject(project)
          void refresh()
        }, [project, refresh])

        /** 记想法。 */
        const submitIdea = useCallback(async () => {
          const text = ideaText.trim()
          if (!text || busy) return
          setBusy('idea')
          setError('')
          try {
            const payload = await postV4Idea(project, text, ideaTag.trim())
            if (!alive.current) return
            if (payload && payload.ok === false) {
              setError(payload.message || '记录想法失败')
              return
            }
            setIdeaText('')
            if (payload && payload.feed) setFeed(payload.feed)
            setNotice('已记到项目，之后任何对话都能读到')
          } finally {
            if (alive.current) setBusy('')
          }
        }, [project, ideaText, ideaTag, busy])

        /** 让分支在独立原生对话里执行。 */
        const runBranch = useCallback(
          async (task) => {
            if (busy) return
            setBusy(`run:${task.module}/${task.branch}`)
            setError('')
            setNotice('')
            try {
              const payload = await postV4RunBranch(
                project,
                task.module,
                task.branch,
                `继续完成「${task.branchName}」：${task.branchName}`,
              )
              if (!alive.current) return
              if (payload && payload.ok === false) {
                setError(payload.message || '无法启动分支对话')
                return
              }
              const run = payload && payload.run
              if (!run) return
              setRunning(run)
              const finalRun = await pollV4Run(run.id, {
                onTick: (tick) => {
                  if (alive.current) setRunning(tick)
                },
              })
              if (!alive.current) return
              setRunning(null)
              if (finalRun && finalRun.status === 'succeeded') {
                setNotice(`分支「${task.branchName}」执行结束，产出已就位；回到原生对话让 AI 提交交接`)
              } else if (finalRun && finalRun.status === 'waiting') {
                setNotice('分支对话在等你回答，请到那个会话里继续')
              } else if (finalRun && finalRun.status === 'failed') {
                setError(finalRun.error || '分支执行失败')
              } else if (finalRun) {
                setNotice(finalRun.message || '分支仍在后台运行')
              }
              void refresh()
            } finally {
              if (alive.current) setBusy('')
            }
          },
          [project, busy, refresh],
        )

        /** 满意 → 回连主线（唯一回连入口）。 */
        const confirmResult = useCallback(
          async (item) => {
            if (busy) return
            setBusy(`confirm:${item.path}`)
            setError('')
            try {
              const payload = await postV4Confirm(project, item.path, '用户确认结果满意，回连主线')
              if (!alive.current) return
              if (payload && payload.ok === false) {
                setError(payload.message || '回连失败')
                return
              }
              if (payload && payload.feed) setFeed(payload.feed)
              else void refresh()
              setNotice('已回连主线')
            } finally {
              if (alive.current) setBusy('')
            }
          },
          [project, busy, refresh],
        )

        /** 驳回 → 让分支按原因继续改。 */
        const rejectResult = useCallback(
          async (item) => {
            if (busy) return
            const reason = (() => {
              try {
                return window.prompt('驳回原因（分支会按这个原因继续修改）', '关键结果需要补充置信区间与敏感性分析') || ''
              } catch {
                return ''
              }
            })()
            if (!reason.trim()) return
            setBusy(`reject:${item.path}`)
            setError('')
            try {
              const payload = await postV4Reject(project, item.path, reason.trim())
              if (!alive.current) return
              if (payload && payload.ok === false) {
                setError(payload.message || '驳回失败')
                return
              }
              if (payload && payload.feed) setFeed(payload.feed)
              else void refresh()
              setNotice('已驳回，分支可继续修改')
            } finally {
              if (alive.current) setBusy('')
            }
          },
          [project, busy, refresh],
        )

        if (!project) {
          return h(
            'div',
            { className: 'rdw4-root' },
            h('div', { className: 'rdw4-top' }, h('div', { className: 'rdw4-title' }, '研究项目工作台')),
            h(
              'div',
              { className: 'rdw4-body' },
              h(
                'div',
                { className: 'rdw4-empty' },
                h('div', { style: { marginBottom: 8 } }, '还没有打开研究项目'),
                h(
                  'div',
                  { style: { fontSize: 11.5 } },
                  '在右侧原生对话里说「打开 D:\\路径\\到\\我的研究项目」，AI 会接手；',
                  '也可以在下方直接粘贴项目绝对路径。',
                ),
              ),
              h(
                'div',
                { className: 'rdw4-input-row', style: { marginTop: 10 } },
                h('input', {
                  className: 'rdw4-input',
                  placeholder: '项目绝对路径，例如 D:\\research\\early-phosphate',
                  value: ideaText,
                  onChange: (event) => setIdeaText(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' && ideaText.trim()) {
                      setProject(ideaText.trim())
                      setIdeaText('')
                    }
                  },
                }),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'rdw4-btn primary',
                    disabled: !ideaText.trim(),
                    onClick: () => {
                      if (!ideaText.trim()) return
                      setProject(ideaText.trim())
                      setIdeaText('')
                    },
                  },
                  '打开',
                ),
              ),
            ),
          )
        }

        const tasks = (feed && feed.tasks) || []
        const ideas = (feed && feed.ideas) || []
        const pending = (feed && feed.pending) || []
        const results = (feed && feed.results) || []
        const attention = (feed && feed.attention) || []

        const grouped = (() => {
          const order = []
          const map = new Map()
          for (const task of tasks) {
            if (!map.has(task.module)) {
              map.set(task.module, { module: task.module, moduleName: task.moduleName, items: [] })
              order.push(task.module)
            }
            map.get(task.module).items.push(task)
          }
          return order.map((id) => map.get(id))
        })()

        const tabs = h(
          'div',
          { className: 'rdw4-tabs' },
          V4_TABS.map((item) => {
            const count =
              item.id === 'ideas'
                ? ideas.length
                : item.id === 'results'
                  ? pending.length
                  : item.id === 'goal'
                    ? 0
                    : tasks.length
            return h(
              'button',
              {
                key: item.id,
                type: 'button',
                className: 'rdw4-tab',
                'data-active': tab === item.id ? '1' : '0',
                onClick: () => setTab(item.id),
                title: item.hint,
              },
              `${item.icon} ${item.label}`,
              count > 0 ? h('span', { className: 'rdw4-tab-count' }, String(count)) : null,
            )
          }),
        )

        const strip = feed
          ? h(
              'div',
              { className: 'rdw4-strip' },
              h('span', null, '阶段 ', h('b', null, feed.project.phase || '—')),
              h('span', null, '待确认 ', h('b', null, String(pending.length))),
              h('span', null, '已回连 ', h('b', null, String(results.length))),
              attention.length > 0 ? h('span', null, '需关注 ', h('b', null, String(attention.length))) : null,
            )
          : null

        const body = (() => {
          if (tab === 'ideas') {
            return h(
              'div',
              { className: 'rdw4-body' },
              h(
                'div',
                { className: 'rdw4-input-row' },
                h('textarea', {
                  className: 'rdw4-input',
                  rows: 1,
                  placeholder: '记下想法、疑问或判断，回车保存…',
                  value: ideaText,
                  onChange: (event) => setIdeaText(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      void submitIdea()
                    }
                  },
                }),
                h('input', {
                  className: 'rdw4-tag',
                  placeholder: '标签',
                  value: ideaTag,
                  onChange: (event) => setIdeaTag(event.target.value),
                }),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'rdw4-btn primary',
                    disabled: !ideaText.trim() || busy === 'idea',
                    onClick: () => void submitIdea(),
                  },
                  busy === 'idea' ? '保存中…' : '记下',
                ),
              ),
              ideas.length === 0
                ? h('div', { className: 'rdw4-empty' }, '还没有想法。写一条，AI 会读到并据此推进。')
                : ideas.map((item, index) =>
                    h(
                      'div',
                      { key: `idea-${index}`, className: 'rdw4-idea' },
                      h(
                        'div',
                        { className: 'rdw4-idea-head' },
                        [item.at, item.time].filter(Boolean).join(' '),
                        item.tag ? h('span', { className: 'rdw4-idea-tag' }, ` · ${item.tag}`) : null,
                      ),
                      h('p', { className: 'rdw4-text' }, item.text),
                    ),
                  ),
            )
          }

          if (tab === 'tasks') {
            const needCapability = capability && capability.sessionController === false
            return h(
              'div',
              { className: 'rdw4-body' },
              h(
                'p',
                { className: 'rdw4-hint' },
                '这些是 AI 正在推进的分支。需要加速时，点按钮让它在独立对话里执行，主线对话的上下文不会被撑爆。',
              ),
              needCapability
                ? h(
                    'div',
                    { className: 'rdw4-notice' },
                    '当前宿主未暴露会话控制服务：请回到原生对话，让 AI 用子代理执行分支。',
                  )
                : null,
              grouped.length === 0
                ? h('div', { className: 'rdw4-empty' }, '还没有任务。在原生对话里说「按研究目标开始推进」，AI 会拆出主支与分支。')
                : grouped.map((group) =>
                    h(
                      'div',
                      { key: group.module, className: 'rdw4-group' },
                      h(
                        'div',
                        { className: 'rdw4-group-head' },
                        `${group.module} · ${group.moduleName}`,
                        h('span', { className: 'rdw4-count' }, `${group.items.length} 个分支`),
                      ),
                      group.items.map((task) =>
                        h(
                          'div',
                          { key: `${task.module}-${task.branch}`, className: `rdw4-card ${task.status}` },
                          h(
                            'div',
                            { className: 'rdw4-card-top' },
                            h('span', { className: 'rdw4-mod' }, task.branch),
                            h('span', { className: 'rdw4-name' }, task.branchName),
                            badge(task.status),
                          ),
                          task.handoff
                            ? h('div', { className: 'rdw4-meta' }, `${task.stream} v${task.version} · ${task.handoff}`)
                            : h('div', { className: 'rdw4-meta' }, '还没有产出'),
                          h(
                            'div',
                            { className: 'rdw4-actions' },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'rdw4-btn',
                                disabled: Boolean(busy) || needCapability || task.status === 'accepted',
                                onClick: () => void runBranch(task),
                                title: '在独立原生对话里执行这个分支',
                              },
                              busy === `run:${task.module}/${task.branch}` ? '执行中…' : '在独立对话中执行',
                            ),
                          ),
                          running && running.branch === task.branch && running.module === task.module
                            ? h(
                                'div',
                                { className: 'rdw4-run' },
                                `${V4_RUN_STATUS[running.status] || running.status}${running.message ? ` · ${running.message}` : ''}`,
                              )
                            : null,
                        ),
                      ),
                    ),
                  ),
            )
          }

          return h(
            'div',
            { className: 'rdw4-body' },
            h('p', { className: 'rdw4-hint' }, 'AI 跑完并把结果交上来，会出现在这里等你点头；点头后才回连主线。'),
            pending.length === 0
              ? h('div', { className: 'rdw4-empty' }, '没有待确认的结果。')
              : h(
                  'div',
                  { className: 'rdw4-group' },
                  h('div', { className: 'rdw4-group-head' }, '待你确认', h('span', { className: 'rdw4-count' }, `${pending.length} 项`)),
                  pending.map((item) =>
                    h(
                      'div',
                      { key: item.path, className: 'rdw4-card pending' },
                      h(
                        'div',
                        { className: 'rdw4-card-top' },
                        h('span', { className: 'rdw4-mod' }, `${item.module}/${item.branch}`),
                        h('span', { className: 'rdw4-name' }, item.title || item.stream),
                        badge('pending'),
                      ),
                      h('p', { className: 'rdw4-text' }, item.keyResults || '（无关键结果摘要）'),
                      item.limitations ? h('p', { className: 'rdw4-meta' }, `限制：${item.limitations}`) : null,
                      h('div', { className: 'rdw4-meta' }, `${item.stream} v${item.version} · ${item.path}`),
                      h(
                        'div',
                        { className: 'rdw4-actions' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'rdw4-btn ok',
                            disabled: Boolean(busy),
                            onClick: () => void confirmResult(item),
                          },
                          busy === `confirm:${item.path}` ? '回连中…' : '✅ 满意，回连主线',
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'rdw4-btn danger',
                            disabled: Boolean(busy),
                            onClick: () => void rejectResult(item),
                          },
                          busy === `reject:${item.path}` ? '驳回中…' : '驳回',
                        ),
                      ),
                    ),
                  ),
                ),
            results.length > 0
              ? h(
                  'div',
                  { className: 'rdw4-group', style: { marginTop: 12 } },
                  h('div', { className: 'rdw4-group-head' }, '已回连主线', h('span', { className: 'rdw4-count' }, `${results.length} 项`)),
                  results.slice(0, 30).map((item) =>
                    h(
                      'div',
                      { key: item.path, className: 'rdw4-card accepted' },
                      h(
                        'div',
                        { className: 'rdw4-card-top' },
                        h('span', { className: 'rdw4-mod' }, `${item.module}/${item.branch}`),
                        h('span', { className: 'rdw4-name' }, item.title || item.stream),
                        badge('accepted'),
                        item.stale ? h('span', { className: 'rdw4-badge', style: { color: 'var(--rdw-warn)' } }, '上游已更新') : null,
                      ),
                      h('div', { className: 'rdw4-meta' }, `${item.stream} v${item.version}`),
                    ),
                  ),
                )
              : null,
            attention.length > 0
              ? h(
                  'div',
                  { className: 'rdw4-group', style: { marginTop: 12 } },
                  h('div', { className: 'rdw4-group-head' }, '需要你关注'),
                  attention.map((item, index) =>
                    h(
                      'div',
                      { key: `att-${index}`, className: 'rdw4-card' },
                      h('p', { className: 'rdw4-text' }, item.text),
                    ),
                  ),
                )
              : null,
          )
        })()

        /** 目标页：好问题卡 + 八层框架（只读展示；写卡由 AI 用 rdw_goal 完成）。 */
        const goalBody = (() => {
          if (!goalCard || goalCard.ok === false) {
            return h(
              'div',
              { className: 'rdw4-body' },
              h('div', { className: 'rdw4-empty' }, '还没有好问题卡。'),
              h(
                'p',
                { className: 'rdw4-hint', style: { marginTop: 10 } },
                '在原生对话里说「帮我把这个题过一遍好问题卡」，AI 会调用 rdw_goal 逐步问你：竞争性解释是什么、什么观测会推翻它。',
              ),
            )
          }
          const fields = Object.entries(goalCard.card || {})
          return h(
            'div',
            { className: 'rdw4-body' },
            h(
              'p',
              { className: 'rdw4-hint' },
              `好问题卡已填 ${goalCard.filled}/${goalCard.total} 项。` +
                (goalCard.complete ? '立项要素齐了。' : '缺的项由 AI 在对话里逐步补齐；最要紧的是「推翻条件」——写不出就先别开工。'),
            ),
            goalCard.goalSummary
              ? h(
                  'div',
                  { className: 'rdw4-card', style: { borderLeft: '3px solid var(--rdw-accent)' } },
                  h('div', { className: 'rdw4-group-head', style: { marginBottom: 4 } }, '写回项目的研究目标'),
                  h('p', { className: 'rdw4-text' }, goalCard.goalSummary),
                )
              : null,
            fields.length === 0
              ? h('div', { className: 'rdw4-empty' }, '卡片字段还都是空的。')
              : h(
                  'div',
                  { className: 'rdw4-group', style: { marginTop: 10 } },
                  h('div', { className: 'rdw4-group-head' }, '卡片字段'),
                  fields.map(([key, field]) =>
                    h(
                      'div',
                      { key, className: 'rdw4-card' },
                      h(
                        'div',
                        { className: 'rdw4-card-top' },
                        h('span', { className: 'rdw4-name' }, (field && field.label) || key),
                        (field && String(field.value || '').trim()) ? badge('accepted') : badge('todo'),
                      ),
                      h(
                        'p',
                        { className: `rdw4-text${(field && String(field.value || '').trim()) ? '' : ' rdw4-muted'}` },
                        (field && String(field.value || '').trim()) || '（待补）',
                      ),
                    ),
                  ),
                ),
            Array.isArray(goalCard.layers) && goalCard.layers.length > 0
              ? h(
                  'div',
                  { className: 'rdw4-group', style: { marginTop: 12 } },
                  h('div', { className: 'rdw4-group-head' }, '八层假设审计'),
                  goalCard.layers.map((layer) =>
                    h(
                      'div',
                      { key: `layer-${layer.id}`, className: 'rdw4-card' },
                      h(
                        'div',
                        { className: 'rdw4-card-top' },
                        h('span', { className: 'rdw4-mod' }, `L${layer.id}`),
                        h('span', { className: 'rdw4-name' }, layer.name),
                        String(layer.answer || '').trim() ? badge('accepted') : badge('todo'),
                      ),
                      h('p', { className: 'rdw4-text rdw4-muted' }, layer.ask),
                      String(layer.answer || '').trim()
                        ? h('p', { className: 'rdw4-text', style: { marginTop: 4 } }, layer.answer)
                        : null,
                    ),
                  ),
                )
              : null,
          )
        })()

        return h(
          'div',
          { className: 'rdw4-root' },
          h('style', null, V4_CSS),
          h(
            'div',
            { className: 'rdw4-top' },
            h('div', { className: 'rdw4-title', title: project }, (feed && feed.project.title) || project),
            h('div', { className: 'rdw4-sub' }, feed && feed.project.id ? feed.project.id : ''),
            h('div', { className: 'rdw4-spacer' }),
            h(
              'button',
              { type: 'button', className: 'rdw4-btn', disabled: busy === 'refresh', onClick: () => void refresh() },
              busy === 'refresh' ? '刷新中…' : '刷新',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'rdw4-btn',
                onClick: () => {
                  storeProject('')
                  setProject('')
                  setFeed(null)
                },
                title: '换一个研究项目',
              },
              '换项目',
            ),
          ),
          strip,
          tabs,
          error ? h('p', { className: 'rdw4-error' }, error) : null,
          notice ? h('p', { className: 'rdw4-notice' }, notice) : null,
          tab === 'goal' ? goalBody : body,
          h(
            'div',
            { className: 'rdw4-foot' },
            h('span', null, '流程由 AI 推进；你只需要给想法、看结果、点头。'),
            h('div', { className: 'rdw4-spacer' }),
            capability && capability.tools === false ? h('span', null, '（宿主未提供工具，AI 只能读）') : null,
          ),
        )
      }

      return V4Panel
    }

    // --- Module: src/v4/index.js ---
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



    const PANEL_KEY = 'research-workbench'
    const TITLE = '研究项目工作台'
    const ICON_ORDER = 21

    /** 侧栏图标：一束「想法 → 任务 → 结果」的收敛箭头。 */
    function WorkbenchIcon(React) {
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
    function createClientPlugin(React) {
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

    return createClientPlugin(React)
  },
})
