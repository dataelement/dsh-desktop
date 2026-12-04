# alpha.3 侧栏独立滚动迁移

PR #974 的 `4ba99c302a` 合并 V0.15.0 后保留了 #969 (`ddf3bbfc38`) 的测试，却没有将 rc.5 补丁中的独立滚动行为迁入 alpha.3。此次仅迁移 sidebar/workspace 两个 `0.2.3-alpha.3` 补丁及滚动测试的 bundle 提取协议。

## 行为与兼容范围

- sidebar 外层 grid 不滚动，导航行最多占 `50cqh`，自身 `overflow:auto;overscroll-behavior:contain`；会话区域占 `minmax(0,1fr)` 剩余行。
- 移除跨 viewport/section 的 wheel 与 drag 交接实现，保留 `useSectionScroller` hook 和稳定的 ref callback 对象，空 ref 解绑仍可调用。运行时 slot 声明、hookContext、已有 primaryNavigation/quickSwitcher/settings 接缝保持原契约。
- workspace 根容器占满剩余高度且可收缩；会话 listArea 自身滚动并 contain overscroll，移除依赖外层 scroll-state 的 `overflow-y:hidden` 规则。
- alpha.3 将 CSS 放入模块外的 factory 注册，测试提取边界从旧 `const css=` 改为紧随 helper 的 CSS module 映射。原有 4 项行为/布局断言全部保留；workbench grid 测试无需修改。
- 现有公开 slot 没有能替换内部 grid / wheel 交接实现的接口，因此保持局部第三方补丁。上游提供等价独立 scrollport 与保留 section hook 的实现后，可删除对应补丁段；Desktop 其他 slot 定制仍需分别评估。

## 原包与重放证据

从锁文件 resolved URL 下载原始 tarball；未运行 npm ci，未变更根依赖或锁文件。下载包 SHA512 与锁文件逐字一致：

| 包 | 完整性 |
| --- | --- |
| dsh-client-ui-sidebar@0.2.3-alpha.3 | `sha512-W7VdyppPUXK7m+bJ+WzXyusDxuyCmxOit4UHOqFkzRJ84XrYllbXGXSctfCj9wl20K+bC4tDoCuWT2XLT17npA==` |
| dsh-client-ui-workspace@0.2.3-alpha.3 | `sha512-CT4n4WnOE6u2xMm1ae6ImWPi0TA/S0rkNPv1SjysrDsmcekPwoTxk5S22yK8r8gNf/r7NQ301vfMXXNIuUcKhg==` |

从各自原始 tar 解包到独立临时目录，重新生成完整补丁，`git apply --check` 和实际 `git apply` 均成功；重放后 sidebar 4 个文件、workspace 5 个文件逐字节等于当前安装包。该验证不依赖已修改的 node_modules 作为原包基线。

## 已执行验证

`npx vitest run test/sidebar-scroll-isolation.test.mjs test/sidebar-primary-navigation.test.mjs test/windows-sidebar-collapse.test.ts test/workbench-patch-slots.test.mjs test/patch-runtime-compatibility.test.mjs test/patch-hunk-counts.test.ts test/workbench-client.test.mjs test/branding-patch.test.ts test/workspace-unread-patch.test.ts test/session-delete-patch.test.ts`：10 个套件、300 项通过，其中原失败的滚动 4 项与 grid 1 项全部通过。SSR 测试仍输出已有 useLayoutEffect/key 警告。

指定 patch/test 的 `git diff --check` 通过。未执行全仓测试、npm ci、Windows 原生安装包或真实 UI 滚轮/拖动验收；jsdom 验证不替代浏览器原生滚动验收。最新 V0.15.0 后续合并由集成方处理，本记录只证明当前 alpha.3 两包修复。
