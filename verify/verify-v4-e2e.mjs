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

  /* ------------------- 递归分支谱系（/node-lineage） ------------------- */

  const goalLineage = await getJson(`/node-lineage?project=${encodeURIComponent(ROOT)}&key=goal`)
  check(goalLineage.status === 200 && goalLineage.json.kind === 'goal', 'GET /node-lineage goal 200')
  check(
    typeof goalLineage.json.prompt === 'string' && goalLineage.json.prompt.includes('研究目标'),
    '目标谱系返回可注入提示词',
  )

  const modLineage = await getJson(`/node-lineage?project=${encodeURIComponent(ROOT)}&key=module:M40`)
  check(modLineage.status === 200 && modLineage.json.kind === 'module', 'GET /node-lineage module 200')
  check(
    Array.isArray(modLineage.json.lineage?.preceding) && modLineage.json.lineage.preceding.length > 0,
    `M40 能看到 ${modLineage.json.lineage?.preceding?.length} 条前序主支成果`,
  )

  const brLineage = await getJson(
    `/node-lineage?project=${encodeURIComponent(ROOT)}&key=${encodeURIComponent('branch:M20/B20-02')}`,
  )
  check(brLineage.status === 200 && brLineage.json.kind === 'branch', 'GET /node-lineage branch 200')
  check(
    Array.isArray(brLineage.json.lineage?.siblings),
    '分支谱系带本主支兄弟成果',
  )
  check(
    typeof brLineage.json.lineage?.counts === 'object',
    '分支谱系带各级计数（便于界面显示）',
  )
  check(
    !JSON.stringify(brLineage.json.lineage).includes('PROVISIONAL'),
    '谱系不得包含未验收内容',
  )

  const badKey = await getJson(`/node-lineage?project=${encodeURIComponent(ROOT)}&key=nope`)
  check(badKey.status === 400 && badKey.json.code === 'E_PARAM', '非法节点键 -> 400 E_PARAM')

  const unknownBranch = await getJson(
    `/node-lineage?project=${encodeURIComponent(ROOT)}&key=${encodeURIComponent('branch:M20/NOPE')}`,
  )
  check(unknownBranch.status === 404 && unknownBranch.json.code === 'E_NOT_FOUND', '未知分支 -> 404 E_NOT_FOUND')

  /* ---------------------- 准入策略（/v4/policy） ---------------------- */

  const policyDefault = await getJson(`/v4/policy?project=${encodeURIComponent(ROOT)}`)
  check(policyDefault.status === 200 && policyDefault.json.ok === true, 'GET /v4/policy 200')
  check(
    ['off', 'observe', 'auto'].includes(policyDefault.json.policy?.mode),
    `默认策略模式合法（${policyDefault.json.policy?.mode}）`,
  )

  const before = Number(policyDefault.json.policy?.version) || 0
  const policyWrite = await postJson('/v4/policy', { project: ROOT, mode: 'auto', rules: [{ id: 'r1', name: '例行检查' }] })
  check(policyWrite.status === 200 && policyWrite.json.policy?.mode === 'auto', 'POST /v4/policy 可切到 auto')
  check(
    Number(policyWrite.json.policy?.version) === before + 1,
    '改策略必须自增 version（授权记录据此判断过期）',
  )
  check(
    policyWrite.json.policy?.rules?.length === 1 && policyWrite.json.policy.rules[0].id === 'r1',
    '规则被保留',
  )

  const policyBad = await postJson('/v4/policy', { project: ROOT, mode: 'nope' })
  check(policyBad.status === 200 && policyBad.json.ok === false && policyBad.json.code === 'E_PARAM', '非法 mode -> E_PARAM')

  const policyRestore = await postJson('/v4/policy', { project: ROOT, mode: 'observe', rules: [] })
  check(
    policyRestore.json.ok === true && policyRestore.json.policy.mode === 'observe',
    '可切回 observe（默认安全模式）',
  )

  /* ------------------- 试点主动提示（/v4/notices，只读） ------------------- */

  const noticesOff = await getJson(`/v4/notices?project=${encodeURIComponent(ROOT)}`)
  check(noticesOff.status === 200 && noticesOff.json.ok === true, 'GET /v4/notices 200')
  check(Array.isArray(noticesOff.json.notices), '提示结果必须是数组')
  check(noticesOff.json.notices.length === 0, '未启用规则时不产生任何提示')

  const pilot = await postJson('/v4/policy', {
    project: ROOT,
    mode: 'auto',
    rules: [{ id: 'context-stale-notice' }],
  })
  check(pilot.json.ok === true, '可启用试点规则 context-stale-notice')

  const noticesOn = await getJson(`/v4/notices?project=${encodeURIComponent(ROOT)}`)
  check(
    noticesOn.json.rules?.includes('context-stale-notice'),
    '启用后 /v4/notices 报告生效规则',
  )
  check(
    noticesOn.json.observeOnly === false,
    'auto 模式下提示按正式提醒处理（observeOnly=false）',
  )
  check(
    Array.isArray(noticesOn.json.notices) &&
      noticesOn.json.notices.every((item) => typeof item.key === 'string' && typeof item.reason === 'string'),
    '每条提示都带节点键与原因（结构化，不用自由文本推断）',
  )

  // 未知规则 id 不得进入生效列表（策略文件不能变成隐式权限）
  const bogus = await postJson('/v4/policy', {
    project: ROOT,
    mode: 'auto',
    rules: [{ id: 'context-stale-notice' }, { id: 'made-up-rule' }],
  })
  check(bogus.json.ok === true, '未知规则 id 不阻断策略写入（只是不生效）')
  const noticesBogus = await getJson(`/v4/notices?project=${encodeURIComponent(ROOT)}`)
  check(
    !noticesBogus.json.rules.includes('made-up-rule'),
    '未知规则 id 不得出现在生效规则里',
  )

  await postJson('/v4/policy', { project: ROOT, mode: 'observe', rules: [] })

  /* ------------------- 自动编排（/v4/autoflow） ------------------- */

  /* ------------------ 科研证据链：run / result / gates ------------------ */

  const runRecord = await postJson('/v4/run-record', {
    project: ROOT,
    kind: 'analysis',
    module: 'M40',
    branch: 'B40-01',
    command: 'Rscript analysis.R',
    inputs: [],
    code: [],
    outputs: [],
    env: { R: '4.4.1' },
  })
  check(runRecord.status === 200 && runRecord.json.ok === true, 'POST /v4/run-record 记录运行')
  const runId = runRecord.json.run && runRecord.json.run.id
  check(typeof runId === 'string' && /^RUN-/.test(runId), `run id 合规（${runId}）`)

  const runsList = await getJson(`/v4/runs?project=${encodeURIComponent(ROOT)}`)
  check(runsList.json.ok === true && runsList.json.runs.length >= 1, 'GET /v4/runs 可列出运行')

  const runDetail = await getJson(`/v4/run-detail?project=${encodeURIComponent(ROOT)}&id=${encodeURIComponent(runId)}`)
  check(runDetail.json.ok === true && runDetail.json.run.id === runId, 'GET /v4/run-detail 可回放运行')

  const registered = await postJson('/v4/result-register', {
    project: ROOT,
    module: 'M40',
    branch: 'B40-01',
    stream: 'e2e',
    label: '加权 HR',
    value: '0.82',
    runId,
    evidenceLevel: 'computed',
    cohortVersion: 'v1',
  })
  check(registered.json.ok === true, 'POST /v4/result-register 登记结果')
  check(registered.json.result.evidenceLevel === 'computed', '有 run 时允许 computed')

  const regNoRun = await postJson('/v4/result-register', {
    project: ROOT,
    module: 'M40',
    branch: 'B40-01',
    stream: 'e2e-doc',
    label: '文档值',
    value: '1',
    evidenceLevel: 'computed',
  })
  check(
    regNoRun.json.result.evidenceLevel === 'documented' && regNoRun.json.levelCapped === true,
    '没有 run 时申请 computed 必须被降级为 documented',
  )

  const resultsList = await getJson(`/v4/results?project=${encodeURIComponent(ROOT)}`)
  check(resultsList.json.ok === true && Array.isArray(resultsList.json.results), 'GET /v4/results 返回当前有效结果')

  const gates = await getJson(`/v4/gates?project=${encodeURIComponent(ROOT)}`)
  check(gates.status === 200 && gates.json.ok === true, 'GET /v4/gates 200')
  check(
    ['ready', 'attention', 'blocked'].includes(gates.json.summary?.level),
    `门禁汇总给出明确等级（${gates.json.summary?.level}）`,
  )
  check(Array.isArray(gates.json.items) && gates.json.items.length >= 1, '门禁逐条给出结果级检查')

  /* ------------------ 确认绑定版本（/v4/approvals） ------------------ */

  const approvalsEmpty = await getJson(`/v4/approvals?project=${encodeURIComponent(ROOT)}`)
  check(approvalsEmpty.status === 200 && approvalsEmpty.json.ok === true, 'GET /v4/approvals 200')
  check(Array.isArray(approvalsEmpty.json.approvals), '确认记录必须是数组')

  const approvalRecord = await postJson('/v4/approval-record', {
    project: ROOT,
    target: { kind: 'result', id: 'M40/B40-01/main', version: 'v2', hash: 'a'.repeat(64) },
    scope: 'result',
    decision: 'accepted',
    reason: '主分析采用加权 Cox',
    by: '研究者',
    dependsOn: [{ kind: 'cohort', id: 'cohort-v1', hash: 'v1' }],
  })
  check(approvalRecord.status === 200 && approvalRecord.json.ok === true, 'POST /v4/approval-record 记录确认')
  check(approvalRecord.json.approval.valid === true, '信息齐全的确认应有效')

  const approvalBad = await postJson('/v4/approval-record', {
    project: ROOT,
    target: { kind: 'result', id: 'x', version: 'v1' },
    decision: 'accepted',
    reason: 'r',
    by: 'me',
  })
  check(
    approvalBad.json.ok === false && approvalBad.json.code === 'E_PARAM',
    '缺哈希/依赖的确认必须被拒绝（不能让旧批准套用到新结果）',
  )

  const approvalsAfter = await getJson(`/v4/approvals?project=${encodeURIComponent(ROOT)}`)
  check(approvalsAfter.json.approvals.length >= 1, '确认记录可回读')
  check(
    approvalsAfter.json.approvals.every((item) => item.evaluation && typeof item.evaluation.stale === 'boolean'),
    '每条确认都必须带「是否已过期」判定',
  )

  /* ------------------ 门禁例外（/v4/exceptions） ------------------ */

  const exceptionsEmpty = await getJson(`/v4/exceptions?project=${encodeURIComponent(ROOT)}`)
  check(exceptionsEmpty.status === 200 && exceptionsEmpty.json.ok === true, 'GET /v4/exceptions 200')
  check(Array.isArray(exceptionsEmpty.json.exceptions), '例外列表必须是数组')

  const exceptionBad = await postJson('/v4/exception-record', {
    project: ROOT,
    gate: 'analysis-reproducibility',
    reason: '暂缺 run',
  })
  check(
    exceptionBad.json.ok === false && exceptionBad.json.code === 'E_PARAM',
    '缺截止条件/批准人的例外必须被拒绝（不允许永久豁免）',
  )

  const exceptionGood = await postJson('/v4/exception-record', {
    project: ROOT,
    gate: 'analysis-reproducibility',
    scope: 'M40/B40-01/e2e',
    reason: '历史结果先登记后补 run',
    impact: '暂时无法回放',
    mitigation: '两周内补 manifest',
    deadline: '2027-01-01',
    approver: '研究者',
  })
  check(exceptionGood.json.ok === true, '信息齐全的例外可登记')

  const exceptionsAfter = await getJson(`/v4/exceptions?project=${encodeURIComponent(ROOT)}`)
  check(exceptionsAfter.json.exceptions.length >= 1, '例外记录可回读')
  check(
    exceptionsAfter.json.exceptions.every((item) => item.evaluation && typeof item.evaluation.active === 'boolean'),
    '每条例外都必须带「是否生效」判定',
  )

  const gatesWithException = await getJson(`/v4/gates?project=${encodeURIComponent(ROOT)}`)
  check(
    typeof gatesWithException.json.summary.exceptionCount === 'number',
    '门禁汇总必须报告例外数量（不能悄悄放行）',
  )

  const autoPlan = await getJson(`/v4/autoflow?project=${encodeURIComponent(ROOT)}`)
  check(autoPlan.status === 200 && autoPlan.json.ok === true, 'GET /v4/autoflow 200')
  check(autoPlan.json.mode === 'observe', '观察模式下只给计划')
  check(autoPlan.json.canExecute === false, '观察模式不得执行确定性步骤')
  check(
    autoPlan.json.plan && autoPlan.json.plan.next && typeof autoPlan.json.plan.next.kind === 'string',
    '计划必须给出下一步（kind）',
  )
  check(
    ['deterministic', 'model', 'human'].includes(autoPlan.json.plan.next.tier),
    '下一步必须标注风险档位',
  )

  const tickObserve = await postJson('/v4/autoflow/tick', { project: ROOT })
  check(tickObserve.status === 200 && tickObserve.json.ok === true, 'POST /v4/autoflow/tick 200')
  check(tickObserve.json.ran === false, '观察模式下补跑不得执行')
  check(
    typeof tickObserve.json.reason === 'string' && tickObserve.json.reason.length > 0,
    '不执行时必须说明原因（可审计）',
  )

  const autoRunObserve = await postJson('/v4/autoflow', { project: ROOT, execute: true })
  check(autoRunObserve.status === 200 && autoRunObserve.json.ok === true, 'POST /v4/autoflow 200')
  check(
    Array.isArray(autoRunObserve.json.executed) && autoRunObserve.json.executed.length === 0,
    '观察模式下不得执行任何步骤（只返回 deferred）',
  )
  check(Array.isArray(autoRunObserve.json.deferred), '未执行的步骤必须列在 deferred')
  check(
    Array.isArray(autoRunObserve.json.dispatched) && autoRunObserve.json.dispatched.length === 0,
    '观察模式下不得派发模型步骤（否则会偷偷开会话烧 token）',
  )

  log(fails === 0 ? '\nE2E RESULT: ALL PASSED' : `\nE2E RESULT: ${fails} FAILED`)
} finally {
  server.close()
  fs.rmSync(tmp, { recursive: true, force: true })
}
process.exitCode = fails === 0 ? 0 : 1
