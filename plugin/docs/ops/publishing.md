<!-- Generated from docs/ by scripts/build-docs.cjs. Do not edit. -->
# 产物与安装 / Distributions

支持**通用 MCP＋Skills＋本地 Web 工作台包**（兼容 **Antigravity**、Codex、Claude Code、Pi）与 **PI-Desktop 官方 `.piplug` 安装包**。当前版本 **0.22.0** 的两个分发包共用 Super Agent、工程调度、治理命令契约和工作区存储模块，继续使用 TypeScript 编译产物，不包含 Rust 实验程序，也不要求用户安装 Rust；见 [交付规则](releasing.md)。

插件与通用包均内置本地只读浏览器服务和界面，日常使用无需克隆本源码仓库。GitHub 协作绑定与推送日志仅保存在忽略的 `.remote-local/`，不进入任何分发包；见 [权威协作](../guides/collaboration.md)。

## 构建目标

在干净、已构建且已审查的提交上执行：

```powershell
# 先完成对应范围检查；公共改动与版本交付跑一次完整检查
npm run check -- --full
# 在 Antigravity / 任意本地开发环境可单独构建并验证通用 MCP/Skills 包
npm run build:distributions -- mcp-skills
# 在已使用官方 PluginPack 更新 plugin/dist/*.piplug 后，可构建并核对全部双目标产物
npm run build:distributions
```

输出位于忽略的 `build/distributions/`，未知文件或符号链接立即阻塞。普通 `npm run build` 会清理 `build/`，请先跑完检查再生成分发包。

| 目标 | 输出与双宿主分工 |
| --- | --- |
| `mcp-skills` | `agent-governance-mcp-skills-VERSION.tgz`；由 `npm pack --ignore-scripts` 生成，供 Antigravity / CLI 宿主直接使用，不发 npm |
| `pi-desktop` | `io.github.tonkic.agent-governance-VERSION.piplug`；严格校验 `plugin/dist/` 中由 PI-Desktop 官方 `PluginPack` 生成的已提交包，禁止用脚本自制 |
| 两者共同输出 | `asset-manifest.json` 与 `SHA256SUMS`，绑定版本、完整来源 SHA、大小与 SHA256 |

通用包内置 `npm-shrinkwrap.json`（由根锁文件派生）、MCP/Web/协作入口、共享治理核心、规范 Skill（含许可与参考资料）、`mcp/clients/`（含 `antigravity.json`、`codex.toml`、`claude-code.json`、`pi.json`）及只读工作台静态资源；排除宿主私有数据与测试文件。

## 通用包安装（Antigravity / Codex / Claude Code / Pi）

1. 校验 `SHA256SUMS`，解压到可信目录（需 Node.js 22+ 与 Git），在 `package/` 下运行 `npm ci --omit=dev --ignore-scripts`。
2. 按 `mcp/clients/` 示例将 `node`、`build/mcp/server.js` 和项目绝对路径合并到宿主配置（Antigravity 合并至 `mcp_config.json`，并自动读取项目 `AGENTS.md`）。
3. 可选将 `plugin/skills/architecture-copilot/` 复制到宿主支持的技能目录。
4. 在原会话请求调用 `governance_ui`（`action: "open", confirmed: true`）打开只读浏览器工作台；详细配置见 [MCP与Skill](../start/mcp.md)。

## PI-Desktop 官方包检查

Community ID：`io.github.tonkic.agent-governance`；源码仓库：`Tonkic/pi-agent-governance`。

1. 在 Antigravity 或本地完成源码、生成文档（`plugin/docs/`）与 `npm run check -- --full` 检查（测试与日常 `Tests` CI 不依赖提前重打 `.piplug`）。
2. 需要交付或更新 PI-Desktop 插件时，在 PI-Desktop 内运行官方 **PluginCheck / PluginPack** 生成当前版本 `.piplug` 并提交至 `plugin/dist/`，不得用脚本伪造 ZIP。
3. `verifyPi` 与发布 CI 会逐文件比对 ZIP 条目、版本、`manifest.json` 权限与最新源码（仅容许 CRLF→LF 归一化），不一致立即拦截。

## 本机开发热更新（Windows）

首次运行 `npm run dev:sync`。它执行与 `npm run check -- --full` 相同的检查，全部通过才更新 `%LOCALAPPDATA%\AgentForge\dev`。只有本地显式使用这个命令才会同步，普通构建、局部测试和 CI 不改开发副本。若使用本机 Chrome，可先把 `PI_BROWSER` 设为其绝对路径。

1. 在 PI-Desktop 插件页的“更多”中选择加载本地开发插件，选择上面的 **dev 根目录**，审阅权限。不要选源码 `plugin/`、`dist/` 或某个版本子目录。已有包与开发版使用相同 ID，只选一种来源，不同时注册；不需要手动改注册表。切换来源前备份本机工程档案。
2. 此后在对话中委托改进 Agent Forge。主会话用 `npm run dev:sync` 验证并同步，PI 负责监听和重载。同步成功只证明文件已切换，不代表 PI 加载成功。重载会回收旧插件进程与工作台服务，必要时重新打开工作台。不要在插件正执行关键操作时切换。
3. `npm run dev:status` 复核当前开发副本及内容摘要，不查询安装状态。`npm run dev:rollback` 核对并切回前一个内容版本；首次部署没有前版。切换后在 PI 中核对版本、工具和 Skill。若宿主未开启监听，在开发插件菜单手动重新加载。

开发目录固定不替换。`dist/<内容摘要>/` 只保存通过校验的白名单快照；测试前后比对所有包文件，写入后重新散列，最后原子替换根清单。相同内容不改清单。旧快照保留，不自动清理。已改动的受管文件、陌生目录、链接、并发占锁、权限声明变化会阻止切换。不要强行清锁或覆盖手工文件；新增权限必须重新审阅。该机制不访问市场、不回写宿主配置、不替代官方打包。

## 安装与更新边界

- PI-Desktop 用户在插件页手动安装/更新并确认权限（`ui.panel`/`ui.view` 仅用于轻量打开入口，`shell.openExternal` 仅打开本地私有工作台链接），不自动静默安装。旧 ID `pi.agent-governance` 升级前先备份 `STATE.json` 与 `.governance/` 并停用旧插件。
- `0.11.0+` 已从源码和清单彻底移除 `ssh2` 动态 `eval` 依赖；待在 PI-Desktop 用官方 `PluginPack` 生成当前版本包并同步 `main` CI 后，可按正常规则核对并提交一次市场。
