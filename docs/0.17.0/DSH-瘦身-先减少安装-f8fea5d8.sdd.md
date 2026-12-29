# [DSH]瘦身

- 任务：f8fea5d8-cf36-48e1-b943-85ce66651520
- 项目：DSH Desktop
- 版本：0.17.0
- 修订：1
- 飞书表格：https://dataelem.feishu.cn/wiki/Y2r3weSpUiiYX5kMpy9cxODfnQd?table=tbliRnSZQdREpK5C&view=vewABxFU9o
- 飞书记录：reczz28oUNcRoarm
- Sessions：session-fc8ddd5e-a1dc-4031-8023-572f3711c7f5

# [DSH] 瘦身：先减少安装占用，再优化 DMG 下载体积

> 方案已获用户认可 · 开发与验收尚未执行 · 目标版本 0.17.0 · 代码基线 `8f5c53ca`（仓库清单版本 0.12.1，Harness 0.3.0-rc.2）。

## 背景与目标

优先减少 macOS 安装后的应用占用，其次减小 DMG 下载体积。保留 Office、PPT、语音、电脑操作、插件与更新能力。明确的取舍是：macOS 安装包只提供原生 Office 引擎，原生引擎不可用时不再有随包 WASM 备用引擎。Windows 和 Linux 不改变引擎策略。

