#!/usr/bin/env node
/**
 * v4 自动驾驶验收门禁。
 *
 * 不启动 DSH：直接 import lib/v4/*，用 mock ctx / mock req-res 覆盖：
 *   A. engine 读：summary 限长、feed 结构、pending
 *   B. engine 写：goal / idea / plan / branch（幂等）/ directive / submit / confirm / reject
 *   C. 工具层：4 个工具注册、参数校验、失败结构化（不抛异常）、结果限长
 *   D. 提示段：注册名/order/文本要点、缺服务时降级不抛
 *   E. HTTP 层：/v4/health、summary、feed、idea、confirm、run-branch 降级
 *   F. 硬约束：confirm 只能由用户触发（提示段文本 + 工具描述都写明了）
 *
 * 用法：node verify/verify-v4.mjs
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import * as engine from '../lib/v4/engine.mjs'
import { TOOL_NAMES, registerTools, setProjectRootResolver } from '../lib/v4/tools.mjs'
import { PROMPT_TEXT, SECTION_NAME, registerPrompt } from '../lib/v4/prompt.mjs'
import { handleV4, capability } from '../lib/v4/http.mjs'
import { canRunInSession, cancelRun, clearRuns, recordCapability, viewRun } from '../lib/v4/sessions.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BUNDLE = path.resolve(HERE, '..')
const KIT = fs.existsSync(path.join(BUNDLE, 'kit')) ? path.join(BUNDLE, 'kit') : path.resolve(BUNDLE, '..')
const EXAMPLE = path.join(KIT, 'examples', 'early-phosphate')

const failures = []
let okCount = 0
const ok = (message) => {
  okCount += 1
  console.log(`  OK   ${message}`)
}
const bad = (message) => {
  failures.push(message)
  console.log(`  FAIL ${message}`)
}
const check = (condition, okMessage, badMessage) => {
  if (condition) ok(okMessage)
  else bad(badMessage)
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rdw-v4-verify-'))
const ROOT = path.join(TMP, 'project')

/** 每个用例新建一份项目副本，避免互相污染。 */
function freshProject(label) {
  const dir = path.join(TMP, label)
  fs.cpSync(EXAMPLE, dir, { recursive: true })
  return dir
}

/* ---------------------------------------------------------------- A. 读 */

console.log('\n== A. engine 读路径 ==')
fs.cpSync(EXAMPLE, ROOT, { recursive: true })

const summary = await engine.readSummary({ root: ROOT, budget: 1200 })
check(summary.ok !== false && typeof summary.text === 'string', 'summary 返回文本', 'summary 未返回文本')
check(summary.text.length <= 1200, `summary 遵守 budget（${summary.text.length} ≤ 1200）`, `summary 超限：${summary.text.length}`)
check(summary.counts.modules === 6, 'summary 统计主支 6 个', `summary 主支数错误：${summary.counts.modules}`)
check(summary.project.goal.length > 0, 'summary 带研究目标', 'summary 缺研究目标')

// 极小预算必须触发截断并带省略标注（大预算下原文本来就短，测不到截断路径）
const clipped = await engine.readSummary({ root: ROOT, budget: 300 })
check(clipped.text.length <= 300, `极小预算下 summary 仍限长（${clipped.text.length} ≤ 300）`, `极小预算超限：${clipped.text.length}`)
check(/已省略/.test(clipped.text), 'summary 截断时标注「已省略」', 'summary 截断未标注')

const full = await engine.readSummary({ root: ROOT })
check(full.text.length <= 3500, `默认预算内（${full.text.length}）`, `默认预算超限：${full.text.length}`)
check(full.text.includes('## 主支推进') && full.text.includes('## 待你确认的结果'), 'summary 含固定小节', 'summary 缺小节')

const feed = await engine.readFeed({ root: ROOT })
check(Array.isArray(feed.tasks) && feed.tasks.length > 0, `feed.tasks 非空（${feed.tasks.length}）`, 'feed.tasks 为空')
check(Array.isArray(feed.results) && feed.results.length > 0, `feed.results 非空（${feed.results.length}）`, 'feed.results 为空')
check(Array.isArray(feed.ideas) && feed.ideas.length > 0, `feed.ideas 非空（${feed.ideas.length}）`, 'feed.ideas 为空')
check(feed.tasks.every((task) => typeof task.status === 'string' && task.module && task.branch), 'feed.tasks 每条都有 status/module/branch', 'feed.tasks 字段缺失')
check(feed.project.phase === 'analysis', 'feed 带项目阶段', 'feed 缺阶段')

const pending0 = await engine.listPending({ root: ROOT })
check(Array.isArray(pending0.pending) && pending0.pending.length === 0, '示例项目无待确认', '示例项目待确认不为 0')

/* ---------------------------------------------------------------- B. 写 */

console.log('\n== B. engine 写路径 ==')

const goal = await engine.writeGoal({ root: ROOT, goal: '验证 v4 写路径', title: 'v4 验证项目' })
check(goal.ok && goal.project.goal === '验证 v4 写路径', 'writeGoal 写回目标', `writeGoal 失败：${JSON.stringify(goal).slice(0, 120)}`)
check(goal.project.title === 'v4 验证项目', 'writeGoal 更新标题', 'writeGoal 未更新标题')

const idea = engine.writeIdea({ root: ROOT, text: '试试把主分析换成加权 KM', tag: 'analysis' })
check(idea.ok && idea.total >= 3, `writeIdea 追加（共 ${idea.total} 条）`, `writeIdea 失败：${JSON.stringify(idea).slice(0, 120)}`)
check(idea.items[0].text.includes('加权 KM'), 'writeIdea 新想法在最前', 'writeIdea 顺序错误')

const goalEmpty = await engine.writeGoal({ root: ROOT, goal: '   ' }).catch((error) => error)
check(goalEmpty && goalEmpty.code === 'E_PARAM', 'writeGoal 空目标 -> E_PARAM', `writeGoal 空目标未拦截：${goalEmpty && goalEmpty.code}`)

