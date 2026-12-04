# Harness 0.2.3-alpha.3 升级记录

本轮将仓库 Harness 依赖从 `0.2.2-rc.5` 升级到 `0.2.3-alpha.3`。本文记录接口迁移、实际验证和平台限制；不代表安装包已发布或已安装应用已升级。

## 依赖与原生来源基线

- `@deepseek-ai/dsh*` 运行时系列统一固定到 `0.2.3-alpha.3`，根清单与锁文件共同维护精确版本及 registry integrity；以当前 [package.json](../../package.json) 和 [package-lock.json](../../package-lock.json) 为准。
- 上游基础库迁到 Cordis `4.2.0-alpha.2`、Schemastery `3.20.0-alpha.2`、Cosmokit `1.10.0-alpha.2`；Loader / Include / HMR 等关联包跟随各自发布版本。补丁不能仅替换版本号，必须重新验证新生命周期与解析语义。
- Harness 声明的开发 Node 范围为 `^24.22.3 || >=26.13.1`。Node 22、Node 25 和更早的 Node 24/26 均不满足该范围。正式 Host 使用 Electron 携带的 Node，需另外通过目标原生运行时门禁；开发命令的 Node 版本不能证明安装包可运行。
- [upstream-baseline.json](../../upstream-baseline.json) 的 `dshVersion` 跟随运行时版本供锁文件检查；`commit` 保持 `9c2670d3bce5275e0d1610272958121af87787bb`，`portedDshVersion` 保持 `0.2.2-rc.5`。本轮没有宣称原生 Desktop/Host 移植代码已同步 alpha.3 源码。

## 客户端与补丁迁移

| 变化 | 当前迁移方式 | 仍需确认 |
| --- | --- | --- |
| 撤销 `dsh-client-ui-settings-plugin-inventory` 与 `dsh-client-ui-settings-plugins` 两包 | 使用 `dsh-client-ui-plugin-manager`，按其 `plugins.tab`、`plugins.item`、bundle/row 配置及 detail slots 迁移对应贡献 | 市场入口、配置页与安装对话框的实际注册和激活 |
| primitives 客户端入口改为显式子路径 | 自有客户端从 `@deepseek-ai/dsh-client-ui-primitives/client` 导入；测试 factory 依赖同步 | 完整模块图、bootstrap 注册、冷缓存启动与 UI 挂载 |
| 设置、导航和布局接缝变化 | 使用新包公开的 owner props 与 slots，逐项核对 props、scope、fallback 和卸载行为 | section 精确导航、focusShell、主导航和内容包裹的实际交互 |
| 模型 reasoning 与会话 unread 已有原生实现 | 使用新版实现并迁移相应回归，退休已等价覆盖的旧 UI 补丁 | 旧配置兼容、reasoning 请求语义、未读状态与会话可见性 |
| host-open-in-app 实现重构 | 退休旧补丁，保留通过实际发布实现的打开/定位回归 | macOS Finder、Windows Explorer 及 Linux 桌面环境的真实行为 |
| HTTP proxy 升级 Undici `8.12.4` | 迁移 Fetch/dispatcher 一致性补丁及旧调用方兼容补丁 | Node 与 Electron Node 下的代理、取消、直连和恢复 |

后端的显式安装作用域、临时 runtime layers、managed bundle source、verified install、模型准备、技能展示名投影与 codec 等下游契约仍按需保留。已安装类型中的字段可能由本轮补丁加入，不能仅凭 patched node_modules 的声明把它记为上游原生能力。每项补丁的保留/退休以新发布包和对应行为测试为依据。

## 模型、Office 与可选能力的行为变化

模型选项使用 alpha.3 原生控件：图像能力在展开的选项中编辑；reasoning 使用开关、等级选择与 API 值输入，不再使用旧逗号输入。原生实现保留 legacy `reasoning` 字段而不自动迁入/删除，保留 wire alias、null off 和完整模型行。保存/取消 footer 仍固定显示，Add model 位于列表末尾。

上游 Office 技能合并为 `office`，撤销 `office-docx` / `office-xlsx` / `office-pptx`。宿主模式、模板工具返回值与业务指南已同步，仍保留 Word/Excel 分别的字体、版式、公式和模板约束；真实调用 `skill("office")` 后才按 Agent 作用域启用 `document_render` / `document_convert` / `document_recalculate`。PPT 的 PPTD 工具和模板流程保持独立。

模型引导采用 alpha.3 官方 readiness 交互：任何已注册且凭据可用的 provider 都可结束自动引导；只有没有可用 provider 且官方 DeepSeek 凭据可写时才提供 key setup。第三方目录与自定义 API 配置仍由 Models 页面提供。提供方排列采用原生目录 join：账号与官方 DeepSeek 优先，其余保留声明顺序；本轮明确退休旧补丁的固定第三方优先级和按显示名排序要求，不再仅验证旧常量或中文字符串存在。

