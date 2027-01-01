# 主会话执行协议

调用 `governance`：`{"action":"engineering","operation":"snapshot"}`。变更带最新 `expectedRevision` 和 `input`，每次响应含下一份快照。冲突重读，比对已有结果而非重放副作用。

- plan：input 为 `{request,title,summary,analysis,goal,scope,nonGoals,criteria,modules,tasks}`。tasks 每项 `{key,title,description,role,deps,writes,inputs,constraints,deliverable,criteria,modules}`。列表字段均为字符串数组；deps 用本批 key 或已有 T 号，writes 是 scope 内仓库相对文件或以 / 结尾的目录，省略即只读。旧项目先确认旧写端已停，由主会话完成迁移，不能自造批准。
- architecture：提交 `{nodes:[{id,title,layer,group,description,term,files,kind,deps}]}`；layer 为 0/1/2，group 为业务节点 id，kind 为 actual/target/candidate。按模块 id 关联需求任务。只有证据支持时才标 actual。
- 从 ready 取任务。PI 可用时先用 SessionTask models、list 核实可用模型及并发。reserve `{task:"T001",provider:"pi",model,capacity}`，capacity 为剩余宿主槽位。无隔离的 PI 只接只读任务；主会话自行执行用 provider:"local"。程序保留 attempt 并返回 dispatch；使用原样参数调用 SessionTask，再 bind `{task,attempt,sessionId,messageId,turnId,model}`，取真实回执。不要以消息 ID 充当会话 ID。
- 子会话报告或本地结果 → report `{task,attempt,version,sessionId,messageId,outcome,output,evidence,files,commit,branch,artifacts}`，outcome 为 completed/failed/cancelled。先检查对应任务和版本。核实后 review `{task,attempt,passed,evidence,review}`，失败需 reason。通过后按消息 ID 执行 SessionTask accept。retry / block / cancel / replan 使用 `{task,reason}`；replan 另给 deps（T 号），可改 owner。重算后仅处理受影响任务。
- 重启、超时、失联或通知排队：恢复时按 sessionId + messageId 定点核对 status/result 与工作区，未决保留，不轮询、不重派。已知未发出或终止后用 reconcile `{task,attempt,reason,terminal:true}`，再 retry。收到旧消息不覆盖新尝试。必要时 send 追问同一工作或 cancel 后核对终态；不要把 supervise 当轮询。
- 写入遵守仓库 Git 规则，先 git_status 和 git_create，核对 cwd、授权路径、git_diff，commit 绑定任务号和尝试，验证实际 HEAD 并 git_verify。最终组合重新验证，deliver `{requirement:"R001",evidence,summary,commit}`。禁止代替人授权。
