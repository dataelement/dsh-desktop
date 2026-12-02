# 多 Profile 检查、清理与增量维修

## 范围与入口

Profile 发现以当前应用传入的 DSH_HOME/profiles 为边界，只枚举直接子目录，按有效 package.json 中的 dsh.profile.bundles 识别，不维护 desktop/web/Enterprise 名单。大小写、下划线及空格保持原样。node_modules、隐藏目录（含 .generations）排除；desktop-safe-mode、链接目录、无效 manifest 单独报告，默认不修改。没有 manifest 的普通目录不当作 Profile。

普通冷启动、失败重试和 Harness 重启调用同一 profile-startup：串行遍历所有普通 Profile 做定点清理，一项失败不阻断其他 Profile 的检查。不会为所有闲置 Profile 重新投影或 sweep generation；只有当前将启动的 desktop 执行原有投影，且必须成功取得自己的使用 lease。该 Profile 正在使用或安装状态未知时，启动拒绝继续投影和加载。

安全模式页新增 Profile 检查列表，显示缺包、版本冲突、保留原因或使用中状态；可刷新、选择一个 Profile 或修复全部普通 Profile。维修需要本地确认，逐个执行并分别报告；运行中的普通 Profile 跳过。要维修当前正常环境，应先进入安全模式，原正常 Host 随重启退出；安全模式自己的 Host 保持运行且不会维修自己。

## 处理步骤

1. 只读检查使用与清理相同的资格规则，产生冲突项、动作/跳过原因和必需依赖缺失清单，不写锁或配置。
2. 自动清理仅删除归属明确、无其他顶层包直接 dependencies/optionalDependencies 需求的冲突官方入口。外部链接、显式本地源、npm 别名、tag 和复杂范围保留；仅精确版本、^/~完整版本或 * 视为可对齐 registry 声明。普通插件、私有依赖、会话及工作区源码保持原位，锁文件不改。
3. 显式增量维修重新发现并验证目标，对已有可管理官方声明对齐当前安装包版本，再保留旧依赖树和锁文件运行 DSH CLI plugin --profile <精确名称> install --no-frozen-lockfile。复用现有 generation-aware pnpm runner 和 Windows 控制台隐藏入口；不预删依赖树，不自动整树重建。pnpm 可复用 store，但可能下载缺包或执行安装脚本。
4. 安装正常结束后恢复对应 Profile generation 投影，并在冲突清理前后验证必需包 JSON、身份与精确官方版本。安装返回 0 不代表插件已激活；UI 明确要求退出安全模式后验证实际运行。

## 互斥、失败与中断

Host 从首次读取 Profile 前持有 .desktop-profile-use.lock，清理、初始化、generation 投影和增量维修使用同一个上游原子文件锁。存活 PID、不可识别的锁内容、旧 lock 或包管理器写锁会阻止修改；不能仅按年龄删除。新 Host 竞争维修中的 lease 时不会开始读取 Profile。直接运行不遵守这些协议的旧版/第三方运行时或裸 pnpm 不受这层协议完全约束，因此维护前仍应关闭它们。

增量安装在调用安装器之前写 .desktop-profile-repair-pending.json。确认已结束的失败保留原树和 pnpm 已完成的变更，返回错误，不进行破坏性回滚；其他 Profile 可继续。超时、信号退出或调用抛错而无法证明结束时保留标记并停止剩余批次。Host 和后续维修都拒绝使用该 Profile，以免与残留安装进程竞争。

本次不提供自动解除未知安装标记的 UI。遇到该状态，应先确认安装进程及其后代已经结束，再通过维修会话处理标记并重试；不能只因为父进程 PID 已退出就清掉。备份目录不是自动增量维修的前提，代码不会创建整个 node_modules 的副本。

无效/损坏 Profile 只展示错误，不自动改写 manifest 或重置用户设置。单项增量维修失败不会声称已生效，不将失败隐藏成成功。

## 源码与验证

发现：src/main/profile/profile-discovery.ts；计划/编排：profile-maintenance.ts；定点规则：profile-core-repair.ts；停用来源识别：profile-dependency-spec.ts；Host 协议：src/shared/profile-use.ts 和 src/host/profile-use.ts；实际入口：src/main/shell/profile-startup.ts、profile-maintenance.ts、app.ts 以及现有 build/safe-mode.html。

回归覆盖多目录与精确名称、所有 Profile 的只读计划、活动锁、Safe Mode/共享存储/外部链接隔离、首次启动目录、顺序安装与失败继续、未知中断停止、元数据复检、generation 互斥、Host 子进程生命周期、Safe Mode 操作解析和中英文页面交互。最终相关 15 个测试文件共 201 项通过；维修代理上下文测试另有 13 项通过，已将默认目录从旧 web 提示改为 desktop，并明确检查所有兄弟 Profile。npm run build、npm run typecheck、最终生产入口编译与 git diff --check 通过。本轮一次完整 npm test 为 3732 项通过、44 项失败、11 项跳过；失败包含 Office/图像沙箱、PTY/模拟 asar、Electron 环境、pnpm 集成超时及 PPT 页面断言，完整回归未全绿。后续补充的中断/首次启动/generation 互斥边界已在最终 201 项相关回归中验证。

已尝试独立临时 userData 的原生 Electron 页面探针，但工具沙箱以 Operation not permitted 拒绝 Electron sandbox 初始化；未关闭 Electron sandbox 绕过，因此原生视觉验收不算通过。Windows 实机 junction、文件占用、终止进程树、正式安装包升级、联网 pnpm 真实 Profile 修复和完整运行时激活仍待验收。