Computer Use 的官方 bundle 从仅 macOS 扩展为 macOS / Windows。它仍属于默认关闭的 optional / More 列表，不进入任何 shipped profile template 或 Desktop Safe Mode；bundle 内分别按平台启用 macOS、Windows 原生 provider，Linux 不启用这两个 provider。此处只确认包声明和平台门控，不代表 Windows 实机 Computer Use 已验收。

ASAR 解包规则已从旧实验包名改为两个新包各自的 `native/bin/**/*`，保留整个 Helper 目录。macOS 发布包具有 arm64/x64 收据和带签名资源的完整应用；资源覆盖测试按实际收据选择路径，检查无扩展名可执行文件、Info.plist、CodeResources 及目录内全部文件均匹配解包规则。

Windows 存在已确认的上游制品缺口：从锁文件 resolved URL 下载的 `dsh-cua-windows@0.2.3-alpha.3` 归档与锁文件 SHA-512 一致，只有 38 个文件（约 49.7 kB），没有任何 `native/bin` 内容，尽管 manifest 的 files 列出该目录。发布源码的 installed-path 实现还标有布局待定 TODO，期待 `native/bin/win-<arch>/dsh-cua-windows.exe`。当前改动只保证该声明目录存在时会被解包，不提供缺失的第三方二进制；新增 Windows 平台文件存在门禁会抓住此缺口。Windows Computer Use 的安装运行验收须等待完整上游制品或另行获准的制品方案，不能以平台声明或 glob 匹配代替。

## 验证状态与交付条件

本机为 macOS arm64。开发验证使用独立 Node 24.22.3；应用验证使用锁定 Electron 44.7.0 自带 Node 24.21.0。后者低于上游 package engines 的开发版本范围，但已实际通过 native loader、Host 和客户端启动；这份实测不能外推为其他版本或平台的保证。

已执行并通过：

- 干净 `npm ci` 的完整 postinstall，48 个补丁全部重放，品牌资源与 Electron 准备成功。221 个直接 DSH 依赖和锁文件 365 个 DSH 条目均为精确 `0.2.3-alpha.3`；自有包的 Cordis / Schemastery peer 与单例闭包通过回归。
- `npm run typecheck`、`npm run build`、`git diff --check`。Office/PPT 预处理均通过；构建仍有现存的 renderer config 缺失提示。
- 最终完整 `npm test`：393 个文件通过、4 个跳过；3674 个用例通过、12 个按平台或 opt-in 条件跳过，总耗时约 100 秒。包含最终的统一 Office 策略、模板指南、严格 slot owner 以及真实 PPT HTTP 鉴权回归。
- `node scripts/check-upstream-baseline.mjs` 与 macOS arm64 `verify-target`；正式 Electron Node 的 native loader 可加载，临时 Profile Host 认证 HTML 为 200。
- Office 原生打包资源门禁 8/8、DOCX 模板与生图真实工具链 70/70，以及 archived/unpacked PTY、恢复页和配对窗口原生回归 6/6。最初嵌套沙箱拒绝 sandbox_apply / posix_openpt，已在正常系统权限下重跑通过，没有跳过或弱化断言。
- 临时 DSH_HOME / userData 的真实 Electron BrowserWindow 冷启动：匿名 boot 401，认证 boot 200 且 no-store；bootstrap 和 shell 脚本返回 JavaScript 200 并完成注册；模块系统为 live，主输入框恰好一个、处于可见 viewport，稳定挂载且无 slot crash。最初发现的 frame owner 声明错层已修复，并新增使用实际 SlotCore / boundRenderSlot 的拒绝与卸载行为回归。只保留 Electron 开发 CSP 提示，不把异常作为通过。

关键新增/实质迁移的行为覆盖包括 [Host URL](../../test/host/entry-url.test.ts)、[依赖单例](../../test/harness-dependency-baseline.test.mjs)、[slot owner](../../test/workbench-frame-scope.test.mjs)、[PPT HTTP 鉴权](../../test/ppt-rpc-http-auth.test.mjs)、[原生模型控件](../../test/helpers/model-controls.ts)、[统一 Office 与模板指南](../../test/office-templates.test.mjs)、[PPT 作用域策略](../../test/ppt-office-pptx-scope-policy.test.mjs)、[Web Office 策略](../../test/ppt-web-mode-policy.test.mjs) 和 [个人模板 HTTP](../../test/ppt-personal-templates.test.mjs)。最终全量回归均包含上述文件；401 / 403 / owner mutation 同时通过真实 TCP、WebServer 和 Peer 验证。

仍未执行：完整安装包生成、签名、公证、安装升级、Windows/Linux 实机验收、真实凭据模型请求及每个设置/市场/工作台的人工交互全覆盖。当前已安装产品不会因工作树依赖更新自动替换；本次没有发布或安装新版本。Windows Computer Use 缺失上游二进制的具体证据见上节，须单独解决。
