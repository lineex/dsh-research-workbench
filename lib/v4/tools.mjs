/**
 * v4 自动驾驶 — Agent 工具层。
 *
 * 把 engine 的函数暴露成模型可调用的工具，让 AI 自己推进流程，用户只给想法/任务、
 * 只看结果。工具与 HTTP 层调用同一组 engine 函数，行为完全一致。
 *
 * 输出一律限长：单次工具结果不超过 ~4000 字符，避免一次调用撑爆上下文。
 * 每个工具都在 `execute` 里捕获 RdError 并转成 `{ ok:false, code, message }`，
 * 让模型能自己纠错，而不是整轮失败。
 */

import fs from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import * as engine from './engine.mjs'
import * as goalZotero from './goal-zotero.mjs'

let configuredProjectRoot = () => ''

/** 将工作台当前选中的项目根交给工具层；每次调用时重新读取，避免切换项目后使用旧值。 */
export function setProjectRootResolver(resolver) {
  configuredProjectRoot = typeof resolver === 'function' ? resolver : () => ''
}

/** 若会话 cwd 位于 research-dag 项目中，返回最近的项目根；否则返回空。 */
function projectRootFromCwd(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim()) return ''
  let candidate
  try {
    candidate = resolve(cwd.trim())
  } catch {
    return ''
  }
  while (true) {
    try {
      if (fs.statSync(join(candidate, 'control', 'ledger.json')).isFile()) return candidate
    } catch {
      /* keep walking toward the filesystem root */
    }
    const parent = dirname(candidate)
    if (parent === candidate) return ''
    candidate = parent
  }
}

/** 项目根优先级：显式参数 → 会话所在项目 → 工作台当前项目 → 会话 cwd。 */
function rootOf(args, exec) {
  if (typeof args?.root === 'string' && args.root.trim()) return args.root.trim()
  let cwd = ''
  try {
    const value = exec?.agent?.session?.header?.cwd
    if (typeof value === 'string' && value.trim()) cwd = value.trim()
  } catch {
    /* ignore */
  }
  const sessionProject = projectRootFromCwd(cwd)
  if (sessionProject) return sessionProject
  try {
    const configured = configuredProjectRoot()
    if (typeof configured === 'string' && configured.trim()) return configured.trim()
  } catch {
    /* A broken optional resolver must not prevent use from an explicit project cwd. */
  }
  return cwd
}

/** 统一错误出口：返回结构化失败，而不是抛异常打断整轮。 */
async function guarded(fn) {
  try {
    return await fn()
  } catch (error) {
    if (error && error.name === 'RdError') {
      return { ok: false, code: error.code, message: error.message, hint: error.hint || '' }
    }
    return { ok: false, code: 'E_INTERNAL', message: String((error && error.message) || error).slice(0, 400) }
  }
}

/** 结构化输出 + 文本渲染（与 dsh-science 的 makeTool 同形，已验证可加载）。 */
function makeTool({ name, description, parameters, execute, presentTitle, outputSchema }) {
  const structured = outputSchema !== null
  return {
    name,
    description,
    parameters,
    output: {
      schema: outputSchema ?? { type: 'string' },
      render: (_args, value) => [
        {
          type: 'text',
          text: structured ? engine.clip(JSON.stringify(value, null, 2), engine.budget.TOOL_BUDGET) : engine.clip(String(value), engine.budget.TOOL_BUDGET),
        },
      ],
    },
    async execute(args, exec) {
      return execute(args || {}, exec || {})
    },
    presentCall: (args) => ({ card: 'generic', title: presentTitle, kind: 'other', rawInput: args }),
  }
}

/**
 * 注册四个 v4 工具。返回注册数（供 verify 与 /health 上报）。
 * ctx 需已提供 `tools` 服务；调用方负责确保。
 */
