# Harness 0.4.1-alpha.1 升级记录

验证状态：命令验收已完成。真实界面挂载、旧版恢复演练和安装后进入工作区仍未完成。本轮交付到测试结果为止，不合并发布分支、不打发布标签、不推送正式更新渠道。

本轮在分支 `upgrade/harness-0.4.1-alpha.1` 上把 Harness 从 `0.3.0-rc.4` 直接升到 `0.4.1-alpha.1`（上游标签 `dsh-v0.4.1-alpha.1`，提交 `c66d0951286d8351e85186dc50d660ae2703ba4c`）。中间包含 `0.3.0-rc.5`、`0.4.0-alpha.1/2/3`、`0.4.0-rc.1` 和 `0.4.0-rc.2`。没有独立的 `0.4.0` 正式版。bisheng-work 没有改动。`docs/desktop-package-size.zh.md` 仍不提交。

## 依赖与基线

- 根依赖按 `0.4.1-alpha.1` 闭包重算。当前精确钉住 221 个 `@deepseek-ai/dsh*`，全部是 `0.4.1-alpha.1`。
- 移除已停发包：`dsh-agent-tool-presentation`、`dsh-tool-ralph`、`dsh-tool-workflow`、`dsh-workflow`、`dsh-workflow-ptc`。同时去掉不再进入闭包的 hook/webhook 包。
- 新增根钉扎：`dsh-auxiliary-model`、`dsh-client-commands`、`dsh-client-input-trigger`、`dsh-client-ui-code-viewer`、`dsh-session-search`、`dsh-session-search-sqlite`、`dsh-shell-local`、`dsh-tool-cua`、`dsh-tool-registry-ptc`。
- 基础库改为 Cordis `4.3.1-alpha.1`、cosmokit `1.11.1-alpha.1`、schemastery `3.21.1-alpha.1`、loader/include/group/hmr `1.3.1-alpha.1`、timer `1.4.1-alpha.1`。pi-ai override 钉到 `1.12.0`。Electron `44.7.0`、Profile pnpm `10.34.5`、koffi `3.1.5`、libreoffice-kit `0.2.5`、React `19.3.1` 不动。
- 桌面插件 peer 在既有范围后追加 `|| 0.4.1-alpha.1`；Cordis peer 追加 `|| 4.3.1-alpha.1`。PPT core/adapter 的 schemastery 钉到 `3.21.1-alpha.1`。
- [upstream-baseline.json](../../upstream-baseline.json) 只把 `dshVersion` 改为 `0.4.1-alpha.1`。`portedDshVersion` 仍是 `0.2.2-rc.5`，`commit` 仍是 `9c2670d3bce5275e0d1610272958121af87787bb`。

## 数据升级与回退

升级后不能直接退回旧版。

- `<DSH_HOME>/storages/workspace.json` 在 Host 首次打开时升到版本 3。旧版以 `version-mismatch` 拒绝。
- `<DSH_HOME>/storages/schedule.json` 声明版本 3，并兼容读取版本 1 和 2。打开、列出或查看任务不写文件；编辑、投递或把旧目录目标改写成 `workspaceId` 后才把单元标成版本 3。旧版在那次写入之后拒绝该文件。
- 属于工作区的会话在新版跑过一轮后，日志会写入 `environment/change`，旧版打不开这些会话。

处理：

- 普通启动和 Safe Mode 在 Host 之前运行 [storage-upgrade-backup.ts](../../src/main/profile/storage-upgrade-backup.ts)。两份文件只要还是旧版本，就写成 `*.pre-0.4.1-backup`。当前文件仍是旧版本时刷新备份；已经升到新版本后不改备份。刷新先写临时文件并核对。备份失败则停止启动。启动时先恢复未完成的回退；Host 启动成功后再丢掉 `*.pre-downgrade`。
- 应用内回退和关于页安装低于 `0.18.0` 的历史版本时，先停 Host，再按 [storage-downgrade.ts](../../src/main/profile/storage-downgrade.ts) 准备旧版数据：优先恢复字段仍能被 0.17 读取的 `*.pre-0.4.1-backup`，没有可用备份时把版本 3 反向写成版本 2。只恢复旧版会读的 `profiles/web/cordis.patch.yml`。回退副本先写临时文件再替换。安装失败按 `*.pre-downgrade` 写回，并重新拉起 Host；重启失败时再重试 Host。用户自行重装旧安装包仍需手工恢复备份。升级后新建的工作区在恢复备份后不会出现在旧版；升级后聊过的会话旧版打不开。
- 网页版导入发生在备份之前。版本 2 和版本 3 的真实 `{ unit, global, tables }` 文件都能计数和导入。
- 旧数据演练使用临时目录，不使用真实 `DSH_HOME`。回归入口是 `test/host/storage-upgrade-rehearsal.test.ts`。

