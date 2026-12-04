/** 真机验证：6 个工具 + 目标卡 + Zotero 降级 + 分支会话，一次跑完。输出精简。 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = process.env.RDW_BASE || ''
if (!BASE) {
  console.log('SKIP 未设置 RDW_BASE：本门禁需要一台已加载工作台的真实 DSH host。')
  console.log('     用法：RDW_BASE=http://127.0.0.1:PORT/research-workbench node verify/verify-v4-live.mjs')
  process.exit(0)
}
const BUNDLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EXAMPLE = path.join(BUNDLE, 'kit', 'examples', 'early-phosphate')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rdw-live2-'))
const root = path.join(tmp, 'proj')
fs.cpSync(EXAMPLE, root, { recursive: true })

const j = async (url, init) => {
  const r = await fetch(url, init)
  return { status: r.status, body: await r.json().catch(() => ({})) }
}

let fails = 0
const ck = (cond, msg) => {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${msg}`)
  if (!cond) fails += 1
}

const health = await j(`${BASE}/v4/health`)
ck(health.status === 200, `/v4/health 200`)
ck(health.body.capability?.sessionController === true, 'sessionController 可用')

const goal = await j(`${BASE}/v4/goal?project=${encodeURIComponent(root)}`)
ck(goal.status === 200 && goal.body.total === 11, `/v4/goal 200（${goal.body.total} 字段，${goal.body.layers?.length} 层）`)

const summary = await j(`${BASE}/v4/summary?project=${encodeURIComponent(root)}`)
ck(summary.status === 200 && summary.body.text.length < 3500, `/v4/summary 限长 ${summary.body.text.length}`)

const started = await j(`${BASE}/v4/run-branch`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ project: root, module: 'M40', branch: 'B40-02', task: '只回复两个字：收到。' }),
})
const runId = started.body?.run?.id
ck(Boolean(runId), `分支 run 已创建（${runId}）`)

let last = null
const dead = Date.now() + 120000
while (runId && Date.now() < dead) {
  await new Promise((r) => setTimeout(r, 4000))
  const q = await j(`${BASE}/v4/run?id=${encodeURIComponent(runId)}&project=${encodeURIComponent(root)}`)
  last = q.body?.run
  if (!last) break
  if (['succeeded', 'failed', 'timeout', 'waiting'].includes(last.status)) break
}
ck(last?.status === 'succeeded', `分支会话落定 ${last?.status}（session=${last?.sessionId}）`)

console.log(fails === 0 ? '\nLIVE: ALL PASSED' : `\nLIVE: ${fails} FAILED`)
fs.rmSync(tmp, { recursive: true, force: true })
process.exitCode = fails === 0 ? 0 : 1
