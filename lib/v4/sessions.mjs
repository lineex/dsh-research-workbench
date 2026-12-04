/**
 * v4 自动驾驶 — 分支原生会话执行器。
 *
 * 目标：把"分支任务"放进**独立的 DSH 原生会话**里跑，只把限长的结论带回来，
 * 这样主对话的上下文不会被分支的执行细节撑爆（V4-CONTRACT §4）。
 *
 * 依赖的宿主服务（已在本机 docs / 源码核对）：
 *   ctx.sessionController.create({ cwd })            → { sessionId }
 *   ctx.sessionController.prompt({ requestId, sessionId, mode:'queue', content }) → { accepted }
 *   ctx.sessionController.wait({ sessionId, timeoutMs }) → { reason:'idle'|'input-required'|'timeout', state, output }
 *
 * 任何一个缺失或调用失败 → 返回 `{ degraded:true, reason }`，让主对话改用子代理执行，
 * 绝不让插件加载失败或整轮报错。
 */

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { join } from 'node:path'
import * as engine from './engine.mjs'

/** 执行中的分支会话（runId → record），供 /v4/run-branch 轮询。 */
const RUNS = new Map()
const MAX_RUNS = 40

/**
 * 由 host.js 在 `ctx.inject(['sessionController'], ...)` 就绪后注入的服务句柄。
 *
 * 为什么必须这样：Cordis 的 ctx 是代理，**未在 inject 里声明的服务一读就抛**
 * `cannot get property "sessionController" without inject`（真机实测）。而 HTTP
 * 路由拿到的是插件自己的 ctx（只 inject 了 webServer），所以那里探测不到；必须
 * 在拿到带注入的上下文的时机把服务存下来，供路由与工具层读取。
 */
let injectedService = null

/** 保存（或清除）可直接使用的会话控制服务。 */
export function setSessionService(service) {
  injectedService = service || null
}

/** 当前是否已有可用会话服务（不依赖 ctx 探测）。 */
export function hasSessionService() {
  return sessionService() !== null
}

/**
 * 已注册能力的记录（由 host.js 在注入就绪时写入）。
 *
 * 为什么需要：HTTP 路由拿到的是**插件自己的 ctx**（只 inject 了 webServer），
 * 在那里探测 `ctx.tools` 会抛 "without inject" 而被判为 false，导致面板底部
 * 误报「宿主未提供工具」。能力在注册时已知，直接记下来比事后探测可靠。
 */
const capabilities = {}

/** 记录一项能力（由 host.js 调用）。 */
export function recordCapability(name, value) {
  capabilities[name] = value === true
}

/** 读已记录的能力快照。 */
export function recordedCapabilities() {
  return { ...capabilities }
}

function pruneRuns() {
  if (RUNS.size <= MAX_RUNS) return
  const entries = [...RUNS.entries()].sort((a, b) => (a[1].startedAt || 0) - (b[1].startedAt || 0))
  for (const [id] of entries.slice(0, RUNS.size - MAX_RUNS)) RUNS.delete(id)
}

/** 探测可用的会话控制服务；不可用时返回 null。
 *
 * ⚠ 每次读取都要单独 try：Cordis 的 ctx 是代理，读未 inject 的服务会抛异常
 * （`cannot get property "sessionController" without inject`），不能靠一次性外层
 * try 兜住两次不同读法。
 */
export function sessionService(ctx) {
  let service = injectedService
  if (!service && ctx) {
    const probe = () => {
      try {
        return ctx.sessionController || null
      } catch {
        /* 未注入：继续试 ctx.get */
      }
      try {
        return typeof ctx.get === 'function' ? ctx.get('sessionController') : null
      } catch {
        return null
      }
    }
    service = probe()
  }
  // 没有 wait() 就只能把任务排进会话，却无法核实执行结果；不能将这种能力
  // 宣告为可运行，也不能把“已下发”当成 succeeded。
  if (!service || typeof service.create !== 'function' || typeof service.prompt !== 'function' || typeof service.wait !== 'function') {
    return null
  }
  return service
}

