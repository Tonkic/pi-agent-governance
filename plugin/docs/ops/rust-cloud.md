<!-- Generated from docs/ by scripts/build-docs.cjs. Do not edit. -->
# Rust 原生版与 GitHub 云构建

Windows x64 原生预览版 `0.15.0-alpha.3` 从 `scripts/rust/` 构建。下载的单个 EXE 不依赖 Node、Cargo、源码目录或已安装的 PI 插件。Git 功能需 PATH 中有可信 Git。仅在可信本地项目使用。

## 云端构建、本地下载

1. 向 `agent/rust-cloud` 推送已审查的提交，触发 `.github/workflows/rust-cloud.yml`。工作流合入默认分支后也支持 `main` 和手动触发，不创建 Release，不写回仓库。
2. Windows runner 先按锁文件将 `ui/` 的 Rust 代码编译成 Wasm，校验固定版本 wasm-bindgen 的 SHA256，再嵌入原生 EXE。执行 Rust 测试、接口对照和 Chrome 回归。Linux runner 校验历史兼容实现及分发包。产物保留 14 天，不含依赖目录或 `target`。
3. 在本机 Windows PowerShell 中登录 `gh`，进入包含此脚本的受信任检出目录。使用本次推送的完整 SHA 和对应运行编号，不按最新版本猜测。新目标目录必须不存在：

```powershell
$commit = git rev-parse HEAD
$dest = Join-Path $env:LOCALAPPDATA "AgentGovernance\$commit"
.\scripts\get-cloud.ps1 -RunId <运行编号> -Commit $commit -Destination $dest -Smoke
& "$dest\governance.exe" --workspace $PWD.Path --serve
```

下载脚本检查来源仓库、分支、运行结果、SHA、尝试编号、GitHub 压缩包摘要和 EXE 哈希。`-Smoke` 只运行 `--version`。构建失败或校验不符时停止，不回退到本机编译。

## 运行方式

- `--workspace <绝对路径> --serve`：启动仅绑定 `127.0.0.1` 的只读工作台，用系统浏览器打开终端显示的私有链接。不要把链接写入日志或转发端口。按 Ctrl+C 停止。
- `--status`、`--project` 替换 `--serve`：查看状态或带指纹核对的项目快照，不初始化项目。`--query` 从标准输入读取一个只读 `{channel,payload}` 请求。
- `--command`：从标准输入读取单个治理 JSON 命令。`--mcp`：在宿主内作为 stdio 服务运行。两者允许受限写入，不能连接到网页接口。只对明确批准的操作调用写入命令。
- `governance` 的 25 个动作包含任务生命周期、看板、源码图、设计草案与受管 Git；`governance_ui` 提供确认打开、关闭和状态。MCP 提供固定的技能资源与提示。设计确认不属于 Agent 权限。
- 状态与看板写入使用 `.governance.lock` 和修订校验；Git 使用公共目录登记、路径范围、差异快照和独立锁。仅允许已验证 worker 合入所属协调分支。不得自动推送或合并主分支。
- 原生版对敏感文件、路径、预算和异常记录可能比兼容版更严格。跨版本操作前先取当前快照，不要忽略任何拒绝或手改登记。
- `--hook codex` 或 `--hook claude-code`：从标准输入读取 SessionStart / UserPromptSubmit，最多 64 KiB、3 秒。仅输出最近已初始化项目的任务元数据，不跨越嵌套仓库。`--host claude-code` 从 `CLAUDE_PROJECT_DIR` 取得 MCP 根目录。
- `--workspace <绝对路径> --action authority|bind|inspect|read|publish|reconcile`：沿用[权威协作](../guides/collaboration.md)的 JSON 输入及日志格式，用 EXE 代替 `node build/plugin/collaboration-cli.js`。令牌仅由 stdin 提供；绑定故障不降级，未决推送只核对不重放。

支持 stdio MCP 的客户端可将 `command` 设为已校验的 `governance.exe` 绝对路径，`args` 设为 `["--workspace", "D:/work/project", "--mcp"]`。不同项目单独配置，勿与旧服务重复注册。

## PI-Desktop 原生预览包

- 云端从 `scripts/rust/desktop/` 分别编译宿主与启动面板的 Rust/Wasm，配合 `governance.exe`、原有工具声明和技能，输出 `pi-native-inputs-<提交>-<尝试>`。这份目录不是安装包；只在核验 Actions 来源、摘要与 EXE 一致性后交给 PI-Desktop 官方 `PluginCheck`、`PluginPack`，不手工制包。
- 使用同一插件 ID，不能与旧版并行注册。安装仅由用户明确操作。要求 Windows x64、支持 Wasm 的宿主和面板、宿主允许调用包内 EXE 及本地 Git。安装前备份原包和治理数据；模拟宿主测试不代表实际安装验收。
- 主入口仅桥接 PI 回调与包内固定 EXE 路径；Rust 校验调用会话、项目切换和面板修订。宿主调用本地进程不经过宿主文件或命令网关。只在信任项目和程序时授予工具注册、会话元数据、Skill 和浏览器权限。
- 面板只显示项目、刷新和打开。只允许显式打开私有链接；切换工作区、卸载、管道断开或页面租约到期时回收服务。验证失败不自动回退到旧实现。

## 兼容边界

服务端、治理命令、工作台及原生插件交互使用 Rust。浏览器和 PI 宿主仍需 HTML、CSS、JS 加载入口及生成的 Wasm 绑定；原生版不加载 `plugin/runtime/` 或 `web/bridge.js`。近期完成显示 5 条，可展开全部；架构页可切换任务状态流。文档支持字号、专注模式与清单内 Markdown 相对链接；外链和图片不加载，超过 4000 行展示纯文本。界面并非旧版逐像素复刻。

仓库中的 0.14.0 TypeScript 实现、官方 PI-Desktop 插件、Node 回归与兼容分发包仍单独保留；不要把它们当成原生版，也不要在未验证宿主替代入口前删除现用安装。