const ideaBadTag = (() => {
  try {
    engine.writeIdea({ root: ROOT, text: 'x', tag: 'bad tag!' })
    return null
  } catch (error) {
    return error
  }
})()
check(ideaBadTag && ideaBadTag.code === 'E_PARAM', 'writeIdea 非法 tag -> E_PARAM', 'writeIdea 未校验 tag')

const projectA = freshProject('a')
const plan = await engine.planMainline({
  root: projectA,
  modules: [
    { name: '敏感性分析', objective: '稳健性', branch: { name: 'E-value', task: '算 E-value' } },
    { name: '亚组分析', objective: '分层', branch: { name: '外科亚组', task: '外科亚组分析' } },
  ],
})
check(plan.ok && plan.created.length === 2, 'planMainline 建 2 个主支', `planMainline 异常：${JSON.stringify(plan).slice(0, 200)}`)
check(plan.created[0].module.startsWith('M') && plan.created[0].branch.startsWith('B'), 'planMainline 分配合规 id', 'planMainline id 不合规')
const newModule = plan.created[0].module
const newBranch = plan.created[0].branch

const planAgain = await engine.planMainline({
  root: projectA,
  modules: [{ name: '敏感性分析', objective: '重复', branch: { name: 'E-value', task: 'x' } }],
})
check(planAgain.skipped.length === 1 && planAgain.created.length === 0, 'planMainline 同名主支跳过（幂等）', 'planMainline 未去重')

const reused = await engine.ensureBranch({ root: projectA, module: newModule, name: 'E-value' })
check(reused.ok && reused.reused === true, 'ensureBranch 同名复用', 'ensureBranch 未复用')

const brandNew = await engine.ensureBranch({ root: projectA, module: newModule, name: '留一法', task: '逐个剔除中心' })
check(brandNew.ok && brandNew.reused === false && brandNew.branch.id !== newBranch, 'ensureBranch 新建成功', 'ensureBranch 新建失败')
check(brandNew.context && Array.isArray(brandNew.context.files), 'ensureBranch 返回 CONTEXT 快照信息', 'ensureBranch 缺 CONTEXT 信息')

const directive = engine.recordDirective({ root: projectA, module: newModule, branch: newBranch, task: '先算 E-value，再写说明' })
check(directive.ok && directive.file.includes('DIRECTIVES.md'), 'recordDirective 写 DIRECTIVES.md', 'recordDirective 失败')

const promptInfo = await engine.buildBranchPrompt({ root: projectA, module: newModule, branch: newBranch, task: '算 E-value' })
check(promptInfo.ok && promptInfo.prompt.length > 100 && promptInfo.prompt.length <= 4000, 'buildBranchPrompt 限长', 'buildBranchPrompt 长度异常')
check(promptInfo.prompt.includes('CONTEXT.md') && promptInfo.prompt.includes('DIRECTIVES.md'), 'buildBranchPrompt 指明必读文件', 'buildBranchPrompt 缺必读文件')
check(promptInfo.prompt.includes('不要修改 control/'), 'buildBranchPrompt 含写入边界', 'buildBranchPrompt 缺边界')

// 产出文件后提交交接
const stateA = JSON.parse(fs.readFileSync(path.join(projectA, 'control', 'PROJECT_STATE.json'), 'utf8'))
const branchDirA = stateA.branches.find((item) => item.id === newBranch && item.module === newModule).dir
fs.mkdirSync(path.join(projectA, branchDirA, 'outputs'), { recursive: true })
fs.writeFileSync(path.join(projectA, branchDirA, 'outputs', 'evalue.csv'), 'id,evalue\n1,1.8\n')

const submit = await engine.submitHandoff({
  root: projectA,
  module: newModule,
  branch: newBranch,
  stream: 'evalue',
  sections: {
    problem: '评估未测量混杂需要多强才能推翻结论',
    inputs: '- 主分析 HR',
    outputs: '- outputs/evalue.csv',
    keyResults: '- E-value = 1.8',
    suggestions: '- 写入讨论',
    limitations: '- 仅点估计',
    decision: '是否写入讨论第 3 段',
  },
})
check(submit.ok && submit.handoff.status === 'PROVISIONAL', 'submitHandoff 提交后 PROVISIONAL', `submitHandoff 状态异常：${JSON.stringify(submit).slice(0, 200)}`)
check(submit.handoff.path.includes('handoffs/HANDOFF-'), 'submitHandoff 路径合规', 'submitHandoff 路径异常')
// 质量卡：六维确定性检查，供研究者确认前参考（不阻断提交）
check(
  submit.quality && Array.isArray(submit.quality.dimensions) && submit.quality.dimensions.length === 6,
  'submitHandoff 返回六维质量卡',
  `质量卡缺失：${JSON.stringify(submit.quality).slice(0, 120)}`,
)
check(
  ['ready', 'attention', 'insufficient'].includes(submit.quality && submit.quality.level),
  '质量卡给出可读结论等级',
  `质量卡等级非法：${submit.quality && submit.quality.level}`,
)

const handoffText = fs.readFileSync(path.join(projectA, submit.handoff.path), 'utf8')
check(handoffText.includes('E-value = 1.8'), '交接正文写入关键结果', '交接正文缺关键结果')
check(/\| modules\/.+\/outputs\/evalue\.csv \| [0-9a-f]{64} \|/.test(handoffText), '第 8 节自动填文件清单 + SHA-256', '第 8 节文件清单缺失')

const submitMissing = await engine
  .submitHandoff({ root: projectA, module: newModule, branch: newBranch, sections: { problem: 'only' } })
  .catch((error) => error)
check(submitMissing && submitMissing.code === 'E_PARAM', 'submitHandoff 缺小节 -> E_PARAM', `submitHandoff 缺小节未拦截：${submitMissing && submitMissing.code}`)

const pending1 = await engine.listPending({ root: projectA })
check(pending1.pending.length === 1, 'listPending 找到 1 条待确认', `listPending 数量错误：${pending1.pending.length}`)

