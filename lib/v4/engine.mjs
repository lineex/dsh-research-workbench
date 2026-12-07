/**
 * v4 自动驾驶 — 引擎（唯一业务真源）。
 *
 * 本文件不依赖 Cordis ctx，不 import `lib/host.js`：工具层（tools.mjs）、HTTP 层
 * （http.mjs）、分支会话层（sessions.mjs）都调用这里的同一组函数，保证「AI 调用的」
 * 与「界面点击的」行为完全一致。
 *
 * 三条铁律（V4-CONTRACT §0）：
 *   1. 上下文不爆炸 —— 所有返回值都有硬上限，超限截断并标 `…(+N)`；
 *   2. 分支隔离执行 —— 这里只负责落盘与状态，不启动模型；
 *   3. 结果由人点头 —— `acceptAndGraft` 是唯一回连入口，AI 不得代调。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ACCEPT_MODES, normalizePolicy, noticeRules } from './policy.mjs'
import { computeContextStaleness } from '../node-lineage.mjs'
import { buildQualityCard, parseFileRows } from './quality-card.mjs'
import { executeAutoflow, planAutoflow } from './autoflow.mjs'
import { normalizeAutoflowState } from './trigger.mjs'
import {
  RESULT_STATUS,
  createRunManifest,
  currentResults,
  gateAnalysisReproducibility,
  gateCohortClosure,
  makeRunId,
  normalizeFileEntry,
  planRegistration,
  summarizeGates,
} from './evidence.mjs'
import { createApproval, evaluateApproval } from './authority.mjs'
import { applyExceptions, createException, evaluateException } from './exceptions.mjs'

/* --------------------------------------------------------------- 常量 */

const LIB_DIR = dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = resolve(LIB_DIR, '..', '..')
const CLI_TIMEOUT_MS = 120_000
const LIVE_TIMEOUT_MS = 60_000

/** 摘要预算（字符）。超过后按段截断，绝不无限增长。 */
export const SUMMARY_BUDGET = 3500
const FEED_BUDGET = 12_000
const TOOL_BUDGET = 4000

const ID_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9_])?$/
const STREAM_RE = /^[a-z0-9][a-z0-9-]*$/

const PHASES = ['planning', 'literature', 'design', 'data', 'analysis', 'manuscript', 'review', 'concluded']

/** handoff 正文的 8 个规范小节（顺序即 dag.mjs 校验顺序）。 */
const SECTIONS = [
  ['problem', '1. 本分支解决的问题'],
  ['inputs', '2. 输入'],
  ['outputs', '3. 输出'],
  ['keyResults', '4. 关键结果'],
  ['suggestions', '5. 修改建议'],
  ['limitations', '6. 限制'],
  ['decision', '7. 主项目需要做的决定'],
]

/**
 * 解析 handoff 为 { head, sections }。
 *
 * 不用正则跨段匹配：空小节 + 空行会让 `\n## ` 前瞻吃掉下一个标题（实测导致
 * "缺少小节 2. 输入"）。按行切分行为确定。
 */
