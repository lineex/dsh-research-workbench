/**
 * v4 自动驾驶 — HTTP 层（浏览器面板用）。
 *
 * 与 tools.mjs 调用同一组 engine 函数，所以「AI 调工具」和「用户点按钮」走的是
 * 同一条业务路径，不会出现两套语义（V4-CONTRACT §5）。
 *
 * 本文件自包含（自己读 body、自己 sendJson），避免和 host.js 的私有助手耦合；
 * 路由挂在 host.js 既有前缀下（/research-workbench/v4/*）。
 */

import { relative } from 'node:path'
import * as engine from './engine.mjs'
import * as goalZotero from './goal-zotero.mjs'
import { canRunInSession, recordedCapabilities, startBranchRun, viewRun } from './sessions.mjs'
import { executeModelSteps } from './autoflow.mjs'
import { evaluateTick, recordTick } from './trigger.mjs'
import * as channel from './channel.mjs'

const MAX_BODY_BYTES = 1_000_000

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        rejectPromise(Object.assign(new Error('请求体过大'), { code: 'E_BODY' }))
        try {
          req.destroy()
        } catch {
          /* ignore */
        }
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolvePromise(Buffer.concat(chunks).toString('utf8')))
    req.on('error', (error) => rejectPromise(error))
  })
}

/** 失败统一出口：RdError 映射到 400/404，其它到 500。 */
function sendError(res, error) {
  const code = (error && error.code) || 'E_INTERNAL'
  const status = code === 'E_PROJECT' || code === 'E_PARAM' ? 400 : code === 'E_NOT_FOUND' ? 404 : 500
  sendJson(res, status, {
    ok: false,
    code,
    message: String((error && error.message) || error).slice(0, 800),
    hint: (error && error.hint) || '',
  })
}

/**
 * 宿主能力快照（/v4/health 与前端降级提示用）。
 *
 * ⚠ 必须逐步 try 探测：Cordis 的 ctx 是代理，未在 `inject` 里声明的服务一旦被读
 * 就会抛 `cannot get property "<name>" without inject`（真机实测导致 /v4/health 500）。
 */
export function capability(ctx) {
  const has = (name, method) => {
    try {
      const service = ctx ? ctx[name] : null
      return Boolean(service && typeof service[method] === 'function')
    } catch {
      return false
    }
  }
  // 探测优先（同一 ctx 上确实可读时），否则用 host.js 注册时记录的事实。
  // 路由拿到的是插件自身 ctx，读 tools/systemPrompt 必然抛 "without inject"，
  // 只靠探测会误报 false（真机上面板因此错误显示「宿主未提供工具」）。
  const recorded = recordedCapabilities()
  return {
    tools: has('tools', 'register') || recorded.tools === true,
    systemPrompt: has('systemPrompt', 'section') || recorded.systemPrompt === true,
    sessionController: canRunInSession(ctx) || recorded.sessionController === true,
  }
}

/**
 * 处理 `/v4/*` 请求。
 *
 * @returns true 表示已处理（调用方不要继续匹配其它路由）。
 */
