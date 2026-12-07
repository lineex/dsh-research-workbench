/**
 * 权限与状态契约（四类任务权限 + 确认绑定版本 + 上游变化自动过期）。
 *
 * 为什么单独一层：
 *   工作台已经区分了「谁能做什么」（policy）与「什么时候跑」（trigger），
 *   但缺两件更基础的东西：
 *     1. **操作分层**：不是「AI 做 / 人做」二分，而是按
 *        「规则是否明确、结果能否自动验证、失败是否可恢复、是否改变科学判断」
 *        四个问题判定归属。归错层的后果比不做更严重。
 *     2. **确认绑定版本**：孤立的「通过」按钮会让旧批准被套用到新结果上。
 *        每次确认必须绑定被确认对象、范围、理由、人和它依赖的上游版本；
 *        上游一变，相关确认自动标为过期。
 *
 * 本模块是纯函数，不读盘、不写盘、不调模型，便于单测与审计。
 */

/* ------------------------------------------------------------ 四类权限 */

/** AUTO：确定性自动任务（可机械验证、可回滚、不改结论）。 */
export const TIER_AUTO = 'AUTO'
/** AI_DRAFT：AI 产出草稿，默认待审，不自动成为权威内容。 */
export const TIER_AI_DRAFT = 'AI_DRAFT'
/** HUMAN_GATE：必须研究者确认（改变设计、解释或发布状态）。 */
export const TIER_HUMAN_GATE = 'HUMAN_GATE'
/** BLOCKED：证据或前置条件不足，暂停下游并指出缺什么。 */
export const TIER_BLOCKED = 'BLOCKED'
export const TIERS = Object.freeze([TIER_AUTO, TIER_AI_DRAFT, TIER_HUMAN_GATE, TIER_BLOCKED])

/**
 * 用四个问题判定一个操作属于哪一类。
 *
 *   规则是否明确？结果能否自动验证？失败是否可恢复？是否改变科学判断？
 *
 * 前三项都满足、最后一项为「否」→ 才适合 AUTO。
 * 会改变科学判断 → 一律 HUMAN_GATE，无论前三个问题答案如何。
 * 前置条件缺失 → BLOCKED（不是 AUTO，也不是 AI_DRAFT）。
 *
 * @param {object} input
 * @param {boolean} input.rulesClear 规则是否明确
 * @param {boolean} input.autoVerifiable 结果能否自动验证
 * @param {boolean} input.recoverable 失败是否可恢复
 * @param {boolean} input.changesScience 是否改变研究设计/解释/发布状态
 * @param {boolean} [input.preconditionsMet] 前置条件是否满足（默认 true）
 * @param {string[]} [input.missing] 缺失的前置条件（用于说明）
 */
export function classifyOperation(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const missing = Array.isArray(opts.missing) ? opts.missing.filter((item) => typeof item === 'string') : []
  const preconditionsMet = opts.preconditionsMet !== false && missing.length === 0

  if (!preconditionsMet) {
    return {
      tier: TIER_BLOCKED,
      reason: missing.length > 0 ? `前置条件不足：${missing.join('、')}` : '前置条件不足',
      missing,
    }
  }
  if (opts.changesScience === true) {
    return {
      tier: TIER_HUMAN_GATE,
      reason: '会改变研究问题、设计、解释或发布状态，必须研究者确认',
      missing: [],
    }
  }
  const clear = opts.rulesClear === true
  const verifiable = opts.autoVerifiable === true
  const recoverable = opts.recoverable === true
  if (clear && verifiable && recoverable) {
    return { tier: TIER_AUTO, reason: '规则明确、可自动验证、失败可恢复，且不改科学判断', missing: [] }
  }
  const why = [
    !clear && '规则不够明确',
    !verifiable && '结果无法自动验证',
    !recoverable && '失败难以恢复',
  ].filter(Boolean)
  return { tier: TIER_AI_DRAFT, reason: `可产出草稿待审：${why.join('、')}`, missing: [] }
}

/** 该权限是否允许在无人在场时执行。 */
export function canRunUnattended(tier) {
  return tier === TIER_AUTO
}

/** 该权限的产物是否默认可成为权威内容。 */
export function isAuthoritative(tier) {
  return tier === TIER_AUTO
}

/* ------------------------------------------------------------ 流程状态 */

export const STATE_DRAFT = 'DRAFT'
export const STATE_PROPOSED = 'PROPOSED'
export const STATE_HUMAN_APPROVED = 'HUMAN_APPROVED'
export const STATE_EXECUTING = 'EXECUTING'
export const STATE_MACHINE_CHECKED = 'MACHINE_CHECKED'
export const STATE_HUMAN_ACCEPTED = 'HUMAN_ACCEPTED'
export const STATE_RELEASE_READY = 'RELEASE_READY'
export const STATE_HUMAN_FINALIZED = 'HUMAN_FINALIZED'
export const STATE_STALE = 'STALE'

