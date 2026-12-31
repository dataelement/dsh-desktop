# Desktop Office authoring

Harness 0.2.3-alpha.3 迁移说明：本页保留 Office 布局与功能契约，原有资源体积和平台实测属于旧基线。新版本 Office 激活、ASAR 引擎解析、转换及安装包验收仍待完成；当前状态见[升级记录](history/harness-0.2.3-alpha.3-upgrade.md)。

本改动属于 Profile 组合与后端激活阶段，不改客户端 bootstrap。普通 Profile 由官方组合挂载 `dsh-skill-office`、`dsh-tool-workspace-dependencies`、`dsh-tool-office` 和 `office-kit`。`dsh-desktop-office` 只保留业务技能、案例模板和模板写入。Host 在加载 profile 之前把安装包里的 `primary-runtime` 写入 `DSH_PRIMARY_RUNTIME`。profile 名是 `desktop` 时，官方组合用这份内置 Python；Safe Mode 的 profile 名不同，模型改用用户自己的 Python。Safe Mode 不加载 `dsh-desktop-office`。内置运行时损坏时只关闭模板写入。

资源从当前 Desktop 的 `resources/office-runtime` 读取；开发时读取 `.build/office-runtime`。Python 必须在 ASAR 外，不能从中立 launch-root、Profile 或用户项目查找。官方 Office 技能留在 `@deepseek-ai/dsh-skill-office` 的包内资源里，安装包不再复制 `office-skills`。首次调用 `load_workspace_dependencies` 会把运行时复制到 `DSH_HOME/dsh-runtimes/dsh-primary-runtime`。Word 模板写入仍直接使用安装目录里的 Python。

