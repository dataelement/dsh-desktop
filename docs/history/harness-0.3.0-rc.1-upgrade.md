# Harness 0.3.0-rc.1 升级记录

本轮将 dsh-desktop 的 Harness 依赖从 `0.2.3-alpha.4` 升级到 `0.3.0-rc.1`（上游标签 `dsh-v0.3.0-rc.1`，提交 `bb6cdc38265d7e445b9ae6e18ff025cc918a9b87`）。本文记录产品决定、补丁重放和实际验证。bisheng-work 没有改动，仍停留在既有版本。没有提交、打包安装包或发布。

## 依赖与基线

- `@deepseek-ai/dsh*` 运行时系列固定为精确版本 `0.3.0-rc.1`。Cordis `4.2.0`，cordis-plugin-loader / include / group / hmr `1.2.0`，cordis-plugin-timer `1.3.0`，cosmokit `1.10.0`，schemastery `3.20.0`。overrides：`@mariozechner/pi-ai` `1.9.0`，`@deepseek-ai/libreoffice-kit` `0.2.5`，`koffi` `3.1.5`。React 与 react-dom 固定 `19.3.1`。
- Electron 保持 `44.7.0`。Profile 使用的 pnpm 保持 `10.34.5` 及既有补丁。
- [upstream-baseline.json](../../upstream-baseline.json) 的 `dshVersion` 改为 `0.3.0-rc.1`。`portedDshVersion` 仍是 `0.2.2-rc.5`，`commit` 仍是 `9c2670d3bce5275e0d1610272958121af87787bb`。官方 Desktop 源码相对 alpha.4 只改了 Linux 更新身份，本轮没有移植强制更新、欢迎窗、托盘官方化、stable/develop/nightly 或 Linux AppImage。
- Kit `0.2.5` 不再把 `@deepseek-ai/libreoffice-kit-wasm` 放进 optionalDependencies。Linux/Windows 运行时清单仍需要它，因此根依赖直接固定 wasm `0.2.4`。六个平台引擎包仍是 `0.2.4`。

## 产品决定

- 官方 `remote-connection` 在普通 Profile 和 Safe Mode 都写入 `{ id: 'remote-connection', disabled: true }`，与 `authentication-token` 同一层。`device-hub` 和 `ui-device-info` 仍由 `dsh-web-app` 挂载。侧栏二维码继续走 Desktop 自己的手机桥（打包端口 43127，开发端口 43128）。
- Computer Use 不进入任何 shipped profile 或 Safe Mode。rc.1 把它从 More 挪到 Extension，仍然是可选实验能力；启用时还会带上 `frame-forwarding`、`app-cast`、`cua-animations`。本轮没有启用。
- 会话自动续跑保持上游默认关闭。exec-host（原 Environment/SSH）保持默认关闭，不写入 `build/dsh-desktop.patch.yml`。
- 目录选择继续用 preload 的系统文件夹面板。
- DeepSeek 聊天导入跟随上游：普通 Profile 由 `@deepseek-ai/dsh-web-app` 挂载，不写 `disabled`。只有 Safe Mode 追加 `{ id: 'deepseek-chat-import', disabled: true }`。
- 遥测保持关闭。`@deepseek-ai/dsh-host-environment` 是库，不是服务。

## 补丁

`patches/` 现有 46 个补丁。干净 `npm ci` 的 postinstall 逐个重放成功，并装上了品牌资源。

相对 alpha.4 需要单独说明的重放：

- `dsh` 的补丁包含 `package.json` 的 `optionalDependencies`（桌面插件与 `react-dom`）。patch-package 默认排除 `package.json`，生成时使用了 `--exclude 'a^'`。
- layout、sidebar、chat、attachment、conversation 五个客户端包的 `client.js` 是压缩单行。旧补丁无法直接套上 rc.1，按两侧都唯一的锚点把行为差异写回后再 `node --check`，最后由 patch-package 收成补丁。`npm ci` 已证明这些补丁可以干净重放。
- 浏览器端 `@deepseek-ai/dsh-api-remotes` 的生成包里已有删除请求的 zod schema，但方法表没有 `session/delete`。补丁把该方法补进方法表，并与 `@deepseek-ai/dsh-api-session-controller/remote` 的 codec 对齐。
- plugin-manager 的 `listBundles({ names })` 在官方清单之后合并 `profileManagedBundleSource` 的行，并在该服务卸下时发出 `plugin-manager/changed`。
- libreoffice-kit `cli.js` 的 `resolveEngine` 与 `index.js` 对齐：Windows 上先做 helper 启动探测，失败后把 `platform` 传给 `readEngine`，从而走 ASAR 外的 wasm 缓存。

`systemPrompt` 和 `tools` 要等 `sessionData` 注入后才会启动。直接搭 Context 的 Office/PPT 夹具和 `scripts/office-runtime/probe.cjs` 在 `SessionProjectionRegistry` 之前加载了 `@deepseek-ai/dsh-session-data-persisted`。技能工具现在会调用 `workingDirectory.host()`；本地夹具返回 `undefined`，继续走原来的本地路径。

## 验证

本机为 macOS arm64，开发 Node `v26.14.0`。

已执行并通过：

- 干净 `npm ci`：46 个补丁全部重放，品牌资源安装成功，退出码 0。npm 同时提示 7 个包的 install script 不在 allowScripts 里（含 node-pty、koffi、esbuild）。node-pty 的 darwin-arm64 prebuild 已在包内；随后单独跑了 node-pty prebuild、esbuild install、subprocess helper 和 koffi 的 cnoke。全量测试在这之后通过。
- `node scripts/check-upstream-baseline.mjs`：基线 `0.3.0-rc.1` 与锁文件一致。
- `npm run typecheck`。
- `npm run build`：主进程与 preload 编译成功。输出里仍有既有的 `renderer config is missing`，本轮没有新增 renderer 配置。
- `git diff --check`。
- `npm test`：431 个文件通过、4 个跳过；4078 个用例通过、17 个跳过。耗时约 85 秒。其中包含 Host profile 的 401/200、启用插件清单（无 `remote-connection`、无 Computer Use，桌面模式才有 `deepseek-chat-import`）、Office ASAR 引擎选择和 plugin-manager 受管来源。

未执行，不能写成通过：

- 临时 Profile 的 Electron 窗口冷启动。没有在界面上核对设置里是否出现「远程连接」，也没有核对侧栏二维码端口。Host profile 测试只覆盖了启动清单和认证 HTTP。
- 安装包生成、签名、公证、安装升级、Windows/Linux 实机、真实模型请求。因此也没有对照 `docs/desktop-package-size.zh.md` 做体积比较。该文档仍是未跟踪文件，没有纳入本次改动。
