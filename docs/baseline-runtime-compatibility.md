# 0.1.7 baseline 兼容修复

## 模型配置

目标：`@deepseek-ai/dsh-client-ui-settings-models@0.1.7-rc.1`。

保留已有模型搜索、行内视觉开关、服务商选择和推理等级配置补丁。修正补丁中 5 个已移除的图标导出；DeepSeek 高级选项通过当前 `capacityInput` 契约渲染容量字段，避免调用不存在的旧 `capacityField`。

验证：图标导出检查、编辑器展开及容量编辑行为测试、真实 Dev 模型页和高级选项展开。未保存用户模型配置。升级时重新核对上游组件和字段契约，不机械重放旧渲染代码。

## generation 宿主依赖校验

Harness 0.1.7 可以通过运行时 resolver 将宿主依赖解析到当前安装，而旧 `profiles/node_modules` 链接仍指向另一安装。Desktop 的两条 generation 安装入口现在传入当前 DSH 入口。校验只对约定的宿主单例核对该入口提供的精确解析结果，不将整个安装目录作为普通第三方依赖的允许范围。

回归覆盖：旧共享链接与当前宿主不同、当前宿主可用、普通第三方依赖逃逸仍被拒绝。实际 Dev 的 `dsh-antigravity@0.0.7` 已安装并显示模型。Windows 安装包尚未验收。

## Undici 8 与旧 Fetch 的 HTTP/2 响应头

目标：`undici@8.11.0`，补丁 `patches/undici+8.11.0.patch`。

`Dispatcher1Wrapper` 将 `controller.rawHeaders` 原样传给旧 handler；HTTP/2 的该值是对象，旧 Fetch 要求扁平数组，因而丢失 Content-Type / Content-Encoding，gzip 数据随后被当成 JSON。修复将对象转换为原有 `toRawHeaders` 格式；HTTP/1.1 已有数组不变。同样处理 upgrade 头与 trailers。

这是共享网络层兼容修复，影响使用旧 Dispatcher API 的调用者，不仅是 AntiGravity。不改变代理选路、认证、请求内容或压缩协商。上游 wrapper 正式兼容对象响应头后应删除补丁，并重跑同一回归。

验证：内置 Fetch 的 gzip JSON、对象/数组响应头、重复 Set-Cookie、分块 SSE、HTTP/1.1 数组保持原样、trailers；在 Electron Node 24.17.0 中通过 Harness 代理向 Google OAuth token 端点发送无凭据诊断请求，修复前得到 gzip 字节且无响应头，修复后能解析预期的 HTTP 400 JSON。该检查不代表真实账号认证或模型推理验收。

### Windows caption after rc.2

Harness 0.1.7 owns the Windows caption row once preload marks
`<html data-windows-titlebar>` and sets `--dsh-windows-titlebar-height` (40
DIP, matching the upstream Desktop): AppFrame reserves, paints and drags the
row, the sidebar collapses to zero width and its toggle sits in the caption.
Desktop no longer patches the conversation header or pads the expanded sidebar
for the caption; the former `data-dsh-conversation-header` marker and the
sidebar's non-macOS padding were removed from their patches.

The caption menubar ("应用" / "编辑") sits in the upstream seat beside the
sidebar toggle (`--dsh-windows-menu-start`) and opens native popup menus from
the main process. The application menu carries every Desktop command the former
dropdown offered (phone pairing, Harness restart, Safe Mode, log, session
export, view and zoom, updates, about, exit); edit commands are delivered as key
events so editor-owned history receives them. Desktop's own local pages, which
have no AppFrame, get the menubar at the caption's left edge and a drag strip.

Regression: `test/windows-titlebar.test.ts` (menu contents, commands, key
events, request validation) and `test/windows-menu-bar.test.ts` (seat,
labels, popup request). Visual checks on Windows (DPI, zoom, maximize,
collapsed sidebar, caption buttons) are still required.

## 桌面普通 Profile 的插件兼容策略

目标：`dsh-app-boot` 和 `dsh-plugin-manager` 的 `0.4.1-alpha.1` 补丁。
桌面普通 Host 为自己的 Profile 选择试运行策略，独立 CLI、配置编辑器和安全模式不继承该策略。已装插件版本声明不匹配时允许尝试加载和重新启用，列表保留真实行及运行状态，不以声明告警替代实际运行错误。
本次不改桌面新装时的告警策略，也不引入自动豁免；更新仍要求兼容版本。提示中的更新、停用和详情由桌面自有插件调用官方管理接口，重试仅清除跳过状态。
告警表示兼容性未经确认，不能当作实际加载成功；不修改第三方 manifest 或自动写入版本豁免。

