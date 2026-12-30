# Harness 重启循环：诊断与修复边界

## 状态必须区分

- **待重启生效**：已提交的新 generation 与运行/投影状态不同，可以正常停止 Host 后重新投影。
- **安装状态异常**：已登记 generation 的 Profile 入口被真实目录或外部链接替换。运行中不得覆盖它，也不能把它包装成重启即可修复。应先停止外部更新来源，保留冲突目录备份，再通过宿主管理的重装、移除或离线投影恢复。
- **工作台注册或操作失败**：保留包名、阶段和原始原因；身份冲突和迁移授权失败不是待重启状态。
- **连接或停止失败**：区分 Host 存活、进程退出、管道关闭与前端重连；不以刷新页面替代进程恢复。

## 数据与权限

市场授权决定可自动迁移的身份，不因包名相同就把一个仓库的数据转给另一个仓库。无会话、笔记等数据的旧入口可以由用户显式清理；存在数据时保留旧归属与恢复材料。不得为修复循环而放宽迁移接口授权。

托管 generation 保持不可变。第三方插件自身的更新器不能被假定识别 Desktop 私有协议；Desktop 只能诊断并阻止不安全的运行期覆盖，不能声称已阻止所有外部进程写文件。兼容性应通过第三方插件遵守宿主更新通道解决，而不是默认修改用户全局配置或禁用所有插件自动更新。

## Host 停止

Host 进程的 `exit` 表示旧 Host 已结束。`close` 还要等待标准输入输出管道关闭；第三方插件的后代进程可能继承这些管道。停止等待以 `exit` 为准，保留原有优雅退出确认和 TERM/KILL 升级期限；启动失败的 `error` 也必须结束等待。不因为管道仍被其他进程持有，就报告旧 Host 在 SIGKILL 后仍未退出。

## 插件崩溃与回退

- `disconnect` 不代表故障原因。先使 Host 的认证就绪状态失效，最多等待 300 ms 获取进程退出结果。异常退出后最多再收集 100 ms 的 stderr 尾部，不延长正常 `stop` 的退出等待。已有 `fatal` 事件时不重复上报。仅有旧日志和普通退出码不足以自动跳过插件。
- 自动跳过只在工作区挂载前执行一次。使用脱敏诊断确认故障插件；无法确认时由用户选择本次跳过第三方或进入安全模式。真实子进程与渲染窗口的组合回归见 `test/shell/private-auth-ui-electron.test.ts`。
- 行级记录使用相对根 Include 的作用域路径，如 `left:settings`。旧的顶层 ID 保持不变，不把旧的局部 ID 猜测性地套用到多个子树。只有根作用域中的必需行按核心 ID 阻断。
- `remove` 完成事件不是最终安装结果。更新可能先移除、再安装、最后恢复原版本。运行中按插件管理变更刷新提示，启动时根据最终包版本和 Profile 依赖清理记录。停用不等于卸载，版本不可读不等于升级成功。
- 客户端同步、重载和重试每轮有独立的 15 秒预算，旧实例清理最多等待 2 秒，已卡住的实例不重复等待。超时并不能抢占同步死循环；迟到的异步结果不能覆盖新一轮状态。

## 动态变更（Harness 0.3.0-rc.4）

- 普通插件正常停止时保留热更新；HMR 等待超时后，本 Host 不再继续尝试替换，需重启生效。主进程复用同一个故障对象的归因结果，声明、YAML 和共享依赖不作为批量停用依据。歧义时不生成一键停用目标。
- Host 合并插件管理与配置重组事件，安静时每 30 秒兜底检查一次。读取清单失败保留上次快照，按 1 秒到 30 秒退避。相同故障消失再出现时以新故障为准，不沿用之前的停用成功提示。

