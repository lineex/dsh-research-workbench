/**
 * v4 授权与准入（参考 dsh-superagent-prototype 的 Eval / Mandate / Report 设计）。
 *
 * 为什么要这一层：
 *   工作台已经有「AI 自动推进」，但缺少一套**可判定、可审计**的授权语言：
 *     - 谁让这件事发生（用户明确要求 / AI 推断）；
 *     - 在什么规则版本下被允许（Policy version）；
 *     - 允许到哪一步（scope）；
 *     - 现在卡在哪（进展 / 等待 / 就绪 / 受阻 / 失败 / 无需处理）。
 *   没有这套语言时，AI 只能凭上下文猜「现在能不能动手」，
 *   于是要么越界自动执行，要么该推进时停下来问人。
 *
 * 借鉴的三条核心机制（按研究场景改写）：
 *   1. Gate（准入）：确定性判断强度 —— explicit（用户点名要求）/ inferred（AI 推断的候选）
 *      / not_admitted（不许）。模型不能把 inferred 当成 explicit。
 *   2. Mandate（授权）：一旦受理，记录当时的策略版本、范围、依据；
 *      策略变化后**不立即撤销**进行中的工作，但恢复工作前要重新校验。
 *   3. Report（汇报）：用固定词表表达状态，不用自由文本猜。
 *      `blocked`（受阻，等人或等资源）与 `failed`（失败）必须分开。
 *
 * 本模块是纯函数，不读写磁盘、不发请求，便于单元测试。
 */

/** 受理模式：默认 observe（只记录 AI 会做什么，不真做）。 */
export const ACCEPT_MODES = Object.freeze(['off', 'observe', 'auto'])

/** 请求强度。 */
export const STRENGTH_EXPLICIT = 'explicit'
export const STRENGTH_INFERRED = 'inferred'
export const STRENGTH_NOT_ADMITTED = 'not_admitted'
export const STRENGTHS = Object.freeze([STRENGTH_EXPLICIT, STRENGTH_INFERRED, STRENGTH_NOT_ADMITTED])

/** 准入决定。 */
export const DECISION_ACCEPT = 'accept'
export const DECISION_STOP = 'stop'
export const DECISION_IGNORE = 'ignore'
export const DECISION_UNAVAILABLE = 'unavailable'
export const DECISIONS = Object.freeze([DECISION_ACCEPT, DECISION_STOP, DECISION_IGNORE, DECISION_UNAVAILABLE])

/** 执行汇报状态（固定词表）。 */
export const REPORT_PROGRESS = 'progress'
export const REPORT_WAITING = 'waiting'
export const REPORT_READY = 'ready'
export const REPORT_BLOCKED = 'blocked'
export const REPORT_FAILED = 'failed'
export const REPORT_DROPPED = 'dropped'
export const REPORT_STATES = Object.freeze([
  REPORT_PROGRESS,
  REPORT_WAITING,
  REPORT_READY,
  REPORT_BLOCKED,
  REPORT_FAILED,
  REPORT_DROPPED,
])

/** 默认策略：全部关掉自动执行，只记录 AI 会做什么。 */
export function defaultPolicy() {
  return {
    version: 1,
    mode: 'observe',
    // 规则：团队写下来的、允许 AI 主动做的事。没有规则时 AI 只能响应用户明确要求。
    rules: [],
  }
}

/**
 * 内置规则白名单。
 *
 * ⚠ 只有这里列出的 id 才能被启用；`effect` 必须是已知类型。
 * 当前只支持 `notice-only`：**只产生只读提示，不写成果、不开会话、不调模型**。
 * 以后要加「会改东西」的规则，必须先在这里显式声明 effect，避免策略文件里
 * 随便写个 id 就变成隐式权限。
 */
