<!-- Generated from docs/ by scripts/build-docs.cjs. Do not edit. -->
# 架构

以当前对话为入口，**Antigravity / CLI（本地 stdio MCP + Skills）** 与 **PI-Desktop（薄宿主插件连接器）** 共用工程内核和只读浏览器工作台。开发、验收和文档维护在原 AI 宿主完成。工程档案留在本机，旧数据仍在仓库。见 [Super Agent](super-agent.md)。

## 项目架构图

`changes/active/super-agent/architecture.json` 是 Agent Forge 自身的完整工程分层图。下表列出各业务的典型路径，按功能读图，不把实现算法当作接口。

| 业务层 | 抽象层：支撑能力 | 具体接口实现层：业务动作 |
| --- | --- | --- |
| 需求分析 | 意图与验收边界 | 整理原话、目标与约束，登记需求 |
| 任务规划 | 任务拆分、前置与就绪判断 | 登记任务清单，查询可开工任务，调整前置 |
| 开发实施 | 执行分配、交接与变更审查 | 领取任务，绑定只读核查，提交报告和代码 |
| 测试验证 | 回归取证、验收与版本核验 | 运行检查，登记任务结论和已验证提交 |
| 交付 | 交付条件、同步与分发准备 | 确认交付，同步开发副本，核验分发包 |
| WebUI | 双宿主访问、进度展示和版本追溯 | 打开工作台，查询项目、文档和提交差异 |
| 项目知识管理 | 知识定位、文档维护与架构依据 | 查找必读主题，生成说明，保存分层图或起草方案 |

工程图随仓库保留，但每个工作树的实际档案独立。新克隆有真实需求并完成 `plan` 后，主会话先核对本地 `engineering/snapshot` 与源码。在明确要求建图或修订时，取当前 `revision` 作 `expectedRevision`，将上方 JSON 作为 `engineering/architecture` 的 `input`，再用 `project_snapshot` 的 `checkSources:true` 核对。不会自动覆盖已有图、套用到其他项目或确认设计基线。

## 模块与代码入口

以下路径相对 `plugin/`；日常阅读与修改 TS 源码，不手改构建生成的 `runtime/`。

| 文件 | 职责 | 入口 |
| --- | --- | --- |
| `main.ts` | PI 工具/命令注册、可信调用会话绑定、工作区切换回收与卸载 | `onLoad`、`workspaceRoot` |
| `workbench-tool.ts` | PI 与 MCP 共用的 `open`/`close`/`status` 确认工具，不接受路径或 URL 参数 | `invokeWorkbench` |
| `entry-bridge.ts`、`entry/` | PI 启动器与右侧插件视图共用的轻量状态/打开入口页 | `entryBridge`、`entry.js` |
| `workbench.ts` | 单服务所有权、串行打开、项目切换关闭与在途请求撤销 | `BrowserWorkbench` |
| `browser.ts`、`browser-open.ts` | `127.0.0.1` HTTP 服务、只读 API/静态白名单、会话凭据与页面租约、系统浏览器打开器 | `startBrowserConsole`、`openBrowser` |
| `governance-contract.ts`、`tool.ts` | 原有 25 个动作及 engineering 分派；不开放设计确认或丢弃 | `Command`、`targets` |
| `engineering.ts`、`execution.ts` | 计划、依赖计算、执行尝试、验收和交付 | `plan`、`topology`、`transition` |
| `portfolio.ts`、`session-adapter.ts` | 锁内快照、Git 验证、临时 Task 任务书；仅兼容旧 PI 回执 | `runEngineering`、`advance`、`receive` |
| `knowledge.ts` | 按输入路径解析 llmdoc 主题和必读前置，不将正文自动放入任务书 | `knowledge` |
| `task-state.ts` | 不访问磁盘的 v1 任务状态解析、启动与进度转换、验证失效、任务意图与工作区修订指纹 | `parseState`、`begin`、`progress` |
| `core.ts` | 按契约分派命令，协调状态读写、文档预算、文件验证和归档 | `Governance.run` |
| `workspace-store.ts` | 安全路径、原子替换与跨进程独占锁。同进程同工作区的受锁快照按序读取；外部占锁时读取最多退避 6 次，写入仍立即拒绝冲突，不重放回调或清除外部锁 | `WorkspaceStore.query`、`locked` |
| `renderer/graph-model.ts` | 按强连通分量逆序计算架构层级；Git 轨道与绘制分离，宽度变化复用拓扑，翻页、刷新或切换项目后重新计算 | `setGraphData`、`historyLanes` |
| `panel.ts` | 面板通道分派与守卫；浏览器侧由 `browser.ts` 进一步收紧为纯只读白名单 | `panelInvoke` |
| `project.ts`、`design.ts` | 三栏看板、源码指纹图与独立架构设计草案/ASCII 基线解析 | `ProjectData.run`、`ArchitectureDesign.run` |
| `git.ts` | 受管分支/worktree、范围校验、提交审查、验证与协调集成 | `GitGovernance.run` |
| `git-history.ts`、`renderer/git-history.ts` | 本地提交 DAG 批次读取、第一父差异与只读弹窗详情 | `gitHistory`、`governance.gitHistory` |
| `operations.ts` | 保留底层历史兼容实现；现行 PI 入口仅调用 `localSession` 核实本地会话身份 | `localSession` |
| `behaviors.ts` | 读取编号说明、绑定配置与本机隔离浏览器检查证据 | `behaviorSnapshot` |
| `documents.ts`、`renderer/documents.ts` | 受限 Markdown/MDX 扫描、正文安全渲染与内部链接/标题定位（不执行组件） | `documents`、`governance.documents` |
| `collaboration-cli.ts`、`collaboration.ts`、`collaboration-program.ts` | 显式 GitHub 分支绑定优先解析、隔离 bare 仓库权威文档读取与独立分支推送/核对 | `collaborate`、`authority`、`collaborationProgram` |
| `renderer/` | `super.ts` 展示项目总览大屏、工程 DAG、项目架构、开发记录、项目文档和 Git，未建档项目保留兼容界面 | `panel.ts`、`shell.ts`、`super.ts` |

