# 更新下载手动验证

锁定接口为 electron-updater 6.8.9、builder-util-runtime 9.7.0、Electron 44.7.0。生产更新通过局部 executor 使用 Chromium transport；60 秒静默期限从创建请求开始，响应 headers 和每个 data chunk 刷新。它不是完整下载的总时限。Electron 的 request writable close 可先于 headers，响应 close/end/error、取消及 abort 才结束相应监控。9.7.0 的 full-download 未连接 onCancel，适配层同步关联该请求的取消令牌并在完成时解绑；不修改下载同意、版本绑定、历史安装或回滚策略。

在已准备好仓库依赖和 Electron binary 的环境运行；脚本不会安装依赖、下载 Electron、修改用户 Profile、运行安装器或发布。仅在 loopback 服务下载测试材料，所有 Electron userData、下载缓存均在本次独立目录。脚本退出后清理 runtime，保留 result.json、process.json、failure.txt（失败时）和编译 fixture，目录为 .build/update-qualification/<mode>-<random>。

## 可复现命令

从仓库根目录执行：

```sh
node scripts/verify/verify-update-qualification.mjs transport
node scripts/verify/verify-update-qualification.mjs integrity
node node_modules/vitest/vitest.mjs run test/update-http-executor.test.ts test/update-transport.test.ts test/update-rollout.test.ts test/update-state.test.ts test/update.test.ts test/update-skip.test.ts
```

transport 使用真实 Electron ClientRequest，覆盖无 headers、headers 后停顿、持续慢速下载超过两倍 idle 时限、重定向、取消、连接错误及 timer/listener 清理。integrity 使用真实 NsisUpdater 与 synthetic binary/blockmap（没有签名），覆盖 hash 拒绝、拒绝缓存清理、同实例显式 retry、验证后缓存复用、单 range/multipart 重构、缺失旧 blockmap 和拒绝 range 的全量 fallback。range 成功必须只发 range 请求、传输少于全量字节，并且输出 SHA-512 与输入一致；fallback 成功必须实际下载一次完整文件并匹配 SHA-512。

integrity 报告明确写 signatureQualification:false、syntheticPayloads:true；它不能证明 Windows 签名资格。没有原生 Windows 或没有可用签名材料时，签名资格仍未完成，不产生伪“通过”。

## 可选的 Windows 原生签名验证

在原生 Windows 环境，使用仓库已有签名构建产物或只读公开已签名 fixture；不需要提供任何私钥。按需运行：

```powershell
node scripts/verify/verify-update-qualification.mjs windows-signed "C:\fixtures\new.exe" "C:\fixtures\unsigned.exe" "CN=Actual Publisher, O=Actual Organization" "C:\fixtures\old.exe"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

new.exe 和 old.exe 必须各有相邻的 .blockmap，由相应构建产物提供；旧新版本需要能复用字节且至少两处非连续变化，才能真正覆盖 multipart。publisher 参数应与待发布 app-update.yml 的 publisherName 完全相同，优先完整 DN。脚本先用原生 Get-AuthenticodeSignature，按 electron-updater 6.8.9 的规则确认 signed 文件会被配置的 publisher 接受，unsigned 文件不会。Windows 可能把目录签名或其他签发者报成 Valid；只要签发者不是发布者，就仍然交给更新器拒绝。随后保留 NsisUpdater 默认 Authenticode verifier，实际验证：正确 hash+错误 publisher 拒绝、正确 hash+未签名拒绝、坏传输 hash 拒绝、拒绝后缓存无 exe 且 installerPath=null、同实例显式重试成功、有效缓存复用，以及前述差分及全量 fallback。禁止替换 verifyUpdateCodeSignature 以伪造通过。每个成功下载都核对完整输出 SHA-512，安装/quit/relaunch 路径均抛错禁止执行。

这些命令用于手动诊断，不是发布门禁。安装包签名、发布产物 hash 检查与运行时 Authenticode 验证继续保留。材料不可用或验证失败时，报告未完成的原生验收；不要把 integrity 结果当作签名验证通过。脚本对非 Windows 平台、材料缺失、签名不可信、range 未复用、重构 hash 不匹配、超时或任一断言失败均非零退出；180 秒外层期限仅限制资格测试进程，不是生产下载期限。Windows 超时会终止本次 Electron/PowerShell 进程树后才清理缓存。

prepare-signature-fixtures.mjs 从 unsigned artifact 的 win-unpacked.tar.gz 流式读取实际 app-update.yml 的 publisherName，核对 signed / unsigned metadata 与文件 hash、size 及版本。提供 previousSignedDirectory 时优先使用该目录的已签名产物，并在原生 fixture 检查其 Authenticode 为 Valid。未配置 previous 时，仅在真实 computeOperations 计划包含至少两个非连续下载范围、共享旧字节且总大小一致时，允许当前 unsigned installer 作基线，并在 preparation/result 报告写 baselineUnsigned:true、baselineKind:current-unsigned-artifact、historicalSignedUpgradeQualified:false。这只验证基于 unsigned bytes 重构最终可信签名安装包，不声称验证历史已签名安装的实际升级。真实产物不满足共享 multipart 计划则直接失败，要求配置合适的 previous signed artifact；绝不改写 exe/blockmap 来凑测试条件。配置的 previous 产物缺失也直接失败，不悄悄降级。

可选地使用 prepare-signature-fixtures.mjs 的 --finalize 命令汇总手动运行记录。只有原生 transport 与 signed updater 均成功、10 项真实拒绝/重试/差分 case 完整、进程 code=0 且无超时，以及原生签名状态与输入 hash 全部匹配后，才写出根 qualification.json（schemaVersion:1、passed:true、platform:win32、syntheticPayloads:false、signatureQualification:true、sourceRunId、signedRunId、runId、runAttempt、headSha）。该汇总仅用于诊断，不参与发布来源校验。

Windows 原生签名执行和正式安装后的更新/回滚体验仍需目标平台验收；本地 mac arm64 回归不替代这些验收。