## 产品决定

- 默认会话模式跟随上游：智能体模式 `ptc`。聊天模式 `chat` 默认可开；传统模式 `standard` 默认关闭；极简模式 `minimal` 默认隐藏；内置创造模式 `cordis` 移除。
- 旧 `preset-cordis` 覆盖在 Host 启动前改写成独立 insert，保留 id `cordis`。`standard` / `minimal` 的整块覆盖补上 `legacy` / `hidden`。自定义组成补上工具注册表；`ptc` / `standard` / 旧 `cordis` 补上 `tool-cua`，不放宽用户已关掉的工具。
- 手机页按新 ID 显示智能体模式、聊天模式、传统模式；`availability: hidden` 的模式不出现在选择器里，当前会话仍显示原预设。创造模式文案去掉。
- 产品 overlay 继续关闭 `authentication-token`、`remote-connection`、遥测、官方账号页和官方品牌。手机仍走桌面桥。Safe Mode 关闭聊天导入。
- 自动电脑操作继续跟随官方默认开启。0.4.1 起还可按预设开关：内置 `ptc`、`standard` 带 `tool-cua`；`minimal` 和 `chat` 默认不带。全局 `ui-cua` 开关仍保留。
- 仅 Windows 安装版把可执行文件所在目录写入 `DSH_DESKTOP_INSTALLATION_DIRECTORY`。官方工作区 UI 已有确认对话框。工作台自建工作区在收到 `workspace/installation-directory` 后先询问，再带 `acceptInstallationDirectory: true` 重发。本仓原生选目录只返回路径，确认仍由随后的 `workspace.create` 触发。`dsh-desktop-client-ui` 不创建工作区，也不实现 `insideInstallationDirectory`。
- rc.2 新建文本文件请求 `0644`。桌面不改默认 umask。图形会话启动时继承该会话掩码。
- 聊天模式仍只保留 `web_search` / `web_fetch`。桌面 Office、PPT、工作台工具在聊天模式下不可用。

## 补丁

原来的 `+0.3.0-rc.4.patch` 已删除。当前 `patches/` 有 40 个 `+0.4.1-alpha.1.patch`、1 个 `cordis-plugin-loader+1.3.1-alpha.1.patch`，以及未改版本的第三方补丁。

- 删除已被上游吸收的 `dsh-session-persistence` 补丁。`dsh-session-persistence-jsonl` 只保留把身份不匹配的损坏日志包成 `SessionPersistenceCorruptionError`。
- 新增 `dsh-client-input-trigger` 补丁。0.4.1 把控制器从 `dsh-client-ui-input-trigger` 拆出后，键盘/指针来源和删除前选中引用仍要保留。
- `dsh-api-session-controller` 的桌面 `session/delete` 改走 `SessionPersistence.reserveDeletion()`。客户端 bundle 保留 0.4.1 的 `inbox` 快照，并继续提供桌面 `readFileHostPath`。不能把旧的 `pendingSubmissions` 快照带回来，否则输入框会因 `inbox.hasUnsettled` 崩溃。
- `dsh-client-ui-model-selection` 保留 0.4.1 的 `readCatalog()` / `refreshCatalog()` / `catalogState`。不能把旧 bundle 重锚回来，否则设置里的模型页会停在加载文案。桌面仍不自动高亮第一项，方向键可从空选中开始移动，DeepSeek 提供方继续显示 Off。
- `dsh-workspace` 继续保留 `forgetSession`。0.4.1 只保留 `headers` 索引，删除时同时清掉归档和置顶；不能再写已经不存在的 `sessionPaths` / `invalidSessionPaths`。
- `dsh-client-ui-workspace` 保留 0.4.1 的编辑工作区对话框，不把旧重命名对话框带回来。桌面 persist 仍会写入尚未保存的会话顺序。
- 侧栏继续提供桌面 slot，并关掉 0.4.1 恢复的原生 `createScrollHandoff`，避免列表滚动互相带动。宽侧栏品牌行继续带 `data-dsh-sidebar-brand-identity`，桌面样式据此隐藏 logo。macOS 和 Windows 标题栏继续沿用 0.17 的做法，不渲染 logo 行；Windows 的收起按钮仍放在标题栏，避免空出一段高度把「新会话」顶下去。
- `dsh-app-boot` 按 Cordis 4.3 用 `isReady` 判断激活，并保留重载等待、卡住标记和有限清理。
- `dsh-web-frontend` 保留桌面启动时限、卡住入口审计、挂载检查和清理超时。
- `dsh` 补丁里的版本串改为 `0.4.1-alpha.1`。生成时仍需 `--exclude 'a^'`。
- `dsh-office-kit` 仍只保留 ASAR `lstatSync != null` 修复。`officeKit.render` 的 `{ path, hostId? }` 已由上游提供。

