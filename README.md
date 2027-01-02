# PI Agent Governance

**Super Agent · 0.17.0**：在当前 AI 对话里提出开发目标，主会话负责整理需求、规划依赖、组织执行、收集验证证据并交付。工作台只读，用户无需建卡。见 [设计与使用](docs/reference/super-agent.md)。

**Windows x64 · Rust / Wasm `0.15.0-alpha.3`**：按 [云构建与下载](docs/ops/rust-cloud.md) 获取校验后的 `governance.exe` 或了解原生 PI-Desktop 预览包。无需本机编译。独立运行 `governance.exe --workspace D:\work\project --serve`，或换用 `--mcp` 接入宿主。

PI 与 Node MCP 版 `io.github.tonkic.agent-governance` · **0.17.0**。独立原生预览不含工程内核，共用插件身份，请勿重复安装。

## 快速上手

1. **接入 Antigravity / CLI**：按 [MCP 与 Skill](docs/start/mcp.md) 将 `mcp/clients/antigravity.json` 合并到 `~/.gemini/config/mcp_config.json`。在对话中说“打开当前项目工作台”（自动调用 `governance_ui` 的 `open`）。
2. **接入 PI-Desktop**：安装 `plugin/dist/` 下的 `.piplug` 包。打开项目后按 **Alt+空格** 搜索“Agent 项目治理”，或按 **Ctrl+Shift+P** 直接打开工作台。
3. **日常协作**：例如“用 Super Agent 增加每日任务完成通知，完成后给我测试结果”。PI 使用 SessionTask 派发，当前回合可按事件收取已绑定报告；超时、重启或未唤醒时保留原回执对账。不需要用户建卡或逐项催办。
4. **多端协作**：用 `collaboration-cli` 绑定 GitHub 权威分支；本地提交后推送独立分支提 PR。详见 [GitHub 权威协作](docs/guides/collaboration.md)。

## 只读工作台

| 视图 | 用途 | 关键特性 |
| --- | --- | --- |
| **工程** | 总览、需求、工程 DAG、看板、AI 团队、记录 | 从同一份任务快照追踪执行和交付；未迁移项目保留旧三栏 |
| **项目架构** | 分层能力、共享模块与源文件 | 业务分区、选择查看跨区关系；旧指纹与设计记录保留 |
| **Git** | 浏览本地提交历史 | `main` 主轴固定居中，悬停看摘要，点击看父提交与文件差异 |
| **项目文档** | 分类阅读项目说明 | 按 4 类目录展示中文标题与路径，提供可视化选读卡、阅读进度条与标题搜索 |

## 兼容版本的云端检查

以下由 GitHub Actions 在独立 runner 中执行，下载程序的机器无需运行这些步骤：

```powershell
npm run check -- --scope docs    # 检查文档行数、内部链接并生成 plugin/docs/
npm run check -- --scope reader  # 运行文档阅读器局部测试
npm run check -- --full          # 运行完整构建、单元与浏览器回归
```

通用分发包可执行 `npm run build:distributions -- mcp-skills` 构建；PI-Desktop 安装包在宿主内用官方 `PluginCheck` / `PluginPack` 生成。详见 [开发](docs/ops/development.md)、[产物与安装](docs/ops/publishing.md)、[交付规则](docs/ops/releasing.md)。

## 文档导航

- **入门与工作台**：[文档总览](docs/README.md) · [MCP 与 Skill](docs/start/mcp.md) · [浏览器工作台](docs/start/web-console.md)
- **日常工作流**：[面向文档开发](docs/guides/doc-driven.md) · [文档同步规则](docs/guides/documentation.md) · [Git 协作](docs/guides/git.md)
- **接口与历史**：[系统架构](docs/reference/architecture.md) · [治理接口](docs/reference/governance.md) · [看板接口](docs/reference/project.md) · [变更记录](notes/README.md) · [Agent 入口](AGENTS.md)

## 安全与边界

- **本地私有连接**：工作台仅监听 `127.0.0.1`，一次性访问令牌直接交由浏览器保存，不写入聊天日志；请勿转发端口或配置公网代理。
- **严格只读**：网页拒绝一切写入操作；项目修改留在原宿主执行，受确认、修订版本与路径锁保护。
- **版本迁移**：从旧 ID `pi.agent-governance` 升级前，先备份 `STATE.json` 与 `.governance/` 并停用旧插件。
