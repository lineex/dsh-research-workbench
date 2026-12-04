/**
 * 端到端 HTTP 冒烟：把 lib/host.js 的 handler 挂到真实 http server 上，
 * 用 fetch 打 /research-workbench/v4/* 与 /health，验证路由装配正确。
 */
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const BUNDLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EXAMPLE = path.join(BUNDLE, 'kit', 'examples', 'early-phosphate')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rdw-e2e-'))
process.env.DSH_HOME = tmp
const ROOT = path.join(tmp, 'proj')
fs.cpSync(EXAMPLE, ROOT, { recursive: true })

const hostPath = path.join(BUNDLE, 'lib', 'host.js').split(path.sep).join('/')
const host = await import(`file://${hostPath}`)

let handler = null
const ctx = {
  effect(fn) {
    fn()
  },
  webServer: {
    register(entry) {
      handler = entry.handler
      return () => {}
    },
  },
  tools: { register() {} },
  systemPrompt: { section: () => () => {} },
  // 只有 create/prompt 的不完整服务不得在 health 中宣告可运行。
  sessionController: {
    async create() {
      return { sessionId: 'incomplete-session' }
    },
    async prompt() {
      return { accepted: true }
    },
  },
}
host.apply(ctx, {})

const server = http.createServer((req, res) => handler(req, res))
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}/research-workbench`
const log = (...a) => console.log(...a)
let fails = 0
const check = (cond, msg) => {
  log(`${cond ? 'OK  ' : 'FAIL'} ${msg}`)
  if (!cond) fails += 1
}

const getJson = async (p) => {
  const response = await fetch(base + p)
  return { status: response.status, json: await response.json() }
}
const postJson = async (p, body) => {
  const response = await fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: response.status, json: await response.json() }
}

try {
  const health = await getJson('/v4/health')
  check(health.status === 200 && health.json.version === 4, `/v4/health 200 (${health.status})`)
  check(health.json.capability && health.json.capability.tools === true, '能力上报 tools=true')
  check(health.json.capability?.sessionController === false, '缺少 wait 的已注入服务不误报可运行')

  const summary = await getJson(`/v4/summary?project=${encodeURIComponent(ROOT)}`)
  check(summary.status === 200 && summary.json.text.length > 100, 'GET /v4/summary 返回摘要')
  check(summary.json.text.length <= 3500, `摘要限长 ${summary.json.text.length}`)

  const feed = await getJson(`/v4/feed?project=${encodeURIComponent(ROOT)}`)
  check(feed.status === 200 && feed.json.feed.tasks.length > 0, `GET /v4/feed 返回 ${feed.json.feed.tasks.length} 个分支`)

  const idea = await postJson('/v4/idea', { project: ROOT, text: 'HTTP 冒烟的想法', tag: 'e2e' })
  check(idea.status === 200 && idea.json.ok === true, 'POST /v4/idea 成功')

  const legacy = await getJson('/health')
  check(legacy.status === 200 && Array.isArray(legacy.json.actions), 'v3 /health 仍可用（向后兼容）')

  const unknown = await getJson('/v4/nope')
  check(unknown.status === 404, `/v4 未知路由 404 (${unknown.status})`)

  const run = await postJson('/v4/run-branch', { project: ROOT, module: 'M40', branch: 'B40-01', task: 'x' })
  check(run.status === 200 && run.json.ok === false && run.json.code === 'E_DEGRADED', '无会话服务时 run-branch 降级')

  log(fails === 0 ? '\nE2E RESULT: ALL PASSED' : `\nE2E RESULT: ${fails} FAILED`)
} finally {
  server.close()
  fs.rmSync(tmp, { recursive: true, force: true })
}
process.exitCode = fails === 0 ? 0 : 1