据 [CoAligne 原文及 5 条评论](https://app.coaligne.com/f/oGGZT2Dnep)，历史 macOS arm64 样本中，DSH 0.15.0 与官方 0.2.2-rc.5 的应用目录分别约 1,290 和 1,028 MiB，DMG 分别约 425 和 263 MiB。DSH 样本中 source map 和 WASM 各约 145 MiB，优先核实这两项。不同版本不是同一基线，不能把历史差额当成本期收益。

## 范围与非目标

| 优先级 | 范围 | 交付结果 |
| --- | --- | --- |
| P0 | A：各平台 source map；B：仅 macOS 的 Office WASM | 应用包不带调试映射；Mac 优先整包排除 WASM；实际产物自动检查 |
| P1 | C1：验证后删除 PPT 私有 TypeScript 6；C2：仅裁经确认的 ECharts 冗余副本 | 默认入口、模块化入口和图表功能都要可用；没有安全候选时不裁 ECharts |
| P2（独立实验） | E：对照 UDZO、UDBZ、ULFO | 两种 Mac 架构分别至少缩小 5% 且体验合格才切换，否则保留 UDZO；不阻塞 P0/P1 |

本期暂缓 D（CUA 架构裁剪），不做 F（精简语言、降低模板预览质量或改为按需下载）。保留 Python、jsdom、sharp/libvips、sherpa-onnx、pnpm、原生 Office 和运行时清单。不改 Profile、启动协议、业务 UI、签名或更新机制，不升级打包器。

## 设计结论

| CoAligne 评论时间 | 对应意见 | 本期处理 |
| --- | --- | --- |
| 11:48:35 | Source Map 可以移除 | A：只从分发包排除，保留调试能力 |
| 11:49:30、11:51:33 | 验证 TypeScript 是否需要，移除多余副本 | C1：先查运行时再删除，仅计算一次收益 |
| 11:51:07 | 只去 Mac 的 WASM，Windows 先保留 | B：Windows 保留离线回退，Linux 不变 |
| 11:52:57 | 可以调整 DMG 压缩 | E：先对照，不预设格式 |

ECharts 与 CUA 的范围来自技术评审，不是上述评论指定的删除项。

### P0：先测基线，再清理两类大文件

实施顺序：记录同基线各平台产物 → A 清理映射 → B 调整 Mac 引擎分发 → C1 验证并移除编译器 → C2 按证据精简图表副本 → 原生安装与升级回归。E 独立评估。主要改动位于根打包配置、PPT 源包声明、npm 锁文件和构建发布校验，不改变 Electron 主进程、Harness Host 或客户端的加载顺序。

**A｜source map。** 先用未改动基线在各目标原生环境运行下文对应的打包命令，读取 ASAR 头并分别统计内联、unpacked 和额外资源中的调试映射文件。现有 `build.files` 已有 `!**/*.map`。如实际已为零，只补产物检查，不重复堆叠排除规则，也不计入历史 145 MiB 收益。

如仍有残留，按来源修复：生产依赖检查锁定 builder 合并后的 `getNodeModuleFileMatcher`；PPT core 和 composer 独立 FileSet 分别修正自身 `filter`。测试覆盖普通依赖、嵌套依赖和显式复制。不要为清 map 批量删除技能文档、类型声明或许可证。非调试用途的同扩展名文件先核实用途，禁止盲删。

保留开发构建的源码映射。发布构建中已有的映射如需归档，在打包过滤前按版本、提交和目标架构存入受限的内部调试产物，记录对应构建；不得随安装包、更新包或公开发布附件分发。

**B｜macOS 优先整包排除 `@deepseek-ai/libreoffice-kit-wasm`。** 当前它是根生产依赖，锁定的 LibreOffice Kit 0.2.5 并未将其列为可选依赖。只加 Mac 排除会同时与根依赖、锁定依赖图、安装包内 Harness 闭包检查冲突。

1. 将根清单中该包从 `dependencies` 移至 `optionalDependencies`，保持精确版本 0.2.4，并用 npm 同步锁文件。这里“可选”只表示不同平台分发不同，不能降低 Windows/Linux 发布要求。干净安装后验证开发环境仍可解析，检查生成的根清单和锁记录，不在打包后改写清单。
2. 仅在 `build.mac.files` 排除整个包及子树，含可能的嵌套副本；正常路径下 ASAR、unpacked、额外资源均无该包和引擎资产。保留目标原生 kit 的物理目录及执行权限。`asarUnpack` 只决定存放位置，不能用它替代排除。
3. `runtime-requirements.cjs` 继续显式要求 Windows/Linux 上的 WASM 包及目标资源。检查 `requiredPackages`、`requiredPackagePaths` 和 `packageGraph.required` 与新声明一致；保留逐父包解析和 `verify-packaged-harness.cjs` 的缺包报错，不新增跳过检查的白名单。若其他模块确有硬依赖，停止整包裁剪。
4. Windows 维持原生优先、探测失败后从四份 Zstd 资源离线恢复。保留 `prebuilds.json`、缓存模块和 `packOfficeWasm`，不重复打入原始资产。Linux 保留 `dsoffice.cjs`、`dsoffice.wasm`、`dsoffice.data`、`dsoffice.data.js.metadata` 四份原始资产。
5. **两次强制检查。** Windows/Linux 在 `npm ci` 后、应用构建前校验包版本、预构建清单和四份原始资产的完整性，按清单核验摘要。缺失、损坏或版本错误立即失败，报告目标和路径。检查接入本地及 CI 共用构建入口，直接调用 builder 的路径在打包前复用，不能只挂到 `package:*` 或依赖 `verify-target` 的架构检查。组装后再按第 4 项核对目标产物，不能要求 Windows 成品携带原始资产。 Windows 重签路径使用 `--prepackaged` 时只验证已有组装产物和签名后的外置清单，不在签名机重复要求原始 WASM 构建输入。
6. 兼容备选仅限整包方案需要扩大到修改上游加载器时：保留原生产声明和包元数据，仅在 Mac 排除以上四份资产。必须证明不会将不完整包误判为可用、错误能定位，并在交付中明确仍有元数据；不能把它算作整包删除。若无法满足，回退 B，不放宽门禁。

### P1：验证并精简 PPT 依赖

**C1｜TypeScript。** 自有 PPT 代码未发现编译器使用，锁定的 renderer 仅将 TypeScript 用于开发。核查干净生成目录、动态导入、CLI 和子进程后，删除 `packages/ppt-runtime/core/package.json` 的 TypeScript 6 生产声明、根 `build.files` 的私有编译器复制项，更新锁文件并重建 PPT。保留根 TypeScript 5 开发工具和通用本地包私有依赖投影。

将 `test/runtime-manifest.test.mjs` 中“必须有私有 TS6”改为断言 PPT 不再有该依赖边、必选身份或安装副本；用独立样本保留私有依赖投影和错版本失败覆盖。同步 `docs/source-build-contract.md` 的旧示例。原文编译器总量与所列子项不一致，按实际文件统计一次。

**C2｜ECharts 只裁冗余副本。** 禁止整目录排除 `echarts/dist`。保留 `require("echarts")` 指向的 `dist/echarts.js`、默认 ESM 入口、`echarts/{core,charts,components,features,renderers}`、lib、zrender、tslib、包清单和各入口所需文件。以锁定版本为准，检查所有随包模块、动态加载与网页资源引用，只按精确路径列出已证实未使用且不破坏公开入口的重复构建文件。每项记录依据及净字节，不能证明就保留；没有合格候选时记录零收益，不要求删满历史 18.8 MiB。

每次打包用 Electron 从包内 renderer 的实际位置验证默认 CommonJS、ESM 和五个子入口能加载，禁止借用开发目录，跑一份基础图表样例。三类图表完整往返测试单列为发布前回归，不叠加到现有 120 秒的 PPT 校验进程。依赖升级后重新核实文件清单；发现入口或图表退化时恢复被裁副本。

**D｜CUA 本期暂缓。** 保持所有平台的助手、架构目录、解包规则、签名资源及现有校验不变。不新增禁止另一架构的规则，也不计算该项收益。只做电脑操作回归，确保通用过滤没有误删资源。

### P2：DMG 先对照再选择

仓库锁定的 [app-builder-lib 26.15.3 配置定义](https://unpkg.com/app-builder-lib@26.15.3/scheme.json) 不接受 `ULMO`。不直接配置该值，不绕过校验，不新增第三方补丁或签名后转码。

在两种 Mac 架构上各用同一份裁剪后、已签名的应用制作 UDZO（对照）、UDBZ、ULFO 镜像，固定背景、布局及构建环境。记录文件字节、`hdiutil imageinfo` 格式和非空字节、制镜耗时及挂载安装表现。候选必须通过配置校验、现有 CI 时限、最低支持与当前系统挂载安装、签名和公证验证。

按架构分别计算降幅 `(UDZO 字节数 − 候选字节数) / UDZO 字节数`，arm64 和 x64 均须达到 5%，不能用平均值替代。相同环境各做至少三次挂载及拖入安装，比较耗时中位数；若出现明显变慢、卡顿、兼容问题、超出 CI 预算或证据不足，保留 UDZO。合格候选优先选两架构总字节最少者，同大小选制镜更快者。只改 `build.dmg.format` 和说明，不改 ZIP 更新链路。实验可独立延期，未完成时沿用 UDZO，不阻塞内容瘦身。

## 备选方案与取舍

- 单改压缩不能减少安装占用；先完成内容裁剪，再用同一应用隔离压缩收益。
- Mac 整包排除优于保留残缺引擎；后者只作上述受限备选。Windows 删除 WASM 会破坏原生启动失败后的离线回退，不采用。
- 不在 `afterPack` 删除文件或重打 ASAR，以免归档索引、物理文件、完整性清单和签名不一致。

## 接口与数据

不新增业务 API、IPC、用户配置或运行时下载。复用 `runtime-manifest.cjs` 的实际文件清单，在 `runtime-requirements.cjs` 按平台和架构声明禁止项，在 `assertRequirements` 写入清单前检查。Windows 先生成压缩资源；assembled 与 signed 阶段使用同一策略，不修改已签名应用。保留既有原生执行位、包版本、依赖图和 Harness/PPT/Office 行为检查。

必需资源缺失、关键入口加载失败或明确禁止的文件回流时，报告阶段、目标、规则、相对路径与可用字节数并中止。未知大文件、体积小幅波动只告警并列出差异，不自动删除。对照表记录提交、锁文件变化、工具版本、架构、签名状态、应用目录占用、ASAR、unpacked、Office、Framework 资源、DMG 文件大小及制镜耗时。区分磁盘占用与逻辑字节，按路径去重，已计入 map 的字节不再计入 ECharts。

## 验收标准

| 项目 | 可观察结果 |
| --- | --- |
| 体积 | 同基线、同工具环境、同签名阶段下，Mac 两架构应用占用均下降；列出各项前后值和净差。基线已无的项目记零。历史 958 MiB 应用、250–280 MiB DMG 不作硬阈值。 |
| 内容检查 | ASAR、unpacked 及外部资源无调试 map。注入调试 map、已明确排除的文件或 Mac 禁用的 WASM 资产应失败并指出路径。非调试同名扩展文件不得误删。原有缺包、错版及原生文件检查仍有效。 |
| Mac Office | 默认整包不存在，目标原生引擎在 unpacked 可执行；DOCX/XLSX/PPTX 离线转换和预览成功。在隔离样本中分别模拟原生包缺失与清单损坏，相关操作明确报错，Desktop 仍可启动，不联网、不改原文件。若使用备选，另验四资产全无并列明保留项。 |
| Windows/Linux | 构建前注入缺失或损坏的 WASM 输入必须失败；组装后移除必需资源也必须失败。Windows 原生正常时不生成备用缓存，探测失败后可离线恢复、转换并修复损坏缓存。Linux 无可用原生引擎时用 WASM 完成转换。 |
| PPT | 安装包不含 PPT 私有 TS6；ECharts 两种默认入口和五个子入口均可执行。冷进程导入柱状图、折线图、饼图，预览、导出、重开后核对图形、系列与数值；保留 16 套模板和 192 张预览。 |
| 电脑操作 | 不要求单架构。核对助手及配套资源与基线一致；在两种 Mac 架构和 Windows 的隔离环境验证助手启动、读取窗口和截图。 |
| 安装与更新 | 实际 DMG 格式与配置一致，可拖入安装、启动、覆盖升级并验证 ZIP 更新包。普通及安全模式 UI 可用；普通模式下验证语音、工作台、插件安装和加载，保留原会话与配置。 |
| DMG 独立实验 | 若申请切换，提交三格式、双架构的体积、耗时、兼容性及签名公证结果；逐架构满足 5% 和体验要求。未达标或未验证则保留 UDZO，记录原因。 |

开发时扩展 `test/office-packaging-files.test.mjs`：旧断言是仅 Windows 排原始资产、各平台都有清单；新断言按上述三平台分别检查，覆盖 Dev/正式配置。结合 `test/office-engine-asar.test.ts`、`test/runtime-manifest.test.mjs`、`test/verify-asar-unpack.test.ts` 和 PPT、发布回归验证真实文件与失败场景。

按仓库要求运行类型检查、构建和完整测试。在原生环境分别运行 `npm run package:mac:arm64`、`npm run package:mac:x64`、`npm run package:win`、`npm run package:linux:x64`，保留 `verify-target` 和签名前后清单检查。未覆盖的平台或退回的裁剪项单列，不能以源码测试通过代替安装验收。

## 风险与回滚

A、B、C1、C2、E 分别交付和回退。平台依赖异常时恢复声明、锁文件、过滤及对应测试；图表异常先恢复 ECharts 副本，若确认依赖编译器则恢复 PPT 私有依赖及投影。DMG 不兼容或收益不足则保留 UDZO。回退后重新打包、签名、校验并生成匹配的外部清单。不修改已签名应用，不清理用户 Profile、缓存或会话。

## 关联资料

- 构建与重签入口：[发布工作流](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/.github/workflows/release.yml>)、[Windows WASM 压缩](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/scripts/release/pack-office-wasm.cjs>)、[签名后清单](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/scripts/release/final-runtime-manifest.cjs>)。

- [CoAligne 来源正文、阶段 A–F 与 2026-12-22 的 5 条评论](https://app.coaligne.com/f/oGGZT2Dnep)；经现有浏览器页面读取全文及评论锚点，未修改云端文档。
- [AGENTS.md](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/AGENTS.md>)、[docs/architecture.md](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/docs/architecture.md>)、[docs/patch-plugin-contract.md](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/docs/patch-plugin-contract.md>)。
- [package.json](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/package.json>)、[package-lock.json](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/package-lock.json>)、[electron-builder.dev.cjs](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/electron-builder.dev.cjs>)。
- [scripts/release/after-pack.cjs](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/scripts/release/after-pack.cjs>)、[scripts/release/runtime-requirements.cjs](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/scripts/release/runtime-requirements.cjs>)、[scripts/release/runtime-manifest.cjs](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/scripts/release/runtime-manifest.cjs>)、[scripts/release/runtime-package-graph.cjs](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/scripts/release/runtime-package-graph.cjs>)。
- [scripts/verify/verify-packaged-ppt-runtime.cjs](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/scripts/verify/verify-packaged-ppt-runtime.cjs>)、[scripts/verify/verify-asar-unpack.cjs](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/scripts/verify/verify-asar-unpack.cjs>)、[build/office-engine-resolution.mjs](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/build/office-engine-resolution.mjs>)。
- [docs/office-runtime.md](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/docs/office-runtime.md>)、[docs/source-build-contract.md](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/docs/source-build-contract.md>)、[docs/dmg-installer.md](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/docs/dmg-installer.md>)、[docs/release-runbook.md](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/docs/release-runbook.md>)。
- [test/runtime-manifest.test.mjs](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/test/runtime-manifest.test.mjs>)、[test/release.test.ts](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/test/release.test.ts>)、[test/office-engine-asar.test.ts](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/test/office-engine-asar.test.ts>)、[test/ppt-source-build-contract.test.ts](</Users/fairy/Desktop/.dsh-worktrees/DSH-瘦身-f8fea5d8/test/ppt-source-build-contract.test.ts>)。
- 第三方只读发布源：[@aiden0z/pptx-renderer 1.2.4 manifest](https://unpkg.com/@aiden0z/pptx-renderer@1.2.4/package.json)、[ESM](https://unpkg.com/@aiden0z/pptx-renderer@1.2.4/dist/aiden0z-pptx-renderer.es.js)、[CJS](https://unpkg.com/@aiden0z/pptx-renderer@1.2.4/dist/aiden0z-pptx-renderer.cjs)、[ECharts 6.1.0 exports/dependencies](https://unpkg.com/echarts@6.1.0/package.json)。这些源码读取不代替安装包执行验证。
