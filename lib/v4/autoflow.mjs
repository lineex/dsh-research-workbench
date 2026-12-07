/**
 * 自动编排（Autoflow）—— 「除了确认以外都自动」的执行层。
 *
 * 前提：这个工作台的流程是**有限且已知**的（立项→拆主支→开分支→执行→交接→确认回连）。
 * 因此不需要通用智能体，只需要一个确定性调度器，按固定优先级算出「下一步做什么」，
 * 再区分三档风险：
 *
 *   A. 确定性步骤（可全自动）：上下文重建、下游过期标记、成稿重建、质量卡自检
 *      —— 规则清楚、可回滚、不改研究结论。
 *   B. 模型步骤（可自动执行，但会花 token）：分支分析、文献整理、写作
 *      —— 由独立原生会话执行，产出仍要经交接与质量卡。
 *   C. 人的步骤（永远不自动）：确认/驳回结果、扩大授权范围、决定研究方案
 *      —— 调度器在这里**停下并给出一个具体问题**，不替人做判断。
 *
 * 本模块只做 A 与「算出下一步是什么」；B 由 sessions 运行器执行；
 * C 只产出待确认项，绝不自动 confirm。
 *
 * 纯函数 + 注入回调，便于单测；不直接碰磁盘与模型。
 */

/** 步骤种类。 */
export const STEP_REFRESH_CONTEXT = 'refresh-context'
export const STEP_REBUILD_SPINE = 'rebuild-spine'
export const STEP_AWAIT_CONFIRM = 'await-confirm'
export const STEP_DISPATCH_BRANCH = 'dispatch-branch'
export const STEP_IDLE = 'idle'

/** 风险档位。 */
export const TIER_DETERMINISTIC = 'deterministic'
export const TIER_MODEL = 'model'
export const TIER_HUMAN = 'human'

const KIND_META = {
  [STEP_REFRESH_CONTEXT]: { tier: TIER_DETERMINISTIC, label: '重建过期上下文' },
  [STEP_REBUILD_SPINE]: { tier: TIER_DETERMINISTIC, label: '重建主支成稿' },
  [STEP_AWAIT_CONFIRM]: { tier: TIER_HUMAN, label: '等待研究者确认' },
  [STEP_DISPATCH_BRANCH]: { tier: TIER_MODEL, label: '在独立会话执行分支' },
  [STEP_IDLE]: { tier: TIER_DETERMINISTIC, label: '没有待办' },
}

/** 生成一个步骤。 */
function step(kind, payload) {
  const meta = KIND_META[kind] || { tier: TIER_HUMAN, label: kind }
  return {
    kind,
    tier: meta.tier,
    label: meta.label,
    ...payload,
  }
}

/**
 * 计算下一步计划。
 *
 * 优先级（越靠前越先做）：
 *   1. 有人在等的确认项 → 立即停下问人（不继续堆工作）；
 *   2. 上下文过期 → 自动重建（确定性、可回滚）；
 *   3. 已回连但主支成稿缺失 → 重建成稿；
 *   4. 分支有简报但没有交接 → 派发模型执行；
 *   5. 其余 → 空闲。
 *
 * @param {object} input
 * @param {Array<{path?:string, stream?:string, module?:string, branch?:string}>} [input.pending] 待确认交接
 * @param {Array<{key:string, module:string, branch:string, reason?:string}>} [input.staleContexts] 过期节点
 * @param {Array<{id:string, stageId?:string, hasDraft?:boolean, status?:string}>} [input.stages] 主支
 * @param {Array<{id:string, module:string, stream?:string, status?:string}>} [input.branches] 分支
 * @param {number} [input.limit] 单次最多返回多少步
 */
export function planAutoflow(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const limit = Number.isFinite(Number(opts.limit)) && Number(opts.limit) > 0 ? Number(opts.limit) : 20
  const pending = Array.isArray(opts.pending) ? opts.pending : []
  const staleContexts = Array.isArray(opts.staleContexts) ? opts.staleContexts : []
  const stages = Array.isArray(opts.stages) ? opts.stages : []
  const branches = Array.isArray(opts.branches) ? opts.branches : []

  const steps = []

  // ① 有确认项在等：这一轮到此为止，不再往下堆工作。
  if (pending.length > 0) {
    steps.push(
      step(STEP_AWAIT_CONFIRM, {
        count: pending.length,
        items: pending.slice(0, 5).map((item) => ({
          path: String(item && item.path ? item.path : ''),
          module: String(item && item.module ? item.module : ''),
          branch: String(item && item.branch ? item.branch : ''),
          stream: String(item && item.stream ? item.stream : ''),
        })),
        question:
          pending.length === 1
            ? '有 1 项结果等待你确认：可以回连，还是驳回并说明原因？'
            : `有 ${pending.length} 项结果等待你确认：请逐项决定回连或驳回。`,
      }),
    )
    return { steps, next: steps[0] }
  }

  // ② 上下文过期：确定性重建，不需要问人。
  for (const stale of staleContexts.slice(0, limit)) {
    steps.push(
      step(STEP_REFRESH_CONTEXT, {
        module: String(stale.module || ''),
        branch: String(stale.branch || ''),
        key: String(stale.key || ''),
        reason: String(stale.reason || '上游成果已更新'),
      }),
    )
  }

  // ③ 主支有阶段但成稿缺失 → 重建（回连后常见，属确定性修复）。
  for (const stage of stages) {
    if (!stage || !stage.id) continue
    if (!stage.stageId) continue
    if (stage.hasDraft) continue
    if (!['current', 'stale', 'draft'].includes(String(stage.status || ''))) continue
    steps.push(
      step(STEP_REBUILD_SPINE, {
        stage: String(stage.stageId),
        stageStatus: String(stage.status || ''),
        reason: '该主支还没有成稿',
      }),
    )
    if (steps.length >= limit) break
  }

  // ④ 分支已有简报但还没有任何交接 → 派发模型执行（会产生 token 成本，仍受策略控制）。
  if (steps.length < limit) {
    for (const branch of branches) {
      if (!branch || !branch.id || !branch.module) continue
      const status = String(branch.status || 'EMPTY')
      const hasStream = Boolean(branch.stream)
      if (hasStream || status !== 'EMPTY') continue
      steps.push(
        step(STEP_DISPATCH_BRANCH, {
          module: String(branch.module),
          branch: String(branch.id),
          reason: '该分支还没有产出，可按简报执行一轮',
        }),
      )
      if (steps.length >= limit) break
    }
  }

  if (steps.length === 0) {
    return {
      steps: [],
      next: step(STEP_IDLE, { reason: '没有待处理的确定性步骤，也没有等你确认的结果' }),
    }
  }
  return { steps: steps.slice(0, limit), next: steps[0] }
}