const detail = engine.readHandoffDetail({ root: projectA, path: submit.handoff.path })
check(detail.ok && detail.keyResults.includes('E-value'), 'readHandoffDetail 抽出关键结果', 'readHandoffDetail 失败')
check(detail.keyResults.length <= 900, 'readHandoffDetail 限长', 'readHandoffDetail 超限')
check(
  detail.quality && detail.quality.dimensions.length === 6,
  'readHandoffDetail 带回质量卡（确认前可核验）',
  `详情缺质量卡：${JSON.stringify(detail.quality).slice(0, 120)}`,
)

// 驳回 → 再提交 → 满意
const rejected = await engine.rejectHandoff({ root: projectA, handoff: submit.handoff.path, reason: '需要加 95% CI' })
check(rejected.ok && rejected.status === 'REJECTED', 'rejectHandoff 驳回成功', `rejectHandoff 失败：${JSON.stringify(rejected).slice(0, 160)}`)

const rejectedNoReason = await engine.rejectHandoff({ root: projectA, handoff: submit.handoff.path }).catch((error) => error)
check(rejectedNoReason && rejectedNoReason.code === 'E_PARAM', 'rejectHandoff 缺理由 -> E_PARAM', 'rejectHandoff 未要求理由')

// 已驳回的交接不能再回连：必须改完重新提交新版本（真实状态机约束）
const confirmRejected = await engine.acceptAndGraft({ root: projectA, handoff: submit.handoff.path }).catch((error) => error)
check(confirmRejected && confirmRejected.code === 'E_STATE', '已驳回的交接拒绝直接回连 -> E_STATE', `驳回后仍可回连：${confirmRejected && confirmRejected.code}`)
check(String(confirmRejected && confirmRejected.hint).includes('submit'), 'E_STATE 给出可执行提示', 'E_STATE 缺提示')

// 重新提交新版本（v2）后再确认
const resubmit = await engine.submitHandoff({
  root: projectA,
  module: newModule,
  branch: newBranch,
  stream: 'evalue',
  sections: {
    problem: '评估未测量混杂需要多强才能推翻结论',
    inputs: '- 主分析 HR',
    outputs: '- outputs/evalue.csv',
    keyResults: '- E-value = 1.8（95% CI 1.4–2.3）',
    suggestions: '- 写入讨论',
    limitations: '- 仅点估计',
    decision: '是否写入讨论第 3 段',
  },
})
check(resubmit.ok && resubmit.handoff.version === 2, '驳回后重新提交得到 v2', `重新提交版本错误：${resubmit.handoff && resubmit.handoff.version}`)

const confirmed = await engine.acceptAndGraft({ root: projectA, handoff: resubmit.handoff.path, reason: '数字与主分析一致' })
check(confirmed.ok && confirmed.status === 'ACCEPTED', 'acceptAndGraft 回到 ACCEPTED', `acceptAndGraft 失败：${JSON.stringify(confirmed).slice(0, 200)}`)

// 确认必须绑定版本：记录交接内容哈希，供上游变化时判定过期
check(
  confirmed.approval && confirmed.approval.valid === true,
  '回连时自动记录绑定版本的确认',
  `确认记录失败：${confirmed.approvalNote || '无 approval'}`,
)
check(
  /^[a-f0-9]{64}$/.test(confirmed.approval.target.hash),
  '确认必须绑定交接内容哈希（旧批准不能被套用到新结果）',
  `哈希异常：${confirmed.approval.target.hash}`,
)
const approvalsAfter = engine.listApprovals({ root: projectA })
check(
  approvalsAfter.approvals.length >= 1 && typeof approvalsAfter.staleCount === 'number',
  '确认记录可回读并带过期计数',
  `确认回读失败：${JSON.stringify(approvalsAfter).slice(0, 120)}`,
)
check(typeof confirmed.projected === 'string' && confirmed.projected.startsWith('accepted/'), 'graft 生成 accepted 投影', `graft 投影异常：${confirmed.projected}`)

const confirmAgain = await engine.acceptAndGraft({ root: projectA, handoff: resubmit.handoff.path }).catch((error) => error)
check(confirmAgain && confirmAgain.code === 'E_STATE', '重复回连 -> E_STATE（幂等提示）', `重复回连未拦截：${confirmAgain && confirmAgain.code}`)

// feed 在 v2 已 ACCEPTED 之后核对（分支状态取最新版本）
const feed2 = await engine.readFeed({ root: projectA })
const acceptedTask = feed2.tasks.find((task) => task.branch === newBranch && task.module === newModule)
check(acceptedTask && acceptedTask.status === 'accepted', 'feed 中该分支状态为 accepted', `feed 状态错误：${acceptedTask && acceptedTask.status}`)
check(feed2.results.some((item) => item.module === newModule), 'feed.results 含新结果', 'feed.results 缺新结果')
check(feed2.results.some((item) => item.module === newModule && item.title.length > 0), 'feed.results 每条带标题', 'feed.results 缺标题')

// 再提交一版供 HTTP 层确认用（v2 已 ACCEPTED，状态机不允许重复回连）
const httpPending = await engine.submitHandoff({
  root: projectA,
  module: newModule,
  branch: newBranch,
  stream: 'evalue',
  sections: {
    problem: 'HTTP 层确认用的结果',
    inputs: '- 同上',
    outputs: '- outputs/evalue.csv',
    keyResults: '- E-value = 1.9',
    suggestions: '- 无',
    limitations: '- 仅点估计',
    decision: '是否采纳',
  },
})
const feedPending = await engine.readFeed({ root: projectA })
const pendingTask = feedPending.tasks.find((task) => task.branch === newBranch && task.module === newModule)
check(pendingTask && pendingTask.status === 'pending', '新提交后 feed 状态转为 pending', `pending 状态错误：${pendingTask && pendingTask.status}`)


/* ---------------------------------------------------------------- C. 工具 */

console.log('\n== C. 工具层 ==')