## 升级指南核对

共 45 份。下面写本仓结论。

### v0.4.0-alpha.1

- `agent-carrier`：本仓无调用。
- `auxiliary-models`：随运行时进入。桌面没有另写标题/翻译模型覆盖。
- `compaction-pressure-trigger`：本仓无自定义压缩配置。
- `cordis-associate-colon`：新代码用 `:`。历史 `.` 键名仍兼容。
- `cordis-event-options`：本仓 `ctx.on` / `ctx.once` 没有布尔 `prepend`。
- `job-registry-detach`：模型 `job_list` 会过滤 `attached` 前台任务。`JobRegistry.list` 仍返回这些任务。退出检查继续走 `jobs.list`，前台命令运行中仍会提示。回归见 `test/host/quit-inspection.test.ts`。
- `new-file-preview-removal`：本仓无 `newFilePreview` 配置。
- `pi-ai-1-11-model-catalog`：已保存模型不会自动替换。用户若仍选中被移除的模型，需要在设置里重选。
- `subagent-parent-options`：本仓无调用。
- `workspace-client-environments`：工作区补丁按编辑对话框重锚。手机桥处理 `replace`、`environment`、`environmentRemoved`。
- `workspace-environment`：存储升到版本 3。启动前备份。`forgetSession` 仍由桌面补丁提供，并按 0.4.1 的 `headers` 索引清理。
- `workspace-identity-by-id`：工作区和定时任务改用 id。工作台创建仍按路径调用 `workspaces.create`，由上游按目录登记。

### v0.4.0-alpha.2

- `agent-loop-create`：本仓无 `agentLoop.create` 调用。
- `client-commands`：标准 Web 组合已加载。根依赖补上该包。
- `conversation-scroll-marks`：chat 补丁按新滚动区域重锚。
- `cordis-std-timer`：本仓源码无 `ctx.timer` 调用。
- `cua-helper-build`：macOS 辅助程序改为随包预构建。`scripts/release/build-cua-native.cjs` 仍调用动画包和 Windows `dsh-app-cast` 的 `native/build.mjs`，不调用已删除的 `buildNativeExecutable`。`asarUnpack` 继续覆盖四个 CUA 包的 `native/bin/**/*`。
- `explicit-hostid-workspace-files`：`sessionDragAddress` 拒绝带 `hostId` 的会话地址。桌面插件不直接调用 `officeKit.render` / `workspaceFiles`。
- `forge-service-domains`：Forge 仍默认关闭。本仓无 Forge 调用。
- `input-trigger`：根依赖补上 `dsh-client-input-trigger`。UI 补丁和控制器补丁都已重锚。
- `ptc-remove-execution-mode`：本仓无自定义 PTC 执行模式。
- `session-search-remote-stream`：本仓无旧 `session/search` 调用。
- `session-search-service`：搜索走 `dsh-session-search-sqlite`。根依赖同时钉住 peer `dsh-session-search`。
- `subagent-fork-step`：随运行时进入。
- `team-menu-default`：标准 Web 组合已处理。
- `transcript-width-variables`：Office / PPT 面板仍挂在输入区，并继续读取 `--dsh-composer-card-max-width`。
- `workspace-session-stop-session-ids`：随 `session/delete` 补丁按新参数重锚。

