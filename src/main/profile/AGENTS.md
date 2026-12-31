# Profile 约束

继承 `src/main/AGENTS.md`。这里保存 profile 目录里的数据和迁移，不创建窗口。

- 不导入 `electron`，不依赖窗口对象。
- `profiles/web` 到 `profiles/desktop` 是复制。旧目录留下，供旧版本继续读取。Windows 上先写入 `.desktop-rename-partial`。已确认的目录链接直接建成 junction：绝对目标保持原路径；落在源 Profile 内的相对目录链接指向最终的 `profiles/desktop`，不指向暂存目录。Windows 复制时跳过根目录下旧 Harness 生成的 `.dsh-module-fallback` 及指向其 `node_modules` 的链接。macOS 和 Linux 仍保留原来的链接字符串。
- 迁移用 `profiles/.dsh-profile-rename.json` 记录进度。复制中断后下次启动丢掉半成品再复制。已经完成的复制不重复执行，也不覆盖已存在、且不是这次复制结果的 `profiles/desktop`。
- 普通启动和 Safe Mode 在复制之后、Host 之前，先按 `storages/.pre-downgrade-pending.json` 恢复未完成的回退，再备份仍是旧版本的 `storages/workspace.json` 与 `storages/schedule.json` 为 `*.pre-0.4.1-backup`。准备中断时按 `*.pre-downgrade` 写回；准备完成后若当前文件仍是当时写下的内容，也写回副本。旧版已经改过的文件保持现状。当前文件仍是旧版本时，用当前内容刷新备份；已经升到新版本的文件不改备份。备份先写临时文件，核对后再替换，失败则停止启动。随后迁移旧 `cordis` 自定义预设，并改写会话模式覆盖。Host 启动成功后再丢掉留下的 `*.pre-downgrade` 和 pending 标记。
- 应用内回退或安装低于 `0.18.0` 的历史版本时，Host 停止后由 `storage-downgrade.ts` 把工作区和定时任务准备成旧版可读格式：优先恢复 `*.pre-0.4.1-backup`，备份必须是 0.17 能读的字段；没有可用备份时把版本 3 反向写成版本 2。只恢复旧版会读的 `profiles/web/cordis.patch.yml`；不改 `profiles/desktop` 补丁。改写前先把当前文件完整写入临时副本，核对后再替换 `*.pre-downgrade`；安装失败按这份副本恢复。
- 普通启动在复制之后、Host 之前，把家目录 `settings.yaml`（或已经改名的 `settings.yaml.imported`）里已经写过的模型列表补进 `profiles/desktop/cordis.patch.yml`。没有 `models` 就不补内置目录。图片限制、重试字段和密钥值不写。补丁里已有的模型列表或提供商不覆盖。成功后用 `profiles/.dsh-model-list-migrated.json` 记住，避免用户后来删掉的模型被写回。Safe Mode 不跑。不改 `.credentials.yaml`，也不从 `profiles/web` 抄。
- generation 登记在 `profiles/.generations`，不属于 profile 目录内部，改名时不搬动。启动投影只处理调用方传入的 profile 名。
- generation 迁移、插件开关、插件移除和 desktop storage 都在这个目录。
- `prepareGenerationsForLaunch` 的 profile 名缺省是 `web`。正式壳传入 `desktop`。缺省的 `desktop` 目录用 `@deepseek-ai/dsh-base` 和 `@deepseek-ai/dsh-web-app` 初始化，不用 web 模板。
- 投影可以创建 `profiles/<profile>/node_modules` 里的 generation 链接。它不创建共享的 `profiles/node_modules`。pnpm 拥有的真实目录不会被投影替换；投影写进 manifest 的 generation 字段，安装前由插件命令临时拿掉。