export const STATES = Object.freeze([
  STATE_DRAFT,
  STATE_PROPOSED,
  STATE_HUMAN_APPROVED,
  STATE_EXECUTING,
  STATE_MACHINE_CHECKED,
  STATE_HUMAN_ACCEPTED,
  STATE_RELEASE_READY,
  STATE_HUMAN_FINALIZED,
  STATE_STALE,
])

/** 只能由人触发的目标状态：批准、接受、最终冻结。 */
export const HUMAN_ONLY_STATES = Object.freeze([
  STATE_HUMAN_APPROVED,
  STATE_HUMAN_ACCEPTED,
  STATE_HUMAN_FINALIZED,
])

/**
 * 状态机。`actor` 表示谁可以触发这条迁移：
 *   ai     —— AI/系统可推进
 *   human  —— 只有研究者
 *   system —— 上游变化导致（自动）
 */
const TRANSITIONS = Object.freeze([
  { from: STATE_DRAFT, to: STATE_PROPOSED, actor: 'ai' },
  { from: STATE_PROPOSED, to: STATE_HUMAN_APPROVED, actor: 'human' },
  { from: STATE_PROPOSED, to: STATE_DRAFT, actor: 'human' },
  { from: STATE_HUMAN_APPROVED, to: STATE_EXECUTING, actor: 'ai' },
  { from: STATE_EXECUTING, to: STATE_MACHINE_CHECKED, actor: 'ai' },
  { from: STATE_EXECUTING, to: STATE_PROPOSED, actor: 'ai' },
  { from: STATE_MACHINE_CHECKED, to: STATE_HUMAN_ACCEPTED, actor: 'human' },
  { from: STATE_MACHINE_CHECKED, to: STATE_HUMAN_APPROVED, actor: 'human' },
  { from: STATE_HUMAN_ACCEPTED, to: STATE_RELEASE_READY, actor: 'ai' },
  { from: STATE_RELEASE_READY, to: STATE_HUMAN_FINALIZED, actor: 'human' },
  // 任何非终态都可因上游变化进入 STALE
  { from: STATE_DRAFT, to: STATE_STALE, actor: 'system' },
  { from: STATE_PROPOSED, to: STATE_STALE, actor: 'system' },
  { from: STATE_HUMAN_APPROVED, to: STATE_STALE, actor: 'system' },
  { from: STATE_EXECUTING, to: STATE_STALE, actor: 'system' },
  { from: STATE_MACHINE_CHECKED, to: STATE_STALE, actor: 'system' },
  { from: STATE_HUMAN_ACCEPTED, to: STATE_STALE, actor: 'system' },
  { from: STATE_RELEASE_READY, to: STATE_STALE, actor: 'system' },
])

/** 从 STALE 恢复：回到需要重新确认的位置（人触发）。 */
const STALE_RECOVERY = Object.freeze([
  { from: STATE_STALE, to: STATE_DRAFT, actor: 'human' },
  { from: STATE_STALE, to: STATE_PROPOSED, actor: 'human' },
  { from: STATE_STALE, to: STATE_HUMAN_APPROVED, actor: 'human' },
  { from: STATE_STALE, to: STATE_HUMAN_ACCEPTED, actor: 'human' },
])

/** 是否可以执行某次迁移。 */
export function canTransition(from, to, actor) {
  const allowed = [...TRANSITIONS, ...STALE_RECOVERY].some(
    (rule) => rule.from === from && rule.to === to && rule.actor === actor,
  )
  if (!allowed) {
    return { ok: false, reason: `不允许 ${from} → ${to}（actor=${actor}）` }
  }
  // 双保险：人专属状态绝不能由 ai/system 触达
  if (HUMAN_ONLY_STATES.includes(to) && actor !== 'human') {
    return { ok: false, reason: `${to} 只能由研究者触发` }
  }
  return { ok: true, reason: '' }
}

/** 该状态下 AI 还能不能继续推进（用于自动编排判定）。 */
export function aiCanProceed(state) {
  return (
    state === STATE_DRAFT ||
    state === STATE_HUMAN_APPROVED ||
    state === STATE_EXECUTING ||
    state === STATE_HUMAN_ACCEPTED
  )
}

/* ------------------------------------------------------- 确认绑定版本 */

/** 决策状态（与证据状态分开）。 */
export const DECISION_PROVISIONAL = 'provisional'
export const DECISION_ACCEPTED = 'accepted'
export const DECISION_REJECTED = 'rejected'
export const DECISION_SUPERSEDED = 'superseded'
export const DECISION_STATES = Object.freeze([
  DECISION_PROVISIONAL,
  DECISION_ACCEPTED,
  DECISION_REJECTED,
  DECISION_SUPERSEDED,
])

/** 确认范围。 */
export const SCOPE_PROTOCOL = 'protocol'
export const SCOPE_COHORT = 'cohort'
export const SCOPE_RESULT = 'result'
export const SCOPE_RELEASE = 'release'
export const SCOPES = Object.freeze([SCOPE_PROTOCOL, SCOPE_COHORT, SCOPE_RESULT, SCOPE_RELEASE])

