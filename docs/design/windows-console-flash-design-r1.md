# 【Windows】【BS 1.3.2】客户端启动及工作台操作重启时黑色控制台窗口闪现

- 任务：290d5d43-1bb9-4018-bd23-7803f98bc414
- 项目：bisheng-desktop
- 版本：1.5.0
- 修订：1
- 飞书表格：https://dataelem.feishu.cn/wiki/Y2r3weSpUiiYX5kMpy9cxODfnQd?table=tbliRnSZQdREpK5C&view=vewZyIU2au
- 飞书记录：reczz28iYmlTTmpi
- Sessions：session-00efe831-b8e6-44c2-918a-617e3d259987

# Windows 客户端控制台闪现：敏捷 SDD（待确认）

## 背景与目标
Windows 1.3.2-test2 的一次采集中，13 个客户端对应的 Host 均出现可见 ConsoleWindowClass SHOW；未采集 HIDE，不能推算持续时间或人工目视次数。目标是正常启动及工作台安装、卸载、恢复后的退出重启不显示控制台，同时保留 Host 和子进程功能。

## 范围与非目标
范围为 Windows Desktop Host 启动、预加载、必要的子进程链路及安装包验证；工作台操作仅用于触发重启。不处理 MR094/095/097 定位失败，不清理用户 Profile，不假设测试版与当前源码完全一致。

## 设计结论
1. 先在 Windows 对照问题包和当前构建，确认实际加载的预加载文件、Host PID、进程树和 Windows 版本；采集控制台分配前后时间、PID、HWND 和结果，并关联 SHOW/HIDE/DESTROY，覆盖启动到 Host ready，检查采集完整性。诊断受控且不记录敏感信息。
2. 当前 build/windows-hide-console-import.mjs 的 allocateHiddenConsole 先 AllocConsole 再 GetConsoleWindow、ShowWindow(SW_HIDE)，存在可见时序风险，但没有调用栈和时间关联，尚不能认定根因。src/main/shell/backend/host-process.ts 当前 Host spawn 未显式设置 windowsHide；任务所述测试启动参数不能直接等同当前源码，应核对真实包和链路。
3. 若证据确认该分配路径，在公共底座替换先创建可见窗口再隐藏的策略，采用经目标 Windows 实测可在创建时保持不可见的机制；不能仅缩短隐藏延时。具体 Win32 机制及兼容下限待实测确定。若事件归属其他路径，修复对应路径并更新方案。
4. 保留 child_process 默认 windowsHide 和显式选项、原标准句柄、Host stdout/stderr 与 IPC；检查 DSH_DESKTOP_HIDDEN_CONSOLE 消费方，仅在真实满足标记语义时设置。初始化失败可诊断且不阻断启动，不以可见窗口降级；验证 Job runner、原生子进程和退出取消行为。
5. 此问题属于公共底座：在上游 dataelem/dsh-desktop 修复并补测试，合入后同步下游并通过边界门禁；不在下游绕过门禁改底座。核对 package.json 的 extraResources，确认安装包实际携带并加载修复资源。

## 备选方案与取舍
- 保留 AllocConsole 后立即隐藏仍存在可见窗口，不满足目标。
- 仅设置 Host spawn windowsHide 值不足以证明后续主动分配无闪现，须真实事件验证。
- 直接取消分配可能影响 Job runner、控制台继承与原生工具，只有真实链路验证通过才可采用；其他创建时隐藏方案也须验证兼容性和失败行为。

## 接口与数据
不新增用户配置、持久化格式或公开 IPC。现有 --import、环境标记和标准句柄是内部契约；若实测需要改变，同步调用方、声明及测试。诊断最小记录进程、阶段、时间、HWND、事件和结果，不泄露凭据或用户路径。

## 验收标准
- 在真实 Windows 安装包及正常用户 AppData 下记录系统、版本、包哈希、Profile 和采集方法；多次覆盖冷启动及安装、卸载、恢复后退出重启，记录各场景次数。用户未看到黑色控制台；采集完整时目标客户端进程树无可见控制台 SHOW。事件数不等同人工目视次数。
- Host ready、应用界面可用；工作台操作及重启后的实际状态正确，日志、IPC 和标准输出正常。真实验证 Job runner、Node 包装层与原生控制台工具的启动、输出、取消和退出，无闪窗或遗留进程。
- 行为测试覆盖创建策略、失败、标准句柄恢复、标记准确性、Windows 选项和非 Windows 不变；按实际修改更新 test/windows-hide-console-import.test.ts、test/windows-job-hidden-console.test.mjs 等测试，不能仅依赖源码字符串断言。
- 按仓库规则执行上游相关测试、类型检查、桌面构建和完整回归，下游同步后执行边界门禁与适用回归；验证实际安装包资源及 Windows 真实流程。未执行项目明确标记，macOS 和源码测试不能代替 Windows。

## 风险与回滚
Windows 版本差异、控制台继承、信号和原生依赖可能引发回归；使用受控 Profile 与真实包验证并保留证据。必要时回滚上游修复并同步下游、重新构建发布，保留用户数据；回滚可能重新暴露闪窗。

## 关联资料
任务描述中的事件归属和采集摘要为用户提供的文字；三个飞书附件不可用，未读取，不推断内容。相关代码：build/windows-hide-console-import.mjs、src/main/shell/backend/host-process.ts、test/windows-hide-console-import.test.ts、test/windows-job-hidden-console.test.mjs、package.json、docs/downstream-architecture.md。

待确认：Windows 支持版本、修复前后包一致性、事件归因及可行的创建时隐藏机制；实施前以 Windows 实测为准。
