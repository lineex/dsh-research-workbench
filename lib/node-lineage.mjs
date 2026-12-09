/**
 * 节点谱系（node lineage）—— 「每个主支 / 分支 / 研究目标都有独立上下文窗口，
 * 但都能看到逐级递归的分支结果」的数据层。
 *
 * 与 host.js 里既有 helper 的边界：
 *   - 本模块只做「读与汇总」，不写项目、不建交接、不做状态迁移；
 *   - 项目事实仍以 control/*.json 与磁盘 handoff 正文为唯一来源，
 *     因此这里失败必须降级成空数组而不是抛错（谱系是辅助视图，不是门禁）。
 *
 * 递归顺序（与 CONTEXT.md 的继承链保持一致，便于人机对照）：
 *   ① 前序主支的已验收成果
 *   → ② 本主支的已验收成果
 *   → ③ 祖先分支链（根 → 直接父）的已验收成果
 *   → ④ 本节点自己的成果
 * 研究目标没有主支/分支，只需 ④（目标卡）+ 全局已验收成果概览。
 */

const HANDOFF_SECTION_RESULT = '关键结果'
const HANDOFF_SECTION_PROBLEM = '本分支解决的问题'

/**
 * 谱系指纹：只由「已验收成果集合」决定。
 *
 * 用途：上级成果变化后，下级的递归上下文就过期了。前端拿指纹对比，
 * 一致就不重复注入，变化就提示「上下文已过期，需重新注入」。
 * 注意不能把时间戳算进去——同一条成果重复读取必须得到同一指纹。
 */
