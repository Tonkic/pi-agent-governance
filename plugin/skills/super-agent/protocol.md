# 主会话执行协议

调用 `governance`：`{"action":"engineering","operation":"snapshot"}`。变更带最新 `expectedRevision` 和 `input`，每次响应含下一份快照。冲突重读，比对已有结果而非重放副作用。

- plan：input 为 `{request,title,summary,analysis,goal,scope,nonGoals,criteria,modules,tasks}`。tasks 每项 `{key,title,description,role,deps,writes,inputs,constraints,deliverable,criteria,modules}`。列表字段均为字符串数组；deps 用本批 key 或已有 T 号，writes 是 scope 内仓库相对文件或以 / 结尾的目录，省略即只读。旧项目先确认旧写端已停，由主会话完成迁移，不能自造批准。
- 默认调用 advance `{capacity,model?,estimate?,requirement?}`（去掉可选字段名中的问号），按 SessionTask.list 剩余槽位、预算和本项目策略一次原子预留。拿到 dispatches 后由你直接逐条调用 SessionTask(dispatch)，不要让用户转发、确认或自己建会话。立即按 task、attempt 和真实回执 bind。保留未返回回执的占位，绝不因未知重派。只有单个任务或主会话本地工作才用 reserve。
- 有其它独立工作先做。剩余只依赖 PI 报告时，用最新 revision 调一次 collect `{requirement:"R001",timeoutMs:40000}`（用实际需求号，0 只核对已有结果，最长 45000 ms）。只收已绑定尝试。reports 是已落盘结果，不重复 report；逐项读报告核对，执行 review 后再 advance。单个失败不阻塞其它就绪工作。只有收到新的事件或刚完成新工作后才再次接续，不循环等待。
- 插件未安装或没有 collect，且宿主允许显式等待时，短任务可在 spawn 时选 notifyOnCompletion:false，绑定后用一次 SessionTask.wait（单个 sessionIds + 原 messageId，timeoutMs:45000）。将脱敏的 `{action:"wait",timedOut,results:[{ready,message}],workers:[worker]}` 作为 receive 的 input。宿主禁止等待已开启通知的任务时遵守宿主约束。不要关闭长任务的完成通知。
- 收到通知或恢复时，先看 snapshot。已验收的忽略；待验证项直接核验；仍在执行的按原 sessionId/messageId 定点回读一次 result 并 receive，或用 collect 超时 0。超时未决不标失败、不重新派发、不重复查。unavailable 时排查宿主、身份和脱敏问题，不用模型补写结果。正文必须带正确任务号和尝试标识。不要保存无关聊天、密钥或私有推理。
- architecture：提交 `{nodes:[{id,title,layer,group,description,term,files,kind,deps}]}`；layer 为 0/1/2，group 为业务节点 id，kind 为 actual/target/candidate。按模块 id 关联需求任务。只有证据支持时才标 actual。
- 从 ready 取任务。PI 可用时先用 SessionTask models、list 核实可用模型及并发。reserve `{task:"T001",provider:"pi",model,capacity}`，capacity 为剩余宿主槽位。无隔离的 PI 只接只读任务；主会话自行执行用 provider:"local"。程序保留 attempt 并返回 dispatch；使用原样参数调用 SessionTask，再 bind `{task,attempt,sessionId,messageId,turnId,model}`，取真实回执。不要以消息 ID 充当会话 ID。
- 子会话报告或本地结果 → report `{task,attempt,version,sessionId,messageId,outcome,output,evidence,files,commit,branch,artifacts}`，outcome 为 completed/failed/cancelled。先检查对应任务和版本。核实后 review `{task,attempt,passed,evidence,review}`，失败需 reason。通过后按消息 ID 执行 SessionTask accept。retry / block / cancel / replan 使用 `{task,reason}`；replan 另给 deps（T 号），可改 owner。重算后仅处理受影响任务。
- 重启、超时、失联或通知排队：恢复时按 sessionId + messageId 定点核对 status/result 与工作区，未决保留，不轮询、不重派。已知未发出或终止后用 reconcile `{task,attempt,reason,terminal:true}`，再 retry。收到旧消息不覆盖新尝试。必要时 send 追问同一工作或 cancel 后核对终态；不要把 supervise 当轮询。
- 写入遵守仓库 Git 规则，先 git_status 和 git_create，核对 cwd、授权路径、git_diff，commit 绑定任务号和尝试，验证实际 HEAD 并 git_verify。最终组合重新验证，deliver `{requirement:"R001",evidence,summary,gitTaskId,commit}`，使用干净、已验证的协调工作区及完整 SHA。非 Git 任务省略 Git 两字段。禁止代替人授权。
