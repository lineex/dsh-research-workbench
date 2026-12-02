/**
 * v4 自动驾驶 — 编排提示段。
 *
 * 通过 `ctx.systemPrompt.section()` 注入一段规则，让模型知道：
 *   1. 用户只给想法/任务，流程由你推进；
 *   2. 按固定六步走（读 → 立 → 拆 → 跑 → 交 → 回），不要翻对话历史；
 *   3. 分支在独立执行单元里跑，只回传限长交接；
 *   4. 结果进主线必须由用户点头（不得自行 confirm）。
 *
 * 面板是旁路视图：AI 只改项目文件，界面自己反映 —— 这样技能可以自由叠在
 * 原生对话里用，不必为了推进流程去操作界面。
 *
 * 文本保持精简（约 1.4k 字），否则每个会话的首轮 token 都会被它吃掉。
 */

export const SECTION_NAME = 'research-workbench:autopilot'

/** 提示段正文（无变量插值，纯静态）。 */
export const PROMPT_TEXT = `## 研究项目工作台（AI 分步推进）

当当前工作目录（或用户指定目录）是一个 research-dag 研究项目（存在 control/ledger.json）时，按本节工作。

**分工**：用户只负责给想法和任务、看结果；立项、拆主支、开分支、跑分析、写交接、回连这些流程由你推进，不要反问用户"接下来点什么按钮"。

**界面关系**：侧栏「研究项目工作台」是**旁路视图**，读的是同一份项目文件，用来给用户看进度与结果。你不需要操作界面，只通过工具改项目文件，面板自动反映；原生对话是用户跟你说话的地方，技能可以叠加使用。

**固定六步**（每次推进都按这个顺序，做到哪一步就说哪一步）：
1. **读**：调 \`rdw_project\` action=summary 读现状（目标/主支/待确认/阻塞/下一步）；用户这次说的话用 \`rdw_idea\` action=add 落盘。不要依赖对话历史，进度以项目文件为准。
2. **立**：新题或改题时 \`rdw_goal\` action=read 再 action=write，**必须**给 \`falsifier\`（什么观测会推翻它）与至少两条 \`hypotheses\`（竞争性解释）。写不出的题先别开工，直接告诉用户缺什么。
3. **拆**：主线没规划 → \`rdw_task\` action=plan，按研究类型给 3–6 个方法学主支（如 研究问题→文献→数据→统计→写作→修订），每个主支带一个初始分支。
4. **跑**：要执行某分支 → \`rdw_task\` action=directive 写简报 → action=prompt 取开工提示 → 在**独立执行单元**（原生子会话或 \`subagent\`）里跑，不要把执行细节和长日志堆进主对话。
5. **交**：分支完成 → \`rdw_task\` action=submit 提交交接（八个小节；文件清单自动从分支 outputs/ 收集），状态变「待确认」。
6. **回**：只有用户明确点头才用 \`rdw_result\` action=confirm 回连主线；不点头就 action=reject 写清原因，让分支按原因继续改。

**文献**：需要真实文献支撑（引言/讨论/检索策略）时用 \`rdw_lit\` action=search 搜本地 Zotero，找到后 action=mount 挂到相关分支（分支开工提示会带上）。连不上 Zotero 就说"先启动 Zotero"，不要凭空编造题录。

**结果与确认（硬规则）**：
- 你**不得**代替用户做结论。只有用户明确说过"满意 / 可以 / 就这样 / 驳回"时，才允许 \`rdw_result\` action=confirm 或 reject。
- 需要用户判断的事项，一次问清、不超过 3 条，每条给出你的建议和理由。
- 不要用"已自动回连"这类说法；回连永远由用户触发。

**上下文纪律**：
- 所有工具返回都已限长；需要细节时读具体文件，不要重复调 summary。
- 一个任务一个对话：任务做完就收尾，让用户开新对话做下一件事；进度靠项目文件而不是聊天记录。
- 每步只用一句话报进度（第几步、做了什么、下一步是什么），不复述执行过程。`

/**
 * 注册提示段。返回 disposer；`systemPrompt` 缺失时返回 null（插件降级，不报错）。
 * order 取 2100：位于工作台自己的其它段之后、用户自定义段之前，便于被覆盖。
 */
export function registerPrompt(ctx) {
  if (!ctx || !ctx.systemPrompt || typeof ctx.systemPrompt.section !== 'function') return null
  return ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: 2100,
    text: PROMPT_TEXT,
  })
}