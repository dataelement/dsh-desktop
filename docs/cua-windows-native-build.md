# Windows CUA alpha.3 原生载荷补建

## 问题与权威输入

PR #974 的 Windows job [142798954148](https://github.com/dataelement/dsh-desktop/actions/runs/46691212763/job/142798954148) 在产品边界检查中发现 native/bin/win-x64/dsh-cua-windows.exe 不存在。2026-12-02 实际下载 npm 官方与 lock 指向的 npmmirror exact 0.2.3-alpha.3 tarball，两者均为 49,720 bytes、38 个文件；SHA-512 均与 package-lock.json 一致，SHA-256 均为 0193c69d69f1d6d2b98201e8858d2408c4aba7bd0b7b31995b96090411b2bb16。包没有 native 目录，既缺二进制也缺 C# 工程，安装成功不能补齐。

[官方 npm metadata](https://registry.npmjs.org/@deepseek-ai%2fdsh-cua-windows) 当时只发布到 alpha.3；[alpha.3 release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.3-alpha.3) 无 assets，公开 Actions artifacts 列表为空。未使用猜测地址或其它版本的 JS/helper。

唯一补建输入记录在 [source.json](../scripts/cua-windows/source.json)：官方 alpha.3 tag 对应 commit 841f76d3c51966375ebed9b25512ebce4ac02079 的 codeload 源归档，真实下载 50,070,935 bytes，SHA-256 为 8dc687a37941c16cbdd4e67b759feb48b616d49448f62cf3bc483f076d244ca1。只提取该归档的 Windows CUA native 工程、package manifest、native-build.ts 与根 MIT LICENSE；源码不提交进本仓，许可复制进完整发布目录。

## 工具链与构建顺序

[同 tag 官方 helper workflow](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/.github/workflows/cua-helper-package-windows.yml) 要求 Windows 与 .NET 10.0.x，没有 global.json。为使本仓流程不随 runner 漂移，本仓明确选择并固定 SDK 10.0.404，global.json 禁止 SDK roll forward；这是本仓补建工具链选择，不声称是上游发布时的 exact SDK。该 SDK 及所带 runtime 10.0.15、2026-11-10 发布日期已通过[微软正式 release metadata](https://builds.dotnet.microsoft.com/dotnet/release-metadata/10.0/releases.json)核实。

原生工程目标为 net10.0-windows10.0.19041，原 NuGet locks 包含 win-x64/win-arm64 节及包 contentHash（如 System.CommandLine 2.0.14、JsonSchema.Net 9.4.0、PolySharp 1.15.0），不包含 SDK exact pin。补建保留原锁：restore 整个 native solution 使用 --locked-mode，运行官方 Protocol.Tests，再 publish entry 为 win-x64、self-contained true、--no-restore。SDK/Windows targeting packs 由固定 SDK 解析，不能通过改 NuGet locks 绕过不兼容；真实 locked restore 和编译由 Windows CI 验证。

Windows 开发机先安装 SDK 10.0.404，再在干净 npm ci 后运行：

~~~powershell
node scripts/cua-windows/prepare.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
~~~

[Release workflow](../.github/workflows/release.yml) 的 Windows job 在 npm ci 后、build/test 之前安装固定 SDK 并运行同一 CLI，覆盖正式与开发包分支。其它平台 CLI 不操作 native 目录。它不会启动 CUA helper、读取桌面或变更产品开关。

## 产物、校验与恢复

准备脚本先检查安装包名称/版本与 lock 中 Harness、CUA 的版本一致，并逐字节比对安装包与固定源码的 native-build.ts。输出祖先拒绝 symlink/junction；源归档先验证 hash，再验证所选条目路径、大小写重复、类型，拒绝穿越、链接与特殊文件后提取。

工作目录是忽略的 .build/cua-windows/build-* 私有临时目录；成功或失败均清理。不缓存构建结果。完整 dotnet publish 输出（包括所有 DLL、JSON、locale sidecars）投影到 node_modules/@deepseek-ai/dsh-cua-windows/native/bin/win-x64，保留 LICENSE.deepseek.txt。先复制到兄弟 staging，生成并回读校验 desktop-cua-build.json，最后 rename 发布；中途失败不会留下貌似完整的目标。

receipt 记录 source commit、npm version、源归档 SHA-256、SDK、architecture 与每个实际文件 SHA-256。再次准备只复用身份与全部文件 hashes 均通过的现有目录；损坏、不完整、混版、额外文件都报错，不覆盖。开发恢复应检查诊断后重新 npm ci，再准备，不能把旧 receipt 当作新基线。receipt 证明本次构建输入与未篡改的构建结果，不是上游签名或安全运行证明；Windows 签名之后以最终安装资源清单为准，不用签名前 receipt 校验已签名字节。

现有 asarUnpack 覆盖整个 native/bin，产品 Windows 边界测试同时检查 exe 的 installed-provider 路径与 receipt 全文件清单。没有替换 JS、修改 npm integrity、跳过测试或减少交付策略。正式安装包仍须通过原生打包/清单与 smoke；源码准备和 fixture 测试不能替代 Windows 真实验收。

## 退出条件与验证范围

上游发布含完整 Windows 载荷、且版本兼容关系经统一升级验证后，删除此补建步骤与固定 source manifest；不能单独降级/升级 Windows JS 包混用。

[test/cua-windows-native-build.test.mjs](../test/cua-windows-native-build.test.mjs) 使用伪原生字节验证完整投影、receipt、篡改/缺失/附加文件、路径和链接拒绝、失败清理；不把 fixture 输出当作可运行 exe。另实际验证了固定官方归档的受控提取、MIT LICENSE 和 native-build.ts hash，未在 macOS 执行 dotnet 或 helper。真实 Windows 编译、protocol tests、打包和 smoke 结果以本次 PR CI 为准。
