/**
 * v4 自动驾驶 — 客户端 API 客户端。
 *
 * 只与宿主 `/v4/*` 路由通信；不实现业务规则，错误统一转成 `{ok:false,...}`。
 */

import { V4_ROUTE } from './constants.js'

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
export async function fetchV4Health() {
  return requestJson(`${ROUTE}/v4/health`)
}

/** GET /v4/summary —— 限长项目摘要（面板顶部与「任务」页用）。 */
export async function fetchV4Summary(project) {
  return requestJson(withQuery(`${ROUTE}/v4/summary`, project))
}

/** GET /v4/feed —— 三页签原始数据（想法 / 任务 / 结果）。 */
export async function fetchV4Feed(project) {
  return requestJson(withQuery(`${ROUTE}/v4/feed`, project))
}

/** GET /v4/goal —— 好问题卡与八层框架当前内容。 */
export async function fetchV4Goal(project) {
  return requestJson(withQuery(`${ROUTE}/v4/goal`, project))
}

/** GET /v4/pending —— 待确认结果与草稿。 */
export async function fetchV4Pending(project) {
  return requestJson(withQuery(`${ROUTE}/v4/pending`, project))
}

/** GET /v4/handoff?path= —— 单个交接的要点（限长）。 */
export async function fetchV4Handoff(project, handoffPath) {
  const target = typeof project === 'string' ? project.trim() : ''
  const rel = encodeURIComponent(String(handoffPath || ''))
  return requestJson(`${ROUTE}/v4/handoff?path=${rel}${target ? `&project=${encodeURIComponent(target)}` : ''}`)
}

/** POST /v4/idea —— 记一条想法。 */
export async function postV4Idea(project, text, tag) {
  return requestJson(`${ROUTE}/v4/idea`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, text, tag }),
  })
}

/** POST /v4/goal —— 写研究目标。 */
export async function postV4Goal(project, goal, title) {
  return requestJson(`${ROUTE}/v4/goal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, goal, title }),
  })
}

/** POST /v4/confirm —— 用户「满意」，回连主线（唯一回连入口）。 */
export async function postV4Confirm(project, handoff, reason) {
  return requestJson(`${ROUTE}/v4/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, handoff, reason }),
  })
}

/** POST /v4/reject —— 用户「驳回」。 */
export async function postV4Reject(project, handoff, reason) {
  return requestJson(`${ROUTE}/v4/reject`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, handoff, reason }),
  })
}

/** POST /v4/run-branch —— 在独立原生会话里执行分支任务。 */
export async function postV4RunBranch(project, module, branch, task) {
  return requestJson(`${ROUTE}/v4/run-branch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, module, branch, task }),
  })
}

/** GET /v4/run?id= —— 轮询分支执行状态。 */
export async function fetchV4Run(runId, project) {
  const target = typeof project === 'string' ? project.trim() : ''
  return requestJson(`${ROUTE}/v4/run?id=${encodeURIComponent(String(runId || ''))}${target ? `&project=${encodeURIComponent(target)}` : ''}`)
}

/**
 * 轮询到落定（或被取消）。每 700ms 一次，最多 maxMs。
 * 网络错误返回可识别的 failed 记录；预算到期返回 timeout，保留 run id 供界面恢复。
 */
export async function pollV4Run(runId, { project, maxMs = 10 * 60 * 1000, onTick } = {}) {
  const start = Date.now()
  let last = null
  while (Date.now() - start < maxMs) {
    const payload = await fetchV4Run(runId, project)
    if (payload && payload.ok && payload.run) {
      last = payload.run
      if (typeof onTick === 'function') onTick(last)
      if (['succeeded', 'failed', 'timeout', 'waiting'].includes(last.status)) return last
    } else if (payload && payload.ok === false) {
      return { ...(last || {}), id: runId, status: 'failed', error: payload.message || '轮询失败，已保留运行编号供检查' }
    }
    await new Promise((resolve) => setTimeout(resolve, 700))
  }
  return { ...(last || {}), id: runId, status: 'timeout', message: '轮询超时，已保留运行编号；请稍后从运行记录检查' }
}