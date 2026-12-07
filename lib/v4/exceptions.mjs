/**
 * 门禁例外（exceptions）—— 让合法边界情况有正规申报通道，而不是逼人绕过门禁。
 *
 * 为什么必须有：
 *   没有例外通道时，门禁一旦挡路，人就会直接改数据或忽略报告——门禁形同虚设。
 *   但例外也不能变成「一键通过」，否则等于没有门禁。
 *
 * 三条硬规则：
 *   1. **例外永远不能把 fail 改成 pass**：最多降级为「带例外的 warn」。
 *   2. **例外必须有截止条件与批准人**：没有期限的例外就是永久豁免。
 *   3. **过期例外自动失效**：deadline 之后不再产生任何效果。
 *
 * 纯函数，不读盘、不写盘。
 */

export const EXCEPTION_ACTIVE = 'active'
export const EXCEPTION_EXPIRED = 'expired'
export const EXCEPTION_REVOKED = 'revoked'

/** 必填字段（缺任何一个都不算有效例外）。 */
const REQUIRED_FIELDS = ['gate', 'reason', 'impact', 'mitigation', 'deadline', 'approver']

/**
 * 生成一条例外记录。
 *
 * @param {object} input
 * @param {string} input.gate 门禁 id
 * @param {string} [input.scope] 适用范围（如 result id / release id）
 * @param {string} input.reason 为什么需要例外
 * @param {string} input.impact 例外带来的影响
 * @param {string} input.mitigation 缓解措施
 * @param {string} input.deadline 截止条件/日期（ISO 或明确条件）
 * @param {string} input.approver 批准人
 * @param {string} [input.release] 适用发布包
 */
export function createException(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const problems = []
  for (const field of REQUIRED_FIELDS) {
    if (!String(opts[field] || '').trim()) problems.push(`缺少 ${field}`)
  }
  return {
    id: typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : `EX-${Date.now()}`,
    gate: String(opts.gate || '').trim().slice(0, 80),
    scope: String(opts.scope || '').trim().slice(0, 200),
    release: String(opts.release || '').trim().slice(0, 120),
    reason: String(opts.reason || '').trim().slice(0, 500),
    impact: String(opts.impact || '').trim().slice(0, 500),
    mitigation: String(opts.mitigation || '').trim().slice(0, 500),
    deadline: String(opts.deadline || '').trim().slice(0, 100),
    approver: String(opts.approver || '').trim().slice(0, 80),
    createdAt: typeof opts.createdAt === 'string' ? opts.createdAt : new Date().toISOString(),
    revoked: opts.revoked === true,
    valid: problems.length === 0,
    problems,
  }
}

/**
 * 判断例外当前是否生效。
 *
 * deadline 支持 ISO 日期（过期即失效）或纯文本条件（如「投稿前」）；
 * 纯文本无法机械判断时按**有效**处理，但会在 note 里标明需人工确认。
 */
export function evaluateException(exception, now) {
  if (!exception || typeof exception !== 'object') {
    return { status: EXCEPTION_EXPIRED, active: false, note: '没有例外记录' }
  }
  if (exception.valid === false) {
    return { status: EXCEPTION_EXPIRED, active: false, note: `例外不完整：${(exception.problems || []).join('、')}` }
  }
  if (exception.revoked === true) {
    return { status: EXCEPTION_REVOKED, active: false, note: '例外已被撤销' }
  }
  const deadline = String(exception.deadline || '').trim()
  const parsed = Date.parse(deadline)
  if (Number.isFinite(parsed)) {
    const current = Number.isFinite(Number(now)) ? Number(now) : Date.now()
    if (current > parsed) {
      return { status: EXCEPTION_EXPIRED, active: false, note: `已过截止时间 ${deadline}` }
    }
    return { status: EXCEPTION_ACTIVE, active: true, note: `有效至 ${deadline}` }
  }
  // 非日期型截止条件：无法机械判断，按有效处理但要求人工复核
  return { status: EXCEPTION_ACTIVE, active: true, note: `截止条件需人工确认：${deadline}` }
}

/**
 * 把生效的例外应用到门禁结果上。
 *
 * 规则：命中 fail 的门禁 → 降级为 warn，并标注 exceptionId；
 * **绝不会变成 pass**。已 pass 的门禁不受影响。
 */
export function applyExceptions(gates, exceptions, now) {
  const rows = Array.isArray(gates) ? gates.filter(Boolean) : []
  const list = Array.isArray(exceptions) ? exceptions : []
  const active = []
  for (const item of list) {
    const evaluation = evaluateException(item, now)
    if (evaluation.active) active.push({ exception: item, evaluation })
  }

  const applied = []
  const result = rows.map((gate) => {
    if (!gate || gate.status !== 'fail') return gate
    const hit = active.find((item) => item.exception.gate === gate.id)
    if (!hit) return gate
    applied.push({ gate: gate.id, exceptionId: hit.exception.id, approver: hit.exception.approver })
    return {
      ...gate,
      status: 'warn',
      exceptionId: hit.exception.id,
      exceptionNote: `例外（批准人 ${hit.exception.approver}）：${hit.exception.reason}`,
      reasons: [...(gate.reasons || []), `已批准例外 ${hit.exception.id}，原失败降级为警告`],
    }
  })

  const expired = list.filter((item) => evaluateException(item, now).status === EXCEPTION_EXPIRED)
  return { gates: result, applied, expired }
}