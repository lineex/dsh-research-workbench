# v4 自动驾驶（Autopilot）实现契约

> 目标：用户只提供**想法**与**任务**、只看**结果**；流程（立项、拆主支、长分支、跑分析、写交接、回连）全部由 AI 通过工具自行完成。
> 硬约束：对话界面必须是 **DSH 原生对话**，工作台只做侧边面板。
> 数据格式：沿用 research-dag 项目结构（control/、modules/、HANDOFF），不迁移老项目。

## 0. 三条铁律

1. **上下文不爆炸**：任何工具输出都有硬上限；项目记忆存文件，不存对话。
2. **分支隔离执行**：每个分支任务在**独立原生会话**里跑，只回传一份限长交接。
3. **结果由人点头**：分支产出进入「待确认」，用户点「满意」才回连主线（1A）。

## 1. 宿主层文件

| 文件 | 职责 |
|---|---|
| `lib/v4/engine.mjs` | 纯业务：调用 `dag.mjs` CLI、读写 control/、生成限长摘要。不依赖 ctx |
| `lib/v4/tools.mjs` | 注册 4 个 agent 工具（同一 engine 函数） |
| `lib/v4/sessions.mjs` | 分支原生会话创建/下发/等待（`ctx.sessionController`） |
| `lib/v4/http.mjs` | `/v4/*` HTTP 路由（同一 engine 函数） |
| `lib/v4/prompt.mjs` | 编排 system prompt 段文本 |
| `lib/host.js` | 只改 `apply()` 尾部：可选注入并挂载以上四块 |

宿主导入约束：`host.js` 保持 `export const inject = ['webServer']`；新增服务（tools / systemPrompt / sessionController）一律**可选**探测，缺失时对应能力降级（工具不注册、分支会话走子代理回退），不得让插件加载失败。

## 2. Engine 函数（唯一真源）

全部 `async`，参数显式，返回纯 JSON（可序列化）。所有失败抛 `RdError(code, message, hint?)`。

```js
// 读
readSummary({ root, budget })        // 限长项目摘要（默认 3500 字符）
readFeed({ root })                    // { ideas[], tasks[], results[], attention[] }
readTask({ root, module, branch })    // 单分支详情（限长）
// 写
writeGoal({ root, goal, title })      // 初始化/更新研究目标
writeIdea({ root, text, tag })        // 追加 control/IDEAS.md
planMainline({ root, modules })       // 落盘主支 + 初始分支（module-add / sprout）
ensureBranch({ root, module, name, task })  // 幂等建分支，返回 { id, contextPath }
recordDirective({ root, module, branch, task }) // 写 BRIEF.md 任务简报
submitHandoff({ root, module, branch, handoff })  // handoff new + submit
acceptAndGraft({ root, handoff, reason })         // accept + graft + sync-accepted
listPending({ root })                 // 待确认结果（PROVISIONAL/DRAFT）
```

`readSummary` 输出上限（字符）：总目标 400、每主支 1 行 120、待确认最多 8 条、阻塞最多 5 条。超限截断并标 `…(+N)`。

## 3. Agent 工具（4 个）

| 工具 | action | 说明 | 输出上限 |
|---|---|---|---|
| `rdw_project` | `summary` / `feed` / `goal` | 读项目状态、写目标 | 4000 字符 |
| `rdw_task` | `plan` / `branch` / `directive` / `submit` / `start` | 建主线、建分支、下发任务、提交交接 | 2000 字符 |
| `rdw_result` | `pending` / `confirm` / `reject` | 待确认、满意回连、驳回 | 2000 字符 |
| `rdw_idea` | `add` / `list` | 记想法 | 1500 字符 |

工具 `execute(args, exec)` 第二参数可读 `exec.agent.session.header.cwd` 作为默认项目根（同 dsh-science 做法）。

## 4. 分支原生会话（sessions.mjs）

