# CI only. Adapt the existing plugin manifest and static assets, never create a .piplug here.
param([Parameter(Mandatory)][string]$Bindgen)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or !$env:CARGO_TARGET_DIR) {throw 'Cloud runner required'}
$dir='build/pi-native'
if(Test-Path $dir){throw 'Use a clean runner'}
New-Item -ItemType Directory "$dir/entry" | Out-Null
$manifest='scripts/rust/desktop/Cargo.toml'
$wasm="$env:CARGO_TARGET_DIR/wasm32-unknown-unknown/release/governance_desktop.wasm"
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path $manifest
if($LASTEXITCODE){throw 'Host compilation failed'}
& $Bindgen --target nodejs --no-typescript --out-dir $dir --out-name host $wasm
if($LASTEXITCODE){throw 'Host bindings failed'}
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path $manifest --features panel
if($LASTEXITCODE){throw 'Panel compilation failed'}
& $Bindgen --target web --no-typescript --out-dir "$dir/entry" --out-name panel $wasm
if($LASTEXITCODE){throw 'Panel bindings failed'}
Copy-Item build/native/governance.exe $dir
Copy-Item plugin/skills $dir -Recurse
Copy-Item plugin/entry/entry.css "$dir/entry/"
New-Item -ItemType Directory "$dir/renderer" | Out-Null
Copy-Item plugin/renderer/forge.svg "$dir/renderer/"
$index=Get-Content plugin/entry/index.html -Encoding utf8 -Raw
if(!$index.Contains('<script src="entry.js" defer></script>')){throw 'Panel entry changed'}
$index.Replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'").Replace("connect-src 'none'", "connect-src 'self'").Replace('<script src="entry.js" defer></script>', '<script type="module" src="entry.js"></script>') | Set-Content "$dir/entry/index.html" -Encoding utf8NoBOM
"import init from './panel.js'; await init();" | Set-Content "$dir/entry/entry.js" -Encoding utf8NoBOM
@'
'use strict';
const host = require('./host.js');
module.exports = {onLoad: () => host.onLoad(pi, require('node:path').join(__dirname, 'governance.exe')), onUnload: host.onUnload, onPanelInvoke: host.onPanelInvoke};
'@ | Set-Content "$dir/main.js" -Encoding utf8NoBOM
$m=Get-Content plugin/manifest.json -Raw -Encoding utf8 | ConvertFrom-Json -Depth 100
$m.version='0.15.0-alpha.3'
$m.contributes.skills=@($m.contributes.skills | Where-Object id -ne 'super-agent')
$props=$m.contributes.agentTools[0].schema.properties
$props.action.enum=@($props.action.enum | Where-Object { $_ -ne 'engineering' })
$props.PSObject.Properties.Remove('operation')
$props.PSObject.Properties.Remove('input')
$m.safetyNotes='Windows x64 Rust preview. The host runs bundled WebAssembly and governance.exe directly via Node child_process without shell, outside host filesystem/exec gateways. Uses local Git. Requires trusted projects and Git configuration. Agent commands can modify local files, create branches/worktrees and commits, and integrate verified workers into coordinators. No remote push, automatic main merge, baseline approval or automatic installation. desktop.control checks bounded session/get metadata for the calling local agent only. Explicit Open uses shell.openExternal for a private 127.0.0.1 read-only service; workspace change or unload revokes access. Never forward the port. Includes opt-in architecture Skill.'
$m.i18n.en.safetyNotes=$m.safetyNotes
$m.i18n.'zh-CN'.safetyNotes='仅 Windows x64 的 Rust 预览版。宿主运行包内 WebAssembly，直接通过 Node child_process 调用包内 governance.exe，不经 shell 及宿主文件或命令网关。使用本地 Git，仅用于可信项目与配置。Agent 可修改本地文件、创建分支和工作区、提交并将已验证 worker 合入协调分支；不推送、不自动合入 main、不确认设计基线、不自动安装。desktop.control 仅用 session/get 核实本地调用会话。显式打开时通过 shell.openExternal 启动私有 127.0.0.1 只读工作台，切换项目或卸载回收，不转发端口。含按需架构 Skill。'
$m | ConvertTo-Json -Depth 100 | Set-Content "$dir/manifest.json" -Encoding utf8NoBOM