export const RULE_EFFECT_NOTICE_ONLY = 'notice-only'
export const BUILTIN_RULES = Object.freeze([
  Object.freeze({
    id: 'context-stale-notice',
    name: '递归上下文过期提示',
    effect: RULE_EFFECT_NOTICE_ONLY,
    instruction:
      '当某个主支/分支的上游已验收成果比它自己的 CONTEXT.md 更新时，产生一条只读提示，' +
      '提醒研究者该节点的递归上下文已过期；不自动注入、不自动执行任何工作。',
  }),
])

/** 按 id 取内置规则；未登记返回 null。 */
export function builtinRule(id) {
  const key = typeof id === 'string' ? id.trim() : ''
  return BUILTIN_RULES.find((rule) => rule.id === key) || null
}

/** 过滤出「只读提示」类规则（当前唯一支持的 effect）。 */
export function noticeRules(policy) {
  const normalized = normalizePolicy(policy)
  return normalized.rules
    .map((rule) => builtinRule(rule.id))
    .filter((rule) => rule && rule.effect === RULE_EFFECT_NOTICE_ONLY)
}

/** 归一化策略（读盘/来自 HTTP 时都用它，避免脏数据进入判断）。 */
export function normalizePolicy(input) {
  const base = defaultPolicy()
  const raw = input && typeof input === 'object' ? input : {}
  const mode = ACCEPT_MODES.includes(raw.mode) ? raw.mode : base.mode
  const version = Number.isFinite(Number(raw.version)) && Number(raw.version) > 0 ? Math.floor(Number(raw.version)) : base.version
  const rules = Array.isArray(raw.rules)
    ? raw.rules
        .filter((rule) => rule && typeof rule === 'object')
        .map((rule, index) => ({
          id: typeof rule.id === 'string' && rule.id.trim() ? rule.id.trim() : `rule-${index + 1}`,
          name: typeof rule.name === 'string' ? rule.name.trim() : '',
          instruction: typeof rule.instruction === 'string' ? rule.instruction.trim() : '',
          enabled: rule.enabled !== false,
        }))
        .filter((rule) => rule.enabled)
    : []
  return { version, mode, rules }
}

/** 判断一次请求的强度。确定性规则，模型无法伪造。 */
export function classifyStrength(input) {
  const opts = input && typeof input === 'object' ? input : {}
  // 机器人/外部来源永远不能构成明确要求。
  if (opts.machine === true) return STRENGTH_INFERRED
  if (opts.addressed === true && opts.senderAllowed === true) return STRENGTH_EXPLICIT
  if (opts.senderAllowed === true && opts.followUp === true) return STRENGTH_EXPLICIT
  if (opts.mode === 'off') return STRENGTH_NOT_ADMITTED
  if (opts.senderAllowed === false && opts.addressed !== true) return STRENGTH_NOT_ADMITTED
  if (opts.mode === 'observe' || opts.mode === 'auto' || opts.mode === undefined) return STRENGTH_INFERRED
  return STRENGTH_NOT_ADMITTED
}

/**
 * 准入判定。
 *
 * @param {object} input
 * @param {string} input.strength
 * @param {object} input.policy normalizePolicy 的产物
 * @param {string[]} [input.matchedRules] 命中的规则 id（inferred 必须至少命中一条）
 * @returns {{decision:string, wouldAccept:boolean, strength:string, reason:string}}
 */