```js
runBranchTask({ ctx, root, module, branch, prompt, timeoutMs })
// 1. ctx.sessionController.create({ cwd: root }) → sessionId
// 2. ctx.sessionController.prompt({ requestId, sessionId, mode: 'queue',
//      content: [{ type: 'text', text: 注入的 CONTEXT + 任务 }] })
// 3. ctx.sessionController.wait({ sessionId, timeoutMs: 900000 })
// 4. 读该分支 outputs/ 与 HANDOFF 变化 → 返回 { sessionId, handoff, summary }
```

降级：`sessionController` 不存在 → 返回 `{ degraded: true }`，由主对话（AI）改用子代理执行分支。

## 5. HTTP `/v4/*`

| 方法 | 路径 | body/query | 返回 |
|---|---|---|---|
| GET | `/v4/summary` | `?project=` | `{ ok, summary, project }` |
| GET | `/v4/feed` | `?project=` | `{ ok, feed }` |
| POST | `/v4/idea` | `{project, text, tag}` | `{ ok, ideas }` |
| POST | `/v4/confirm` | `{project, handoff, reason}` | `{ ok, result }` |
| POST | `/v4/reject` | `{project, handoff, reason}` | `{ ok, result }` |
| POST | `/v4/run-branch` | `{project, module, branch, task}` | `{ ok, run }` |
| GET | `/v4/run-branch` | `?id=` | `{ ok, run }` |

所有 POST 复用 host.js 现有 `beginProjectWrite` 互斥与 `sendJson`；`project` 必须是 DAG 项目绝对路径。

## 6. 客户端（原生对话 + 侧边三栏）

- 注册：`desktopWorkbenches.register({ ..., customFrame: false, layout: { businessSide: 'left', businessWidth: 0.34 } })`。**不嵌自绘聊天**，不消费 conversation 节点，右侧由宿主渲染原生对话。
- 面板结构：
  - 顶栏：项目选择（本地文件夹）、项目名、进度、`刷新`
  - 页签：`想法` / `任务` / `结果`（默认 `任务`）
  - 想法：列表 + 输入框（回车提交）→ `POST /v4/idea`
  - 任务：主支分组、分支状态徽标（待开始/进行中/待确认/已回连/阻塞）、`在新对话中执行`（→ `/v4/run-branch`）
  - 结果：待确认卡片（标题、关键结果 3 行、局限 1 行、产物 + `满意` / `驳回`）；已回连列表
  - 底部：`⚙ 详情` 折叠，露出原工程视图入口（可选，默认收起）
- 不新增第三方依赖，不用 JSX；沿用 `src/core/constants.js` 的主题令牌与 `h()` 写法。
- 构建：`tools/build-client.mjs` 的 SOURCES 改为 v4 清单；旧模块移入 `src/legacy/` 不参与打包。

## 7. 编排 system prompt（prompt.mjs）

注册为 `ctx.systemPrompt.section({ name: 'research-workbench:autopilot', order: 2100, text })`，要点：
1. 用户给想法/任务后，先用 `rdw_project` 读摘要，不追问已能从项目文件读到的信息。
2. 拆解 → `rdw_task plan` 落主支 → 每个分支 `rdw_task directive` 下发 → `rdw_task branch` 在独立会话执行。
3. 分支执行完毕写交接并 `rdw_task submit`；**绝不自动 `rdw_result confirm`**（回连必须用户点头）。
4. 需要用户判断的，汇总成 3 行以内的问题，一次问清。
5. 阶段结束用 `rdw_project summary` 自查，避免在对话里堆执行细节。

## 8. 验收

- `node tools/build-client.mjs` 幂等；`node --check lib/client.js`。
- `node verify/verify-host.mjs`：原用例保留 + `/v4/*` 校验 + 工具注册（mock ctx.tools）。
- `node verify/verify-client.mjs`：三页签渲染、`满意` 触发 `POST /v4/confirm`、`在新对话中执行` 触发 `POST /v4/run-branch`、长文本截断、旧宿主降级不崩。
- `npm run verify` 全绿。
- 真机：插件加载后 `rdw_*` 出现在工具列表；侧边面板三页签可用；原生对话在主区。
