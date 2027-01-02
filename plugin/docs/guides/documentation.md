<!-- Generated from docs/ by scripts/build-docs.cjs. Do not edit. -->
# 项目记忆如何接续

知识属于仓库，不属于执行者。按 TokenRollAI/llmdoc V3 的组织方式维护 `llmdoc/`：跨主题架构放根级 `architecture.mdx`；其余按照职责建一层主题目录。`docs/README.md` 保留旧入口，`docs/behavior-bindings.json` 只绑定行为证据。没有第二套手写 Markdown，没有主题索引文件。

## 先定位，再阅读

- 已知代码路径时，调用 `governance`：`{"action":"engineering","operation":"knowledge","input":{"files":["plugin/execution.ts"]}}`。只读，不初始化工程。自动任务书对 inputs 和 writes 使用同一路由。以仓库相对路径为准，目录级变更需要列出有代表性的具体文件。
- 内核仅使用 `code.paths` 和 `relations.requires` 的列表，返回去重后的文档路径，前置在先。`related` 只供补读。只将必要路径交给模型；没有匹配时查看 README 与相关源文件，不猜模块。MDX 不会作为代码执行。
- 元数据采用两空格缩进，列表每行一项，置于文件开头的 8 KiB 内。优先使用精确路径，通配符使用 Node 的 `path.matchesGlob`；不支持该 API 的环境仅精确匹配。内置路由不替代完整 YAML 或上游 CLI。资料过多时以 CLI 定位，不把整个仓库交给模型。
- 已有可信的 llmdoc CLI 时可用 `llmdoc tree`、`llmdoc search 子代理`、`llmdoc context --files plugin/execution.ts`、`llmdoc show engineering/super-agent.mdx`。运行插件不要求安装 CLI。

## 什么时候写

主会话核对代码与测试后，只在可复用规则改变时修改原主题。交接应回答：关键决定是什么、为何这样做、什么条件下会失效、去哪里看权威实现与测试。避免另建任务日志，不复制聊天、密钥、模型推理或一次性测试输出。历史踩坑仅在 `notes/changes.md` 记 1–4 行。

1. 每篇 ≤100 行。`description` 用可检索的业务词；`kind` 为 architecture、guide 或 reference。`code.paths` 指向变更时应复核本文的文件，不能仅按目录批量挂接。
2. 必须先读的文档写 `requires`，可选参考写 `related`，值为相对 `llmdoc/` 的完整文档 ID。避免循环。正文链接则相对当前文件。
3. 新增或移动主题时同步 `scripts/docs-map.cjs` 的包内路径。`npm run check -- --scope docs` 验证链接、行数及派生 Markdown；禁止手改 `plugin/docs/`。检查上游 `llmdoc validate` 和代表性 `context` 查询。
4. `meta.json` 是 CLI 生成的版本台账，不手造提交号，不把未验证文档写成已验证。代码与文档受管提交后，仅对核实过的文档刷新指纹，台账仍须审查提交；不得让 CLI 绕过仓库 Git 规则。
