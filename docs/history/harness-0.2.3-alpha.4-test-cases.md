# Harness 0.2.3-alpha.4 升级测试用例

## 依据与版本

- 依据：本次升级已确认的验收口径。运行时只升到官方 `dsh-v0.2.3-alpha.4`；不移植官方 Desktop 的三通道更新界面；不在出厂 Profile 或 Safe Mode 启用 Computer Use 和实验性 Environment（SSH）；会话创建、空日志恢复和显式边界 fork 保持可恢复；桌面添加工作区继续使用操作系统文件夹面板。
- 目标代码：仓库 `dsh-desktop`，分支 `V0.15.1`，已提交基线 `6b53306a`（「浅色模式下把 hover 提示窗改成浅色表面。」）。升级改动仍在该提交之上的未提交工作树，没有发布标签，也没有安装包。
- 已核对的版本事实：`package.json` 中 `@deepseek-ai/dsh` 为 `0.2.3-alpha.4`，`electron` 为 `44.7.0`，`overrides` 中 `@earendil-works/pi-ai` 为 `1.8.0`。`upstream-baseline.json` 的 `dshVersion` 为 `0.2.3-alpha.4`，`portedDshVersion` 仍为 `0.2.2-rc.5`，`commit` 仍为 `9c2670d3bce5275e0d1610272958121af87787bb`。
- 2026-12-08 已执行 TC-HARNESS-001、002、003。表中「阻塞」只说明缺界面、缺数据或缺安装包，不记为产品缺陷。

## 环境与范围

开发命令和安装包使用的 Node 不是同一个。开发机需满足 Harness `engines.node`：`^24.22.3 || >=26.13.1`。写本用例时本机是 Homebrew 的 Node `v26.0.0`，不在该范围内；`brew upgrade node` 可升到公式中的 `26.14.0`。打包后的桌面客户端使用 Electron 44.7.0 自带的 Node 24.21.0，不读取用户电脑上的 Node。

公共启动方式以研发交付的可启动包为准。历史开发入口是仓库根目录 `npm run dev`，开发应用名是 `DSH Desktop Dev`，默认用户数据目录名是 `dsh-desktop-dev`。并行验收时使用单独目录名，例如 `DSH_DEV_PROFILE=dsh-desktop-alpha4-case`。不要使用正式产品目录 `dsh-desktop`，也不要写入真实账号、Token 或模型密钥。

本次不测：真实模型请求、签名、公证、安装升级、Windows 或 Linux 实机 Computer Use 操作、Environment（SSH）功能本身、bisheng-work 下游同步。13 个仍名为 `0.2.3-alpha.3` 的补丁未重写完，当前工作树还不能做干净的 `npm ci`。2026-12-08 仍用 `npm run dev` 做了一次空 Profile 启动，宿主在进入工作区前退出，所以 004 至 012 没有可操作的界面。

## 测试数据

| 代号 | 准备方法 | 检查 |
| --- | --- | --- |
| 空 Profile | 设置未使用过的 `DSH_DEV_PROFILE=dsh-desktop-alpha4-fresh` 后启动 | 该目录在启动前不存在用户会话 |
| 存量 Profile | 待研发确认。需要一份从 0.2.3-alpha.3 复制、已去掉凭据、并含一条可识别会话的 Profile。开发机临时目录 `/tmp/dsh-alpha3-stock-profile` 不能当作测试人员已有数据 | 会话列表能看到约定标题，文件中无 Token |
| 工作区目录 | 在用户主目录新建空文件夹 `dsh-alpha4-workspace` | 选择前应用内还没有同名工作区 |

## 需求与代码差异

| 项 | 需求依据 | 代码位置 | 处理 |
| --- | --- | --- | --- |
| `dsh-session-data` 钉版 | 直接依赖使用精确 `0.2.3-alpha.4` | `package.json` 当前为 `"@deepseek-ai/dsh-session-data": "^0.2.3-alpha.4"` | 预期仍按精确版本。出现 `^` 时本条不判通过，待确认是否允许范围 |
| 额度与 403 文案 | 401 认证失败、403 禁止访问、额度不足要分开 | `patches/@deepseek-ai+dsh-client-ui-chat+0.2.3-alpha.3.patch` 尚未重写到 alpha.4 | 保留需求预期。当前包不能用来判通过 |
| 会话删除补丁 | 删除会话仍走持久化删除 | `patches/@deepseek-ai+dsh-api-session-controller+0.2.3-alpha.3.patch` 尚未重放 | 同上 |
| Windows Computer Use | 使用官方已发布载荷，不再本机补建 | `scripts/release/runtime-requirements.cjs`、`scripts/cua-windows/official-payload.cjs`；发布流程已去掉 .NET 补建步骤 | 文件清单已在代码中。实机和签名包未验收 |

