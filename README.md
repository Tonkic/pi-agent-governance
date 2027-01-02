# Agent Forge · 智能体工坊

**0.24.0** · 你提出需求，Super Agent 组织开发和验证。从主项目或任一 Git 工作树打开工作台，即可查看同仓库各分支的需求、进度和交付证据。执行与验收仍在来源工作树进行。

Agent Forge 支持 PI-Desktop 和 MCP 客户端。已有安装可直接沿用原工具配置、Skill 和本地项目档案。

## 快速开始

1. PI-Desktop 在插件页导入官方 `.piplug` 并审阅权限。Antigravity、Codex、Claude Code 和 Pi 使用 [MCP 与 Skill](llmdoc/hosts/mcp.mdx)。独立的 [Rust/Wasm 预览](llmdoc/hosts/rust-cloud.mdx) 不含工程内核，勿重复安装同 ID 插件。
2. 在项目对话中说：“用 Super Agent 增加每日任务完成通知，完成后给我测试结果。”主会话读取项目规则、查找知识、拆分必要工作，不要求你维护任务表。
3. 想看进展再说“打开当前项目工作台”。[工作台](llmdoc/workbench/web-console.mdx) 只设项目总览、工程 DAG、项目架构、开发记录、项目文档和 Git。点击总览中的需求查看任务和验收详情。只监听 `127.0.0.1`，不要分享私有链接或转发端口。
4. 在「项目架构」按业务查看支撑能力和具体接口，点击接口了解功能、输入、输出和解决的问题。切换「全景画布」可缩放和拖动。Agent Forge 自身的[三层图与接续方法](llmdoc/architecture.mdx#项目架构图)不作为其他项目的默认数据。

## 自举开发

本仓库用 Agent Forge 管理自己的开发。日常任务在本地 `main` 直接开发和验收；需要隔离时仍使用独立工作树。其他项目须明确授权才启用 [主线直开发](llmdoc/collaboration/git.mdx)。在 Windows 上，`npm run dev:sync` 运行完整构建和测试，通过后才同步到 `%LOCALAPPDATA%\AgentForge\dev`。首次在 PI 的插件页选择“加载本地开发插件”，指向这个目录并审阅权限。之后无需每轮导入安装包。查看与回退：`npm run dev:status`、`npm run dev:rollback`。详见[本地热更新](llmdoc/delivery/publishing.mdx)。

## 开发和接续

- [工程工作流](llmdoc/engineering/super-agent.mdx) · [架构](llmdoc/architecture.mdx) · [项目记忆](llmdoc/knowledge/maintenance.mdx) · [Agent 入口](AGENTS.md)
- [受管 Git](llmdoc/collaboration/git.mdx) · [GitHub 权威协作](llmdoc/collaboration/authority.mdx) · [变更记录](notes/changes.md)
- [开发](llmdoc/delivery/development.mdx) · [分发与安装](llmdoc/delivery/publishing.mdx) · [版本交付](llmdoc/delivery/releasing.mdx)

Node.js 22+ 与 Git。首次运行 `npm ci`。`npm run check -- --scope docs` 检查知识文档与派生安装说明；公共改动运行 `npm run check -- --full`。PI 包只用宿主官方 PluginCheck / PluginPack，通用包用 `npm run build:distributions -- mcp-skills`。

项目知识由 `llmdoc/` 按主题组织，版本台账和实时任务状态分开。迁移前停止旧写端并备份 `STATE.json` 和 `.governance/`。主会话不自动推送、合并 main、安装插件或清除旧会话。
