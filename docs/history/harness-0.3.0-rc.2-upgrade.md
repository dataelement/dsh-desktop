# Harness 0.3.0-rc.2 升级记录

本轮在分支 `upgrade/harness-0.3.0-rc.1` 上把 Harness 从 `0.3.0-rc.1` 升到 `0.3.0-rc.2`（上游标签 `dsh-v0.3.0-rc.2`，提交 `3c8592f5417a5cb74e52832ac656260f3a3b58ee`）。bisheng-work 没有改动。`docs/desktop-package-size.zh.md` 仍不提交。

## 依赖与基线

- 根 `package.json` 里精确的 `@deepseek-ai/dsh*` `0.3.0-rc.1` 改为 `0.3.0-rc.2`。桌面插件 peer 在既有 `|| 0.3.0-rc.1` 后追加 `|| 0.3.0-rc.2`。
- Cordis 仍是 `~4.2.0`，schemastery 仍是 `~3.20.0`。Electron `44.7.0`、Profile pnpm `10.34.5`、koffi `3.1.5`、pi-ai `1.9.0`、libreoffice-kit `0.2.5`、React `19.3.1` 不动。
- [upstream-baseline.json](../../upstream-baseline.json) 只把 `dshVersion` 改为 `0.3.0-rc.2`。`portedDshVersion` 仍是 `0.2.2-rc.5`，`commit` 仍是 `9c2670d3bce5275e0d1610272958121af87787bb`。没有移植官方强制更新、欢迎窗、托盘官方化、stable/develop/nightly 或 Linux AppImage。

## 产品决定

- 自动电脑操作跟随官方：不在 `src/main/shell/product-patch.ts` 禁用 `ui-cua` 或 `cua-runtime`。开关来自 `dsh-web-app` 的 `cua.patch.yml`，默认关闭。用户可以在插件页的「内置插件配置」里打开。Linux 上该补丁直接禁用 `ui-cua`。不创建、不启动 `cua-mcp` profile。
- 安全模式和启动恢复读写普通 Profile `cordis.patch.yml` 里 `ui-cua.config.enabled`，不再增删已停发的 `@deepseek-ai/dsh-cua-bundle`。只改这一项。开关为关时，安全模式不列出电脑操作。恢复只认 `failed to apply/import/activate loader entry` 或 `failed to prepare profile bundle` 里点名的受控包，包括 `@deepseek-ai/dsh-cua/runtime-group`。同一失败里点名的已安装市场插件一并返回。栈路径或整段诊断里的包名不算。原始报错保留。
- 其余接缝保持 rc.1：`remote-connection` 与 `authentication-token` 关闭；手机连接仍走桌面自己的桥；遥测关闭；聊天导入只在 Safe Mode 禁用；exec-host 和会话自动续跑不写入桌面补丁。

## 补丁

39 个 `+0.3.0-rc.1.patch` 改名为 `+0.3.0-rc.2.patch`。

- 36 个对 rc.2 的包可以无模糊匹配套上。
- `dsh-app-boot` 的安装锚点块按新代码重放，并保留官方 `migrateCuaBundle(...)`。
- `dsh-client-ui-sidebar`、`dsh-client-ui-settings-general` 的压缩行只更新版本串（`0.3.0-rc.2-7196f87`、`0.3.0-rc.2`）。
- `dsh` 补丁里的 `package.json` 版本串改为 `0.3.0-rc.2`。生成时仍需 `--exclude 'a^'`，因为 patch-package 默认排除 `package.json`。

## 电脑操作辅助程序

`scripts/release/build-cua-native.cjs` 由 `beforePack` 调用。macOS 每个打包架构编译 `dsh-cua-animator`；Windows x64 再编译 `dsh-app-cast-helper.exe`；Linux 不编译。sha256、文件头架构或预览辅助程序的 `sdk` 与已安装 libreoffice-kit 版本不一致时，打包失败。`asarUnpack` 增加这两个包的 `native/bin`。

开发模式 `npm run dev` 不编译这两个程序，所以开发窗口没有操作动画，Windows 开发窗口也没有独立预览辅助程序。macOS 预览在开关打开后仍使用 `dsh-cua-macos` 里伴随的 helper。生成的 `native/bin` 不提交。

## Windows 安装目录被辅助进程占用

现场：BISHENG 主程序和 Host 于 15:13:08 正常退出，安装器 15:13:11 启动。15:12:23 启动的 `dsh-cua-windows.exe`（PID 3500）仍在旧安装目录运行，安装器备份旧目录失败，弹窗是“无法备份旧版本目录”。大约十分钟后该进程自己退出，点“重试”成功。

代码上的原因：

- [src/main/shell/backend/host-process.ts](../../src/main/shell/backend/host-process.ts) 的 `stop` 向 Host 发 shutdown，最多等 10 秒，然后 SIGTERM、SIGKILL。它不等待 `dsh-cua-windows.exe`。官方服务可以脱离启动它的进程，没有连接时最长保留 `connectTimeoutMs`（默认 10 分钟）。这次现场和这个时间相符，但不能区分是空闲超时，还是当时另有进程持有它的 Job 句柄。
- 安装顺序是先解压到 `.new-{GUID}`，再执行 electron-builder 的 `CHECK_APP_RUNNING`，最后 `dshPromoteDirectories` 把旧目录改名为 `.old-{GUID}`。`CHECK_APP_RUNNING` 在 PowerShell 可用时按安装目录结束进程；不可用时只按主程序名查找。主程序已经退出时，按名字的检查看不到辅助进程。这次现场不能区分 PowerShell 不可用，还是按路径结束没有成功。
- 改名失败后原来只重试约 2 秒。错误码来自改名之后另一次取错误码的调用，弹窗里的 80 不能当作这次失败的原因。

