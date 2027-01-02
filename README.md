# PI Agent Governance · Super Agent

**0.18.0** · `io.github.tonkic.agent-governance`。在原对话提出目标，由主会话实施、验证和交付。复杂工作只委派临时只读子代理；不创建持久子会话，不需要安装 Session Orchestrator。没有 Task 工具时由主会话直接做。

## 快速开始

1. PI-Desktop 在插件页导入官方 `.piplug` 并审阅权限。Antigravity、Codex、Claude Code 和 Pi 使用 [MCP 与 Skill](llmdoc/hosts/mcp.mdx)。独立的 [Rust/Wasm 预览](llmdoc/hosts/rust-cloud.mdx) 不含工程内核，勿重复安装同 ID 插件。
2. 在项目对话中说：“用 Super Agent 增加每日任务完成通知，完成后给我测试结果。”主会话读取项目规则、查找知识、拆分必要工作，不要求你维护任务表。
3. 想看进展再说“打开当前项目工作台”。[工作台](llmdoc/workbench/web-console.mdx) 展示需求、工程 DAG、任务、活跃团队、分层架构、历史证据、Git 和文档。只监听 `127.0.0.1`，不要分享私有链接或转发端口。

## 开发和接续

- [工程工作流](llmdoc/engineering/super-agent.mdx) · [架构](llmdoc/architecture.mdx) · [项目记忆](llmdoc/knowledge/maintenance.mdx) · [Agent 入口](AGENTS.md)
- [受管 Git](llmdoc/collaboration/git.mdx) · [GitHub 权威协作](llmdoc/collaboration/authority.mdx) · [变更记录](notes/changes.md)
- [开发](llmdoc/delivery/development.mdx) · [分发与安装](llmdoc/delivery/publishing.mdx) · [版本交付](llmdoc/delivery/releasing.mdx)

Node.js 22+ 与 Git。首次运行 `npm ci`。`npm run check -- --scope docs` 检查知识文档与派生安装说明；公共改动运行 `npm run check -- --full`。PI 包只用宿主官方 PluginCheck / PluginPack，通用包用 `npm run build:distributions -- mcp-skills`。

项目知识由 `llmdoc/` 按主题组织，版本台账和实时任务状态分开。迁移前停止旧写端并备份 `STATE.json` 和 `.governance/`。主会话不自动推送、合并 main、安装插件或清除旧会话。