Profile 组合仍从当前 Profile 和安装 anchor 解析；普通 Profile 与 Safe Mode 的依赖解析范围不变。
非字符串 peer 字段仍保留原始诊断。第三方组合包缺包或清单/patch 损坏时跳过该包并继续启动；`dsh-base`、`dsh-web-app`、用户 `cordis.patch.yml` 和 Profile 清单损坏仍抛错。非核心插件 import/apply/activation 失败或启动超时只停自己，进入应用后提示原因；核心项失败仍进入恢复入口。Host 的 `ready.pluginFailures` 带上行 id、包名、归属和加载链。弄崩 Host 或连续两次卡住的第三方插件写入跳过记录，并在下次启动的插件初始化前生效。核心项失败不误指第三方插件；替换核心项的插件被跳过时跳过整包并恢复原来的核心项。崩溃归因只看崩溃输出；没有归属时不把先前隔离插件的堆栈当成原因。堆栈顶部是核心包时只把第三方列为可能原因。核心项自己报错时不怪无关卡住插件。停用、改配置、重新启用或更换卡住的插件不得堵住后续安装或启停。HMR 无法确认旧实例已停止时，返回待重启，不再强行热替换；安装成功不等于新模块已激活。只改核心配置的插件按行跳过时保留其余行。可选插件导入卡住按启动超时放行。卡住的行只在配置变化、强制恢复或同名更新时重启；导入放行后完成、失败、停用或移除时，后续重载不得卡住，迟到导入不得重新启动已停用或已移除的行。把失败行换成仍在导入的模块时，重载也要在可选超时后放行。隔离标记不出现在返回给用户的更新失败文本里。Host 退出附带的日志噪声不作为崩溃原因。跳过记录写失败不影响已经成功的启动；重试清除失败时要如实说明。桌面 `profileBundlePackageBackend` 未启动时，插件安装、更新和卸载直接失败，不退回官方 pnpm 流程。
仅放宽版本声明门禁，不放宽 generation 依赖闭包与宿主单例校验。

超时后转为普通错误时仍保留本轮超时计数；只有同一插件、版本和行的当前实例确实激活时才清零。状态列表暂时为空、停用、更新中的移除都不是激活证据。旧记录里的 `wholePackage` 不用于扩大行级跳过，是否需要恢复原核心项只按当前组合包的实际补丁判断。
安装告警进入安装输出和日志，启动告警按同一声明及运行时版本在每个进程中去重。

自动重启只在工作区挂载前、有可核实且唯一的第三方崩溃栈证据时执行一次。异步上下文、日志提到包名或多个互相冲突的归属都不足以自动停用。首次启动与恢复重试共用工作区加载流程；只有当前 Host 对应的网页完成挂载才持久化该次崩溃跳过。无法确定原因时用户可以手动选择本次不加载第三方插件，或进入安全模式。

回归：`profile-boot-preflight.test.ts`、`shell/plugin-failure-identify.test.ts`、`shell/host-failure-intake.test.ts`、`shell/plugin-skip-record.test.ts`、`desktop-plugin-failure-actions.test.mjs`、`plugin-version-policy.test.mjs`。
覆盖旧声明正常运行、实际 API 失败、损坏输入、manager 安装不回滚及 manifest 不变。
当上游支持宿主选择同等告警策略时，改用公开配置并移除此策略补丁。

## CLI-only peer 校验

`@deepseek-ai/dsh@0.1.7-rc.2` 只提供 `bin.dsh = lib/bin.js`，没有可导入根入口。
generation 校验不能把 `require.resolve()` 失败直接当作缺包：对于没有 main/exports 的 CLI 包，检查包内实际存在的 bin 文件，再沿用宿主目录和单例校验。
不执行 CLI，不用 bin 掩盖损坏的 main/exports，不接受目录、缺失文件或越出包目录的 bin。
这只影响安装后依赖校验阶段，不改变 Profile 解析基准和插件加载协议；实际 import/激活仍由 Harness 验证。
回归位于 `test/generation-installer.test.ts`。旧 CI 安装包需重新构建后才能获得此修复。