### v0.4.0-alpha.3

- `llm-type-map-declarations`：本仓无自定义 `MessageSourceMap` 合并声明。

### v0.4.0-rc.2

- `new-text-file-permissions`：随运行时进入。桌面不改默认 umask。

### v0.4.1-alpha.1

- `agent-preset-select`：本仓无 `recompose` 调用。
- `auto-review-response-review`：Auto 审查保持默认关闭。包已升级。
- `browser-binary-results`：本仓没有自定义 `sidebar.right.tab.document` 渲染器。
- `cordis-bail-result`：本仓无 `isBailed` 调用。
- `cordis-fiber-error`：本仓无 `CordisError` 调用。
- `cordis-fiber-liveness`：Host 激活判断改为 `fiber.isReady`。`ctx.plugin` 仍作为弃用别名存在；Host 认证已改 `ctx.use`。
- `cordis-fiber-signal`：插件隔离和 HMR 补丁按新卸载语义重锚。
- `cua-preset-tools`：旧预设改写时补 `tool-cua`。
- `deepseek-credential-sources`：本仓关闭官方账号页。源码无 `resolveRequestCredential`、`openChatHistoryExport` 或账号通知调用。
- `file-creation-mode`：桌面插件不直接调用 `ctx.fs.writeText`。
- `inbox-admitting-projection`：工作台未注册 `conversation.chat.flow`。chat 补丁跟随上游 inbox 投影。
- `local-shell-providers`：根依赖补上 `dsh-shell-local`。本仓无已删除的 bash/pwsh 配置断言。
- `pi-ai-1-12-model-catalog`：override 钉到 `1.12.0`。已保存模型不会自动替换。
- `schedule-cleanup`：本仓无 `SOURCE_DISPOSAL_FAILED` 分支。
- `session-modes`：启用清单去掉 `preset-cordis`。手机页、旧预设迁移和默认模式按上文处理。
- `sidebar-text-preview`：根依赖和启用清单包含 `dsh-client-ui-code-viewer`。
- `workspace-installation-directory`：仅 Windows 安装版传入安装目录。工作台补确认。macOS / Linux / 开发态不设置该变量。

## 0.4.0-rc.1 清单

### 新增功能

- 会话全文搜索：随 `dsh-session-search-sqlite` 进入。本机界面抽查见验证节。
- 辅助模型：随运行时进入。本机界面抽查见验证节。
- 工作区多本地目录：随运行时进入。本机界面抽查见验证节。

### 体验优化

长会话流畅度、停止后恢复排队消息、后台任务列表、聊天引用 Markdown、新会话沿用团队协作、CUA 键鼠与等待状态、插件管理双栏、MCP 新来源、推荐卡、输入框生成速度、Forge 大 diff、侧栏长文档滚动，都随运行时/Web UI 进入。桌面 chat/sidebar 补丁重锚后不得盖回旧行为。Forge 仍默认关闭。真机 CUA 本轮不作为本机门禁。

### 问题修复

运行时修复随包进入。官方 Desktop 壳对照：

- 更新重启：Host `stop()` 仍是 10 秒优雅退出，随后 `SIGTERM` / `SIGKILL`。本仓没有复现“插件长连接拖死更新重启”的同等缺陷，因此没有另做超时补丁。
- 退出确认：本仓继续用“正在运行或排队的任务将停止”这类总述，没有列出具体会话标题和后台任务名。这是既有产品文案，本轮没有改成官方列表。
- 更新渠道：`detectUpdateChannel` 不是本仓路径。更新走自有 feed `https://dshdesktop.com/updates/latest/`，启动时重新 `setFeedURL`。
- 无效凭据：`dsh-credentials-local` 在文档无效时拒绝激活，并且不改写原文件。本仓启动恢复页还没有单独的“查看原因并重置凭据”入口。失败原因会进入现有 Host 启动失败路径。

### 其他变更