- `dsh-app-boot` 在提交重组前再次执行必需项审计。依赖丢失导致原核心项等待时，恢复上一套组合并复查，回退也失败则保留两份错误。第三方停用核心行时，检查指定服务在根作用域的实际提供者是否来自该替换包且已激活；不以同包其他行的状态代替服务判断。升级时重新核对服务键，待上游统一支持启动与重组审计、替换校验后退出该补丁。
- `dsh-plugin-manager` 对本轮被跳过的包原地更新，不先卸载再热加载。插件详情负责版本选择、更新和回滚。启用时仍重组健康行，但只要还有被跳过的行就不报全部生效。官方页面提示重启，桌面条对同版持久跳过明确提供「重试」；本次跳过、安装新版或同版重装则重启生效。仅真实独立卸载成功在 `plugin-manager/operation` 中携带 `desktopUninstalled`，更新内部移除、回滚和取消勾选不清除保护。待上游能区分真实卸载和更新、并支持跳过包延迟生效后移除适配。
- Host 把就绪时已激活的第三方行和后续实际恢复的行传给主进程。后续成功以 `internal/status` 的 ACTIVE、当前 Entry、Fiber 和初始化代次判断，不等待下一次清单刷新；超时后转成报错仍保留计数。客户端失败只读官方 `entries.state`，重试仅走当前页面 `entries.retry()`，不写 Host 跳过记录。客户端补丁中迟到激活的处理在上游能按当前实例清除过期错误后移除。
- 重试将对应跳过行原子替换为不生效的 `retry` 标记，按包、插件版本、Harness 版本、行路径匹配；只有同一行同版本重试后再次卡住才直接记两次。旧 `desktop-plugin-retries.json` 只有包名，保留但不再读取，不推断其适用版本。整包跳过仍携带原故障行，便于精确重试。
- `dsh-client-modules` 在注册时核验动态脚本来源与请求代次。来源无法判定时，不把旧请求未完成期间的注册当成新版本。独立新增模块并行启动，声明依赖保序。上游能在注册时校验来源并隔离并发加载失败后移除相关补丁。
- 回归：`test/host/plugin-isolation-boot.test.ts`、`test/plugin-manager-deferred-publication.test.mjs`、`test/client-shell-failure-isolation.test.ts`、`test/host/plugin-failure-status.test.ts`、`test/desktop-plugin-failure-actions.test.mjs`、`test/shell/plugin-skip-record.test.ts`、`test/shell/plugin-failure-notice.test.ts`、`test/shell/private-auth-ui-electron.test.ts`。

## 验证与交付

1. 临时 Profile 复现身份冲突、市场授权和有数据/无数据旧入口场景。
2. 临时插件入口复现托管链接被真实目录或外部链接替换，断言诊断准确且运行期不改该入口。
3. 真实 Host 子进程产生持有 stdout/stderr 的后代，验证 Host 已退出后停止不误超时。
4. 在隔离开发 Profile 验证实际页面的错误、待重启和异常安装状态，不触碰真实用户 Profile。
5. 构建、测试通过不等于正式包验收；macOS/Windows 安装包的重启、junction/占用文件和重连流程仍需各平台实测。

## Computer Use 可选平台依赖

读取 Profile 时解析最终配置的 YAML 别名，写入遇到相关别名或共享锚点则明确拒绝，不回写引用源。恢复页仅依据已开启的受控模块、明确的加载失败句或结构化故障判断；无关堆栈和多个候选不能触发批量修复。

`dsh-app-boot@0.2.3-alpha.3` 的安装包入口补丁在组合 Profile 时解析插件。对安装 bundle 显式声明的可选 provider，如其 `disabled: !!js process.platform !== 'win32'` 平台条件在本机成立且包未安装，组合时略过该行。当前平台缺包和其它解析错误继续报告 bundle、缺失的包和解析位置。Harness 自身支持这一行为后，可移除该补丁中的平台筛选。

自动电脑操作从 0.3.0-rc.2 起是 `dsh-web-app` 的内置开关 `ui-cua`。从 0.3.0-rc.4 起，未写 `ui-cua.config.enabled` 时默认开启；Linux 上 `ui-cua` 仍禁用。Harness 先应用 Profile 的 `cordis.patch.yml`，再应用 `$DSH_HOME/cordis.patch.yml`。后者的 `ui-cua.config` 整块覆盖前者，即使为空也会恢复缺省值。恢复和安全模式只改 Profile；Home 已决定开关时，相同请求不写入，冲突请求明确拒绝，不改任何文件。旧 Profile 里的 `@deepseek-ai/dsh-cua-bundle` 由 Harness 在启动时迁走，并在普通 Profile 的 `cordis.patch.yml` 把 `ui-cua.config.enabled` 写成 `true`。Recovery 和安全模式不再把已停发的包名写回 bundles。只有明确点名受开关控制的包（含 `@deepseek-ai/dsh-cua/runtime-group`）且归属无歧义时，才提供关闭开关的修复操作。原始报错保留。开关为关时，安全模式不列出这一项。回归入口为 `test/host/plugin-resolution.test.ts`、`test/shell/startup-recovery.test.ts`、`test/shell/safe-mode-manager.test.ts` 和 `test/computer-use-switch.test.ts`。
