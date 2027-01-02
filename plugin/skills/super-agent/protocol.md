# 一次性只读委派

调用 governance：`{action:"engineering",operation:"snapshot",input:{compact:true}}`。写入带最新 expectedRevision。在 `input` 内传 `compact:true` 请求简短回执；需要具体旧证据再看完整快照。过期先核对，禁止盲目重放。

Git 工程快照自动汇总关联工作树。带 `@短标识` 的 R/T 是只读进度；按 `worktrees` 核对来源，在对应工作树用 `input.localOnly:true` 取本地快照后接续，不删后缀猜任务，不在主目录重建已有需求。`ready` 和 `recovery` 仅属当前目录；`viewRevision` 仅用于显示，写入用 `revision`。

1. `plan` 的 input 为 `{request,title,summary,goal,analysis,scope,nonGoals,criteria,modules,tasks}`；保持原话与摘要分开。tasks 项 `{key,title,description,role,deps,writes,inputs,constraints,deliverable,criteria,modules}`。列表字段为字符串数组，deps 用同批 key 或已有 T 号。inputs 放精确仓库相对源码路径或 `llmdoc/<主题>/<文档>.mdx`。writes 是 scope 内文件或尾斜杠目录。旧看板切换先停旧写端。
2. `advance` 输入 `{requirement:"R001",compact:true}`，只预留就绪只读任务。用返回的 dispatch 直接调用宿主 **Task**，不得传 model、resume 或改写范围。每项用 `bind {task,attempt,delegationId}` 保存 Task 返回的真实 ID。写入、命令、测试和宿主没有 Task 时，主会话用 `reserve {task}`，不委派。配置预算后提供 estimate。先做其它独立工作，不轮询；宿主要求结束回合接收时遵守其规则。
3. 子代理回传后核对 delegationId、任务和尝试；`report {task,attempt,version,delegationId,outcome,output,evidence,artifacts}`。本地执行省略 delegationId，附 files、branch、commit。outcome 为 completed/failed/cancelled。output 首 320 字为下游摘要。`review {task,attempt,passed,evidence,review}`，失败写 reason。只要直接前置通过就继续执行；已结束不等于已验收。
4. 失联用 `unknown {task,attempt,reason}`，重开看 recovery，核实已终止或未发出后 `reconcile {task,attempt,reason,terminal:true}`，再 `retry {task,reason}`。不能确定则保留占位。未决旧版会话仅凭原始回执收尾。`block/cancel/replan` 传 task 与 reason；replan 另传 deps（T 号）。
5. 项目明确允许且任务无需隔离时，可在干净的主目录 `main` 用 `git_create`（`role:coordinator, directMain:true`）登记本地协调任务。先核对 `git_status`、范围和完整 HEAD；禁止该任务写入委派、合并或自动推送。其他情况用独立协调工作树。
6. `knowledge {files}` 为只读路由；按返回路径读必要正文，核实源码，更新已有知识而非一任务一文档。`architecture {nodes}` 按业务/抽象/实现层 0/1/2 及 group、deps、kind、files 保存。Git 项目按受管规则核对分支、范围、差异、实际 HEAD 和验证；`deliver {requirement,summary,evidence,gitTaskId,commit}`。非 Git 项目可省略后两项。

分层图从独立业务出发，业务依赖支撑能力，能力依赖具体接口；用 `group` 指向主责业务 ID，共享节点只建一次。按业务功能命名接口，不用算法、存储机制或文件名代替功能。`description` 写功能，`layer:2` 可附 `contract:{entry,input,output,problem}`，分别写真实入口、输入、输出、解决的业务问题，四项均为非空文本。`kind:actual` 须列出已核实的源码 `files`。只在目标工程显式保存，不把别的项目或示例图当成本地事实。
