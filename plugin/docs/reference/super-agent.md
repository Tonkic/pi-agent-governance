<!-- Generated from docs/ by scripts/build-docs.cjs. Do not edit. -->
# Super Agent：从一次委托到工程交付

在当前对话给出目标即可。主会话先看仓库约定、现状与已交付成果。简单工作直接处理；并行收益明确时，才按需扮演产品、架构、规划角色并分派独立工作。用户无需建卡、选人、改状态或逐项批准。只有改变产品方向、越过授权或真实外部阻塞才打断用户。

## 设计和迁移决策

| 旧入口 | 下一代职责 |
| --- | --- |
| `core.ts`、`tool.ts`、`main.ts`、`mcp/` | 保留受信工作区和两端工具；工程命令委托给独立内核，不把任务数组塞进 STATE |
| `task-state.ts`、`STATE.json` | 兼容原宿主的范围、规则和历史任务；不为每个 T 改 STATE，不自动确认基线 |
| `project.ts`、`.governance/board.json` | v1 未切换时保留兼容，切换后停用旧卡片写入，旧完成标记不是新验收证据 |
| `workspace-store.ts` | 复用排他锁、安全相对路径和临时文件原子替换；工程记录仅保存在本机 |
| `design.ts`、源码图 | 保留 ASCII 草案、确认历史与指纹；业务分层来自架构分析，不推断 import 就是业务 |
| `git.ts`、`git-history.ts`、`collaboration.ts` | 保留受管 worktree、diff/commit/verify、集成、只读历史和授权分支，不另造 Git 管理器 |
| `operations.ts`、`workbench*.ts`、`web/` | 仅复用会话核验与本机服务生命周期；不恢复旧远程控制、面板写入或自动授权 |
| `renderer/`、`documents.ts` | 工程模式替换三栏和主图，删除工程模式的旧连线切换；保留 Git、文档和源码证据 |
| `plugin/skills/` | 架构技能保留；新技能负责上下文、分工、选择与判断，程序负责算图、占位、留痕 |
| `scripts/rust/` | 独立 0.15 预览不加载 TS runtime，不宣称支持新命令，不用于已切换工程的任务写入 |

执行链：对话 → 结构化需求 → 任务书 → 内核检查与预留 → 宿主执行 → 真实回执 → 待验证 → 主会话验收 → 直接后继就绪 → 集成验证 → 需求交付。拓扑列只决定展示；一个分支失败不封锁其它分支。会话完成、任务通过和需求交付是三个不同事件。

## 参考核对（只读，按提交）

- `deepseek-ai/deepseek-harness@361c7c02`：`packages/team/agent-team/src/task-board.ts`、`task-graph.ts`、`projection.ts`。Lead 管重派，认领检查 owner 与前置，投影携带 writeScopes；本项目不让每个会话另存任务表。
- `deepseek-ai/dsh-superagent-prototype@8c32a9d`：`src/app/{assessment,delivery,migration,sessions}.ts`。工作项与执行上下文分开，按请求标识去重，重启先查已有结果而非重做副作用。
- `github/spec-kit@571736d`：`templates/{spec,plan,tasks}-template.md`。抽取故事、验收和 T 任务，程序校验并行条件，而非照抄阶段屏障。
- `vastsa/pi-plugin-session-orchestrator@42f2d7d` 及本机 0.9.1：`manifest.json`、`actions.js`、`runtime.js`、`state.js`。spawn 可选 model、幂等键及完成通知；并发由宿主插件设置，实测上限 8。无 cwd；未证实跨插件直接调工具或订阅完成，因此只并发只读任务，写入留在协调会话。不是后台常驻服务。
- `Tonkic/SaveMyLiver@c9c63427eca0f163c10e8672e458beba56988eff`：本地与远端 HEAD 一致；`docs/developer/` 使用原生 JS、CSS、SVG，`tools/roadmap/` 含 Python、SQLite、Git 和导出脱敏。PolyForm Noncommercial 1.0.0；仅参考交互与算法，独立实现，不引入代码、依赖、提示词、个人记录或业务节点。

## 首项工程 R001

`changes/active/super-agent/plan.json` 是可执行的首份任务书，不是第二份进度表。数组顺序分配展示号；依赖使用稳定 key，实际存储使用 UUID。每项继承本需求输入、技术约束、已有仓库规则和前置交付物；未列写范围表示只读。计划只保存已脱敏的委托节选。

```text
T001 + T002 → T003 → T004 ┬→ T005 → T006 ┬→ T008 ─┐
                          │              ├→ T009 ─┼→ T011 → T012 → T013
                          └→ T007 ───────┴→ T010 ─┘
```

T010 同时依赖 T006、T007；T008、T009 仅依赖 T006。T008 和 T009 拓扑同列但写范围相交，实际串行。P4 外部消息、后台调度和其他提供方暂不实现。

## 使用与恢复

在 PI 对话加载 `io.github.tonkic.agent-governance/super-agent`，或在 Node MCP 获取 `super-agent` 提示和同名目录的 Skill 资源。示例：“增加一个每日任务完成后的消息通知功能。” 需求整理是当前 AI 的工作，`changes/active/super-agent/notification.json` 是合成 CLI 项目示例，不是自然语言解析器。无需安装第二个模型服务。