压缩、Cordis Fiber、`:` 服务键、`EventOptions`、pi-ai、DeepSeek 模型默认输入、CUA 技能、PTC `scoped-repl`、`agents.create`、Session fork、`reserveDeletion`、移除 workflow/Ralph、工具注册表、侧栏新 slot、系统提示词，都随运行时进入。自定义配置按上面的指南处理。桌面仓库继续用现有 TypeScript 做 `typecheck`。

## 0.4.0-rc.2 清单

- 新增功能：无。
- 体验优化：无。
- 问题修复：新建文本文件请求 `0644`；已结束且手动停止的轮次重新显示分叉按钮。都随运行时进入。
- 其他变更：若要限制新文件仅自己可读，需在启动前设 `umask 077`，或把敏感文件放到 `0700` 目录。

## 0.4.1-alpha.1 清单

### 新增功能

- 自动权限审查按整次回复审查。桌面继续不主动打开。
- 会话模式简化为智能体模式。本仓接缝见产品决定。

### 体验优化

Markdown 排版、失败提示本地化、子智能体选模型、按预设开关 CUA、侧栏文本改走代码查看器，都随运行时进入。桌面补丁不得盖掉窄标题栏预设图标和代码查看器。

### 问题修复

- 运行时修复随包进入：保留队列、旧会话迁移、窄标题栏预设图标、引用文本胶囊、Windows CUA、Linux AppImage、Linux Landlock。本仓 Linux 交付是 deb，AppImage 记不适用。Landlock ASAR 补丁升级后仍保留，Linux 实机未在本轮验证。
- 官方壳：后台网页输入抢焦点。本仓侧栏浏览器有自己的客人策略，本轮没有复现同等抢焦点缺陷，因此没有移植官方补丁。
- Windows 安装目录二次确认：环境变量、官方 UI 和工作台路径已接上。本机不是 Windows 安装包，实机确认记未完成。

### 其他变更

17 份指南见上一节。Cordis `cordis` 与 `@deepseek-ai/cordis` 重定向到同一模块实例，插件解析和 Safe Mode 继续按现有约束验收。

## 电脑操作辅助程序与 Windows 载荷

`scripts/release/build-cua-native.cjs` 仍由打包流程调用。macOS 提供方加载 `native/bin/darwin-*/current.json` 指向的预构建 `.app`。动画程序仍在打包时按 `dsh-cua-animations` 的 `native/build.mjs` 重编。Windows 官方包仍随包提供 helper；本机没有跑 Windows 载荷落地检查。

## 验证

本机为 macOS。下面的结果以本轮实际跑过的命令为准；没跑过的项写在未完成里。目录包没有启动，也没有对着真实 `DSH_HOME` 或生产 Profile 打开。

### 命令

- 干净 `npm ci` 通过。postinstall 重放 47 个补丁，写入品牌资源。`node_modules` 下没有残留 `.orig` / `.rej`。
- `node scripts/check-upstream-baseline.mjs`：`upstream baseline 0.4.1-alpha.1 与锁文件一致，已登记模块都在仓库里`。
- `npm run typecheck` 通过。
- `npm run build` 通过。
- `npm test`：`Test Files  459 passed | 4 skipped (463)`，`Tests  4514 passed | 19 skipped (4533)`。
- `git diff --check` 通过。
- `npm run package:dir` 通过，产出 `dist/mac-arm64/DSH Desktop.app`。`CFBundleShortVersionString` 为 `0.12.1`，`CFBundleIdentifier` 为 `io.dsh.desktop`。asar 内 `@deepseek-ai/dsh` 版本是 `0.4.1-alpha.1`。afterPack 通过：打包注册表元数据、Harness / bootstrap / 原生模块 / 终端 / 778 依赖清单、Office 插件激活、Office 编写与 PDF 转换。CUA `dsh-cua-macos` 的 darwin-arm64 与 darwin-x64 `current.json` 在包内，`office-runtime` 也在。本机用 Developer ID 签名；`notarize` 显式为 `false`，公证跳过。

### 必过项

