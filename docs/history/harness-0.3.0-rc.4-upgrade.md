# Harness 0.3.0-rc.4 升级记录

本轮在分支 `upgrade/harness-0.3.0-rc.4` 上把 Harness 从 `0.3.0-rc.2` 升到 `0.3.0-rc.4`（上游标签 `dsh-v0.3.0-rc.4`，提交 `22a53e17f6b4c38096bfa655da76c46f2f9887b3`）。本轮包含 rc.3 的产品变化。bisheng-work 没有改动。`docs/desktop-package-size.zh.md` 和 `0.16.0-提测清单.md` 仍不提交。

## 依赖与基线

- 根 `package.json` 里精确钉住的 223 个 `@deepseek-ai/dsh*` 从 `0.3.0-rc.2` 改为 `0.3.0-rc.4`。安装前用 `npm view <包>@0.3.0-rc.4 version` 逐个确认这些包都已发布。
- 基础库按 rc.4 声明改为 Cordis `4.2.1`、cosmokit `1.10.1`、schemastery `3.20.1`、loader/include/group/hmr `1.2.1`、timer `1.3.1`。Electron `44.7.0`、Profile pnpm `10.34.5`、koffi `3.1.5`、pi-ai `1.9.0`、libreoffice-kit `0.2.5`、React `19.3.1` 不动。
- 桌面插件 peer 在既有范围后追加 `|| 0.3.0-rc.4`；Cordis peer 追加 `|| 4.2.1`。PPT core/adapter 的 schemastery 钉到 `3.20.1`。
- [upstream-baseline.json](../../upstream-baseline.json) 只把 `dshVersion` 改为 `0.3.0-rc.4`。`portedDshVersion` 仍是 `0.2.2-rc.5`，`commit` 仍是 `9c2670d3bce5275e0d1610272958121af87787bb`。Computer Use 相关 divergence 改为：内置开关默认开启，安全模式在开关为开时列出并可关闭。

## 产品决定

- 自动电脑操作跟随官方默认开启。`@deepseek-ai/dsh-cua` 的 `enabled` 默认值是 `true`。未写 `ui-cua.config.enabled` 的 macOS/Windows 配置会加载原生提供方、窗口预览，以及 `cua` / `cua_run_code`。Linux 上 `cua.patch.yml` 仍禁用 `ui-cua`。用户可在「插件 → 内置插件配置」关闭；显式 `enabled: false` 继续生效。
- 官方先应用 Profile 的 `cordis.patch.yml`，再应用 `$DSH_HOME/cordis.patch.yml`。Home 的 `ui-cua.config` 整块覆盖 Profile，即使只有其他键也会使 `enabled` 回到缺省值。产品补丁 `desktop-product.patch.yml` 不写 `ui-cua`。恢复和安全模式只写 Profile；若 Home 已决定开关，相同请求不写入，冲突请求明确拒绝，绝不自动修改共享文件。
- 从 V0.16/V0.17 升级、没碰过开关的用户会变成开启。已经写成 `true` / `false` 的配置保持原值。bisheng-work 以后同步时同样默认开启，企业层不单独关闭。
- 安全模式和启动恢复改用同一套分层判断。开关为关时，安全模式不列出电脑操作。启动恢复仍只认失败句里点名的受控包。
- 聊天模式跟随上游：只保留 `web_search` / `web_fetch`。桌面自己的 Office、PPT、工作台工具在聊天模式下不可用，调用返回 `UNKNOWN_TOOL`，需要时改用标准模式。不加放行补丁。
- 其余接缝保持 rc.2：`remote-connection`、`authentication-token`、遥测关闭；手机连接仍走桌面桥；聊天导入只在 Safe Mode 禁用；语音、朗读、时间线、变更请求与工作树、连接器、会话续跑保持关闭。
- rc.4 的 Bash 工具允许省略 `description`。桌面没有 `dsh-tool-bash` 补丁，跟随上游。

## 补丁

39 个 `+0.3.0-rc.2.patch` 改名为 `+0.3.0-rc.4.patch`。`@deepseek-ai/cordis-plugin-loader` 从 `1.2.0` 升到 `1.2.1` 后，原来的超时补丁仍要保留，已改名为 `+1.2.1.patch` 并重放。

