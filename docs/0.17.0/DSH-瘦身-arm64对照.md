# DSH 分发裁剪：macOS arm64 实测

对应[设计修订 1](./DSH-瘦身-先减少安装-f8fea5d8.sdd.md)。基线 `15e24ac537de02c87bf07f656aa407f42ec81caa`，候选为本任务的内容裁剪改动。均在 Apple Silicon、Darwin 25.5、Node 26.14.0、Electron 44.7.0、electron-builder 26.15.3 下运行 `npm run package:mac:arm64`，Developer ID 签名后比较，未公证。清单版本仍是 0.12.1。锁文件只改变 WASM 0.2.4 的可选归属，移除 PPT 私有 TypeScript 6.0.3 的依赖边和锁记录。

| 项目（字节） | 基线 | 候选 | 减少 |
| --- | ---: | ---: | ---: |
| 应用目录，普通文件逻辑大小 | 1,371,329,189 | 1,007,017,916 | 364,311,273 |
| 应用目录，普通文件分配块 × 512 | 1,398,075,392 | 1,026,551,808 | 371,523,584 |
| app.asar 容器 | 526,892,331 | 318,428,577 | 208,463,754 |
| app.asar.unpacked | 402,888,390 | 250,464,931 | 152,423,459 |
| 内联调试映射 | 160,922,762 | 0 | 160,922,762 |
| 解包调试映射 | 55,729 | 0 | 55,729 |
| 额外资源映射 | 0 | 0 | 0 |
| Office WASM | 152,367,730 | 0 | 152,367,730 |
| PPT 私有编译器 | 24,345,676 | 0 | 24,345,676 |
| ECharts（扣除映射） | 24,956,265 | 24,956,265 | 0 |
| Office runtime 目录 | 170,071,922 | 170,071,922 | 0 |
| Frameworks 中的 Resources | 33,512,869 | 33,512,869 | 0 |
| DMG（UDZO） | 452,621,919 | 363,922,711 | 88,699,208 |
| DMG 非空字节 | 1,389,639,680 | 1,025,107,968 | 364,531,712 |
| ZIP | 453,775,929 | 365,115,096 | 88,660,833 |

目录统计不追随符号链接，分配块不是 APFS 去重后的物理增量。`du -sk` 含目录项，分别为 1,365,308 和 1,002,492 KiB。分项按 ASAR 头中 `unpacked` 和路径计一次，先计 map，不与容器、目录重复相加。ASAR 头、清单和签名也会改变。对比两份 assembled 清单，候选中大于 1 MiB 且大小变化或新增的文件只有 ASAR 本身。

- 26.15.3 的根文件规则分成了多个 FileSet，依赖收集未应用末段的通配 map 排除。将依赖过滤放在第一组，并给两份 PPT 独立复制规则各加过滤。Mac FileSet 用待排除的清单自身作正向锚点再排除整包；纯负向会触发隐含 `**/*`，把根目录也收进来。保留开发目录调试文件，不上传映射。
- PPT 生成目录排查 `typescript` 和 `tsc` 只命中旧清单，移除后不依赖根 TS5 装配。ECharts 6.1.0 的 `dist/echarts.js` 是默认 CommonJS 入口；`dist/echarts.esm.min.js` 与 `.mjs` 内容相同但分别有通配或显式公开路径，其他分发变体亦有公开入口，故不删除。CUA native 的 197 个归档条目路径与头部大小相同，不作架构裁剪。
- `hdiutil imageinfo` 确认两份均 UDZO。文件创建至最后修改约 25 秒、10 秒，不是端到端制镜耗时。未做双架构三格式计时、挂载中位数及公证对照，不能据此改变格式。下载降幅来自内容变化。

## 复验

`npm ci` 后在各原生目标分别执行设计列出的打包命令。检查 `desktop-runtime.json`、签名及外置清单。每次打包用包内 Electron 运行 ECharts 两种默认入口、五个模块入口与 SVG 样例。完整图表往返独立于打包 120 秒限时；macOS 在仓库根设置 `app` 为安装副本的绝对路径后执行：

```sh
ELECTRON_RUN_AS_NODE=1 "$app/Contents/Frameworks/DSH Desktop Helper.app/Contents/MacOS/DSH Desktop Helper" \
  scripts/verify/verify-packaged-ppt-charts.cjs "$app/Contents/Resources/app.asar"
```

已挂载并复制到任务隔离目录，通过 `codesign --verify --deep --strict`、ASAR 逐字节比对和 `unzip -tq`。断网并阻止访问仓库依赖后，三种 Office 样本均由 native 输出一页 PDF；XLSX 提示缺 Calibri。三图导入、预览、导出及重开数据核对通过，模板 16 套及 JPG 192 张。单独的故障样本缺少原生目录返回 `unavailable` 和 ENOENT，损坏预构建清单返回 `unavailable` 和 JSON 解析错误；原 DOCX 摘要不变。不要从可访问开发依赖的目录推断安装后的缺包行为。

尚缺 Intel Mac、Windows、Linux 原生对照及回退实测。使用隔离系统账号验证普通和安全模式启动、引擎异常下仍可启动、电脑操作读窗和截图、语音、插件及工作台加载；用旧版测试会话做覆盖及 ZIP 更新，确认会话和配置保留。不能用归档校验代替这些行为。
