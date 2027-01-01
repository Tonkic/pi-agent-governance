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