export function lineageFingerprint(lineage) {
  const data = lineage && typeof lineage === 'object' ? lineage : {}
  const parts = []
  const push = (item) => {
    if (!item || typeof item !== 'object') return
    parts.push(`${item.module || ''}/${item.branch || ''}@${item.version || 0}:${item.path || ''}`)
  }
  for (const item of data.preceding || []) push(item)
  for (const item of data.siblings || []) push(item)
  for (const item of data.ancestors || []) push(item)
  push(data.self)
  // 简单稳定散列：FNV-1a 32 位，够区分内容变化且无依赖。
  let hash = 0x811c9dc5
  const text = parts.join('|')
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${hash.toString(16)}:${parts.length}`
}

/**
 * 计算「递归上下文过期」的节点（只读判定，供最保守的主动提示规则使用）。
 *
 * 判定口径（与谱系继承顺序一致）：
 *   一个分支的 CONTEXT.md 若是**早于**它上游（前序主支 / 本主支兄弟 / 祖先分支链）
 *   任何一条已验收成果的验收时间，就说明上游已经有新结论而它还没同步 → 过期。
 *
 * 只依赖传入的数据（状态 + 账本 + CONTEXT.md 的 mtime），不读磁盘、不写任何东西，
 * 因此可以纯函数测试，也不会因为提示逻辑改动项目文件。
 *
 * @param {object} input
 * @param {object} input.state PROJECT_STATE
 * @param {object} input.ledger control/ledger.json
 * @param {Record<string, number>} input.contexts 分支键（`<module>/<branch>`）→ CONTEXT.md mtime（毫秒）
 * @param {number} [input.limit] 最多返回多少条
 * @returns {Array<{key:string, module:string, branch:string, path:string, newerAt:string, reason:string}>}
 */
export function computeContextStaleness(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const state = opts.state && typeof opts.state === 'object' ? opts.state : {}
  const contexts = opts.contexts && typeof opts.contexts === 'object' ? opts.contexts : {}
  const limit = Number.isFinite(Number(opts.limit)) && Number(opts.limit) > 0 ? Number(opts.limit) : 20

  const branches = Array.isArray(state.branches) ? state.branches : []
  const modules = Array.isArray(state.modules) ? state.modules : []
  const accepted = acceptedHandoffs(opts.ledger)

  /** 每条已验收成果的验收时间（毫秒）；没有 decided_at 的退回 0（不参与比较）。 */
  const decidedMs = (item) => {
    const raw = item && item.decided_at
    const ms = raw ? Date.parse(String(raw)) : NaN
    return Number.isFinite(ms) ? ms : 0
  }

  /** 某个主支/分支下最新的已验收时间与对应记录。 */
  const latestFor = (filter) => {
    let best = null
    for (const item of accepted) {
      if (!filter(item)) continue
      const ms = decidedMs(item)
      if (ms <= 0) continue
      if (!best || ms > best.ms) best = { ms, item }
    }
    return best
  }

  const notices = []
  for (const branch of branches) {
    if (!branch || !branch.id || !branch.module) continue
    const key = `${branch.module}/${branch.id}`
    const contextMs = Number(contexts[key])
    if (!Number.isFinite(contextMs) || contextMs <= 0) continue // 没有 CONTEXT.md 不判断

    const precedingModules = new Set(precedingModulesOf(state, branch.module).map((m) => m.id))
    const ancestors = new Set(ancestorChain(branches, branch.id).map((b) => b.id))

    // 上游集合：前序主支的全部成果 + 本主支其它分支成果 + 祖先链成果。
    const upstream = accepted.filter((item) => {
      const module = String((item && item.module) || '')
      const rib = String((item && item.branch) || '')
      if (!module || !rib) return false
      if (module !== branch.module && precedingModules.has(module)) return true
      if (module === branch.module && rib !== branch.id) return true
      if (module === branch.module && ancestors.has(rib)) return true
      return false
    })

    let newest = null
    for (const item of upstream) {
      const ms = decidedMs(item)
      if (ms <= 0) continue
      if (!newest || ms > newest.ms) newest = { ms, item }
    }
    if (!newest) continue
    if (newest.ms <= contextMs) continue // 上下文比上游新，不算过期

    notices.push({
      key,
      module: branch.module,
      branch: branch.id,
      path: `${branch.dir || `modules/${branch.module}/branches/${branch.id}`}/CONTEXT.md`,
      newerAt: new Date(newest.ms).toISOString(),
      reason: `上游成果 ${newest.item.module}/${newest.item.branch} v${newest.item.version} 于该时间被验收，晚于本节点上下文`,
    })
    if (notices.length >= limit) break
  }
  return notices
}

/** 前序主支（内部复用，避免外部依赖 stages）。 */
function precedingModulesOf(state, moduleId) {
  const modules = Array.isArray(state.modules) ? state.modules.filter((m) => m && m.id) : []
  const index = modules.findIndex((m) => m.id === moduleId)
  return index > 0 ? modules.slice(0, index) : []
}

/**
 * 解析节点键（与 README / 客户端约定一致）：
 *   - `goal`
 *   - `module:<主支>`
 *   - `branch:<主支>/<分支>`
 *   - `action:<入口>`（按钮自己的会话；谱系层不提供内容，只保证解析不报错）
 * @returns {{kind:'goal'|'module'|'branch'|'action', module:string, branch:string, action?:string}|null}
 */
export function parseNodeKey(key) {
  const text = typeof key === 'string' ? key.trim() : ''
  if (!text) return null
  if (text === 'goal') return { kind: 'goal', module: '', branch: '' }
  if (text.startsWith('action:')) {
    const action = text.slice('action:'.length).trim()
    return action ? { kind: 'action', module: '', branch: '', action } : null
  }
  if (text.startsWith('module:')) {
    const mod = text.slice('module:'.length).trim()
    return mod ? { kind: 'module', module: mod, branch: '' } : null
  }
  if (text.startsWith('branch:')) {
    const rest = text.slice('branch:'.length)
    const slash = rest.indexOf('/')
    if (slash <= 0) return null
    const mod = rest.slice(0, slash).trim()
    const rib = rest.slice(slash + 1).trim()
    return mod && rib ? { kind: 'branch', module: mod, branch: rib } : null
  }
  return null
}

/** 从 markdown 正文里取某节内的前若干行（`## N. 标题` 形式）。 */
function sectionLines(text, title, maxLines = 6) {
  const source = typeof text === 'string' ? text : ''
  if (!source || !title) return []
  const lines = source.split(/\r?\n/)
  const startIndex = lines.findIndex((line) => {
    const trimmed = line.trim()
    return trimmed.startsWith('##') && trimmed.includes(title)
  })
  if (startIndex < 0) return []
  const collected = []
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim()
    if (trimmed.startsWith('## ')) break
    if (!trimmed) {
      if (collected.length > 0) break
      continue
    }
    collected.push(trimmed.replace(/^[-*]\s*/, ''))
    if (collected.length >= maxLines) break
  }
  return collected
}

