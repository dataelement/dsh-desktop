# Windows CUA 载荷

0.4.1-alpha.1 的 `@deepseek-ai/dsh-cua-windows` 随包提供 framework-dependent helper。本仓不从旧版源码补建，也不在 Windows CI 安装 .NET SDK。

[载荷清单](../scripts/cua-windows/official-payload.cjs) 区分两道检查：

- **官方源包**：在 Windows x64 上安装依赖后、构建前执行 `npm run cua:windows:verify`。[发布流程](../.github/workflows/release.yml) 的 Windows 构建不受测试档位影响，必须通过此检查。检查 `native/bin/win-x64` 内全部 40 项（含 `CuaProtocol.pdb`）及包根 `LICENSE`。其他平台跳过脚本不算 Windows 验收。
- **安装包**：[运行时清单](../scripts/release/runtime-requirements.cjs) 要求 39 项，含可执行文件、`CuaProtocol.dll`、`cua-helper.json`、`dsh-cua-windows.exe.config`、依赖 DLL 和语言 sidecar。仅调试符号 `CuaProtocol.pdb` 由 electron-builder 默认过滤，不是运行必需文件。ASAR unpack 覆盖 `native/bin/**/*`，不用于重新纳入被过滤的文件。

alpha.3 当时的官方包没有 native 目录，当时的同版源码补建记录留在 [0.2.3-alpha.3 升级记录](history/harness-0.2.3-alpha.3-upgrade.md)。0.2.3-alpha.4 的处理见 [升级记录](history/harness-0.2.3-alpha.4-upgrade.md)。

真实 Windows 机器上的 Computer Use、签名安装包和真实模型请求仍未作为本项门禁的通过条件。
