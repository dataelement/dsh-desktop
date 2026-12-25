# Windows 控制台闪现实测记录

设计来源：[修订 1](../design/windows-console-flash-design-r1.md)。上游归档与下游固定提交 `fe62892d08d137007622afce6b79daa50e6709cb` 的 Git blob 同为 `25b187ff489d404fd1cdacb36c2a99527050904f`。

## Windows 已执行检查

- Windows 11 25H2 x64，系统 build `26200.10248`，交互 Session 1。官方上游 v0.15.0 对应提交 `edcbafcdd8e792a87d3029865ed4c4fe977df06b`，Windows setup SHA-256 `9232fad4a9ae615e215e2ed0b8462a1c4c5ed6159ff94ab1d7788b7a71ea960a`。解包后随包 EXE SHA-256 `84b6b8525b6c14cb86f12d1281ec4804cc611b22dcfab700069acd43bac7437c`，原 preload SHA-256 `56d58c5ceffcbb242983c6ae2c9a72362ce084ca0f30c7d996c761898a9edccc`。未定位 BISHENG 1.3.2-test2 原包。
- 用上述解包 Electron 44.7.0 的 Node 模式按当前 Host 的 `windowsHide` 默认值启动隔离探针。原 preload 副本仅对调用计时并在 Hide 后写出诊断。PID `13380` 的 `AllocConsole` 在时间 `1796820775250` 至 `1796820775333` ms 内成功，HWND `0x16066a`，`SHOW` 时间估计 `1796820775332` ms 且回调检查时可见，`HIDE` 时间估计 `1796820775335` ms，退出时同 HWND 有 `DESTROY`。WinEvent 使用 `SetWinEventHook` 和前后各一次 `SHOW/HIDE/DESTROY` 正控，并以 Toolhelp 取 PID/PPID。事件时间和事件数不代表用户看到的时长或次数。
- Win32 独立探针使用 `AllocConsoleWithOptions(NO_WINDOW)`，三轮均成功创建无 HWND 的控制台，CONIN$/CONOUT$ 可用，未采集到 `ConsoleWindowClass` 的 `SHOW`。同轮显式可见对照均采集到 `SHOW`。新 preload 用原解包 Electron 的独立 Node 探针运行一次，marker 为 `1`，stdout/stderr 正常，正控通过且无归属探针树的 `SHOW`。探针未启动实际 Host 或使用用户 Profile。

- 合并 `execFile` 输出修复后再次运行隔离 Electron 探针。marker 为 `1`，两路输出正常，正控均通过，未记录归属探针树的可见控制台事件。使用同一个 Electron 模拟 `AllocConsoleWithOptions` 导出缺失时，进程退出 0，继承的标记被清除，`spawn` 仍为默认注入 `windowsHide` 的包装函数，stderr 输出缺失导出诊断且正控通过。这个模拟使用 Windows 11 25H2。

## 实现与剩余检查

- 在 Electron 44.7.0 的隔离 Node 进程中，用 `GetStdHandle` 比较预加载前后的三个原始标准句柄。NUL 输入、显式 NULL 输入和缺导出模拟三组的句柄逐一相等，Win32 和 Node 的两路文件输出均正常，退出码均为 0。正常组还通过 `GetConsoleProcessList` 确认已接入控制台，`GetConsoleWindow` 返回 NULL。
- 使用按锁文件 SHA-512 校验的 `@deepseek-ai/dsh-subprocess-local` 发行包重放补丁。运行 bundle 和 TS 源码分别以实际函数验证 3 种 argv 情况，6 个用例通过。验证到注入的 spawn 边界，真实 Job 运行仍待验收。

- 预加载只在新建无窗口控制台且标准句柄恢复后设置标记。旧 Windows 缺失新导出或初始化失败时保留子进程默认 `windowsHide`，诊断后继续启动。`@deepseek-ai/dsh-subprocess-local` 锁定版补丁仍为 Electron 的两跳转发可信 preload，把派生选项与控制台创建结果解耦。上游实现等效转发后可移除该补丁。
- 官方解包基线 GUI 在隔离入口启动时重复以 `0x80000003` 退出，未到 inspector 或 Host ready。尚无整应用归因或修复包的冷启动记录。
- Windows `npm ci --foreground-scripts` 失败。锁定的 Koffi 预编译件可直接加载，但其安装脚本用命名管道运行加载探针时返回 `EPERM`。尚未跑通仓库 postinstall、相关 Vitest、类型检查、完整回归、桌面构建或安装打包。
- 修复资源真实安装后加载、正常用户 AppData 下的冷启和工作台安装、卸载、恢复后正常退出重启、应用 UI、Host ready、IPC 日志与真实 Job 进程范围仍待验收。须记录包哈希、Profile、每场景次数及可见事件。Windows 11 24H2 之前兼容路径仍待实机验证。
- 下游同步及边界门禁待上游合入，既有漂移另案处理。
