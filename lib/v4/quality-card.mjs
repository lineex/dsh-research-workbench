/**
 * 交接质量卡（参考 Sage-Med-Harness 的六维质量评估）。
 *
 * 为什么需要：
 *   工作台把「结果满意才回连」交给研究者判断，但判断需要**可核验的依据**。
 *   现在研究者只能看正文，容易漏掉「没写限制」「文件没哈希」「没记基线」这类问题。
 *   质量卡把可机械检查的部分算出来，每条给理由和证据位置，辅助人做决定。
 *
 * 三条边界（与 superagent 的诚实原则一致）：
 *   1. **只做确定性检查**，不调模型、不做语义判断；检查不了就说「未检查」，
 *      绝不写成「通过」。
 *   2. **不阻断**：质量卡是参考，不是门禁；是否回连仍由研究者决定。
 *   3. **纯函数**：输入是已经读好的数据，输出可序列化，便于测试与回放。
 */

/** 维度定义（顺序即展示顺序）。 */
export const DIMENSIONS = Object.freeze([
  { id: 'evidence', label: '证据可核验' },
  { id: 'documentation', label: '文档完备' },
  { id: 'reproducibility', label: '可复现' },
  { id: 'risk', label: '风险披露' },
  { id: 'decision', label: '决策清晰' },
  { id: 'traceability', label: '可追溯' },
])

export const STATUS_PASS = 'pass'
export const STATUS_WARN = 'warn'
export const STATUS_FAIL = 'fail'

const PLACEHOLDERS = new Set(['（无）', '(无)', '无', '—', '-', 'N/A', 'n/a', '待补充'])

/** 去空白后判断是否只是占位符。 */
function meaningful(text) {
  const value = String(text == null ? '' : text).trim()
  if (!value) return false
  return !PLACEHOLDERS.has(value)
}

/** 从 markdown 第 8 节表格里抽取文件行。 */
export function parseFileRows(text) {
  const rows = []
  const source = String(text || '')
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('|')) continue
    // 跳过表头与分隔行
    if (/^\|\s*文件\s*\|/.test(trimmed)) continue
    if (/^\|\s*-{2,}/.test(trimmed)) continue
    const cells = trimmed.split('|').slice(1, -1).map((cell) => cell.trim())
    if (cells.length < 2) continue
    const path = cells[0]
    const sha = cells[1]
    if (!path || path === '-') continue
    rows.push({ path, sha256: sha && sha !== '-' ? sha : '', note: cells[2] || '' })
  }
  return rows
}

/**
 * 生成质量卡。
 *
 * @param {object} input
 * @param {Record<string,string>} input.sections 小节标题 → 正文（可用短标题或完整标题）
 * @param {Array<{path:string, sha256?:string}>} [input.files] 文件清单
 * @param {string} [input.path] 交接相对路径
 * @param {number|string} [input.version] 版本号
 * @param {string} [input.stream] stream 名
 * @param {string} [input.baseline] 依赖的上游基线
 */