export async function handleV4({ req, res, url, route, ctx, getProjectRoot }) {
  const method = String(req.method || 'GET').toUpperCase()
  const query = url.searchParams
  const rootFrom = (body) =>
    (body && typeof body.project === 'string' && body.project.trim()) ||
    (typeof query.get('project') === 'string' && query.get('project').trim()) ||
    (typeof getProjectRoot === 'function' ? getProjectRoot() : '') ||
    ''

  try {
    if (method === 'GET' && route === '/v4/health') {
      sendJson(res, 200, { ok: true, version: 4, capability: capability(ctx) })
      return true
    }

    if (method === 'GET' && route === '/v4/summary') {
      const summary = await engine.readSummary({ root: rootFrom(null) })
      sendJson(res, 200, { ok: true, ...summary })
      return true
    }

    if (method === 'GET' && route === '/v4/feed') {
      const feed = await engine.readFeed({ root: rootFrom(null) })
      sendJson(res, 200, { ok: true, feed, capability: capability(ctx) })
      return true
    }

    if (method === 'GET' && route === '/v4/pending') {
      sendJson(res, 200, await engine.listPending({ root: rootFrom(null) }))
      return true
    }

    // 目标卡（好问题卡 + 八层框架）：只读，写卡由 AI 通过 rdw_goal 完成
    if (method === 'GET' && route === '/v4/goal') {
      sendJson(res, 200, goalZotero.readGoalCard({ root: rootFrom(null) }))
      return true
    }

    if (method === 'GET' && route === '/v4/handoff') {
      const rel = query.get('path') || ''
      sendJson(res, 200, engine.readHandoffDetail({ root: rootFrom(null), path: rel }))
      return true
    }

    // 准入策略：读哪个模式（off/observe/auto）与已启用的主动规则。
    if (method === 'GET' && route === '/v4/policy') {
      sendJson(res, 200, engine.readPolicy({ root: rootFrom(null) }))
      return true
    }

    // 主动提示（只读）：当前策略下「本可提示」的节点，绝不写项目、不调模型。
    if (method === 'GET' && route === '/v4/notices') {
      sendJson(res, 200, engine.listNotices({ root: rootFrom(null) }))
      return true
    }

    /* ------------------ 科研证据链（只读部分，必须在 POST 分支之前） ------------------ */

    if (method === 'GET' && route === '/v4/runs') {
      const limit = Number(url.searchParams.get('limit'))
      sendJson(res, 200, engine.listRuns({ root: rootFrom(null), limit: Number.isFinite(limit) ? limit : undefined }))
      return true
    }

    if (method === 'GET' && route === '/v4/run-detail') {
      sendJson(res, 200, engine.readRun({ root: rootFrom(null), id: url.searchParams.get('id') }))
      return true
    }

    if (method === 'GET' && route === '/v4/results') {
      sendJson(res, 200, engine.listResults({ root: rootFrom(null), all: url.searchParams.get('all') === '1' }))
      return true
    }

    if (method === 'GET' && route === '/v4/gates') {
      sendJson(res, 200, engine.runEvidenceGates({ root: rootFrom(null) }))
      return true
    }

    if (method === 'GET' && route === '/v4/approvals') {
      sendJson(res, 200, engine.listApprovals({ root: rootFrom(null) }))
      return true
    }

    if (method === 'GET' && route === '/v4/exceptions') {
      sendJson(res, 200, engine.listGateExceptions({ root: rootFrom(null) }))
      return true
    }

    // 自动编排：GET 只算计划（只读）；POST 仅在 auto 模式下执行确定性步骤。
    if (method === 'GET' && route === '/v4/autoflow') {
      sendJson(res, 200, await engine.planProjectAutoflow({ root: rootFrom(null) }))
      return true
    }

    if (method === 'GET' && route === '/v4/run') {
      const project = engine.requireRoot(rootFrom(null))
      const id = query.get('id') || ''
      const run = viewRun(id)
      // RUNS 为进程级缓存；运行 id 不能绕过当前请求的项目边界。
      // relative 同时处理路径归一化和 Windows 路径大小写，跨项目按不存在返回。
      if (!run || relative(project, run.project) !== '') {
        sendJson(res, 404, { ok: false, code: 'E_NOT_FOUND', message: `未知运行：${id}` })
        return true
      }
      sendJson(res, 200, { ok: true, run })
      return true
    }

    // Bot 通道（借鉴 MyAgents Channel）：状态 + 最近消息；启用时确保 Telegram 轮询在跑。
    if (method === 'GET' && route === '/v4/channel') {
      try {
        if (channel.readChannelConfig().enabled) channel.startTelegramPolling()
      } catch {
        /* 轮询启动失败不影响状态查询 */
      }
      sendJson(res, 200, channel.channelStatus())
      return true
    }

    if (method !== 'POST') return false

    let body = {}
    try {
      const raw = await readBody(req)
      if (raw && raw.trim()) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed
      }
    } catch (error) {
      sendJson(res, 400, { ok: false, code: 'E_BODY', message: `请求体不是合法 JSON：${String(error && error.message).slice(0, 200)}` })
      return true
    }

    const root = rootFrom(body)

    /* ------------------------------ Bot 通道 ------------------------------ */

    if (route === '/v4/channel/config') {
      const patch = {}
      if (typeof body.enabled === 'boolean') patch.enabled = body.enabled
      if (typeof body.project === 'string' && body.project.trim()) patch.project = body.project.trim()
      if (body.telegram && typeof body.telegram === 'object') {
        patch.telegram = {}
        if (typeof body.telegram.token === 'string') patch.telegram.token = body.telegram.token.trim()
        if (Array.isArray(body.telegram.chatIds)) {
          patch.telegram.chatIds = body.telegram.chatIds.map((id) => String(id).trim()).filter(Boolean)
        }
      }
      if (body.webhook && typeof body.webhook === 'object' && typeof body.webhook.token === 'string') {
        patch.webhook = { token: body.webhook.token.trim() }
      }
      const saved = channel.setChannelConfig(patch)
      sendJson(res, 200, { ok: true, config: channel.publicChannelConfig(saved) })
      return true
    }

    if (route === '/v4/channel/test') {
      const text = typeof body.text === 'string' && body.text.trim() ? body.text.trim() : '/help'
      const result = await channel.testChannelCommand(text, { root })
      sendJson(res, 200, { ok: true, ...result, status: channel.channelStatus() })
      return true
    }

    if (route === '/v4/channel/webhook') {
      const result = await channel.handleChannelWebhook(body)
      sendJson(res, 200, result)
      return true
    }

    if (route === '/v4/channel/restart') {
      const cfg = channel.readChannelConfig()
      if (cfg.enabled) channel.startTelegramPolling()
      else channel.stopTelegramPolling()
      sendJson(res, 200, { ok: true, status: channel.channelStatus() })
      return true
    }

    if (route === '/v4/idea') {
      const result = engine.writeIdea({ root, text: body.text, tag: body.tag })
      sendJson(res, 200, { ok: true, ...result, feed: await engine.readFeed({ root }) })
      return true
    }

    if (route === '/v4/goal') {
      sendJson(res, 200, await engine.writeGoal({ root, goal: body.goal, title: body.title }))
      return true
    }

    // 改准入策略：只允许开关模式与规则，version 自增。
    if (route === '/v4/policy') {
      sendJson(res, 200, engine.writePolicy({ root, mode: body.mode, rules: body.rules }))
      return true
    }

    // 打开工作台时的补跑：冷却 + 每日派发上限 + 有确认项则暂停。
    if (route === '/v4/autoflow/tick') {
      const planned = await engine.planProjectAutoflow({ root, limit: body.limit })
      const state = engine.readAutoflowState(root)
      const decision = evaluateTick({
        mode: planned.mode,
        plan: planned.plan,
        state,
        cooldownMs: body.cooldownMs,
        maxDispatchPerDay: body.maxDispatchPerDay,
      })
      if (!decision.run) {
        sendJson(res, 200, { ok: true, ran: false, reason: decision.reason, mode: planned.mode, plan: planned.plan })
        return true
      }
      // ① 确定性步骤
      const deterministic = await engine.runProjectAutoflow({ root, limit: body.limit })
      // ② 模型步骤（受每日上限约束）
      let dispatched = []
      let modelFailed = []
      let modelNote = ''
      if (decision.dispatch) {
        if (!canRunInSession(ctx)) {
          modelNote = '宿主未提供会话控制服务，模型步骤未派发'
        } else {
          const modelSteps = (planned.plan.steps || []).filter((item) => item.tier === 'model')
          const dispatchedResult = await executeModelSteps({
            steps: modelSteps,
            limit: decision.willDispatch,
            runModel: async (step) => {
              const runId = startBranchRun(ctx, {
                root,
                module: step.module,
                branch: step.branch,
                task: '按本分支 BRIEF.md 与 CONTEXT.md 的完成标准推进一轮：产出写入 outputs/，完成后提交交接。',
              })
              const record = viewRun(runId)
              return record ? { id: record.id, status: record.status, error: record.error } : null
            },
          })
          dispatched = dispatchedResult.dispatched
          modelFailed = dispatchedResult.failed
        }
      }
      engine.writeAutoflowState(root, recordTick(state, { dispatched }, Date.now()))
      sendJson(res, 200, {
        ok: true,
        ran: true,
        mode: planned.mode,
        decision,
        ...deterministic,
        dispatched,
        modelFailed,
        modelNote,
      })
      return true
    }
    /* -------------------- 科研证据链（run / result / gates） -------------------- */

    if (route === '/v4/run-record') {
      sendJson(
        res,
        200,
        engine.createRun({
          root,
          kind: body.kind,
          module: body.module,
          branch: body.branch,
          command: body.command,
          inputs: body.inputs,
          code: body.code,
          outputs: body.outputs,
          env: body.env,
          params: body.params,
          note: body.note,
        }),
      )
      return true
    }

    if (route === '/v4/result-register') {
      sendJson(
        res,
        200,
        engine.registerResult({
          root,
          module: body.module,
          branch: body.branch,
          stream: body.stream,
          label: body.label,
          value: body.value,
          unit: body.unit,
          runId: body.runId,
          evidenceLevel: body.evidenceLevel,
          cohortVersion: body.cohortVersion,
        }),
      )
      return true
    }

    if (route === '/v4/approval-record') {
      sendJson(
        res,
        200,
        engine.recordApproval({
          root,
          target: body.target,
          scope: body.scope,
          decision: body.decision,
          reason: body.reason,
          by: body.by,
          dependsOn: body.dependsOn,
        }),
      )
      return true
    }

    if (route === '/v4/exception-record') {
      sendJson(
        res,
        200,
        engine.createGateException({
          root,
          gate: body.gate,
          scope: body.scope,
          release: body.release,
          reason: body.reason,
          impact: body.impact,
          mitigation: body.mitigation,
          deadline: body.deadline,
          approver: body.approver,
        }),
      )
      return true
    }

    if (route === '/v4/autoflow') {
      const planned = await engine.planProjectAutoflow({ root, limit: body.limit })
      // 确定性步骤（observe 下 engine 内部会拒绝并全部 deferred）
      const deterministic = await engine.runProjectAutoflow({ root, limit: body.limit })
      let dispatched = []
      let modelFailed = []
      let modelNote = ''
      const wantDispatch = planned.mode === 'auto' && body.dispatch !== false
      if (wantDispatch) {
        const modelSteps = (planned.plan.steps || []).filter((item) => item.tier === 'model')
        if (modelSteps.length === 0) {
          modelNote = '没有需要派发的模型步骤'
        } else if (!canRunInSession(ctx)) {
          // 没有会话服务就不能假装已派发
          modelNote = '宿主未提供会话控制服务，模型步骤未派发；请在原生对话中让 AI 用子代理执行'
        } else {
          const dispatchedResult = await executeModelSteps({
            steps: modelSteps,
            limit: Number.isFinite(Number(body.dispatchLimit)) ? Number(body.dispatchLimit) : 1,
            runModel: async (step) => {
              const runId = startBranchRun(ctx, {
                root,
                module: step.module,
                branch: step.branch,
                task: '按本分支 BRIEF.md 与 CONTEXT.md 的完成标准推进一轮：产出写入 outputs/，完成后提交交接。',
              })
              const record = viewRun(runId)
              return record ? { id: record.id, status: record.status, error: record.error } : null
            },
          })
          dispatched = dispatchedResult.dispatched
          modelFailed = dispatchedResult.failed
          if (dispatched.length === 0 && modelFailed.length === 0) modelNote = '模型步骤未派发'
        }
      }
      sendJson(res, 200, {
        ok: true,
        mode: planned.mode,
        ...deterministic,
        dispatched,
        modelFailed,
        modelNote,
      })
      return true
    }

    if (route === '/v4/confirm') {
      const result = await engine.acceptAndGraft({ root, handoff: body.handoff, reason: body.reason })
      sendJson(res, 200, { ok: true, ...result, feed: await engine.readFeed({ root }) })
      return true
    }

    if (route === '/v4/reject') {
      const result = await engine.rejectHandoff({ root, handoff: body.handoff, reason: body.reason })
      sendJson(res, 200, { ok: true, ...result, feed: await engine.readFeed({ root }) })
      return true
    }

    if (route === '/v4/run-branch') {
      if (!canRunInSession(ctx)) {
        sendJson(res, 200, {
          ok: false,
          code: 'E_DEGRADED',
          message: '宿主未提供会话控制服务；请在原生对话里让 AI 用子代理执行这个分支',
        })
        return true
      }
      const id = startBranchRun(ctx, {
        root,
        module: body.module,
        branch: body.branch,
        task: body.task,
      })
      sendJson(res, 200, { ok: true, run: viewRun(id) })
      return true
    }

    return false
  } catch (error) {
    sendError(res, error)
    return true
  }
}
