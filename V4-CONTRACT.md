# v4 自动驾驶（Autopilot）实现契约

> 用户提供**想法与任务**、审阅**结果**；AI 负责推进相关流程，但不代替用户判断结果。
> **保留 DSH 原生对话和现有 GitHub 风格三栏工作台**，不替换为简化聊天框或四页签托盘。
> 沿用 research-dag 项目结构，不为 v4 迁移老项目。本文覆盖早期 v4 草案中与当前实现冲突的描述；v1.x 记录见 [历史契约](<CONTRACT.md>)。

## 0. 三条铁律

1. **上下文限长**：项目记忆存文件，开始新任务或切换项目时先读摘要，需要细节再按条目读取，不把长日志堆进主对话。
2. **分支隔离执行**：简报与开工提示落盘后，在独立原生会话或子代理执行分支，只回传限长结论和交接位置。
3. **结果逐项确认**：提交后为 `PROVISIONAL`（待确认），只有用户明确认可该项后才能回连。驳回需用户明确表达并记录原因；技术校验通过不是用户确认。

## 1. 实现边界与宿主服务

| 文件 | 职责 |
|---|---|
| [host.js](<lib/host.js>) | 工作台 HTTP、配置、白名单 CLI 动作与 v4 服务挂载 |
| [engine.mjs](<lib/v4/engine.mjs>) | 项目业务、CLI 调用、文件读写、限长摘要与交接 |
| [goal-zotero.mjs](<lib/v4/goal-zotero.mjs>) | 好问题卡与本地 Zotero 检索/挂载 |
| [tools.mjs](<lib/v4/tools.mjs>) | 注册 `rdw_*` 工具，解析默认项目根并格式化返回 |
| [sessions.mjs](<lib/v4/sessions.mjs>) | 独立原生会话创建、下发、等待和运行记录 |
| [http.mjs](<lib/v4/http.mjs>) | `/v4/*` HTTP，复用项目业务函数 |
| [prompt.mjs](<lib/v4/prompt.mjs>) | AI 按需编排、隔离执行和用户确认约束 |

宿主硬依赖仍为 `inject = ['webServer']`，并导出 `Config`。`tools`、`systemPrompt`、`sessionController` 通过 `ctx.inject` 可选注册：回调中使用已注入的 `serviceCtx`，不能裸读外层 Cordis 代理上的未注入服务；缺失时降级，不阻断工作台加载。会话服务句柄缓存供 HTTP 运行器使用，并在卸载时清理。

### 项目根解析

Agent 工具每次调用按以下顺序确定项目根：

1. 显式非空 `args.root`。
2. 当前会话 `exec.agent.session.header.cwd` 所属的 research-dag 项目：逐级向上查找项目标记。
3. 工作台已保存的项目根：通过 resolver 每次重读配置，不使用启动时快照。
4. 当前会话 cwd；不是有效项目则由业务校验返回结构化错误。

因此会话位于项目 A 内时，不会因工作台另选项目 B 而误写 B；显式 `root` 仍可覆盖。HTTP 没有会话 cwd，其项目来源为请求体 `project` → query `project` → 工作台配置，不能把这两个解析路径混为一谈。

## 2. 项目业务与结果状态

[Engine](<lib/v4/engine.mjs>) 提供摘要、任务、想法、目标、主线规划、分支、简报、开工提示与交接函数。业务结果为可序列化 JSON，工具层把失败转换为 `{ok:false, code, message, hint}`；摘要、feed、工具文本和交接要点各自有限长预算，不要求固定测试数量或固定 bundle 字节数。