export function buildQualityCard(input) {
  const opts = input && typeof input === 'object' ? input : {}
  const sections = opts.sections && typeof opts.sections === 'object' ? opts.sections : {}
  const files = Array.isArray(opts.files) ? opts.files.filter((item) => item && item.path) : []

  const section = (...keys) => {
    for (const key of keys) {
      if (typeof sections[key] === 'string') return sections[key]
    }
    // 允许传完整标题（含编号）
    for (const [title, body] of Object.entries(sections)) {
      if (keys.some((key) => title.includes(key))) return String(body || '')
    }
    return ''
  }

  const dimensions = []

  // ① 证据可核验：文件清单非空，且有哈希
  const hashed = files.filter((file) => typeof file.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(file.sha256))
  if (files.length === 0) {
    dimensions.push({
      id: 'evidence',
      label: '证据可核验',
      status: STATUS_FAIL,
      reason: '没有产出文件：结果无法被他人核验',
      evidence: '第 8 节文件清单为空',
    })
  } else if (hashed.length < files.length) {
    dimensions.push({
      id: 'evidence',
      label: '证据可核验',
      status: STATUS_WARN,
      reason: `${files.length - hashed.length} 个文件缺少 SHA-256`,
      evidence: `第 8 节：${files.map((file) => file.path).slice(0, 3).join('、')}`,
    })
  } else {
    dimensions.push({
      id: 'evidence',
      label: '证据可核验',
      status: STATUS_PASS,
      reason: `${files.length} 个文件均带 SHA-256`,
      evidence: files.map((file) => file.path).slice(0, 3).join('、'),
    })
  }

  // ② 文档完备：七个小节都要有实质内容
  const required = {
    problem: ['1. 本分支解决的问题', '本分支解决的问题'],
    inputs: ['2. 输入', '输入'],
    outputs: ['3. 输出', '输出'],
    keyResults: ['4. 关键结果', '关键结果'],
    limitations: ['6. 限制', '限制'],
    decision: ['7. 主项目需要做的决定', '主项目需要做的决定'],
  }
  const missing = Object.entries(required)
    .filter(([, keys]) => !meaningful(section(...keys)))
    .map(([name]) => name)
  dimensions.push({
    id: 'documentation',
    label: '文档完备',
    status: missing.length === 0 ? STATUS_PASS : missing.length <= 2 ? STATUS_WARN : STATUS_FAIL,
    reason: missing.length === 0 ? '必填小节都有实质内容' : `缺少实质内容：${missing.join('、')}`,
    evidence: '交接正文各小节',
  })

  // ③ 可复现：要有基线，或输入里指到具体文件/版本
  const baseline = String(opts.baseline || '').trim()
  const inputs = section('2. 输入', '输入')
  const hasBaseline = meaningful(baseline)
  const inputMentionsArtifact = /\b[\w./-]+\.(csv|tsv|xlsx?|json|md|r|py|do|sas|sav|dta)\b/i.test(inputs) || /\bv\d+\b/.test(inputs)
  dimensions.push({
    id: 'reproducibility',
    label: '可复现',
    status: hasBaseline && inputMentionsArtifact ? STATUS_PASS : hasBaseline || inputMentionsArtifact ? STATUS_WARN : STATUS_FAIL,
    reason: hasBaseline
      ? inputMentionsArtifact
        ? `基线 ${baseline.slice(0, 60)}，输入可定位`
        : '有基线声明，但输入未指向具体文件或版本'
      : inputMentionsArtifact
        ? '输入可定位，但未声明基线（上游版本）'
        : '既没有基线声明，输入也看不出具体来源',
    evidence: `基线：${hasBaseline ? baseline.slice(0, 80) : '（空）'}`,
  })

  // ④ 风险披露：限制小节要有内容且不是一句话敷衍
  const limitations = section('6. 限制', '限制').trim()
  const limitationLength = limitations.replace(/\s+/g, '').length
  dimensions.push({
    id: 'risk',
    label: '风险披露',
    status: !meaningful(limitations) ? STATUS_FAIL : limitationLength < 20 ? STATUS_WARN : STATUS_PASS,
    reason: !meaningful(limitations)
      ? '没有写限制，等于宣称结果无条件成立'
      : limitationLength < 20
        ? '限制过短，建议写明适用边界与已知风险'
        : '已写明限制',
    evidence: limitations ? limitations.slice(0, 80) : '第 6 节为空',
  })

  // ⑤ 决策清晰：主项目要做的决定必须具体
  const decision = section('7. 主项目需要做的决定', '主项目需要做的决定').trim()
  const decisionLength = decision.replace(/\s+/g, '').length
  dimensions.push({
    id: 'decision',
    label: '决策清晰',
    status: !meaningful(decision) ? STATUS_FAIL : decisionLength < 10 ? STATUS_WARN : STATUS_PASS,
    reason: !meaningful(decision) ? '没写需要主项目决定什么' : decisionLength < 10 ? '决定写得过于笼统' : '已写明待决定事项',
    evidence: decision ? decision.slice(0, 80) : '第 7 节为空',
  })

  // ⑥ 可追溯：路径/版本/stream 是否齐全
  const pathOk = /^modules\/[^/]+\/handoffs\/HANDOFF-.+\.md$/.test(String(opts.path || ''))
  const versionOk = Number(opts.version) >= 1
  const streamOk = typeof opts.stream === 'string' && opts.stream.trim().length > 0
  const traceScore = [pathOk, versionOk, streamOk].filter(Boolean).length
  dimensions.push({
    id: 'traceability',
    label: '可追溯',
    status: traceScore === 3 ? STATUS_PASS : traceScore === 2 ? STATUS_WARN : STATUS_FAIL,
    reason:
      traceScore === 3
        ? `路径/版本 v${opts.version}/stream 齐全`
        : `缺少：${[!pathOk && '合法路径', !versionOk && '版本号', !streamOk && 'stream'].filter(Boolean).join('、')}`,
    evidence: String(opts.path || '（无路径）'),
  })

  const failed = dimensions.filter((d) => d.status === STATUS_FAIL).length
  const warned = dimensions.filter((d) => d.status === STATUS_WARN).length
  const level = failed > 0 ? 'insufficient' : warned > 0 ? 'attention' : 'ready'

  return {
    level,
    summary:
      level === 'ready'
        ? '六项检查均通过，可进入人工确认'
        : level === 'attention'
          ? `${warned} 项需要留意，请结合正文判断`
          : `${failed} 项不通过，建议先补齐再确认`,
    dimensions,
    counts: { pass: dimensions.length - failed - warned, warn: warned, fail: failed },
  }
}