/** 本轮分支执行是否具备原生会话能力（/health 与前端提示用）。 */
export function canRunInSession(ctx) {
  return sessionService(ctx) !== null
}
/** 轮询视图（去掉内部字段）。 */
export function viewRun(id) {
  const record = RUNS.get(id)
  if (!record) return null
  return {
    id: record.id,
    status: record.status,
    project: record.project,
    module: record.module,
    branch: record.branch,
    sessionId: record.sessionId || '',
    startedAt: record.startedAt,
    finishedAt: record.finishedAt || 0,
    message: record.message || '',
    degraded: record.degraded === true,
    degradedReason: record.degradedReason || '',
    output: record.output || '',
    handoff: record.handoff || '',
    error: record.error || '',
  }
}

/** 产物元数据快照：区分本轮新建/更新的文件与历史产物，不读取大文件正文。 */
function outputSnapshot(root, branchDir) {
  const base = join(root, branchDir, 'outputs')
  const files = new Map()
  const walk = (dir, depth) => {
    if (depth > 3) return
    let list = []
    try {
      list = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of list) {
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) walk(abs, depth + 1)
      else if (entry.isFile()) {
        let stat = null
        try {
          stat = fs.statSync(abs)
        } catch {
          continue
        }
        const path = abs.slice(root.length + 1).split('\\').join('/')
        files.set(path, { path, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size })
      }
    }
  }
  walk(base, 0)
  return files
}

/** 仅从本轮变化的文件中选取最新产物，不把旧结果当作新交付。 */
function latestOutput(root, branchDir, before) {
  let best = null
  for (const file of outputSnapshot(root, branchDir).values()) {
    const previous = before.get(file.path)
    if (previous && previous.mtimeMs === file.mtimeMs && previous.ctimeMs === file.ctimeMs && previous.size === file.size) continue
    if (!best || file.mtimeMs > best.mtimeMs) best = file
  }
  return best
}

/** 会话最后一条 assistant 文本（限长），用于回传分支结论。 */
function lastAssistantText(output) {
  const records = output && Array.isArray(output.records) ? output.records : []
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i]
    const event = record && record.event ? record.event : record
    if (!event || event.type !== 'assistant/message') continue
    const blocks = Array.isArray(event.content) ? event.content : []
    const text = blocks
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
      .trim()
    if (text) return engine.clip(text, 1200, '分支结论')
  }
  return ''
}

/**
 * 在独立原生会话里执行一个分支任务（异步，不阻塞调用方）。
 *
 * @returns runId；用 viewRun 轮询。
 */
