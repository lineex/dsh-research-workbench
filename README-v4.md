# 研究项目工作台 v4 — 自动驾驶模式

> **你只负责想法、任务、结果。其余流程交给 AI。**
> 对话界面是 DSH 原生对话，工作台只是旁边的一块面板（想法 / 任务 / 结果）。

---

## 这次改了什么（以及为什么）

v3 的问题：每个流程动作都是你要亲手点的按钮 —— 建主支、开分支、写交接、回连、注入上下文。界面把「工程操作」暴露给了你，工作台从工具变成了负担。
更麻烦的是**上下文**：v3 把每个节点的会话都绑定到工作台，一套四级继承注入逻辑极复杂，却仍然让主对话越来越长。

v4 的做法：

| 维度 | v3 | v4 |
|---|---|---|
| 谁推进流程 | 你点按钮 | AI 用 `rdw_*` 工具自己推进 |
| AI 能做什么 | 只能出方案，不能落盘 | 能直接读项目、建主支、开分支、写交接 |
| 对话界面 | 工作台自绘（`customFrame: true`） | **DSH 原生对话**（标准分栏，工作台只占左 34%） |
| 项目记忆 | 聊天记录 + 会话绑定 | **项目文件**（`control/`、`modules/`），对话可随时丢弃 |
| 分支执行 | 每个节点一个会话，手动进去推动 | 独立原生会话自动跑，只回传限长交接 |
| 前端体积 | 960 KB | 44 KB |
| 验证门禁 | 10 套（偏 UI 契约） | 4 套 / 355 项（宿主 169 + v4 引擎 126 + 客户端 53 + 端到端 7） |

---

## 三条硬规则

1. **上下文不爆炸。** 每个工具的输出都有硬上限（摘要 3500 字、工具结果 4000 字、交接要点 900 字），超了自动截断并标注「已省略」。AI 每次开工先读摘要，不靠翻聊天记录。项目记忆存文件，对话变长就换新的，进度不丢。
2. **分支隔离执行。** 分支任务在**独立原生会话**里跑（`ctx.sessionController.create → prompt → wait`），长日志留在那个会话里，只把结论带回来。
3. **结果由你点头。** 分支跑完写交接，状态是「待确认」。只有你点「满意」才回连主线（`dag graft`）。AI 被明确禁止代替你确认。

---

## 装上试试

### 方式 A：装到本机 Desktop profile（推荐）

```powershell
# 1. 指向你正在开发的仓库（本机已有一条 v3 junction，先换掉）
cd C:\Users\<你>\.dsh\profiles\desktop
# 编辑 package.json，把 dsh-research-dag-workbench 那一行换成：
#   "dsh-research-workbench": "link:D:/AIcodex/DAKE/dakesoftware/dsh-research-workbench"

# 2. 重建 link
pnpm install

# 3. 完全退出并重启 DSH Desktop
```

### 方式 B：离线包

```bash
npm pack                       # 产出 dsh-research-workbench-4.0.0.tgz
# 在 DSH 设置里安装本地 tgz，然后完全重启
```

### 验证装好了

重启后：
1. 打开任意研究项目，在原生对话里说「读一下项目摘要」——AI 应该调用 `rdw_project`。
2. 左侧面板应出现三个页签：`💡 想法` / `🌿 任务` / `✅ 结果`。
3. 右侧是**原生对话**（不是工作台自绘的聊天框）。

---

## AI 能调的工具

| 工具 | action | 作用 |
|---|---|---|
| `rdw_project` | `summary` / `feed` / `goal` | 读限长摘要、读页签数据、写研究目标 |
| `rdw_task` | `plan` / `branch` / `directive` / `prompt` / `submit` | 落主支、幂等开分支、写任务简报、取开工提示、提交交接 |
| `rdw_result` | `pending` / `detail` / `confirm` / `reject` | 看待确认、读要点、回连、驳回 |
| `rdw_idea` | `add` / `list` | 记想法（落盘 `control/IDEAS.md`） |
| `rdw_goal` | `read` / `write` | **好问题卡 + 八层假设审计**：立项前逼出竞争性解释与推翻条件，自动压成一句写回项目 goal |
| `rdw_lit` | `search` / `collections` / `mount` / `mounted` / `remove` | **本地 Zotero 只读直通**：搜题录、把条目或合集挂到分支，分支开工提示里会带上 |

界面上你能做的事只有三件：**记想法**、**让分支在独立对话里跑**、**对结果满意/驳回**。
面板有四个页签：`💡 想法` / `🌿 任务` / `✅ 结果` / `🎯 目标`（目标卡只读展示，写卡由 AI 在对话里问你）。

---

## 你会经历的典型流程

