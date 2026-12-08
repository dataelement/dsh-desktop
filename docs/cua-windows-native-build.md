# Windows CUA 载荷

0.2.3-alpha.4 的 `@deepseek-ai/dsh-cua-windows` 已发布 framework-dependent helper。本仓不再从 alpha.3 源码补建，也不再在 Windows CI 安装 .NET SDK。

交付门禁列出官方包 `native/bin/win-x64` 中的可执行文件、`CuaProtocol.dll`、`cua-helper.json`、`dsh-cua-windows.exe.config`、依赖 DLL 和语言 sidecar，见 [official-payload.cjs](../scripts/cua-windows/official-payload.cjs)。安装后的 ASAR unpack 覆盖 `native/bin/**/*`。包根 `LICENSE` 随包保留。

alpha.3 当时的官方包没有 native 目录，当时的同版源码补建记录留在 [0.2.3-alpha.3 升级记录](history/harness-0.2.3-alpha.3-upgrade.md)。0.2.3-alpha.4 的处理见 [升级记录](history/harness-0.2.3-alpha.4-upgrade.md)。

真实 Windows 机器上的 Computer Use、签名安装包和真实模型请求仍未作为本项门禁的通过条件。