新增 `@deepseek-ai+dsh-hmr+0.3.0-rc.4.patch`。同批含已知卡住的实例时，在清缓存、停用任何插件之前要求重启。手动开启模块监听时主模块与附属导入共用一次预算，超时释放锁，阻止迟到结果继续替换，但不能取消模块自身已执行的副作用。清理过程中才发现超时时不强行热替换，也不承诺恢复已经停止的实例。正常停止仍可热更新。Loader 以同一组有效任务等待和生成超时诊断，单次初始化只监听一次。回归测试为 `test/host/hmr-stuck-stop.test.ts`。上游提供非破坏性预检、有限导入与待重启结果后移除该补丁。

`DSH_OPTIONAL_STARTUP_MS`（默认 30 秒）除了限定可选插件启动，也限定下面几处插件清理等待。超时后等待方退出，不能把它视为原任务已结束：

- Loader 禁用插件时等待它的清理；超时的 fiber 会记录下来，重新组合不会再等它第二次。
- 重新组合等待被替换插件的清理，以及带依赖解析时被删除插件的清理（卸载路径），时限为预算加 2 秒。
- HMR 停止改动文件对应的插件。

重新应用配置超过时限的插件会先标成卡住，之后若应用完成，标记会清除，下次改配置时照常先等旧实例清理完，再启动新实例。重载过程中 Profile 根节点被释放时，重载以 `profile context was disposed` 拒绝。回归测试见 `test/host/plugin-isolation-matrix.test.ts` 和 `test/host/hmr-stuck-stop.test.ts`。

- 大多数补丁对 rc.4 可以重放。
- `dsh-api-remotes` 仍要把桌面补上的 `session/delete` 写进浏览器 Remote 表，并保留技能 `displayName` 与插件清单 `managedSource` 的内联 codec。rc.4 的压缩 `client.js` 不能直接套旧补丁，已按新文件重锚。第一次全量测试里，这两处桌面字段没有写回压缩包，`test/skill-display-name-contract.test.mjs` 和 `test/plugin-manager-managed-source.test.mjs` 失败；补回后干净 `npm ci` 能重放。
- `dsh-client-ui-sidebar`、`dsh-client-ui-settings-general` 的压缩行按 rc.4 重放桌面 slot、滚动隔离和设置页改动。侧栏版本串是 `0.3.0-rc.4-63fc956`，设置页是 `0.3.0-rc.4`。
- `dsh` 补丁里的 `package.json` 版本串改为 `0.3.0-rc.4`。生成时仍需 `--exclude 'a^'`。
- `dsh-app-boot` 保留官方 `migrateCuaBundle(...)`。
- 其余第三方补丁（undici `8.12.4`、pnpm `10.34.5`、node-pty `1.2.0-beta.15`、sherpa-onnx `1.13.8`、libreoffice-kit `0.2.5`、node-addon-system `0.1.2`）版本没有被 rc.4 带动。

## 电脑操作辅助程序与 Windows 载荷

`scripts/release/build-cua-native.cjs` 仍由 `beforePack` 调用。rc.3 改了 animator / 指针共享，打包时按新包 `native/build.mjs` 重编并复核 `asarUnpack`。开发模式 `npm run dev` 不编译这些程序。

Windows 官方包 `native/bin/win-x64` 在 rc.4 增加了 `CuaProtocol.pdb`。[载荷清单](../../scripts/cua-windows/official-payload.cjs) 在上游包校验中仍要求该调试符号；electron-builder 默认不分发 PDB，成品运行校验只去掉这一项，所有 EXE、DLL、配置和语言资源仍为必需。本机没有跑 Windows 载荷落地检查。

默认开启后，辅助进程会随启动常驻。Windows 覆盖安装仍沿用 [build/installer-directories.nsh](../../build/installer-directories.nsh)，必须在 Windows 实机验证清场。

## 验证

本机为 macOS arm64。下面的结果以本轮实际跑过的命令为准；没跑过的项写在未完成里。

已执行并通过：

