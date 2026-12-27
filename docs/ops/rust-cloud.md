# Rust 原生版与 GitHub 云构建

Windows x64 原生预览版 `0.15.0-alpha.1` 从 `scripts/rust/` 构建。独立程序不依赖 Node、Cargo 或开发目录；Git 视图需 PATH 中有可信 Git。仅在可信本地项目使用。

## 云端构建、本地下载

1. 向 `agent/rust-cloud` 推送已审查的提交，触发 `.github/workflows/rust-cloud.yml`。工作流合入默认分支后也支持 `main` 和手动触发，不创建 Release，不写回仓库。
2. Windows runner 用锁定依赖测试并构建 EXE，再运行原生与兼容实现的对照测试。Linux runner 校验原有双宿主实现及分发包。只上传程序、清单和兼容分发包，不上传依赖目录或 `target`。Actions 产物保留 14 天。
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

## 兼容边界

这是独立 Rust 预览版，不是重命名的 PI 插件。HTTP 服务、工作区读写、Git、MCP 由 Rust 执行；网页仍用内嵌的原浏览器资源。PI-Desktop 连接器、独立 GitHub 权威协作 CLI 和宿主 Hook 仍由 0.14.0 兼容包提供。API 名称相同不代表所有边界场景已等价；不要删除依赖旧接口的宿主安装。