## 用例 ID 映射

| 用例 | 需求 | 代码 |
| --- | --- | --- |
| TC-HARNESS-001、TC-HARNESS-002 | 运行时钉到 alpha.4，壳基线不跟着改 | `package.json`、`upstream-baseline.json` |
| TC-HARNESS-003、TC-HARNESS-004 | 全新 Profile 冷启动，且只有一个主输入 | `src/main/shell/app.ts` 普通启动顺序；`docs/development.md` 的 `npm run dev` |
| TC-HARNESS-005、TC-HARNESS-006 | 存量会话可打开；新会话重启后仍在 | 会话数据服务 `@deepseek-ai/dsh-session-data`；存量包待研发提供 |
| TC-HARNESS-007、TC-HARNESS-008 | Safe Mode 可进入和退出，且不把可选能力算作出厂加载 | `src/main/safe-mode.ts` 的 `--safe-mode`；`src/main/recovery/safe-mode-profile.ts` 的 `SAFE_MODE_BUNDLES` |
| TC-HARNESS-009 | Computer Use 出厂关闭 | `test/shell/rc4-product-boundaries.test.ts` 所核的 optional / More 列表与 Profile 模板 |
| TC-HARNESS-010 | 不启用实验性 Environment | 当前安装树中未找到同名官方包。入口待确认 |
| TC-HARNESS-011、TC-HARNESS-012 | 添加工作区使用系统文件夹面板 | `src/main/shell/directory-picker.ts`；`build/dsh-desktop.patch.yml` 保留自适应 directory-picker |
| TC-HARNESS-013 | 不增加 stable / develop / nightly 通道界面 | `src/main/shell/AGENTS.md` 中的「检查更新…」 |
| TC-HARNESS-014 | 用户电脑的 Node 不参与已安装客户端 | `docs/release-runbook.md` 打包运行时一节 |
| TC-HARNESS-015 | 额度与禁止访问的提示可区分 | 聊天补丁尚未落到 alpha.4，见差异表 |

## 具体测试用例