- `recordDirective` 维护分支任务简报；`buildBranchPrompt` 组装上下文与任务，**都不等于执行分支**。
- `submitHandoff` 接收问题、输入、输出、关键结果、修改建议、限制、主项目决定等结构化小节；文件清单优先用显式 `files`，否则收集分支产物。引擎填写第八节清单与 SHA-256，严格校验后提交为 `PROVISIONAL`。
- `listPending` 返回待确认交接，并单列尚未提交的草稿；`readHandoffDetail` 提供单项问题、关键结果、限制与决定的限长要点。
- `acceptAndGraft` 对**已被用户确认的一项**调用 `dag graft`，再同步 accepted 投影；不先单独 `accept`，因为 graft 已包含状态转换。
- `rejectHandoff` 要求非空原因；已驳回交接需修改并提交新版本，不能直接 graft。
- **无批量自动回连。** 旧 `dag auto` 的批量接受已禁用；只保留 `dag auto --dry-run` 作只读预检，不接受、投影或回连交接。历史契约中的自动通过按钮和对应验收已失效。

“用户已确认”是代理必须遵守的调用前提；API 的项目与状态校验不能证明用户说过什么，不应把它描述成可机械验证的授权屏障。

## 3. Agent 工具

| 工具 | action | 作用 |
|---|---|---|
| `rdw_project` | `summary` / `feed` / `goal` | 读摘要、想法/任务/结果数据、写研究目标 |
| `rdw_task` | `plan` / `branch` / `directive` / `prompt` / `submit` | 规划、幂等建分支、准备任务、提交交接 |
| `rdw_result` | `pending` / `detail` / `confirm` / `reject` | 看待确认、读单项要点、执行用户对该项的判断 |
| `rdw_idea` | `add` / `list` | 保存和读取值得保留的想法 |
| `rdw_goal` | `read` / `write` | 维护好问题卡与假设审计，更新目标摘要 |
| `rdw_lit` | `search` / `collections` / `mount` / `mounted` / `remove` | 检索本地 Zotero，管理分支引用关系，不写文库 |

`rdw_task` 没有 `start` 动作；`branch` 只是创建/复用分支。执行必须交给下一节的原生会话运行器或子代理。

## 4. 分支原生会话

[会话运行器](<lib/v4/sessions.mjs>) 的 `startBranchRun` 返回运行 id，`viewRun` 读取运行状态。服务可用时：

```js
const created = await service.create({ cwd: root })
await service.prompt({ requestId, sessionId, mode: 'queue', content }, signal)
await service.wait({ sessionId, timeoutMs }, signal)
```

`prompt` 与 `wait` 传入 `AbortSignal`；运行器从输出中提取限长结论并记录产物位置。需要用户输入、超时、下发但未等待和已完成必须区分，不得把请求受理当成已完成。

没有 `sessionController` 时返回明确降级，由 AI 改用子代理执行，不在主对话直接堆分支计算。交接提交是后续独立步骤，运行结束不自动确认或回连。

## 5. HTTP `/v4/*`

以下路径挂在宿主前缀下，默认 `/research-workbench`，兼容旧前缀 `/research-dag-workbench`。完整请求和返回字段以 [HTTP 实现](<lib/v4/http.mjs>) 为准。

| 方法 | 路径 | 主要输入/用途 |
|---|---|---|
| GET | `/v4/health` | 工具、提示段、会话服务能力快照 |
| GET | `/v4/summary`、`/v4/feed`、`/v4/pending` | `?project=`，摘要、条目、待确认 |
| GET | `/v4/goal` | `?project=`，读目标卡 |
| GET | `/v4/handoff` | `?project=&path=`，读单项要点 |
| GET | `/v4/run` | `?id=&project=`（省略 project 时仅使用宿主当前配置项目），按项目边界读取分支运行记录 |
| POST | `/v4/idea` | `{project, text, tag}` |
| POST | `/v4/goal` | `{project, goal, title}`，更新纯文本目标，不等于写目标卡 |
| POST | `/v4/confirm`、`/v4/reject` | `{project, handoff, reason}`，逐项结果决定 |
| POST | `/v4/run-branch` | `{project, module, branch, task}`，启动独立会话执行 |