Python 和 wheel 的固定 URL/SHA-256 来源：[上游固定提交的 primary-runtime lock](https://github.com/deepseek-ai/deepseek-harness/blob/639ed015397290b3745d163aafe02ffee4aa3f84/scripts/primary-runtime/lock.json)。本仓库保留 Windows x64、macOS arm64/x64 和 Linux x64 的 Python 相关输入；不携带第二份 Node 或 pnpm。Linux x64 追加项保持同一 Python / wheel 版本，来源为 [python-build-standalone 20260901 发布元数据](https://api.github.com/repos/astral-sh/python-build-standalone/releases/tags/20260901) 中的 SHA-256 digest，以及 PyPI 的 [numpy 2.3.5](https://pypi.org/pypi/numpy/2.3.5/json)、[pandas 3.0.1](https://pypi.org/pypi/pandas/3.0.1/json)、[Pillow 12.3.0](https://pypi.org/pypi/pillow/12.3.0/json)、[lxml 6.1.3](https://pypi.org/pypi/lxml/6.1.3/json) 文件 URL / SHA-256。选择通用 `x86_64-unknown-linux-gnu` Python（不使用 x86_64_v2/v3/v4 或 musl），二进制 wheel 的 manylinux 基线不高于目标 UOS 20 的 glibc 2.28。新增 tar / fflate 为构建时提取工具，不增加 renderer 依赖。

构建阶段下载并校验固定资源、离线解包 wheel，不运行 pip install，不依赖系统 Python。生成物位于忽略目录 `.build`；构建失败不能继续消费旧 payload。包内验证必须实际调用 Python 创建、重新读取 DOCX/PPTX/XLSX、检查 ZIP 正斜杠路径，执行技能结构检查及 LibreOffice 转换。Windows、Intel Mac 和 Linux x64 的执行验收须在对应原生 runner 完成；其他平台的成功不可替代。

本地 macOS arm64 开发目录包实测 Office 资源约 205 MiB（包含 Python、numpy/pandas 与 Office 库）；这不是 DMG/NSIS 压缩增量。首次运行不做联网安装或 Profile 复制；安装时间增量取决于目标安装器的解压，需要原生产物对照测量。

## 转换引擎的分发边界

根清单将 WASM 0.2.4 固定为可选安装依赖，只用于区分分发目标。macOS 整包排除它，仅提供对应架构的原生引擎；原生引擎损坏时需修复安装，不会下载或切换备用引擎。Windows 和 Linux 仍强制要求 WASM：`npm run build` 和 builder 的 `beforePack` 都验证版本、预构建清单和四个输入的 SHA-256；组装及签名清单检查目标实际资源。Windows `--prepackaged` 重签不重新读取原始输入。

## Windows Office 转换引擎

LibreOffice Kit 0.2.5 的 API 和 CLI 在选择 Windows 原生转换引擎时，先隐藏窗口、无文档启动一次 `dsoffice.exe`，等待它返回该版本的参数校验响应。如果 Windows 加载器因缺少 VC++ DLL 而提前退出，或 5 秒内没有收到预期响应，当前转换器使用随包的 WASM。发布检查要求 Windows 同时携带原生程序、WASM 清单、缓存模块和四份 Zstd 压缩资源。上游支持运行时启动探测后可移除此段补丁。

Windows 构建排除 WASM 包里的四个原始 `assets/dsoffice.*` 文件。`afterPack` 使用安装包内 `prebuilds.json` 的 SHA-256 验证构建输入，再逐个压缩到 `resources/office-wasm/*.zst`，随后生成运行时清单。0.2.3 四个文件的安装占用从 144.75 MiB 降至约 38 MiB。NSIS 会再压缩安装内容，下载体积须单独比较。

仅打包的 Windows 转换器选中 WASM 后，才会在 `%LOCALAPPDATA%/dsh-desktop/office-wasm/<版本>-<内容摘要>/assets` 生成约 145 MiB 的用户缓存。API 与 CLI 共用该缓存。每次选择 WASM 都校验原始 SHA-256，缺失或损坏的文件从安装目录离线恢复，写入独立临时文件并校验通过后原子替换。恢复失败时保留原始错误。不同版本或内容使用独立目录，旧缓存不会自动删除。开发环境及 Linux 继续从原包读取。

## Linux x64 Office 引擎与验收

当前锁定的 LibreOffice Kit 0.2.5 在 Linux 上优先探测开发用的 native glibc 引擎，没有安装兼容 native 包时使用它正式声明的 `wasm` 引擎；这不是调用系统 `soffice` 的兜底。其 worker 实现提供 PDF 转换、表格重算和图片渲染，但源码具有实现不等于目标机器已验收。发布包必须携带 `@deepseek-ai/libreoffice-kit-wasm` 的 loader / wasm / data / metadata，且与 native 引擎一样从 ASAR 外的物理目录解析。只携带 Python 不足以启用 Office/PPT 预览。`dsh-office-kit` 和 PPT 运行时解析到同一份 kit。

LibreOffice Kit 0.2.5 的 API、CLI 和 editor，以及 `dsh-office-kit` 的引擎解析，仍用 `!== undefined` 判断安装目录。Electron 对 ASAR 中不存在的路径返回 `null`，普通 Node 返回 `undefined`。补丁 [libreoffice-kit](../patches/@deepseek-ai+libreoffice-kit+0.2.5.patch) 和 [dsh-office-kit](../patches/@deepseek-ai+dsh-office-kit+0.4.1-alpha.1.patch) 改为 `!= null`。kit 补丁另外保留 `renderImages` 的第三参数 `onImage(image, pageCount)`：原生 PNG 写完并校验后通知，WASM 路径按结果顺序通知。上游同时处理 `null` 和逐页通知后可以去掉这些补丁。真实存在但丢失 package.json 的 native 目录、无效 manifest 仍须 fail closed 并保留原始 cause。

[真实 ASAR 回归](../test/office-engine-asar.test.ts) 使用 Electron Node 模式、实际 kit 的 index.js / cli.js 两份 engine selection 源码及真实 ASAR 文件，覆盖未安装 native 时解析 unpacked WASM、损坏 native 目录、无效 native manifest；不替代完整 WASM 转换/PPT 门禁或重打包验收。该测试已登记 Windows serial；Windows 原生执行结果仍需独立验证。

在 UOS 20 x64 / glibc 2.28 上应运行：

1. `npm run office:prepare`：下载并校验本平台锁定资源，生成 manifest 的 `platform: linux`。模板预览走 LibreOffice Kit，不再依赖安装包里的 Office CLI。
2. `npm test -- test/office-runtime.test.mjs test/office-engine-resolution.test.ts`：Python 创建/重读 DOCX/PPTX/XLSX、依赖闭包、插件实际激活、物理引擎解析和三种格式 PDF 转换。
3. 原生打包后运行 Office/PPT 门禁及安装应用预览，核对重算值、中文字体和图片。WASM 冷启动时间/内存必须实际测量；不能通过跳过门禁、放宽超时或改用系统 LibreOffice 声称支持。

Linux arm64、musl 及低于 glibc 2.28 的系统不在此次支持范围。跨平台只下载/解包不执行目标 Python；例如 `prepareOfficeRuntime({ target: 'linux-x64', output: '.build/office-runtime-linux-x64' })` 可用于独立载荷核查，不能替代上述原生执行。

## 通用 PPT 与模板 PPT

alpha.3 将普通文档制作技能合并为 `office`，普通 PPT 可按其指南使用 python-pptx；开启现有 PPT 模式后，演示文稿制作遵循 `dsh-ppt`、选中的模板及 `pptd_*` / `pptd_render`。校验或导出失败时修正原工程，不自动切换引擎。用户明确要求改变工作流时仍遵循用户指令。统一 Office 技能同时负责 Word/Excel 和 document 工具激活，不能因 PPT 模式整体禁用。

旧版通过 `skills/invocation` 在模板模式中关闭独立的 `office-pptx` 模型调用。alpha.3 已撤销这一独立技能，因此 Desktop 不再保留该禁用监听器；由当前会话的 PPT 模式提示限定演示文稿流程。Web opt-in 策略在现有 Agent 作用域内保留统一 `office` 的原始调用权限、正文和资源来源，只追加 PPT 路由说明。Word/Excel 及 document 工具激活仍可用，退出模式或卸载后解除作用域覆盖。

通用动态技能策略补丁仍服务于其他按会话筛选的技能，不能仅因 Office 合并就整体删除。聊天模式通过同一 `skills/invocation` 接缝关闭 `office`、`gov-doc-writing` 和 `data-viz-gen` 的用户与模型调用，智能体模式保持原权限。聊天策略回归覆盖模式切换、并行会话隔离、冷会话目录、会话查询失败，以及只注入 `skills` 的 Cordis 作用域。通用补丁原有的缓存命中、直接模型加载和真实发布技能回归仍然保留；实际模型创作和界面预览仍需独立验收。

## Word 原生模板制作与交付

选中 Desktop Word 案例后，`office_template` 返回工作副本、稳定段落 ID 和原生文字样式 ID；`office_template_write` 直接沿用原文件的页面、字体、样式、边框、表格和页脚。内容由当前材料提供，新增正文从对应原段落复制样式，混合字体段落可以引用原 run。公文固定单位图片在工作副本准备阶段转为可编辑红色文字，源件继续用于预览与完整性核对。

编辑器通过官方 Sandbox/Subprocess 执行安装级 Python 与固定 worker，输出限当前工作区的新 DOCX。模板修订、工作区策略、取消和审计在准备、生成与交付阶段核对。Word 案例启用期间，`present` 通过公开工具准入接缝校验当前文件的嵌入字体、样式与主题定义、节设置、边框、表格、文字样式和页脚；有效输出才进入后续交付。普通 Word 任务继续使用官方创建流程，Excel/PPT 沿对应模式制作。