export function gate(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const policy = normalizePolicy(opts.policy)
  const strength = STRENGTHS.includes(opts.strength) ? opts.strength : STRENGTH_NOT_ADMITTED
  const matched = Array.isArray(opts.matchedRules) ? opts.matchedRules.filter((id) => typeof id === 'string') : []

  if (strength === STRENGTH_NOT_ADMITTED) {
    return { decision: DECISION_IGNORE, wouldAccept: false, strength, reason: '来源或身份不允许发起工作' }
  }
  if (strength === STRENGTH_EXPLICIT) {
    return { decision: DECISION_ACCEPT, wouldAccept: true, strength, reason: '用户明确要求，任何模式下都受理' }
  }
  // inferred：必须有命中规则，且模式允许。
  if (matched.length === 0) {
    return { decision: DECISION_IGNORE, wouldAccept: false, strength, reason: 'AI 推断的候选未命中任何已启用规则' }
  }
  if (policy.mode === 'off') {
    return { decision: DECISION_IGNORE, wouldAccept: false, strength, reason: '受理模式为 off，推断性工作不启动' }
  }
  if (policy.mode === 'observe') {
    return { decision: DECISION_IGNORE, wouldAccept: true, strength, reason: '观察模式：记录「本可受理」，但不执行' }
  }
  return { decision: DECISION_ACCEPT, wouldAccept: true, strength, reason: `命中规则 ${matched.join(', ')}，自动受理` }
}

/**
 * 生成授权记录。一旦受理就不再变；范围扩大要重新受理。
 */
export function createMandate(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const policy = normalizePolicy(opts.policy)
  return {
    policyVersion: policy.version,
    mode: policy.mode,
    strength: STRENGTHS.includes(opts.strength) ? opts.strength : STRENGTH_NOT_ADMITTED,
    scope: typeof opts.scope === 'string' && opts.scope.trim() ? opts.scope.trim() : 'branch',
    matchedRules: Array.isArray(opts.matchedRules) ? opts.matchedRules.map(String) : [],
    requestedBy: typeof opts.requestedBy === 'string' ? opts.requestedBy : 'user',
    createdAt: typeof opts.createdAt === 'string' ? opts.createdAt : new Date().toISOString(),
  }
}

/**
 * 恢复工作前重新校验。
 *
 * 策略变化不会立即撤销正在跑的工作（半成品比不跑更糟），
 * 但**恢复**一个已结束的工单前必须重验：规则被删、模式降级、来源关闭，
 * 都不该让它悄悄继续。
 *
 * @returns {{ok:boolean, reason:string}}
 */
export function revalidateMandate(mandate, policy) {
  const target = normalizePolicy(policy)
  if (!mandate || typeof mandate !== 'object') return { ok: false, reason: '没有授权记录' }
  if (mandate.strength === STRENGTH_NOT_ADMITTED) return { ok: false, reason: '强度不足' }
  // 明确要求来自人：任何模式（含 off）都不撤销。
  // off 只关掉「推断性」工作，不限制人直接要求的事。
  if (mandate.strength === STRENGTH_EXPLICIT) return { ok: true, reason: '' }
  if (target.mode !== 'auto') return { ok: false, reason: '受理模式已降级为观察/关闭，推断性授权失效' }
  const enabled = new Set(target.rules.map((rule) => rule.id))
  const stillMatched = (mandate.matchedRules || []).filter((id) => enabled.has(id))
  if (stillMatched.length === 0) return { ok: false, reason: '命中的规则已被删除或停用' }
  return { ok: true, reason: '' }
}

/** 汇报状态是否属于「等人工」——决定是否打扰研究者。 */
export function needsHuman(reportState) {
  return reportState === REPORT_WAITING || reportState === REPORT_BLOCKED
}

/** 汇报状态是否终态。 */
export function isTerminalReport(reportState) {
  return reportState === REPORT_READY || reportState === REPORT_FAILED || reportState === REPORT_DROPPED
}

/**
 * 把汇报状态翻译成工作台现有的运行状态（/v4/run 的 status）。
 * 保持单一词表映射，避免两处各自解释状态。
 */
export function reportToRunStatus(reportState) {
  switch (reportState) {
    case REPORT_READY:
      return 'succeeded'
    case REPORT_FAILED:
      return 'failed'
    case REPORT_BLOCKED:
    case REPORT_WAITING:
      return 'waiting'
    case REPORT_DROPPED:
      return 'cancelled'
    case REPORT_PROGRESS:
    default:
      return 'running'
  }
}