const registered = []
const mockCtx = {
  tools: {
    register(tool) {
      registered.push(tool)
    },
  },
}
const count = registerTools(mockCtx)
check(count === 9, `注册 9 个工具（实际 ${count}）`, `工具数错误：${count}`)
check(
  TOOL_NAMES.every((name) => registered.some((tool) => tool.name === name)),
  '6 个工具名齐全',
  '工具名缺失',
)
check(
  ['rdw_goal', 'rdw_lit'].every((name) => TOOL_NAMES.includes(name)),
  '保留能力已暴露：rdw_goal（目标卡）/ rdw_lit（Zotero）',
  '目标卡或 Zotero 工具缺失',
)
check(registered.every((tool) => tool.description && tool.description.length > 30), '每个工具都有说明', '工具缺说明')
check(registered.every((tool) => tool.output && typeof tool.output.render === 'function'), '每个工具都有 output.render', '工具缺 render')
check(registered.every((tool) => tool.parameters && tool.parameters.type === 'object'), '每个工具参数是 object schema', '工具参数 schema 异常')

const byName = new Map(registered.map((tool) => [tool.name, tool]))
const summaryTool = byName.get('rdw_project')
const toolSummary = await summaryTool.execute({ root: ROOT, action: 'summary' }, {})
check(toolSummary && toolSummary.text && toolSummary.text.length <= 3500, 'rdw_project summary 可用且限长', 'rdw_project summary 失败')

const toolBadRoot = await summaryTool.execute({ root: 'D:\\不存在\\的路径', action: 'summary' }, {})
check(toolBadRoot.ok === false && toolBadRoot.code === 'E_PROJECT', '工具错误结构化（不抛异常）', `工具未结构化：${JSON.stringify(toolBadRoot).slice(0, 120)}`)

const rendered = summaryTool.output.render({}, toolSummary)[0].text
check(rendered.length <= 4000, `工具渲染限长（${rendered.length} ≤ 4000）`, `工具渲染超限：${rendered.length}`)

const taskTool = byName.get('rdw_task')
const toolPlan = await taskTool.execute({ root: ROOT, action: 'plan', modules: [{ name: '工具层主支', objective: 'x', branch: { name: 'b1', task: 't' } }] }, {})
check(toolPlan.ok === true && toolPlan.created.length === 1, 'rdw_task plan 落盘成功', `rdw_task plan 失败：${JSON.stringify(toolPlan).slice(0, 200)}`)

const toolPlanBad = await taskTool.execute({ root: ROOT, action: 'plan', modules: [] }, {})
check(toolPlanBad.ok === false && toolPlanBad.code === 'E_PARAM', 'rdw_task plan 空数组 -> E_PARAM', 'rdw_task plan 未校验')

const ideaTool = byName.get('rdw_idea')
const toolIdea = await ideaTool.execute({ root: ROOT, action: 'add', text: '工具层记的想法' }, {})
check(toolIdea.ok === true, 'rdw_idea add 成功', 'rdw_idea add 失败')
const toolIdeaList = await ideaTool.execute({ root: ROOT, action: 'list' }, {})
check(toolIdeaList.ok && toolIdeaList.items[0].text.includes('工具层'), 'rdw_idea list 读到最新', 'rdw_idea list 失败')

// 项目根默认解析：显式 root > 会话所在项目（含其子目录）> 工作台保存的项目 > cwd。
const cwdCtx = { agent: { session: { header: { cwd: path.join(ROOT, 'modules') } } } }
const byCwd = await summaryTool.execute({ action: 'summary' }, cwdCtx)
check(byCwd && typeof byCwd.text === 'string' && byCwd.text.length > 0, '工具可从会话项目子目录向上解析根目录', '会话项目根解析失败')

const activeProject = freshProject('active-project')
setProjectRootResolver(() => activeProject)
const ideaViaActive = await ideaTool.execute({ action: 'add', text: '自动跟随工作台当前项目' }, {})
const activeIdeas = await ideaTool.execute({ action: 'list' }, {})
check(ideaViaActive.ok && activeIdeas.items.some((item) => item.text.includes('自动跟随工作台当前项目')), '省略 root 时自动使用工作台当前项目', '工作台当前项目默认解析失败')
const ideaViaSession = await ideaTool.execute({ action: 'add', text: '会话项目优先于工作台项目' }, cwdCtx)
const sessionIdeas = await ideaTool.execute({ action: 'list' }, cwdCtx)
check(ideaViaSession.ok && sessionIdeas.items.some((item) => item.text.includes('会话项目优先于工作台项目')), '会话所属项目优先于工作台当前项目', '会话项目优先级错误')
const ideaViaExplicit = await ideaTool.execute({ root: ROOT, action: 'add', text: '显式路径优先' }, cwdCtx)
const explicitIdeas = await ideaTool.execute({ root: ROOT, action: 'list' }, {})
check(ideaViaExplicit.ok && explicitIdeas.items.some((item) => item.text.includes('显式路径优先')), '显式 root 参数优先于其他默认来源', '显式项目路径优先级错误')
setProjectRootResolver(null)

/* ------------------------------------ C2. 保留能力：目标卡 + Zotero（工具层） */

// 全部在临时副本上跑，绝不碰 kit/examples（真机上曾误改示例项目）
const projectG = freshProject('goal')
const goalTool = byName.get('rdw_goal')

const goalRead0 = await goalTool.execute({ root: projectG, action: 'read' }, {})
check(goalRead0.ok && goalRead0.total === 11, `rdw_goal read 返回 11 个字段（${goalRead0.total}）`, `目标卡字段数错误：${goalRead0 && goalRead0.total}`)
check(Array.isArray(goalRead0.layers) && goalRead0.layers.length === 9, 'rdw_goal 返回八层框架（9 层）', `框架层数错误：${goalRead0 && goalRead0.layers.length}`)
check(goalRead0.layers[0].ask.length > 5, '每一层都带提问引导', '框架层缺 ask')

