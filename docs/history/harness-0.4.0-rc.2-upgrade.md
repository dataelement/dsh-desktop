# Harness 0.4.0-rc.2 升级记录

本轮将运行时从 `0.3.0-rc.4` 升到 `0.4.0-rc.2`。改动集中在独立 worktree `upgrade/dsh-0.4.0-rc.2`，不改动原工作区的未提交内容。

- 根 `package.json` 和 `package-lock.json` 将 DSH 生产依赖统一钉到 `0.4.0-rc.2`。
- 基础库同步到 Cordis `4.3.0`、cosmokit `1.11.0`、schemastery `3.21.0`、loader/include/group/hmr `1.3.0` 和 timer `1.4.0`。
- 六个在 rc2 不再发布的旧入口包从直接依赖中移除。普通 DSH 包仍保持 npm registry 解析和完整性校验。
- 已重放并重新生成兼容补丁。桌面补丁的版本文件名、锁文件完整性和新版本 bundle 路径与 rc2 对齐。
- Windows CUA 载荷清单加入 rc2 新增的 `dsh-app-cast-helper.exe`、`dsh-app-cast-helper.json` 和许可证文件。

已验证补丁可在干净 `npm ci --ignore-scripts` 后由 `patch-package` 全量重放。当前开发机 Node `24.15.0` 低于 rc2 声明的 `^24.22.3 || >=26.13.1`，因此尚未把本机结果解释为目标 Node 运行时的完整兼容性证明。Electron 安装包和 Windows 原生载荷仍需在对应平台完成验收。