export function parseHandoff(text) {
  const lines = String(text ?? '').split('\n')
  const head = []
  const sections = []
  let current = null
  for (const line of lines) {
    if (/^## /.test(line)) {
      current = { title: line.replace(/^## /, '').trim(), heading: line, body: [] }
      sections.push(current)
      continue
    }
    if (current) current.body.push(line)
    else head.push(line)
  }
  return {
    head: head.join('\n'),
    sections: sections.map((item) => ({ title: item.title, heading: item.heading, body: item.body.join('\n').replace(/^\n+/, '').replace(/\s+$/, '') })),
  }
}

/** 用新的小节正文重建 handoff 文本（未列出的小节保持原样）。 */
export function renderHandoff(parsed, updates = {}) {
  const out = [parsed.head.replace(/\s+$/, '')]
  for (const section of parsed.sections) {
    const next = Object.prototype.hasOwnProperty.call(updates, section.title) ? updates[section.title] : section.body
    out.push(`${section.heading}\n\n${String(next ?? '').replace(/^\n+/, '').replace(/\s+$/, '')}\n`)
  }
  return `${out.join('\n')}\n`
}

/** 取 handoff 指定标题的小节正文。 */
export function handoffSection(text, title) {
  const parsed = parseHandoff(text)
  const found = parsed.sections.find((item) => item.title === title)
  return found ? found.body : ''
}

export { SECTIONS }

/* --------------------------------------------------------------- 错误 */

export class RdError extends Error {
  constructor(code, message, hint = '') {
    super(message)
    this.name = 'RdError'
    this.code = code
    this.hint = hint
  }
}

const fail = (code, message, hint) => {
  throw new RdError(code, message, hint)
}

/** 与 fail 同义，供其它 v4 模块复用一个错误出口（goal-zotero.mjs 用）。 */
export { fail }

/* --------------------------------------------------------------- 工具 */

/** 文本上限：先裁剪，再标明省略量。 */
export function clip(text, max, label = '') {
  const value = String(text ?? '')
  if (value.length <= max) return value
  const suffix = `\n…(+${value.length - max} 字已省略${label ? `：${label}` : ''})`
  return value.slice(0, Math.max(0, max - suffix.length)) + suffix
}

/** 单行化：换行压成空格，便于在摘要里一行一条。 */
export function oneLine(text, max = 120) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`
}

/* --------------------------------------------------------------- 项目 */

/** 是否 research-dag 项目（有 control/ledger.json）。 */
export function isProject(root) {
  try {
    return fs.statSync(join(root, 'control', 'ledger.json')).isFile()
  } catch {
    return false
  }
}

/** 校验并归一化项目根。 */
export function requireRoot(root) {
  if (typeof root !== 'string' || root.trim().length === 0) {
    fail('E_PROJECT', '缺少 project（研究项目根目录）', '先选择或初始化一个项目')
  }
  if (!isAbsolute(root.trim())) fail('E_PROJECT', 'project 必须是绝对路径')
  const abs = resolve(root.trim())
  let dir = false
  try {
    dir = fs.statSync(abs).isDirectory()
  } catch {
    dir = false
  }
  if (!dir) fail('E_PROJECT', `project 目录不存在：${abs}`)
  if (!isProject(abs)) fail('E_PROJECT', '不是 research-dag 项目（缺少 control/ledger.json）', '可用 dag init 初始化')
  return abs
}

function readJsonFile(path, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

function readTextFile(path, fallback = '') {
  try {
    return fs.readFileSync(path, 'utf8')
  } catch {
    return fallback
  }
}

function projectState(root) {
  return readJsonFile(join(root, 'control', 'PROJECT_STATE.json'), null)
}

function ribMeta(root) {
  return readJsonFile(join(root, 'control', 'rdw-rib-meta.json'), {}) || {}
}

/** 解析 CLI：优先项目自带副本，其次插件自带 kit。 */
export function resolveTool(root) {
  const local = join(root, 'control', 'dag.mjs')
  try {
    if (fs.statSync(local).isFile()) return local
  } catch {
    /* 落到 kit */
  }
  return join(PACKAGE_ROOT, 'kit', 'tools', 'dag.mjs')
}

/** 运行 CLI，返回 { code, stdout, stderr, timedOut }。绝不 shell:true。 */
export function runCli(tool, argv, cwd, timeoutMs = CLI_TIMEOUT_MS) {
  return new Promise((resolvePromise) => {
    let child
    try {
      child = spawn(process.execPath, [tool, ...argv], {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolvePromise({ code: -1, stdout: '', stderr: String(error && error.message), timedOut: false })
      return
    }
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill()
      } catch {
        /* ignore */
      }
    }, timeoutMs)
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      if (stdout.length > 4_000_000) stdout = stdout.slice(-2_000_000)
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolvePromise({ code: -1, stdout, stderr: String(error && error.message), timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolvePromise({ code: code ?? -1, stdout, stderr, timedOut })
    })
  })
}

/** 解析 CLI 的 `--json` stdout（取最后一个以 { 开头的行）。 */
export function parseJson(text) {
  if (typeof text !== 'string') return null
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].startsWith('{')) continue
    try {
      return JSON.parse(lines[i])
    } catch {
      continue
    }
  }
  return null
}

/** 调用 dag CLI 的 JSON 子命令；失败即抛 RdError（含 CLI 原始错误的头两行）。 */
async function dagJson(root, argv, { timeoutMs = CLI_TIMEOUT_MS, allowFail = false } = {}) {
  const tool = resolveTool(root)
  const result = await runCli(tool, [...argv, '--json', '--root', root], root, timeoutMs)
  const json = parseJson(result.stdout)
  if (result.timedOut) fail('E_CLI_TIMEOUT', `dag ${argv[0]} 超时（${Math.round(timeoutMs / 1000)}s）`)
  if (!json || json.ok === false || result.code !== 0) {
    const detail = json && json.message ? json.message : (result.stderr || result.stdout || '').trim().split('\n').slice(0, 2).join(' ')
    if (allowFail) return { ok: false, code: (json && json.code) || 'E_CLI', message: detail || 'CLI 执行失败', raw: json }
    fail('E_CLI', `dag ${argv.slice(0, 3).join(' ')} 失败：${clip(detail, 400)}`)
  }
  return json
}

/** 调用无 --json 输出的 dag 子命令（check 等），只看退出码。 */
async function dagRun(root, argv, { timeoutMs = CLI_TIMEOUT_MS, allowFail = false } = {}) {
  const tool = resolveTool(root)
  const result = await runCli(tool, [...argv, '--root', root], root, timeoutMs)
  if (result.timedOut) fail('E_CLI_TIMEOUT', `dag ${argv[0]} 超时`)
  if (result.code !== 0 && !allowFail) {
    const detail = (result.stderr || result.stdout || '').trim().split('\n').slice(0, 3).join(' ')
    fail('E_CLI', `dag ${argv.slice(0, 3).join(' ')} 失败：${clip(detail, 400)}`)
  }
  return { ok: result.code === 0, code: result.code, stdout: result.stdout, stderr: result.stderr }
}

/* --------------------------------------------------------------- 读摘要 */

const ACCEPTED = new Set(['ACCEPTED'])
const PENDING = new Set(['PROVISIONAL', 'DRAFT'])

/**
 * 限长项目摘要：AI 每次开工前读这一份，不靠翻对话历史。
 * 输出结构稳定，长度受 `budget` 约束。
 */
export async function readSummary({ root, budget = SUMMARY_BUDGET } = {}) {
  const abs = requireRoot(root)
  const state = projectState(abs) || {}
  const status = await dagJson(abs, ['status'], { allowFail: true })
  const list = await dagJson(abs, ['list'], { allowFail: true })
  const project = state.project || {}
  const goal = oneLine(project.goal || '', 400)
  const phase = state.phase || (status && status.phase) || 'planning'
  const modules = Array.isArray(state.modules) ? state.modules : []
  const branches = Array.isArray(state.branches) ? state.branches : []
  const handoffs = (list && Array.isArray(list.handoffs) ? list.handoffs : []) || []

  const handoffOfBranch = new Map()
  for (const item of handoffs) {
    const key = `${item.module}/${item.branch}`
    const prev = handoffOfBranch.get(key)
    if (!prev || Number(item.version) >= Number(prev.version)) handoffOfBranch.set(key, item)
  }

  const moduleLines = []
  for (const module of modules) {
    const owned = branches.filter((b) => b.module === module.id)
    const mine = owned.map((b) => handoffOfBranch.get(`${module.id}/${b.id}`)).filter(Boolean)
    const accepted = mine.filter((item) => ACCEPTED.has(item.status)).length
    const pending = mine.filter((item) => item.status === 'PROVISIONAL').length
    const draft = mine.filter((item) => item.status === 'DRAFT').length
    moduleLines.push(
      `- ${module.id} ${oneLine(module.name || module.id, 40)}｜分支 ${owned.length}｜已接受 ${accepted}｜待确认 ${pending}｜草稿 ${draft}`,
    )
  }

  const pendingHandoffs = handoffs.filter((item) => item.status === 'PROVISIONAL')
  const pendingLines = pendingHandoffs
    .slice(0, 8)
    .map((item) => `- ${item.module}/${item.branch} · ${item.stream} v${item.version} → ${item.path}`)

  const blockerLines = (Array.isArray(state.blockers) ? state.blockers : [])
    .slice(0, 5)
    .map((text) => `- ${oneLine(text, 160)}`)

  const nextLines = (Array.isArray(state.next_steps) ? state.next_steps : [])
    .slice(0, 5)
    .map((text) => `- ${oneLine(text, 160)}`)

  const ideaCount = countIdeas(abs)

  const parts = [
    `# 项目摘要：${oneLine(project.title || project.id || abs, 80)}`,
    `根目录：${abs}`,
    `阶段：${phase}｜主支 ${modules.length}｜分支 ${branches.length}｜已接受结果 ${
      handoffs.filter((item) => ACCEPTED.has(item.status)).length
    }｜待确认 ${pendingHandoffs.length}｜想法 ${ideaCount}`,
    '',
    `## 研究目标\n${goal || '（未设定）'}`,
    '',
    `## 主支推进\n${moduleLines.join('\n') || '（还没有主支）'}`,
    '',
    `## 待你确认的结果\n${pendingLines.join('\n') || '（无）'}`,
    '',
    `## 阻塞\n${blockerLines.join('\n') || '（无）'}`,
    '',
    `## 建议下一步\n${nextLines.join('\n') || '（无）'}`,
  ]
  const text = parts.join('\n')
  return {
    root: abs,
    project: {
      id: project.id || '',
      title: project.title || '',
      goal: project.goal || '',
      phase,
    },
    counts: {
      modules: modules.length,
      branches: branches.length,
      accepted: handoffs.filter((item) => ACCEPTED.has(item.status)).length,
      pending: pendingHandoffs.length,
      ideas: ideaCount,
      blockers: Array.isArray(state.blockers) ? state.blockers.length : 0,
    },
    text: clip(text, budget, '项目摘要'),
  }
}

/* --------------------------------------------------------------- 想法 */

function ideasPath(root) {
  return join(root, 'control', 'IDEAS.md')
}

