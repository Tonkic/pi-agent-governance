# Agent 入口

**自举开发**：本仓库的产品变更默认由 Super Agent 在实际开发 worktree 用 `engineering` 记录需求、任务、验证和交付，优先使用兼容的已安装插件；宿主绑定其它工作区或版本不兼容时用当前工作区已构建的同一内核，不写错项目。读取 `snapshot` 优先 `input.compact:true`。临时只读核查用 `advance → Task → bind → report → review`，主会话负责写入。无实质改动不造卡。Windows 已授权的本地开发交付用 `npm run dev:sync` 一次执行完整检查并同步开发目录，等价于下述全检，不重复运行。未授权同步或 CI 仍只用普通检查。首次加载开发目录由用户在宿主确认；不代替人安装、授权或发布。

**本仓库 Git 默认**：日常获批需求直接在主目录的本地 `main` 由主会话开发。先 `git_status`，接续同一任务或在干净 HEAD 上 `git_create`（`role:coordinator, directMain:true`，限定范围）；按第 4 条审查、提交与验证。高风险、需隔离或写入委派改用独立协调工作树。不得自动推送或合并；本地开发授权不等于远程发布授权。

1. 先读 [STATE.json](STATE.json) 和 [README.md](README.md)，调用 governance 的 status；已绑定 GitHub 时先读[权威版本](llmdoc/collaboration/authority.mdx)。接续活动任务或已经批准的 followUp；无任务等待用户，不自造需求。写回前重读状态，不覆盖人工意图。
2. 当前知识只维护 `llmdoc/`。通过 engineering/knowledge 或 `llmdoc context --files <路径>` 找到所需主题，按 requires 补齐前置；未知入口先看[架构](llmdoc/architecture.mdx)。按实际影响同轮维护对应 `.mdx`，每篇 ≤100 行。重要踩坑仅在 notes/changes.md 写 1–4 行。见[文档维护](llmdoc/knowledge/maintenance.mdx)。不手改生成物。
3. [Super Agent](llmdoc/engineering/super-agent.mdx) 由当前主会话实施、测试、验收。独立核查用一次性只读 Task，不选模型、不复用、不另建持久会话。只读工作台不开放网页写入、远程控制或基线确认；PI 与 [MCP](llmdoc/hosts/mcp.mdx) 共用核心。
4. 小改定向测，公共、高风险、未知和版本交付跑一次 `npm run check -- --full`，合并只补测变化。所有修改经[受管 Git](llmdoc/collaboration/git.mdx)：先 git_status，审 git_diff 后 git_commit，实际 HEAD 上登记 git_verify。禁止自动 stash/reset/强推/丢弃用户修改；禁止未授权合入 main 或推送。外部既有 worker 仅能合入所属协调分支，写入型委派仍须先 git_create 独立 worktree 并显式设置 cwd 和 allowedPaths。
5. 获批后核实状态与看板，连续推进到完成、无可执行项、外部阻塞或需新授权。不建定时任务或递归会话。仍有总体阻塞不 close。按[交付规则](llmdoc/delivery/releasing.mdx)评估 SemVer，纯记录不升版。插件源码或文档变化必须用 PI-Desktop 官方 PluginCheck/PluginPack 更新 plugin/dist/，不自制包、不静默安装或发布。
