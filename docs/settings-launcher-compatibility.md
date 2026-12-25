# 设置入口兼容

Desktop 暂不使用 Harness 的 `@deepseek-ai/dsh-client-ui-settings-account` 插件。普通模式和 Safe Mode 的宿主组合层均设置 `ui-settings-account` 为 disabled。

这会同时停用该插件的侧栏账号菜单、模型 onboarding 登录入口及账号设置页。侧边栏左下角的齿轮使用 `settings-general` 提供的 `openSettings` 回调，模型提供方和 API 配置仍由模型设置插件承载。配置不删除账号凭据或修改用户 Profile。

在 0.17 中，`dsh-desktop-client-ui` 检测到手机或维修能力时，向 `settings.launcher` 注册齿轮菜单。菜单只显示当前可用的操作。缺少这两项能力时，由 `settings-general` 渲染默认设置入口。连接状态、版本更新和其他插件的 `settings.launcher.action` 仍由原组件管理。

`settings.launcher` 是单一入口。如果重新启用账号插件，需协调它与桌面齿轮菜单的注册，避免两个插件以相同优先级占用入口。

`test/settings-account-launcher.test.js` 使用实际上游组合层与两个 Desktop 组合层验证禁用结果，以及普通设置和模型设置保持启用。`test/desktop-client-locales.test.mjs` 覆盖菜单交互、语言切换、状态同步和错误提示。