/** 这一步能不能在「auto」模式下直接执行。 */
export function isAutoExecutable(step) {
  return Boolean(step) && step.tier === TIER_DETERMINISTIC && step.kind !== STEP_IDLE
}

/** 这一步需要人。 */
export function requiresHuman(step) {
  return Boolean(step) && step.tier === TIER_HUMAN
}

/**
 * 执行模型档步骤（在独立原生会话里跑分支）。
 *
 * 与确定性执行器分开的原因：
 *   - 会消耗 token、产生真实运行记录，必须是**显式开启**的选择；
 *   - 只负责「派发」，不等待模型跑完（长任务由运行记录跟踪）；
 *   - 派发失败要如实回报，不能当成已执行。
 *
 * @param {object} input
 * @param {object[]} input.steps 计划步骤
 * @param {(step:object)=>Promise<{id?:string, status?:string, error?:string}|null>} input.runModel 派发器
 * @param {number} [input.limit]
 * @returns {Promise<{dispatched:object[], failed:object[], deferred:object[]}>}
 */
export async function executeModelSteps(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const steps = Array.isArray(opts.steps) ? opts.steps : []
  const run = typeof opts.runModel === 'function' ? opts.runModel : null
  const limit = Number.isFinite(Number(opts.limit)) && Number(opts.limit) > 0 ? Number(opts.limit) : 1
  const dispatched = []
  const failed = []
  const deferred = []

  for (const item of steps) {
    if (!item || item.tier !== TIER_MODEL) {
      // 人的步骤永远不在这里执行
      deferred.push(item)
      continue
    }
    if (dispatched.length + failed.length >= limit) {
      deferred.push(item)
      continue
    }
    if (!run) {
      deferred.push(item)
      continue
    }
    try {
      const record = await run(item)
      if (record && record.id && record.status !== 'failed') {
        dispatched.push({ ...item, runId: String(record.id), runStatus: String(record.status || 'running') })
      } else {
        failed.push({
          ...item,
          error: String((record && record.error) || '派发未产生可跟踪的运行记录').slice(0, 200),
        })
      }
    } catch (error) {
      failed.push({ ...item, error: String((error && error.message) || error).slice(0, 200) })
    }
  }
  return { dispatched, failed, deferred }
}

/**
 * 执行计划里的确定性步骤（只跑 A 档；模型/人的步骤原样返回等待上层处理）。
 *
 * @param {object} input
 * @param {object[]} input.steps planAutoflow 的 steps
 * @param {(step:object)=>Promise<boolean>} input.runDeterministic 执行器；返回是否成功
 * @param {number} [input.limit] 最多执行几步（防止一次跑太久）
 * @returns {Promise<{executed:object[], failed:object[], deferred:object[]}>}
 */
export async function executeAutoflow(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const steps = Array.isArray(opts.steps) ? opts.steps : []
  const run = typeof opts.runDeterministic === 'function' ? opts.runDeterministic : null
  const limit = Number.isFinite(Number(opts.limit)) && Number(opts.limit) > 0 ? Number(opts.limit) : 3
  const executed = []
  const failed = []
  const deferred = []

  for (const item of steps) {
    if (!isAutoExecutable(item)) {
      deferred.push(item)
      continue
    }
    if (executed.length + failed.length >= limit) {
      deferred.push(item)
      continue
    }
    if (!run) {
      deferred.push(item)
      continue
    }
    try {
      const ok = await run(item)
      if (ok) executed.push(item)
      else failed.push({ ...item, error: '执行器报告未成功' })
    } catch (error) {
      failed.push({ ...item, error: String((error && error.message) || error).slice(0, 200) })
    }
  }
  return { executed, failed, deferred }
}