项目目录必须有效；HTTP 只复用业务函数，不宣称与旧宿主共享所有私有助手或写锁。旧工作台还有目标卡等路由，不能把 `/v4/*` 误当成生产 UI 的唯一接口。

## 6. 生产客户端：原生对话与三栏工作台

生产输入由 [构建脚本](<tools/build-client.mjs>) 的 `SOURCES` 决定：核心模块、组件、视图、[WorkbenchPanel](<src/WorkbenchPanel.js>) 和 [客户端入口](<src/index.js>)。生成 [client.js](<lib/client.js>)，不直接编辑该产物。

- **左栏**：研究目标与主线/分支树；**中栏**：当前分支工作区与宿主原生会话能力；**右栏**：结果、产物、文献、待决定项。保留底部分支列表和全局概览。
- 点目标卡打开结构化编辑器；讨论使用单独入口，不把点卡变成直接开启讨论或自动执行。
- 结果只有逐项确认/驳回，无批量自动回连按钮。
- 原生 DSH 对话、`/` 指令、`@` 文件与技能继续使用，不自绘一套替代聊天。
- `desktopWorkbenches` 可用时走 `customFrame: true` 注册并安置宿主节点；否则用 `main` / `sidebar.panellist` 槽位兼容。`customFrame` 是布局能力，不等于聊天内容自绘。
- [托盘参考实现](<src/v4/>)、[历史副本](<src/legacy/>) 不在生产输入中。`TRAY_SOURCES` 不是已发布布局开关，也没有让用户修改 `SOURCES` 来“切回三栏”的步骤。

## 7. AI 按需编排

[提示段](<lib/v4/prompt.mjs>) 注册名 `research-workbench:autopilot`、顺序 `2100`。六步是推进框架，不是每条消息都重跑的固定仪式：

1. **读**：新任务/切换项目先读摘要；需要具体条目再读 feed。只保存有长期价值的新想法，不把明确任务重复存成想法。
2. **立**：仅新题或实质改题时读写目标卡；必须给出至少两条竞争性解释和可观测推翻条件。普通延续任务不重做立项。
3. **拆**：尚无主线才规划；按研究范围给出最少但够用的阶段，已有计划复用补缺。
4. **跑**：directive → prompt → 独立原生会话/子代理执行。
5. **交**：提交结构化交接，保持待确认。
6. **回**：用户逐项明确认可后 confirm；明确驳回后 reject 并按原因修改。不得代做判断。

需要真实文献支撑时先用 `rdw_lit search` 搜本地 Zotero，再 mount 到相关分支；连接失败说明“先启动 Zotero”，不虚构题录。需要用户判断时一次问清、不超过三条；每步只报一句进度，一个任务收尾后可换新对话。

## 8. 构建、安装与验收

当前入口以 [包脚本](<package.json>) 为准，不维护易过期的固定断言数：

```sh
npm run build
npm run pack:check
npm run verify
# 可分别运行 verify:host / verify:v4 / verify:client / verify:e2e
```

`verify:client` 检查 Cordis 代理上下文与客户端注册回归；`verify:e2e` 是本地 HTTP/隔离执行装配，不是浏览器视觉验收。历史门禁不代表当前生产布局。

安装本地目录用 `plugin_manager install_bundle` 的绝对目录 target，或 DSH **Plugins → Add plugin**，不手改 profile 依赖/补丁。按安装结果处理下一步；替换已安装代码后完全重启 DSH，在新会话验证工具定位、三栏与目标编辑、原生对话、隔离执行和逐项确认。

只有实际验证过的内容才能报告为通过；离线脚本、能力快照和槽位注册都不能单独证明已安装浏览器界面正确。

## 9. 准入、授权与汇报（参考 dsh-superagent-prototype）

工作台借鉴该项目的 Eval / Mandate / Report 三层，压成研究项目可用的最小版本（实现见 `lib/v4/policy.mjs`）：

