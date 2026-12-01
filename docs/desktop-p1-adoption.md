# Desktop P1 吸收记录

本轮按官方 `dsh-v0.2.3-alpha.3`（`841f76d3c51966375ebed9b25512ebce4ac02079`）选择性改写 P1 设计与两个 preload 行为，保留本地 Profile、用户确认更新、Safe Mode、插件修复和 GPU/进程恢复。整体旧移植基线没有冒充全量同步；逐模块来源与有意差异登记在 [upstream-baseline.json](../upstream-baseline.json)。

## 已实现的行为

| 项目 | 本地实现与行为 |
| --- | --- |
| 任务感知退出 | [确认器](../src/main/shell/quit-confirmation.ts) 与 [Host 检查](../src/host/quit-inspection.ts) 区分运行任务、已加载会话的 schedule 活动及未知状态。取消不清理；重复请求合并；普通清理未完成时重复退出继续拦截。系统结束会话、显式恢复重启及成功更新交接绕过确认；更新准备尚未停好 Host 时仍拦截提前退出，失败后重新允许任务确认。 |
| 父进程私有认证 | [main 握手](../src/main/shell/backend/parent-authentication.ts)、[Host 接收](../src/host/authentication.ts) 和 [provider](../src/host/authentication-provider.ts) 使用每 Host 32 字节随机凭据、私有 IPC、10 秒交付期限；主进程启动总期限 60 秒。ready URL 无凭据，普通与 Safe Mode 禁用 URL token；Cookie 不进入 renderer/session cookie jar，旧凭据和旧 boot generation 在重启后失效。手机桥继续复用 main 持有的当前凭据。 |
| 结构化启动诊断 | [formatter](../src/host/fatal-diagnostic.ts) 对原始 cause/AggregateError、启动项、服务、来源、插件分别给出预算和遗漏数，总计最多 64 KiB UTF-8。显式字段避免任意 config 被序列化；保留现有 main 脱敏与恢复页面路线。 |
| 完整运行时清单 | [库存](../scripts/release/runtime-manifest.cjs)、[必须资源](../scripts/release/runtime-requirements.cjs)、[依赖解析图](../scripts/release/runtime-package-graph.cjs) 校验 ASAR 和 unpacked 的真实字节、执行位、精确包身份及逐父包依赖解析，接受合法 hoist 重排，拒绝缺包和错误依赖边。after-pack 清单为 assembled；最后签名后生成应用外 sidecar，不修改已签名资源。 |
| 更新传输与资格 | [executor](../src/main/update/http-executor.ts) 对 headers 前和 body 中途静默执行 60 秒 idle deadline，持续有进展的大文件不按总时长中止。真实 updater 验证 hash、缓存拒绝/重试、单 range/multipart 和全量 fallback；原生 Windows 资格使用真实 Authenticode，进入发布与继续发布的必需门禁。 |
| 两个 preload 修复 | [guest 焦点](../src/preload/guest-keyboard.ts) 分别校验 iframe/webview，防止同名跨类型丢失或串发；[导航守卫](../src/preload/app-navigation.ts) 仅对顶层 dsh-app://app 阻止 about: Navigation API 提交，保留 guest inert lease 与恢复 iframe。 |

## 实际构建中修复的缺口

新的资源门禁发现 electron-builder 会合法重排同名多版本依赖，因此不能把 npm lock 的物理目录当作最终安装布局。门禁改为验证每个包的精确锁身份及父包实际 Node 解析边，未降为任意版本白名单。它同时发现 PPT 私有 TypeScript 6.0.3 未进入 ASAR；现从已锁定的 source 私有依赖做显式打包投影，与根部另一版本共存，PPT 解析到其正确私有版本。Linux 的无扩展名 landlock-run 也已加入解包规则和执行位门禁。

## PR 同步 main 的补充

创建 PR 前已同步 main 的 `64c72122a0`，保留产品显示名称、可配置更新源/feed、重新加载快捷键以及 Office 打包故障证据。main 新增的模型高亮修复已从 rc.5 前迁到 alpha.3：未选模型保持无高亮，直接 Enter 不隐式选择，方向键、hover 和搜索仍可明确选择。五项行为测试保持，并适配 alpha.3 的客户端 factory。

补迁补丁已用锁定原始 tarball 核对 SHA-512、隔离重放和逐字节比较；干净 npm ci 的 49 个补丁全部通过。全量压力下发现 ASAR fixture 提前读取输出流的问题，现等待流完成后再做校验，不使用重试或弱化清单断言。同步 main 后最终完整回归为 408 文件 / 3851 用例通过，4 文件 / 13 用例按平台或 opt-in 条件跳过；typecheck、build、基线与 diff 检查通过。下述实际应用组包证据在同步 main 前完成。

## 验证边界

当前验收平台为 macOS arm64、Electron 44.7.0；开发命令使用独立 Node 24.22.3。P1 吸收完成时完整 `npm test` 已通过 405 个文件 / 3796 个用例，4 文件 / 13 用例按平台或 opt-in 条件跳过。实际 Electron 网络 transport/integrity、preload 焦点/Navigation API、真实 Host 普通/Safe Mode 以及客户端重启均通过。客户端使用正式 custom-scheme dispatch、正式 preload 和实际 Host，验证 bootstrap 激活、唯一可见 composer、无 renderer cookie、旧凭据拒绝与旧 generation 失效。

关键新增测试：[退出确认](../test/shell/quit-confirmation.test.ts)、[生产退出接线与更新准备竞态](../test/shell/quit-integration.test.ts)、[Host 任务检查](../test/host/quit-inspection.test.ts)、[UTF-8 诊断预算](../test/host/fatal-diagnostic.test.ts)、[私有握手](../test/host/authentication.test.ts)、[真实客户端重启](../test/shell/private-auth-ui-electron.test.ts)、[两个 preload](../test/shell/preload-app-electron.test.ts)、[运行时清单](../test/runtime-manifest.test.mjs)、[真实更新传输](../test/update-transport.test.ts)、[签名材料准备](../test/update-signature-fixtures.test.mjs)。发布继续来源与 sidecar 交付亦有负向回归。最终未签名 macOS arm64 开发应用已实际组装成功，after-pack 的 Harness、bootstrap、原生模块、终端、PPT 和 Office 创建/转换门禁全部通过。最终实际 Resources 的 assembled 清单及独立回读校验通过，计 773 个包 / 42,516 个文件；该开发包没有记为签名或公证通过。`npm run typecheck`、`npm run build`、基线检查和 `git diff --check` 均通过。

Windows 签名资格脚本及其原生 CI job 已实现；本机没有把 synthetic integrity 或 macOS 结果记为 Authenticode 通过。远端 Actions 的真实 job/ZIP 证据布局、原生 Windows 验收及正式发布尚未执行；缺少或不匹配的资格证据会拒绝发布。现有 Windows CUA 上游缺二进制限制仍在，资源门禁不会掩盖。

没有安装、覆盖或迁移用户真实 Profile，没有发布版本或触发远端通知。运行时清单与 updater 签名验证职责不同：清单描述最终资源字节，不替代操作系统签名或安装器 SHA 校验。