const goalWrite = await goalTool.execute(
  {
    root: projectG,
    action: 'write',
    card: { question: '早期补磷是否降低 30 天死亡', falsifier: '加权 HR 跨 1 且 CI 窄', hypotheses: 'A 有效 / B 无效' },
    layers: [{ id: '0', answer: 'time zero = 入 ICU 时刻' }],
  },
  {},
)
check(goalWrite.ok && goalWrite.updated >= 3, 'rdw_goal write 落盘', `目标卡写入失败：${JSON.stringify(goalWrite).slice(0, 160)}`)
check(/推翻条件/.test(goalWrite.goalSummary), '目标卡自动压成「问题 + 推翻条件」', `合成目标异常：${goalWrite.goalSummary}`)
const goalCardFile = path.join(projectG, 'control', 'rdw-goal-card.json')
check(fs.existsSync(goalCardFile), '目标卡落 control/rdw-goal-card.json（与 v3 同格式）', '目标卡文件缺失')
const stateG = JSON.parse(fs.readFileSync(path.join(projectG, 'control', 'PROJECT_STATE.json'), 'utf8'))
check(stateG.project.goal.includes('推翻条件'), '合成目标已回写 PROJECT_STATE.goal', `goal 未回写：${stateG.project.goal}`)

const goalLayer = await goalTool.execute({ root: projectG, action: 'write', layers: [{ id: '99', answer: 'x' }] }, {})
check(goalLayer.ok === false && goalLayer.code === 'E_PARAM', '非法框架层 id -> E_PARAM', `非法层未拦截：${goalLayer && goalLayer.code}`)

// 示例项目必须保持原样（防止门禁自己改脏仓库）
const exampleGoal = JSON.parse(fs.readFileSync(path.join(EXAMPLE, 'control', 'PROJECT_STATE.json'), 'utf8')).project.goal
check(
  exampleGoal.includes('在成人 ICU 低磷血症患者中评估'),
  'kit/examples 示例项目未被门禁修改',
  `示例项目已被改脏：${exampleGoal}`,
)

const litTool = byName.get('rdw_lit')
const litMounted0 = await litTool.execute({ root: projectG, action: 'mounted', module: 'M40', branch: 'B40-01' }, {})
check(litMounted0.ok && Array.isArray(litMounted0.itemKeys), 'rdw_lit mounted 可读', `mounted 失败：${JSON.stringify(litMounted0).slice(0, 120)}`)

const litMount = await litTool.execute(
  { root: projectG, action: 'mount', module: 'M40', branch: 'B40-01', itemKeys: ['ABCD1234'], collectionKey: 'EFGH5678' },
  {},
)
check(litMount.ok && litMount.mount.count === 1 && litMount.mount.collectionKey === 'EFGH5678', 'rdw_lit mount 落盘', `mount 失败：${JSON.stringify(litMount).slice(0, 160)}`)
const ribMetaG = JSON.parse(fs.readFileSync(path.join(projectG, 'control', 'rdw-rib-meta.json'), 'utf8'))
check(
  ribMetaG.ribs && ribMetaG.ribs['B40-01'] && ribMetaG.ribs['B40-01'].itemKeys.includes('ABCD1234'),
  '文献挂载写 control/rdw-rib-meta.json（与 v3 同字段）',
  '挂载未写入 rib-meta',
)

const litRemove = await litTool.execute({ root: projectG, action: 'remove', module: 'M40', branch: 'B40-01', itemKeys: ['ABCD1234'] }, {})
check(litRemove.ok && litRemove.mount.count === 0, 'rdw_lit remove 生效', `remove 失败：${JSON.stringify(litRemove).slice(0, 120)}`)

const litBadKey = await litTool.execute({ root: projectG, action: 'mount', module: 'M40', branch: 'B40-01', itemKeys: ['bad'] }, {})
check(litBadKey.ok === false && litBadKey.code === 'E_PARAM', '非法条目 key -> E_PARAM', `非法 key 未拦截：${litBadKey && litBadKey.code}`)

const litNoZotero = await litTool.execute({ root: projectG, action: 'search', query: 'phosphatemia' }, {})
/**
 * 本机 Zotero 可能已启动，因此这里只断言「两种结果都必须是结构化的」：
 *   - 未运行 → { ok:false, code:'E_ZOTERO', hint }
 *   - 已运行 → { ok:true, items:[...] }
 * 二者都算通过；只有「既不成功也不是结构化错误」才是回归。
 * （旧断言假定 Zotero 必然未启动，在装了 Zotero 的机器上会误报失败。）
 */
const zoteroUnavailable =
  litNoZotero.ok === false && litNoZotero.code === 'E_ZOTERO' && String(litNoZotero.hint || '').length > 0
const zoteroAvailable = litNoZotero.ok === true && Array.isArray(litNoZotero.items)
check(
  zoteroUnavailable || zoteroAvailable,
  zoteroAvailable ? 'Zotero 已启动时返回结构化题录' : 'Zotero 未启动时返回可执行提示（E_ZOTERO + hint）',
  `Zotero 结果未结构化：${JSON.stringify(litNoZotero).slice(0, 160)}`,
)

/* ---------------------------------------------------------------- D. 提示段 */

console.log('\n== D. 编排提示段 ==')

const sections = []
const promptCtx = {
  systemPrompt: {
    section(section) {
      sections.push(section)
      return () => {}
    },
  },
}
const dispose = registerPrompt(promptCtx)
check(typeof dispose === 'function', 'registerPrompt 返回 disposer', 'registerPrompt 未返回 disposer')
check(sections.length === 1 && sections[0].name === SECTION_NAME, '提示段名称正确', '提示段名称错误')
check(sections[0].order === 2100, '提示段 order = 2100', `order 错误：${sections[0].order}`)
check(sections[0].text.length < 2000, `提示段精简（${sections[0].text.length} 字）`, `提示段过长：${sections[0].text.length}`)
const mustHave = [
  ['rdw_project', '点名 rdw_project 工具'],
  ['rdw_task', '点名 rdw_task 工具'],
  ['rdw_result', '点名 rdw_result 工具'],
  ['rdw_idea', '点名 rdw_idea 工具'],
  ['rdw_goal', '点名 rdw_goal 工具（目标卡）'],
  ['rdw_lit', '点名 rdw_lit 工具（Zotero）'],
  ['不依赖历史猜测', '要求以项目文件为准而不依赖历史猜测'],
  ['不得', '写明不得代替用户判断'],
  // 目标中的 3A：每任务一个新对话
  ['一个任务一个对话', '写明「一个任务一个对话」'],
  // 目标卡：必须逼出推翻条件
  ['falsifier', '要求好问题卡必须给推翻条件'],
  // Zotero：不允许编造题录
  ['不要凭空编造题录', '禁止编造文献题录'],
]
for (const [needle, label] of mustHave) {
  check(PROMPT_TEXT.includes(needle), label, `${label}（缺「${needle}」）`)
}
check(registerPrompt({}) === null, '缺 systemPrompt 服务时降级为 null（不抛）', '缺服务时未降级')