```text
1. 在原生对话里说：用 D:\research\my-study 这个项目，研究 ICU 低磷血症与补磷的因果效应
   → AI: rdw_project(goal) 写入目标 → rdw_project(summary) 读现状 → rdw_idea(add) 记下你的原话
2. 说：按这个目标开始推进
   → AI: rdw_task(plan) 落 5 个主支 + 初始分支 → 各分支 rdw_task(directive) 写简报
3. 说：先把队列定义这块跑出来
   → AI: rdw_task(prompt) 取开工提示 → 在独立会话/子代理里执行 → 产出落到分支 outputs/
4. 分支完成
   → AI: rdw_task(submit) 提交交接（自动填 8 节 + 文件清单与 SHA-256）
5. 面板「结果」页出现待确认卡片
   → 你: 点「✅ 满意，回连主线」→ 立刻 graft 进主线
   → 或点「驳回」+ 原因 → 分支按原因继续改（新版本 v2）
```

---

## 与 v3 的关系

- **数据格式完全兼容。** `control/ledger.json`、`modules/`、`HANDOFF-*.md`、`CONTEXT.md` 都不变；`early-phosphate` 等既有项目直接打开，无需迁移。
- **v3 的 CLI 全部保留。** `dag.mjs` 的 `plan/sprout/graft/spine/...` 仍然可用，只是不再是你的日常操作入口。
- **v3 源码保留在 `src/legacy/`**，不参与打包。想回退就把 `tools/build-client.mjs` 的 `SOURCES` 换回去。
- **v3 HTTP 接口（`/health`、`/content`、`/fishbone`…）全部保留**，只在最前面加了一段 `/v4/*` 路由。

---

## 工程结构

```text
dsh-research-workbench/
├── lib/
│   ├── host.js              # v3 宿主（原样保留）+ v4 挂载点（可选服务自动降级）
│   └── v4/
│       ├── engine.mjs       # 唯一业务真源：CLI 调用 + control/ 读写 + 限长摘要
│       ├── tools.mjs        # 4 个 rdw_* 工具（调 engine）
│       ├── sessions.mjs     # 分支原生会话 create→prompt→wait
│       ├── http.mjs         # /v4/* 路由（调 engine，与工具同语义）
│       └── prompt.mjs       # 编排 system prompt 段（976 字）
├── src/
│   ├── v4/                  # 三页签面板（仅 4 个文件，44 KB bundle）
│   └── legacy/              # v3 全部视图，不打包，仅留档
├── kit/                     # research-dag 工具包（dag.mjs + examples）
├── verify/
│   ├── verify-host.mjs      # v3 宿主契约（159 项，回归保护）
│   ├── verify-v4.mjs        # v4 引擎/工具/HTTP/会话（100 项）
│   └── verify-v4-client.mjs # v4 客户端渲染与交互（45 项）
└── V4-CONTRACT.md           # v4 实现契约（双半侧唯一口径）
```

---

## 自检

```bash
npm run build            # 重新装配 client bundle（幂等）
npm run verify           # 四套门禁全绿（355 项）
npm run verify:v4        # 只跑 v4 引擎/工具/HTTP
npm run verify:client    # 只跑 v4 客户端
npm run verify:e2e       # 只跑真实 HTTP 端到端（装配校验）
npm run verify:legacy    # v3 旧门禁已归档到 verify/legacy/（随 src/legacy/ 留档）
```

---

## 已知边界

- **分支自动执行已在真机验证通过。** 实测链路：`sessionController.create({cwd})` → `prompt(request, signal)` → `wait(request, signal)` → `succeeded`，真实创建了独立会话并跑完分支任务。两个真机才暴露的约束已固化进代码与门禁：
  - `prompt`/`wait` 的第二个参数是 `AbortSignal`，宿主内部先调 `signal.throwIfAborted()`；不传会抛 `Cannot read properties of undefined (reading 'throwIfAborted')`。
  - Cordis 的 `ctx` 是代理：读未在 `inject` 里声明的服务会抛 `cannot get property "X" without inject`。客户端上下文拿不到 `sessionController`，所以宿主在 `ctx.inject(['sessionController'])` 就绪时把服务句柄交给 `sessions.mjs` 缓存，供 HTTP 路由使用。
- **AI 的记忆边界靠工具约束，不靠模型自觉。** 提示段写死了「开工先读摘要」「不得代替用户确认」「一个任务一个对话」，但模型仍可能偶尔越界；`verify-v4.mjs` 对提示段文本和 `confirm` 状态机都有断言，改动提示段会被门禁挡住。
- **`dag graft` 只接受 PROVISIONAL。** 这是真实状态机约束（实测踩坑）：已驳回的交接必须先改完重新提交新版本，不能直接回连。引擎会把 CLI 的晦涩错误翻译成可执行提示。
- **Zotero 需要本机 Zotero 桌面版在跑。** 未启动时 `rdw_lit` 返回 `E_ZOTERO` + 可执行提示（「先启动 Zotero」），不会编造题录。

---

## License

MIT
