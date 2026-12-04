# 桌面插件的加载来源与启动恢复

## 同名插件的加载来源

Desktop 从 0.14.0 升级至 0.14.1 后，一次现场故障中，desktop Profile 的 `dsh-schedule@0.2.0-rc.2` 遮蔽了安装包中的 `0.2.2-rc.5`。旧 schedule 调用新版 agents 已移除的 `roots()`。schedule 是必需插件，激活失败使 Host 退出。现场记录未确定旧包最初的写入来源。

安装包提供的 bundle 从自身目录解析它声明的插件，元数据也从同一来源读取。规则同样适用于嵌套分组和插件子路径。Profile 自有 bundle、市场插件和用户显式覆盖按各自的解析规则加载。回归用例故意把同名旧包留在 desktop 里，验证真实 Host 仍能启动。见 [来源测试](../test/installation-bundle-sources.test.mjs)和 [Host 回归](../test/host/plugin-resolution.test.ts)。

## generation 目标已删除

冷启动、启动重试和 Harness 重启都在准备 desktop 时处理。宿主持有 registry 锁，检查 `desired.json` 的每个 ID，仅在确认目标目录已消失时原子更新清单。重新投影将清除对应的受管链接、bundle 条目、依赖和覆盖字段，随后回收未引用的 generation。目标仍存在但包根目录、元数据或权限异常时，启动保留原始错误以便排查。安全模式跳过普通投影。见 [启动回归](../test/generation-launch.test.ts)。

## 工作台局部加载失败

必需插件阻断启动时沿用启动恢复。可选工作台失败时，健康工作台和主界面可继续使用。普通桌面的侧边栏维修入口将本次启动捕获的最近插件诊断附在可编辑的草稿里，记录客户端模块加载、工作台注册及 Host 可选入口激活的错误。用户看到具体错误后可以决定是否提交诊断、停用或升级对应插件。安全模式保留针对 desktop 插件的维护操作。见[日志测试](../test/shell/harness-log.test.ts)和[维修草稿测试](../test/shell/repair-session.test.ts)。