/* ---------------------------------------------------------------- E. HTTP */

function makeRes() {
  const state = { status: 0, body: '', ended: false }
  const res = {
    writeHead(status) {
      state.status = status
    },
    end(body) {
      state.body = body || ''
      state.ended = true
    },
  }
  Object.defineProperty(res, 'writableEnded', { get: () => state.ended })
  return { res, state }
}

function makeReq(method, url, body) {
  const handlers = {}
  const req = {
    method,
    url,
    on(event, callback) {
      ;(handlers[event] = handlers[event] || []).push(callback)
      return req
    },
    destroy() {},
  }
  if (body !== undefined) {
    setTimeout(() => {
      ;(handlers.data || []).forEach((fn) => fn(Buffer.from(JSON.stringify(body))))
      ;(handlers.end || []).forEach((fn) => fn())
    }, 0)
  }
  return req
}

async function call(method, pathAndQuery, body, ctx = {}) {
  const url = new URL(pathAndQuery, 'http://localhost')
  const route = url.pathname
  const { res, state } = makeRes()
  const handled = await handleV4({
    req: makeReq(method, url.href, body),
    res,
    url,
    route,
    ctx,
    getProjectRoot: () => ROOT,
  })
  let json = null
  try {
    json = JSON.parse(state.body)
  } catch {
    json = null
  }
  return { handled, status: state.status, json }
}

console.log('\n== E. HTTP 层 ==')

const health = await call('GET', '/v4/health')
check(health.handled && health.status === 200 && health.json.version === 4, '/v4/health 200', `/v4/health 异常：${health.status}`)
check(health.json.capability.sessionController === false, '无 sessionController 时能力上报 false', '能力上报错误')

const httpSummary = await call('GET', '/v4/summary')
check(httpSummary.handled && httpSummary.status === 200 && httpSummary.json.text.length > 0, '/v4/summary 200', `/v4/summary 异常：${httpSummary.status}`)

const httpFeed = await call('GET', '/v4/feed')
check(httpFeed.handled && httpFeed.status === 200 && Array.isArray(httpFeed.json.feed.tasks), '/v4/feed 200', `/v4/feed 异常：${httpFeed.status}`)

// 目标卡只读接口（面板「目标」页用）
const httpGoal = await call('GET', `/v4/goal?project=${encodeURIComponent(projectG)}`)
check(httpGoal.handled && httpGoal.status === 200, '/v4/goal 200', `/v4/goal 异常：${httpGoal.status} ${httpGoal.json && httpGoal.json.message}`)
check(
  httpGoal.json && httpGoal.json.ok === true && httpGoal.json.total === 11 && Array.isArray(httpGoal.json.layers),
  '/v4/goal 返回卡片与八层框架',
  `/v4/goal 结构异常：${JSON.stringify(httpGoal.json).slice(0, 160)}`,
)
check(
  httpGoal.json && String(httpGoal.json.goalSummary || '').includes('推翻条件'),
  '/v4/goal 带回写好的研究目标',
  '目标卡未带回 goalSummary',
)

const httpIdea = await call('POST', '/v4/idea', { text: 'HTTP 层想法' })
check(httpIdea.handled && httpIdea.status === 200 && httpIdea.json.ok === true, '/v4/idea 200', `/v4/idea 异常：${httpIdea.status} ${httpIdea.json && httpIdea.json.message}`)
check(Array.isArray(httpIdea.json.feed.ideas) && httpIdea.json.feed.ideas.some((item) => item.text.includes('HTTP 层')), '/v4/idea 回带最新 feed', '/v4/idea 未回带 feed')

const httpIdeaBad = await call('POST', '/v4/idea', { text: '' })
check(httpIdeaBad.status === 400 && httpIdeaBad.json.code === 'E_PARAM', '/v4/idea 空文本 -> 400 E_PARAM', `/v4/idea 空文本未拦截：${httpIdeaBad.status}`)

// projectA 里的交接要用 body.project 指到 projectA，否则会回落到默认 ROOT
const httpConfirm = await call('POST', '/v4/confirm', {
  project: projectA,
  handoff: httpPending.handoff.path,
  reason: 'HTTP 确认',
})
check(httpConfirm.status === 200 && httpConfirm.json.ok === true, '/v4/confirm 200', `/v4/confirm 异常：${httpConfirm.status} ${httpConfirm.json && httpConfirm.json.message}`)

const httpRejectNoReason = await call('POST', '/v4/reject', { project: projectA, handoff: httpPending.handoff.path })
check(httpRejectNoReason.status === 400 && httpRejectNoReason.json.code === 'E_PARAM', '/v4/reject 缺理由 -> 400', `/v4/reject 缺理由未拦截：${httpRejectNoReason.status}`)

const httpConfirmBadProject = await call('POST', '/v4/confirm', { project: 'D:\\不存在', handoff: httpPending.handoff.path })
check(httpConfirmBadProject.status === 400 && httpConfirmBadProject.json.code === 'E_PROJECT', '/v4/confirm 非法项目 -> 400 E_PROJECT', `/v4/confirm 未校验项目：${httpConfirmBadProject.status}`)

const httpEscape = await call('GET', '/v4/handoff?path=../../etc/passwd')
check(httpEscape.status === 400 && httpEscape.json.code === 'E_PARAM', '/v4/handoff 拒绝路径逃逸', `/v4/handoff 未拒绝逃逸：${httpEscape.status}`)

const httpRun = await call('POST', '/v4/run-branch', { module: 'M10', branch: 'B10-01', task: 'x' })
check(httpRun.status === 200 && httpRun.json.ok === false && httpRun.json.code === 'E_DEGRADED', '无会话服务时 /v4/run-branch 降级提示', `/v4/run-branch 未降级：${JSON.stringify(httpRun.json).slice(0, 160)}`)