改动在 [build/installer-directories.nsh](../../build/installer-directories.nsh)：备份和换位改名之前，结束可执行路径位于旧安装目录下的进程（路径末尾加 `\`，并排除安装器自己的 PID），然后最多等约 15 秒确认它们退出。PowerShell 不可用时按 `dsh-cua-windows.exe`、`dsh-cua-animator.exe`、`dsh-app-cast-helper.exe` 结束，并在安装日志写明走了这条降级路径。仍然失败时，对话框和安装日志列出最多 5 个占用进程的名称和 PID。改名改用 `MoveFileW`，错误码来自同一次调用。用户点“重试”会再清一次。静默安装沿用原来的 `/SD IDCANCEL`，不会停在看不见的对话框上。

结束这个共享服务会让另一个正在使用它的应用断开一次电脑操作，下次从它自己的目录重新启动。应用的退出路径没有改：辅助进程按官方设计可以比 Host 活得更久，安装器不能等满 10 分钟。

macOS 不改。macOS 替换 `.app` 不要求文件没有被打开。本机观察到 `dsh-cua-native --serve` 从 `~/Library/Application Support/DeepSeek Harness/Computer Use/<hash>/` 运行，不在应用包内。没有做过 macOS 升级实测。

## 验证

本机为 macOS arm64。

已执行并通过：

- 干净 `npm ci`：46 个补丁全部重放，品牌资源安装成功，退出码 0。没有留下 `.orig` 或 `.rej`。npm 提示 7 个包的 install script 不在 allowScripts 里。随后单独跑了两份 esbuild install、subprocess helper、koffi cnoke、node-pty prebuild/postinstall 和 protobufjs postinstall。
- `node scripts/check-upstream-baseline.mjs`：基线 `0.3.0-rc.2` 与锁文件一致。
- `npm run typecheck`。
- `git diff --check`。
- `npm test`：第一次全量有 1 个失败，是 PPT 生成包的 peer 仍停在 `0.3.0-rc.1`；断言改为包含 `0.3.0-rc.2` 后，`test/ppt-integration.test.ts` 16 个用例通过。第二次全量另有 1 个失败：`test/ppt-import-memory.test.mjs` 在整套并行时没有把子进程退出认成「内存预算」，单独重跑 11 个用例通过。该测试不读 Harness 版本，失败时机器还在跑打包准备，按负载抖动处理，不改断言。其余为 433 个文件通过、4 个跳过；4085 个用例通过、17 个跳过。
- Host 启用清单：macOS 临时 Profile 含 `include:ui-cua`，不含 `include:cua-macos`、`include:cua-windows`、`include:frame-forwarding`、`include:app-cast`、`include:cua-animations`，也不含 `include:remote-connection`。旧 Profile 带 `@deepseek-ai/dsh-cua-bundle` 启动后，bundles 里不再有它，`ui-cua` 为开启。

已执行的安装包和窗口：

- macOS arm64 开发包 `CSC_IDENTITY_AUTO_DISCOVERY=false npm run package:dev:mac:arm64` 成功。`beforePack` 用 Swift 编出 `dsh-cua-animator`。`app.asar.unpacked` 下有 `dsh-cua-animations/native/bin/darwin-arm64/dsh-cua-animator` 和 `WindowBorder.metal`。`node -e` 调用 `verifyAsarUnpack` 通过。动画程序 `codesign --verify` 通过，签名是链接器 ad-hoc。整个 `.app` 没有重签：开发包关掉了签名身份发现，`codesign --verify` 报 resources 与签名不一致。这和 CI 的 development 模式一样，不是正式签名包。
- 体积记在未跟踪的 [desktop-package-size.zh.md](../desktop-package-size.zh.md) 第 8 节。开发包 DMG 压缩字节 453,744,085，镜像非空字节 1,386,952,704。对照的是 2026-12-04 的 0.15.0 正式包，不是同一类产物。该文件仍不提交。
- 独立 Profile `dsh-rc2-check` 启动了开发包，日志出现 `Harness is ready`，用户目录不是 `dsh-desktop` 或 `dsh-desktop-dev`。默认没有 `ui-cua` 用户补丁。把该 Profile 的开关写成开启后再次启动，Host 仍然 ready，期间出现过一个 `dsh-cua-native --serve`。没有看到边框动画进程，也没有打开预览。没有发送电脑操作。测完已删除这个临时 Profile。没有点开插件页「内置插件配置」，所以页面文案本身没有在窗口里核对。安全模式开关由 `test/shell/safe-mode-manager.test.ts` 和 `test/shell/startup-recovery.test.ts` 覆盖。

未完成，不能写成通过：

- 插件页上亲眼看到「自动电脑操作」为关。
- 打开开关后的预览画面和边框动画。
- Windows x64 打包、两个 exe 的编译和签名、Windows 上的预览和动画。本机没有 `dotnet`。CI 的 Windows 任务还没拿这批改动跑过。
- 安装器清场没有在 Windows 上跑过。生成脚本的断言只能证明安装脚本里有这几步。还要实测：开着电脑操作时从应用内升级；另一个应用共用辅助进程时升级；PowerShell 被禁用时的降级提示；静默升级不卡在隐藏对话框上。
- 正式签名、公证后的 macOS 包。开发模式 `npm run dev` 不编译动画程序和 Windows 预览辅助程序。
