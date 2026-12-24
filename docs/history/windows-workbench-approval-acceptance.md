# Windows 工作台批准安装验收修复

[Windows run 46852050666](https://github.com/dataelement/dsh-desktop/actions/runs/46852050666/job/143359051653) 已通过同版本 CUA 原生编译、完整测试、恢复 UI、开发包组装与安装取消检查；失败点在工作台脚本批准的实际页面操作。普通无脚本包已安装并启用，带脚本包首次正确拒绝并展示来源绑定的待批准键。

## 定位证据

上传的截图显示安装弹窗超出 1024×728 窗口，底部批准按钮在视口边缘。alpha.3 的公开 Modal 把 max-height 约束留给 consumer；工作台只设置宽度，错误详情与待批准项使整个居中弹窗超出视口。验收脚本此前直接发送元素完整 bounds 的中心坐标，没有验证该点在窗口内并命中目标。日志中的重复 pnpm 错误来自脚本同时输出 body.innerText 与 diagnostic.textContent，不能据此证明第二次安装已实际发起。

排查期间保留实际权限边界：真实 PluginManager.installBundle、GenerationPackageBackend、锁定 pnpm 10.34.5 与本地 tgz lifecycle witness 证明，无批准时拒绝；第二次明确传入同一个 exact key 后执行脚本；批准只绑定同一来源与相同字节，换来源、改字节均重新拒绝，false 决策不执行脚本。真实 React DOM 与 alpha.3 browser Remote bundle 的 JSON 传输也保留批准数组。因此不修改 installer 白名单、不使用包名级或全部脚本允许策略。

## 修复与验收

工作台通过 Modal 的公开 className/contentClassName 限制弹窗高度并让内容区滚动，保留可见 footer；长批准键可折行。原生 Electron 短窗口回归覆盖长详情、待批准键及中英文批准按钮，并检查真实可见区域。

Windows 验收点击会等待滚动布局完成，在视口内计算候选点击点，用 elementFromPoint 确认命中目标，避免点击被遮挡元素或窗口外坐标。批准后先检查自有临时 desktop Profile 中原 exact key 已持久化为 true，再等待安装、脚本 witness、实际工作台交互和重启后的业务值。脚本没有把保存批准等同于安装成功。

本地测试不替代 Windows 打包应用验收；新的原生 CI 结果需单独确认。没有修改真实用户 Profile、发布版本或自动执行未获批准的脚本。