/** 单行压缩，用于把多行结果塞进摘要。 */
export function oneLine(text, max = 200) {
  const flat = String(text == null ? '' : text)
    .replace(/\s+/g, ' ')
    .trim()
  return flat.length > max ? `${flat.slice(0, Math.max(0, max - 1))}…` : flat
}

/**
 * 取某个文件的首段纯文本（用于把交接正文转成摘要）。
 * @param {(rel: string) => string} readText 注入的文件读取器
 */
export function summarizeHandoff(readText, relPath) {
  let text = ''
  try {
    text = typeof readText === 'function' ? readText(relPath) || '' : ''
  } catch {
    text = ''
  }
  if (!text) return { problem: '', result: '' }
  const problem = oneLine(sectionLines(text, HANDOFF_SECTION_PROBLEM, 2).join('；'), 160)
  const result = oneLine(sectionLines(text, HANDOFF_SECTION_RESULT, 3).join('；'), 220)
  return { problem, result }
}

/**
 * 只保留「已验收」的交接（最新版优先）。
 *
 * ACCEPTED 是唯一的稳定成果状态；PROVISIONAL/DRAFT 尚未经用户确认，
 * 不能当作下级可引用的递归成果（否则会把未拍板的结论当成事实传下去）。
 */
export function acceptedHandoffs(ledger) {
  const list = ledger && Array.isArray(ledger.handoffs) ? ledger.handoffs : []
  return list
    .filter((item) => item && item.status === 'ACCEPTED')
    .slice()
    .sort((a, b) => {
      const av = Number(a && a.version) || 0
      const bv = Number(b && b.version) || 0
      return bv - av
    })
}

/** 按 module/branch 归组已验收交接（同一 stream 只留最新版）。 */
export function groupAcceptedByBranch(ledger) {
  const grouped = new Map()
  for (const item of acceptedHandoffs(ledger)) {
    const module = String((item && item.module) || '')
    const branch = String((item && item.branch) || (item && item.stream) || '')
    if (!module || !branch) continue
    const key = `${module}/${branch}`
    if (grouped.has(key)) continue // 已按版本倒序，首条即最新
    grouped.set(key, {
      module,
      branch,
      stream: String((item && item.stream) || branch),
      version: Number(item && item.version) || 1,
      path: String((item && item.path) || ''),
      decidedAt: (item && item.decided_at) || null,
    })
  }
  return grouped
}

/**
 * 计算某个分支的祖先链（根 → 直接父）。
 * @param {Array} branches PROJECT_STATE.branches
 * @param {string} branchId 目标分支
 */
export function ancestorChain(branches, branchId) {
  const list = Array.isArray(branches) ? branches : []
  const chain = []
  const seen = new Set()
  let cursor = (list.find((b) => b && b.id === branchId) || {}).parent || ''
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor)
    const parent = list.find((b) => b && b.id === cursor)
    if (!parent) break
    chain.push(parent)
    cursor = parent.parent || ''
  }
  return chain.reverse()
}

/** 计算某主支在主线里的前序主支（顺序来自 spine，缺省退回 modules 顺序）。 */
export function precedingModules(stages, modules, moduleId) {
  const spineList = Array.isArray(stages) && stages.length > 0
    ? stages.map((s) => ({ id: String((s && (s.module || s.id)) || ''), name: (s && s.title) || '' }))
    : (Array.isArray(modules) ? modules : []).map((m) => ({
        id: String((m && m.id) || ''),
        name: (m && m.name) || '',
      }))
  const filtered = spineList.filter((item) => item.id)
  const index = filtered.findIndex((item) => item.id === moduleId)
  return index > 0 ? filtered.slice(0, index) : []
}

/**
 * 为一个分支节点组装递归谱系。
 *
 * @param {object} input
 * @param {{module:string, branch:string}} input.node
 * @param {object} input.state PROJECT_STATE
 * @param {object} input.ledger control/ledger.json
 * @param {Array} [input.stages] spine stages
 * @param {(rel:string)=>string} [input.readText] 读取交接正文
 * @param {number} [input.limit] 每级最多列出多少条
 */