| ID | 功能点 | 优先级 | 前置条件 | 步骤 | 预期结果 | 测试结果 | 结果说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TC-HARNESS-001 | 运行时版本钉 | P0 | 能读取本工作树，不需要启动应用。 | 1. 打开 `package.json`，查看 `@deepseek-ai/dsh` 和 `electron`。<br>2. 打开 `upstream-baseline.json`，查看 `dshVersion`、`portedDshVersion` 和 `commit`。<br>3. 查看 `overrides` 里的 `@earendil-works/pi-ai`。 | 1. `@deepseek-ai/dsh` 为精确的 `0.2.3-alpha.4`，`electron` 为 `44.7.0`。<br>2. `dshVersion` 为 `0.2.3-alpha.4`；`portedDshVersion` 为 `0.2.2-rc.5`；`commit` 为 `9c2670d3bce5275e0d1610272958121af87787bb`。<br>3. `@earendil-works/pi-ai` 为 `1.8.0`。 | 通过 | 2026-12-08，macOS，工作树未提交改动。三项都与预期一致。 |
| TC-HARNESS-002 | session-data 精确钉版 | P0 | 同 TC-HARNESS-001。 | 1. 在 `package.json` 的 `dependencies` 中找到 `@deepseek-ai/dsh-session-data`。<br>2. 记录版本字符串是否带 `^` 或 `~`。 | 1. 该项存在。<br>2. 版本字符串是精确的 `0.2.3-alpha.4`。若是 `^0.2.3-alpha.4`，本条失败并记入差异表，不改预期。 | 失败 | 2026-12-08，macOS。`package.json` 第 198 行是 `^0.2.3-alpha.4`，不是精确版本。按差异表不改预期。 |
| TC-HARNESS-003 | 全新 Profile 冷启动 | P0 | 研发已提供能启动的 alpha.4 开发包。使用代号「空 Profile」。不登录账号。 | 1. 用该 Profile 启动应用。<br>2. 等启动页结束并进入工作区。<br>3. 查看界面是否出现插件槽位报错或反复重启。 | 1. 应用进程保持打开。<br>2. 进入工作区，而不是停在启动失败对话框。<br>3. 没有插件槽位崩溃提示。 | 待确认 | 2026-12-08，macOS。第一次用 `dsh-desktop-alpha4-fresh` 启动时宿主报 `metaOf is not a function` 并退出。`enabledPluginIds` 已改为传入 alpha.4 要求的 metadata 回调，`test/host/enabled-plugin-ids.test.ts` 2 项通过。随后用 `dsh-desktop-alpha4-boot` 再启动，日志在 08:59:42Z 出现 `Harness is ready`，渲染完成且没有新的宿主致命错误。这次空目录触发了网页家目录导入，Profile 已不再是空 Profile，主输入框还没有在界面上核对。 |
| TC-HARNESS-004 | 只有一个主输入 | P0 | 承接 TC-HARNESS-003 进入工作区之后。若单独执行，用「空 Profile」重新启动到工作区。 | 1. 看主工作区里可以输入消息的主输入框。<br>2. 不打开设置、维修或侧栏浏览器。 | 1. 能看见一个主输入框。<br>2. 同一主工作区没有第二个同样的主输入框。 | 阻塞 | 2026-12-08 的启动停在 TC-HARNESS-003 的宿主错误，没有工作区可数输入框。这不是本条的产品结论。 |
| TC-HARNESS-005 | 打开 alpha.3 存量会话 | P0 | 研发已交付代号「存量 Profile」，并说明其中约定会话的标题。使用可启动的 alpha.4 包。 | 1. 用该 Profile 启动。<br>2. 在会话列表点开约定标题。<br>3. 退出应用后用同一 Profile 再启动，再次点开该会话。 | 1. 能进入工作区。<br>2. 约定会话的原有内容仍在，不要求新生成模型回复。<br>3. 第二次打开内容与第一次一致。 | 阻塞 | 缺可启动包，且脱敏存量 Profile 尚未作为测试数据交付。 |
| TC-HARNESS-006 | 新会话重启后仍在 | P0 | 使用另一个空 Profile：`DSH_DEV_PROFILE=dsh-desktop-alpha4-new-session`。可启动包已提供。不发送真实模型请求。 | 1. 启动并新建一个会话。<br>2. 只输入本地可见文本 `alpha4-case-marker`，不提交到模型。<br>3. 完全退出应用，再用同一 Profile 启动。<br>4. 打开刚才的会话。 | 1. 新会话出现在列表中。<br>2. 文本留在该会话。<br>3. 应用能再次进入工作区。<br>4. 同一会话仍包含 `alpha4-case-marker`。 | 阻塞 | 缺可启动包。若当前输入框必须发送后才落盘，记待确认，不另造发送成功。 |
| TC-HARNESS-007 | 进入并退出 Safe Mode | P0 | 用 `DSH_DEV_PROFILE=dsh-desktop-alpha4-safe` 先完成一次普通启动。入口文案来自壳说明：设置页底部「以安全模式重启…」。 | 1. 打开设置页底部，选择「以安全模式重启…」。<br>2. 等待安全模式页面盖住应用页。<br>3. 按页面上的退出方式，用不带安全模式的重启回到普通启动。<br>4. 确认设置页再次出现「以安全模式重启…」。 | 1. 应用重新启动。<br>2. 安全模式页面可见，并且此时期望不再显示「以安全模式重启…」。<br>3. 回到普通工作区。<br>4. 「以安全模式重启…」重新出现。 | 阻塞 | 缺可启动包。退出按钮的最终文案以页面为准；若找不到退出入口，记阻塞并保留页面截图，不猜按钮名称。 |
| TC-HARNESS-008 | Safe Mode 加载边界 | P0 | 承接 TC-HARNESS-007 的安全模式页面。需要研发说明如何查看本次 Safe Mode 实际加载的 bundle 名单；只看页面插件开关不够。 | 1. 在安全模式页面记录可见的插件操作，不改动开关。<br>2. 按研发给出的方法读取本次加载名单。<br>3. 退出安全模式，恢复普通 Profile。 | 1. 页面可以打开，且本条不修改插件开关。<br>2. 加载名单只有 `@deepseek-ai/dsh-base` 和 `@deepseek-ai/dsh-web-app`，不含 Computer Use、Office、PPT。<br>3. 普通 Profile 的原开关保持进入前的状态。 | 阻塞 | 缺可启动包。加载名单的观测方法待研发确认。 |
| TC-HARNESS-009 | Computer Use 出厂关闭 | P0 | 使用「空 Profile」完成普通启动。插件页里可选列表的可见名称待确认；历史界面写过「更多」。 | 1. 打开插件或「更多」列表。<br>2. 找到 Computer Use 和会话导入两项。<br>3. 不打开这两项开关，然后进入 Safe Mode 再回到普通启动，重新查看开关。 | 1. 列表能打开。<br>2. 两项都存在且开关为关，工作区没有 Computer Use 运行界面。<br>3. 两次查看都仍是关。 | 阻塞 | 缺可启动包。若列表名称不是「更多」，按实际入口记录，不因此判失败。 |
| TC-HARNESS-010 | Environment 不出厂启用 | P1 | 同 TC-HARNESS-009 的空 Profile。 | 1. 在同一插件列表查找名称含 Environment 或 SSH 的项。<br>2. 若存在，查看开关，不打开。<br>3. 进入 Safe Mode，按 TC-HARNESS-008 的名单确认其中没有该项。 | 1. 没有该项时，记录「当前版本未提供入口」，本条通过。<br>2. 有该项时开关为关。<br>3. Safe Mode 加载名单不包含该项。 | 阻塞 | 当前安装树未找到同名包，入口待确认。缺可启动包。 |
| TC-HARNESS-011 | 添加工作区使用系统面板 | P0 | 空 Profile 已进入工作区。准备文件夹 `dsh-alpha4-workspace`。本机为 macOS 或 Windows。 | 1. 使用界面上的添加工作区。<br>2. 在弹出的面板中选中 `dsh-alpha4-workspace` 并确认。<br>3. 回到应用查看工作区列表。 | 1. 弹出的是操作系统文件夹面板，不是应用内自绘的第二套目录列表。<br>2. 面板按确认关闭。<br>3. 列表出现该文件夹对应的工作区。 | 阻塞 | 缺可启动包。Linux 不在本条，需单独补平台结果。 |
| TC-HARNESS-012 | 取消选择不新增工作区 | P1 | 承接 TC-HARNESS-011 的同一 Profile。另建空文件夹 `dsh-alpha4-workspace-cancel`，先不要选择它。 | 1. 再次添加工作区。<br>2. 在系统面板中取消或关闭。<br>3. 查看工作区列表。 | 1. 系统面板再次出现。<br>2. 面板关闭且不返回所选路径。<br>3. 列表不出现 `dsh-alpha4-workspace-cancel`，TC-HARNESS-011 已添加的工作区仍在。 | 阻塞 | 缺可启动包。依赖 TC-HARNESS-011 留下的工作区；若 011 未执行，本条仍可用取消动作单独判断「没有新增」。 |
| TC-HARNESS-013 | 不出现三通道更新 | P1 | 需要已打包的 macOS 或 Windows 开发包。未打包的 `npm run dev` 不初始化这套更新。 | 1. 打开应用菜单「检查更新…」。<br>2. 查看更新界面上的选项。<br>3. 关闭对话框，不下载、不安装。 | 1. 对话框打开。<br>2. 没有 stable、develop、nightly 三个通道的切换。<br>3. 关闭后应用仍停在原版本。 | 阻塞 | 尚无安装包。通道文案若以其他同义词出现，也记为失败。 |
| TC-HARNESS-014 | 安装包不使用用户 Node | P1 | 需要一台不安装 Node，或只安装 Node 18/20/22 的 macOS 或 Windows，以及对应平台的 alpha.4 安装包。 | 1. 在系统终端执行 `node -v`，记录「找不到命令」或低版本。<br>2. 安装并启动该安装包。<br>3. 进入工作区后完全退出。 | 1. 系统 Node 确实缺失或低于 24.22.3。<br>2. 客户端仍能进入工作区。<br>3. 进程退出，不要求卸载。 | 阻塞 | 尚无安装包。本条不把开发机 `npm run dev` 的结果当作安装包结果。 |
| TC-HARNESS-015 | 额度与禁止访问提示分开 | P1 | 待研发确认可重复触发的本地错误样本。不使用真实账号。聊天补丁重写完成后再执行。 | 1. 按研发样本触发额度不足。<br>2. 恢复会话后按样本触发 403。<br>3. 再触发 401。<br>4. 比较三次界面文案。 | 1. 额度不足有单独文案，不显示成认证失败。<br>2. 403 显示禁止访问，不显示成 401。<br>3. 401 显示认证失败。<br>4. 三条文案彼此可区分。 | 阻塞 | 没有已确认的造错入口；对应补丁仍是 alpha.3 文件名。具体词句待补丁落地后从界面核对，不在本表预写未核实文案。 |

