/**
 * 自动推进的触发判定（事件驱动 + 打开时补跑）。
 *
 * 为什么需要单独一层：
 *   「什么时候跑」比「跑什么」更容易烧钱。定时轮询会在没人看的时候反复派发会话，
 *   所以这里用**状态变化 + 冷却 + 每日上限**三重约束，把「自动」限制成
 *   「有活才跑、跑过就歇」。
 *
 * 纯函数：输入是时间、状态与计划，输出是「跑不跑 / 为什么」，便于测试与审计。
 */

/** 默认冷却：10 分钟内不重复自动跑。 */
export const DEFAULT_COOLDOWN_MS = 10 * 60 * 1000
/** 默认每日最多派发多少个模型会话。 */
export const DEFAULT_MAX_DISPATCH_PER_DAY = 5

/** 自动推进状态（持久化在 control/rdw-autoflow-state.json）。 */
export function defaultAutoflowState() {
  return { lastRunAt: 0, day: '', dispatched: 0 }
}

/** 归一化状态，容错脏数据。 */
export function normalizeAutoflowState(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const lastRunAt = Number(raw.lastRunAt)
  const dispatched = Number(raw.dispatched)
  return {
    lastRunAt: Number.isFinite(lastRunAt) && lastRunAt > 0 ? Math.floor(lastRunAt) : 0,
    day: typeof raw.day === 'string' ? raw.day.slice(0, 10) : '',
    dispatched: Number.isFinite(dispatched) && dispatched > 0 ? Math.floor(dispatched) : 0,
  }
}

/** 本地日期键（YYYY-MM-DD），跨天重置派发计数。 */
export function dayKey(nowMs) {
  const date = new Date(Number.isFinite(nowMs) ? nowMs : Date.now())
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * 判断这次触发要不要真的跑。
 *
 * @param {object} input
 * @param {'off'|'observe'|'auto'} input.mode 当前策略模式
 * @param {object} input.plan planAutoflow 的产物
 * @param {object} [input.state] 自动推进状态
 * @param {number} [input.now] 当前时间（毫秒）
 * @param {number} [input.cooldownMs]
 * @param {number} [input.maxDispatchPerDay]
 * @returns {{run:boolean, reason:string, dispatch:boolean, willDispatch:number}}
 */
export function evaluateTick(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const mode = opts.mode === 'auto' || opts.mode === 'observe' || opts.mode === 'off' ? opts.mode : 'observe'
  const plan = opts.plan && typeof opts.plan === 'object' ? opts.plan : { steps: [], next: null }
  const state = normalizeAutoflowState(opts.state)
  const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now()
  const cooldownMs = Number.isFinite(Number(opts.cooldownMs)) && Number(opts.cooldownMs) >= 0
    ? Number(opts.cooldownMs)
    : DEFAULT_COOLDOWN_MS
  const maxPerDay = Number.isFinite(Number(opts.maxDispatchPerDay)) && Number(opts.maxDispatchPerDay) >= 0
    ? Number(opts.maxDispatchPerDay)
    : DEFAULT_MAX_DISPATCH_PER_DAY

  const steps = Array.isArray(plan.steps) ? plan.steps : []

  // 观察/关闭：永远不执行，只给计划。
  if (mode !== 'auto') {
    return { run: false, reason: mode === 'off' ? '策略已关闭' : '观察模式：只生成计划，不执行', dispatch: false, willDispatch: 0 }
  }

  // 有确认项在等：优先让人处理，不自动推进（避免越堆越多）。
  const human = steps.find((step) => step && step.tier === 'human')
  if (human) {
    return { run: false, reason: '有结果等待研究者确认，暂停自动推进', dispatch: false, willDispatch: 0 }
  }

  const deterministic = steps.filter((step) => step && step.tier === 'deterministic')
  const model = steps.filter((step) => step && step.tier === 'model')
  if (deterministic.length === 0 && model.length === 0) {
    return { run: false, reason: '没有待处理的步骤', dispatch: false, willDispatch: 0 }
  }

  // 冷却：防止「打开页面就狂跑」。
  if (state.lastRunAt > 0 && now - state.lastRunAt < cooldownMs) {
    const remain = Math.ceil((cooldownMs - (now - state.lastRunAt)) / 1000)
    return { run: false, reason: `冷却中（还需 ${remain} 秒）`, dispatch: false, willDispatch: 0 }
  }

  // 每日派发上限：只限制模型档（确定性步骤便宜、也安全）。
  const today = dayKey(now)
  const usedToday = state.day === today ? state.dispatched : 0
  const budgetLeft = Math.max(0, maxPerDay - usedToday)
  const willDispatch = Math.min(model.length, budgetLeft)

  return {
    run: true,
    reason: deterministic.length > 0 ? '有确定性步骤可执行' : '有模型步骤可派发',
    dispatch: willDispatch > 0,
    willDispatch,
  }
}

/**
 * 记录一次自动推进，返回新状态。
 *
 * @param {object} state 旧状态
 * @param {object} result 执行结果（含 dispatched 数组）
 * @param {number} now
 */
export function recordTick(state, result, now) {
  const previous = normalizeAutoflowState(state)
  const current = Number.isFinite(Number(now)) ? Number(now) : Date.now()
  const today = dayKey(current)
  const carried = previous.day === today ? previous.dispatched : 0
  const dispatched = Array.isArray(result && result.dispatched) ? result.dispatched.length : 0
  return { lastRunAt: current, day: today, dispatched: carried + dispatched }
}