const httpUnknown = await call('GET', '/v4/nope')
check(httpUnknown.handled === false, '未知 /v4 路由交回宿主 404 处理', '未知 /v4 路由被误处理')

const httpBadJson = await (async () => {
  const url = new URL('/v4/idea', 'http://localhost')
  const { res, state } = makeRes()
  const req = {
    method: 'POST',
    url: url.href,
    on(event, callback) {
      if (event === 'data') setTimeout(() => callback(Buffer.from('{not json')), 0)
      if (event === 'end') setTimeout(() => callback(), 5)
      return req
    },
    destroy() {},
  }
  await handleV4({ req, res, url, route: '/v4/idea', ctx: {}, getProjectRoot: () => ROOT })
  return { status: state.status, json: JSON.parse(state.body) }
})()
check(httpBadJson.status === 400 && httpBadJson.json.code === 'E_BODY', '非法 JSON -> 400 E_BODY', `非法 JSON 未拦截：${httpBadJson.status}`)

/* ---------------------------------------------------------------- F. 会话执行器 */

console.log('\n== F. 分支会话执行器 ==')

clearRuns()
check(canRunInSession({}) === false, '无 sessionController -> canRunInSession false', 'canRunInSession 误判')
check(viewRun('nope') === null, '未知 run 返回 null', 'viewRun 未返回 null')

// 真机踩坑回归：Cordis 的 ctx 是代理，读未 inject 的服务会抛异常；
// capability() 必须逐项 try，不能因为一次抛错把整个 /v4/health 打成 500。
const throwingCtx = {
  get tools() {
    throw new Error('cannot get property "tools" without inject')
  },
  get systemPrompt() {
    throw new Error('cannot get property "systemPrompt" without inject')
  },
  get sessionController() {
    throw new Error('cannot get property "sessionController" without inject')
  },
}
let capThrew = false
let capValue = null
try {
  capValue = capability(throwingCtx)
} catch {
  capThrew = true
}
check(!capThrew, 'capability() 面对抛异常的 ctx 不崩', 'capability() 被 ctx 抛错打断')
check(capValue && capValue.tools === false && capValue.systemPrompt === false, '服务读取抛错时上报 false', `能力上报错误：${JSON.stringify(capValue)}`)

/**
 * 真机踩坑回归：HTTP 路由拿到的是插件自身 ctx，读 tools/systemPrompt 必然抛
 * "without inject"。只靠探测会让面板误报「宿主未提供工具」，而工具其实已注册。
 * host.js 在注册成功时用 recordCapability 记下事实，capability() 必须回落到它。
 */
recordCapability('tools', true)
recordCapability('systemPrompt', true)
recordCapability('sessionController', true)
const capRecorded = capability(throwingCtx)
check(capRecorded.tools === true, '注册记录可覆盖探测失败（tools）', 'tools 能力未回落到注册记录')
check(capRecorded.systemPrompt === true, '注册记录可覆盖探测失败（systemPrompt）', 'systemPrompt 能力未回落到注册记录')
check(capRecorded.sessionController === true, '注册记录可覆盖探测失败（sessionController）', 'sessionController 能力未回落到注册记录')
recordCapability('tools', false)
recordCapability('systemPrompt', false)
recordCapability('sessionController', false)
check(capability(throwingCtx).tools === false, '记录清除后不再误报', '能力记录清除失败')

/** 模拟一个可用的 sessionController：create→prompt→wait 全链路。 */
const mockSessionCtx = {
  sessionController: {
    async create() {
      return { sessionId: 'session-mock-1' }
    },
    async prompt(request, signal) {
      // 真机实测：宿主先调 signal.throwIfAborted()，不传 signal 会 TypeError。
      if (!signal || typeof signal.throwIfAborted !== 'function') {
        throw new TypeError("Cannot read properties of undefined (reading 'throwIfAborted')")
      }
      signal.throwIfAborted()
      mockSessionCtx.lastPrompt = request
      return { accepted: true }
    },
    async wait(_request, signal) {
      if (!signal || typeof signal.throwIfAborted !== 'function') {
        throw new TypeError("Cannot read properties of undefined (reading 'throwIfAborted')")
      }
      const outputDir = path.join(projectA, branchDirA, 'outputs')
      fs.mkdirSync(outputDir, { recursive: true })
      fs.writeFileSync(path.join(outputDir, 'evalue.csv'), 'estimate,1.8\n', 'utf8')
      return {
        reason: 'idle',
        state: { running: false },
        output: {
          records: [
            {
              event: {
                type: 'assistant/message',
                content: [{ type: 'text', text: 'E-value 计算完成，结果 1.8，已写入 outputs/evalue.csv' }],
              },
            },
          ],
        },
      }
    },
  },
}
check(canRunInSession(mockSessionCtx) === true, '有完整 sessionController -> canRunInSession true', 'canRunInSession 未识别')
const noWaitCtx = {
  sessionController: {
    async create() {
      return { sessionId: 'session-no-wait' }
    },
    async prompt() {
      return { accepted: true }
    },
  },
}
check(canRunInSession(noWaitCtx) === false, '缺少 wait 的 sessionController 不宣告可运行', '缺少 wait 仍被误判为可运行')

const httpRunReal = await call('POST', '/v4/run-branch', { project: projectA, module: newModule, branch: newBranch, task: '算 E-value' }, mockSessionCtx)
check(httpRunReal.status === 200 && httpRunReal.json.ok === true, '/v4/run-branch 有服务时 200', `/v4/run-branch 失败：${JSON.stringify(httpRunReal.json).slice(0, 200)}`)
const runId = httpRunReal.json.run.id
check(typeof runId === 'string' && runId.startsWith('br-'), '返回 run id', `run id 异常：${runId}`)