## 执行分组与依赖清单

公共条件：可启动的 alpha.4 包、专用 `DSH_DEV_PROFILE`、不使用正式用户目录。检查方法是应用窗口标题或关于信息能对上这次交付，并且用户数据不在 `dsh-desktop`。TC-HARNESS-001 和 TC-HARNESS-002 不依赖该包。

| 分组 | 用例 ID | 直接依赖 ID | 所需前置状态或数据及准备/检查方式 | 环境影响与恢复方式 |
| --- | --- | --- | --- | --- |
| 工作树核对 | TC-HARNESS-001 | 无 | 读取本仓库文件 | 不改数据 |
| 工作树核对 | TC-HARNESS-002 | 无 | 读取 `package.json` | 不改数据 |
| 空 Profile 启动 | TC-HARNESS-003 | 无 | 代号「空 Profile」；启动前目录无会话 | 用完可删除该开发 Profile 目录 |
| 空 Profile 启动 | TC-HARNESS-004 | 无 | 可从 TC-HARNESS-003 的窗口继续，或自行用空 Profile 启动到工作区 | 不改配置 |
| 存量会话 | TC-HARNESS-005 | 无 | 代号「存量 Profile」；待研发交付 | 只读打开，不删除会话 |
| 新会话 | TC-HARNESS-006 | 无 | Profile 名 `dsh-desktop-alpha4-new-session` | 可删除该开发 Profile |
| Safe Mode | TC-HARNESS-007 | 无 | Profile 名 `dsh-desktop-alpha4-safe`，先普通启动一次 | 按页面退出 Safe Mode |
| Safe Mode | TC-HARNESS-008 | TC-HARNESS-007 | 已停在安全模式页面，且已拿到加载名单的查看方法 | 不改插件开关；结束后退出 Safe Mode |
| 出厂开关 | TC-HARNESS-009 | 无 | 空 Profile 的普通工作区 | 不打开 Computer Use |
| 出厂开关 | TC-HARNESS-010 | 无 | 同一类空 Profile；可与 009 分 Profile，避免页面状态互相影响 | 不打开实验开关 |
| 工作区目录 | TC-HARNESS-011 | 无 | 文件夹 `dsh-alpha4-workspace` | 只增加这一个工作区 |
| 工作区目录 | TC-HARNESS-012 | 无 | 文件夹 `dsh-alpha4-workspace-cancel`。不依赖 011 的结果也能判断是否新增 | 取消后该文件夹不应进入列表 |
| 更新通道 | TC-HARNESS-013 | 无 | 已打包的开发包 | 只打开检查更新，不安装 |
| 安装包 Node | TC-HARNESS-014 | 无 | 无 Node 或低版本 Node 的机器，另加安装包 | 测完退出应用；不卸载也可 |
| 错误文案 | TC-HARNESS-015 | 无 | 研发提供的本地错误样本和已重写的聊天包 | 不使用真实账号 |

2026-12-08 已执行 001、002、003。004 至 012 要等宿主能进入工作区，并且本次会话接入 Computer Use 之后再点界面。013、014 仍要安装包。015 仍要错误样本。008 必须在 007 进入安全模式之后。012 不把 011 的窗口状态当成前提。重测 003 时不要复用已经写过 `fatal-report.json` 的 `dsh-desktop-alpha4-fresh`，换一个新的 Profile 名。

## 未覆盖

- 会话显式边界 fork、`ctx.emit` 的 AggregateError、pi-ai 流式参数，当前只存在开发测试，没有已确认的界面入口，本次不写成手工步骤。
- Windows 官方 Computer Use 文件是否随安装包解出，需要 Windows 打包产物；真实 Computer Use 操作不在本次。
- 全量 `npm test`、`npm run build` 和三条 Electron 冷启动还没有在本工作树执行，不能写成已通过。