1. 主会话调用 `governance` 的 `engineering` 动作，`operation:snapshot` 获取 revision，`operation:plan` 附 `expectedRevision` 和 `input`。具体结构与恢复顺序见包内 `plugin/skills/super-agent/protocol.md`。每次写入都会重新取得项目锁、验证修订并返回新快照。旧版 STATE 已明确限制写入时仍须遵守。
2. 工程快照保存在用户主目录 `.pi-agent-governance/<工作区路径和文件身份摘要>/project.json`，不随 Git 上传。目录搬迁、不同 worktree 或不同系统用户不共享。限 1 MiB，超限拒写，不自动删历史。仅提交必要的脱敏数据；常见凭据检查不能替代人工判断，未加密，不读取聊天库。
3. 切换前停止旧写端。首个 plan 先校验 v1 看板，逐字节备份看板和 STATE 到同目录 `.bak` 并核对，再原子落盘。旧卡按原 ID 进入只读历史，不当成已验收 T。首次切换失败时原文件仍有效，排除原因后重试。切换后旧工具拒写旧卡；若旧客户端绕开改写，停机核对两个版本和备份，不能直接用旧文件覆盖新记录。
4. 重开后读取 recovery，按消息回执和工作区对账。未知尝试占用容量，不自动重派。完成报告必须经主会话核对，合入后对最终组合验证。成本仅在提供真实数值时可知；设置预算时要求估算，不能替代宿主计费上限。

## 查看结果

首个工程计划落盘后打开或刷新只读工作台。总览展示请求、阶段成果、待核对和阻塞；只有 `决策：` 开头的明确阻塞进入用户决策区。需求页区分原话、摘要与验收，团队按尝试列出模型、回执、报告和已知用量。记录可按 R/T、模块、会话、提交或正文检索。浏览器可见时每 5 秒检查本机工程快照，不询问 AI、不派发任务。

- 工程 DAG 独立按 T 的直接依赖从左到右排列，按 R 筛选保留跨需求上游。卡片可打开任务书与证据。修改计划在主会话说出变化，由内核校验后重算。
- 架构页由当前项目的 `architecture` 输入生成，按各业务最宽层排版，能力只出现一次。选择共享节点展开跨区线；拖动背景、滚轮缩放或适应画布。现状必须列出存在的源码，指纹变化不自动改写架构。目标与候选不是确认基线。
- 未创建工程计划的 v1 项目保留原页面。Git、文档仍走原只读接口。Web 不直连 PI 会话，不假设存在浏览器跳转协议。

## 自动推进的边界

`advance` 在锁内提交整批只读预留，输出携带尝试幂等键的 SessionTask 参数；`bind` 保存真实回执。技能驱动主会话调用宿主，内核本身不发模型请求。`receive` 校验目标会话、消息、回合和终态，去重后进入待验证；中断保留占位。失败原因与旧尝试均保留，局部重规划使受影响的下游验收失效。`review` 后重新计算直接就绪项。带 Git 记录的 `deliver` 还需要真实受管协调工作区、干净且已验证的完整 HEAD 和 gitTaskId。

### 0.17.0：不再只依赖通知队列

PI 适配器 `pi-completion.ts` 在当前对话的 `engineering/collect` 调用内订阅已绑定工作。调用参数为最新 `expectedRevision` 和 `input:{requirement:"R001",timeoutMs:40000}`。仅 PI 使用；MCP 和浏览器不能发起宿主收取。无需新增权限。宿主侧依据为 `vastsa/PI-Desktop@b24bb2a` 的 `docs/spec/07-plugins/03-plugin-api.md`、`session-collaboration.ts` 与 `session_collaboration/mod.rs`，编排插件为 0.9.1。

- 先检查原回执；若尚未结算，等待匹配 `session:turnEnded`，再读 `session/collaboration/result`。事件先于落盘或丢失时，到期只做一次兜底核对。等待窗口 0–45 秒，不在模型里循环查询；等待期间不占用项目锁。0 表示只读取一次。
- 仅接受当前主会话、编排插件、目标会话、消息 ID、尝试以及已绑定回合一致的结果。`reports` 进入待验证，`unavailable` 保留原尝试；过期修订、切换项目、取消和卸载会中止。重复回调先对账，不重复派发。
- 旧宿主或未加载插件时，允许显式等待且主动关闭该次回调的短工作可用单次 `SessionTask.wait`，固定一个 sessionId 与原 messageId，把返回的 `results` 和 `workers` 交给 `receive`。超时不是失败；继续独立工作，无可执行项时等待宿主事件或下次接续。长任务保留完成通知。
- 完成通知曾停在 queued。当前回合内收取不等于能强制启动新回合；超出等待窗口、应用退出或宿主不唤醒时，不保证无人值守。PI spawn 继承主项目，未提供可验证 cwd 隔离，保留只读并行、主会话受管串行写入。不会修改宿主或读取聊天数据库。

安装验收：在 PI 插件页手动导入本版 `.piplug` 并审阅权限，保留 Session Orchestrator。以两个独立只读任务和一个汇合任务做试验；检查 `collect` 返回的 `reason`（snapshot、event、deadline 或 idle）、回执绑定和验收前后就绪项。只有实际收到 event 才能证明该宿主的事件路线。
