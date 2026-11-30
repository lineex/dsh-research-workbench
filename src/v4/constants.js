/**
 * v4 自动驾驶 — 前端常量与样式。
 *
 * 只保留三页签需要的令牌；不引入第三方依赖，样式全部走宿主主题变量，
 * 明暗主题与主题切换由宿主统一处理（V4-CONTRACT §6）。
 */

/** 宿主路由前缀（与 lib/host.js 的 ROUTE_PREFIX 一致）。 */
export const V4_ROUTE = '/research-workbench'

/**
 * 页签（用户只关心这几种东西）。
 *
 * 默认停「任务」：那是用户最常看的一屏。目标卡放在「结果」之后而不是最前，
 * 因为它是立项时看一次的，不该占据每次打开工作台的视线。
 */
export const V4_TABS = [
  { id: 'ideas', label: '想法', icon: '💡', hint: '随手记下的判断、疑问、灵感，落盘到项目，不会随对话丢失' },
  { id: 'tasks', label: '任务', icon: '🌿', hint: 'AI 正在推进的分支；需要加速时可在独立对话里执行' },
  { id: 'results', label: '结果', icon: '✅', hint: '待你确认的成果与已回连主线的结果' },
  { id: 'goal', label: '目标', icon: '🎯', hint: '好问题卡与八层假设审计：这个课题能不能被观测推翻' },
]

/** 分支状态 → 显示文案与色调。 */
export const V4_STATUS = {
  todo: { label: '待开始', tone: 'idle' },
  draft: { label: '草稿中', tone: 'draft' },
  pending: { label: '待你确认', tone: 'provisional' },
  accepted: { label: '已回连', tone: 'accepted' },
  rejected: { label: '已驳回', tone: 'rejected' },
  blocked: { label: '阻塞', tone: 'blocked' },
}

/** 分支执行状态 → 文案。 */
export const V4_RUN_STATUS = {
  running: '执行中',
  succeeded: '已结束',
  failed: '执行失败',
  timeout: '仍在后台',
  waiting: '等待输入',
}

/** 面板样式（全部使用宿主 CSS 变量，跟随明暗主题）。 */
export const V4_CSS = `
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
export const V4_TONE_CSS = {
  idle: { color: 'var(--rdw-st-draft)', bg: 'var(--rdw-st-draft-soft)' },
  draft: { color: 'var(--rdw-st-draft)', bg: 'var(--rdw-st-draft-soft)' },
  provisional: { color: 'var(--rdw-st-provisional)', bg: 'var(--rdw-st-provisional-soft)' },
  accepted: { color: 'var(--rdw-st-accepted)', bg: 'var(--rdw-st-accepted-soft)' },
  rejected: { color: 'var(--rdw-st-rejected)', bg: 'var(--rdw-st-rejected-soft)' },
  blocked: { color: 'var(--rdw-st-blocked)', bg: 'var(--rdw-st-blocked-soft)' },
}