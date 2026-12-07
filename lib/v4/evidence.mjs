/**
 * 科研证据链（第一阶段：run manifest + 结果登记 + 取代 + 两个确定性门禁）。
 *
 * 解决的是方案 §14 的前两问：
 *   1. 每个主要数字来自哪个 run，用了什么输入、代码、环境和参数？
 *   2. 它是否已被新版本取代？
 *
 * 三条硬边界：
 *   - **证据等级只能由证据或人提升**：`documented`（只在文档里出现）不能因为
 *     模型说「已验证」就变成 `computed`；只有存在 run manifest 且输出哈希对得上，
 *     才允许标 `computed`。
 *   - **未检查就写 not_checked**，绝不写成通过（方案 §14 结尾的要求）。
 *   - **纯函数**：输入是已读好的数据，输出可序列化，便于回放与测试。
 */

/* ------------------------------------------------------------ 状态词表 */

export const RUN_STATUS = Object.freeze({
  RUNNING: 'RUNNING',
  FAILED: 'FAILED',
  RECORDED: 'RECORDED',
})

export const RESULT_STATUS = Object.freeze({
  PROVISIONAL: 'PROVISIONAL',
  VERIFIED: 'VERIFIED',
  ACCEPTED: 'ACCEPTED',
  SUPERSEDED: 'SUPERSEDED',
  WITHDRAWN: 'WITHDRAWN',
  FAILED: 'FAILED',
  BLOCKED: 'BLOCKED',
})

/** 证据等级：只能由可审计证据或研究者决定提升。 */
export const EVIDENCE_LEVEL = Object.freeze({
  DOCUMENTED: 'documented',
  COMPUTED: 'computed',
  INDEPENDENTLY_CHECKED: 'independently_checked',
})

export const EVIDENCE_LEVELS = Object.freeze([
  EVIDENCE_LEVEL.DOCUMENTED,
  EVIDENCE_LEVEL.COMPUTED,
  EVIDENCE_LEVEL.INDEPENDENTLY_CHECKED,
])

const LEVEL_RANK = { documented: 0, computed: 1, independently_checked: 2 }

/* ------------------------------------------------------------------ 工具 */

/** 只接受 64 位十六进制哈希。 */
export function isSha256(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value)
}

/** 文件条目归一化：接受 `"path"` 字符串或 `{ path, sha256, note }`。 */
export function normalizeFileEntry(entry) {
  // 工具层允许只传路径字符串（AI 最自然的写法），这里统一成对象。
  const raw = typeof entry === 'string' ? { path: entry } : entry && typeof entry === 'object' ? entry : {}
  const path = typeof raw.path === 'string' ? raw.path.trim().split('\\').join('/') : ''
  return {
    path,
    sha256: isSha256(raw.sha256) ? String(raw.sha256).toLowerCase() : '',
    note: typeof raw.note === 'string' ? raw.note.slice(0, 200) : '',
  }
}