- **强度是确定性的，模型不能改写**：用户点名要求 = `explicit`；AI 推断 = `inferred`；其余 = `not_admitted`。机器人或外部来源永远不能构成明确要求。
- **默认 observe**：推断性工作只记录「本可受理」，不执行。策略存 `control/rdw-policy.json`，`mode` ∈ `off / observe / auto`；`auto` 下仍需命中已启用规则才会受理。
- **授权记录（Mandate）**：受理时记下策略版本、范围、强度、命中的规则。策略变化不立即撤销在跑的工作，但**恢复前要重新校验**：规则被删、模式降级、强度不足都会使推断性授权失效；明确要求不受 `off` 限制。
- **汇报词表固定**：进展 / 等待 / 就绪 / 受阻 / 失败 / 无需处理。`blocked`（等人或等资源）与 `failed`（失败）必须分开，只有 `waiting` / `blocked` 才需要打扰研究者。
- HTTP：`GET /v4/policy` 读策略，`POST /v4/policy` 改 `mode`/`rules`（version 自增，供授权过期判定）。

## 10. 自动编排（Autoflow）：除确认外都自动

流程是**有限且已知**的，因此不需要通用智能体，只需确定性调度器（`lib/v4/autoflow.mjs`）。每步标注一档：

| 档位 | 含义 | 当前步骤 |
|---|---|---|
| `deterministic` | 可全自动：规则清楚、可回滚、不改研究结论 | 重建过期上下文、重建主支成稿 |
| `model` | 可自动执行但会花 token，产出仍需交接与质量卡 | 在独立会话派发分支执行 |
| `human` | **永不自动**：确认/驳回、扩大授权、定研究方案 | 等待确认 |

调度优先级：**有人等确认 → 立即停下问人**（不继续堆工作）→ 重建过期上下文 → 重建成稿 → 派发分支 → 空闲。

安全边界：
- `mode=observe`（默认）只返回计划，`executed` 恒为空，所有步骤进 `deferred`；
- 只有 `mode=auto` 才执行确定性步骤，且单轮有 `limit`；
- **模型步骤与人的步骤绝不进确定性执行器**；确认永远由研究者触发；
- 失败如实记入 `failed`，不冒充成功。

HTTP：`GET /v4/autoflow` 只算计划；`POST /v4/autoflow` 在 auto 下执行确定性步骤。

## 11. 科研证据链（第一阶段最小切片）

实现 `lib/v4/evidence.mjs`（纯函数）+ engine/HTTP 接入。回答方案 §14 前两问：
**数字来自哪个 run**、**是否已被取代**。

存储（`control/` 下，JSONL 追加为唯一源）：
- `runs/RUN-*.json` 单次运行 manifest；`runs/index.jsonl` 索引
- `results/result-registry.jsonl` 结果登记与取代事件
- `contracts/data-contract.json` 里 `cohortVersion` 作为队列版本

三条硬边界：
- **证据等级只能由证据或人提升**：没有关联 run 时申请 `computed` / `independently_checked`
  会被降级为 `documented`（返回 `levelCapped: true`），模型措辞不具备升级权限；
- **未检查就写 `not_checked`**，绝不写成通过；门禁汇总里 `not_checked` 计入 `attention`；
- **取代不删除**：新结果追加 `superseded` 事件，旧记录保留，当前有效结果由读取时派生。

两个确定性门禁：
- `analysis-reproducibility`：命令 / 输入 / 代码 / 产物 / 环境是否齐全且有 SHA-256；
- `cohort-closure`：结果引用的队列版本是否等于当前版本。

HTTP：`GET /v4/runs`、`GET /v4/run-detail?id=`、`POST /v4/run-record`、
`GET /v4/results`、`POST /v4/result-register`、`GET /v4/gates`。

未纳入第一阶段：claims / reviews / releases / learning（依赖稿件结构，需真实项目先跑通）。

## 12. 权限与状态契约（四类权限 + 确认绑定版本）