export function buildBranchLineage(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const moduleId = String((opts.node && opts.node.module) || '')
  const branchId = String((opts.node && opts.node.branch) || '')
  const state = opts.state && typeof opts.state === 'object' ? opts.state : {}
  const limit = Number.isFinite(Number(opts.limit)) && Number(opts.limit) > 0 ? Number(opts.limit) : 12
  const readText = typeof opts.readText === 'function' ? opts.readText : () => ''

  const branches = Array.isArray(state.branches) ? state.branches : []
  const modules = Array.isArray(state.modules) ? state.modules : []
  const grouped = groupAcceptedByBranch(opts.ledger)

  const describe = (module, branch, extra) => {
    const hit = grouped.get(`${module}/${branch}`)
    if (!hit) return null
    const summary = summarizeHandoff(readText, hit.path)
    return {
      module,
      branch,
      stream: hit.stream,
      version: hit.version,
      path: hit.path,
      decidedAt: hit.decidedAt,
      problem: summary.problem,
      result: summary.result,
      ...(extra || {}),
    }
  }

  // ① 前序主支：该主支下所有已验收成果
  const preceding = precedingModules(opts.stages, modules, moduleId)
  const precedingResults = []
  for (const mod of preceding) {
    for (const branch of branches) {
      if (!branch || branch.module !== mod.id) continue
      const item = describe(mod.id, branch.id, { moduleName: mod.name || mod.id })
      if (item) precedingResults.push(item)
    }
  }

  // ② 本主支其它分支的已验收成果（不含本分支自己）
  const siblingResults = []
  for (const branch of branches) {
    if (!branch || branch.module !== moduleId || branch.id === branchId) continue
    const item = describe(moduleId, branch.id)
    if (item) siblingResults.push(item)
  }

  // ③ 祖先分支链（根 → 直接父）
  const ancestors = []
  for (const parent of ancestorChain(branches, branchId)) {
    const item = describe(parent.module || moduleId, parent.id, {
      name: parent.name || parent.id,
    })
    ancestors.push(
      item || {
        module: parent.module || moduleId,
        branch: parent.id,
        name: parent.name || parent.id,
        stream: '',
        version: 0,
        path: '',
        decidedAt: null,
        problem: '',
        result: '',
        pending: true,
      },
    )
  }

  // ④ 本节点自己的已验收成果
  const self = describe(moduleId, branchId, { self: true })

  const trim = (list) => list.slice(0, limit)
  return {
    node: { module: moduleId, branch: branchId },
    preceding: trim(precedingResults),
    siblings: trim(siblingResults),
    ancestors,
    self: self || null,
    counts: {
      preceding: precedingResults.length,
      siblings: siblingResults.length,
      ancestors: ancestors.length,
      hasSelf: Boolean(self),
    },
  }
}

/**
 * 把谱系压成可直接注入会话的递归上下文文本。
 *
 * 目的：让下级分支开工时就知道「上级做了什么、拿到什么结果」，
 * 而不是重新翻磁盘。文本本身有长度上限，细节仍以下游自己读文件为准。
 *
 * @param {object} lineage buildBranchLineage 的产物
 * @param {object} [options]
 * @param {number} [options.maxChars] 总长上限
 */