/** 依赖条目归一化：kind + id + hash（哈希可缺，但缺了就无法判过期）。 */
export function normalizeDependency(entry) {
  const raw = entry && typeof entry === 'object' ? entry : {}
  return {
    kind: typeof raw.kind === 'string' ? raw.kind.trim().slice(0, 30) : '',
    id: typeof raw.id === 'string' ? raw.id.trim().slice(0, 200) : '',
    hash: typeof raw.hash === 'string' ? raw.hash.trim().toLowerCase() : '',
  }
}

/**
 * 生成一条确认记录。
 *
 * 必须绑定：对象 + 版本/哈希 + 范围 + 决定 + 理由 + 人 + 时间 + 依赖的上游版本。
 * 缺任何一项都不算有效确认——这是「旧批准不能被套用到新结果」的前提。
 */
export function createApproval(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const decision = DECISION_STATES.includes(opts.decision) ? opts.decision : DECISION_PROVISIONAL
  const scope = SCOPES.includes(opts.scope) ? opts.scope : SCOPE_RESULT
  const target = opts.target && typeof opts.target === 'object' ? opts.target : {}
  const dependencies = (Array.isArray(opts.dependsOn) ? opts.dependsOn : [])
    .map(normalizeDependency)
    .filter((item) => item.kind && item.id)

  const problems = []
  if (!String(target.id || '').trim()) problems.push('缺少被确认对象')
  if (!String(target.version || '').trim()) problems.push('缺少对象版本')
  if (!String(target.hash || '').trim()) problems.push('缺少对象内容哈希')
  if (!String(opts.reason || '').trim()) problems.push('缺少决定理由')
  if (!String(opts.by || '').trim()) problems.push('缺少确认人')
  if (decision === DECISION_ACCEPTED && dependencies.length === 0) {
    problems.push('接受类决定必须记录依赖的上游版本')
  }

  return {
    id: typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : `AP-${Date.now()}`,
    target: {
      kind: typeof target.kind === 'string' ? target.kind.slice(0, 30) : 'result',
      id: String(target.id || '').slice(0, 200),
      version: String(target.version || '').slice(0, 60),
      hash: String(target.hash || '').toLowerCase().slice(0, 64),
    },
    scope,
    decision,
    reason: String(opts.reason || '').slice(0, 500),
    by: String(opts.by || '').slice(0, 80),
    at: typeof opts.at === 'string' ? opts.at : new Date().toISOString(),
    dependsOn: dependencies,
    valid: problems.length === 0,
    problems,
  }
}

/**
 * 判断一条确认是否已过期。
 *
 * 规则：任一依赖项的当前哈希与确认时记录的不一致（或依赖已不存在）→ 过期。
 * 与目标无关的上游变化不会让确认失效（避免让人重复确认无关事项）。
 *
 * @param {object} approval
 * @param {Array<{kind:string,id:string,hash:string}>} currentDependencies 当前上游版本
 */
export function evaluateApproval(approval, currentDependencies) {
  if (!approval || typeof approval !== 'object') {
    return { status: 'invalid', stale: false, reasons: ['没有确认记录'] }
  }
  if (approval.valid === false) {
    return { status: 'invalid', stale: false, reasons: approval.problems || ['确认记录不完整'] }
  }
  const current = new Map()
  for (const item of (Array.isArray(currentDependencies) ? currentDependencies : []).map(normalizeDependency)) {
    if (item.kind && item.id) current.set(`${item.kind}:${item.id}`, item.hash)
  }
  const reasons = []
  for (const dep of approval.dependsOn || []) {
    const key = `${dep.kind}:${dep.id}`
    if (!current.has(key)) {
      reasons.push(`依赖已不存在：${key}`)
      continue
    }
    const now = current.get(key)
    if (!dep.hash) {
      // 确认时就没记哈希：无法判断，按过期处理（宁可重审）
      reasons.push(`依赖缺少哈希，无法判断是否变化：${key}`)
      continue
    }
    if (now !== dep.hash) {
      reasons.push(`依赖已变化：${key}`)
    }
  }
  return {
    status: reasons.length === 0 ? 'current' : 'stale',
    stale: reasons.length > 0,
    reasons,
  }
}

/** 批量判定：只返回需要重新审阅的确认。 */
export function staleApprovals(approvals, currentDependencies) {
  return (Array.isArray(approvals) ? approvals : [])
    .map((approval) => ({ approval, ...evaluateApproval(approval, currentDependencies) }))
    .filter((item) => item.stale)
}

/**
 * 检查一次「机器检查通过」能否替代人工接受。
 *
 * 答案永远是不能：机械检查只代表条件满足，不改变科学结论。
 * 这个函数存在的意义是让这条规则可被测试、被引用，而不是散落在注释里。
 */
export function canMachineCheckReplaceHumanAccept() {
  return false
}

/** 证据状态与决定状态必须分开：机械检查不改变证据等级。 */
export function evidenceLevelAfterMachineCheck(currentLevel) {
  return currentLevel
}