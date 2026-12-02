# 官方插件残留入口清理

## 故障

用户现场为 Desktop 0.14.0 → 0.14.1、核心 dsh 0.2.2-alpha.2 → 0.2.2-rc.5 升级后，desktop Profile 内残留 dsh-schedule@0.2.0-rc.2，遮蔽安装包自带 0.2.2-rc.5。旧 schedule 调用新版 agents 已移除的 roots()，required entry 激活失败并令 Host 退出。

## 当前方案

启动正确性由 app-boot 兼容补丁保证：仅把安装包所属 bundle 的插件入口固定到安装包解析结果，前后端从同一 manifest 发现，保留元数据；普通市场层和用户覆盖仍按原规则解析。

冷启动、失败重试和 Harness 重启共用 profile-startup.ts，发现当前 DSH_HOME/profiles 下全部有效普通 Profile（含 web、desktop、Enterprise、自定义名称），逐个检查并定点清理；特殊存储目录排除。当前 desktop 的 generation 投影与 sweep 在相同生命周期 lease 下执行。Safe Mode 跳过自动清理，但页面可检查所有 Profile，并显式选择单个或全部普通 Profile 做增量维修，详见 multi-profile-maintenance.md。

清理只删除同时满足以下条件的 Profile 顶层 @deepseek-ai 包入口：包名有效；Profile 与安装包 manifest 名称一致且版本不同；不是显式本地源；没有其他可读取的顶层包在 dependencies/optionalDependencies 声明依赖它；入口是普通目录或指向当前 node_modules 内部的 pnpm 链接。scope、node_modules、Profile 本身是链接时跳过；外部包链接、元数据不完整的依赖树也保留。不会递归扫描或删除普通插件的私有依赖、pnpm store 或 generation。

对被清理项已有的 Profile 根 registry 声明，仅将该项对齐为当前内置精确版本，不新建其他依赖。锁文件字节保持不变：下一次用户主动执行 pnpm 时可增量更新，冻结锁安装可能要求显式更新锁文件。根声明的对齐不能保证第三方依赖或旧 lock 永不重新投影旧入口；后续启动仍会检查，安装包来源规则始终生效。

自动启动清理没有 pnpm 子进程、下载、安装脚本、整树备份、重建或自动回滚；安全模式中用户明确确认的增量维修才运行 pnpm。Windows 占用导致单项移除失败时记录原始错误并延后处理，内置插件仍从安装包加载。不同启动进程通过 manifest 文件锁排他操作。复杂或无法确定归属的情况只保留并记录，不强制替换第三方插件 API。定点删除本身不提供备份恢复；依赖可由正常包管理操作重新生成。

## 官方 Desktop 基线核对

核对范围是 upstream-baseline.json 指定的 9c2670d3bce5275e0d1610272958121af87787bb（0.2.2-rc.5），不是最新 HEAD。

- [官方 main.ts](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/apps/desktop/src/main.ts#L680-L685)：backend.start 前调用 manager.applyRelease。
- [官方 project-manager.ts](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/apps/desktop/src/project-manager.ts#L79-L89)：明确不安装包，只读取 runtime、迁移 workspace 设置、初始化 Profile、移除旧投影。
- [官方 removeLinkProjections](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/boot/app-boot/src/profile.ts#L219-L254)：只移除指向 .dsh-module-fallback/node_modules 的旧链接及所属旧目录，保留 pnpm 包和其他链接。
- [官方 sanitizeProfile](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/boot/app-boot/src/profile-sanitize.ts#L8-L33)：恢复时备份用户 patch 并重写 bundle 列表，保留安装包与其他 manifest 字段。

基线官方实现没有通用版本冲突清除、启动自动安装或整树备份。本次定点清理是本产品的显式差异，不能称为直接移植官方行为。

## 验证边界

回归覆盖无安装清理、锁文件保持、已有 registry 声明对齐、其他 Profile/普通包/本地源/链接保护、重复并发启动、Safe Mode，以及清理旧 schedule 后真实 Host 启动。发行包旧版本使用最小模拟 fixture，不是旧包完整实现。

最终相关 9 个文件共 80 项测试通过；类型检查、npm run build、最终入口编译及 git diff --check 通过。串行完整 npm test 为 3645 项通过、42 项失败、11 项跳过，失败集中在此前已出现的 Office 沙箱、PTY/模拟 asar、Electron GUI 和运行环境断言；最后新增的 linked-scope 用例在最终相关测试中通过。启动耗时没有做正式性能基准，不能把小 fixture 的时间作为真实用户数据保证。尚未完成原生 Windows/junction/文件占用、正式升级安装包、全新 npm ci 补丁重放和完整浏览器 UI 验收。源码构建及临时 Host 成功不代表已安装应用已生效。