样式按序分层：`tokens.css`（语义变量）→ `panel.css`（基础控件）→ `shell.css`（导航与顶栏）→ `views.css`（业务视图）→ `documents.css` / `help.css`。

## 调用关系

```text
Antigravity / Codex / Claude / Pi → mcp/server.ts → tool.schema → core.ts → STATE / .governance
PI-Desktop 工具 → main.ts → core.ts → STATE / .governance
PI 命令 / PI 或 MCP governance_ui → workbench-tool → BrowserWorkbench → browser.ts (127.0.0.1)
浏览器只读请求 → renderer 白名单 → web/bridge.js 白名单 → browser.ts 只读白名单 → panel.ts
人工独立 CLI → web/server.ts → browser.ts
文档阅读 → panel.ts → documents.ts → 根说明 / llmdoc / docs / notes（只读）
MCP 资源/提示、宿主 Skill → skills/super-agent/（临时只读 Task）与 skills/architecture-copilot/
engineering → portfolio → knowledge → llmdoc 元数据 → 任务书路径 / 直接前置摘要
受管 Git → core.ts → git.ts → Git common directory (pi-governance/)
GitHub 权威协作 CLI → collaboration.ts (.remote-local/github.json) → 临时隔离 bare 仓库
```

PI 工具通过可信 `sessionId` 核实本地项目；MCP 固定绑定显式 `--workspace`（如 Antigravity/Codex/Pi）或 `--host claude-code` 启动环境，见 [MCP](../start/mcp.md)。HTTP 仅监听 `127.0.0.1`，校验精确 `Host`/`Origin`/随机凭据，拒绝一切写入，见 [工作台](../start/web-console.md)。

## 数据位置

工程记录在本机 `~/.pi-agent-governance/<工作区标识>/project.json`，旧看板切换后只作历史。`repository-view.ts` 核对 Git 工作树清单与公共目录，按来源汇总需求、任务和证据。只读视图不落盘，当前树的锁、修订、调度、架构和交付验证独立。见[多工作树](super-agent.md)。

| 位置 | 内容 |
| --- | --- |
| `STATE.json` | 当前任务目标、范围、约束、进度与总体阻塞 |
| `.governance/board.json` | 三栏工作项与历史完成记录 |
| `.governance/architecture.json`、`architecture-design.json` | 源码事实图与独立架构草案/确认历史 |
| `docs/behavior-bindings.json`、`.governance/behavior-evidence.json` | 编号行为绑定与忽略的本机浏览器证据 |
| Git common directory 下 `pi-governance/` | 本机受管 worktree 与提交验证登记 |
| `.remote-local/` | 忽略的 GitHub 无秘密绑定、推送 `unknown` 日志与临时 bare 缓存（无内置 SSH 凭据库） |

## 限制

仅用于可信本地仓库；文件锁与路径限制不充当恶意并发沙箱。开发闭环见 [分层文档](../guides/doc-driven.md)，构建见 [开发](../ops/development.md)，接口见 [治理](governance.md)、[项目](project.md)、[Git](../guides/git.md)。