// 等异步执行落定（最多 3s）
let finalRun = null
for (let i = 0; i < 60; i += 1) {
  finalRun = viewRun(runId)
  if (finalRun && (finalRun.status === 'succeeded' || finalRun.status === 'failed')) break
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
}
check(finalRun && finalRun.status === 'succeeded', `分支会话执行落定 succeeded（${finalRun && finalRun.status}）`, `分支会话未成功：${finalRun && finalRun.status} ${finalRun && finalRun.error}`)
check(finalRun && finalRun.sessionId === 'session-mock-1', '记录分支会话 id', '未记录会话 id')
check(finalRun && finalRun.output.includes('E-value'), '回传分支结论（限长）', '未回传结论')
check(mockSessionCtx.lastPrompt && mockSessionCtx.lastPrompt.mode === 'queue', '以 queue 模式下发任务', '下发模式错误')
check(
  mockSessionCtx.lastPrompt && mockSessionCtx.lastPrompt.content[0].text.includes('CONTEXT.md'),
  '下发内容带必读文件指引',
  '下发内容缺指引',
)
check(finalRun && finalRun.output.length <= 1200, '回传结论限长', '回传结论超限')

const unknownReasonCtx = {
  sessionController: {
    async create() {
      return { sessionId: 'session-unknown-reason' }
    },
    async prompt() {
      return { accepted: true }
    },
    async wait() {
      return { reason: 'unexpected-state', output: { records: [] } }
    },
  },
}
const unknownReasonRun = await call(
  'POST',
  '/v4/run-branch',
  { project: projectA, module: newModule, branch: newBranch, task: '验证未知状态' },
  unknownReasonCtx,
)
let unknownFinal = null
for (let i = 0; i < 30; i += 1) {
  unknownFinal = viewRun(unknownReasonRun.json && unknownReasonRun.json.run && unknownReasonRun.json.run.id)
  if (unknownFinal && unknownFinal.status !== 'running') break
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 20))
}
check(unknownFinal && unknownFinal.status === 'failed', '未知会话状态不误报 succeeded', `未知状态误报：${unknownFinal && unknownFinal.status}`)
check(String(unknownFinal && unknownFinal.error).includes('无法确认'), '未知会话状态带可执行错误', '未知状态缺少错误说明')

const idleNoOutputCtx = {
  sessionController: {
    async create() {
      return { sessionId: 'session-old-output-only' }
    },
    async prompt() {
      return { accepted: true }
    },
    async wait() {
      return { reason: 'idle', output: { records: [] } }
    },
  },
}
const idleNoOutputRun = await call(
  'POST',
  '/v4/run-branch',
  { project: projectA, module: newModule, branch: newBranch, task: '验证旧产物不冒充本轮输出' },
  idleNoOutputCtx,
)
let idleNoOutputFinal = null
for (let i = 0; i < 30; i += 1) {
  idleNoOutputFinal = viewRun(idleNoOutputRun.json && idleNoOutputRun.json.run && idleNoOutputRun.json.run.id)
  if (idleNoOutputFinal && idleNoOutputFinal.status !== 'running') break
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 20))
}
check(idleNoOutputFinal && idleNoOutputFinal.status === 'failed', '旧产物不冒充本轮新输出', `旧产物误报成功：${idleNoOutputFinal && idleNoOutputFinal.status}`)
check(String(idleNoOutputFinal && idleNoOutputFinal.error).includes('本轮没有新建'), '无新产出给出可执行错误', '无新产出缺少说明')

let releaseHeldWait
let notifyWaitEntered
const waitEntered = new Promise((resolvePromise) => { notifyWaitEntered = resolvePromise })
const heldWaitCtx = {
  sessionController: {
    async create() { return { sessionId: 'session-held-wait' } },
    async prompt() { return { accepted: true } },
    async wait() {
      notifyWaitEntered()
      return new Promise((resolvePromise) => { releaseHeldWait = resolvePromise })
    },
  },
}
const heldRun = await call(
  'POST',
  '/v4/run-branch',
  { project: projectA, module: newModule, branch: newBranch, task: '验证取消竞态' },
  heldWaitCtx,
)
const heldRunId = heldRun.json?.run?.id
await waitEntered
const duplicateBranchRun = await call(
  'POST',
  '/v4/run-branch',
  { project: projectA, module: newModule, branch: newBranch, task: '禁止同分支并发' },
  heldWaitCtx,
)
check(duplicateBranchRun.json?.run?.status === 'failed' && String(duplicateBranchRun.json?.run?.error).includes('已有运行'), '同项目同分支并发运行被拒绝', '同分支重复运行未拦截')
cancelRun(heldRunId)
releaseHeldWait({ reason: 'idle', output: { records: [] } })
// 让迟到的 wait continuation 真正执行，不能只检查 cancelRun 的同步写入。
await new Promise((resolvePromise) => setImmediate(resolvePromise))
let cancelledFinal = null
for (let i = 0; i < 30; i += 1) {
  cancelledFinal = viewRun(heldRunId)
  if (cancelledFinal && cancelledFinal.finishedAt) break
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 20))
}
check(cancelledFinal?.status === 'failed' && cancelledFinal.error === '已取消', 'wait 取消后迟到的 idle 不覆盖取消状态', `取消状态被覆盖：${cancelledFinal?.status}/${cancelledFinal?.error}`)

const httpRunQuery = await call('GET', `/v4/run?id=${runId}&project=${encodeURIComponent(projectA)}`)
check(httpRunQuery.status === 200 && httpRunQuery.json.run.id === runId, 'GET /v4/run 按项目可轮询', `轮询失败：${httpRunQuery.status}`)
const projectB = path.join(TMP, 'project-b')
fs.cpSync(EXAMPLE, projectB, { recursive: true })
const crossProjectRun = await call('GET', `/v4/run?id=${runId}&project=${encodeURIComponent(projectB)}`)
check(crossProjectRun.status === 404 && crossProjectRun.json?.code === 'E_NOT_FOUND', 'GET /v4/run 拒绝跨项目读取', `跨项目读取未拒绝：${crossProjectRun.status}`)

/* ---------------------------------------------------------------- 汇总 */

fs.rmSync(TMP, { recursive: true, force: true })

console.log('')
if (failures.length > 0) {
  console.log(`RESULT: ${failures.length} 项失败 / ${okCount} 项通过`)
  for (const message of failures) console.log(`  - ${message}`)
  process.exit(1)
}
console.log(`RESULT: ALL CHECKS PASSED（${okCount} 项 OK）`)