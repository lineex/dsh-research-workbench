/**
 * v4 自动驾驶 — 三页签面板。
 *
 * 设计原则（V4-CONTRACT §6）：
 *   - 对话由宿主原生渲染（面板不内嵌聊天），本面板只做侧边「想法 / 任务 / 结果」；
 *   - 用户能做的动作只有三类：记想法、让分支在独立对话里跑、对结果满意/驳回；
 *   - 流程推进交给 AI（rdw_* 工具），界面不暴露建主支/交接/DAG 等工程操作。
 */

import { V4_CSS, V4_RUN_STATUS, V4_STATUS, V4_TABS, V4_TONE_CSS } from './constants.js'
import {
  fetchV4Feed,
  fetchV4Goal,
  fetchV4Health,
  postV4Confirm,
  postV4Idea,
  postV4Reject,
  postV4RunBranch,
  pollV4Run,
} from './api.js'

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
export function createV4Panel(React) {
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
            project,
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