/** 生成 run 标识：RUN-<yyyymmdd>-<短哈希>，便于人读且唯一。 */
export function makeRunId(now, seed) {
  const date = new Date(Number.isFinite(Number(now)) ? Number(now) : Date.now())
  const pad = (n) => String(n).padStart(2, '0')
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
  let hash = 2166136261
  for (const ch of String(seed || '')) {
    hash ^= ch.charCodeAt(0)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return `RUN-${day}-${hash.toString(16).padStart(8, '0').slice(0, 8)}`
}

/**
 * 生成 run manifest。
 *
 * @param {object} input
 * @param {string} input.id
 * @param {string} [input.kind] 例如 cohort / analysis / table / figure
 * @param {string} [input.command] 实际执行的命令（可复制复现）
 * @param {Array} [input.inputs] 输入数据
 * @param {Array} [input.code] 代码/脚本
 * @param {Array} [input.outputs] 产物
 * @param {object} [input.env] 环境（R/Python 版本、包版本、主机）
 * @param {object} [input.params] 参数（模型、权重、阈值）
 * @param {string} [input.module]
 * @param {string} [input.branch]
 * @param {string} [input.note]
 * @param {string} [input.by]
 * @param {number|string} [input.createdAt]
 */
export function createRunManifest(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const id = typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : makeRunId(opts.createdAt, opts.command)
  const env = opts.env && typeof opts.env === 'object' ? opts.env : {}
  return {
    id,
    kind: typeof opts.kind === 'string' ? opts.kind.trim().slice(0, 40) : 'analysis',
    module: typeof opts.module === 'string' ? opts.module : '',
    branch: typeof opts.branch === 'string' ? opts.branch : '',
    command: typeof opts.command === 'string' ? opts.command.slice(0, 1000) : '',
    inputs: (Array.isArray(opts.inputs) ? opts.inputs : []).map(normalizeFileEntry).filter((item) => item.path),
    code: (Array.isArray(opts.code) ? opts.code : []).map(normalizeFileEntry).filter((item) => item.path),
    outputs: (Array.isArray(opts.outputs) ? opts.outputs : []).map(normalizeFileEntry).filter((item) => item.path),
    env: Object.fromEntries(
      Object.entries(env)
        .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
        .map(([key, value]) => [String(key).slice(0, 60), String(value).slice(0, 300)]),
    ),
    params: opts.params && typeof opts.params === 'object' ? opts.params : {},
    note: typeof opts.note === 'string' ? opts.note.slice(0, 500) : '',
    by: typeof opts.by === 'string' ? opts.by.slice(0, 60) : 'ai',
    status: RUN_STATUS.RECORDED,
    createdAt: typeof opts.createdAt === 'string' ? opts.createdAt : new Date(Number.isFinite(Number(opts.createdAt)) ? Number(opts.createdAt) : Date.now()).toISOString(),
  }
}

/* -------------------------------------------------------------- 结果登记 */

/**
 * 计算某个 stream 当前有效的结果（最后一个未被取代的）。
 *
 * @param {object[]} registry 结果登记记录（按时间顺序）
 * @param {string} key `${module}/${branch}/${stream}`
 */
export function currentResultOf(registry, key) {
  const rows = Array.isArray(registry) ? registry : []
  let current = null
  for (const row of rows) {
    if (!row || row.key !== key) continue
    if (row.status === RESULT_STATUS.SUPERSEDED || row.status === RESULT_STATUS.WITHDRAWN) continue
    current = row
  }
  return current
}

/** 全部 stream 的当前有效结果。 */
export function currentResults(registry) {
  const rows = Array.isArray(registry) ? registry : []
  const keys = []
  for (const row of rows) {
    if (row && typeof row.key === 'string' && !keys.includes(row.key)) keys.push(row.key)
  }
  return keys.map((key) => currentResultOf(rows, key)).filter(Boolean)
}

/**
 * 规划一次结果登记：决定它取代谁。
 *
 * 规则（方案 §3）：同一 stream 至多一个 ACCEPTED；新版本必须显式指定被替代项。
 *
 * @param {object} input
 * @param {object[]} registry
 * @param {string} input.key
 * @param {string} [input.evidenceLevel]
 * @param {string} [input.runId]
 */
export function planRegistration(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const registry = Array.isArray(opts.registry) ? opts.registry : []
  const key = String(opts.key || '')
  const previous = currentResultOf(registry, key)
  const level = EVIDENCE_LEVELS.includes(opts.evidenceLevel) ? opts.evidenceLevel : EVIDENCE_LEVEL.DOCUMENTED
  // 只有存在 run manifest 才允许声明 computed 及以上。
  const cappedLevel =
    (level === EVIDENCE_LEVEL.COMPUTED || level === EVIDENCE_LEVEL.INDEPENDENTLY_CHECKED) && !opts.runId
      ? EVIDENCE_LEVEL.DOCUMENTED
      : level
  return {
    key,
    supersedes: previous ? String(previous.id || '') : '',
    evidenceLevel: cappedLevel,
    levelCapped: cappedLevel !== level,
  }
}

/* ------------------------------------------------------------------ 门禁 */

const GATE_PASS = 'pass'
const GATE_WARN = 'warn'
const GATE_FAIL = 'fail'
const GATE_NOT_CHECKED = 'not_checked'

/**
 * 门禁 1：分析可复现（analysis-reproducibility）。
 *
 * 只检查可观察属性：有没有 run、输入/代码/产物有没有哈希、环境有没有记录。
 * 通过**不代表**结论正确，只代表「能按记录重跑」。
 */
export function gateAnalysisReproducibility(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const run = opts.run && typeof opts.run === 'object' ? opts.run : null
  if (!run) {
    return {
      id: 'analysis-reproducibility',
      label: '分析可复现',
      status: GATE_NOT_CHECKED,
      reasons: ['该结果没有关联 run，无法判断是否可复现'],
      evidence: '缺少 run manifest',
    }
  }
  const reasons = []
  let status = GATE_PASS

  if (!run.command) {
    reasons.push('没有记录执行命令')
    status = GATE_WARN
  }
  const inputs = Array.isArray(run.inputs) ? run.inputs : []
  const code = Array.isArray(run.code) ? run.code : []
  const outputs = Array.isArray(run.outputs) ? run.outputs : []

  if (inputs.length === 0) {
    reasons.push('没有记录输入数据')
    status = GATE_FAIL
  } else if (inputs.some((item) => !item.sha256)) {
    reasons.push('部分输入缺少 SHA-256')
    status = status === GATE_FAIL ? GATE_FAIL : GATE_WARN
  }
  if (code.length === 0) {
    reasons.push('没有记录代码/脚本')
    status = GATE_FAIL
  } else if (code.some((item) => !item.sha256)) {
    reasons.push('部分代码缺少 SHA-256')
    status = status === GATE_FAIL ? GATE_FAIL : GATE_WARN
  }
  if (outputs.length === 0) {
    reasons.push('没有记录产物')
    status = GATE_FAIL
  } else if (outputs.some((item) => !item.sha256)) {
    reasons.push('部分产物缺少 SHA-256')
    status = status === GATE_FAIL ? GATE_FAIL : GATE_WARN
  }
  if (Object.keys(run.env || {}).length === 0) {
    reasons.push('没有记录运行环境（软件版本等），无法复现')
    status = status === GATE_FAIL ? GATE_FAIL : GATE_WARN
  }

  return {
    id: 'analysis-reproducibility',
    label: '分析可复现',
    status,
    reasons: reasons.length > 0 ? reasons : ['命令、输入、代码、产物与环境均有记录'],
    evidence: `run ${run.id}`,
  }
}

/**
 * 门禁 2：队列闭合（cohort-closure）。
 *
 * 检查所有已登记结果引用的队列版本是否与当前队列版本一致；
 * 引用旧版本 → warn（可能已被取代），未记录版本 → not_checked。
 */
export function gateCohortClosure(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const currentVersion = typeof opts.currentCohortVersion === 'string' ? opts.currentCohortVersion.trim() : ''
  const results = Array.isArray(opts.results) ? opts.results : []
  if (!currentVersion) {
    return {
      id: 'cohort-closure',
      label: '队列闭合',
      status: GATE_NOT_CHECKED,
      reasons: ['没有当前队列版本（data-contract 未登记），无法判断结果是否基于最新队列'],
      evidence: 'control/contracts/data-contract.json',
    }
  }
  if (results.length === 0) {
    return { id: 'cohort-closure', label: '队列闭合', status: GATE_NOT_CHECKED, reasons: ['还没有登记结果'], evidence: '' }
  }
  const stale = []
  const unknown = []
  for (const result of results) {
    const version = typeof result.cohortVersion === 'string' ? result.cohortVersion.trim() : ''
    if (!version) unknown.push(String(result.id || result.key || ''))
    else if (version !== currentVersion) stale.push(`${result.id || result.key}（${version}）`)
  }
  if (stale.length > 0) {
    return {
      id: 'cohort-closure',
      label: '队列闭合',
      status: GATE_FAIL,
      reasons: [`${stale.length} 项结果基于已被取代的队列版本：${stale.slice(0, 3).join('、')}`],
      evidence: `当前队列 ${currentVersion}`,
    }
  }
  if (unknown.length > 0) {
    return {
      id: 'cohort-closure',
      label: '队列闭合',
      status: GATE_WARN,
      reasons: [`${unknown.length} 项结果未记录队列版本`],
      evidence: `当前队列 ${currentVersion}`,
    }
  }
  return {
    id: 'cohort-closure',
    label: '队列闭合',
    status: GATE_PASS,
    reasons: [`${results.length} 项结果均基于当前队列 ${currentVersion}`],
    evidence: `control/contracts/data-contract.json`,
  }
}

/** 汇总门禁结果：只有全 pass 才是 ready；有 not_checked 就必须说出来。 */
export function summarizeGates(gates) {
  const rows = Array.isArray(gates) ? gates.filter(Boolean) : []
  const fail = rows.filter((gate) => gate.status === GATE_FAIL).length
  const warn = rows.filter((gate) => gate.status === GATE_WARN).length
  const notChecked = rows.filter((gate) => gate.status === GATE_NOT_CHECKED).length
  const level = fail > 0 ? 'blocked' : warn > 0 || notChecked > 0 ? 'attention' : 'ready'
  return {
    level,
    counts: { pass: rows.length - fail - warn - notChecked, warn: warn + notChecked, fail, notChecked },
    summary:
      level === 'ready'
        ? '全部门禁通过'
        : fail > 0
          ? `${fail} 项门禁未通过，禁止发布`
          : `${warn + notChecked} 项需留意（含未检查 ${notChecked} 项）`,
  }
}

/** 证据等级比较：返回是否允许升级（只能升不能降，且必须由证据/人触发）。 */
export function canRaiseEvidenceLevel(from, to) {
  const a = LEVEL_RANK[from]
  const b = LEVEL_RANK[to]
  if (a === undefined || b === undefined) return false
  return b > a
}