function countIdeas(root) {
  const text = readTextFile(ideasPath(root))
  return (text.match(/^## /gm) || []).length
}

/** 读想法（新的在前，限长）。 */
export function listIdeas({ root, limit = 20 } = {}) {
  const abs = requireRoot(root)
  const text = readTextFile(ideasPath(abs))
  const blocks = text.split(/^## /m).slice(1)
  const items = []
  for (const block of blocks) {
    const lines = block.split('\n')
    const heading = (lines[0] || '').trim()
    const body = lines.slice(1).join('\n').trim()
    const match = heading.match(/^(\S+)\s+(\S+)(?:\s*·\s*\[([^\]]*)\])?$/)
    items.push({
      at: match ? match[1] : '',
      time: match ? match[2] : '',
      tag: match ? match[3] || '' : '',
      text: body,
    })
  }
  const tail = items.slice(-Math.max(1, Math.min(limit, 100))).reverse()
  return { total: items.length, items: tail.map((item) => ({ ...item, text: clip(item.text, 400) })) }
}

/** 追加一条想法到 control/IDEAS.md（追加不覆盖，与已有工作台格式一致）。 */
export function writeIdea({ root, text, tag = '' } = {}) {
  const abs = requireRoot(root)
  const body = typeof text === 'string' ? text.trim() : ''
  if (!body) fail('E_PARAM', '想法内容不能为空')
  if (Array.from(body).length > 4000) fail('E_PARAM', '想法最多 4000 字')
  const cleanTag = String(tag || '').trim()
  if (cleanTag && !/^[A-Za-z0-9._-]{1,40}$/.test(cleanTag)) fail('E_PARAM', 'tag 只允许字母数字与 . _ -（≤40）')
  const now = new Date()
  const date = now.toISOString().slice(0, 10)
  const time = now.toTimeString().slice(0, 5)
  const heading = `## ${date} ${time}${cleanTag ? ` · [${cleanTag}]` : ''}`
  const file = ideasPath(abs)
  fs.mkdirSync(dirname(file), { recursive: true })
  const existing = readTextFile(file)
  const prefix = existing && !existing.endsWith('\n') ? `${existing}\n` : existing
  fs.writeFileSync(file, `${prefix}${prefix ? '\n' : ''}${heading}\n\n${body}\n`, 'utf8')
  return { ok: true, total: countIdeas(abs), items: listIdeas({ root: abs, limit: 5 }).items }
}

/* --------------------------------------------------------------- 目标 */

/** 设定/更新研究目标（写 PROJECT_STATE.json，并可选改标题）。 */
export async function writeGoal({ root, goal, title } = {}) {
  const abs = requireRoot(root)
  const text = typeof goal === 'string' ? goal.trim() : ''
  if (!text) fail('E_PARAM', '研究目标不能为空')
  if (Array.from(text).length > 2000) fail('E_PARAM', '研究目标最多 2000 字')
  const argv = ['state', 'set', '--goal', text]
  await dagRun(abs, argv)
  if (typeof title === 'string' && title.trim()) {
    const state = projectState(abs) || {}
    state.project = state.project || {}
    state.project.title = title.trim().slice(0, 200)
    const file = join(abs, 'control', 'PROJECT_STATE.json')
    fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  }
  const latest = projectState(abs) || {}
  return {
    ok: true,
    project: {
      id: (latest.project && latest.project.id) || '',
      title: (latest.project && latest.project.title) || '',
      goal: (latest.project && latest.project.goal) || text,
      phase: latest.phase || 'planning',
    },
  }
}

/* --------------------------------------------------------------- 主线 */

/** 从现有状态分配未占用的主支/分支 id。 */
function allocateIds(state) {
  const modules = Array.isArray(state.modules) ? state.modules : []
  const branches = Array.isArray(state.branches) ? state.branches : []
  let maxModule = 0
  for (const module of modules) {
    const match = /^M(\d+)$/.exec(String(module.id || ''))
    if (match) maxModule = Math.max(maxModule, Number(match[1]))
  }
  const nextModule = () => {
    maxModule += 1
    const id = `M${String(maxModule).padStart(2, '0')}`
    return id
  }
  const nextBranch = (moduleId) => {
    const numeric = String(moduleId).replace(/^M/, '')
    let seq = 0
    for (const branch of branches) {
      if (branch.module !== moduleId) continue
      const match = new RegExp(`^B${numeric}-(\\d+)$`).exec(String(branch.id || ''))
      if (match) seq = Math.max(seq, Number(match[1]))
    }
    seq += 1
    return `B${numeric}-${String(seq).padStart(2, '0')}`
  }
  return { nextModule, nextBranch }
}

/**
 * 落盘研究主线：主支 + 每个主支一个初始分支（带任务简报与 CONTEXT）。
 * 幂等：同名主支已存在则跳过创建，只补分支。
 */
export async function planMainline({ root, modules } = {}) {
  const abs = requireRoot(root)
  if (!Array.isArray(modules) || modules.length === 0) fail('E_PARAM', 'plan 需要 modules 数组（至少 1 个）')
  if (modules.length > 8) fail('E_PARAM', '一次最多规划 8 个主支')
  const state = projectState(abs) || {}
  const existing = new Set((state.modules || []).map((module) => String(module.name || '').trim()))
  const allocator = allocateIds(state)
  const created = []
  const skipped = []

  for (const module of modules) {
    const name = String(module && module.name ? module.name : '').trim()
    if (!name) fail('E_PARAM', '每个主支都需要 name')
    const objective = String(module.objective || '').trim()
    const branch = module.branch && typeof module.branch === 'object' ? module.branch : {}
    const branchName = String(branch.name || `${name}·首轮`).trim()
    const branchTask = String(branch.task || objective || name).trim()

    if (existing.has(name)) {
      skipped.push({ name, reason: '同名主支已存在' })
      continue
    }
    const moduleId = module.id && ID_RE.test(String(module.id)) ? String(module.id) : allocator.nextModule()
    if (!ID_RE.test(moduleId)) fail('E_PARAM', `主支 id 非法：${moduleId}`)
    await dagJson(abs, ['module', 'add', '--id', moduleId, '--name', name])
    const branchId = branch.id && ID_RE.test(String(branch.id)) ? String(branch.id) : allocator.nextBranch(moduleId)
    const sprout = await dagJson(abs, [
      'sprout',
      '--module',
      moduleId,
      '--id',
      branchId,
      '--name',
      branchName,
      '--prompt',
      branchTask,
      '--no-handoff',
    ])
    created.push({
      module: moduleId,
      moduleName: name,
      branch: branchId,
      branchName,
      dir: sprout && sprout.sprout && sprout.sprout.branch ? sprout.sprout.branch.dir : '',
    })
  }

  const latest = projectState(abs) || {}
  return {
    ok: true,
    created,
    skipped,
    counts: {
      modules: (latest.modules || []).length,
      branches: (latest.branches || []).length,
    },
  }
}

/**
 * 幂等建分支：同名分支已存在则直接返回，不重复建。
 * 用于 AI 在某个主支下再开一根探索分支。
 */
export async function ensureBranch({ root, module, name, task, id, from } = {}) {
  const abs = requireRoot(root)
  const moduleId = String(module || '').trim()
  if (!ID_RE.test(moduleId)) fail('E_PARAM', 'module 非法（例：M40）')
  const state = projectState(abs) || {}
  if (!(state.modules || []).some((item) => item.id === moduleId)) {
    fail('E_PARAM', `主支未注册：${moduleId}`, '先用 rdw_task plan 建主支')
  }
  const branchName = String(name || '').trim()
  if (!branchName) fail('E_PARAM', '分支需要 name')
  const same = (state.branches || []).find(
    (item) => item.module === moduleId && String(item.name || '').trim() === branchName,
  )
  if (same) {
    return { ok: true, reused: true, branch: { id: same.id, module: moduleId, name: same.name, dir: same.dir || '' } }
  }
  const allocator = allocateIds(state)
  const branchId = id && ID_RE.test(String(id)) ? String(id) : allocator.nextBranch(moduleId)
  const argv = ['sprout', '--module', moduleId, '--id', branchId, '--name', branchName, '--no-handoff']
  if (task) argv.push('--prompt', String(task).trim())
  if (from && ID_RE.test(String(from))) argv.push('--from', String(from))
  const sprout = await dagJson(abs, argv)
  const info = sprout && sprout.sprout && sprout.sprout.branch ? sprout.sprout.branch : {}
  return {
    ok: true,
    reused: false,
    branch: { id: branchId, module: moduleId, name: branchName, dir: info.dir || '' },
    context: sprout && sprout.sprout ? sprout.sprout.context : null,
  }
}

/* --------------------------------------------------------------- 任务简报 */

/** 写分支任务简报 DIRECTIVES.md（AI 与界面共用；不含执行）。 */
export function recordDirective({ root, module, branch, task } = {}) {
  const abs = requireRoot(root)
  const moduleId = String(module || '').trim()
  const branchId = String(branch || '').trim()
  if (!ID_RE.test(moduleId)) fail('E_PARAM', 'module 非法')
  if (!ID_RE.test(branchId)) fail('E_PARAM', 'branch 非法')
  const state = projectState(abs) || {}
  const found = (state.branches || []).find((item) => item.id === branchId && item.module === moduleId)
  if (!found) fail('E_PARAM', `分支未注册：${moduleId}/${branchId}`)
  const body = String(task || '').trim()
  if (!body) fail('E_PARAM', 'task 不能为空')
  if (Array.from(body).length > 8000) fail('E_PARAM', 'task 最多 8000 字')
  const relDir = String(found.dir || '')
  const dir = isAbsolute(relDir) ? relDir : join(abs, relDir)
  fs.mkdirSync(dir, { recursive: true })
  const file = join(dir, 'DIRECTIVES.md')
  const stamp = new Date().toISOString()
  const existing = readTextFile(file)
  const prefix = existing && !existing.endsWith('\n') ? `${existing}\n` : existing
  fs.writeFileSync(file, `${prefix}${prefix ? '\n' : ''}## ${stamp}\n\n${body}\n`, 'utf8')
  return { ok: true, module: moduleId, branch: branchId, directive: clip(body, 600), file: join(relDir, 'DIRECTIVES.md') }
}

/* --------------------------------------------------------------- 交接 */

function handoffDir(root) {
  return join(root, 'control')
}

/** 生成 handoff 骨架文件名：HANDOFF-<branch>-v<N>.md */
function nextHandoffPath(root, moduleId, branchId, label) {
  const state = projectState(root) || {}
  const module = (state.modules || []).find((item) => item.id === moduleId) || {}
  const dir = String(module.dir || '')
  let count = 0
  const scan = (base) => {
    try {
      for (const name of fs.readdirSync(base)) {
        if (name.startsWith(`HANDOFF-${branchId}-`) || name.startsWith(`HANDOFF-${label}-`)) count += 1
      }
    } catch {
      /* 目录不存在 */
    }
  }
  scan(join(root, dir, 'handoffs'))
  const version = count + 1
  const filename = label ? `HANDOFF-${label}-v${version}.md` : `HANDOFF-${branchId}-v${version}.md`
  return { rel: `${dir}/handoffs/${filename}`, filename, version }
}

function sha256File(path) {
  try {
    return createHash('sha256').update(fs.readFileSync(path)).digest('hex')
  } catch {
    return ''
  }
}

/** 收集分支 outputs/ 下所有文件（相对路径 + 哈希），用于第 8 节文件清单。 */
function collectOutputs(root, branchDir) {
  const out = []
  const base = join(root, branchDir, 'outputs')
  const walk = (dir, depth) => {
    if (depth > 4) return
    let names = []
    try {
      names = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of names) {
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) walk(abs, depth + 1)
      else if (entry.isFile()) {
        const rel = abs.slice(root.length + 1).split('\\').join('/')
        out.push({ path: rel, sha256: sha256File(abs) })
      }
    }
  }
  walk(base, 0)
  return out.slice(0, 60)
}

/**
 * 填写并提交交接：AI 只提供结构化小节，格式由引擎保证，避免 submit 被格式校验卡住。
 * 提交后状态为 PROVISIONAL（等待用户确认）。
 */
export async function submitHandoff({ root, module, branch, stream, sections, files, baseline } = {}) {
  const abs = requireRoot(root)
  const moduleId = String(module || '').trim()
  const branchId = String(branch || '').trim()
  if (!ID_RE.test(moduleId)) fail('E_PARAM', 'module 非法')
  if (!ID_RE.test(branchId)) fail('E_PARAM', 'branch 非法')
  const data = sections && typeof sections === 'object' ? sections : {}
  for (const [key, title] of SECTIONS) {
    if (key === 'suggestions') continue
    if (!String(data[key] || '').trim()) fail('E_PARAM', `sections.${key} 必填（${title}）`)
  }
  const state = projectState(abs) || {}
  const found = (state.branches || []).find((item) => item.id === branchId && item.module === moduleId)
  if (!found) fail('E_PARAM', `分支未注册：${moduleId}/${branchId}`)

  const streamName = stream && STREAM_RE.test(String(stream)) ? String(stream) : branchId.toLowerCase()
  const argv = ['handoff', 'new', '--branch', branchId, '--stream', streamName]
  const created = await dagJson(abs, argv)
  const rel = created.handoff && created.handoff.path
  if (!rel) fail('E_CLI', 'handoff new 未返回路径')
  const file = join(abs, rel)
  let text = readTextFile(file)

  // 补齐 frontmatter 的 baseline（可选）
  if (baseline && String(baseline).trim()) {
    text = text.replace(/^baseline:.*$/m, `baseline: ${String(baseline).trim().slice(0, 200)}`)
  }

  // 用行切分解析骨架，再按标题重建正文：空小节不会让正则前瞻串段。
  const parsed = parseHandoff(text)
  if (parsed.sections.length === 0) fail('E_CLI', 'handoff 骨架没有任何小节标题')
  const updates = {}
  const bodyOf = (key) => String(data[key] || '').trim() || '（无）'
  for (const [key, title] of SECTIONS) {
    const hit = parsed.sections.find((item) => item.title === title)
    if (!hit) fail('E_CLI', `handoff 骨架缺少小节：${title}`)
    updates[title] = bodyOf(key)
  }

  // 第 8 节：文件清单（显式 files 优先，否则自动收集 outputs/）
  const branchRel = String(found.dir || '')
  const collected = Array.isArray(files) && files.length > 0
    ? files.map((item) => {
        const relPath = typeof item === 'string' ? item : String(item && item.path ? item.path : '')
        const clean = relPath.split('\\').join('/').replace(/^\.\//, '')
        return { path: clean, sha256: sha256File(join(abs, clean)), note: (item && item.note) || '' }
      }).filter((item) => item.path)
    : collectOutputs(abs, branchRel)
  if (collected.length === 0) {
    fail('E_PARAM', '文件清单为空：先在本分支 outputs/ 下产出至少一个文件，或在 files 里指定', '第 8 节不允许空表')
  }
  const rows = collected
    .map((item) => `| ${item.path} | ${item.sha256 || '-'} | ${oneLine(item.note || '产出文件', 60)} |`)
    .join('\n')
  const filesTitle = '8. 文件清单'
  if (!parsed.sections.some((item) => item.title === filesTitle)) fail('E_CLI', 'handoff 骨架缺少第 8 节文件清单')
  updates[filesTitle] = `| 文件 | SHA-256 | 说明 |\n| --- | --- | --- |\n${rows}`

  fs.writeFileSync(file, renderHandoff(parsed, updates), 'utf8')

  const checked = await dagRun(abs, ['check', rel, '--strict'], { allowFail: true })
  if (!checked.ok) {
    fail('E_CHECK', `交接校验未通过：${clip((checked.stderr || checked.stdout).trim().split('\n')[0], 300)}`)
  }
  const submitted = await dagJson(abs, ['submit', rel, '--by', 'ai'])
  /**
   * 质量卡：只做确定性检查（证据/文档/可复现/风险/决策/可追溯），
   * 供研究者在确认前判断；**不阻断提交**，也不代替人做结论。
   */
  const quality = buildQualityCard({
    sections: Object.fromEntries(SECTIONS.map(([key, title]) => [title, bodyOf(key)])),
    files: collected.map((item) => ({ path: item.path, sha256: item.sha256 })),
    path: rel,
    version: created.handoff.version,
    stream: streamName,
    baseline: baseline || '',
  })
  return {
    ok: true,
    handoff: {
      path: rel,
      module: moduleId,
      branch: branchId,
      stream: streamName,
      version: created.handoff.version,
      status: (submitted.handoff && submitted.handoff.status) || 'PROVISIONAL',
    },
    quality,
  }
}

/** 待确认结果（PROVISIONAL）；按主支分组，条数与正文均限长。 */
export async function listPending({ root } = {}) {
  const abs = requireRoot(root)
  const list = await dagJson(abs, ['list'], { allowFail: true })
  const handoffs = (list && Array.isArray(list.handoffs) ? list.handoffs : []) || []
  const pending = handoffs.filter((item) => item.status === 'PROVISIONAL')
  const drafts = handoffs.filter((item) => item.status === 'DRAFT')
  return {
    ok: true,
    pending: pending.slice(0, 40).map((item) => ({
      path: item.path,
      module: item.module,
      branch: item.branch,
      stream: item.stream,
      version: item.version,
      status: item.status,
    })),
    drafts: drafts.slice(0, 40).map((item) => ({
      path: item.path,
      module: item.module,
      branch: item.branch,
      stream: item.stream,
      version: item.version,
      title: readHandoffTitle(join(abs, item.path)),
    })),
  }
}

/** 从 handoff 第 1 节抽一句作为标题（空小节返回空串，不会串到下一节）。 */
function readHandoffTitle(file) {
  const text = readTextFile(file)
  const body = handoffSection(text, '1. 本分支解决的问题').replace(/\s+/g, ' ').trim()
  if (!body) return ''
  return oneLine(body.split(/(?<=。)|\.\s/)[0] || body, 80)
}

/** 读单个交接的正文要点（限长）。 */
export function readHandoffDetail({ root, path: rel } = {}) {
  const abs = requireRoot(root)
  const clean = String(rel || '').split('\\').join('/').replace(/^\.\//, '')
  if (!/^modules\/[^/]+\/handoffs\/HANDOFF-.+\.md$/.test(clean)) fail('E_PARAM', 'handoff 路径必须是 modules/<模块>/handoffs/HANDOFF-*.md')
  const text = readTextFile(join(abs, clean))
  if (!text) fail('E_NOT_FOUND', `交接文件不存在：${clean}`)
  const pick = (title, max) => clip(handoffSection(text, title).trim(), max)
  const parsed = parseHandoff(text)
  const sectionBody = (title) => {
    const hit = parsed.sections.find((item) => item.title === title)
    return hit ? hit.body : ''
  }
  const headText = String(parsed.head || '')
  const headField = (name) => {
    const match = new RegExp(`^${name}:\\s*(.+)$`, 'm').exec(headText)
    return match ? match[1].trim() : ''
  }
  const quality = buildQualityCard({
    sections: Object.fromEntries(parsed.sections.map((item) => [item.title, item.body])),
    files: parseFileRows(sectionBody('8. 文件清单')),
    path: clean,
    version: headField('version') || 1,
    stream: headField('stream'),
    baseline: headField('baseline'),
  })
  return {
    ok: true,
    path: clean,
    problem: pick('1. 本分支解决的问题', 500),
    keyResults: pick('4. 关键结果', 900),
    limitations: pick('6. 限制', 400),
    decision: pick('7. 主项目需要做的决定', 300),
    quality,
  }
}

/**
 * 用户「满意」：graft（= accept + 投影 + 主支重生成）+ sync-accepted。
 * 这是唯一回连入口；AI 不得代调。
 *
 * 注意：`dag graft` 内部已把 PROVISIONAL → ACCEPTED 一并完成。实测再单独调
 * `dag accept` 会以「非法状态转移：ACCEPTED 不能 accept」失败（真实踩坑），
 * 所以这里只调 graft，不调 accept。
 */
export async function acceptAndGraft({ root, handoff, reason } = {}) {
  const abs = requireRoot(root)
  const clean = String(handoff || '').split('\\').join('/').replace(/^\.\//, '')
  if (!/^modules\/[^/]+\/handoffs\/HANDOFF-.+\.md$/.test(clean)) fail('E_PARAM', 'handoff 路径非法')
  // 先查状态给出可执行提示：graft 只接受 PROVISIONAL，直接透传 CLI 错误对用户没帮助。
  const list = await dagJson(abs, ['list'], { allowFail: true })
  const found = ((list && list.handoffs) || []).find((item) => item.path === clean)
  if (!found) fail('E_NOT_FOUND', `交接不存在：${clean}`)
  if (found.status === 'REJECTED') {
    fail(
      'E_STATE',
      '该结果已被驳回，分支需修改后重新提交新版本（v2），不能直接回连',
      '让分支按驳回原因修改，再 rdw_task action=submit 提交新版本',
    )
  }
  if (found.status === 'ACCEPTED' || found.status === 'SUPERSEDED') {
    fail('E_STATE', `该结果已是 ${found.status}，无需再次回连`)
  }
  const why = String(reason || '').trim() || '用户确认结果满意，回连主线'
  const grafted = await dagJson(abs, ['graft', clean, '--reason', why.slice(0, 500)])
  await dagRun(abs, ['sync-accepted'], { allowFail: true })
  const info = (grafted && grafted.grafted) || {}

  /**
   * 把这次确认绑定到版本：记录交接内容哈希 + 依赖的上游交接哈希。
   * 上游任一交接之后被修改 → 这条确认自动过期（见 authority.evaluateApproval）。
   * 记录失败不影响回连本身，但会在返回值里如实说明。
   */
  let approval = null
  let approvalNote = ''
  try {
    const ledger = readLedger(abs)
    const upstream = (Array.isArray(ledger.handoffs) ? ledger.handoffs : [])
      .filter((item) => item && item.status === 'ACCEPTED' && item.path && item.path !== clean)
      .map((item) => ({
        kind: 'handoff',
        id: String(item.path),
        hash: sha256File(join(abs, ...String(item.path).split('/'))) || '',
      }))
      .filter((item) => item.hash)
    approval = createApproval({
      target: {
        kind: 'handoff',
        id: clean,
        version: String(found.version || 1),
        hash: sha256File(join(abs, ...clean.split('/'))) || '',
      },
      scope: 'result',
      decision: 'accepted',
      reason: why,
      by: '研究者',
      dependsOn: upstream,
    })
    if (approval.valid) {
      appendJsonl(join(abs, 'control', 'approvals.jsonl'), approval)
    } else {
      approvalNote = `确认记录不完整：${approval.problems.join('、')}`
    }
  } catch (error) {
    approvalNote = `确认记录写入失败：${String((error && error.message) || error).slice(0, 120)}`
  }

  return {
    ok: true,
    handoff: clean,
    status: 'ACCEPTED',
    projected: info.projected || '',
    spine: grafted && grafted.spine ? grafted.spine : null,
    spineNote: (grafted && grafted.spine_note) || '',
    approval,
    approvalNote,
  }
}

/** 用户「驳回」：reject，保留理由，分支可继续改。 */
export async function rejectHandoff({ root, handoff, reason } = {}) {
  const abs = requireRoot(root)
  const clean = String(handoff || '').split('\\').join('/').replace(/^\.\//, '')
  if (!/^modules\/[^/]+\/handoffs\/HANDOFF-.+\.md$/.test(clean)) fail('E_PARAM', 'handoff 路径非法')
  const why = String(reason || '').trim()
  if (!why) fail('E_PARAM', '驳回需要写清原因（分支据原因继续修改）')
  const rejected = await dagJson(abs, ['reject', clean, '--reason', why.slice(0, 500), '--by', 'main'])
  return { ok: true, handoff: clean, status: (rejected.handoff && rejected.handoff.status) || 'REJECTED' }
}

/* --------------------------------------------------------------- 信息流 */

/** 三页签数据：想法 / 任务 / 结果。总长受 FEED_BUDGET 约束。 */
export async function readFeed({ root } = {}) {
  const abs = requireRoot(root)
  const state = projectState(abs) || {}
  const list = await dagJson(abs, ['list'], { allowFail: true })
  const handoffs = (list && Array.isArray(list.handoffs) ? list.handoffs : []) || []
  const modules = Array.isArray(state.modules) ? state.modules : []
  const branches = Array.isArray(state.branches) ? state.branches : []
  const meta = ribMeta(abs)

  const latestOf = new Map()
  for (const item of handoffs) {
    const key = `${item.module}/${item.branch}`
    const prev = latestOf.get(key)
    if (!prev || Number(item.version) >= Number(prev.version)) latestOf.set(key, item)
  }

  const tasks = []
  for (const module of modules) {
    const owned = branches.filter((b) => b.module === module.id)
    for (const branch of owned) {
      const handoff = latestOf.get(`${module.id}/${branch.id}`)
      let status = 'todo'
      if (handoff) {
        if (handoff.status === 'ACCEPTED') status = 'accepted'
        else if (handoff.status === 'PROVISIONAL') status = 'pending'
        else if (handoff.status === 'REJECTED') status = 'rejected'
        else if (handoff.status === 'BLOCKED') status = 'blocked'
        else status = 'draft'
      }
      const metaEntry = meta.ribs && meta.ribs[branch.id] ? meta.ribs[branch.id] : null
      tasks.push({
        module: module.id,
        moduleName: module.name || module.id,
        branch: branch.id,
        branchName: branch.name || branch.id,
        dir: branch.dir || '',
        status,
        handoff: handoff ? handoff.path : '',
        stream: handoff ? handoff.stream : '',
        version: handoff ? handoff.version : 0,
        blocked: Boolean(metaEntry && metaEntry.blocked),
      })
    }
  }

  const results = handoffs
    .filter((item) => item.status === 'ACCEPTED')
    .slice(-40)
    .reverse()
    .map((item) => ({
      path: item.path,
      module: item.module,
      branch: item.branch,
      stream: item.stream,
      version: item.version,
      title: readHandoffTitle(join(abs, item.path)),
      stale: item.is_stale === true,
    }))

  const pending = handoffs
    .filter((item) => item.status === 'PROVISIONAL')
    .map((item) => ({
      path: item.path,
      module: item.module,
      branch: item.branch,
      stream: item.stream,
      version: item.version,
      title: readHandoffTitle(join(abs, item.path)),
      keyResults: clip(
        (readTextFile(join(abs, item.path)).match(/## 4\. 关键结果\n\n([\s\S]*?)(?=\n## |$)/) || ['', ''])[1].trim(),
        600,
      ),
      limitations: clip(
        (readTextFile(join(abs, item.path)).match(/## 6\. 限制\n\n([\s\S]*?)(?=\n## |$)/) || ['', ''])[1].trim(),
        300,
      ),
    }))

  const attention = [
    ...(Array.isArray(state.blockers) ? state.blockers.slice(0, 5) : []).map((text) => ({ kind: 'blocker', text: oneLine(text, 200) })),
    ...(Array.isArray(state.pending_decisions) ? state.pending_decisions.slice(0, 5) : []).map((text) => ({
      kind: 'decision',
      text: oneLine(text, 200),
    })),
  ]

  const project = state.project || {}
  const feed = {
    project: { root: abs, id: project.id || '', title: project.title || '', goal: project.goal || '', phase: state.phase || 'planning' },
    ideas: listIdeas({ root: abs, limit: 30 }).items,
    tasks,
    results,
    pending,
    attention,
    nextSteps: (Array.isArray(state.next_steps) ? state.next_steps : []).slice(0, 6),
  }
  const serialized = JSON.stringify(feed)
  if (serialized.length > FEED_BUDGET) {
    feed.ideas = feed.ideas.slice(0, 10)
    feed.results = feed.results.slice(0, 20)
    feed.tasks = feed.tasks.slice(0, 60)
  }
  return feed
}

/* --------------------------------------------------------------- 分支任务提示 */

/**
 * 组装下发给分支原生会话的提示词：四级继承快照已在 CONTEXT.md，这里只给
 * 「读什么 + 干什么 + 交付什么」，限长，避免把主对话历史灌进去。
 */
export async function buildBranchPrompt({ root, module, branch, task } = {}) {
  const abs = requireRoot(root)
  const state = projectState(abs) || {}
  const found = (state.branches || []).find((item) => item.id === String(branch) && item.module === String(module))
  if (!found) fail('E_PARAM', `分支未注册：${module}/${branch}`)
  const dir = String(found.dir || '')
  const contextRel = `${dir}/CONTEXT.md`
  const briefRel = `${dir}/BRIEF.md`
  const goal = oneLine((state.project && state.project.goal) || '', 400)
  const body = [
    `你在研究项目「${(state.project && state.project.title) || abs}」的探索分支 ${module}/${branch}（${found.name || branch}）里工作。`,
    '',
    `项目研究目标：${goal || '（未设定）'}`,
    '',
    '## 开工前必须读',
    `1. ${contextRel} —— 递归继承上下文快照（前序主支成稿 / 本主支成稿 / 祖先分支历史）`,
    `2. ${briefRel} —— 本分支任务简报与完成标准（若存在）`,
    `3. ${dir}/DIRECTIVES.md —— 主项目临时指令（若存在）`,
    '',
    '## 本次任务',
    String(task || '').trim() || '（未指定，按 BRIEF.md 的完成标准推进）',
    '',
    '## 交付要求',
    `- 产物只写在本分支目录 ${dir}/ 下（outputs/、work/）`,
    '- 不要修改 control/、其他主支或其他分支的文件',
    '- 任务完成时，把结论/关键结果/限制写清楚交给主项目；主项目会据此生成交接并请你确认',
  ].join('\n')
  return { ok: true, module: String(module), branch: String(branch), dir, prompt: clip(body, 4000) }
}

/* --------------------------------------------------------- v4.4 准入策略 */

/**
 * 读项目准入策略（control/rdw-policy.json）。
 *
 * 默认返回 observe：推断性工作只记录不执行。策略文件损坏时同样回落到默认，
 * 绝不因为读不到文件就当成「可以随便自动执行」。
 */
export function readPolicy({ root } = {}) {
  const abs = requireRoot(root)
  const file = join(abs, 'control', 'rdw-policy.json')
  let raw = null
  try {
    if (fs.existsSync(file)) raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    raw = null
  }
  return { ok: true, path: file, policy: normalizePolicy(raw) }
}

/**
 * 写策略。只允许改 mode 与 rules；version 每次自增（授权记录据此判断是否过期）。
 */
export function writePolicy({ root, mode, rules } = {}) {
  const abs = requireRoot(root)
  const current = readPolicy({ root: abs }).policy
  const nextMode = mode === undefined ? current.mode : mode
  if (mode !== undefined && !ACCEPT_MODES.includes(nextMode)) {
    return { ok: false, code: 'E_PARAM', message: `mode 必须是 ${ACCEPT_MODES.join(' / ')}` }
  }
  if (rules !== undefined && !Array.isArray(rules)) {
    return { ok: false, code: 'E_PARAM', message: 'rules 必须是数组' }
  }
  const next = normalizePolicy({
    version: current.version + 1,
    mode: nextMode,
    rules: rules === undefined ? current.rules : rules,
  })
  const dir = join(abs, 'control')
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(join(dir, 'rdw-policy.json'), `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  } catch (error) {
    return { ok: false, code: 'E_IO', message: `写入策略失败：${String((error && error.message) || error)}` }
  }
  return { ok: true, policy: next }
}

/**
 * 读 control/ledger.json（交接账本）。读不到时返回空账本，
 * 让提示类功能降级为「没有需要提示的」而不是报错。
 */
function readLedger(root) {
  try {
    const file = join(root, 'control', 'ledger.json')
    if (!fs.existsSync(file)) return { handoffs: [] }
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    return data && typeof data === 'object' ? data : { handoffs: [] }
  } catch {
    return { handoffs: [] }
  }
}

/**
 * 主动提示（试点规则 `context-stale-notice`）。
 *
 * 这是**只读**能力：读策略、读账本、读 CONTEXT.md 的 mtime，算出「上游已更新、
 * 本节点上下文过期」的节点清单。它不写项目文件、不开会话、不调模型，
 * 因此即使把 mode 切到 auto，也不会替研究者做任何决定。
 *
 * @returns {{ok:boolean, mode:string, rules:string[], notices:Array, observeOnly:boolean}}
 */
export function listNotices({ root } = {}) {
  const abs = requireRoot(root)
  const policy = readPolicy({ root: abs }).policy
  // off：主动提示也停用（团队明确要求只看对话里的结果）。
  if (policy.mode === 'off') {
    return { ok: true, mode: policy.mode, rules: [], notices: [], observeOnly: true }
  }
  const active = noticeRules(policy)
  const state = projectState(abs) || {}
  const ledger = readLedger(abs)
  const contexts = {}
  for (const branch of Array.isArray(state.branches) ? state.branches : []) {
    if (!branch || !branch.id || !branch.module) continue
    const dir = String(branch.dir || `modules/${branch.module}/branches/${branch.id}`)
    const file = join(abs, ...dir.split('/'), 'CONTEXT.md')
    try {
      contexts[`${branch.module}/${branch.id}`] = fs.statSync(file).mtimeMs
    } catch {
      /* 没有 CONTEXT.md 的分支不参与判定 */
    }
  }
  const notices = active.some((rule) => rule.id === 'context-stale-notice')
    ? computeContextStaleness({ state, ledger, contexts })
    : []
  return {
    ok: true,
    mode: policy.mode,
    rules: active.map((rule) => rule.id),
    notices,
    // observe：只记录「本可提示」，界面应标注为观察记录而非正式提醒。
    observeOnly: policy.mode !== 'auto',
  }
}

/* --------------------------------------------------------- 自动编排（Autoflow） */

/**
 * 计算下一步计划（只读）。
 *
 * 这是「除了确认以外都自动」的调度入口：把项目里**有限且已知**的流程
 * 翻译成步骤列表，并标注每步属于哪一档（确定性 / 模型 / 人）。
 */
export async function planProjectAutoflow({ root, limit } = {}) {
  const abs = requireRoot(root)
  const policy = readPolicy({ root: abs }).policy
  const pendingResult = await listPending({ root: abs })
  const pending = Array.isArray(pendingResult.pending) ? pendingResult.pending : []
  const notices = listNotices({ root: abs })
  const staleContexts = Array.isArray(notices.notices) ? notices.notices : []

  const state = projectState(abs) || {}
  const ledger = readLedger(abs)
  const handoffs = Array.isArray(ledger.handoffs) ? ledger.handoffs : []
  // 分支是否已有交接（任意状态）：有交接就不再派发首轮执行。
  const streamed = new Set(
    handoffs
      .filter((item) => item && item.module && (item.branch || item.stream))
      .map((item) => `${item.module}/${item.branch || item.stream}`),
  )
  const branches = (Array.isArray(state.branches) ? state.branches : [])
    .filter((branch) => branch && branch.id && branch.module)
    .map((branch) => ({
      id: String(branch.id),
      module: String(branch.module),
      status: String(branch.status || 'EMPTY'),
      stream: streamed.has(`${branch.module}/${branch.id}`) ? 'linked' : '',
    }))

  let stages = []
  try {
    const listed = await dagJson(abs, ['spine', 'list'], { allowFail: true })
    const rows = listed && Array.isArray(listed.stages) ? listed.stages : []
    stages = rows.map((stage) => ({
      id: String(stage.id || ''),
      stageId: String(stage.id || ''),
      hasDraft: stage.hasDraft === true || stage.status === 'current',
      status: String(stage.status || ''),
    }))
  } catch {
    stages = []
  }

  const plan = planAutoflow({ pending, staleContexts, stages, branches, limit })
  return {
    ok: true,
    mode: policy.mode,
    // observe 下只给计划、不执行；auto 下允许执行确定性步骤。
    canExecute: policy.mode === 'auto',
    plan,
  }
}

/**
 * 执行计划。只跑 A 档（确定性）步骤；模型与人两类原样返回，等上层处理。
 *
 * ⚠ 绝不自动 confirm：确认永远由研究者触发。
 */
export async function runProjectAutoflow({ root, limit } = {}) {
  const planned = await planProjectAutoflow({ root, limit })
  const abs = requireRoot(root)
  if (!planned.canExecute) {
    return {
      ok: true,
      mode: planned.mode,
      executed: [],
      failed: [],
      deferred: planned.plan.steps,
      message: '当前为观察模式：只生成计划，不执行。切到 auto 后才会运行确定性步骤。',
    }
  }
  const result = await executeAutoflow({
    steps: planned.plan.steps,
    limit: Number.isFinite(Number(limit)) ? Number(limit) : 3,
    runDeterministic: async (item) => {
      if (item.kind === 'refresh-context') {
        const target = await dagJson(abs, ['context', '--force', '--branch', item.branch], { allowFail: true })
        return Boolean(target && target.ok !== false)
      }
      if (item.kind === 'rebuild-spine') {
        const rebuilt = await dagJson(abs, ['spine', 'rebuild', '--stage', item.stage], { allowFail: true })
        return Boolean(rebuilt && rebuilt.ok !== false)
      }
      return false
    },
  })
  return { ok: true, mode: planned.mode, ...result }
}

/* --------------------------------------------------------- 自动推进状态 */

/** 读自动推进状态（上次运行时间与当日派发计数）。 */
export function readAutoflowState(root) {
  const abs = requireRoot(root)
  const file = join(abs, 'control', 'rdw-autoflow-state.json')
  try {
    if (!fs.existsSync(file)) return normalizeAutoflowState(null)
    return normalizeAutoflowState(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch {
    return normalizeAutoflowState(null)
  }
}

/** 写自动推进状态。失败不阻断主流程（下次最多多跑一轮）。 */
export function writeAutoflowState(root, state) {
  const abs = requireRoot(root)
  try {
    const dir = join(abs, 'control')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(join(dir, 'rdw-autoflow-state.json'), `${JSON.stringify(normalizeAutoflowState(state), null, 2)}\n`, 'utf8')
    return { ok: true }
  } catch (error) {
    return { ok: false, message: String((error && error.message) || error) }
  }
}

/* --------------------------------------------------- 科研证据链（第一阶段） */

/** 追加一行 JSONL。 */
function appendJsonl(file, row) {
  fs.mkdirSync(dirname(file), { recursive: true })
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`, 'utf8')
}

/** 读 JSONL；坏行跳过而不是整体失败。 */
function readJsonl(file) {
  try {
    if (!fs.existsSync(file)) return []
    return fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => {
        try {
          return JSON.parse(line)
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}

/** 给文件条目补哈希；文件不存在则哈希为空（门禁会据此判 warn）。 */
function hashEntries(root, entries) {
  return (Array.isArray(entries) ? entries : []).map((entry) => {
    const item = normalizeFileEntry(entry)
    if (!item.path) return item
    if (!item.sha256) {
      const abs = join(root, ...item.path.split('/'))
      const hash = sha256File(abs)
      if (hash) item.sha256 = hash
    }
    return item
  })
}

/**
 * 记录一次分析运行（run manifest）。
 *
 * 这是「数字来自哪次运行」的唯一来源：命令、输入、代码、产物、环境、参数。
 */
export function createRun({ root, kind, module, branch, command, inputs, code, outputs, env, params, note } = {}) {
  const abs = requireRoot(root)
  const manifest = createRunManifest({
    id: makeRunId(Date.now(), `${command || ''}|${module || ''}|${branch || ''}|${Date.now()}`),
    kind,
    module,
    branch,
    command,
    inputs: hashEntries(abs, inputs),
    code: hashEntries(abs, code),
    outputs: hashEntries(abs, outputs),
    env,
    params,
    note,
    by: 'ai',
  })
  const file = join(abs, 'control', 'runs', `${manifest.id}.json`)
  fs.mkdirSync(dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  appendJsonl(join(abs, 'control', 'runs', 'index.jsonl'), {
    id: manifest.id,
    kind: manifest.kind,
    module: manifest.module,
    branch: manifest.branch,
    command: manifest.command,
    createdAt: manifest.createdAt,
    outputs: manifest.outputs.length,
  })
  return { ok: true, run: manifest, path: `control/runs/${manifest.id}.json` }
}

/** 列出运行记录（新的在前）。 */
export function listRuns({ root, limit } = {}) {
  const abs = requireRoot(root)
  const rows = readJsonl(join(abs, 'control', 'runs', 'index.jsonl'))
  const max = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Number(limit) : 50
  return { ok: true, runs: rows.slice(-max).reverse() }
}

/** 读单条运行记录。 */
export function readRun({ root, id } = {}) {
  const abs = requireRoot(root)
  const clean = String(id || '').trim()
  if (!/^RUN-[A-Za-z0-9-]+$/.test(clean)) fail('E_PARAM', 'run id 非法')
  const file = join(abs, 'control', 'runs', `${clean}.json`)
  if (!fs.existsSync(file)) fail('E_NOT_FOUND', `运行记录不存在：${clean}`)
  return { ok: true, run: JSON.parse(fs.readFileSync(file, 'utf8')) }
}

/**
 * 登记结果。
 *
 * 同一 stream 的新结果会取代旧结果（旧记录标 SUPERSEDED，保留可追溯）。
 * 没有关联 run 时证据等级最高只能是 documented —— 不允许模型把文档数字说成已计算。
 */
export function registerResult({ root, module, branch, stream, label, value, unit, runId, evidenceLevel, cohortVersion } = {}) {
  const abs = requireRoot(root)
  const moduleId = String(module || '').trim()
  const branchId = String(branch || '').trim()
  const streamName = String(stream || '').trim() || branchId
  if (!ID_RE.test(moduleId)) fail('E_PARAM', 'module 非法')
  if (!ID_RE.test(branchId)) fail('E_PARAM', 'branch 非法')
  if (!String(label || '').trim()) fail('E_PARAM', 'label 必填（这个数字代表什么）')

  const run = String(runId || '').trim()
  if (run) {
    const file = join(abs, 'control', 'runs', `${run}.json`)
    if (!fs.existsSync(file)) fail('E_NOT_FOUND', `关联的 run 不存在：${run}`)
  }

  const file = join(abs, 'control', 'results', 'result-registry.jsonl')
  const registry = readJsonl(file)
  const key = `${moduleId}/${branchId}/${streamName}`
  const plan = planRegistration({ registry, key, evidenceLevel, runId: run })

  // 取代旧结果：追加一条 SUPERSEDED 事件，不删除历史。
  if (plan.supersedes) {
    appendJsonl(file, {
      id: `${plan.supersedes}-superseded-${Date.now()}`,
      key,
      supersedes: plan.supersedes,
      status: RESULT_STATUS.SUPERSEDED,
      createdAt: new Date().toISOString(),
      by: 'ai',
      note: '被新版本取代',
    })
  }

  const id = `${key}#${Date.now()}`
  const record = {
    id,
    key,
    module: moduleId,
    branch: branchId,
    stream: streamName,
    label: String(label).slice(0, 200),
    value: value === undefined || value === null ? '' : String(value).slice(0, 100),
    unit: String(unit || '').slice(0, 40),
    runId: run,
    cohortVersion: String(cohortVersion || '').slice(0, 60),
    evidenceLevel: plan.evidenceLevel,
    status: RESULT_STATUS.PROVISIONAL,
    supersedes: plan.supersedes,
    createdAt: new Date().toISOString(),
    by: 'ai',
  }
  appendJsonl(file, record)
  return {
    ok: true,
    result: record,
    levelCapped: plan.levelCapped,
    note: plan.levelCapped ? '没有关联 run，证据等级只能是 documented（不能声称已计算）' : '',
  }
}

/** 列出结果（含当前有效结果）。 */
export function listResults({ root, all } = {}) {
  const abs = requireRoot(root)
  const registry = readJsonl(join(abs, 'control', 'results', 'result-registry.jsonl'))
  return {
    ok: true,
    total: registry.length,
    results: all ? registry : currentResults(registry),
  }
}

/** 读当前队列版本（data-contract）。缺失返回空串。 */
export function currentCohortVersion(root) {
  const abs = requireRoot(root)
  try {
    const file = join(abs, 'control', 'contracts', 'data-contract.json')
    if (!fs.existsSync(file)) return ''
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    return typeof data.cohortVersion === 'string' ? data.cohortVersion.trim() : ''
  } catch {
    return ''
  }
}

/**
 * 跑两个确定性门禁：分析可复现 + 队列闭合。
 *
 * 只检查可观察属性；通过不代表结论正确。
 */
export function runEvidenceGates({ root } = {}) {
  const abs = requireRoot(root)
  const registry = readJsonl(join(abs, 'control', 'results', 'result-registry.jsonl'))
  const results = currentResults(registry)
  const cohortVersion = currentCohortVersion(abs)

  const gates = results.map((result) => {
    let run = null
    if (result.runId) {
      try {
        run = readRun({ root: abs, id: result.runId }).run
      } catch {
        run = null
      }
    }
    const reproducibility = gateAnalysisReproducibility({ run })
    return {
      resultId: result.id,
      key: result.key,
      label: result.label,
      runId: result.runId || '',
      gates: [reproducibility],
    }
  })

  const cohortGate = gateCohortClosure({ currentCohortVersion: cohortVersion, results })
  // 确认新鲜度：依赖变化过的确认不能再当有效批准。
  const approvalState = listApprovals({ root: abs })
  const approvalGate = {
    id: 'approval-freshness',
    label: '确认有效性',
    status:
      approvalState.approvals.length === 0
        ? 'not_checked'
        : approvalState.staleCount > 0
          ? 'warn'
          : 'pass',
    reasons:
      approvalState.approvals.length === 0
        ? ['还没有任何确认记录']
        : approvalState.staleCount > 0
          ? [`${approvalState.staleCount} 条确认因上游变化已过期，需要重新审阅`]
          : ['全部确认仍对应当前上游版本'],
    evidence: 'control/approvals.jsonl',
  }

  /**
   * 应用已批准例外：只把 fail 降级为 warn，绝不改成 pass。
   * 过期例外不生效，但要在返回里列出来，避免「以为有例外其实已过期」。
   */
  const rawGates = [cohortGate, approvalGate, ...gates.flatMap((item) => item.gates)]
  const exceptionState = applyExceptions(rawGates, readExceptions(abs))
  const summary = summarizeGates(exceptionState.gates)
  return {
    ok: true,
    cohortVersion,
    cohortGate: exceptionState.gates.find((gate) => gate.id === 'cohort-closure') || cohortGate,
    approvalGate: exceptionState.gates.find((gate) => gate.id === 'approval-freshness') || approvalGate,
    items: gates,
    exceptions: { applied: exceptionState.applied, expired: exceptionState.expired.map((item) => item.id) },
    summary: {
      ...summary,
      // 有例外时明确标注：这不是「全部通过」，而是「带例外放行」。
      exceptionCount: exceptionState.applied.length,
      summary:
        exceptionState.applied.length > 0
          ? `${summary.summary}（其中 ${exceptionState.applied.length} 项依赖已批准例外）`
          : summary.summary,
    },
  }
}

/** 读门禁例外记录。 */
export function readExceptions(root) {
  const abs = requireRoot(root)
  return readJsonl(join(abs, 'control', 'qa', 'exceptions.jsonl'))
}

/**
 * 申请门禁例外。
 *
 * 例外不能把 fail 改成 pass，只能降级为「带例外的 warn」；
 * 必填原因、影响、缓解、截止条件与批准人，缺一项即拒绝。
 */
export function createGateException({ root, gate, scope, release, reason, impact, mitigation, deadline, approver } = {}) {
  const abs = requireRoot(root)
  const exception = createException({ gate, scope, release, reason, impact, mitigation, deadline, approver })
  if (!exception.valid) {
    return { ok: false, code: 'E_PARAM', message: '例外信息不完整', problems: exception.problems }
  }
  appendJsonl(join(abs, 'control', 'qa', 'exceptions.jsonl'), exception)
  return { ok: true, exception }
}

/** 列出例外及其当前状态。 */
export function listGateExceptions({ root } = {}) {
  const abs = requireRoot(root)
  const now = Date.now()
  const rows = readExceptions(abs).map((item) => ({ ...item, evaluation: evaluateException(item, now) }))
  return {
    ok: true,
    exceptions: rows,
    active: rows.filter((item) => item.evaluation.active).length,
    expired: rows.filter((item) => item.evaluation.status === 'expired').length,
  }
}

/* ------------------------------------------- 确认记录（绑定版本） */

/** 读确认记录。 */
export function readApprovals(root) {
  const abs = requireRoot(root)
  return readJsonl(join(abs, 'control', 'approvals.jsonl'))
}

/**
 * 记录一次研究者确认。
 *
 * 只写记录，不做任何状态迁移判断：绑定版本与过期判定由 authority 模块负责，
 * 这里只保证「确认」这件事被结构化地留下来。
 */
export function recordApproval({ root, target, scope, decision, reason, by, dependsOn } = {}) {
  const abs = requireRoot(root)
  const approval = createApproval({ target, scope, decision, reason, by, dependsOn })
  if (!approval.valid) {
    return { ok: false, code: 'E_PARAM', message: '确认信息不完整', problems: approval.problems }
  }
  appendJsonl(join(abs, 'control', 'approvals.jsonl'), approval)
  return { ok: true, approval }
}

/** 列出确认记录及其当前有效性（依赖变化即标 stale）。 */
export function listApprovals({ root } = {}) {
  const abs = requireRoot(root)
  const approvals = readApprovals(abs)
  // 当前依赖：队列版本与 run 记录哈希，作为过期判定的事实来源。
  const dependencies = []
  const cohortVersion = currentCohortVersion(abs)
  if (cohortVersion) {
    dependencies.push({ kind: 'cohort', id: `cohort-${cohortVersion}`, hash: cohortVersion })
  }
  for (const run of readJsonl(join(abs, 'control', 'runs', 'index.jsonl'))) {
    if (run && run.id) dependencies.push({ kind: 'run', id: run.id, hash: String(run.createdAt || '') })
  }
  return {
    ok: true,
    approvals: approvals.map((approval) => {
      const evaluation = evaluateApproval(approval, dependencies)
      return { ...approval, evaluation }
    }),
    staleCount: approvals.filter((approval) => evaluateApproval(approval, dependencies).stale).length,
  }
}

/* --------------------------------------------------------------- 便捷导出 */

export const budget = { SUMMARY_BUDGET, FEED_BUDGET, TOOL_BUDGET }
export const phases = PHASES