- 干净 `npm ci`：46 个补丁全部重放，品牌资源安装成功，退出码 0。没有留下 `.orig` 或 `.rej`。npm 提示 7 个包的 install script 不在 allowScripts 里。随后单独跑了 esbuild install、subprocess helper、koffi cnoke、node-pty prebuild/postinstall 和 protobufjs postinstall。重放后的 `dsh-api-remotes` `client.js` 含 `session/delete`、技能 `displayName` 和 `managedSource`。
- `node scripts/check-upstream-baseline.mjs`：基线 `0.3.0-rc.4` 与锁文件一致。
- `npm run typecheck`。
- `git diff --check`。
- `npm run build`。
- `npm test`：第一次全量有 2 个失败，是 remotes 压缩包丢掉了 `displayName` 和 `managedSource`；补回并重新 `npm ci` 后，第二次全量另有 1 个失败：`test/ppt-personal-template-ui.test.mjs` 在整套并行时没有找到 `personal.save` 按钮，单独重跑 36 个用例通过。该测试不读 Harness 版本，按负载抖动处理，不改断言。第三次全量为 435 个文件通过、4 个跳过；4135 个用例通过、19 个跳过。测试结束后没有残留 `dsh-cua-native` 辅助进程。
- Host 启用清单：常规用例把临时 Profile 钉成 `enabled: false`，macOS 不含 `include:cua-macos`、`include:cua-windows`、`include:frame-forwarding`、`include:app-cast`、`include:cua-animations`。不写开关时，macOS 出现 `include:cua-macos`、`include:frame-forwarding`、`include:app-cast`、`include:cua-animations`。安全模式和启动恢复由 `test/shell/safe-mode-manager.test.ts`、`test/shell/startup-recovery.test.ts` 覆盖。
- Windows 包文件名单：解开 `@deepseek-ai/dsh-cua-windows@0.3.0-rc.4`，`native/bin/win-x64` 含清单中的全部文件，并新增 `CuaProtocol.pdb`。本机没有跑 Windows 载荷落地检查。

未完成，不能写成通过：

- 插件页上亲眼看到「自动电脑操作」默认开启，以及手动关闭后重启仍关闭。
- 开启后首次启动是否立刻弹出 macOS 屏幕录制/辅助功能权限，还是等第一次使用才弹。
- 打开开关后的预览画面、虚拟指针和边框动画。
- 真机电脑操作。
- macOS 开发包核对 unpack 后的 CUA 原生产物。
- Windows x64 打包、两个 exe 的编译和签名、Windows 上的预览和动画。
- 安装器清场：开着电脑操作时覆盖安装；另一个应用共用辅助进程时升级；PowerShell 被禁用时的降级提示；静默升级。
- 正式签名、公证后的 macOS 包。
- bisheng-work 同步。

## 后续插件隔离修复（2026-12-23）

- 普通 Host 明确选择试运行策略，不让版本放宽规则影响独立 CLI、配置编辑器或 Safe Mode。列表把声明告警与实际错误分开；桌面新装拦截和版本豁免入口另行处理。升级仍检查兼容性。
- Loader 在合成后的行上执行本次跳过，早于导入，也适用于重组。权限、审批、沙箱策略、设置、模型和工作区等必需项失败不能算成功。修复恢复重试误用上一次失败 Promise 的问题，失败重试交给同一错误队列。
- 客户端脚本、模块创建与激活共用启动时限；可选插件失败不阻断健康 UI。桌面自有插件通过 `shell.overlay` 提供详情、更新、停用与重试。上游提供同等限时和隔离机制时可移除对应客户端补丁，保留桌面挂载确认接缝。
- 仅凭异步上下文或日志包名不自动跳过。确认唯一第三方崩溃栈后最多自动重试一次；当前 Host 的工作区挂载后才保存崩溃跳过记录。记录更新在主进程内串行执行，同目录原子替换。未知故障由用户选择本次跳过第三方插件或进入安全模式。
- 补充验证：独立临时目录用 Node 26.14.0 离线 `npm ci`，根 postinstall 重放 47 个补丁（含新增 HMR 补丁）并写入品牌资源；本次修改的六个依赖包与工作区逐文件比对一致。该检查不代表七个未列入 npm allowScripts 的依赖安装脚本都已运行，也不代替安装包验证。