- 普通 Profile 和 Safe Mode 的真实 Host 子进程：`test/host/run-profile.test.ts` 通过。桌面插件与界面在真实窗口里的挂载没有跑。
- 旧数据副本升级：`test/host/storage-upgrade-rehearsal.test.ts` 通过。临时目录里的版本 2 `workspace.json` / `schedule.json` 在 Host 启动前被备份；工作区升到版本 3 后，标题、顺序、会话归属、归档和置顶仍在；定时任务标题、正文和目标会话仍在。重复启动不覆盖备份。
- 按备份恢复后用旧版启动：没有用 0.3 安装包演练。
- 旧会话打开续聊、权限预设 / 沙箱 / 审批保持：没有在真实应用里跑。
- 旧标准、极简、创造模式会话和自定义预设（含旧 `cordis` 覆盖）：迁移与改写有单元测试；真实会话续聊没有跑。
- 新建会话默认智能体模式，并完成一轮文件读写和命令执行：没有在真实应用里跑。
- 停止、排队、删除、归档和分叉：相关补丁与回归测试通过；真实界面没有跑。
- 工作台新建、切换工作区并创建会话，以及工作区编辑与多目录：工作台客户端测试覆盖安装目录确认；真实界面没有跑。
- Office 和 PPT 生成并预览：打包后的 Office 编写、结构检查和 PDF 转换通过。真实窗口里的预览没有跑。
- 手机端列出工作区 / 会话、收发消息、选择预设：手机页和手机桥测试通过。真机手机没有跑。
- 本地软链接插件、市场插件、缺少宿主 peer 和插件自带依赖：相关加载回归包含在全量测试中并通过。
- macOS 安装包安装、启动并进入工作区：只完成了目录包，没有安装或启动。Windows 包未做。

### 抽查项

下列条目本机都没有在真实界面里跑。能随运行时进入的记为随包进入但本机未跑；产品边界有测试的单独注明。

rc.1 新增功能：会话搜索、辅助模型设置页、工作区多本地目录，随包进入但本机未跑。

rc.1 体验优化：长会话滚动、停止后恢复排队、后台任务列表、聊天引用 Markdown、插件管理双栏、MCP 新来源、输入框生成速度、侧栏长文档滚动，随包进入但本机未跑。桌面 sidebar/chat 补丁已重锚。CUA 等待审批暂停状态：本机未做真机 CUA，记未完成。

rc.1 问题修复：自定义 MCP 保存密钥后测试连接、流式输出时模型选择菜单、切换会话时右侧栏过渡、路径文本中点加号菜单，随包进入但本机未跑。更新重启仍是 10 秒优雅退出后 `SIGTERM` / `SIGKILL`，本仓没有复现长连接拖死；退出确认仍用总述，没有列出具体会话和后台任务。无效凭据：激活失败且不改写原文件，有回归；启动恢复页仍没有单独的“查看原因并重置凭据”入口。

rc.2：默认 umask 下新建文本文件请求 `0644`，随包进入但本机未实测文件权限。已结束且手动停止的轮次仍显示分叉按钮，随包进入但本机未跑。

0.4.1 新增功能与体验：默认智能体模式、高级设置开关、创造模式移除，启用清单与手机页测试覆盖文案和隐藏项；真实界面没有跑。聊天模式仍只有 `web_search` / `web_fetch`，产品边界测试覆盖。Markdown 间距、失败轮次本地化、子智能体选模型、侧栏 `.txt` 代码查看器，随包进入但本机未跑。Auto 审查保持默认关闭。

0.4.1 问题修复：保留队列再发消息、旧会话迁移续聊、窄标题栏预设图标、引用文本胶囊，随包进入但本机未跑。Windows 安装目录二次确认：环境变量和工作台路径已接上，本机不是 Windows 安装包，记未完成。后台网页输入抢焦点：本仓侧栏浏览器有自己的客人策略，本轮没有复现同等缺陷，因此没有移植官方补丁，也没有在真实窗口里复测。

其他变更：普通 Profile / Safe Mode 的 Host 启动测试通过，真实窗口挂载未跑。电脑操作全局开关与按预设带 `tool-cua` 随包进入；真机电脑操作未跑。

### 未完成，不能写成通过

- 真实应用里的界面挂载，以及会话搜索、辅助模型、多目录工作区、默认智能体模式、代码查看器和排队气泡。
- 用旧版安装包恢复备份后的启动。
- macOS 目录包的安装、启动并进入工作区。
- Windows 包、Windows 安装目录确认、Windows CUA 载荷。
- 真机电脑操作。
- 公证后的 macOS 发布包。
- bisheng-work 同步。