实现 `lib/v4/authority.mjs`（纯函数）。补两个此前缺失的机制。

### 12.1 四类任务权限

不是「AI 做 / 人做」二分，而是用四个问题判定：

> 规则是否明确？结果能否自动验证？失败是否可恢复？是否改变科学判断？

| 权限 | 含义 | 判定 |
|---|---|---|
| `AUTO` | 确定性自动任务 | 前三项满足且**不改科学判断**；`canRunUnattended` 与 `isAuthoritative` 均为真 |
| `AI_DRAFT` | AI 产出草稿，默认待审 | 前三项有任一不满足；产物**默认为非权威** |
| `HUMAN_GATE` | 研究者确认 | **只要 `changesScience` 为真就是此档**，不被前三个条件覆盖 |
| `BLOCKED` | 证据或前置条件不足 | 缺前置条件优先于一切；必须指出缺什么 |

### 12.2 流程状态机

`DRAFT → PROPOSED → HUMAN_APPROVED → EXECUTING → MACHINE_CHECKED → HUMAN_ACCEPTED → RELEASE_READY → HUMAN_FINALIZED`，任一非终态遇上游变化 → `STALE`。

- **`HUMAN_APPROVED` / `HUMAN_ACCEPTED` / `HUMAN_FINALIZED` 只能由 `human` 触发**；`canTransition` 有双保险，`ai`/`system` 一律拒绝。
- 不允许跳级（如 `DRAFT → HUMAN_ACCEPTED`）。
- `STALE` 只能由 `system` 触发，恢复只能由 `human` 触发。
- `aiCanProceed` 明确 AI 能在哪些状态继续推进。

### 12.3 确认绑定版本

`createApproval` 要求绑定：对象 + 版本 + 内容哈希 + 范围 + 决定 + 理由 + 确认人 + 时间 + **依赖的上游版本**。缺任一项 `valid=false`；`accepted` 类决定**必须**记录依赖版本。

`evaluateApproval` 的过期规则：
- 依赖哈希变化 → stale；
- 依赖消失 → stale；
- 确认时没记哈希 → **按 stale 处理**（宁可重审）；
- **无关上游变化不影响本确认**（避免重复确认无关事项）。

### 12.4 证据与决定必须分开

`canMachineCheckReplaceHumanAccept()` 恒为 `false`；`evidenceLevelAfterMachineCheck()` 原样返回。
机械检查通过只代表检查条件满足，不改变科学结论、不升级证据等级。

### 12.5 接口

`GET /v4/approvals`（含每条的有效性判定与 `staleCount`）、`POST /v4/approval-record`（信息不完整返回 `E_PARAM` + `problems`）。

存储：`control/approvals.jsonl`（追加，不修改历史）。

## 13. 门禁例外（`lib/v4/exceptions.mjs`）

没有例外通道时，门禁一旦挡路，人就会改数据或忽略报告，门禁形同虚设；
但例外也不能变成「一键通过」。

**三条硬规则：**
1. **例外永远不能把 `fail` 改成 `pass`**：只降级为「带例外的 `warn`」，并带 `exceptionId` 与 `exceptionNote`。
2. **必填** `gate / reason / impact / mitigation / deadline / approver`，缺一项即 `E_PARAM`——没有截止条件的例外就是永久豁免。
3. **过期例外自动失效**：`deadline` 为 ISO 日期时到期即不生效；纯文本截止条件按有效处理但标注「需人工确认」。

`applyExceptions` 只处理 `status === 'fail'` 的门禁，已 `pass` 的不受影响；`id` 不匹配不误伤。
`runEvidenceGates` 的汇总新增 `exceptionCount`，并在文案里注明「其中 N 项依赖已批准例外」——**带例外不等于 ready**。

接口：`GET /v4/exceptions`、`POST /v4/exception-record`；
工具：`rdw_gate` 的 `action=exceptions` / `action=record-exception`。

存储：`control/qa/exceptions.jsonl`（追加）。