export function startBranchRun(ctx, { root, module, branch, task, timeoutMs = 900_000 } = {}) {
  const abs = engine.requireRoot(root)
  const record = {
    id: `br-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`,
    status: 'running',
    project: abs,
    module: String(module || ''),
    branch: String(branch || ''),
    sessionId: '',
    startedAt: Date.now(),
    finishedAt: 0,
    message: '准备中',
    degraded: false,
    degradedReason: '',
    output: '',
    handoff: '',
    error: '',
    cancelled: false,
  }
  const inFlight = [...RUNS.values()].find((run) =>
    run.project === abs && run.module === record.module && run.branch === record.branch &&
    ['running', 'waiting', 'timeout'].includes(run.status),
  )
  if (inFlight) {
    record.status = 'failed'
    record.error = `该分支已有运行 ${inFlight.id}（${inFlight.status}）；请先核实或处理旧会话，避免产物归属混淆`
    record.message = '分支已有运行，未重复启动'
    record.finishedAt = Date.now()
  }
  RUNS.set(record.id, record)
  pruneRuns()
  if (inFlight) return record.id

  const service = sessionService(ctx)
  if (!service) {
    record.status = 'failed'
    record.degraded = true
    record.degradedReason = '宿主未提供 sessionController；请在主对话让 AI 用子代理执行本分支'
    record.message = '无法自动开分支会话'
    record.finishedAt = Date.now()
    return record.id
  }

  void (async () => {
    // 取消信号：真机实测 `prompt`/`wait` 的第二个参数是 AbortSignal，且内部先调
    // `signal.throwIfAborted()` —— 不传就报 "Cannot read properties of undefined
    // (reading 'throwIfAborted')"。这里给每次运行一个可取消的 signal。
    const controller = new AbortController()
    record.abort = () => {
      try {
        controller.abort()
      } catch {
        /* ignore */
      }
    }
    const signal = controller.signal
    try {
      record.message = '组装分支开工提示'
      const promptInfo = await engine.buildBranchPrompt({ root: abs, module, branch, task })
      const beforeOutputs = outputSnapshot(abs, promptInfo.dir)
      if (record.cancelled || signal.aborted) return
      record.message = '创建分支会话'
      const created = await service.create({ cwd: abs })
      const sessionId = created && (created.sessionId || created.id)
      if (!sessionId) throw new Error('sessionController.create 未返回 sessionId')
      record.sessionId = String(sessionId)
      if (record.cancelled || signal.aborted) return
      record.message = '向分支会话下发任务'
      const prompted = await service.prompt(
        {
          requestId: `rdw-${record.id}`,
          sessionId: String(sessionId),
          mode: 'queue',
          content: [{ type: 'text', text: promptInfo.prompt }],
        },
        signal,
      )
      if (prompted && prompted.accepted === false) throw new Error('分支会话拒绝接受任务')
      if (record.cancelled || signal.aborted) return
      record.message = '分支会话执行中'
      const waited = await service.wait({ sessionId: String(sessionId), timeoutMs }, signal)
      if (record.cancelled || signal.aborted) return
      const reason = waited && waited.reason ? waited.reason : 'unknown'
      record.output = lastAssistantText(waited && waited.output)
      const produced = latestOutput(abs, promptInfo.dir, beforeOutputs)
      record.handoff = produced ? produced.path : ''
      if (reason === 'input-required') {
        record.status = 'waiting'
        record.message = '分支会话需要输入（可能是审批或提问），请到该会话处理'
      } else if (reason === 'timeout') {
        record.status = 'timeout'
        record.message = '等待分支会话超时；会话可能仍在后台运行，请进入对应会话核实，本运行记录不会自动恢复跟踪'
      } else if (reason === 'idle' && produced) {
        record.status = 'succeeded'
        record.message = '分支执行结束，本轮已有产出；待整理交接并由用户审阅'
      } else if (reason === 'idle') {
        record.status = 'failed'
        record.error = '本轮没有新建或更新 outputs/ 产出文件'
        record.message = '分支会话已结束，但未发现本轮产出；请检查对应会话并补充结果'
      } else {
        // 对未知 reason 保守处理：宿主返回了不可识别的状态，不能报成功。
        record.status = 'failed'
        record.error = `无法确认分支执行状态：${String(reason).slice(0, 120)}`
        record.message = '分支执行状态无法确认，请检查对应会话后再决定是否重试'
      }
    } catch (error) {
      if (!record.cancelled && !signal.aborted) {
        record.status = 'failed'
        record.error = String((error && error.message) || error).slice(0, 600)
        record.message = '分支执行失败'
      }
    } finally {
      if (!record.finishedAt) record.finishedAt = Date.now()
    }
  })()

  return record.id
}

/** 供 verify 清理。 */
export function clearRuns() {
  for (const record of RUNS.values()) {
    if (typeof record.abort === 'function') record.abort()
  }
  RUNS.clear()
}

/** 取消一个仍在执行的分支会话（用户点「停止」或换项目时）。 */
export function cancelRun(id) {
  const record = RUNS.get(id)
  if (!record) return false
  if (['running', 'waiting', 'timeout'].includes(record.status)) {
    record.cancelled = true
    if (typeof record.abort === 'function') record.abort()
    record.status = 'failed'
    record.error = '已取消'
    record.message = '已取消'
    record.finishedAt = Date.now()
  }
  return true
}