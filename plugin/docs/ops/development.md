<!-- Generated from docs/ by scripts/build-docs.cjs. Do not edit. -->
# 开发

**小改定向测，公共改动全面测；合并看实际变化，不重复测试。** 需要 Node.js 22+。修改 TS 或规范说明后构建，不手改生成 JS、manifest 或包内说明。

## 简洁流程

1. 确认目标，说明“改什么、影响哪里、测什么”。小任务默认由一个 Agent 直接完成，不额外拆分。
2. 修改并补测试。开发中运行新增功能和直接受影响的旧测试；不要每调一行就全量。
3. 完成后审查差异，更新必要说明，运行选定检查，再提交、合并、交付。
4. 提交本身不要求重跑；合并时核对实际变化。无变化复用已测内容的证据，冲突解决/并行组合只补测受影响部分。
5. 公共/安全/依赖/构建/未知改动及大版本交付，最终完整检查一次。拿不准就扩大范围，不能用“无Git冲突”当通过证据。

## 检查命令

首次或锁文件变化后执行 `npm ci`，无需每轮重新安装。`check` 每轮仅构建一次；完整浏览器检查同时生成行为证据，不再重复核心场景。

```powershell
# 局部开发：选直接相关的范围，可用逗号组合 docs,reader,entry
npm run check -- --scope reader
npm run check -- --scope entry
npm run check -- --scope docs
# 仅完成记录：JSON结构与差异检查，无构建、依赖安装或产品测试
npm run check -- --scope records
# 公共/高风险/未知改动、大版本，或手动兜底；无参数也默认完整
npm run check -- --full
# 根据两个已提交的完整SHA自动选范围；不包含尚未提交的修改
npm run check:plan -- --base BASE_FULL_SHA --head HEAD_FULL_SHA
npm run check -- --base BASE_FULL_SHA --head HEAD_FULL_SHA
```

| 范围 | 自动识别与实际检查 |
| --- | --- |
| records | STATE、看板、notes/changes下的md/png/html；检查JSON与差异，不跑产品测试 |
| docs | 根说明、docs及包内生成说明；构建一次，检查布局/链接/说明生成与分发，不开浏览器 |
| reader | 仅文档renderer及其两个局部浏览器用例；文档只读/HTTP测试＋原阅读/排版/共享壳层浏览器回归 |
| entry | 仅PI轻量页HTML/CSS/JS及其浏览器用例；入口单元和浏览器回归 |
| full | 共享renderer、后端、安全、依赖、版本、包、检查脚本/CI、未知文件：类型、一次构建、全部测试及行为/浏览器 |

- **范围映射**：固定在 `scripts/check-plan.cjs`；自动范围取完整差异并检查重命名两端，缺基准或异常一律回退 `full`。
- **CI 分级**：`records`/`docs`/局部范围跑 Linux，公共改动跑 Linux + Windows，`--ci` 校验生成文件零差异。
- **避免重复构建**：需要组合单元与浏览器检查时，直接运行一次 `npm run check -- --full`，勿串联 `npm test` 与 `test:browser`。

## 性能与可选 Rust 对照

- `npm run typecheck` 和 `full` 依照 `scripts/tsconfig.strict.json` 严格检查治理契约、状态模型、核心、工具声明、面板分派、只读 Hook、工作区存储和图模型。`test/command-types.ts` 用编译期反例防止放宽写入参数或增加确认权限。其余模块仍用原配置。
- 源码变更后先运行 `npm run build`。在本地已提交历史的仓库运行 `npm run bench:reads`，记录状态、看板、文档和 Git 首次读取、20 次暖请求中位数/P95、Git 调用次数及 Node 进程峰值 RSS。基准不含浏览器绘制，不以跨机器绝对耗时判定成败。
- 可选 `npm run test:rust`：需要支持 2021 edition 的 `rustc` 和系统链接器。在临时目录编译 `scripts/rust/history_lanes.rs`，用数字化拓扑对比真实首页与最多 5,000 条合成记录的列号、待接父线和最大宽度。比较进程内 TS 与含编码、进程启动和解码的 Rust 用时；不替代默认渲染器，不随包分发。

## 目录

| 路径 | 职责与相关测试 |
| --- | --- |
| plugin/*.ts | 主进程核心；任务/governance、project、git、operations等对应test；公共改动full |
| plugin/renderer/ | 共享浏览器TS/HTML/CSS；panel/browser及各局部用例；共享壳层full |
| plugin/entry/、entry-bridge.ts | PI同一轻量入口；entry单元/browser；bridge和manifest改动full |
| mcp/ | stdio和只读宿主Hook、客户端配置；真实SDK/EOF测试；非安装客户端E2E |
| web/、browser/workbench模块 | 同一HTTP服务/桥接/租约/打开器；web/workbench及真实HTTP浏览器回归 |
| plugin/behaviors.ts、scripts/check-behaviors.cjs | 行为绑定和来源证据；behaviors测试，完整检查共享一次核心浏览器 |
| scripts/、test/ | 手写工具和测试；发布/分发/检查入口属公共改动，full |
| llmdoc/ | 当前说明唯一手写来源；layout 检查生成一致、链接和100行上限 |
| plugin/runtime/ | 生成JS及web复制资产；宿主与发布使用，不手改 |
| plugin/manifest.json、main.js | 生成清单与固定转接入口，不手改 |
| plugin/README.md、plugin/docs/ | 从 llmdoc 主题与兼容入口生成的安装包说明 |
| plugin/dist/ | 当前官方包；旧包可从Git取回 |
| build/ | 忽略的编译中间文件、CLI/测试及分发产物 |

`build.cjs`清理固定build/runtime，编译并生成说明/入口；生成器拒绝链接或未知手写文件。不要在生成目录放手写内容；构建期间保持可信、独占。普通build不推送、发布或安装。

构建后状态读取：`'{"action":"status"}' | node build/scripts/governance.js`。首次浏览器检查可运行 `npx playwright install chromium`，本机可用 `PI_BROWSER`指向已有Edge/Chromium。浏览器/服务测试不等于安装后宿主交互、物理触控或付费模型验证。

本机`/.pi/`和既有`/changes/archive/redesign-governance-panel/`经批准忽略，保留内容；不扩大忽略或放宽dirty门禁。历史证据、许可、有效数据及暂停worktree保留。

## 交付与接续

按 [交付流程](releasing.md) 审查提交、同步 `main`/GitHub。源码、文档生成、全量单元/浏览器检查与 `mcp-skills` 分发包在 Antigravity、CLI 与 PI-Desktop 中完全通用；仅 `plugin/dist/*.piplug` 需在 PI-Desktop 内使用官方 `PluginCheck`/`PluginPack` 更新，不用脚本自制包。证据来源和合并复用规则见 [Git协作](../guides/git.md)。

在 Antigravity 或 CLI 会话可直接说“继续当前获批待办”，PI-Desktop 也可运行手动任务“接续项目：已批准待办”：均读取 `AGENTS.md`/`STATE.json`/看板，连续处理获批范围，完成/真实阻塞/需新授权时停止，不设后台定时唤醒或递归建会话。