export function registerTools(ctx) {
  if (!ctx || !ctx.tools || typeof ctx.tools.register !== 'function') return 0
  let count = 0
  const add = (tool) => {
    ctx.tools.register(tool)
    count += 1
  }

  add(
    makeTool({
      name: 'rdw_project',
      description:
        '研究项目工作台：读项目当前状态或设定研究目标。开工前先调 action=summary 拿到限长摘要（目标、主支推进、待确认、阻塞、下一步），不要靠翻对话历史。action=feed 读三页签原始数据（想法/任务/结果）；action=goal 写研究目标。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', description: '研究项目根目录（可省略；默认优先当前会话所属项目，再用工作台已选项目）' },
          action: { type: 'string', enum: ['summary', 'feed', 'goal'], description: 'summary 读摘要 / feed 读三页签数据 / goal 写研究目标' },
          goal: { type: 'string', description: 'action=goal 时必填：研究总目标（≤2000 字）' },
          title: { type: 'string', description: 'action=goal 时可选：同时更新项目标题' },
        },
        required: ['action'],
      },
      presentTitle: '研究项目',
      async execute(args, exec) {
        return guarded(async () => {
          const root = rootOf(args, exec)
          if (args.action === 'goal') return engine.writeGoal({ root, goal: args.goal, title: args.title })
          if (args.action === 'feed') return { ok: true, feed: await engine.readFeed({ root }) }
          return engine.readSummary({ root })
        })
      },
    }),
  )

  add(
    makeTool({
      name: 'rdw_task',
      description:
        '研究项目工作台：推进任务。action=plan 按研究目标落盘主支与初始分支；action=branch 在某主支下幂等新建探索分支；action=directive 给分支写任务简报；action=prompt 取一段可直接下发给分支会话的开工提示；action=submit 填好并提交交接（提交后进入待确认，等用户点满意）。执行分支计算请用 run_branch 或子代理。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', description: '研究项目根目录（可省略；默认优先当前会话所属项目，再用工作台已选项目）' },
          action: { type: 'string', enum: ['plan', 'branch', 'directive', 'prompt', 'submit'], description: 'plan/branch/directive/prompt/submit' },
          modules: {
            type: 'array',
            description: 'action=plan：主支列表，每项 { name, objective, branch: { name, task } }',
            items: {
              type: 'object',
              additionalProperties: true,
              properties: {
                name: { type: 'string', description: '主支名称（如「统计分析」）' },
                objective: { type: 'string', description: '主支目标与产出（≤1200 字）' },
                branch: {
                  type: 'object',
                  additionalProperties: true,
                  properties: {
                    name: { type: 'string', description: '初始分支名称' },
                    task: { type: 'string', description: '初始分支任务（≤2000 字）' },
                  },
                },
              },
            },
          },
          module: { type: 'string', description: '主支 id（如 M40）' },
          branch: { type: 'string', description: '分支 id（如 B40-01）' },
          name: { type: 'string', description: 'action=branch：分支名称（同名复用，不重复建）' },
          task: { type: 'string', description: 'action=directive/branch/prompt：任务内容' },
          from: { type: 'string', description: 'action=branch：从某已有分支分叉（分支 id）' },
          stream: { type: 'string', description: 'action=submit：交接 stream 名（小写字母数字与 -）' },
          sections: {
            type: 'object',
            additionalProperties: true,
            description:
              'action=submit：交接八个规范小节。必填 problem/inputs/outputs/keyResults/limitations/decision，可选 suggestions；文件清单自动从分支 outputs/ 收集。',
            properties: {
              problem: { type: 'string', description: '1. 本分支解决的问题' },
              inputs: { type: 'string', description: '2. 输入' },
              outputs: { type: 'string', description: '3. 输出' },
              keyResults: { type: 'string', description: '4. 关键结果' },
              suggestions: { type: 'string', description: '5. 修改建议' },
              limitations: { type: 'string', description: '6. 限制' },
              decision: { type: 'string', description: '7. 主项目需要做的决定' },
            },
          },
          files: {
            type: 'array',
            description: 'action=submit：显式文件清单（省略则自动收集分支 outputs/）',
            items: { type: 'string' },
          },
          baseline: { type: 'string', description: 'action=submit：本分支依赖的上游结果（如「cohort-definition v2」）' },
        },
        required: ['action'],
      },
      presentTitle: '推进任务',
      async execute(args, exec) {
        return guarded(async () => {
          const root = rootOf(args, exec)
          switch (args.action) {
            case 'plan':
              return engine.planMainline({ root, modules: args.modules })
            case 'branch':
              return engine.ensureBranch({ root, module: args.module, name: args.name, task: args.task, from: args.from })
            case 'directive':
              return engine.recordDirective({ root, module: args.module, branch: args.branch, task: args.task })
            case 'prompt':
              return engine.buildBranchPrompt({ root, module: args.module, branch: args.branch, task: args.task })
            case 'submit':
              return engine.submitHandoff({
                root,
                module: args.module,
                branch: args.branch,
                stream: args.stream,
                sections: args.sections,
                files: args.files,
                baseline: args.baseline,
              })
            default:
              return { ok: false, code: 'E_PARAM', message: `未知 action：${args.action}` }
          }
        })
      },
    }),
  )

  add(
    makeTool({
      name: 'rdw_result',
      description:
        '研究项目工作台：处理结果的最终状态。action=pending 列出等待用户确认的结果与可读要点；action=detail 读某个交接的要点（限长）；action=confirm 把结果回连主线；action=reject 驳回并记录原因。注意：confirm/reject 代表用户本人的判断，只能在用户明确说了「满意/可以/驳回」之后调用，不要自行代替用户决定。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', description: '研究项目根目录（可省略；默认优先当前会话所属项目，再用工作台已选项目）' },
          action: { type: 'string', enum: ['pending', 'detail', 'confirm', 'reject'], description: 'pending/detail/confirm/reject' },
          handoff: { type: 'string', description: '交接文件相对路径（modules/<模块>/handoffs/HANDOFF-*.md）' },
          reason: { type: 'string', description: 'confirm/reject 的理由（reject 必填）' },
        },
        required: ['action'],
      },
      presentTitle: '结果确认',
      async execute(args, exec) {
        return guarded(async () => {
          const root = rootOf(args, exec)
          switch (args.action) {
            case 'pending':
              return engine.listPending({ root })
            case 'detail':
              return engine.readHandoffDetail({ root, path: args.handoff })
            case 'confirm':
              return engine.acceptAndGraft({ root, handoff: args.handoff, reason: args.reason })
            case 'reject':
              return engine.rejectHandoff({ root, handoff: args.handoff, reason: args.reason })
            default:
              return { ok: false, code: 'E_PARAM', message: `未知 action：${args.action}` }
          }
        })
      },
    }),
  )

  add(
    makeTool({
      name: 'rdw_idea',
      description:
        '研究项目工作台：记录或读取用户的想法。用户在对话里随口提的想法，用 action=add 追加到项目 control/IDEAS.md，之后任何会话都能读到，不会随对话丢失。action=list 读最近想法。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', description: '研究项目根目录（可省略；默认优先当前会话所属项目，再用工作台已选项目）' },
          action: { type: 'string', enum: ['add', 'list'], description: 'add 记一条 / list 读最近' },
          text: { type: 'string', description: 'action=add：想法正文（≤4000 字）' },
          tag: { type: 'string', description: 'action=add：可选标签（字母数字与 . _ -，≤40）' },
        },
        required: ['action'],
      },
      presentTitle: '记想法',
      async execute(args, exec) {
        return guarded(async () => {
          const root = rootOf(args, exec)
          if (args.action === 'list') return { ok: true, ...engine.listIdeas({ root }) }
          return engine.writeIdea({ root, text: args.text, tag: args.tag })
        })
      },
    }),
  )

  add(
    makeTool({
      name: 'rdw_goal',
      description:
        '研究项目工作台：好问题卡与八层假设审计（立项前的证伪性审查）。action=read 读当前卡与八层答案（含哪些字段还空着）；action=write 写入/更新卡的字段与框架层答案，并自动把「问题 + 推翻条件」压成一句写回项目 goal。立项或改题时先做这一步：一个不能被观测推翻的题不值得开工。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', description: '研究项目根目录（可省略；默认优先当前会话所属项目，再用工作台已选项目）' },
          action: { type: 'string', enum: ['read', 'write'], description: 'read 读卡 / write 写卡' },
          card: {
            type: 'object',
            additionalProperties: true,
            description:
              'action=write：卡的字段（部分更新，未给的保持原值）。title/question/whyMatters/assumptionChallenged/hypotheses/discriminatingTest/falsifier/pilot/resources/reviewerRisk/nextAction。hypotheses 建议写至少两条竞争性解释；falsifier 必须写什么观测会推翻它。',
            properties: {
              title: { type: 'string', description: '课题标题' },
              question: { type: 'string', description: '要回答的研究问题' },
              whyMatters: { type: 'string', description: '为什么重要' },
              assumptionChallenged: { type: 'string', description: '挑战了什么默认假设' },
              hypotheses: { type: 'string', description: '竞争性解释（至少两条）' },
              discriminatingTest: { type: 'string', description: '能区分这些解释的检验' },
              falsifier: { type: 'string', description: '什么观测会推翻当前假设' },
              pilot: { type: 'string', description: '先导验证方式' },
              resources: { type: 'string', description: '所需数据与资源' },
              reviewerRisk: { type: 'string', description: '审稿人最可能质疑什么' },
              nextAction: { type: 'string', description: '下一步动作' },
            },
          },
          layers: {
            type: 'array',
            description: 'action=write：八层框架答案 [{id:"-3..5", answer:"..."}]；id 见 action=read 返回的 layers',
            items: {
              type: 'object',
              additionalProperties: true,
              properties: {
                id: { type: 'string', description: '层 id：-3 到 5' },
                answer: { type: 'string', description: '该层的回答' },
              },
            },
          },
        },
        required: ['action'],
      },
      presentTitle: '好问题卡',
      async execute(args, exec) {
        return guarded(async () => {
          const root = rootOf(args, exec)
          if (args.action === 'read') return goalZotero.readGoalCard({ root })
          if (args.action === 'write') {
            return goalZotero.writeGoalCard({ root, card: args.card || {}, layers: args.layers || [] })
          }
          return { ok: false, code: 'E_PARAM', message: `未知 action：${args.action}` }
        })
      },
    }),
  )

  add(
    makeTool({
      name: 'rdw_lit',
      description:
        '研究项目工作台：本地 Zotero 文献库（只读直通，不联网）。action=search 按关键词搜题录；action=collections 列合集；action=mount 把条目/合集挂到某分支（分支开工时就能引用真实文献）；action=mounted 看分支已挂什么；action=remove 移除。写文献本身请在 Zotero 里做，这里只建立引用。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', description: '研究项目根目录（可省略；默认优先当前会话所属项目，再用工作台已选项目）' },
          action: { type: 'string', enum: ['search', 'collections', 'mount', 'mounted', 'remove'], description: 'search/collections/mount/mounted/remove' },
          query: { type: 'string', description: 'action=search：关键词（题名/作者/年份等）' },
          limit: { type: 'number', description: 'action=search：返回条数（1–30，默认 10）' },
          module: { type: 'string', description: '主支 id（如 M40）' },
          branch: { type: 'string', description: '分支 id（如 B40-01）' },
          itemKeys: { type: 'array', items: { type: 'string' }, description: 'Zotero 条目 key（8 位大写字母数字）' },
          collectionKey: { type: 'string', description: 'Zotero 合集 key（8 位）' },
        },
        required: ['action'],
      },
      presentTitle: '本地文献',
      async execute(args, exec) {
        return guarded(async () => {
          const root = rootOf(args, exec)
          switch (args.action) {
            case 'search':
              return goalZotero.searchZotero({ root, query: args.query, limit: args.limit })
            case 'collections':
              return goalZotero.listZoteroCollections({ root })
            case 'mount':
              return goalZotero.mountZotero({
                root,
                module: args.module,
                branch: args.branch,
                itemKeys: args.itemKeys || [],
                collectionKey: args.collectionKey || '',
                remove: false,
              })
            case 'remove':
              return goalZotero.mountZotero({
                root,
                module: args.module,
                branch: args.branch,
                itemKeys: args.itemKeys || [],
                collectionKey: args.collectionKey || '',
                remove: true,
              })
            case 'mounted':
              return goalZotero.readMounted({ root, module: args.module, branch: args.branch })
            default:
              return { ok: false, code: 'E_PARAM', message: `未知 action：${args.action}` }
          }
        })
      },
    }),
  )

  /**
   * 科研证据链三件套：运行记录 / 结果登记 / 门禁检查。
   *
   * 为什么要做成工具：证据链只有在 AI 每一步都顺手记下来时才成立。
   * 靠人手动调 HTTP 一定会漏，漏一次就等于没有追溯。
   */
  add(
    makeTool({
      name: 'rdw_run',
      description:
        '研究项目工作台：记录一次分析运行（run manifest）。action=record 记录命令、输入、代码、产物与环境，自动计算 SHA-256；action=list 列出运行；action=read 回放单条。报告任何数字前先确认它来自哪个 run，不要凭记忆或文档转述。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', description: '研究项目根目录（可省略；默认当前项目）' },
          action: { type: 'string', enum: ['record', 'list', 'read'], description: 'record 记录 / list 列出 / read 回放' },
          module: { type: 'string', description: '主支 id（如 M40）' },
          branch: { type: 'string', description: '分支 id（如 B40-01）' },
          kind: { type: 'string', description: '运行类型：cohort / analysis / table / figure / sensitivity' },
          command: { type: 'string', description: '实际执行的命令（可复制复现）' },
          inputs: { type: 'array', items: { type: 'string' }, description: '输入文件相对路径列表' },
          code: { type: 'array', items: { type: 'string' }, description: '代码/脚本相对路径列表' },
          outputs: { type: 'array', items: { type: 'string' }, description: '产物相对路径列表' },
          env: { type: 'object', additionalProperties: true, description: '环境，如 { R: "4.4.1", package: "..." }' },
          params: { type: 'object', additionalProperties: true, description: '参数，如 { model: "iptw", weights: "trunc0.01" }' },
          note: { type: 'string', description: '备注（限制、异常）' },
          id: { type: 'string', description: 'action=read：run id' },
          limit: { type: 'number', description: 'action=list：返回条数' },
        },
        required: ['action'],
      },
      presentTitle: '运行记录',
      async execute(args, exec) {
        return guarded(async () => {
          const root = rootOf(args, exec)
          if (args.action === 'list') return engine.listRuns({ root, limit: args.limit })
          if (args.action === 'read') return engine.readRun({ root, id: args.id })
          return engine.createRun({
            root,
            module: args.module,
            branch: args.branch,
            kind: args.kind,
            command: args.command,
            inputs: args.inputs,
            code: args.code,
            outputs: args.outputs,
            env: args.env,
            params: args.params,
            note: args.note,
          })
        })
      },
    }),
  )

  add(
    makeTool({
      name: 'rdw_registry',
      description:
        '研究项目工作台：结果登记。action=register 登记一个结果（绑定 run、队列版本与证据等级）；action=list 列出当前有效结果。没有关联 run 时证据等级只能是 documented，不能声称已计算。同一 stream 的新结果会自动取代旧结果。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', description: '研究项目根目录（可省略；默认当前项目）' },
          action: { type: 'string', enum: ['register', 'list'], description: 'register 登记 / list 列出' },
          module: { type: 'string', description: '主支 id' },
          branch: { type: 'string', description: '分支 id' },
          stream: { type: 'string', description: '结果流（同流新结果取代旧结果）' },
          label: { type: 'string', description: '这个数字代表什么（必填）' },
          value: { type: 'string', description: '数值或简短结论' },
          unit: { type: 'string', description: '单位（如 days、OR）' },
          runId: { type: 'string', description: '关联的 run id（有它才允许 computed）' },
          evidenceLevel: { type: 'string', enum: ['documented', 'computed', 'independently_checked'], description: '证据等级' },
          cohortVersion: { type: 'string', description: '结果所基于的队列版本' },
          all: { type: 'boolean', description: 'action=list：是否包含历史（含已被取代）' },
        },
        required: ['action'],
      },
      presentTitle: '结果登记',
      async execute(args, exec) {
        return guarded(async () => {
          const root = rootOf(args, exec)
          if (args.action === 'list') return engine.listResults({ root, all: args.all === true })
          return engine.registerResult({
            root,
            module: args.module,
            branch: args.branch,
            stream: args.stream,
            label: args.label,
            value: args.value,
            unit: args.unit,
            runId: args.runId,
            evidenceLevel: args.evidenceLevel,
            cohortVersion: args.cohortVersion,
          })
        })
      },
    }),
  )

  add(
    makeTool({
      name: 'rdw_gate',
      description:
        '研究项目工作台：科研门禁检查（只读）。返回分析可复现、队列闭合、确认有效性三道门禁的结论与理由。not_checked 表示证据不足，不是通过；有 fail 时禁止发布。它不修改任何数据，也不代替研究者判断。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', description: '研究项目根目录（可省略；默认当前项目）' },
          action: {
            type: 'string',
            enum: ['check', 'exceptions', 'record-exception'],
            description: 'check 跑门禁（默认）/ exceptions 列出例外 / record-exception 申请例外',
          },
          gate: { type: 'string', description: 'record-exception：门禁 id（如 analysis-reproducibility）' },
          scope: { type: 'string', description: 'record-exception：适用范围' },
          release: { type: 'string', description: 'record-exception：适用发布包' },
          reason: { type: 'string', description: 'record-exception：为什么需要例外' },
          impact: { type: 'string', description: 'record-exception：例外带来的影响' },
          mitigation: { type: 'string', description: 'record-exception：缓解措施' },
          deadline: { type: 'string', description: 'record-exception：截止条件或日期（必填，永久豁免不允许）' },
          approver: { type: 'string', description: 'record-exception：批准人（必填）' },
        },
        required: [],
      },
      presentTitle: '门禁检查',
      async execute(args, exec) {
        return guarded(async () => {
          const root = rootOf(args, exec)
          if (args.action === 'exceptions') return engine.listGateExceptions({ root })
          if (args.action === 'record-exception') {
            return engine.createGateException({
              root,
              gate: args.gate,
              scope: args.scope,
              release: args.release,
              reason: args.reason,
              impact: args.impact,
              mitigation: args.mitigation,
              deadline: args.deadline,
              approver: args.approver,
            })
          }
          return engine.runEvidenceGates({ root })
        })
      },
    }),
  )

  return count
}

/** 供 verify / /health 使用的工具名清单（顺序稳定）。 */
export const TOOL_NAMES = ['rdw_project', 'rdw_task', 'rdw_result', 'rdw_idea', 'rdw_goal', 'rdw_lit', 'rdw_run', 'rdw_registry', 'rdw_gate']