export function renderLineagePrompt(lineage, options = {}) {
  const data = lineage && typeof lineage === 'object' ? lineage : {}
  const maxChars = Number.isFinite(Number(options.maxChars)) ? Number(options.maxChars) : 4000
  const node = data.node || {}
  const label = (item) =>
    `${item.module}/${item.branch}${item.name && item.name !== item.branch ? `（${item.name}）` : ''} v${item.version || 1}`
  const detail = (item) => {
    const bits = []
    if (item.problem) bits.push(`  解决：${item.problem}`)
    if (item.result) bits.push(`  结果：${item.result}`)
    if (!bits.length) bits.push('  （已验收，正文见交接文件）')
    if (item.path) bits.push(`  交接：${item.path}`)
    return bits.join('\n')
  }

  const lines = [
    '【递归分支结果（逐级继承，只含已验收成果）】',
    `本节点：${node.module || '—'}/${node.branch || '—'}`,
    '',
  ]

  if (data.preceding && data.preceding.length > 0) {
    lines.push(`① 前序主支成果（${data.counts.preceding} 条）`)
    for (const item of data.preceding) lines.push(`- ${label(item)}\n${detail(item)}`)
  } else {
    lines.push('① 前序主支成果：（本主支是最早的主支，无前序）')
  }
  lines.push('')

  if (data.siblings && data.siblings.length > 0) {
    lines.push(`② 本主支其它分支成果（${data.counts.siblings} 条）`)
    for (const item of data.siblings) lines.push(`- ${label(item)}\n${detail(item)}`)
  } else {
    lines.push('② 本主支其它分支成果：（暂无）')
  }
  lines.push('')

  if (data.ancestors && data.ancestors.length > 0) {
    lines.push(`③ 祖先分支链（根 → 直接父，共 ${data.counts.ancestors} 级）`)
    for (const item of data.ancestors) {
      if (item.pending) lines.push(`- ${label(item)}\n  （尚无已验收成果）`)
      else lines.push(`- ${label(item)}\n${detail(item)}`)
    }
  } else {
    lines.push('③ 祖先分支链：（本分支直接从主支分出）')
  }
  lines.push('')

  if (data.self) {
    lines.push(`④ 本分支已有成果（v${data.self.version}）`)
    lines.push(detail(data.self))
  } else {
    lines.push('④ 本分支成果：（尚无已验收成果，本轮产出请按交接八节提交，由研究者确认）')
  }
  lines.push('')
  lines.push('请以上述逐级结果为基础继续推进；不要引用其它主支或旁系分支的未验收内容。')

  const text = lines.join('\n')
  return text.length > maxChars ? `${text.slice(0, Math.max(0, maxChars - 12))}\n…（已截断）` : text
}

/**
 * 研究目标节点的上下文：目标卡 + 全局已验收成果概览。
 *
 * 目标不是分支，所以不给它编造主支继承链；它需要的是「整个项目现在验证到哪」。
 */
export function buildGoalLineage(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const state = opts.state && typeof opts.state === 'object' ? opts.state : {}
  const goalCard = opts.goalCard && typeof opts.goalCard === 'object' ? opts.goalCard : {}
  const grouped = groupAcceptedByBranch(opts.ledger)
  const readText = typeof opts.readText === 'function' ? opts.readText : () => ''

  const accepted = []
  for (const hit of grouped.values()) {
    const summary = summarizeHandoff(readText, hit.path)
    accepted.push({
      module: hit.module,
      branch: hit.branch,
      version: hit.version,
      path: hit.path,
      problem: summary.problem,
      result: summary.result,
    })
  }

  const goal = oneLine(
    (state.project && state.project.goal) || goalCard.question || '',
    600,
  )
  return {
    goal,
    title: oneLine((state.project && state.project.title) || goalCard.title || '', 160),
    falsifier: oneLine(goalCard.falsifier || '', 400),
    hypotheses: oneLine(goalCard.hypotheses || '', 600),
    nextAction: oneLine(goalCard.nextAction || '', 300),
    accepted,
    counts: { accepted: accepted.length },
  }
}

/** 把目标谱系压成可注入文本。 */
export function renderGoalPrompt(lineage, options = {}) {
  const data = lineage && typeof lineage === 'object' ? lineage : {}
  const maxChars = Number.isFinite(Number(options.maxChars)) ? Number(options.maxChars) : 4000
  const lines = [
    '【研究目标与全局成果（只含已验收）】',
    data.title ? `项目：${data.title}` : '',
    data.goal ? `研究目标：${data.goal}` : '研究目标：（尚未填写，请先在目标卡里收敛）',
    data.hypotheses ? `竞争性解释：${data.hypotheses}` : '',
    data.falsifier ? `推翻条件：${data.falsifier}` : '推翻条件：（缺失，必须补）',
    '',
  ].filter((line) => line !== '')

  if (data.accepted && data.accepted.length > 0) {
    lines.push(`已验收成果（${data.counts.accepted} 条，按分支）`)
    for (const item of data.accepted) {
      lines.push(`- ${item.module}/${item.branch} v${item.version}`)
      if (item.result) lines.push(`  结果：${item.result}`)
      if (item.path) lines.push(`  交接：${item.path}`)
    }
  } else {
    lines.push('已验收成果：（尚无，项目还在起步）')
  }
  lines.push('')
  lines.push('请围绕上述目标与已验证成果讨论下一步；不要把未验收的草案当作既成事实。')
  const text = lines.join('\n')
  return text.length > maxChars ? `${text.slice(0, Math.max(0, maxChars - 12))}\n…（已截断）` : text
}