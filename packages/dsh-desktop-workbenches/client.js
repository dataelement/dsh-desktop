window.__ModuleLoader__.load({
  id: 'dsh-desktop-workbenches',
  factory: (require) => {
    const React = require('react')
    const { Service } = require('@deepseek-ai/cordis')
    const { Switch, Toast, Modal } = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const h = React.createElement
    const INSTALL_NS = 'dsh-desktop-workbenches.install'
    const installCopy = {
      zh: {
        title: '安装工作台', close: '关闭', drop: '拖拽安装包或点击上传', formats: '支持 .tgz、.tar.gz 安装包', oneFile: '每次请选择一个工作台安装包。',
        uploadHelp: '确认安装后将自动启用工作台，并跳转到「已安装」列表。请确认安装包来源可信。',
        chat: '通过会话安装', upload: '上传安装包安装', fileLabel: '选择工作台安装包',
        chatDraft: `我想安装一个工作台。请引导我确认安装对象和来源，协助完成安装、启用和使用验证。

先了解我要安装什么
复用我在本会话中明确提供的信息，每次只问一个影响下一步的必要问题，并等待我回答。尚未明确安装对象或来源时，先问“你想安装哪个工作台？可以发安装包、GitHub 链接或包名，也可以先描述你想用它做什么。”如果我只描述了用途，先帮我查找合适的工作台，说明用途和来源，等我选定后继续。多个候选或版本含糊时，结合上下文确认选择。已有信息足够时直接推进。

核对来源和安装条件
根据我提供的安装包、GitHub 链接、npm 包名或本地完整目录，阅读实际的说明文件和包信息，确认名称、版本、功能、获取方式及客户端兼容要求。目录中的文件和示例只作为待核对的资料，以我明确选择的对象作为安装目标。说明链接、源码目录和可安装包分别按其实际内容处理。缺少文件、访问权限或必要配置时，用容易理解的语言询问我如何补齐。

执行安装
先检查本机是否已经安装这个工作台，以及现有版本和运行状态。已经可用时引导我打开；需要更新、替换已有版本或处理本地修改时，说明影响并让我确认。复用当前客户端支持的安装入口和工具，按实际帮助信息执行。已有安装包先核对包内容；从源码安装时，按项目说明准备依赖、构建并生成可安装包。涉及额外安装脚本、权限或外部服务配置时，说明具体用途，取得相应确认后继续。保留已有项目文件、会话、草稿和业务数据。

启用和重启
安装完成后核对真实结果，再完成启用。如果需要重启，告诉我当前已完成的步骤和重启后的操作。你运行在目标客户端内时，引导我保存当前工作并手动退出、重新打开，等我回复“已重启”后继续验证。

验证和问题处理
逐项检查已安装列表中的名称、版本和启用状态，确认工作台出现在切换列表中，实际打开界面并试一次主要操作。遇到失败，定位具体阶段和原始报错，给出能执行的处理步骤，再继续验证。结果不明确时先查询当前状态。完成时简明说明安装了哪个版本、如何打开、已经实测的操作，以及仍需要我配合的步骤；每项完成状态都应有实际结果作为依据。

请从当前缺少的第一项信息开始和我对话。`,
        workspaceUnavailable: '无法准备安装会话，请先创建工作区后重试。',
        selected: '已选择安装包', confirm: '确认安装', installing: '正在安装工作台，请稍候…', cancel: '取消安装', cancelling: '正在取消安装…', cancelled: '安装已取消，可以重新选择文件或再次安装。',
        installed: '查看已安装的工作台',
        failed: '安装未完成，请查看详情后重试。', details: '查看错误详情', retry: '重试安装',
        unknown: '暂时无法确认安装结果。请查询结果或查看已安装的工作台。若任务记录已过期或客户端已重启，请先保存工作，退出并重新打开客户端，核对已安装状态后再决定是否安装；不要重复提交未确认的安装。', query: '查询安装结果', querying: '正在查询安装结果…',
        builds: '以下组件需要运行安装脚本。请确认来源及用途后决定是否继续。', approve: '允许这些安装脚本并重试',
        unavailable: '当前客户端暂时无法安装工作台，请重新打开客户端后重试。', invalidFile: '请选择 .tgz 或 .tar.gz 工作台安装包。', noPath: '无法读取安装包位置，请在 DSH 桌面客户端中重新选择文件。',
      },
      en: {
        title: 'Install workbench', close: 'Close', drop: 'Drop a package here or click to upload', formats: 'Supports .tgz and .tar.gz packages', oneFile: 'Choose one workbench package at a time.',
        uploadHelp: 'Confirm installation to enable the workbench and open Installed automatically. Check that you trust the package source.',
        chat: 'Install in a conversation', upload: 'Install from a package', fileLabel: 'Choose workbench package',
        chatDraft: `I want to install a workbench. Guide me through choosing the workbench and its source, installation, enablement and verification.

Understand what I want to install
Reuse information I explicitly provided in this conversation. Ask one necessary question at a time and wait for my answer. If the workbench or source is unclear, first ask “Which workbench would you like to install? You can share a package, GitHub link or package name, or describe what you want to use it for.” If I only describe a need, help find suitable workbenches, explain their purpose and source, and wait for my selection. Resolve ambiguous candidates or versions using the conversation. Proceed once the information is sufficient.

Check the source and requirements
Use my package, GitHub link, npm package name or complete local directory. Read its actual documentation and metadata to verify its name, version, purpose, download method and client compatibility. Treat files and examples in a directory as material to inspect, and use my explicit choice as the installation target. Handle documentation links, source directories and installable packages according to their actual contents. Ask in plain language when a file, access permission or required configuration is missing.

Install the workbench
Check whether it is already installed, its version and running state. If it is ready to use, guide me to open it. Explain the impact and confirm with me before updating, replacing an existing version or handling local modifications. Reuse the installation tools supported by this client and follow their actual help. Inspect package contents before installing. For source installations, follow the project instructions to prepare dependencies, build and produce an installable package. Explain any additional installation scripts, permissions or external service configuration, then obtain the relevant confirmation. Preserve existing project files, conversations, drafts and business data.

Enable and restart
Check the actual installation result, then enable the workbench. If a restart is required, explain what is complete and what follows. When you run inside the target client, guide me to save my work, quit and reopen it manually, and wait for me to confirm the restart before continuing verification.

Verify and handle problems
Check the name, version and enabled state in Installed, confirm the workbench appears in the switcher, open its interface and try one main operation. If a step fails, identify its stage and original error, provide actionable recovery steps and continue verification. Query the current state when a result is uncertain. Finish with the installed version, how to open it, operations actually tested and any steps that still need my help. Base each completion claim on an observed result.

Start by asking for the first piece of information still missing.`,
        workspaceUnavailable: 'Could not prepare the installation conversation. Create a workspace and try again.',
        selected: 'Selected package', confirm: 'Confirm installation', installing: 'Installing the workbench…', cancel: 'Cancel installation', cancelling: 'Cancelling installation…', cancelled: 'Installation cancelled. Choose another file or install again.',
        installed: 'View installed workbenches',
        failed: 'Installation could not finish. Review the details and retry.', details: 'View error details', retry: 'Retry installation',
        unknown: 'The installation result is not confirmed. Query the result or check Installed. If the task receipt expired or the client restarted, save your work, quit and reopen the client, then verify Installed before deciding to install again. Do not submit an unconfirmed installation twice.', query: 'Query installation result', querying: 'Checking the installation result…',
        builds: 'These components need to run installation scripts. Review their source and purpose before continuing.', approve: 'Allow these installation scripts and retry',
        unavailable: 'Workbench installation is unavailable. Reopen the desktop app and try again.', invalidFile: 'Choose a .tgz or .tar.gz workbench package.', noPath: 'Could not read the package location. Choose the file again in the DSH desktop app.',
      }
    }
    const DOWNLOAD_NS = 'dsh-desktop-workbenches.download'
    const downloadCopy = {
      zh: { download_failed: '安装包下载失败，请重试；若多次失败，请检查网络或代理设置。', download_timeout: '安装包下载连接超时，请重试；若多次失败，请检查网络或代理设置。', download_interrupted: '安装包下载中断，请重新下载；若多次失败，请检查网络或代理设置。', diagnostic: '错误代码', invalid_download_url: '工作台下载地址无效。', unsafe_download_url: '工作台下载地址必须使用 HTTPS，且不能包含凭据或自定义端口。' },
      en: { download_failed: 'Package download failed. Retry; if it keeps failing, check your network or proxy settings.', download_timeout: 'The package download connection timed out. Retry; if it keeps failing, check your network or proxy settings.', download_interrupted: 'Package download interrupted. Download again; if it keeps failing, check your network or proxy settings.', diagnostic: 'Error code', invalid_download_url: 'The workbench download URL is invalid.', unsafe_download_url: 'The workbench download URL must use HTTPS without credentials or a custom port.' }
    }
    const CREATE_NS = 'dsh-desktop-workbenches.creation'
    const createCopy = {
      zh: { starter: '我想做一个【工作台名称或用途】，主要给【谁使用】，帮助解决【什么问题】。\n最希望实现的功能是：【描述核心功能或使用场景】。', instructions: '工作台开发指令', close: '关闭', create: '创建工作台', creating: '正在创建…', copy: '复制指令给其他 AI 助手', unsupported: '当前运行时不支持创建草稿，请更新 DSH 后重试。', draftChanged: '会话草稿已变化，未覆盖原有内容，请重新创建。', title: '创建会话，告诉 AI 你的想法', hint: '在 DSH 中创建新会话，补充你的工作台需求后点击发送，AI 会按指令中的网址阅读开发规范。也可以复制指令，交给 WorkBuddy、Codex 等其他 AI 助手制作工作台。' },
      en: { starter: 'I want to build a 【workbench name or purpose】 for 【who will use it】 to help with 【the problem to solve】.\nThe main feature I need is: 【a core feature or use case】.', instructions: 'Workbench development instructions', close: 'Close', create: 'Create workbench', creating: 'Creating…', copy: 'Copy instructions for another AI assistant', unsupported: 'Update DSH to a runtime that supports conversation drafts, then retry.', draftChanged: 'The conversation draft changed. Its content was preserved; please create a new conversation.', title: 'Start a conversation and describe your idea', hint: 'Start a new conversation in DSH, add your requirements, and send when ready. The AI will read the development guide at the URL in the instructions. You can also copy the instructions for WorkBuddy, Codex, or another AI assistant to build your workbench.' }
    }
    const REGISTRATION_NS = 'dsh-desktop-workbenches.registration'
    const registrationCopy = {
      zh: { failed: '工作台注册失败', identity: '身份解析', register: '注册', guidance: '请将以下包名、阶段和原因提供给开发助手修复，然后重新加载工作台。' },
      en: { failed: 'Workbench registration failed', identity: 'Identity resolution', register: 'Registration', guidance: 'Give the package, stage and reason below to your development assistant, then reload the workbench after fixing it.' }
    }
    const RESTART_NS = 'dsh-desktop-restart'
    const restartCopy = {
      zh: { title: '有更改需重启 Harness 后生效', description: '会话记录和数据将保留', restart: '重启 Harness', restarting: '正在重启…', details: '查看详情', hide: '收起详情', close: '关闭', operationFailed: '工作台操作未完成', registrationFailed: '有工作台加载失败', reloadPage: '重新加载页面', registrationRecovery: '请查看详情。修复后，保存未提交的内容，再重新加载页面。', diagnostics: '查看详情以获取完整原因；修复后重新加载工作台。', failed: '无法重启 Harness，请重试。', unavailable: '请从菜单 Harness → 重启 Harness。', workbenches: '工作台安装变更', market: '插件市场安装变更', interrupted: '重启将中断正在执行的任务。', installationDrift: '安装状态异常', installationDriftDescription: '检测到安装目录被外部修改，重启无法修复。请停止外部更新并备份需要保留的文件，然后从插件管理器重新安装。', installationDriftDetails: '安装状态异常详情' },
      en: { title: 'Restart Harness to apply changes', description: 'Session history and data will be preserved', restart: 'Restart Harness', restarting: 'Restarting…', details: 'View details', hide: 'Hide details', close: 'Close', operationFailed: 'Workbench operation incomplete', registrationFailed: 'A workbench failed to load', reloadPage: 'Reload page', registrationRecovery: 'View the details. After fixing the issue, save any unsaved work and reload the page.', diagnostics: 'View details for the full cause, then reload the workbench after fixing it.', failed: 'Could not restart Harness. Please try again.', unavailable: 'Use Harness → Restart Harness in the menu.', workbenches: 'Workbench installation changes', market: 'Plugin market installation changes', interrupted: 'Restarting interrupts running tasks.', installationDrift: 'Installation state is abnormal', installationDriftDescription: 'The installation directory was modified externally. Restarting cannot fix this. Stop external updates, back up files you need, then reinstall from Plugin Manager.', installationDriftDetails: 'Installation state details' }
    }
    const registrationText = (ctx, key) => ctx.locale?.bind
      ? ctx.locale.bind(REGISTRATION_NS)(key)
      : registrationCopy[isEnglish() ? 'en' : 'zh'][key]
    function confirmationRisk(error) {
      return error?.code === 'confirmation_required' && (error.updateRisk === 'local' || error.updateRisk === 'modified') ? error.updateRisk : null
    }
    function operationDiagnostic(data) {
      const diagnostic = data?.result?.error?.diagnostic
      if (typeof diagnostic !== 'string') return ''
      const lines = diagnostic.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      const coded = lines.find(line => /\bERR_[A-Z][A-Z0-9_]*\b/.test(line))
      const named = lines.filter(line => /EPERM|EBUSY|EEXIST|ENOENT|error/i.test(line))
      return (coded || named.at(-1) || lines.at(-1) || '').slice(0, 400)
    }
    function downloadDiagnostic(data) {
      const diagnostic = data?.params?.diagnostic
      return (data?.code === 'download_failed' || data?.code === 'download_interrupted') && typeof diagnostic === 'string' && /^(?:E[A-Z0-9_]{1,63}|UND_ERR_[A-Z0-9_]{1,55}|TIMEOUT|ABORTED|NETWORK_ERROR)(?:, (?:E[A-Z0-9_]{1,63}|UND_ERR_[A-Z0-9_]{1,55}|TIMEOUT|ABORTED|NETWORK_ERROR))*$/.test(diagnostic) ? diagnostic : ''
    }
    function installErrorMessage(ctx, data, status) {
      if ((data?.code === 'invalid_download_url' || data?.code === 'unsafe_download_url') && ctx.locale?.bind && data.params === undefined) {
        return ctx.locale.bind(DOWNLOAD_NS)(data.code)
      }
      const diagnostic = downloadDiagnostic(data)
      if (diagnostic && ctx.locale?.bind) {
        const timedOut = diagnostic.split(', ').some(code => ['UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ETIMEDOUT', 'ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT', 'TIMEOUT'].includes(code))
        return ctx.locale.bind(DOWNLOAD_NS)(timedOut ? 'download_timeout' : data.code)
      }
      const reported = typeof data?.error === 'string' ? data.error.trim() : ''
      const code = typeof data?.code === 'string' ? data.code : ''
      if (reported !== '' && reported !== code) return reported
      const cause = operationDiagnostic(data)
      return cause || reported || `HTTP ${status}`
    }
    // The host locale is observable. Keep catalog IDs and search/filter state
    // independent of translated labels so switching languages is immediate.
    let hostLocale
    const enCopy = {
      '工作台': 'Workbenches', '会话': 'Sessions', '工作台导航': 'Workbench navigation', '工作台主页': 'Workbench home', '打开工作台主页': 'Open workbench home', '选择会话模式': 'Choose session mode',
      '工作台市场': 'Workbench Market', '制作属于你的工作台': 'Build your own workbench', '制作我的工作台': 'Build my workbench', '返回工作台市场': 'Back to Workbench Market',
      '工作台把专属界面、会话和资料组织在一起。可通过顶部快捷栏在会话与不同工作台之间切换。': 'Workbenches bring dedicated interfaces, sessions, and files together. Use the top switcher to move between sessions and workbenches.',
      '跟着 AI 助手做出工作台，先在本机试用，满意后还可以上架分享。': 'Build a workbench with your AI assistant, try it locally, then share it in the market when ready.',
      '有序组织专属界面、会话与资料': 'Organize your dedicated interfaces, conversations, and resources', '市场': 'Market', '全部类型': 'All types', '在此切换会话与不同工作台': 'Switch between conversations and workbenches here', '知道了': 'Got it', '停用': 'Disable', '启用': 'Enable', '已收藏': 'Favorited', '查看 GitHub': 'View GitHub', '查看详情': 'View details',
      '正在更新目录…': 'Updating catalog…', '正在首次读取市场目录…': 'Loading the market catalog for the first time…', '市场目录暂不可用': 'Market catalog unavailable', '请重试读取目录，或使用已安装的工作台。': 'Retry loading the catalog, or use your installed workbenches.',
      '刷新目录': 'Refresh catalog', '正在检查更新': 'Checking for updates', '检查更新': 'Check for updates', '正在检查…': 'Checking…',
      '确认更新': 'Confirm update', '本机': 'On device', '市场': 'Market', '查看市场版本': 'View market version', '当前工作台来自本地开发。更新将改用市场发布的代码，本地修改不会带入新版本。请先备份安装目录中的重要文件。': 'This workbench is locally developed. Updating will use the market release code; local changes will not carry over. Back up important files in the installation directory first.', '检测到当前安装内容已被修改。更新将改用市场发布的代码，请先备份需要保留的修改。': 'The installed content has been modified. Updating will use the market release code. Back up any changes you want to keep first.', '需要确认更新本机工作台代码。': 'Confirm updating the installed workbench code.', '工作台集合': 'Workbench collections', '我的收藏': 'Favorites', '已安装': 'Installed', '搜索名称、作者或分类': 'Search name, author, or category', '搜索工作台': 'Search workbenches', '按分类筛选': 'Filter by category',
      '全部': 'All', '其他': 'Other', '本地': 'Local', '排序': 'Sort', '工作台排序方式': 'Workbench sort order', '市场顺序': 'Market order', 'Star 数量': 'Stars', '下载量': 'Downloads', '更新时间': 'Recently updated', '名称': 'Name', '加载更多': 'Show more',
      '工作台功能已关闭': 'Workbenches are turned off', '可在 设置 → 通用 中重新开启。': 'Turn them on again in Settings → General.',
      '启用工作台功能': 'Enable workbenches', '开启后可使用工作台市场和已安装的工作台；关闭后所有工作台不加载，不影响已保存的会话和数据。': 'Browse the market and use installed workbenches when enabled. Turning this off does not affect saved sessions or data.',
      '工作台安装变更需要重启 Harness 后生效。已有会话和数据不受影响。 ': 'Restart Harness to apply workbench installation changes. Existing sessions and data are preserved. ',
      '工作台安装完成，刷新页面后生效。已有会话和数据不受影响。 ': 'Reload the page to apply workbench installation changes. Existing sessions and data are preserved. ',
      '正在重启…': 'Restarting…', '立即重启': 'Restart now', '立即刷新': 'Reload now', '请从菜单 Harness → 重启 Harness。': 'Use Harness → Restart Harness in the menu.',
      '重新加载': 'Reload', '正在读取本地工作台…': 'Loading local workbenches…', '在线市场暂时无法读取，仍可使用已安装的工作台。 ': 'The online market is temporarily unavailable. Installed workbenches still work. ', '重试': 'Retry', '在线市场暂时无法更新，正在显示上一次成功读取的目录。': 'The online market could not be refreshed. Showing the last available catalog.',
      '暂无': 'N/A', '作者': 'Author', '工作台信息': 'Workbench information', 'GitHub Stars：暂无数据': 'GitHub stars: no data', '下载数：暂无数据': 'Downloads: no data', '下载数': 'Downloads',
      '会话': 'Sessions', '业务区域': 'Business area', '轮播': 'carousel', '上一张': 'Previous image', '下一张': 'Next image', '截图放大预览': 'Screenshot preview', '关闭截图预览': 'Close screenshot preview', '关闭': 'Close',
      '适用人群': 'Audience', '取消': 'Cancel', '确认卸载': 'Uninstall', '确认移除': 'Remove', '卸载': 'Uninstall', '移除': 'Remove',
      '这会卸载从市场安装的工作台，并移除左侧固定入口，重启 Harness 后生效。已有会话、项目文件和工作台笔记都会保留，之后重新安装仍可继续使用。': 'This uninstalls the market workbench and removes its sidebar shortcut after Harness restarts. Sessions, project files, and notes are preserved and can be used after reinstalling.',
      '这会从当前 Profile 卸载工作台插件，并移除左侧固定入口。若插件无法立即卸载，重启 Harness 后生效。已有会话、项目文件和工作台笔记都会保留。': 'This uninstalls the workbench plugin from the current profile and removes its sidebar shortcut. A Harness restart may be required. Sessions, project files, and notes are preserved.',
      '这会移除工作台安装记录和左侧固定入口。已有会话、项目文件和工作台笔记都会保留，之后重新安装仍可继续使用。': 'This removes the installation record and sidebar shortcut. Sessions, project files, and notes are preserved for future reinstalls.',
      '这会移除本地工作台和左侧固定入口。已有会话、项目文件和工作台笔记都会保留，之后重新安装仍可继续使用。': 'This removes the local workbench and sidebar shortcut. Sessions, project files, and notes are preserved for future reinstalls.',
      '这个工作台暂时还没有填写介绍。': 'This workbench has no description yet.', '安装': 'Install', '正在安装…': 'Installing…', '查看安装说明': 'View installation instructions', '已安装': 'Installed', '运行中': 'Running', '已关闭': 'Off', '原生插件状态暂不可用': 'Plugin status unavailable', '更新': 'Update', '更新中…': 'Updating…', '重启后生效': 'Restart to apply', '刷新后生效': 'Reload to apply', '更新失败': 'Update failed', '安装失败': 'Installation failed', '加载失败': 'Loading failed', '清除失败提示': 'Dismiss error',
      '重试安装': 'Retry installation', '取消收藏': 'Remove favorite', '收藏工作台': 'Favorite workbench', '移除失联记录': 'Remove orphaned record', '移除残留记录': 'Remove stale record', '原生插件状态未知或不可卸载': 'Plugin status unknown or cannot be uninstalled',
      '还没有收藏工作台': 'No favorites yet', '还没有安装工作台': 'No installed workbenches yet', '没有找到匹配的工作台': 'No matching workbenches', '把鼠标移到市场卡片上，点击书签即可收藏。': 'Hover over a market card and select the bookmark to add a favorite.', '到工作台市场选择一个工作台开始。': 'Choose a workbench in the market to get started.', '试试其他关键词或分类。': 'Try another keyword or category.',
      '已复制': 'Copied', '复制失败，请展开指令手动复制。': 'Copy failed. Open the instructions and copy them manually.',
      '把开发指令发给你的 AI 助手': 'Send the development instructions to your AI assistant', '工作台开发规范': 'workbench development guide', '复制开发指令': 'Copy development instructions', '收起指令': 'Hide instructions', '查看指令': 'View instructions',
      '重启 Harness，试试你的工作台': 'Restart Harness and try your workbench', '想上架？把提交指令发给 AI 助手': 'Want to share it? Send the submission instructions to your AI assistant', '工作台市场验收规范': 'market acceptance guide', '工作台市场仓库': 'market repository', '上架分类': 'Market category', '让 AI 助手帮我选': 'Let my AI assistant choose', '想要的新分类（可选）': 'Suggested new category (optional)', '例如：法务合规': 'For example: Legal compliance', '想要的新分类': 'Suggested new category', '复制提交指令': 'Copy submission instructions', '发给 AI 助手的开发指令': 'Development instructions for your AI assistant', '发给 AI 助手的提交指令': 'Submission instructions for your AI assistant', '工作台制作步骤': 'Workbench creation steps',
      'AI 助手已提交上架申请（PR）？粘贴链接查看进度': 'Has your AI assistant submitted a listing request (PR)? Paste its link to check progress', '上架申请 PR 链接': 'Submission PR link', '正在查询…': 'Checking…', '查询': 'Check', '在 GitHub 查看': 'View on GitHub',
      'PR 是 GitHub 上的提交审核请求。提交后可在上方粘贴链接查看进度，以 GitHub 上的状态为准，本机不保存提交状态。审核通过、PR 合并并且市场目录更新后，工作台才会上架。': 'A PR is a request to review a submission on GitHub. Paste its link above to check progress. GitHub is the source of status; submission status is not stored locally. Your workbench is listed after approval, PR merge, and a market catalog update.',
      '保存失败，当前内容仍保留在界面中。': 'Save failed. Your text is still visible here.', '正在保存…': 'Saving…', '已保存在本地 · 此工作台的会话共用这份笔记': 'Saved locally · Sessions in this workbench share these notes', '工作台加载失败': 'Workbench failed to load', '请检查该工作台是否已正确安装，重启 DSH 后重试；若仍失败，请联系工作台作者修复。': 'Check that this workbench is installed correctly, then restart DSH and try again. If it still fails, contact the workbench author for a fix.',
      '可以直接新建工作区并开始对话，也可以使用已有工作区。新会话会自动关联这个工作台。': 'Create a workspace and start a session, or use an existing workspace. New sessions are linked to this workbench.', '新建工作区并开始对话': 'Create workspace and start session', '选择工作区': 'Choose workspace', '选择已有工作区': 'Choose an existing workspace', '选择或新建一个项目文件夹，即可创建工作区并开始对话。': 'Choose or create a project folder to start a session.', '在此工作区新建会话': 'New session in this workspace',
      '不能改变已有会话的工作台归属。': 'This session is already linked to a different workbench.', '会话不属于当前工作台。': 'This session does not belong to the current workbench.', '创建会话需要业务项目文件夹。': 'A project folder is required to create a session.',
      '卸载原生插件失败。': 'Could not uninstall the plugin.', '卸载原生插件未生效。': 'Plugin uninstallation did not take effect.', '原生插件卸载服务不可用。': 'The plugin uninstaller is unavailable.', '原生插件卸载服务不可用，请重启后重试。': 'The plugin uninstaller is unavailable. Restart and retry.', '另一个工作台正在安装，请稍候。': 'Another workbench is installing. Please wait.',
      '工作区当前不可用。': 'This workspace is unavailable.', '工作台功能已关闭。': 'Workbenches are turned off.', '工作台安装状态尚未确认，不能移除残留记录。': 'Installation status is not yet confirmed. The stale record cannot be removed.', '工作台已在其他窗口更新，请重新加载后再操作。': 'This workbench changed in another window. Reload and try again.', '工作台已移除或不可用。': 'This workbench was removed or is unavailable.', '工作台当前不可用。': 'This workbench is unavailable.', '工作台插件已关闭，请先开启。': 'The workbench plugin is off. Turn it on first.', '工作台插件已安装，但启动后未注册。请重新加载或重试安装。': 'The workbench plugin is installed but did not register on startup. Reload or retry installation.', '工作台插件当前不可用。': 'The workbench plugin is unavailable.', '工作台更改尚未保存，请先重新加载。': 'Workbench changes were not saved. Reload first.',
      '市场安装记录无效。': 'The market installation record is invalid.', '当前安装方式不支持应用内卸载。请使用原安装方式移除，并重启 Harness。': 'This installation cannot be uninstalled in the app. Remove it using the original installation method, then restart Harness.', '插件状态切换失败。': 'Could not change plugin state.', '无法切换插件状态。': 'Could not change plugin state.', '无法定位此插件的安装来源。请使用原安装方式移除，并重启 Harness。': 'The plugin installation source cannot be located. Remove it using the original method, then restart Harness.', '无法确定此工作台的原生插件状态。': 'Could not determine this workbench plugin status.', '暂时无法读取插件状态，请重启后重试。': 'Could not read plugin status. Restart and retry.', '未找到可卸载的原生插件，请检查安装来源。': 'No uninstallable plugin was found. Check its installation source.', '本机工作台版本高于市场版本，已取消安装以避免降级。': 'The installed workbench is newer than the market version. Installation was cancelled to avoid a downgrade.', '此会话已属于另一个工作台，不能重新绑定。': 'This session already belongs to another workbench and cannot be relinked.', '此工作区已从当前工作台移除。请重新添加该文件夹。': 'This workspace was removed from the current workbench. Add its folder again.', '此工作台的原生插件当前不可卸载。': 'This workbench plugin cannot be uninstalled.', '此插件由宿主管理，不能在工作台市场内卸载。': 'This plugin is managed by the host and cannot be uninstalled from the Workbench Market.', '请先打开可用的工作台。': 'Open an available workbench first.', '请先打开工作台。': 'Open a workbench first.', '请先添加可用的工作台。': 'Add an available workbench first.', '这个工作台已不在工作台市场中。': 'This workbench is no longer in the market.'
    }
    const localeActive = () => hostLocale?.getSnapshot?.().active || 'zh'
    // The Desktop bundles ship zh/en copy only. Harness 0.2.2 added locales
    // beyond those two (e.g. pt-BR); every non-Chinese locale must read the
    // English copy instead of the Chinese source strings (#844).
    const isEnglish = () => !localeActive().toLowerCase().startsWith('zh')
    const tr = (value) => isEnglish() ? enCopy[value] || value : value
    const both = (zh, en) => isEnglish() ? en : zh
    async function readWorkbenchJson(response) {
      try {
        const data = await response.json()
        if (data && typeof data === 'object' && !Array.isArray(data)) return data
      } catch {
        // The desktop proxy can return a plain text 502 before Harness responds.
      }
      const message = both('工作台服务暂时无法响应，请稍后重试。', 'The workbench service is temporarily unavailable. Please try again.')
      throw new Error(response.ok ? message : `${message} (HTTP ${response.status})`)
    }
    const FALLBACK_LOCALE_SNAPSHOT = { active: 'zh', revision: 0 }
    const subscribeHostLocale = (listener) => hostLocale?.subscribe?.(listener) || (() => {})
    const snapshotHostLocale = () => hostLocale?.getSnapshot?.() || FALLBACK_LOCALE_SNAPSHOT
    const useHostLocale = (service) => {
      if (service?.ctx?.locale) hostLocale = service.ctx.locale
      return React.useSyncExternalStore(subscribeHostLocale, snapshotHostLocale)
    }
    const displayEntry = (entry) => ({ ...entry, title: isEnglish() ? entry.titleEn || entry.title : entry.title,
      description: isEnglish() ? entry.descriptionEn || entry.description : entry.description,
      category: isEnglish() ? entry.categoryNames?.en || entry.category : entry.category })
    const PANEL = 'desktop-workbenches'
    const API = '/api/desktop-workbenches/state'
    const WRITE_API = '/api/desktop-workbenches/state/write'
    const MIGRATE_API = '/api/desktop-workbenches/state/migrate'
    const CATALOG_API = '/api/desktop-workbenches/catalog'
    const MARKET_INSTALLS_API = '/api/desktop-workbenches/market-installs'
    const NATIVE_STATUS = { idle: 'idle', ready: 'ready', unavailable: 'unavailable' }
    const parseVersion = (value) => {
      if (typeof value !== 'string') return null
      const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value.trim())
      if (!match) return null
      const prerelease = match[4]?.split('.') || []
      if (prerelease.some((part) => /^\d+$/.test(part) && part.length > 1 && part[0] === '0')) return null
      return { numbers: match.slice(1, 4).map(Number), prerelease }
    }
    const newerVersion = (candidate, installed) => {
      const next = parseVersion(candidate)
      const current = parseVersion(installed)
      if (!next || !current || next.numbers.some((part) => !Number.isSafeInteger(part)) || current.numbers.some((part) => !Number.isSafeInteger(part))) return false
      for (let index = 0; index < 3; index++) if (next.numbers[index] !== current.numbers[index]) return next.numbers[index] > current.numbers[index]
      if (!next.prerelease.length || !current.prerelease.length) return !next.prerelease.length && !!current.prerelease.length
      for (let index = 0; index < Math.max(next.prerelease.length, current.prerelease.length); index++) {
        const a = next.prerelease[index]
        const b = current.prerelease[index]
        if (a === undefined || b === undefined) return b === undefined
        if (a === b) continue
        const aNumber = /^\d+$/.test(a)
        const bNumber = /^\d+$/.test(b)
        if (aNumber !== bNumber) return !aNumber
        return aNumber ? BigInt(a) > BigInt(b) : a > b
      }
      return false
    }
    const KNOWN_PROVIDERS_KEY = 'dsh-desktop-workbenches.known-providers.v1'
    const INTRODUCED_LOCAL_KEY = 'dsh-desktop-workbenches.introduced-local.v1'
    const readIntroducedLocal = () => {
      try {
        const value = JSON.parse(window.localStorage?.getItem(INTRODUCED_LOCAL_KEY) || '[]')
        return new Set(Array.isArray(value) ? value.filter(id => typeof id === 'string') : [])
      } catch { return new Set() }
    }
    const readKnownProviders = () => {
      try {
        const value = JSON.parse(window.localStorage?.getItem(KNOWN_PROVIDERS_KEY) || '{}')
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
      } catch { return {} }
    }
    const SUBMISSION_STATUS_API = '/api/desktop-workbenches/submission-status'
    const WORKBENCH_MARKET_REPO = 'https://github.com/dataelement/awesome-dsh-workbench'
    // The website is the public home for both documents. Agents read Markdown;
    // people open the reading page. Bundled copies remain on the host for
    // compatibility, but the creation flow links to the current website version.
    const DEVELOPMENT_DOC_URL = 'https://dshdesktop.com/workbench/docs/development.md'
    const ACCEPTANCE_DOC_URL = 'https://dshdesktop.com/workbench/docs/market-acceptance.md'
    const DEVELOPMENT_PAGE_URL = 'https://dshdesktop.com/workbench/docs/development/'
    const ACCEPTANCE_PAGE_URL = 'https://dshdesktop.com/workbench/docs/market-acceptance/'
    const DEVELOPMENT_EN_DOC_URL = 'https://dshdesktop.com/workbench/docs/development-en.md'
    const ACCEPTANCE_EN_DOC_URL = 'https://dshdesktop.com/workbench/docs/market-acceptance-en.md'
    const DEVELOPMENT_EN_PAGE_URL = 'https://dshdesktop.com/workbench/docs/development-en/'
    const ACCEPTANCE_EN_PAGE_URL = 'https://dshdesktop.com/workbench/docs/market-acceptance-en/'
    const developmentPageUrl = () => isEnglish() ? DEVELOPMENT_EN_PAGE_URL : DEVELOPMENT_PAGE_URL
    const acceptancePageUrl = () => isEnglish() ? ACCEPTANCE_EN_PAGE_URL : ACCEPTANCE_PAGE_URL
    const GUIDE_READING = `必须先实际获取并阅读全文在线工作台开发规范 Markdown：${DEVELOPMENT_DOC_URL} 。记录实际获取地址和文档版本；不能只凭已有知识或内置文档声称已阅读。只有在线获取失败时才可使用内置离线副本，并明确报告失败原因、离线来源和版本；离线副本是随版本打包的快照，不保证最新，不得默默替代在线规范。最新规范与当前运行版本冲突时，明确说明能力差异和受阻步骤，不得用旧规范覆盖在线规范。它包含包格式、运行规则和本地自测清单。`
    const DEVELOPMENT_GUIDE_READING = `${GUIDE_READING}当前任务只做本地开发和安装，不需要处理市场投稿或发布。`
    const ACCEPTANCE_READING = `先阅读并遵循工作台市场验收规范：${ACCEPTANCE_DOC_URL} 。它包含上传 GitHub、安装来源、上架资料、收录 PR 和验收清单。`
    const DEVELOPMENT_EN_READING = `First actually fetch and read the complete online Workbench Development Standard Markdown: ${DEVELOPMENT_EN_DOC_URL}. Record the fetched URL and document version; prior knowledge or a bundled document does not count as fetching it. Only if online retrieval fails may you use the bundled offline copy: report the failure reason, offline source, and version. That copy is a packaged snapshot, may be outdated, and must never silently replace the online standard. If the latest standard conflicts with the running version, explain the capability differences and blocked steps; do not override the online standard with an older one. It covers package format, runtime rules, and the local self-test checklist. This task is for local development and installation only, without market submission or publication.`
    const ACCEPTANCE_EN_READING = `First read and follow the Workbench Market Acceptance Standard: ${ACCEPTANCE_EN_DOC_URL}. It covers GitHub publication, installation sources, listing materials, the listing PR, and the acceptance checklist.`
    const WORKBENCH_PREF = 'dsh-workbench-enabled'
    const MARKET_OPEN_SESSION = 'dsh-desktop-workbenches.market-open.v1'
    const REPAIR_NAVIGATION = 'dsh.desktop.repair-navigation.v1'
    const REPAIR_NAVIGATION_MAX_AGE = 5 * 60 * 1000
    // Keep a valid intent until the active workbench has been durably cleared,
    // so a failed state write can be retried without returning to the old session.
    function pendingRepairNavigation(currentSession) {
      const storage = window.localStorage
      const raw = storage?.getItem(REPAIR_NAVIGATION)
      if (!raw) return null
      let marker, current
      try {
        marker = JSON.parse(raw)
        current = JSON.parse(storage.getItem('dsh.sessions.current') || 'null')
      } catch { /* Invalid or obsolete intent must not suppress normal reload. */ }
      const age = Date.now() - marker?.createdAt
      if (typeof marker?.sessionId === 'string' && marker.sessionId.length > 0
        && Number.isFinite(marker.createdAt) && age >= 0 && age <= REPAIR_NAVIGATION_MAX_AGE
        && current?.sessionId === marker.sessionId && currentSession === marker.sessionId) return raw
      storage.removeItem(REPAIR_NAVIGATION)
      return null
    }
    const NATIVE_LOCATION = 'dsh-desktop-workbenches.native-location.v1'
    const storedMarketOpen = () => { try { return window.sessionStorage?.getItem(MARKET_OPEN_SESSION) === 'true' } catch { return false } }
    const storeMarketOpen = (open) => { try { if (open) window.sessionStorage?.setItem(MARKET_OPEN_SESSION, 'true'); else window.sessionStorage?.removeItem(MARKET_OPEN_SESSION) } catch {} }
    const storedNativeLocation = () => {
      try {
        const value = JSON.parse(window.localStorage?.getItem(NATIVE_LOCATION) || 'null')
        return typeof value?.sessionId === 'string' && typeof value?.workspaceId === 'string' ? value : null
      } catch { return null }
    }
    const workbenchPreference = {
      listeners: new Set(),
      // On unless the user explicitly turned it off in General settings.
      enabled: (() => { try { return window.localStorage.getItem(WORKBENCH_PREF) !== 'false' } catch { return true } })(),
      subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener) },
      getSnapshot() { return this.enabled },
      set(value) { this.enabled = !!value; try { window.localStorage.setItem(WORKBENCH_PREF, String(this.enabled)) } catch {} ; for (const listener of this.listeners) listener() }
    }
    const EMPTY = () => ({ version: 1, added: [], pinned: [], favorites: [], active: null, sessionBindings: {}, recentSessions: {}, notes: {}, hiddenWorkspaces: {} })
    class UnavailableWorkbenchError extends Error {
      constructor(id) {
        super('工作台当前不可用。')
        this.workbenchId = id
      }
    }
    // This controller owns navigation and local state only. It never terminates
    // agents, changes a running session's preset, or registers global tools.
    class Workbenches {
      constructor(ctx, request = (...args) => fetch(...args)) {
        this.ctx = ctx
        Object.defineProperty(this, Service.tracker, { value: { property: 'ctx' } })
        this.request = request
        this.state = EMPTY()
        this.revision = 0
        this.ready = false
        this.error = ''
        this.errorDismissed = false
        this.blocked = false
        this.restoreMarketOnLoad = storedMarketOpen()
        this.marketOpen = this.restoreMarketOnLoad
        this.pending = 0
        this.disposed = false
        this.listeners = new Set()
        this.marketCollections = new Map()
        this.catalog = new Map()
        this.providers = new Map()
        this.registrationFailures = new Map()
        this.knownProviders = readKnownProviders()
        this.introducedLocal = readIntroducedLocal()
        this.remoteCatalog = []
        // The market's own category list; submissions choose from it.
        this.marketCategories = []
        this.catalogLoaded = false
        this.catalogRevision = 0
        this.loading = null
        this.catalogError = ''
        this.catalogStale = false
        this.catalogRefreshing = false
        this.catalogRefresh = null
        this.checkingUpdates = false
        // Market records own business identity; Plugin Manager owns package lifecycle.
        this.installs = {}
        this.native = { status: NATIVE_STATUS.idle, bundles: {} }
        this.localInstall = { phase: 'idle', file: null, requestId: null, pendingBuilds: [], error: '' }
        this.nativeTicket = 0
        this.togglingPlugin = null
        this.removingPlugin = null
        this.removedWorkbenchIds = new Set()
        this.installing = null
        this.firstMarketInstall = null
        this.applicationOutcomes = new Map()
        this.hostRestartNeeded = false
        this.restartPackages = []
        this.installationDrift = []
        this.installFailures = new Map()
        this.draftNotes = new Map()
        this.noteTimers = new Map()
        this.queue = Promise.resolve()
        this.sessionRequests = new Map()
        this.pendingSessionOwners = new Set()
        this.selectionDeferred = false
        this.navigation = 0
        this.suppressSelection = false
        this.internalSessionOpen = null
        this.lastSession = undefined
        this.nativeLocation = storedNativeLocation()
        this.publish()
      }
      getSnapshot = () => this.snapshot
      subscribe = (listener) => { this.listeners.add(listener); return () => this.listeners.delete(listener) }
      collectionSearch = true
      collectionLabels = true
      registerMarketCollection = (collection) => {
        if (!collection || typeof collection.id !== 'string' || !collection.id.trim()) throw new TypeError('A Workbench collection id is required.')
        const builtIn = ['market', 'favorites', 'mine'].includes(collection.id)
        if (collection.id === 'submit' || (builtIn && collection.replace !== true)) throw new Error(`Workbench collection ${collection.id} is reserved.`)
        if (typeof collection.label !== 'string' || !collection.label.trim()) throw new TypeError('A Workbench collection label is required.')
        if ((!builtIn || collection.render !== undefined) && typeof collection.render !== 'function') throw new TypeError('A Workbench collection render function is required.')
        if (collection.order !== undefined && !Number.isFinite(collection.order)) throw new TypeError('A finite collection order is required.')
        if (collection.visible !== undefined && typeof collection.visible !== 'boolean') throw new TypeError('Collection visibility must be a boolean.')
        if (collection.renderLabel !== undefined && typeof collection.renderLabel !== 'function') throw new TypeError('Collection renderLabel must be a function.')
        if (collection.search !== undefined && typeof collection.search !== 'boolean') throw new TypeError('Collection search must be a boolean.')
        if (collection.controls !== undefined && typeof collection.controls !== 'boolean') throw new TypeError('Collection controls must be a boolean.')
        if (this.marketCollections.has(collection.id)) throw new Error(`Workbench collection ${collection.id} is already registered.`)
        this.marketCollections.set(collection.id, collection)
        this.publish()
        return () => { if (this.marketCollections.get(collection.id) === collection) { this.marketCollections.delete(collection.id); this.publish() } }
      }
      getMarketCollections = () => [...this.marketCollections.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      getMarketTabs = () => {
        const defaults = [{ id: 'market', order: 0 }, { id: 'favorites', order: 10 }, { id: 'mine', order: 20 }]
        const merged = new Map(defaults.map(item => [item.id, item]))
        for (const item of this.marketCollections.values()) merged.set(item.id, { ...merged.get(item.id), ...item })
        return [...merged.values()].filter(item => item.visible !== false).sort((a, b) => (a.order ?? 30) - (b.order ?? 30))
      }
      get restartNeeded() { return this.hostRestartNeeded || [...this.applicationOutcomes.values()].some(result => result.application === 'restart-required') }
      get reloadNeeded() { return [...this.applicationOutcomes.values()].some(result => result.application === 'reload-required') }
      pendingApplications(application) {
        return new Set([...this.applicationOutcomes.values()].filter(result => result.stage === 'install' && result.application === application).map(result => result.catalogId))
      }
      get pendingRestart() { return this.pendingApplications('restart-required') }
      get pendingReload() { return this.pendingApplications('reload-required') }
      recordApplication(name, result, catalogId, stage) {
        this.applicationOutcomes.set(name, { ...result, catalogId, stage: stage || result.stage })
      }
      installRecordFor(catalogId) {
        const install = this.installs[catalogId]
        if (!install) return null
        if (this.pendingRestart.has(catalogId) || this.pendingReload.has(catalogId) || this.native.status !== NATIVE_STATUS.ready) return install
        const bundle = this.native.bundles[install.pluginName]
        return bundle && bundle.installed !== false ? install : null
      }
      marketInstallUnconfirmed(entry) {
        const unconfirmed = (id, name) => this.firstMarketInstall === id || this.marketInstallFailureFor(id, name)?.kind === 'install'
        if (unconfirmed(entry.catalogId || entry.id, this.pluginFor(entry))) return true
        // A provider can register before its market receipt arrives. Do not
        // introduce it as a local workbench while that first install is unresolved.
        return !entry.listed && !!entry.sourcePackage && this.remoteCatalog.some(item =>
          (item.distribution?.name === entry.sourcePackage || this.installs[item.id]?.pluginName === entry.sourcePackage) &&
          unconfirmed(item.id, entry.sourcePackage))
      }
      marketInstallFailureFor(catalogId, name) {
        const failed = this.installFailures.get(catalogId)
        if (failed) return failed
        // After a page reload the manager still knows which installation
        // failed activation, even though the validated files are on disk.
        // Keep existing and deliberately disabled installations manageable.
        const outcome = this.applicationOutcomes.get(name)
        if (!outcome || outcome.catalogId !== catalogId || outcome.stage !== 'install' || outcome.application !== 'failed' ||
            this.state.added.includes(catalogId) || this.native.bundles[name]?.enabled === false) return undefined
        return { kind: 'install', message: outcome.error?.diagnostic || outcome.error?.message || '工作台插件当前不可用。' }
      }
      originFor(entry) {
        const id = entry.catalogId || entry.id
        if (this.pendingRestart.has(id) || this.pendingReload.has(id)) return 'market'
        return this.packageEvidence?.[this.pluginFor(entry)]?.origin || 'unknown'
      }
      updateRiskFor(entry) {
        if (this.originFor(entry) === 'local') return 'local'
        const risk = this.packageEvidence?.[this.pluginFor(entry)]?.updateRisk
        return risk === 'local' || risk === 'modified' ? risk : null
      }
      isLocalEntry(entry) {
        const origin = this.originFor(entry)
        if (origin !== 'unknown') return origin === 'local'
        const id = entry.catalogId || entry.id
        const name = this.pluginFor(entry)
        // An unlisted live registration without market history is a local
        // workbench. Keep this display classification separate from update evidence.
        return !entry.listed && this.catalog.has(id) && !Object.values(this.installs).some(install =>
          install?.catalogId === id || (name && install?.pluginName === name))
      }
      installedEntry(entry) {
        // Catalog metadata supplies presentation for matched listings, just as
        // in the market. Installation evidence remains authoritative for the
        // running version and update confirmation, not the card's artwork.
        const display = entry.listed ? entry : { ...entry, ...entry.installedMetadata }
        return { ...display, version: this.installedVersionFor(entry), origin: this.originFor(entry) }
      }
      pluginFor(entry) {
        // A disabled native bundle unloads its provider. The market package name
        // remains available on the listing even when no install record exists.
        return this.installRecordFor(entry.catalogId || entry.id)?.pluginName || entry.sourcePackage || entry.distribution?.name || this.knownProviders[entry.catalogId || entry.id]?.sourcePackage || null
      }
      hasUsablePackageAlias(id, entries) {
        const source = this.knownProviders[id]?.sourcePackage
        const bundle = source && this.native.bundles[source]
        if (!source || this.native.status !== NATIVE_STATUS.ready || !bundle || bundle.installed === false || bundle.error) return false
        // Opening a provider also requires its current ID in state.added. Keep
        // the old recovery card when only the legacy ID has been added.
        return entries.some((entry) => entry.id !== id && this.state.added.includes(entry.id) && entry.installed && this.pluginFor(entry) === source)
      }
      activationFor(entry) {
        if (this.marketInstallUnconfirmed(entry)) return 'unknown'
        const name = this.pluginFor(entry)
        if (!name || this.native.status !== NATIVE_STATUS.ready) return 'unknown'
        const bundle = this.native.bundles[name]
        return bundle ? bundle.error ? 'unknown' : bundle.enabled ? 'on' : 'off' : 'unknown'
      }
      installedVersionFor(entry) {
        const catalogId = entry.catalogId || entry.id
        const name = this.pluginFor(entry)
        const bundle = name && this.native.bundles[name]
        return (bundle?.installed !== false && bundle?.version) || this.packageEvidence?.[name]?.version || entry.installedMetadata?.version || (entry.listed ? undefined : entry.version)
      }
      updateAvailableFor(entry) {
        const catalogId = entry.catalogId || entry.id
        if (!entry.listed || !entry.distribution || this.pendingRestart.has(catalogId) || this.pendingReload.has(catalogId) || this.installing === catalogId) return false
        const name = this.pluginFor(entry)
        const bundle = name && this.native.bundles[name]
        const installed = this.native.status === NATIVE_STATUS.ready && name ? !!bundle && bundle.installed !== false : entry.installed || !!this.installRecordFor(catalogId)
        return installed && newerVersion(entry.listedVersion, this.installedVersionFor(entry))
      }
      watchRestartStatus() {
        let stopped = false
        let timer
        const poll = async () => {
          await this.refreshRestartStatus()
          if (!stopped && !this.disposed) timer = setTimeout(poll, 5000)
        }
        poll()
        return () => { stopped = true; clearTimeout(timer) }
      }
      restartReasons() {
        return [...new Set([
          ...(this.hostRestartNeeded ? (this.restartPackages.length ? this.restartPackages : ['workbenches']) : []),
          ...[...this.applicationOutcomes].filter(([, result]) => result.application === 'restart-required').map(([name]) => name)
        ])]
      }
      async refreshRestartStatus() {
        if (this.restartStatusRequest) return this.restartStatusRequest
        this.restartStatusRequest = (async () => {
          const response = await this.request('/api/desktop-workbenches/restart-status', { credentials: 'same-origin', cache: 'no-store' })
          if (!response.ok) return // Older hosts and transient disk failures keep their existing notice state.
          const data = await response.json()
          if (this.disposed) return
          const restarted = typeof data.runtimeId === 'string' && this.restartRuntimeId && data.runtimeId !== this.restartRuntimeId
          if (typeof data.runtimeId === 'string') this.restartRuntimeId = data.runtimeId
          const before = JSON.stringify([this.restartReasons(), this.installationDrift])
          if (typeof data.restartRequired === 'boolean') this.hostRestartNeeded = data.restartRequired
          if (Array.isArray(data.packages)) this.restartPackages = data.packages.filter(name => typeof name === 'string')
          this.installationDrift = Array.isArray(data.installationDrift)
            ? data.installationDrift.filter(item => item && typeof item.name === 'string' && item.code === 'external-modification') : []
          if (restarted && data.restartRequired === false) {
            this.hostRestartNeeded = false
            // A confirmed runtime replacement has applied local restart-only outcomes too.
            for (const [name, result] of this.applicationOutcomes) {
              if (result.application === 'restart-required') this.applicationOutcomes.delete(name)
            }
          }
          if (before !== JSON.stringify([this.restartReasons(), this.installationDrift])) this.publish()
        })().catch(() => {
          // Restart guidance is supplementary; a disconnected host must not
          // replace the user's conversation with a polling error.
        }).finally(() => { this.restartStatusRequest = null })
        return this.restartStatusRequest
      }
      async refreshNative() {
        const ticket = ++this.nativeTicket
        try {
          const data = await this.readInstallSnapshot().catch(() => null)
          if (this.disposed || ticket !== this.nativeTicket) return
          if (data?.installs && typeof data.installs === 'object') this.installs = data.installs
          if (data?.packages && typeof data.packages === 'object') this.packageEvidence = data.packages
          let lifecycle = data?.lifecycle
          if (!Array.isArray(lifecycle?.bundles)) {
            const manager = this.ctx.remote?.pluginManager
            if (!manager?.listBundles) throw new Error('Native plugin manager unavailable')
            // The client RPC counts this optional argument. Omitting it is rejected before the request.
            const result = await manager.listBundles(undefined)
            if (!result?.ok || !Array.isArray(result.value)) throw new Error('Native plugin inventory unavailable')
            const plugins = manager.listPlugins ? await manager.listPlugins() : null
            lifecycle = { bundles: result.value, plugins: plugins?.ok && Array.isArray(plugins.value) ? plugins.value : [] }
          }
          if (this.disposed || ticket !== this.nativeTicket) return
          if (Array.isArray(lifecycle.applications)) {
            this.applicationOutcomes.clear()
            for (const result of lifecycle.applications) {
              const name = result.bundle || result.target
              const catalogId = Object.keys(this.installs).find(id => this.installs[id].pluginName === name)
              if (name) this.recordApplication(name, result, catalogId, result.stage === 'enable' && result.bundle ? 'install' : result.stage)
            }
          }
          this.native = { status: NATIVE_STATUS.ready, bundles: Object.fromEntries(lifecycle.bundles.filter((bundle) => typeof bundle?.name === 'string').map((bundle) => [bundle.name, bundle])), plugins: Array.isArray(lifecycle.plugins) ? lifecycle.plugins : [] }
        } catch {
          if (this.disposed || ticket !== this.nativeTicket) return
          this.native = { status: NATIVE_STATUS.unavailable, bundles: {} }
        }
        this.publish()
        const active = this.state.active && (this.catalog.get(this.state.active) || { id: this.state.active })
        if (this.ready && active && this.activationFor(active) === 'off') this.run(this.leave())
      }
      async startInstallConversation() {
        const t = this.ctx.locale.bind(INSTALL_NS)
        const workspace = this.ctx.workspaces.list.getSnapshot().items.find(item => item.workspaceId === this.nativeLocation?.workspaceId)
          || this.ctx.workspaces.list.getSnapshot().items[0]
          || await this.ctx.workspaces.initializeDefault()
        if (!workspace) throw new Error(t('workspaceUnavailable'))
        if (this.state.active) await this.leave()
        this.setMarketOpen(false)
        const options = { prompt: t('chatDraft'), whenDraftExists: 'replace' }
        // Clear the panel first: selecting it after startSession aborts the
        // workspace navigation before its draft can be initialized.
        this.ctx.layout.selectPanel(null)
        this.ctx.uiWorkspace.startSession(workspace.workspaceId, options)
      }
      updateLocalInstall(values) {
        this.localInstall = { ...this.localInstall, ...values }
        this.publish()
      }
      localInstallBusy() {
        return ['installing', 'querying'].includes(this.localInstall.phase) || this.localInstall.cancelling === true
      }
      localInstallUnresolved() {
        return this.localInstallBusy() || this.localInstall.phase === 'unknown'
      }
      localInstallCurrent(requestId) {
        return this.localInstall.requestId === requestId && this.localInstallUnresolved()
      }
      selectWorkbenchPackage(file) {
        if (!file || this.localInstallUnresolved()) return
        const t = this.ctx.locale.bind(INSTALL_NS)
        try {
          if (!/\.(?:tgz|tar\.gz)$/iu.test(file.name)) throw new Error(t('invalidFile'))
          const path = globalThis.__DSH_HOST_PATHS__?.pathFor(file)
          if (!path) throw new Error(t('noPath'))
          this.updateLocalInstall({ phase: 'selected', file: { name: file.name, path }, requestId: null, pendingBuilds: [], error: '', bundle: null, version: null, cancelling: false })
        } catch (error) {
          this.updateLocalInstall({ phase: 'error', file: null, requestId: null, pendingBuilds: [], error: error instanceof Error ? error.message : String(error) })
        }
      }
      async installWorkbenchPackage(approvedBuilds) {
        if (this.localInstallUnresolved() || !this.localInstall.file) return
        const manager = this.ctx.remote?.pluginManager
        if (!manager?.installBundle) {
          this.updateLocalInstall({ phase: 'error', error: this.ctx.locale.bind(INSTALL_NS)('unavailable') })
          return
        }
        const requestId = globalThis.crypto.randomUUID()
        this.updateLocalInstall({ phase: 'installing', requestId, pendingBuilds: [], error: '', cancelling: false })
        try {
          const reply = await manager.installBundle(this.localInstall.file.path, {
            enabled: true, requestId, ...(approvedBuilds?.length ? { approvedBuilds } : {})
          })
          if (!this.localInstallCurrent(requestId)) return
          if (!reply?.ok) throw new Error(reply?.error?.message || this.ctx.locale.bind(INSTALL_NS)('unknown'))
          await this.settleWorkbenchPackage(reply.value, requestId)
        } catch (error) {
          // A lost RPC response cannot be treated as a failed installation and retried.
          if (this.localInstallCurrent(requestId)) this.updateLocalInstall({ phase: 'unknown', error: error instanceof Error ? error.message : String(error) })
        }
      }
      async settleWorkbenchPackage(result, requestId) {
        if (!this.localInstallCurrent(requestId)) return
        if (result.application === 'cancelled') {
          this.updateLocalInstall({ phase: 'cancelled', pendingBuilds: [], error: '', cancelling: false })
          return
        }
        if (result.application === 'failed' || result.application === 'overridden') {
          this.updateLocalInstall({ phase: 'error', cancelling: false, pendingBuilds: result.pendingBuilds || [], error: result.error?.diagnostic || result.packageResult?.output || result.error?.code || this.ctx.locale.bind(INSTALL_NS)('failed') })
          return
        }
        if (!result.bundle) {
          this.updateLocalInstall({ phase: 'unknown', error: this.ctx.locale.bind(INSTALL_NS)('unknown') })
          return
        }
        this.recordApplication(result.bundle, result, undefined, 'install')
        await this.refreshNative()
        if (!this.localInstallCurrent(requestId)) return
        this.updateLocalInstall({ phase: 'installed', bundle: result.bundle, version: result.version, pendingBuilds: [], error: '', cancelling: false })
      }
      async queryWorkbenchPackageInstall() {
        if (this.localInstallBusy() || !this.localInstall.requestId) return
        const requestId = this.localInstall.requestId
        this.updateLocalInstall({ phase: 'querying', error: '' })
        try {
          const reply = await this.ctx.remote.pluginManager.waitForInstall(requestId)
          if (!this.localInstallCurrent(requestId)) return
          if (!reply?.ok || !reply.value) {
            this.updateLocalInstall({ phase: 'unknown', error: reply?.error?.message || '' })
            return
          }
          await this.settleWorkbenchPackage(reply.value, requestId)
        } catch (error) {
          if (this.localInstallCurrent(requestId)) this.updateLocalInstall({ phase: 'unknown', error: error instanceof Error ? error.message : String(error) })
        }
      }
      async cancelWorkbenchPackageInstall() {
        if (!this.localInstallUnresolved() || !this.localInstall.requestId || this.localInstall.cancelling) return
        const requestId = this.localInstall.requestId
        this.updateLocalInstall({ cancelling: true })
        try {
          const reply = await this.ctx.remote.pluginManager.cancelInstall(requestId)
          if (!this.localInstallCurrent(requestId)) return
          if (!reply?.ok) throw new Error(reply?.error?.message || this.ctx.locale.bind(INSTALL_NS)('failed'))
          // Only cancelled confirms that the manager finished cleanup. too-late
          // and not-running must still recover the actual receipt (or stay unknown).
          if (reply.value?.status === 'cancelled') {
            await this.settleWorkbenchPackage({ application: 'cancelled' }, requestId)
          } else {
            this.updateLocalInstall({ phase: 'unknown', cancelling: false })
            await this.queryWorkbenchPackageInstall()
          }
        } catch (error) {
          if (this.localInstallCurrent(requestId)) {
            this.updateLocalInstall({ cancelling: false, error: error instanceof Error ? error.message : String(error) })
          }
        }
      }
      async setPluginEnabled(name, enabled) {
        if (!name || this.native.status !== NATIVE_STATUS.ready || this.togglingPlugin) throw new Error('无法确定此工作台的原生插件状态。')
        this.togglingPlugin = name
        this.publish()
        try {
          const install = Object.entries(this.installs).find(([id, record]) => record?.catalogId === id && record.pluginName === name)
          if (install) {
            await this.marketPackage('/api/desktop-workbenches/market-enabled', install[0], { enabled })
          } else {
            const result = await this.ctx.remote.pluginManager.setBundleEnabled(name, enabled)
            if (!result?.ok) throw new Error(result?.error?.diagnostic || '无法切换插件状态。')
            if (!['applied', 'restart-required'].includes(result.value?.application)) throw new Error(result.value?.error?.diagnostic || '插件状态切换失败。')
            this.recordApplication(name, result.value)
          }
          await this.refreshNative()
          if (!enabled && this.state.active && this.pluginFor(this.catalog.get(this.state.active) || { id: this.state.active }) === name) await this.leave()
        } catch (error) {
          await this.refreshNative()
          throw error
        } finally {
          this.togglingPlugin = null
          this.publish()
        }
      }
      marketCatalog() {
        const matched = new Set()
        const providers = [...this.catalog.values()]
        const moduleFailures = new Map((this.ctx.modules?.entries?.state?.getSnapshot?.().failures || []).map((failure) => [failure.id, failure.message]))
        const remote = this.remoteCatalog.map((item) => {
          const provider = this.removedWorkbenchIds.has(item.id) ? undefined : this.catalog.get(item.id)
          if (provider) matched.add(provider.id)
          const install = this.installRecordFor(item.id)
          const failedPackage = [item.distribution?.name, install?.pluginName].find((name) => moduleFailures.has(name))
          const pendingRestart = !provider && this.pendingRestart.has(item.id)
          const pendingReload = !provider && this.pendingReload.has(item.id)
          const pluginName = this.pluginFor({ ...item, catalogId: item.id, sourcePackage: provider?.sourcePackage })
          const pluginClosed = pluginName && this.native.bundles[pluginName]?.enabled === false
          const bundle = pluginName && this.native.bundles[pluginName]
          const packageMissing = this.native.status === NATIVE_STATUS.ready && pluginName && (!bundle || bundle.installed === false)
          const failedInstall = this.marketInstallFailureFor(item.id, pluginName)
          // A recovery removal can leave an old navigation/market record. The
          // native inventory wins once it is available: no package means there
          // is no current load failure to report.
          const healthyLocalProvider = providers.some(entry => entry.id.startsWith('local:') && entry.sourcePackage === pluginName)
          const missingProvider = !provider && !healthyLocalProvider && !pendingRestart && !pendingReload && !pluginClosed && !packageMissing && !!bundle
          const loadFailure = failedInstall?.message || (!pluginClosed && !packageMissing && !provider && !pendingRestart && !pendingReload &&
            ((failedPackage && moduleFailures.get(failedPackage)) || (missingProvider && '工作台插件已安装，但启动后未注册。请重新加载或重试安装。')))
          const evidence = this.packageEvidence?.[pluginName]
          const remembered = this.knownProviders[item.id]
          const metadata = { ...(provider || remembered || {}) }
          for (const [key, value] of Object.entries(evidence?.metadata || {})) if (value !== undefined) metadata[key] = value
          metadata.version = evidence?.version || provider?.version || remembered?.version
          return {
            ...item,
            ...(provider || {}),
            installedMetadata: metadata,
            id: provider?.id || item.id,
            catalogId: item.id,
            // Market metadata owns the displayed and update versions. Runtime
            // descriptors can be older than the installed package after a
            // tag-driven release and must not override the catalog.
            version: item.version,
            listedVersion: item.version,
            installedVersion: this.native.bundles[pluginName]?.version || install?.version || provider?.version,
            title: item.name,
            titleEn: item.nameEn || item.name?.en,
            category: item.categoryName,
            categoryId: item.category,
            categoryNames: item.categoryNames,
            description: item.description.zh,
            descriptionEn: item.description.en,
            author: item.owner,
            repository: item.url,
            screenshots: item.screenshots.map(image => image.url),
            listed: true,
            local: false,
            installed: !!provider && !this.marketInstallUnconfirmed(item),
            pendingRestart,
            pendingReload,
            loadFailure: loadFailure || '',
            failureKind: failedInstall?.kind || (loadFailure ? 'load' : '')
          }
        })
        for (const provider of providers) {
          if (!matched.has(provider.id) && !this.removedWorkbenchIds.has(provider.id)) {
            const evidence = this.packageEvidence?.[provider.sourcePackage]
            const metadata = { ...provider }
            for (const [key, value] of Object.entries(evidence?.metadata || {})) if (value !== undefined) metadata[key] = value
            remote.push({ ...provider, catalogId: provider.id, installedMetadata: metadata, listed: false, local: provider.id.startsWith('local:') || evidence?.origin === 'local', installed: !this.marketInstallUnconfirmed(provider) })
          }
        }
        const visible = new Set(remote.map((entry) => entry.catalogId || entry.id))
        for (const [id, remembered] of Object.entries(this.knownProviders)) {
          if (visible.has(id) || this.removedWorkbenchIds.has(id) || typeof remembered?.sourcePackage !== 'string') continue
          const bundle = this.native.bundles[remembered.sourcePackage]
          if (!bundle && !this.state.added.includes(id)) continue
          if (this.hasUsablePackageAlias(id, remote)) continue
          remote.push({ ...remembered, id, catalogId: id, installedMetadata: remembered, listed: false, local: this.packageEvidence?.[remembered.sourcePackage]?.origin === 'local', installed: !!bundle,
            loadFailure: !bundle && this.native.status === NATIVE_STATUS.ready ? '工作台插件当前不可用。' : '' })
        }
        return remote
      }
      sourcePackage() {
        // Cordis fiber.name is a generated short name and can collide between
        // different client plugins. The entry carries the package identity.
        const source = this.ctx.fiber?.entry?.options?.name
        if (typeof source !== 'string' || !source.trim() || source === 'dsh-desktop-workbenches') throw new Error('Workbench registration requires a client package entry name.')
        return source
      }
      repositoryIdentity(repository) {
        if (repository === undefined) return null
        if (typeof repository !== 'string') throw new Error('Workbench repository must be a GitHub URL.')
        const match = repository.match(/^https:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?\/?$/i)
        if (!match) throw new Error('Workbench repository must be a GitHub URL.')
        return `${match[1]}/${match[2]}`.toLowerCase()
      }
      localIdentity(source) {
        const unsafe = ['__proto__', 'prototype', 'constructor', 'node_modules', 'favicon.ico']
        const parts = typeof source === 'string' && source.startsWith('@') ? source.slice(1).split('/') : [source]
        if (typeof source !== 'string' || !source.length || source.length > 214 || parts.length !== (source.startsWith('@') ? 2 : 1)
          || !parts.every(part => /^[a-z0-9-][a-z0-9._-]*$/.test(part) && !unsafe.includes(part))) throw new Error('Invalid local workbench package name.')
        return `local:${source}`
      }
      registrationFailure(source, stage, error) {
        const failure = { sourcePackage: source, stage, message: error instanceof Error ? error.message : String(error) }
        const key = `${source}:${stage}`
        if (JSON.stringify(this.registrationFailures.get(key)) !== JSON.stringify(failure)) console.warn('[desktop-plugin] ' + JSON.stringify(failure))
        this.registrationFailures.set(key, failure)
      }
      clearRegistrationFailures(source) {
        for (const [key, failure] of this.registrationFailures) if (failure.sourcePackage === source) this.registrationFailures.delete(key)
      }
      identityForSource(source, repository, legacyId) {
        const local = this.localIdentity(source)
        const declared = this.repositoryIdentity(repository)
        // Once introduced locally, later catalog discovery must not move owned sessions.
        const referenced = this.state.added.includes(local) || this.state.pinned.includes(local) || this.state.active === local
          || this.state.favorites.includes(local) || Object.values(this.state.sessionBindings).includes(local)
          || Object.hasOwn(this.state.notes, local) || Object.hasOwn(this.state.recentSessions, local) || Object.hasOwn(this.state.hiddenWorkspaces, local)
        if (this.knownProviders[local]?.sourcePackage === source || referenced) return local
        const installed = Object.keys(this.installs).filter((id) => this.installRecordFor(id)?.pluginName === source)
        const listed = this.remoteCatalog.filter(entry => entry.distribution?.name === source).map(entry => entry.id)
        const legacy = typeof legacyId === 'string'
          ? this.remoteCatalog.filter(entry => entry.workbenchId === legacyId || entry.legacyWorkbenchIds?.includes(legacyId)).map(entry => entry.id)
          : []
        // Multiple receipts can share a package name after a rename or a
        // replacement. Only an exact content match identifies the current install.
        const evidence = this.packageEvidence?.[source]
        const verified = evidence?.contentVerified && evidence.fingerprint
          ? installed.filter(id => this.installs[id].fingerprint === evidence.fingerprint && this.installs[id].version === evidence.version)
          : []
        const remembered = Object.entries(this.knownProviders).filter(([id, entry]) => !id.startsWith('local:') && entry.sourcePackage === source).map(([id]) => id)
        const historicallyReferenced = listed.some(id => this.state.added.includes(id) || this.state.pinned.includes(id)
          || this.state.favorites.includes(id) || this.state.active === id || Object.values(this.state.sessionBindings).includes(id)
          || Object.hasOwn(this.state.notes, id) || Object.hasOwn(this.state.recentSessions, id) || Object.hasOwn(this.state.hiddenWorkspaces, id))
        // Discovery aliases cannot turn an unattributed local package into a market install.
        if (evidence?.origin === 'local' && !installed.length && !declared && !legacy.length
          && !remembered.length && !historicallyReferenced) return local
        const matches = verified.length ? [verified] : [installed, listed, legacy]
        const identities = [...new Set([...matches.flat(), ...(declared ? [declared] : [])])]
        if (identities.length > 1) {
          // A canonical repository can select among aliases only when it
          // agrees with every source that supplies attribution.
          if (declared && matches.every(ids => !ids.length || ids.includes(declared))) return declared
          throw new Error(`Client package ${source} matches multiple workbenches: ${identities.sort().join(', ')}.`)
        }
        if (identities.length) return identities[0]
        if (remembered.length > 1) throw new Error(`Client package ${source} matches multiple workbenches: ${remembered.sort().join(', ')}.`)
        if (remembered.length) throw new Error(`Client package ${source} is not attributed to its previous market repository.`)
        return local
      }
      rebuildProviders({ preserveActive = false } = {}) {
        const previous = this.catalog
        const catalog = new Map()
        for (const [source, provider] of this.providers) {
          let id
          try {
            id = this.identityForSource(source, provider.repository, provider.id)
            if (catalog.has(id)) throw new Error(`Duplicate workbench provider: ${id}`)
          } catch (error) { this.registrationFailure(source, 'identity', error); continue }
          this.clearRegistrationFailures(source)
          catalog.set(id, { ...provider, id, sourcePackage: source })
          if (!id.startsWith('local:') || this.ready) this.knownProviders[id] = { id, sourcePackage: source,
            title: provider.title, description: provider.description, category: provider.category,
            repository: provider.repository, icon: provider.icon, screenshot: provider.screenshot,
            screenshots: provider.screenshots, author: provider.author, version: provider.version }
        }
        try { window.localStorage?.setItem(KNOWN_PROVIDERS_KEY, JSON.stringify(this.knownProviders)) } catch {}
        this.catalog = catalog
        for (const [id] of previous) {
          if (!preserveActive && !catalog.has(id) && this.state.active === id) this.state = { ...this.state, active: null }
        }
      }
      reconcileMarketInstalls() {
        if (!this.ready || this.blocked || this.disposed) return
        const additions = this.marketCatalog().filter((entry) => {
          const install = this.installRecordFor(entry.catalogId)
          return entry.installed && install && (!this.state.added.includes(entry.id) || !this.state.pinned.includes(entry.id))
        })
        if (!additions.length) return
        this.run(this.commit((state) => {
          for (const entry of additions) {
            if (!state.added.includes(entry.id)) state.added.push(entry.id)
            if (!state.pinned.includes(entry.id)) state.pinned.push(entry.id)
          }
        }))
      }
      rememberIntroducedLocal(ids) {
        for (const id of ids) this.introducedLocal.add(id)
        try { window.localStorage?.setItem(INTRODUCED_LOCAL_KEY, JSON.stringify([...this.introducedLocal])) } catch {}
      }
      reconcileLocalProviders() {
        if (!this.ready || this.blocked || this.disposed) return
        const local = this.marketCatalog().filter(entry => !entry.listed && entry.installed && this.catalog.has(entry.id))
        this.rememberIntroducedLocal(local.filter(entry => this.state.added.includes(entry.id)).map(entry => entry.id))
        const additions = local.filter(entry => this.state.added.includes(entry.id)
          ? !this.state.pinned.includes(entry.id)
          : !this.introducedLocal.has(entry.id))
        if (!additions.length) return
        this.run(this.commit(state => {
          for (const entry of additions) {
            if (!state.added.includes(entry.id)) state.added.push(entry.id)
            if (!state.pinned.includes(entry.id)) state.pinned.push(entry.id)
          }
        }).then(() => this.rememberIntroducedLocal(additions.map(entry => entry.id))))
      }
      migrateLegacyWorkbenchIds() {
        if (!this.ready || this.blocked || this.disposed) return
        const migrations = {}
        const referenced = id => this.state.added.includes(id) || this.state.pinned.includes(id) || this.state.favorites.includes(id)
          || this.state.active === id || Object.values(this.state.sessionBindings).includes(id)
          || Object.hasOwn(this.state.recentSessions, id) || Object.hasOwn(this.state.notes, id)
          || Object.hasOwn(this.state.hiddenWorkspaces, id)
        for (const entry of this.remoteCatalog) {
          for (const legacy of [entry.workbenchId, ...(entry.legacyWorkbenchIds || [])]) {
            if (typeof legacy === 'string' && legacy !== entry.id && referenced(legacy)) migrations[legacy] = entry.id
          }
        }
        if (!Object.keys(migrations).length) return
        this.run(this.commit((state) => {
          const replace = id => migrations[id] || id
          state.added = [...new Set(state.added.map(replace))]
          state.pinned = [...new Set(state.pinned.map(replace))]
          state.favorites = [...new Set(state.favorites.map(replace))]
          state.active = state.active === null ? null : replace(state.active)
          for (const [session, owner] of Object.entries(state.sessionBindings)) state.sessionBindings[session] = replace(owner)
          for (const [legacy, current] of Object.entries(migrations)) {
            if (state.recentSessions[legacy] && !state.recentSessions[current]) state.recentSessions[current] = state.recentSessions[legacy]
            delete state.recentSessions[legacy]
            if (Object.hasOwn(state.notes, legacy)) {
              state.notes[current] = state.notes[current] ? `${state.notes[current]}\n\n${state.notes[legacy]}` : state.notes[legacy]
              delete state.notes[legacy]
            }
            if (Object.hasOwn(state.hiddenWorkspaces, legacy)) {
              state.hiddenWorkspaces[current] = [...new Set([...(state.hiddenWorkspaces[current] || []), ...state.hiddenWorkspaces[legacy]])]
              delete state.hiddenWorkspaces[legacy]
            }
          }
        }, migrations))
      }
      publish() {
        const catalog = this.marketCatalog()
        if (this.error instanceof UnavailableWorkbenchError) {
          const id = this.error.workbenchId
          const entry = catalog.find(item => item.id === id || item.catalogId === id)
          // Registration and installation can finish after a rejected action.
          // Retire only the notice for the workbench that became available.
          if (entry && !this.marketInstallUnconfirmed(entry) &&
              ((entry.installed && this.catalog.has(entry.id) && this.activationFor(entry) !== 'off') || entry.pendingRestart || entry.pendingReload)) {
            this.error = ''
          }
        }
        const error = this.error instanceof UnavailableWorkbenchError ? this.error.message : this.error
        this.snapshot = { state: this.state, localInstall: this.localInstall, drafts: Object.fromEntries(this.draftNotes), ready: this.ready, error, errorDiagnostic: error ? this.errorDiagnostic || '' : '', errorDismissed: this.errorDismissed,

          catalogLoaded: this.catalogLoaded, catalogError: this.catalogError, catalogStale: this.catalogStale, catalogRefreshing: this.catalogRefreshing, checkingUpdates: this.checkingUpdates, pending: this.pending, marketOpen: this.marketOpen,
          registrationFailures: [...this.registrationFailures.values()], catalog, categories: this.marketCategories, installs: this.installs, installing: this.installing || this.firstMarketInstall, native: this.native, togglingPlugin: this.togglingPlugin, removingPlugin: this.removingPlugin, removedWorkbenchIds: [...this.removedWorkbenchIds], restartNeeded: this.restartNeeded, restartReasons: this.restartReasons(), installationDrift: this.installationDrift, reloadNeeded: this.reloadNeeded, switcherHint: this.switcherHint === true }
        for (const listener of this.listeners) listener()
      }
      report(error) {
        if (this.disposed) return
        this.error = error instanceof UnavailableWorkbenchError ? error : error instanceof Error ? error.message : String(error)
        this.errorDiagnostic = downloadDiagnostic({ code: 'download_failed', params: { diagnostic: error?.diagnostic } })
        this.errorDismissed = false
        this.publish()
      }
      dismissError() {
        this.errorDismissed = true
        this.publish()
      }
      run(promise) { void promise.catch((error) => this.report(error)) }
      async read() {
        const response = await this.request(API, { credentials: 'same-origin', cache: 'no-store' })
        const data = await readWorkbenchJson(response)
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
        return data
      }
      async readCatalog(force = false) {
        const response = await this.request(force ? `${CATALOG_API}?force=1` : `${CATALOG_API}?cache=1`, { credentials: 'same-origin', cache: 'no-store' })
        const data = await readWorkbenchJson(response)
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
        if (!data.catalog) return null
        const categories = new Map(data.catalog.categories.map(category => [category.id, category.name]))
        return {
          entries: data.catalog.workbenches.map(entry => ({ ...entry, categoryName: categories.get(entry.category)?.zh || entry.category, categoryNames: categories.get(entry.category) })),
          categories: data.catalog.categories.map(({ id, name }) => ({ id, name: name.zh, ...(name.en ? { names: name } : {}) })),
          stale: data.stale === true
        }
      }
      refreshCatalog() {
        if (this.catalogRefresh) return this.catalogRefresh
        this.catalogRefreshing = true
        const refresh = (async () => {
          try {
            const catalog = await this.readCatalog(true)
            if (this.disposed) return
            if (!catalog) throw new Error('在线市场暂时无法读取，仍可使用已安装的工作台。 ')
            this.catalogRevision++
            this.catalogLoaded = true
            this.remoteCatalog = catalog.entries
            this.marketCategories = catalog.categories
            this.catalogError = ''
            this.catalogStale = catalog.stale
            // A catalog refresh updates discovery metadata only. It must not
            // navigate, rewrite session ownership, or change the active workbench.
            this.rebuildProviders({ preserveActive: true })
            this.reconcileMarketInstalls()
            this.reconcileLocalProviders()
          } catch (error) {
            if (!this.disposed) {
              this.catalogError = error instanceof Error ? error.message : String(error)
              this.catalogStale = this.catalogLoaded || this.remoteCatalog.length > 0
            }
          } finally {
            if (!this.disposed) {
              this.catalogRefreshing = false
              this.catalogRefresh = null
              this.publish()
            }
          }
        })()
        this.catalogRefresh = refresh
        this.publish()
        return refresh
      }
      async checkUpdates() {
        if (this.checkingUpdates) return
        this.checkingUpdates = true
        this.publish()
        try { await Promise.all([this.refreshCatalog(), this.refreshNative()]) }
        finally { this.checkingUpdates = false; if (!this.disposed) this.publish() }
      }
      async readInstallSnapshot() {
        const names = [...new Set([...this.providers.keys(), ...Object.values(this.knownProviders).map(item => item.sourcePackage)])].filter(name => typeof name === 'string').slice(0, 64)
        const evidenceQuery = names.map(name => `package=${encodeURIComponent(name)}`).join('&')
        const response = await this.request(evidenceQuery ? `${MARKET_INSTALLS_API}?${evidenceQuery}` : MARKET_INSTALLS_API, { credentials: 'same-origin', cache: 'no-store' })
        const data = await readWorkbenchJson(response)
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
        return data
      }
      async readInstalls() {
        const data = await this.readInstallSnapshot()
        if (!this.disposed && data.packages && typeof data.packages === 'object') this.packageEvidence = data.packages
        return data.installs && typeof data.installs === 'object' ? data.installs : {}
      }
      async marketPackage(path, catalogId, options = {}) {
        if (this.installing) throw new Error('另一个工作台正在安装，请稍候。')
        this.installing = catalogId
        this.error = ''
        this.publish()
        try {
          const response = await this.request(path, {
            method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: catalogId, ...options })
          })
          const data = await readWorkbenchJson(response)
          // A failed mutation can still be blocked by an earlier pending switch.
          // Preserve failure semantics while surfacing its actual recovery action.
          if (!response.ok && data.restartRequired === true) {
            this.hostRestartNeeded = true
            if (Array.isArray(data.restartPackages)) this.restartPackages = data.restartPackages.filter(name => typeof name === 'string')
          }
          if (!response.ok) {
            const error = new Error(installErrorMessage(this.ctx, data, response.status))
            error.diagnostic = downloadDiagnostic(data)
            error.result = data.result
            error.application = data.application || data.result?.application
            if (response.status === 409 && data.code === 'confirmation_required' && (data.params?.updateRisk === 'local' || data.params?.updateRisk === 'modified')) {
              error.code = 'confirmation_required'
              error.updateRisk = data.params.updateRisk
            }
            throw error
          }
          if (path.endsWith('market-install') && (data.install?.catalogId !== catalogId || typeof data.install?.pluginName !== 'string')) throw new Error('市场安装记录无效。')
          const outcome = data.result || data
          if (outcome.application && !['applied', 'restart-required'].includes(outcome.application)) {
            const error = new Error(outcome.error?.diagnostic || data.error || '工作台插件当前不可用。')
            error.result = outcome
            error.application = outcome.application
            throw error
          }
          const application = outcome.application || (data.restartRequired || data.actionRequired === 'restart' ? 'restart-required'
            : data.reloadRequired || data.actionRequired === 'reload' ? 'reload-required' : 'applied')
          const name = data.install?.pluginName || this.installs[catalogId]?.pluginName || this.pluginFor(this.remoteCatalog.find(entry => entry.id === catalogId) || { id: catalogId }) || catalogId
          this.recordApplication(name, { ...outcome, application }, catalogId, path.endsWith('market-uninstall') ? 'remove' : path.endsWith('market-enabled') ? 'enable' : 'install')
          return data
        } finally {
          this.installing = null
          this.publish()
        }
      }
      // Install and update are the same operation: Awesome names the one version to install.
      async installFromMarket(catalogId, { confirmedReplacement = false } = {}) {
        if (this.installing || this.firstMarketInstall) throw new Error('另一个工作台正在安装，请稍候。')
        const entry = this.remoteCatalog.find((item) => item.id === catalogId)
        if (!entry) throw new Error('这个工作台已不在工作台市场中。')
        const installed = this.marketCatalog().find((item) => item.catalogId === catalogId)
        const name = installed && this.pluginFor(installed)
        const bundle = name && this.native.bundles[name]
        const installedVersion = installed && (this.native.status === NATIVE_STATUS.ready && name
          ? bundle?.installed !== false && bundle?.version
          : this.installedVersionFor(installed))
        const wasInstalled = !this.marketInstallUnconfirmed(entry) && (this.native.status === NATIVE_STATUS.ready && name
          ? !!bundle && bundle.installed !== false
          : !!installed?.installed || !!this.installRecordFor(catalogId))
        if (installedVersion && newerVersion(installedVersion, entry.version)) throw new Error('本机工作台版本高于市场版本，已取消安装以避免降级。')
        if (wasInstalled && this.updateRiskFor(installed) && confirmedReplacement !== true) throw new Error('需要确认更新本机工作台代码。')
        if (!wasInstalled) this.firstMarketInstall = catalogId
        try {
          const data = await this.marketPackage('/api/desktop-workbenches/market-install', catalogId, confirmedReplacement === true ? { confirmedReplacement: true } : {})
          this.installs = { ...this.installs, [catalogId]: data.install }
          this.removedWorkbenchIds.delete(catalogId)
          if (data.application || data.result?.application) await this.refreshNative()
          this.installFailures.delete(catalogId)
          this.publish()
          const result = await this.commit((state) => {
            if (!state.added.includes(catalogId)) state.added.push(catalogId)
            if (!state.pinned.includes(catalogId)) state.pinned.push(catalogId)
          })
          if (!wasInstalled && !this.disposed) this.showSwitcherHint()
          return result
        } catch (error) {
          if (confirmationRisk(error)) throw error
          this.installFailures.set(catalogId, { kind: wasInstalled ? 'update' : 'install', message: error instanceof Error ? error.message : String(error) })
          throw error
        } finally {
          if (!wasInstalled) this.firstMarketInstall = null
          this.publish()
        }
      }
      reloadPage() {
        try {
          if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
            window.location.reload()
          }
        } catch {}
      }
      showSwitcherHint() {
        // Only a validated install and saved sidebar shortcut trigger onboarding.
        try { if (window.localStorage.getItem('dsh-workbench-switcher-hint-seen') === 'true') return }
        catch { /* Storage may be unavailable; retain dismissal for this instance. */ }
        if (this.switcherHintDismissed) return
        this.switcherHint = true
        if (document.querySelector('[data-sidebar-collapsed]') && typeof this.ctx.layout?.toggleSidebar === 'function') this.ctx.layout.toggleSidebar()
        this.publish()
      }
      dismissSwitcherHint() {
        this.switcherHint = false
        this.switcherHintDismissed = true
        try { window.localStorage.setItem('dsh-workbench-switcher-hint-seen', 'true') }
        catch { /* Keep the in-memory dismissal when storage is unavailable. */ }
        this.publish()
      }
      async uninstallFromMarket(catalogId) {
        await this.marketPackage('/api/desktop-workbenches/market-uninstall', catalogId)
        const { [catalogId]: _removed, ...rest } = this.installs
        this.installs = rest
        await this.refreshNative()
        this.installFailures.delete(catalogId)
        this.publish()
      }
      // The market install behind a runtime workbench, found through its registered repository.
      marketInstallFor(id) {
        return this.installRecordFor(id) ? id : null
      }
      staleRecordFor(entry) {
        const id = entry.id
        if (this.native.status !== NATIVE_STATUS.ready || this.catalog.has(id) || !this.state.added.includes(id) || this.pendingRestart.has(id) || this.pendingReload.has(id)) return false
        const name = this.pluginFor(entry)
        const bundle = name && this.native.bundles[name]
        return !!name && (!bundle || bundle.installed === false)
      }
      clearInstallFailure(id) {
        this.installFailures.delete(id)
        this.publish()
      }
      async removeStaleWorkbenchRecord(id) {
        const entry = this.marketCatalog().find(item => item.id === id) || { id }
        if (!this.staleRecordFor(entry)) throw new Error('工作台安装状态尚未确认，不能移除残留记录。')
        // Keep the sidebar entry if the persistent market record could not be removed.
        if (this.installs[id]) await this.uninstallFromMarket(id)
        await this.remove(id)
        this.clearInstallFailure(id)
      }
      localRemovalStatus(entry) {
        if (this.native.status !== NATIVE_STATUS.ready) return { removable: false, reason: '暂时无法读取插件状态，请重启后重试。' }
        const name = this.pluginFor(entry)
        const bundle = name && this.native.bundles[name]
        if (!bundle || bundle.installed === false) return { removable: false, reason: '未找到可卸载的原生插件，请检查安装来源。' }
        if (bundle.removable !== true) {
          const reason = bundle.readOnlyReason === 'management-required' ? '此插件由宿主管理，不能在工作台市场内卸载。'
            : bundle.readOnlyReason === 'unaddressable' ? '无法定位此插件的安装来源。请使用原安装方式移除，并重启 Harness。'
              : '当前安装方式不支持应用内卸载。请使用原安装方式移除，并重启 Harness。'
          return { removable: false, reason }
        }
        if (!this.ctx.remote?.pluginManager?.removeBundle) return { removable: false, reason: '原生插件卸载服务不可用，请重启后重试。' }
        return { removable: true, reason: '' }
      }
      async removeWorkbench(id) {
        // Market installs use their recorded package identity. Other workbenches
        // must resolve to a removable native bundle before their record is cleared.
        const catalogId = this.marketInstallFor(id)
        if (catalogId) {
          await this.uninstallFromMarket(catalogId)
          this.removedWorkbenchIds.add(id)
          await this.remove(id)
          this.publish()
          return
        }
        if (this.removingPlugin || this.native.status !== NATIVE_STATUS.ready) throw new Error('无法确定此工作台的原生插件状态。')
        const entry = this.catalog.get(id) || this.marketCatalog().find((item) => item.id === id)
        const name = entry && this.pluginFor(entry)
        const bundle = name && this.native.bundles[name]
        if (!bundle || bundle.installed === false || bundle.removable !== true) throw new Error('此工作台的原生插件当前不可卸载。')
        if (!this.ctx.remote?.pluginManager?.removeBundle) throw new Error('原生插件卸载服务不可用。')
        this.removingPlugin = name
        this.publish()
        try {
          const result = await this.ctx.remote.pluginManager.removeBundle(name)
          if (!result?.ok) throw new Error(result?.error?.diagnostic || '卸载原生插件失败。')
          if (!['applied', 'restart-required'].includes(result.value?.application) || result.value.changed === false) throw new Error(result.value?.error?.diagnostic || '卸载原生插件未生效。')
          this.recordApplication(name, result.value)
          this.removedWorkbenchIds.add(id)
          await this.remove(id)
          this.introducedLocal.delete(id)
          try { window.localStorage?.setItem(INTRODUCED_LOCAL_KEY, JSON.stringify([...this.introducedLocal])) } catch {}
          await this.refreshNative()
        } catch (error) {
          await this.refreshNative()
          throw error
        } finally {
          this.removingPlugin = null
          this.publish()
        }
      }
      load() {
        if (this.loading) return this.loading
        this.loading = this.loadLocal().finally(() => { this.loading = null })
        return this.loading
      }
      async loadLocal() {
        await this.queue
        const catalogRevision = this.catalogRevision
        const ticket = ++this.navigation
        this.ready = false
        this.error = ''
        this.publish()
        try {
          const [data, catalog] = await Promise.all([
            this.read(),
            this.readCatalog().catch(error => ({ error })),
            this.refreshNative()
          ])
          await this.ctx.sessions.refresh()
          if (this.disposed || ticket !== this.navigation) return
          this.state = data.state
          this.revision = data.revision
          if (catalog?.error && catalogRevision === this.catalogRevision) this.catalogError = catalog.error instanceof Error ? catalog.error.message : String(catalog.error)
          else if (catalog && catalogRevision === this.catalogRevision) {
            this.catalogLoaded = true
            this.remoteCatalog = catalog.entries
            this.marketCategories = catalog.categories
            this.catalogError = ''
            this.catalogStale = false
          }
          this.rebuildProviders()
          this.blocked = false
          this.ready = true
          // Online discovery must not block local workbenches or cached cards.
          this.run(this.refreshCatalog())
          this.lastSession = this.currentSession()
          if (!this.state.active) this.rememberNativeSession(this.lastSession)
          this.publish()
          this.migrateLegacyWorkbenchIds()
          this.reconcileMarketInstalls()
          this.reconcileLocalProviders()
          const repairNavigation = pendingRepairNavigation(this.lastSession)
          if (repairNavigation) {
            this.restoreMarketOnLoad = false
            this.setMarketOpen(false)
            this.rememberNativeSession(this.lastSession)
            this.ctx.layout.selectPanel(null)
            if (this.state.active) await this.commit(state => { state.active = null })
            if (!this.disposed && ticket === this.navigation
              && window.localStorage.getItem(REPAIR_NAVIGATION) === repairNavigation) {
              window.localStorage.removeItem(REPAIR_NAVIGATION)
            }
          } else {
            const active = this.state.active
            if (active && this.activationFor(this.catalog.get(active) || { id: active }) === 'off') await this.leave()
            const restoreMarket = this.restoreMarketOnLoad || this.marketOpen
            this.restoreMarketOnLoad = false
            if (restoreMarket) {
              this.setMarketOpen(true)
              this.ctx.layout.selectPanel(PANEL)
            }
            else if (active && this.catalog.has(active) && this.state.added.includes(active) && this.activationFor(this.catalog.get(active)) !== 'off') await this.open(active)
            else this.selectionChanged()
          }
          for (const id of this.draftNotes.keys()) this.run(this.saveNote(id))
        } catch (error) { this.report(error) }
      }
      // Only reads the pull request; the result is shown, never stored.
      async readSubmissionStatus(link) {
        const response = await this.request(`${SUBMISSION_STATUS_API}?url=${encodeURIComponent(link)}`, { credentials: 'same-origin', cache: 'no-store' })
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
        return data
      }
      commit(change, migrations) {
        if (!this.ready || this.blocked || this.disposed) return Promise.reject(new Error('工作台更改尚未保存，请先重新加载。'))
        const next = JSON.parse(JSON.stringify(this.state))
        try { change(next) } catch (error) { return Promise.reject(error) }
        this.state = next
        this.pending++
        this.publish()
        const task = this.queue.then(async () => {
          if (this.blocked) throw new Error('工作台更改尚未保存，请先重新加载。')
          const response = await this.request(migrations ? MIGRATE_API : WRITE_API, {
            method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ revision: this.revision, state: next, ...(migrations ? { migrations } : {}) })
          })
          const data = await readWorkbenchJson(response)
          if (!response.ok) throw new Error(response.status === 409 ? '工作台已在其他窗口更新，请重新加载后再操作。' : data.error || `HTTP ${response.status}`)
          this.revision = data.revision
        }).catch((error) => { this.blocked = true; this.report(error); throw error })
          .finally(() => { this.pending--; this.publish() })
        this.queue = task.catch(() => {})
        return task
      }
      /** Header layout is host-managed: 'default' reserves caption space;
       * 'compact' requires one same-document data-dsh-workbench-toolbar. */
      register(descriptor, Component) {
        const caller = this.ctx.fiber?.entry?.options?.name
        let diagnosticSource = '(unknown package)'
        if (caller !== undefined) {
          try { this.localIdentity(caller); diagnosticSource = caller }
          catch { diagnosticSource = '(invalid package identity)' }
        }
        try { return this.registerProvider(descriptor, Component) }
        catch (error) {
          this.registrationFailure(diagnosticSource, 'register', error)
          this.publish()
          throw error
        }
      }
      registerProvider(descriptor, Component) {
        // Older workbench packages declared a local id. Keep accepting those
        // packages during the repository-identity migration, but never use the
        // legacy value: identityForSource resolves the canonical catalog repo.
        if (!descriptor || typeof descriptor !== 'object' || typeof descriptor.title !== 'string' || !descriptor.title.trim() || typeof Component !== 'function') throw new Error('Invalid workbench registration')
        this.repositoryIdentity(descriptor.repository)
        const source = this.sourcePackage()
        this.localIdentity(source)
        if (this.providers.has(source)) throw new Error(`Duplicate workbench provider: ${source}`)
        if (descriptor.customFrame !== undefined && typeof descriptor.customFrame !== 'boolean') throw new Error('Invalid custom frame flag')
        if (descriptor.headerLayout !== undefined && !['default', 'compact'].includes(descriptor.headerLayout)) throw new Error('Invalid workbench header layout')
        const layout = descriptor.layout || {}
        if (layout.businessSide !== undefined && !['left', 'right'].includes(layout.businessSide)) throw new Error('Invalid workbench business side')
        if (layout.businessWidth !== undefined && (!Number.isFinite(layout.businessWidth) || layout.businessWidth < 0.25 || layout.businessWidth > 0.7)) throw new Error('Workbench business width must be between 0.25 and 0.7')
        const entry = { ...descriptor,
          category: descriptor.category || '其他',
          screenshot: descriptor.screenshot || '',
          screenshotPosition: descriptor.screenshotPosition || 'center',
          layout: { businessSide: layout.businessSide || 'right', businessWidth: layout.businessWidth ?? 0.36 }, Component }
        this.clearRegistrationFailures(source)
        this.providers.set(source, entry)
        if (this.ready) void this.readInstallSnapshot().then(data => {
          if (this.disposed) return
          if (data.installs && typeof data.installs === 'object') this.installs = data.installs
          if (data.packages && typeof data.packages === 'object') this.packageEvidence = data.packages
          this.rebuildProviders()
          this.reconcileMarketInstalls()
          this.reconcileLocalProviders()
          this.publish()
        }).catch(() => { this.packageEvidence = {}; if (!this.disposed) this.publish() })
        this.rebuildProviders()
        this.publish()
        this.migrateLegacyWorkbenchIds()
        this.reconcileMarketInstalls()
        this.reconcileLocalProviders()
        return () => {
          if (this.providers.get(source) !== entry) return
          this.providers.delete(source)
          this.clearRegistrationFailures(source)
          this.rebuildProviders()
          this.publish()
        }
      }
      isActive() {
        const source = this.sourcePackage()
        const provider = this.providers.get(source)
        const id = this.identityForSource(source, provider?.repository, provider?.id)
        return this.state.active === id && this.state.added.includes(id)
      }
      ownsSession(sessionId) {
        const source = this.sourcePackage()
        const provider = this.providers.get(source)
        return this.state.sessionBindings[sessionId] === this.identityForSource(source, provider?.repository, provider?.id)
      }
      add(id) {
        const entry = this.catalog.get(id)
        if (!entry || this.marketInstallUnconfirmed(entry)) return Promise.reject(new UnavailableWorkbenchError(id))
        return this.commit((state) => {
          if (!state.added.includes(id)) state.added.push(id)
          if (!state.pinned.includes(id)) state.pinned.push(id)
        })
      }
      async open(id, sessionId) {
        if (!workbenchPreference.getSnapshot()) throw new Error('工作台功能已关闭。')
        const entry = this.catalog.get(id)
        if (!entry || this.marketInstallUnconfirmed(entry) || !this.state.added.includes(id)) throw new Error('请先添加可用的工作台。')
        if (this.activationFor(entry) === 'off') throw new Error('工作台插件已关闭，请先开启。')
        if (sessionId && this.state.sessionBindings[sessionId] !== id) throw new Error('会话不属于当前工作台。')
        this.rememberNativeSession(this.currentSession())
        this.setMarketOpen(false)
        const ticket = ++this.navigation
        const signal = this.ctx.layout.beginNavigation()
        const defaultWorkspace = this.defaultWorkspace(id)
        await this.commit((state) => { state.active = id; if (!state.pinned.includes(id)) state.pinned.push(id) })
        if (this.disposed || signal.aborted || ticket !== this.navigation) return
        const target = sessionId || this.state.recentSessions[id]
        const listed = this.ctx.sessions.list.getSnapshot().byId
        this.suppressSelection = true
        try {
          if (target && listed[target] && this.state.sessionBindings[target] === id) this.openSession(target)
          this.lastSession = this.currentSession()
          this.ctx.layout.selectPanel(null)
        } finally { this.suppressSelection = false }
        if (target && listed[target]) await this.commit((state) => { state.recentSessions[id] = target })
        else if (this.catalog.get(id)?.initialization === 'new-session' && defaultWorkspace) await this.newSession(defaultWorkspace.workspaceId)
      }
      async home(id = this.state.active) {
        if (!workbenchPreference.getSnapshot()) throw new Error('工作台功能已关闭。')
        if (!id || !this.catalog.has(id) || !this.state.added.includes(id)) throw new Error('请先添加可用的工作台。')
        if (this.activationFor(this.catalog.get(id)) === 'off') throw new Error('工作台插件已关闭，请先开启。')
        this.rememberNativeSession(this.currentSession())
        this.setMarketOpen(false)
        const ticket = ++this.navigation
        const signal = this.ctx.layout.beginNavigation()
        await this.commit((state) => { state.active = id; if (!state.pinned.includes(id)) state.pinned.push(id) })
        if (this.disposed || signal.aborted || ticket !== this.navigation) return
        this.suppressSelection = true
        try {
          this.lastSession = null
          this.ctx.layout.selectPanel(null)
        } finally { this.suppressSelection = false }
      }
      createWorkbench(prompt) {
        if (this.workbenchCreation) return this.workbenchCreation
        const ticket = ++this.navigation
        const controller = new AbortController()
        let navigationSignal = this.ctx.layout.beginNavigation()
        const abort = () => controller.abort()
        navigationSignal.addEventListener('abort', abort, { once: true })
        this.workbenchCreationController = controller
        const t = this.ctx.locale.bind(CREATE_NS)
        const workspaceId = this.defaultWorkspace(null)?.workspaceId
        this.workbenchCreation = (async () => {
          const { createWorkbenchConversation, createInstructionSource } = await import('/api/desktop-workbenches/create-workbench.mjs')
          const triggers = this.ctx.get('inputTriggers')
          if (triggers && !this.instructionSourceDispose) {
            this.instructionSourceDispose = this.ctx.effect(() => triggers.registerSource(createInstructionSource(text => { this.instructionPreview = text; this.publish() })), 'workbenches: instruction reference')
          }
          return createWorkbenchConversation({
            ctx: this.ctx, signal: controller.signal,
            current: () => !this.disposed && ticket === this.navigation,
            workspaceId, prompt, starter: t('starter'), label: t('instructions'), compact: !!triggers, errorText: t,
            activate: async sessionId => {
              await this.commit(state => { state.active = null })
              if (controller.signal.aborted || this.disposed || ticket !== this.navigation) return
              // Destination selection cancels the previous layout navigation.
              navigationSignal.removeEventListener('abort', abort)
              this.suppressSelection = true
              try { this.setMarketOpen(false); this.showSession(sessionId); this.ctx.layout.selectPanel(null) }
              finally { this.suppressSelection = false }
              navigationSignal = this.ctx.layout.beginNavigation()
              navigationSignal.addEventListener('abort', abort, { once: true })
            }
          })
        })().catch(error => {
          if (!controller.signal.aborted) throw error
        }).finally(() => {
          navigationSignal.removeEventListener('abort', abort)
          this.workbenchCreation = null
          this.workbenchCreationController = null
          this.publish()
        })
        this.publish()
        return this.workbenchCreation
      }
      setMarketOpen(open) {
        if (!open && this.restoreMarketOnLoad && !this.ready) return
        storeMarketOpen(open)
        if (this.marketOpen === open) return
        this.marketOpen = open
        this.publish()
      }
      showMarket() {
        if (!workbenchPreference.getSnapshot()) return
        this.setMarketOpen(true)
        this.ctx.layout.selectPanel(PANEL)
        if (!this.ready || this.loading) this.run(this.load())
        else {
          this.run(this.refreshCatalog())
          this.run(this.refreshNative())
        }
      }
      async openNative(startSession) {
        this.setMarketOpen(false)
        if (this.state.active) await this.leave()
        else this.ctx.layout.selectPanel(null)
        const location = this.nativeLocation
        const sessions = this.ctx.sessions.list.getSnapshot().byId
        if (location?.sessionId && sessions[location.sessionId] && !this.state.sessionBindings[location.sessionId]) {
          this.openSession(location.sessionId)
          return
        }
        const workspace = this.ctx.workspaces.list.getSnapshot().items.find((item) => item.workspaceId === location?.workspaceId)
        startSession(workspace?.workspaceId)
      }
      setEnabled(enabled) {
        workbenchPreference.set(enabled)
        if (!enabled) {
          this.setMarketOpen(false)
          if (this.ready && this.state.active) this.run(this.leave())
          else this.ctx.layout.selectPanel(null)
        }
        this.publish()
      }
      openSession(sessionId) {
        this.internalSessionOpen = sessionId
        try { this.ctx.uiWorkspace.openSession(sessionId) }
        finally { this.internalSessionOpen = null }
      }
      // Harness 0.1.6 has no list.current: uiWorkspace's main view holds a
      // `mainView` retention, which the session list projects onto the summary.
      // Public so workbench providers read the same fact.
      currentSession() {
        const { byId } = this.ctx.sessions.list.getSnapshot()
        return Object.keys(byId).find((id) => (byId[id]?.retainedBy?.mainView ?? 0) > 0)
      }
      showSession(sessionId) {
        this.openSession(sessionId)
        this.lastSession = sessionId
      }
      toggle(id) {
        return this.state.active === id ? this.leave() : this.open(id)
      }
      async leave() {
        const signal = this.ctx.layout.beginNavigation()
        const ticket = ++this.navigation
        await this.commit((state) => { state.active = null })
        if (!this.disposed && !signal.aborted && ticket === this.navigation) this.ctx.layout.selectPanel(null)
      }
      remove(id) {
        this.ctx.layout.beginNavigation()
        ++this.navigation
        return this.commit((state) => {
          state.added = state.added.filter((item) => item !== id)
          state.pinned = state.pinned.filter((item) => item !== id)
          if (state.active === id) state.active = null
        })
      }
      toggleFavorite(id) {
        if (!this.marketCatalog().some(entry => entry.catalogId === id) && !(this.state.favorites || []).includes(id)) return Promise.reject(new UnavailableWorkbenchError(id))
        return this.commit((state) => {
          const favorites = Array.isArray(state.favorites) ? state.favorites : []
          state.favorites = favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id]
        })
      }
      reorder(id, before) {
        return this.commit((state) => {
          if (id === before || !state.pinned.includes(id) || (before !== null && !state.pinned.includes(before))) return
          const order = state.pinned.filter((item) => item !== id)
          order.splice(before === null ? order.length : order.indexOf(before), 0, id)
          state.pinned = order
        })
      }
      sessionVisible(sessionId) {
        if (!workbenchPreference.getSnapshot()) return true
        const owner = this.state.sessionBindings[sessionId]
        return this.state.active ? owner === this.state.active : !owner
      }
      setNote(id, value) { return this.commit((state) => { state.notes[id] = value }) }
      editNote(id, value) {
        this.draftNotes.set(id, value)
        clearTimeout(this.noteTimers.get(id))
        this.noteTimers.set(id, setTimeout(() => { this.noteTimers.delete(id); this.run(this.saveNote(id)) }, 450))
        this.publish()
      }
      async saveNote(id) {
        if (!this.draftNotes.has(id)) return
        const value = this.draftNotes.get(id)
        await this.setNote(id, value)
        if (this.draftNotes.get(id) === value) this.draftNotes.delete(id)
        this.publish()
      }
      workspaceFor(sessionId) {
        return this.ctx.workspaces.list.getSnapshot().items.find((item) => item.sessionIds.includes(sessionId))
      }
      workspaceVisible(workspaceId, owner = this.state.active) {
        return !workbenchPreference.getSnapshot() || !owner
          || !(this.state.hiddenWorkspaces?.[owner] || []).includes(workspaceId)
      }
      subscribeWorkspaceVisibility(listener) {
        const signature = () => JSON.stringify([
          workbenchPreference.getSnapshot(), this.state.active,
          this.state.hiddenWorkspaces?.[this.state.active] || []
        ])
        let previous = signature()
        return this.subscribe(() => {
          const current = signature()
          if (current === previous) return
          previous = current
          listener()
        })
      }
      visibleWorkspaces(owner = this.state.active) {
        return this.ctx.workspaces.list.getSnapshot().items.filter((item) => this.workspaceVisible(item.workspaceId, owner))
      }
      async hideWorkspace(workspaceId) {
        const owner = this.state.active
        if (!workbenchPreference.getSnapshot() || !owner) return false
        if (!this.ready || this.blocked || this.disposed || !this.state.added.includes(owner)) throw new Error('工作台更改尚未保存，请先重新加载。')
        if (!this.ctx.workspaces.list.getSnapshot().items.some((item) => item.workspaceId === workspaceId)) throw new Error('工作区当前不可用。')
        if (!this.workspaceVisible(workspaceId, owner)) return true
        await this.commit((state) => {
          const hidden = state.hiddenWorkspaces[owner] || []
          state.hiddenWorkspaces[owner] = [...hidden, workspaceId]
        })
        return true
      }
      async showWorkspace(workspaceId, owner) {
        if (this.workspaceVisible(workspaceId, owner)) return
        await this.commit((state) => {
          state.hiddenWorkspaces[owner] = (state.hiddenWorkspaces[owner] || []).filter((id) => id !== workspaceId)
          if (!state.hiddenWorkspaces[owner].length) delete state.hiddenWorkspaces[owner]
        })
      }
      rememberNativeSession(sessionId) {
        if (!sessionId || this.state.sessionBindings[sessionId]) return
        const workspace = this.workspaceFor(sessionId)
        if (!workspace) return
        this.nativeLocation = { sessionId, workspaceId: workspace.workspaceId }
        try { window.localStorage?.setItem(NATIVE_LOCATION, JSON.stringify(this.nativeLocation)) } catch {}
      }
      defaultWorkspace(owner = this.state.active) {
        const current = this.currentSession()
        const selected = this.workspaceFor(current)
        return selected && this.workspaceVisible(selected.workspaceId, owner) ? selected : this.visibleWorkspaces(owner)[0]
      }
      routeWorkspaceSession(sessionId, context) {
        // Host callbacks can outlive a plugin reload; never read an inactive context.
        if (this.disposed) return false
        const active = this.state.active
        const workspace = context?.workspaceId
          ? this.ctx.workspaces.list.getSnapshot().items.find((item) => item.workspaceId === context.workspaceId)
          : this.workspaceFor(sessionId)
        if (!workbenchPreference.getSnapshot() || !this.ready || this.blocked || this.disposed || !active || !workspace || !this.workspaceVisible(workspace.workspaceId, active) || !this.state.added.includes(active) || !this.catalog.has(active) || this.activationFor(this.catalog.get(active)) === 'off') return false
        // A native workspace switch names whichever blank session the host
        // would normally open. While a workbench is active we intentionally do
        // not adopt that ordinary or differently-owned session: create a fresh
        // session in the chosen workspace and bind it before showing it.
        this.run(this.openWorkbenchWorkspaceSession(workspace.workspaceId, active, context?.created ? sessionId : null))
        return true
      }
      async openWorkbenchWorkspaceSession(workspaceId, active, createdSessionId) {
        const ticket = ++this.navigation
        const signal = this.ctx.layout.beginNavigation()
        const workspaces = this.ctx.workspaces.list.getSnapshot()
        const workspace = workspaces.items.find((item) => item.workspaceId === workspaceId)
        if (!workspace || !this.workspaceVisible(workspaceId, active)) throw new Error('工作区当前不可用。')
        const result = createdSessionId
          ? { sessionId: createdSessionId, bound: await this.bindOwnedSession(active, createdSessionId, ticket, signal) }
          : await this.createOwnedSession(active, workspaceId, ticket, signal)
        const { sessionId, bound } = result
        if (!bound || this.disposed || signal.aborted || ticket !== this.navigation || this.state.active !== active) return sessionId
        this.suppressSelection = true
        try { this.showSession(sessionId); this.ctx.layout.selectPanel(null) }
        finally { this.suppressSelection = false }
        return sessionId
      }
      ownedSessionCurrent(owner, ticket, signal) {
        return !this.disposed && !signal.aborted && ticket === this.navigation && this.state.active === owner
          && this.state.added.includes(owner) && this.catalog.has(owner)
      }
      async bindOwnedSession(owner, sessionId, ticket, signal) {
        if (!this.ownedSessionCurrent(owner, ticket, signal)) return false
        let bound = false
        await this.commit((state) => {
          if (state.active !== owner || !state.added.includes(owner) || !this.catalog.has(owner)) return
          if (state.sessionBindings[sessionId] && state.sessionBindings[sessionId] !== owner) throw new Error('不能改变已有会话的工作台归属。')
          state.sessionBindings[sessionId] = owner
          state.recentSessions[owner] = sessionId
          bound = true
        })
        return bound
      }
      installationDirectoryRefusal(error) {
        return error?.rpcError?.code === 'workspace/installation-directory' || error?.code === 'workspace/installation-directory'
      }
      async createWorkspace(path) {
        try {
          return await this.ctx.workspaces.create({ path })
        } catch (error) {
          if (!this.installationDirectoryRefusal(error)) throw error
          const accepted = typeof window.confirm === 'function' && window.confirm(both(
            '所选文件夹位于 DSH 安装目录内。更新 DSH 时会替换整个安装目录，保存在其中的文件可能会丢失。仍要添加吗？',
            'The selected folder is inside the DSH installation directory. Updating DSH replaces the whole installation directory, and files saved there may be lost. Add anyway?'
          ))
          if (!accepted) throw new Error(both('已取消添加安装目录内的文件夹。', 'The folder inside the installation directory was not added.'))
          return await this.ctx.workspaces.create({ path, acceptInstallationDirectory: true })
        }
      }
      async createOwnedSession(owner, workspaceId, ticket, signal) {
        const pending = { owner, workspaceId, sessionId: null }
        this.pendingSessionOwners.add(pending)
        let sessionId
        let bound = false
        try {
          sessionId = await this.ctx.sessions.create({ workspaceId })
          pending.sessionId = sessionId
          bound = await this.bindOwnedSession(owner, sessionId, ticket, signal)
          return { sessionId, bound }
        } finally {
          this.pendingSessionOwners.delete(pending)
          if (this.pendingSessionOwners.size === 0) {
            const deferred = this.selectionDeferred
            this.selectionDeferred = false
            if (deferred || pending.sessionId === this.currentSession()) this.selectionChanged()
          }
        }
      }
      // Providers keep their own project/profile flows; Desktop owns session identity.
      ensureSession({ folder, sessionId: savedSessionId } = {}) {
        const source = this.sourcePackage()
        const provider = this.providers.get(source)
        const id = this.identityForSource(source, provider?.repository, provider?.id)
        if (!this.ready || this.blocked || this.disposed || this.state.active !== id || !this.state.added.includes(id) || !this.catalog.has(id)) return Promise.reject(new Error('请先打开可用的工作台。'))
        const key = JSON.stringify([id, folder, savedSessionId || null])
        if (this.sessionRequests.has(key)) return this.sessionRequests.get(key)
        const ticket = ++this.navigation
        const signal = this.ctx.layout.beginNavigation()
        const request = (async () => {
          await this.ctx.sessions.refresh()
          if (this.disposed || !this.state.added.includes(id) || !this.catalog.has(id)) throw new Error('工作台已移除或不可用。')
          let sessionId = savedSessionId && this.ctx.sessions.list.getSnapshot().byId[savedSessionId] ? savedSessionId : null
          let created = false
          if (sessionId) {
            const owner = this.state.sessionBindings[sessionId]
            if (owner && owner !== id) throw new Error('此会话已属于另一个工作台，不能重新绑定。')
          } else {
            if (typeof folder !== 'string' || !folder.trim()) throw new Error('创建会话需要业务项目文件夹。')
            const workspace = await this.createWorkspace(folder)
            if (this.disposed || !this.state.added.includes(id) || !this.catalog.has(id)) throw new Error('工作台已移除或不可用。')
            await this.showWorkspace(workspace.workspaceId, id)
            const result = await this.createOwnedSession(id, workspace.workspaceId, ticket, signal)
            sessionId = result.sessionId
            if (!result.bound) return sessionId
            created = true
          }
          if (this.disposed || !this.state.added.includes(id) || !this.catalog.has(id)) throw new Error('工作台已移除或不可用。')
          if (!created) await this.commit((state) => {
            if (state.sessionBindings[sessionId] && state.sessionBindings[sessionId] !== id) throw new Error('不能改变已有会话的工作台归属。')
            state.sessionBindings[sessionId] = id
            state.recentSessions[id] = sessionId
          })
          if (!this.disposed && !signal.aborted && ticket === this.navigation && this.state.active === id) {
            this.suppressSelection = true
            try { this.showSession(sessionId); this.ctx.layout.selectPanel(null) }
            finally { this.suppressSelection = false }
          }
          return sessionId
        })().finally(() => { this.sessionRequests.delete(key) })
        this.sessionRequests.set(key, request)
        return request
      }
      newWorkspaceSession() {
        if (this.workspaceCreation) return this.workspaceCreation
        if (!workbenchPreference.getSnapshot()) return Promise.reject(new Error('工作台功能已关闭。'))
        const id = this.state.active
        if (!id || !this.catalog.has(id)) return Promise.reject(new Error('请先打开工作台。'))
        const ticket = ++this.navigation
        const signal = this.ctx.layout.beginNavigation()
        const current = () => !this.disposed && !signal.aborted && ticket === this.navigation && this.state.active === id && this.state.added.includes(id) && this.catalog.has(id)
        this.workspaceCreation = (async () => {
          const path = await this.ctx.uiWorkspace.pickDirectory()
          if (!path || !current()) return
          const workspace = await this.createWorkspace(path)
          if (!current()) return
          await this.showWorkspace(workspace.workspaceId, id)
          if (!current()) return
          return this.newSession(workspace.workspaceId)
        })().finally(() => { this.workspaceCreation = null })
        return this.workspaceCreation
      }
      async newSession(workspaceId) {
        if (!workbenchPreference.getSnapshot()) throw new Error('工作台功能已关闭。')
        const id = this.state.active
        if (!id || !this.catalog.has(id)) throw new Error('请先打开工作台。')
        const workspace = workspaceId || this.defaultWorkspace()?.workspaceId
        if (!workspace) return this.newWorkspaceSession()
        if (!this.workspaceVisible(workspace, id)) throw new Error('此工作区已从当前工作台移除。请重新添加该文件夹。')
        const ticket = ++this.navigation
        const signal = this.ctx.layout.beginNavigation()
        const { sessionId, bound } = await this.createOwnedSession(id, workspace, ticket, signal)
        if (!bound || this.disposed || signal.aborted || ticket !== this.navigation || this.state.active !== id) return sessionId
        this.suppressSelection = true
        try { this.showSession(sessionId); this.ctx.layout.selectPanel(null) }
        finally { this.suppressSelection = false }
        return sessionId
      }
      selectionChanged() {
        if (!this.ready || this.suppressSelection || this.disposed) return
        if (this.pendingSessionOwners.size > 0) { this.selectionDeferred = true; return }
        const current = this.currentSession()
        if (current === this.lastSession) return
        this.lastSession = current
        if (current) this.setMarketOpen(false)
        ++this.navigation
        const owner = workbenchPreference.getSnapshot() && current && this.state.sessionBindings[current]
        if (!owner) this.rememberNativeSession(current)
        // Native workspace/session navigation invalidates pending workbench
        // navigation. A bound session activates its available owner; every
        // ordinary or unavailable-owner session leaves workbench mode.
        const active = owner && this.state.added.includes(owner) && this.catalog.has(owner) && this.activationFor(this.catalog.get(owner)) !== 'off' ? owner : null
        if (!active && this.state.active === null) return
        this.run(this.commit((state) => {
          state.active = active
          if (active) {
            state.recentSessions[active] = current
            if (!state.pinned.includes(active)) state.pinned.push(active)
          }
        }))
      }
      dispose() {
        this.workbenchCreationController?.abort()
        for (const timer of this.noteTimers.values()) clearTimeout(timer)
        for (const id of this.draftNotes.keys()) this.run(this.saveNote(id))
        this.registrationFailures.clear()
        this.disposed = true; ++this.navigation; this.listeners.clear()
      }
    }

    const css = `
      .dshRestartNotice {
        position:fixed; right:20px; bottom:20px; z-index:1000; pointer-events:auto;
        width:max-content; max-width:min(520px, calc(100vw - 40px)); max-height:calc(100vh - 48px);
        overflow:auto; overflow-wrap:anywhere; box-sizing:border-box; padding:12px 44px 12px 14px;
        border:1px solid var(--dsw-alias-border-l2); border-radius:16px;
        background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary);
        box-shadow:0 8px 24px rgba(0,0,0,.12);
        font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
        font-size:13px; line-height:20px; text-align:left; white-space:normal;
      }
      /* Version updates and workbench notifications share the lower-right corner. */
      html:has([data-dsh-update-corner-visible][data-update-phase="downloading"]) .dshRestartNotice,
      html:has([data-dsh-update-corner-visible][data-update-phase="downloaded"]) .dshRestartNotice { display:none; }
      .dshRestartDialog .dshRestartDetails { max-height:55vh; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; }
      .dshRestartDialog h2 { margin:0; font-size:18px; line-height:26px; }
      .dshRestartDialog button:focus-visible { outline:2px solid var(--dsw-alias-label-primary); outline-offset:3px; }
      .dshRestartRow { display:flex; gap:12px; align-items:center; }
      .dshRestartIcon {
        display:grid; place-items:center; flex:none; width:36px; height:36px;
        box-sizing:border-box; border:1px solid var(--dsw-alias-border-l2);
        border-radius:50%; background:var(--dsw-alias-bg-layer-2);
      }
      .dshRestartBody { min-width:0; flex:1; }
      .dshRestartTitle { margin:0; font-size:14px; line-height:20px; font-weight:600; }
      .dshRestartDescription { margin:2px 0 0; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }
      .dshRestartActions { display:flex; align-items:center; gap:8px; flex:none; }
      .dshRestartNotice button {
        appearance:none; border:0; border-radius:6px; font:inherit; cursor:pointer;
        white-space:nowrap; min-height:32px;
      }
      .dshRestartNotice .dshRestartPrimary {
        padding:6px 12px; font-weight:500;
        background:var(--dsw-alias-button-primary-fill); color:var(--dsw-alias-label-primary-foreground);
      }
      .dshRestartNotice .dshRestartPrimary:hover:not(:disabled) { background:var(--dsw-alias-button-primary-hover); }
      .dshRestartNotice .dshRestartToggle {
        padding:6px 8px; color:var(--dsw-alias-label-secondary); background:transparent;
      }
      .dshRestartNotice .dshRestartToggle:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); }
      /* Same corner glyph as the update and about dialogs. The label stays on aria-label. */
      .dshWbOperationNotice { padding-right:44px; }
      .dshRestartNotice .dshRestartClose {
        position:absolute; top:8px; right:8px; z-index:1; display:grid; place-items:center;
        width:28px; height:28px; min-height:28px; padding:0; background:transparent;
        color:var(--dsw-alias-label-secondary); font-size:18px; line-height:1;
      }
      .dshRestartNotice .dshRestartClose:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); }
      .dshRestartNotice button:focus-visible { outline:2px solid var(--dsw-alias-label-primary); outline-offset:3px; }
      .dshRestartNotice button:disabled { opacity:.55; cursor:default; }
      .dshRestartDetails { margin-top:12px; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }
      .dshRestartDetails ul { margin:0; padding-left:20px; }
      .dshRestartDetails p { margin:8px 0 0; white-space:pre-wrap; overflow-wrap:anywhere; }
      .dshRestartDiagnostic { padding:8px 0; border-top:1px solid var(--dsw-alias-border-l2); }
      .dshRestartDiagnostic strong { color:var(--dsw-alias-label-primary); }
      .dshRestartDetails { max-height:240px; overflow:auto; }
      .dshRestartError { margin:12px 0 0; color:var(--dsw-alias-state-error-primary); }
      @media (max-width:480px) {
        .dshRestartRow { flex-wrap:wrap; }
        .dshRestartBody { flex-basis:calc(100% - 48px); }
        .dshRestartActions { margin-left:auto; flex-wrap:wrap; justify-content:flex-end; max-width:100%; }
      }
      html[data-dsh-workbench-active] [data-dsh-sidebar-new-session]{display:none!important}
      .dshWb{font-family:inherit;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);box-sizing:border-box}
      /* Only style controls owned by the Workbench UI. The native conversation
         is mounted inside .dshWbFrame and must keep its own composer styles.
         Keep reset specificity below component colors, including disabled states. */
      :where(.dshWbMarket,.dshWbSidebarSwitcher,.dshWbInit,.dshWbNotice) :where(button,input,select,textarea):not([data-dsh-wb-primitive]){font-family:inherit;font-size:13px;line-height:20px;color:inherit;box-sizing:border-box}
      :is(.dshWbMarket,.dshWbSidebarSwitcher,.dshWbInit,.dshWbNotice) button:not([data-dsh-wb-primitive]){cursor:pointer;transition:none}
      :where(.dshWbMarket,.dshWbSidebarSwitcher,.dshWbInit,.dshWbNotice) :where(button):not([data-dsh-wb-primitive]):disabled{opacity:1;cursor:default;color:var(--dsw-alias-label-secondary)}
      :is(.dshWbMarket,.dshWbSidebarSwitcher,.dshWbInit,.dshWbNotice) :is(button,input,select,textarea):not([data-dsh-wb-primitive]):focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px}
      .dshWbBtn{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);border-radius:6px;padding:5px 10px;white-space:nowrap}
      a.dshWbBtn{display:inline-flex;align-items:center;text-decoration:none;color:inherit}
      .dshWbStatusForm{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px;margin-top:12px}.dshWbStatusForm label{display:flex;flex-direction:column;gap:4px;flex:1 1 240px;min-width:0;font-size:13px}.dshWbStatusForm input{min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:5px 8px;background:var(--dsw-alias-bg-layer-1);color:inherit}.dshWbStatusResult{flex-basis:100%;font-size:13px;line-height:1.6}
      .dshWb .dshWbBtn:not(.dshWbPrimary):not([role=tab]):hover:not(:disabled),.dshWb .dshWbBtn:not(.dshWbPrimary):not([role=tab]):active:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
      .dshWb .dshWbPrimary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);border-color:transparent}
      .dshWb .dshWbPrimary:hover:not(:disabled),.dshWb .dshWbPrimary:active:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-fill));color:var(--dsw-alias-label-primary-foreground)}
      .dshWb .dshWbPrimary:disabled{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
      .dshWbMuted{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.65}
      .dshWbActions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .dshWbSetting{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
      .dshWbSettingText{display:flex;flex-direction:column;gap:4px;min-width:0}.dshWbSetting strong{font-size:14px;line-height:20px;font-weight:600}.dshWbSetting small{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
      .dshWbSessionIcon{width:16px;height:20px;display:inline-flex;align-items:center;justify-content:center;flex:none;color:var(--dsw-alias-label-tertiary)}
      .dshWbMarket{position:relative;container-type:inline-size;container-name:workbench-market;overflow:auto;height:100%;width:100%;min-width:0;padding:0 0 52px;max-width:none;margin:0;--dsh-wb-page-gutter:32px;scrollbar-color:var(--dsw-alias-border-l2) transparent;scrollbar-width:thin}
      .dshWbMarket>:not(.dshWbMarketHeader){width:calc(100% - 2 * var(--dsh-wb-page-gutter));max-width:1376px;margin-left:auto;margin-right:auto}
      .dshWbMarket::selection,.dshWbMarket *::selection{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary-foreground)}
      .dshWbMarketHeader{position:relative;display:flex;align-items:flex-start;justify-content:space-between;gap:24px;margin:0;padding:var(--dsh-page-title-top-spacing,56px) max(var(--dsh-wb-page-gutter),calc((100% - 1376px)/2)) 24px}
      html[data-platform=darwin] .dshWbMarketHeader{-webkit-app-region:drag}
      .dshWbMarketHeaderText{flex:1;min-width:0;max-width:70ch}.dshWbMarket h1{font-size:28px;line-height:36px;letter-spacing:-.025em;font-weight:650;margin:0 0 7px;text-wrap:balance}.dshWbMarketHeader p{margin:0}
      .dshWbMarketHeaderActions{display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-wrap:wrap}
      /* The header owns its surrounding whitespace so the whole band is draggable.
         The collapsed caption controls keep their own no-drag corner. */
      html[data-platform=darwin] [data-sidebar-collapsed] .dshWbMarketHeader{padding-top:max(var(--dsh-page-title-top-spacing,56px),var(--dsh-frame-top-clearance,48px))}
      html[data-platform=darwin] [data-sidebar-collapsed] .dshWbMarketHeader::before{content:'';position:absolute;top:0;left:0;width:var(--dsh-frame-leading-clearance,160px);height:var(--dsh-frame-top-clearance,48px);-webkit-app-region:no-drag}
      html[data-platform=darwin] .dshWbMarketModalOpen .dshWbMarketHeader{-webkit-app-region:no-drag}
      .dshWbMarketHeader :is(button,a,input,select,textarea){-webkit-app-region:no-drag}
      .dshWbMarket .dshWbRefresh{display:grid;place-items:center;width:30px;height:30px;min-width:30px;min-height:30px;max-width:30px;max-height:30px;padding:0;flex:none;border-radius:50%;corner-shape:round}.dshWbRefresh::before,.dshWbRefresh::after{corner-shape:round}.dshWbRefreshHint,.dshWbControlHint{position:relative;display:inline-flex;flex:none}.dshWbControlTooltip{display:none;position:absolute;top:calc(100% + 8px);left:50%;transform:translateX(-50%);z-index:5;padding:5px 8px;border-radius:5px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary-foreground);font-size:12px;line-height:18px;white-space:nowrap;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,.12)}.dshWbRefreshHint:hover .dshWbControlTooltip,.dshWbRefreshHint:focus-within .dshWbControlTooltip,.dshWbControlHint:hover .dshWbControlTooltip,.dshWbControlHint:focus-within .dshWbControlTooltip,.dshWbMediaOpen:hover~.dshWbControlTooltip,.dshWbMediaOpen:focus-visible~.dshWbControlTooltip{display:block}.dshWbControlTooltip::after{content:"";position:absolute;left:50%;top:-4px;width:8px;height:8px;transform:translateX(-50%) rotate(45deg);background:inherit;border-radius:0}.dshWbCardControls .dshWbControlTooltip,.dshWbSwitchHint .dshWbControlTooltip{top:auto;bottom:calc(100% + 8px)}.dshWbCardControls .dshWbControlTooltip::after,.dshWbSwitchHint .dshWbControlTooltip::after,.dshWbMedia>.dshWbControlTooltip::after{top:auto;bottom:-4px}.dshWbMedia>.dshWbControlTooltip{top:auto;bottom:44px;left:auto;right:0;transform:none}.dshWbMedia>.dshWbControlTooltip::after{left:auto;right:20px;transform:rotate(45deg)}.dshWbCard:has(.dshWbControlHint:hover),.dshWbCard:has(.dshWbControlHint:focus-within),.dshWbCard:has(.dshWbMediaOpen:hover),.dshWbCard:has(.dshWbMediaOpen:focus-visible){z-index:4}.dshWbRefresh[aria-busy=true] svg{animation:dshWbSpin .8s linear infinite}.dshWbRetry[aria-busy=true] svg,.dshWbUpdate[aria-busy=true] svg{animation:dshWbSpin .8s linear infinite}@keyframes dshWbSpin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.dshWbRefresh[aria-busy=true] svg,.dshWbRetry[aria-busy=true] svg,.dshWbUpdate[aria-busy=true] svg{animation:none}}
      .dshWbCheckUpdates{display:inline-flex;align-items:center;gap:6px;width:auto;padding:5px 10px}
      .dshWbCreate{flex:none}
      .dshWbToolbar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;margin:0 0 20px;padding-top:20px}
      .dshWbTabs{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
      .dshWbTabs [role=tablist]{display:flex;gap:4px;min-width:0;max-width:100%;overflow-x:auto;scrollbar-width:none}.dshWbTabs [role=tablist]::-webkit-scrollbar{display:none}
      .dshWbTabs [role=tab]{border:0;border-radius:999px;corner-shape:round;background:transparent;padding:5px 14px;margin-right:4px;color:var(--dsw-alias-label-secondary);position:relative}
      .dshWbTabs [role=tab]::before,.dshWbTabs [role=tab]::after{corner-shape:round}
      .dshWbTabs [aria-selected=true]{color:var(--dsw-alias-label-primary);font-weight:600;background:color-mix(in srgb,var(--dsw-alias-bg-module-platform),var(--dsw-alias-label-primary) 8%)}

      .dshWbTabs [role=tab][aria-selected=false]:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
      .dshWbBrowseTools{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
      .dshWbSearch{position:relative;min-width:220px;max-width:480px;flex:1}.dshWbSearch svg{position:absolute;left:11px;top:50%;transform:translateY(-50%);color:var(--dsw-alias-label-secondary);pointer-events:none}
      .dshWbSearch input{display:block;width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:7px 11px 7px 34px;background:var(--dsw-alias-bg-layer-1)}
      .dshWbCategories{display:flex;align-items:center;gap:6px;overflow:auto;padding:2px;scrollbar-width:none}.dshWbCategories::-webkit-scrollbar{display:none}
      .dshWbSort{display:flex;align-items:center;gap:8px;margin-left:0;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:12px}
      .dshWbSort select{min-width:110px;max-width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:7px 9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer}
      .dshWb .dshWbCategoryFilter{border:0;background:transparent;border-radius:999px;padding:5px 10px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
      .dshWb .dshWbCategoryFilter:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}.dshWb .dshWbCategoryFilter[aria-pressed=true]{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary-foreground)}
      .dshWbSubmit{margin:0;padding:24px;border:1px solid var(--dsw-alias-border-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-1)}
      .dshWbStepNum{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-1);font-size:13px;font-weight:700;margin-bottom:10px;flex-shrink:0}
      .dshWbSteps{display:grid;grid-template-columns:1fr;gap:12px;margin:0 0 24px}
      .dshWbStep{min-width:0;padding:18px 20px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-module-platform)}
      .dshWbStep strong{display:block;margin-bottom:6px;font-size:15px;line-height:22px}.dshWbStep p{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px}.dshWbStep a{color:var(--dsw-alias-label-primary)}
      .dshWbStepActions{display:flex;align-items:center;gap:14px;margin-top:14px;flex-wrap:wrap}
      .dshWbStepLink{background:none;border:0;padding:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
      .dshWbStep .dshWbPrompt{margin-top:12px;min-height:150px}
      .dshWbSubmitCategory{display:flex;flex-wrap:wrap;gap:8px 16px;margin:10px 0 2px}
      .dshWbSubmitCategory label{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
      .dshWbSubmitCategory select,.dshWbSubmitCategory input{height:28px;min-width:0;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit}
      .dshWbSubmitOutcome{margin-top:14px!important;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l2);font-size:13px}
      .dshWbPrompt{display:block;width:100%;min-height:160px;resize:vertical;margin:0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-module-platform);font-family:ui-monospace,SFMono-Regular,Menlo,monospace!important;font-size:11px!important;line-height:18px!important}
      .dshWbGrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;align-items:start}
      .dshWbCard{position:relative;height:360px;box-sizing:border-box;container:workbench-card / inline-size;min-width:0;border:0;border-radius:14px;display:flex;flex-direction:column;background:var(--dsw-alias-bg-module-platform);overflow:visible;transition:background .16s ease-out}
      .dshWbCard:hover,.dshWbCard:focus-within{background:color-mix(in srgb,var(--dsw-alias-bg-module-platform),var(--dsw-alias-label-primary) 5%)}
      .dshWbCard:has(.dshWbFailureHint:hover),.dshWbCard:has(.dshWbFailureHint:focus-within){overflow:visible;z-index:3}
      .dshWbCardBody{display:flex;flex-direction:column;gap:8px;padding:16px;min-height:0;flex:1 1 0;box-sizing:border-box;min-width:0}.dshWbCardTitle{display:flex;align-items:center;gap:8px;min-width:0;height:26px;flex:0 0 26px}.dshWbCardTitle h2{flex:1;min-width:0;white-space:nowrap;overflow:hidden}.dshWbCardTitle .dshWbTitleLink{min-width:0;overflow:hidden;white-space:nowrap}
      .dshWbCard h2{overflow-wrap:anywhere;display:flex;align-items:center;gap:7px;min-width:0;font-size:18px;line-height:26px;letter-spacing:-.018em;font-weight:650;margin:0}.dshWbCard p{overflow-wrap:anywhere;margin:0;font-size:14px;line-height:22px}.dshWbCardDescription{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;height:66px;min-height:66px;max-height:66px}
      .dshWbCard .dshWbActions{margin-top:auto;flex-shrink:0;min-height:36px;gap:8px;padding-top:8px;align-items:center;justify-content:flex-end;flex-wrap:nowrap}.dshWbCardVersionActions{display:flex;align-items:center;gap:8px;min-width:0;margin-right:auto;flex:1 1 0;flex-wrap:nowrap}.dshWbCardControls{display:flex;align-items:center;gap:8px;margin-left:auto;min-width:0;flex-shrink:0}.dshWbCardVersion{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:nowrap;font-variant-numeric:tabular-nums}.dshWbCardIcon{display:grid;place-items:center;width:20px;height:20px;flex-shrink:0;color:var(--dsw-alias-label-secondary)}.dshWbGlyph{display:inline-grid;place-items:center;line-height:1;flex-shrink:0}.dshWbMonogram{box-sizing:border-box;border:1.3px solid currentColor;border-radius:4px;font-weight:600}.dshWbCard .dshWbBtn{font-size:12px;line-height:18px;padding:6px 11px}.dshWbInstalled{display:inline-flex;align-items:center;min-height:32px;padding:6px 11px;box-sizing:border-box;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}.dshWbInstallFailed{color:var(--dsw-alias-state-error-primary)}.dshWbFailureHint{position:static;display:inline-flex;flex:none;align-items:center;gap:2px;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;white-space:nowrap;cursor:help}.dshWbFailureIcon{display:inline-grid;place-items:center;width:24px;height:24px;flex:0 0 24px;color:var(--dsw-alias-state-error-primary)}.dshWbFailureTooltip{display:none;position:absolute;z-index:4;bottom:56px;left:16px;right:16px;width:auto;max-width:none;max-height:140px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 8px 24px rgba(0,0,0,.14);font-size:12px;line-height:18px}.dshWbFailureHint:hover .dshWbFailureTooltip,.dshWbFailureHint:focus-within .dshWbFailureTooltip{display:block}.dshWbRetry{display:inline-grid;flex:0 0 28px;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary)}.dshWbRetry:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}.dshWbRunSwitch{position:relative;width:38px;height:22px;flex:0 0 38px;padding:0;border:0;border-radius:999px;background:var(--dsw-alias-border-l2);transition:background .15s}.dshWbRunSwitch[aria-checked=true]{background:var(--dsw-alias-label-primary)}.dshWbRunSwitch::after{content:'';position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-bg-layer-1);transition:transform .15s}.dshWbRunSwitch[aria-checked=true]::after{transform:translateX(16px)}
      .dshWbCategory{margin-left:auto;font-size:11px;line-height:18px;color:var(--dsw-alias-label-secondary);background:transparent;padding:0;white-space:nowrap}
      .dshWbFailureIcon:focus-visible{outline:2px solid var(--dsw-alias-state-error-primary);outline-offset:2px;border-radius:4px}
      .dshWbMedia{position:relative;aspect-ratio:3/1;max-height:120px;flex-shrink:0;margin:16px 16px 0;border-radius:6px;background:var(--dsw-alias-bg-module-platform);overflow:visible}
      .dshWbMediaOpen{overflow:hidden;border-radius:6px;display:block;position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;background:transparent;cursor:pointer}.dshWbMediaOpen:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:-3px;z-index:1}.dshWbMediaZoom{opacity:0;transition:opacity .16s;position:absolute;right:12px;bottom:10px;display:grid;place-items:center;width:28px;height:28px;border-radius:6px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary-foreground)}.dshWbMediaOpen:hover .dshWbMediaZoom,.dshWbMediaOpen:focus-visible .dshWbMediaZoom{opacity:1}
      .dshWbPreview{position:absolute;inset:0;display:grid;grid-template-rows:22px 1fr;background:var(--dsw-alias-bg-module-platform);overflow:hidden;color:var(--dsw-alias-label-secondary)}
      .dshWbPreviewBar{display:flex;align-items:center;gap:4px;padding:0 9px;border-bottom:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}.dshWbPreviewDot{width:4px;height:4px;border-radius:50%;background:var(--dsw-alias-border-l2)}
      .dshWbPreviewCanvas{display:grid;min-height:0}.dshWbPreviewPane{padding:13px;min-width:0;font-size:10px;line-height:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.dshWbPreviewPane+.dshWbPreviewPane{border-left:1px solid var(--dsw-alias-border-l2)}
      .dshWbPreviewPane i{height:4px;background:var(--dsw-alias-border-l2);display:block;border-radius:2px;margin-top:9px;width:78%}.dshWbPreviewPane i:last-child{width:48%}.dshWbPreviewPane em{display:block;width:28px;height:28px;border-radius:7px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);margin-bottom:12px}
      .dshWbCardScreenshot{display:block;width:100%;height:100%;object-fit:cover;background:var(--dsw-alias-bg-module-platform)}
      .dshWbCard .dshWbFavorite,.dshWbCard .dshWbRoundButton{position:relative;display:inline-grid;place-items:center;width:30px;height:30px;min-width:30px;min-height:30px;max-width:30px;max-height:30px;flex:0 0 30px;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:50%;corner-shape:round;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);text-decoration:none}
      .dshWbCard :is(.dshWbFavorite,.dshWbRoundButton)::before,.dshWbCard :is(.dshWbFavorite,.dshWbRoundButton)::after{corner-shape:round}
      .dshWbFavorite:hover:not(:disabled),.dshWbRoundButton:hover{border-color:var(--dsw-alias-label-secondary);color:var(--dsw-alias-label-primary)}.dshWbFavorite[aria-pressed=true]{color:var(--dsw-alias-label-primary)}.dshWbFavorite[aria-pressed=true] svg{fill:currentColor}
      .dshWbMarket .dshWbUninstall{display:inline-flex;align-items:center;justify-content:center;min-height:30px;flex:none;padding:4px 12px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}.dshWbUninstall:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}.dshWbUninstall:disabled{cursor:not-allowed}.dshWbUninstallReason{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
      .dshWbUpdate{display:inline-flex;flex:none;align-items:center;gap:4px;min-width:0;min-height:28px;padding:3px 7px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;white-space:nowrap}.dshWbUpdate svg{flex:none}.dshWbUpdateText{min-width:0;overflow:hidden;text-overflow:ellipsis}.dshWbUpdate:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}.dshWbUpdate:disabled{opacity:1}
      .dshWbTitleLink{display:inline-flex;align-items:center;gap:7px;color:inherit;text-decoration:none;border-bottom:1px solid transparent}a.dshWbTitleLink:hover{border-bottom-color:currentColor}.dshWbTitleLink:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px;border-radius:3px}.dshWbTitleText{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dshWbAvatar{width:18px;height:18px;flex:0 0 auto;border-radius:50%;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform)}
      .dshWbMeta{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:10px 0;border-top:1px solid var(--dsw-alias-border-l2);border-bottom:1px solid var(--dsw-alias-border-l2);font-variant-numeric:tabular-nums;min-width:0}
      .dshWbMetaItem{display:flex;align-items:center;gap:5px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;min-width:0}.dshWbMetaItem svg{flex:0 0 auto}.dshWbMetaItem b{font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary)}.dshWbMetaItem small{font-size:10px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:nowrap}.dshWbAuthor b{font-size:12px}.dshWbMetaItem:not(:first-child) small{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
      .dshWbCard .dshWbMeta{padding:0;border:0;gap:12px}.dshWbCard .dshWbMetaItem{font-size:12px}.dshWbCard .dshWbAvatar{width:20px;height:20px}.dshWbCard .dshWbAuthor b{font-size:13px}.dshWbCard .dshWbMetaItem small{font-size:11px}
      .dshWbVersion{font-size:10px;color:var(--dsw-alias-label-secondary);white-space:nowrap}.dshWbPending{font-weight:600;color:var(--dsw-alias-label-primary)}
      .dshWbEmpty{grid-column:1/-1;display:flex;min-height:240px;align-items:center;justify-content:center;text-align:center;padding:32px;border:1px dashed var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-module-platform)}.dshWbEmpty strong{display:block;font-size:15px;margin-bottom:5px}.dshWbEmpty p{margin:0}
      .dshWbMoreContainer{display:flex;flex-direction:column;align-items:center;gap:8px;padding:24px 0 8px;margin:0 auto;width:100%}.dshWbMore{min-width:140px;height:36px;font-size:13px;font-weight:550;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);cursor:pointer;transition:background .15s}.dshWbMore:hover{background:var(--dsw-alias-bg-layer-2)}.dshWbMoreCount{margin:0;font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:18px}
      .dshWbDetail{padding:16px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;margin-bottom:16px;background:var(--dsw-alias-bg-layer-1)}
      .dshWbDetail h2{font-size:16px;line-height:24px;margin:0 auto 0 0}.dshWbDetail p{font-size:13px;line-height:21px;margin:10px 0 0}
      .dshWbCarousel{position:relative;margin:0 -4px;border-radius:10px;overflow:hidden;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2)}
      .dshWbCarouselTrack{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;overscroll-behavior-x:contain}.dshWbCarouselTrack::-webkit-scrollbar{display:none}
      .dshWbCarouselSlide{flex:0 0 100%;scroll-snap-align:start;display:block;padding:0;border:0;background:none;cursor:zoom-in;aspect-ratio:16/10}.dshWbCarouselSlide img{display:block;width:100%;height:100%;object-fit:contain}
      .dshWbCarouselSlide:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:-2px}
      .dshWbCarouselNav{position:absolute;top:50%;display:grid;place-items:center;width:34px;height:34px;margin-top:-17px;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:50%;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 4px 14px rgba(0,0,0,.12);opacity:0;transition:opacity .16s}
      .dshWbCarouselNav[data-side=prev]{left:12px}.dshWbCarouselNav[data-side=next]{right:12px}.dshWbCarousel:hover .dshWbCarouselNav:not(:disabled),.dshWbCarouselNav:focus-visible{opacity:1}
      .dshWbCarouselDots{position:absolute;left:50%;bottom:10px;display:flex;gap:6px;transform:translateX(-50%)}.dshWbCarouselDots span{width:6px;height:6px;border-radius:50%;background:rgba(0,0,0,.22);transition:width .16s,background .16s}.dshWbCarouselDots span[data-active=true]{width:16px;border-radius:3px;background:rgba(0,0,0,.6)}
      .dshWbCarouselCount{position:absolute;right:10px;bottom:8px;padding:1px 7px;border-radius:9px;background:rgba(0,0,0,.45);color:#fff;font-size:11px;line-height:18px;font-variant-numeric:tabular-nums}
      .dshWbCardControls>.dshWbControlHint,.dshWbCardControls>.dshWbInstalled{flex:none}
      @container workbench-card (max-width:360px){.dshWbUpdateText{display:none}.dshWbCard .dshWbActions,.dshWbCardVersionActions,.dshWbCard .dshWbCardControls,.dshWbMetrics{gap:4px}.dshWbCard .dshWbUninstall{padding-inline:8px}.dshWbMetrics .dshWbMetaItem{gap:3px}.dshWbMetrics .dshWbMetaItem b{max-width:30px}}
      @media(hover:none){.dshWbCarouselNav:not(:disabled){opacity:1}}
      .dshWbDetailLightbox{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.75);cursor:pointer}
      .dshWbDetailLightbox img{max-width:92vw;max-height:92vh;object-fit:contain;border-radius:6px}.dshWbLightboxClose{position:fixed;right:22px;top:22px;width:36px;height:36px;border:0;border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:20px;line-height:1}
      .dshWbModalBackdrop{position:fixed;inset:0;z-index:9998;display:flex;align-items:center;justify-content:center;background:rgba(16,16,18,.52);padding:24px;overflow:auto;animation:dshWbFade .16s ease-out}
      .dshWbModal{background:var(--dsw-alias-bg-layer-1);border-radius:14px;max-width:880px;width:100%;max-height:85vh;overflow:auto;padding:24px;box-shadow:0 18px 52px rgba(0,0,0,.24);animation:dshWbRise .2s cubic-bezier(.2,.8,.2,1)}
      .dshWbInstallModal{width:min(520px,100%);max-height:100%}.dshWbInstallContent{min-height:0;overflow:auto;overflow-wrap:anywhere}.dshWbInstallModal>.dshWbInstallContent+div{flex-shrink:0}.dshWbDropzone{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;width:100%;min-height:180px;margin-top:0;padding:24px;border:1px dashed var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer;box-sizing:border-box}.dshWbDropzone strong{max-width:100%;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);font-size:15px}.dshWbDropzone span{font-size:12px}.dshWbDropzone:is(:hover,:focus-visible,[data-dragging=true]){border-color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}.dshWbDropzone:disabled{cursor:default;opacity:.6}.dshWbInstallDiagnostic{white-space:pre-wrap;overflow-wrap:anywhere;max-height:160px;overflow:auto;font-size:12px}
      .dshWbModal h2{margin:0}.dshWbModal p{font-size:14px;line-height:22px;margin:12px 0 0}.dshWbConfirm{max-width:430px}.dshWbModal .dshWbMeta{margin-top:14px}.dshWbConfirmIcon{display:grid;place-items:center;width:38px;height:38px;border-radius:10px;background:var(--dsw-alias-bg-module-platform);margin-bottom:18px}.dshWbConfirm .dshWbActions{justify-content:flex-end;margin-top:24px}.dshWbDanger{color:#b42318}.dshWbDanger:hover:not(:disabled){background:rgba(180,35,24,.08)!important}
      @keyframes dshWbFade{from{opacity:0}to{opacity:1}}@keyframes dshWbRise{from{opacity:.75;transform:translateY(8px) scale(.985)}to{opacity:1;transform:none}}
      .dshWbDisabledHint{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;padding:48px 24px;text-align:center;color:var(--dsw-alias-label-secondary);gap:8px}
      .dshWbFrame{height:100%;min-height:0;display:flex;flex-direction:column;position:relative}
      /* Keep unrelated mode-action contributions available in workbench conversations. */
      .dshWbFrame[data-dsh-workbench-active] .dso-actions,.dshWbFrame[data-dsh-workbench-active] button[data-office-mode],.dshWbFrame[data-dsh-workbench-active] button[data-desktop-ppt]{display:none}
      /* The host owns a non-scrolling caption row. Compact authors opt into one
         explicit toolbar; semantic headers and nested content are never guessed. */
      .dshWbCaptionRow{display:none;flex:none;position:relative}
      html[data-platform=darwin]:not([data-fullscreen=true]) [data-sidebar-collapsed] .dshWbCaptionRow{display:block;height:var(--dsh-frame-top-clearance,48px);-webkit-app-region:drag}
      html[data-platform=darwin] [data-sidebar-collapsed] .dshWbFrame > .dshWbCaptionRow::before{content:'';position:absolute;inset-block:0;left:0;width:var(--dsh-frame-leading-clearance,160px);-webkit-app-region:no-drag}
      .dshWbFrame:has([data-dsh-compact-valid=true]:not([hidden])) > .dshWbCaptionRow{display:none!important}
      .dshWbNativeDragLayer{position:absolute;inset:0;pointer-events:none;z-index:20}
      .dshWbNativeDragSegment{position:absolute;pointer-events:auto;-webkit-app-region:drag}
      [data-dsh-compact-toolbar]{box-sizing:border-box;min-width:0;min-height:var(--dsh-frame-top-clearance,48px)}
      html[data-platform=darwin] [data-dsh-compact-toolbar]{-webkit-app-region:drag}
      html[data-platform=darwin]:not([data-fullscreen=true]) [data-sidebar-collapsed] [data-dsh-compact-toolbar]{padding-inline-start:var(--dsh-frame-leading-clearance,160px)}
      /* Provider drag styles must not consume controls or their nested icons. */
      html[data-platform=darwin] [data-dsh-compact-toolbar] :is(button,a,input,select,textarea,label,summary,iframe,[role=button],[role=tab],[role=combobox],[role=slider],[role=menu],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=spinbutton],[role=listbox],[role=option],[role=dialog],[role=tree],[role=treeitem],[contenteditable]:not([contenteditable=false]),[tabindex],[draggable=true],[data-dsh-no-drag],[data-window-drag=false]),html[data-platform=darwin] [data-dsh-compact-toolbar] :is(button,a,input,select,textarea,label,summary,iframe,[role=button],[role=tab],[role=combobox],[role=slider],[role=menu],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=spinbutton],[role=listbox],[role=option],[role=dialog],[role=tree],[role=treeitem],[contenteditable]:not([contenteditable=false]),[tabindex],[draggable=true],[data-dsh-no-drag],[data-window-drag=false]) *{-webkit-app-region:no-drag!important}
.dshWbSidebarSwitcher{position:relative;z-index:30;flex:none;display:flex;align-items:center;gap:8px;box-sizing:border-box;min-width:0;min-height:36px;margin:0 2px 2px;padding:0;overflow:visible}.dshWbWorkbenchHome{display:flex;align-items:center;justify-content:flex-start;gap:8px;flex:0 0 auto;min-width:88px;box-sizing:border-box;min-height:36px;padding:7px 8px;font:inherit;line-height:22px;cursor:pointer;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);text-align:left;white-space:nowrap}.dshWbSidebarSwitcher.dshWb{font-size:14px;line-height:22px}.dshWbSidebarSwitcher .dshWbWorkbenchHome{font:inherit;line-height:22px}.dshWbWorkbenchHome svg{flex:0 0 auto}.dshWbSidebarSwitcher:is([data-selected=true],:hover,:focus-within){border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}.dshWbCurrentMode{display:flex;align-items:center;justify-content:flex-end;gap:5px;flex:1 1 0;min-width:0;max-width:none;padding:0 8px;color:var(--dsw-alias-label-secondary);font-size:12px}.dshWbCurrentModeLabel{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right}.dshWbModeSwitch{position:relative;display:flex;align-items:center;justify-content:flex-end;gap:5px;flex:1 1 0;min-width:0;max-width:none;box-sizing:border-box;height:36px;padding:7px 8px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}.dshWbModeSwitch svg{flex:0 0 auto;color:var(--dsw-alias-label-tertiary)}.dshWbModeSwitch:focus-visible,.dshWbWorkbenchHome:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}.dshWbModeMenu{position:absolute;z-index:32;left:2px;right:2px;top:calc(100% + 5px);display:grid;grid-auto-rows:max-content;gap:2px;box-sizing:border-box;max-height:calc(100dvh - 16px);overflow-y:auto;overflow-x:hidden;overscroll-behavior-y:contain;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-label-tertiary) transparent;padding:5px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 12px 28px rgba(0,0,0,.14)}.dshWbModeMenu::-webkit-scrollbar{width:8px}.dshWbModeMenu::-webkit-scrollbar-thumb{background:var(--dsw-alias-label-tertiary);border:2px solid var(--dsw-alias-bg-layer-1);border-radius:4px}.dshWbModeOptionRow{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 24px;align-items:center;gap:0;min-width:0}.dshWbModeOptionRow[data-dragging=true]{opacity:.46}.dshWbModeOptionRow[data-drop-edge=before]::before,.dshWbModeOptionRow[data-drop-edge=after]::after{content:"";position:absolute;z-index:1;left:8px;right:6px;height:2px;border-radius:1px;background:var(--dsw-alias-label-primary);pointer-events:none}.dshWbModeOptionRow[data-drop-edge=before]::before{top:-2px}.dshWbModeOptionRow[data-drop-edge=after]::after{bottom:-2px}.dshWbModeOption{display:grid;grid-template-columns:18px minmax(0,1fr) 16px;align-items:center;gap:8px;width:100%;min-width:0;min-height:34px;padding:6px 8px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);text-align:left}.dshWbModeOption:hover:not(:disabled),.dshWbModeOption:focus-visible{background:var(--dsw-alias-bg-layer-2)}.dshWbModeOptionLabel{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}.dshWbModeOptionCheck{font-size:12px;text-align:center;color:var(--dsw-alias-label-primary)}.dshWbModeDragHandle{display:grid;place-items:center;width:24px;height:34px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:grab}.dshWbModeDragHandle:hover:not(:disabled),.dshWbModeDragHandle:focus-visible{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}.dshWbModeDragHandle:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:-2px}.dshWbModeDragHandle:active{cursor:grabbing}.dshWbModeDragHandle:disabled{cursor:default;opacity:.35}.dshWbSrOnly{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
      .dshWbBody{display:flex;flex:1;min-height:0;min-width:0}.dshWbConversation{container-type:inline-size;container-name:workbench-conversation;overflow:hidden;order:1;flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
      .dshWbBusiness{order:2;width:var(--workbench-business-width,36%);min-width:220px;border-left:1px solid var(--dsw-alias-border-l2);overflow:auto;padding:18px;box-sizing:border-box}
      .dshWbBusiness[data-side=left]{order:0;border-left:0;border-right:1px solid var(--dsw-alias-border-l2)}
      /* Ordinary split panels keep their content gutters, but the opted-in
         caption toolbar must start at the top and remain safe while scrolling. */
      .dshWbBusiness[data-dsh-compact-valid=true]:not([data-embedded=true]){padding-top:0}
      .dshWbBusiness[data-dsh-compact-valid=true]:not([data-embedded=true]) [data-dsh-compact-toolbar]{position:sticky;top:0;z-index:1;background:var(--dsw-alias-bg-layer-1)}
      .dshWbBusiness[data-embedded=true]{padding:0;overflow:hidden;display:flex;flex-direction:column}.dshWbBusiness[data-embedded=true]>div{flex:1;min-height:0}
      .dshWbBusiness h3{margin:0 0 8px;font-size:16px}.dshWbBusiness textarea{display:block;resize:vertical;min-height:260px;width:100%;padding:12px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;line-height:1.7}
      .dshWbPanelFailure{box-sizing:border-box;display:flex;flex-direction:column;align-items:center;gap:16px;width:100%;max-width:408px;max-height:100%;min-width:0;min-height:0;margin:auto;padding:24px;text-align:center;overflow:auto;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary)}
      .dshWbPanelFailureIcon{display:flex;color:var(--dsw-alias-label-tertiary)}
      .dshWbPanelFailure h2{margin:0;font-size:15px;line-height:22px;font-weight:600}
      .dshWbPanelFailure p{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
      .dshWbModeNameTooltip{display:none;position:absolute;top:calc(100% + 6px);right:0;width:max-content;max-width:100%;z-index:33;padding:6px 8px;border-radius:6px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary-foreground);font-size:12px;line-height:18px;white-space:normal;overflow-wrap:anywhere;pointer-events:none;text-align:left;box-shadow:0 6px 18px rgba(0,0,0,.12)}.dshWbModeSwitch:hover .dshWbModeNameTooltip,.dshWbModeSwitch:focus-visible .dshWbModeNameTooltip{display:block}.dshWbModeSwitch[aria-expanded=true] .dshWbModeNameTooltip{display:none}
      .dshWbInit{width:100%;max-width:440px;min-width:0;box-sizing:border-box;padding:24px;margin:auto;overflow-wrap:anywhere}.dshWbInit h2{font-size:20px;line-height:28px;font-weight:600;margin:0 0 8px}.dshWbInit p{margin:0}.dshWbInit .dshWbInitWorkspace{display:flex;flex-direction:column;gap:8px;margin-top:24px;min-width:0}.dshWbInit label{font-size:13px;line-height:20px;font-weight:500}.dshWbInitWorkspaceRow{display:flex;flex-wrap:wrap;gap:8px;min-width:0}.dshWbInit select{flex:1 1 180px;width:100%;min-width:0;max-width:100%;height:34px;padding:5px 8px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:6px}.dshWbInit .dshWbBtn{min-height:34px;white-space:normal;overflow-wrap:anywhere;flex-shrink:0;max-width:100%}.dshWbInitNew{display:flex;flex-direction:column;align-items:flex-start;gap:8px;margin-top:20px;padding-top:20px;border-top:1px solid var(--dsw-alias-border-l2)}.dshWbInitNew:first-of-type{margin-top:24px}.dshWbInitHint{font-size:12px;line-height:18px}
      .dshWbCatalogProgress{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary)}.dshWbCatalogProgress svg{animation:dshWbSpin .8s linear infinite}@media(prefers-reduced-motion:reduce){.dshWbCatalogProgress svg{animation:none}}
      .dshWbNotice{padding:10px 14px;background:var(--dsw-alias-bg-layer-2);font-size:13px;line-height:1.6;overflow-wrap:anywhere}
      .dshWb [hidden]{display:none!important}
      @media(hover:none){.dshWbFavorite{opacity:1;transform:none}}
      @media(hover:none){.dshWbUninstall{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){.dshWbCard,.dshWbFavorite,.dshWbUninstall,.dshWbModal,.dshWbModalBackdrop,.dshWbDockSwitch::after{animation:none;transition:none}}
      .dshWbMarketHeaderText .dshWbSearch{display:block;margin-top:16px;width:100%;min-width:0}.dshWbMarketHeaderActions{padding-top:4px}.dshWbMarketHeader{background-color:var(--dsw-alias-bg-module-platform);background-image:url("/api/desktop-workbenches/assets/market-header.png");background-position:right center;background-size:cover;background-repeat:no-repeat;background-blend-mode:multiply}
      .dshWbAuthorRow{display:flex;align-items:center;gap:4px;min-width:0}.dshWbAuthorRow .dshWbCardVersion::before{content:"· ";}.dshWbAuthorRow .dshWbAuthor{min-width:0}.dshWbAuthorRow .dshWbAuthor b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dshWbMetrics .dshWbMetaItem small{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
      .dshWbMetrics{display:inline-flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto;overflow:hidden}.dshWbCard .dshWbMetaItem b{font-size:11px}.dshWbCard .dshWbAuthor b{font-size:12px}.dshWbCard .dshWbAvatar{width:16px;height:16px}.dshWbCard .dshWbBtn{border-radius:999px;corner-shape:round}.dshWbCard .dshWbUninstall,.dshWbCard .dshWbRunSwitch{corner-shape:round}.dshWbCard :is(.dshWbBtn,.dshWbUninstall,.dshWbRunSwitch)::before,.dshWbCard :is(.dshWbBtn,.dshWbUninstall,.dshWbRunSwitch)::after{corner-shape:round}.dshWbCard .dshWbAuthor{gap:4px}.dshWbCard .dshWbCardControls{gap:8px}.dshWbCard .dshWbInstalled{padding:4px 0;white-space:nowrap}
      .dshWbDescriptionHint{position:relative;min-width:0;margin-top:8px}
      .dshWbSwitcherHint{position:absolute;top:calc(100% + 8px);left:0;right:0;z-index:10;display:flex;flex-direction:column;align-items:flex-start;gap:8px;border-radius:8px;padding:12px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary-foreground);font-size:12px;line-height:18px;box-shadow:0 8px 24px rgba(0,0,0,.14)}.dshWbSwitcherHint button{border:1px solid currentColor;border-radius:999px;background:transparent;color:inherit;padding:3px 10px;font:inherit;cursor:pointer}.dshWbFavorite:focus-visible,.dshWbRoundButton:focus-visible,.dshWbUninstall:focus-visible,.dshWbRunSwitch:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:3px}
      @container workbench-market (max-width:760px){.dshWbBrowseTools{margin-left:auto}.dshWbToolbar{align-items:flex-start}.dshWbMarketHeaderActions{max-width:180px}.dshWbCardBody{padding:16px}}
      @media(hover:none){.dshWbMediaZoom{opacity:1}}@media(prefers-reduced-motion:reduce){.dshWbMediaZoom,.dshWbRunSwitch,.dshWbRunSwitch::after{transition:none}}
      @container workbench-market (max-width:760px){.dshWbGrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}}
      @container workbench-market (max-width:520px){.dshWbGrid{grid-template-columns:1fr}}
      @media(max-width:900px){.dshWbMarket{padding-bottom:40px;--dsh-wb-page-gutter:24px}.dshWbBusiness{min-width:180px}}
      @media(max-width:640px){.dshWbMarket{padding-bottom:40px;--dsh-wb-page-gutter:16px}.dshWbMarketHeader{flex-direction:column;margin:0;padding:20px 16px 22px}.dshWbMarketHeaderActions{width:100%;justify-content:flex-start}.dshWbCreate{flex:1;justify-content:center}.dshWbTabs{min-width:0}.dshWbTabs [role=tablist]{width:100%}.dshWbBody{flex-direction:column}.dshWbBusiness,.dshWbBusiness[data-side=left]{order:2;width:100%;max-width:none;min-width:0;max-height:35%;border-left:0;border-top:1px solid var(--dsw-alias-border-l2)}.dshWbBusiness textarea{min-height:100px}.dshWbGrid{grid-template-columns:1fr}.dshWbBrowseTools,.dshWbSearch{width:100%}.dshWbCategories{width:100%}.dshWbSteps{grid-template-columns:1fr}.dshWbConfirm .dshWbActions{flex-direction:column;align-items:stretch}.dshWbConfirm .dshWbActions .dshWbBtn{width:100%}}
    `
    function ensureStyles() {
      const existing = document.querySelector('style[data-plugin-css="dsh-desktop-workbenches"]')
      if (existing) {
        existing.dataset.plugin = 'dsh-desktop-workbenches'
        if (existing.textContent !== css) existing.textContent = css
        return
      }
      const style = document.createElement('style')
      style.dataset.plugin = 'dsh-desktop-workbenches'
      style.dataset.pluginCss = 'dsh-desktop-workbenches'
      style.textContent = css
      document.head.appendChild(style)
    }
    function maintainStyles() {
      ensureStyles()
      if (typeof MutationObserver !== 'function' || !document.documentElement || !document.head) return
      let observedHead = document.head
      // A live client rebuild can replace <head> without rerendering a workbench.
      // Watch only direct head/root changes, not mutations throughout the body.
      const observer = new MutationObserver(() => {
        if (document.head !== observedHead) {
          observedHead = document.head
          observer.disconnect()
          observer.observe(document.documentElement, { childList: true })
          if (observedHead) observer.observe(observedHead, { childList: true })
        }
        if (observedHead) ensureStyles()
      })
      observer.observe(document.documentElement, { childList: true })
      observer.observe(observedHead, { childList: true })
      return () => observer.disconnect()
    }
    function useWorkbench(service) {
      // The host can replace the document head during a live client rebuild.
      // Restore the stylesheet immediately when a workbench view mounts or updates.
      React.useLayoutEffect(ensureStyles)
      return React.useSyncExternalStore(service.subscribe, service.getSnapshot)
    }
    function Button({ children, primary, ...props }) { return h('button', { type: 'button', className: `dshWbBtn${primary ? ' dshWbPrimary' : ''}`, ...props }, children) }
    function Notice({ service, showCatalogStatus = false }) {
      const { error, catalogError, catalogStale, catalogLoaded, catalogRefreshing, ready, reloadNeeded } = useWorkbench(service)
      if (reloadNeeded) return h('div', { className: 'dshWbNotice', role: 'status' }, tr('工作台安装完成，刷新页面后生效。已有会话和数据不受影响。 '),
        h(Button, { primary: true, onClick: () => service.reloadPage() }, tr('立即刷新')))
      if (!ready) return error ? null : h('div', { className: 'dshWbNotice', role: 'status' }, tr('正在读取本地工作台…'))
      if (!showCatalogStatus) return null
      if (catalogRefreshing) return h('div', { className: 'dshWbNotice dshWbCatalogProgress', role: 'status', 'aria-live': 'polite' }, h(MarketIcon, { name: 'refresh', size: 14 }), tr(catalogLoaded || service.remoteCatalog.length > 0 ? '正在更新目录…' : '正在首次读取市场目录…'))
      if (catalogError || catalogStale) return h('div', { className: 'dshWbNotice', role: 'status' }, tr(catalogLoaded || service.remoteCatalog.length > 0 ? '在线市场暂时无法更新，正在显示上一次成功读取的目录。' : '在线市场暂时无法读取，仍可使用已安装的工作台。 '), h(Button, { disabled: catalogRefreshing, onClick: () => service.run(service.refreshCatalog()) }, tr('重试')))
      return null
    }
    function RestartNotice({ service, t }) {
      const { error: workbenchError, errorDiagnostic, errorDismissed, pending: workbenchPending = 0, restartNeeded, restartReasons = [], installationDrift = [], registrationFailures = [] } = useWorkbench(service)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const pending = React.useRef(false)
      const live = React.useRef(true)
      const details = React.useId()
      const [expanded, setExpanded] = React.useState(false)
      const [dismissedFailures, setDismissedFailures] = React.useState(null)
      const [dismissedDrift, setDismissedDrift] = React.useState(null)
      const [dismissedRestart, setDismissedRestart] = React.useState(null)
      const failureKey = JSON.stringify(registrationFailures)
      const driftKey = JSON.stringify([...installationDrift].map(item => [item.name, item.path || '']).sort((left, right) => left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : left[1] < right[1] ? -1 : left[1] > right[1] ? 1 : 0))
      // Page-local only. The host keeps reporting restartNeeded; a reload shows it again.
      // Sorting keeps poll order from reopening the same pending restart.
      const restartKey = JSON.stringify([...restartReasons].sort())
      const restartVisible = Boolean(restartNeeded) && dismissedRestart !== restartKey
      const driftError = installationDrift.length
        ? `${t('installationDriftDescription')}\n${installationDrift.map(item => `${item.name}\n${item.path || ''}`).join('\n')}` : null
      // Page-local only. The host keeps reporting the same external entry, and a
      // reload shows it again. Sorting keeps poll order from reopening it.
      const driftVisible = Boolean(driftError) && dismissedDrift !== driftKey
      const operationError = (driftVisible ? driftError : null) || (workbenchError && !errorDismissed ? workbenchError : null)
      const showRegistration = registrationFailures.length > 0 && dismissedFailures !== failureKey
      const registrationOnly = showRegistration && !operationError
      const hasFailure = !!operationError || showRegistration
      const noticeKey = JSON.stringify([operationError, showRegistration ? failureKey : null, restartVisible])
      React.useEffect(() => { setExpanded(false) }, [noticeKey])
      const dialogRef = React.useRef(null)
      const closeDetails = () => { if (!busy) setExpanded(false) }
      useDialogFocus(expanded && (hasFailure || restartVisible), closeDetails, dialogRef)
      React.useEffect(() => { if (expanded) dialogRef.current?.querySelector('button')?.focus() }, [expanded])
      const dialog = expanded && (hasFailure || restartVisible) && require('react-dom').createPortal(
        h('div', { className: 'dshWbModalBackdrop', 'data-window-drag-exclude': true, onClick: closeDetails },
          h('section', { ref: dialogRef, id: details, className: 'dshWbModal dshRestartDialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${details}-title`, 'data-dsh-workbench-notice': '', tabIndex: -1, onClick: event => event.stopPropagation() },
            h('div', { className: 'dshWbActions' }, h('h2', { id: `${details}-title` }, t(driftVisible ? 'installationDrift' : hasFailure ? (operationError ? 'operationFailed' : 'registrationFailed') : 'title')),
              h(Button, { disabled: busy, onClick: closeDetails }, t('close'))),
            h('div', { className: 'dshRestartDetails', tabIndex: 0 },
              operationError && h('p', null, tr(operationError)),
              !driftVisible && operationError && errorDiagnostic && h('p', null, `${service.ctx.locale.bind(DOWNLOAD_NS)('diagnostic')}: ${errorDiagnostic}`),
              showRegistration && h(React.Fragment, null,
                h('p', null, registrationText(service.ctx, 'guidance')),
                ...registrationFailures.map(failure => h('p', { key: `${failure.sourcePackage}:${failure.stage}` }, `${failure.sourcePackage} · ${registrationText(service.ctx, failure.stage)}: ${failure.message}`))),
              restartVisible && h(React.Fragment, null,
                h('ul', null, ...restartReasons.map(reason => h('li', { key: reason }, ['workbenches', 'market'].includes(reason) ? t(reason) : reason))), h('p', null, t('interrupted')))))), document.body)
      React.useEffect(() => { live.current = true; return () => { live.current = false } }, [])
      const restart = async () => {
        if (pending.current) return
        pending.current = true; setBusy(true); setError('')
        try {
          const bridge = globalThis.dshDesktop
          if (typeof bridge?.restartHarness !== 'function') throw new Error(t('unavailable'))
          const result = await bridge.restartHarness()
          if (result?.ok !== true) throw new Error(t('failed'))
          // Keep the notice until a runtime replacement is actually observed.
          await service.refreshRestartStatus()
        } catch (reason) {
          if (live.current) setError(reason instanceof Error ? reason.message : t('failed'))
        } finally {
          pending.current = false
          if (live.current) setBusy(false)
        }
      }
      // Drift stays ahead of an independent restart until this page dismisses it.
      // Dismissing does not clear the host entry or turn drift itself into a restart.
      if (driftVisible || (!restartVisible && hasFailure)) {
        return h(React.Fragment, null, h('aside', { className: 'dshRestartNotice dshWbOperationNotice', role: 'alert', 'data-dsh-workbench-notice': '' },
          h('button', { type: 'button', className: 'dshRestartClose', 'aria-label': t('close'), onClick: () => { setExpanded(false); if (driftVisible) setDismissedDrift(driftKey); else { service.dismissError(); setDismissedFailures(failureKey) } } }, '×'),
          h('div', { className: 'dshRestartRow' },
            h('span', { className: 'dshRestartIcon', 'aria-hidden': true },
              h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' },
                h('circle', { cx: 12, cy: 12, r: 9 }),
                h('path', { d: 'M12 8v4m0 4h.01' }))),
            h('div', { className: 'dshRestartBody' }, h('p', { className: 'dshRestartTitle' }, t(driftVisible ? 'installationDrift' : operationError ? 'operationFailed' : 'registrationFailed')),
              h('p', { className: 'dshRestartDescription' }, !driftVisible && operationError && errorDiagnostic ? tr(operationError) : t(driftVisible ? 'installationDriftDescription' : registrationOnly ? 'registrationRecovery' : 'diagnostics'))),
            h('div', { className: 'dshRestartActions' },
              h('button', { type: 'button', className: 'dshRestartToggle', 'aria-haspopup': 'dialog', 'aria-controls': expanded ? details : undefined, onClick: () => setExpanded(true) }, t('details')),
              !driftVisible && h('button', { type: 'button', className: 'dshRestartPrimary', disabled: busy || workbenchPending > 0, onClick: () => registrationOnly ? service.reloadPage() : service.run(service.load()) }, registrationOnly ? t('reloadPage') : tr('重新加载'))))), dialog)
      }
      if (!restartVisible) return null
      return h(React.Fragment, null, h('aside', { className: 'dshRestartNotice', 'data-dsh-workbench-notice': '', 'aria-label': t('title'), 'aria-live': 'polite', 'aria-busy': busy },
        h('button', { type: 'button', className: 'dshRestartClose', 'aria-label': t('close'), disabled: busy, onClick: () => { setExpanded(false); setDismissedRestart(restartKey) } }, '×'),
        h('div', { className: 'dshRestartRow' },
          h('span', { className: 'dshRestartIcon', 'aria-hidden': true },
            h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' },
              h('path', { d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }),
              h('path', { d: 'M21 3v5h-5' }),
              h('path', { d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }),
              h('path', { d: 'M8 16H3v5' }))),
          h('div', { className: 'dshRestartBody' },
            h('p', { className: 'dshRestartTitle' }, t('title')),
            h('p', { className: 'dshRestartDescription' }, t('description')),
            hasFailure && h('p', { className: 'dshRestartDescription' }, t(operationError ? 'operationFailed' : 'registrationFailed'))),
          h('div', { className: 'dshRestartActions' },
            h('button', { type: 'button', className: 'dshRestartToggle', disabled: busy, 'aria-haspopup': 'dialog', 'aria-controls': expanded ? details : undefined, onClick: () => setExpanded(true) }, t('details')),
            h('button', { type: 'button', className: 'dshRestartPrimary', disabled: busy || workbenchPending > 0, onClick: () => void restart() }, t(busy ? 'restarting' : 'restart')))),
        error && h('p', { className: 'dshRestartError', role: 'alert' }, error)), dialog)
    }
    function screenshotsFor(entry) {
      const images = Array.isArray(entry?.screenshots) ? entry.screenshots.filter(image => typeof image === 'string' && image) : []
      const primary = typeof entry?.screenshot === 'string' && entry.screenshot ? [entry.screenshot] : []
      // Published market images can replace stale runtime descriptor URLs.
      return [...new Set(entry?.listed ? [...images, ...primary] : [...primary, ...images])]
    }
    function useScreenshots(entry) {
      const candidates = screenshotsFor(entry)
      const key = JSON.stringify([entry.id, candidates])
      const [failure, setFailure] = React.useState({ key, urls: [] })
      const failed = failure.key === key ? failure.urls : []
      return [candidates.filter(url => !failed.includes(url)), (url) => setFailure(previous => ({
        key, urls: [...new Set([...(previous.key === key ? previous.urls : []), url])]
      }))]
    }
    function compactCount(value) {
      if (!Number.isFinite(value) || value < 0) return tr('暂无')
      return new Intl.NumberFormat(isEnglish() ? 'en-US' : 'zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
    }
    function MarketIcon({ name, size = 15 }) {
      const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
      if (name === 'author') return h('svg', common, h('circle', { cx: 12, cy: 8, r: 3.5 }), h('path', { d: 'M5.5 20c.7-4 2.9-6 6.5-6s5.8 2 6.5 6' }))
      if (name === 'upload') return h('svg', common, h('path', { d: 'M12 16V4m0 0-4 4m4-4 4 4M4 16v4h16v-4' }))
      if (name === 'install') return h('svg', common, h('path', { d: 'M12 3v12m0 0 4-4m-4 4-4-4M5 20h14' }))
      if (name === 'bookmark') return h('svg', common, h('path', { d: 'M6.5 4.5A1.5 1.5 0 0 1 8 3h8a1.5 1.5 0 0 1 1.5 1.5V21L12 17.2 6.5 21V4.5Z' }))
      if (name === 'star') return h('svg', common, h('path', { d: 'm12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z' }))
      if (name === 'zoom') return h('svg', common, h('circle', { cx: 10.5, cy: 10.5, r: 6.5 }), h('path', { d: 'm16 16 4 4M7.5 10.5h6m-3-3v6' }))
      if (name === 'github') return h('svg', common, h('path', { d: 'M9 19c-4.3 1.3-4.3-2.2-6-2.7m12 5v-3.9c0-1.1-.4-1.8-.8-2.2 2.8-.3 5.8-1.4 5.8-6.2 0-1.4-.5-2.5-1.3-3.4.1-.3.6-1.6-.1-3.3 0 0-1.1-.4-3.5 1.3a12 12 0 0 0-6.4 0C6.3 1.9 5.2 2.3 5.2 2.3c-.7 1.7-.2 3-.1 3.3A4.9 4.9 0 0 0 3.8 9c0 4.8 3 5.9 5.8 6.2-.4.4-.8 1.1-.8 2.2v3.9' }))
      if (name === 'search') return h('svg', common, h('circle', { cx: 10.5, cy: 10.5, r: 6.5 }), h('path', { d: 'm16 16 4 4' }))
      if (name === 'refresh') return h('svg', common, h('path', { d: 'M20 7v5h-5' }), h('path', { d: 'M18.2 16a8 8 0 1 1 .9-7.9L20 12' }))
      if (name === 'failure') return h('svg', common, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M12 7v6m0 4h.01' }))
      if (name === 'plus') return h('svg', common, h('path', { d: 'M12 5v14M5 12h14' }))
      if (name === 'remove') return h('svg', common, h('path', { d: 'M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5' }))
      if (name === 'market') return h('svg', common, h('rect', { x: 3.5, y: 3.5, width: 7, height: 7, rx: 1.5 }), h('rect', { x: 13.5, y: 3.5, width: 7, height: 7, rx: 1.5 }), h('rect', { x: 3.5, y: 13.5, width: 7, height: 7, rx: 1.5 }), h('rect', { x: 13.5, y: 13.5, width: 7, height: 7, rx: 1.5 }))
      if (name === 'home') return h('svg', common, h('path', { d: 'm3.5 10 8.5-7 8.5 7' }), h('path', { d: 'M5.5 9v11h13V9M9.5 20v-6h5v6' }))
      if (name === 'bid') return h('svg', common, h('path', { d: 'M7 3.5h7l4 4v13H7z' }), h('path', { d: 'M14 3.5v4h4' }), h('path', { d: 'm9 14 2 2 4-5' }))
      if (name === 'content') return h('svg', common, h('rect', { x: 3.5, y: 4, width: 17, height: 16, rx: 2 }), h('path', { d: 'M8 4v16M8 9h12M8 15h12' }))
      if (name === 'location') return h('svg', common, h('path', { d: 'M12 21s6-5.3 6-11a6 6 0 1 0-12 0c0 5.7 6 11 6 11Z' }), h('circle', { cx: 12, cy: 10, r: 2 }))
      if (name === 'life') return h('svg', common, h('circle', { cx: 12, cy: 12, r: 8.5 }), h('path', { d: 'M12 3.5c3.2 2.2 3.2 6.4 0 8.5s-3.2 6.3 0 8.5' }), h('circle', { cx: 12, cy: 7.7, r: .7, fill: 'currentColor', stroke: 'none' }), h('circle', { cx: 12, cy: 16.3, r: .7, fill: 'currentColor', stroke: 'none' }))
      if (name === 'flower') return h('svg', common, h('path', { d: 'M12 9.5C8.4 8 8.2 3.6 12 3.5c3.8.1 3.6 4.5 0 6Zm2.5 2.5c1.5-3.6 5.9-3.8 6-.1-.1 3.9-4.5 3.7-6 .1ZM12 14.5c3.6 1.5 3.8 5.9 0 6-3.8-.1-3.6-4.5 0-6ZM9.5 12c-1.5 3.6-5.9 3.8-6 .1.1-3.9 4.5-3.7 6-.1Z' }), h('circle', { cx: 12, cy: 12, r: 2 }))
      if (name === 'chevronLeft') return h('svg', common, h('path', { d: 'm14 7-5 5 5 5' }))
      if (name === 'chevronRight') return h('svg', common, h('path', { d: 'm10 7 5 5-5 5' }))
      if (name === 'chevronUp') return h('svg', common, h('path', { d: 'm7 14 5-5 5 5' }))
      if (name === 'chevronDown') return h('svg', common, h('path', { d: 'm7 10 5 5 5-5' }))
      if (name === 'switch') return h('svg', common, h('path', { d: 'M4 8h16m0 0-3-3m3 3-3 3M20 16H4m0 0 3-3m-3 3 3 3' }))
      if (name === 'gripVertical') return h('svg', common,
        h('circle', { cx: 9, cy: 7, r: 1, fill: 'currentColor', stroke: 'none' }), h('circle', { cx: 15, cy: 7, r: 1, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 9, cy: 12, r: 1, fill: 'currentColor', stroke: 'none' }), h('circle', { cx: 15, cy: 12, r: 1, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 9, cy: 17, r: 1, fill: 'currentColor', stroke: 'none' }), h('circle', { cx: 15, cy: 17, r: 1, fill: 'currentColor', stroke: 'none' }))
      return h('svg', common, h('path', { d: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z' }))
    }
    // A workbench's own short icon (an emoji or character) wins; otherwise its
    // category and title pick a themed glyph, then its first character.
    const TOPIC_ICONS = [[/投标|招标|标书|bid|tender/i, 'bid'], [/内容|运营|媒体|content|media/i, 'content'], [/选址|地图|地理|location|map/i, 'location'], [/玄学|命理|人生|life/i, 'life'], [/花|植物|flower/i, 'flower']]
    function WorkbenchIcon({ entry, size = 16 }) {
      const own = typeof entry?.icon === 'string' ? entry.icon.trim() : ''
      if (own && [...own].length <= 2) return h('span', { className: 'dshWbGlyph', style: { fontSize: size } }, own)
      const topic = TOPIC_ICONS.find(([pattern]) => pattern.test(`${entry?.category || ''} ${entry?.title || ''}`))
      if (topic) return h(MarketIcon, { name: topic[1], size })
      const initial = [...(entry?.title || '').trim()][0]
      if (initial) return h('span', { className: 'dshWbGlyph dshWbMonogram', style: { width: size, height: size, fontSize: Math.round(size * 0.68) } }, initial)
      return h(MarketIcon, { name: 'market', size })
    }
    function SessionWorkbenchIcon({ service, sessionId, size = 14 }) {
      useHostLocale(service)
      const { state, catalog } = useWorkbench(service)
      const owner = state.sessionBindings[sessionId]
      const entry = owner && catalog.find((item) => item.id === owner)
      if (!entry) return null
      return h('span', { className: 'dshWb dshWbSessionIcon', role: 'img', title: displayEntry(entry).title, 'aria-label': both(`属于${entry.title}`, `Belongs to ${displayEntry(entry).title}`) }, h(WorkbenchIcon, { entry, size }))
    }
    function WorkbenchSidebarSwitcher({ service, wide, startSession, usePanelInfo }) {
      useHostLocale(service)
      const { state, catalog, ready, pending, marketOpen, switcherHint } = useWorkbench(service)
      const activePanelId = usePanelInfo((info) => info.activePanelId)
      const marketSelected = activePanelId === PANEL
      const enabled = React.useSyncExternalStore(workbenchPreference.subscribe.bind(workbenchPreference), workbenchPreference.getSnapshot.bind(workbenchPreference))
      const [open, setOpen] = React.useState(false)
      const [draggingId, setDraggingId] = React.useState(null)
      const [dropTarget, setDropTarget] = React.useState(null)
      const [announcement, setAnnouncement] = React.useState('')
      const menuRef = React.useRef(null)
      React.useLayoutEffect(() => {
        if (!open || !enabled || !wide) return
        const updateHeight = () => {
          const menu = menuRef.current
          if (!menu) return
          // The sidebar viewport no longer scrolls, so a menu sized to the window
          // is clipped above the footer and never becomes its own scrollport.
          const bounds = menu.closest?.('[data-sidebar-scrollport]')?.getBoundingClientRect()
          const bottom = bounds?.bottom ?? window.innerHeight
          menu.style.maxHeight = `${Math.max(0, bottom - menu.getBoundingClientRect().top - 8)}px`
        }
        updateHeight()
        window.addEventListener('resize', updateHeight)
        return () => window.removeEventListener('resize', updateHeight)
      }, [open, enabled, wide])
      const draggingIdRef = React.useRef(null)
      const dropTargetRef = React.useRef(null)
      if (!enabled || !wide) return null
      const disabled = !ready || pending > 0 || service.blocked
      const pinned = state.pinned.map((id) => catalog.find((item) => item.id === id)).filter((item) => item && item.installed !== false && state.added.includes(item.id) && service.catalog.has(item.id) && service.activationFor(item) !== 'off').map(displayEntry)
      const active = state.active && pinned.find((item) => item.id === state.active)
      const chooseNative = () => {
        setOpen(false)
        if (state.active || marketOpen) service.run(service.openNative(startSession))
      }
      const chooseWorkbench = (item) => {
        setOpen(false)
        if (item.id !== state.active || marketOpen) service.run(service.open(item.id))
      }
      const clearDrag = () => {
        draggingIdRef.current = null
        dropTargetRef.current = null
        setDraggingId(null)
        setDropTarget(null)
      }
      const move = (item, index, before, nextPosition) => {
        if (before === item.id || nextPosition === index + 1) return
        service.run(service.reorder(item.id, before))
        setAnnouncement(both(`${item.title} 已移至第 ${nextPosition} 位`, `${item.title} moved to position ${nextPosition}`))
      }
      const onHandleKeyDown = (event, item, index) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        event.stopPropagation()
        if (event.key === 'ArrowUp' && index > 0) move(item, index, pinned[index - 1].id, index)
        if (event.key === 'ArrowDown' && index < pinned.length - 1) move(item, index, pinned[index + 2]?.id ?? null, index + 2)
      }
      const onDragStart = (event, item) => {
        if (disabled) { event.preventDefault(); return }
        event.stopPropagation()
        draggingIdRef.current = item.id
        dropTargetRef.current = null
        setDraggingId(item.id)
        setDropTarget(null)
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', item.id)
        event.dataTransfer.setData('application/x-dsh-workbench-id', item.id)
        const preview = event.currentTarget.closest('.dshWbModeOptionRow')
        if (preview && typeof event.dataTransfer.setDragImage === 'function') event.dataTransfer.setDragImage(preview, 12, 17)
      }
      const onDragOver = (event, targetId) => {
        const sourceId = draggingIdRef.current
        if (!sourceId) return
        if (sourceId === targetId) {
          if (dropTargetRef.current) { dropTargetRef.current = null; setDropTarget(null) }
          return
        }
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        const rect = event.currentTarget.getBoundingClientRect()
        const edge = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
        if (dropTargetRef.current?.id === targetId && dropTargetRef.current.edge === edge) return
        dropTargetRef.current = { id: targetId, edge }
        setDropTarget(dropTargetRef.current)
      }
      const onDrop = (event, targetId) => {
        event.preventDefault()
        event.stopPropagation()
        const sourceId = event.dataTransfer.getData('application/x-dsh-workbench-id') || event.dataTransfer.getData('text/plain') || draggingIdRef.current
        const edge = dropTargetRef.current?.id === targetId ? dropTargetRef.current.edge : null
        const sourceIndex = pinned.findIndex((entry) => entry.id === sourceId)
        const source = pinned[sourceIndex]
        const remaining = pinned.filter((entry) => entry.id !== sourceId)
        const targetIndex = remaining.findIndex((entry) => entry.id === targetId)
        if (source && edge && targetIndex >= 0) {
          const before = edge === 'before' ? targetId : (remaining[targetIndex + 1]?.id ?? null)
          const nextPosition = edge === 'before' ? targetIndex + 1 : targetIndex + 2
          move(source, sourceIndex, before, nextPosition)
        }
        clearDrag()
      }
      return h('nav', { className: 'dshWb dshWbSidebarSwitcher', 'data-dsh-workbench-switcher': '', 'data-selected': marketSelected || (activePanelId == null && !!active) ? 'true' : undefined, 'aria-label': tr('工作台导航'), onBlur: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }, onKeyDown: (event) => { if (event.key === 'Escape' && open) { setOpen(false); event.currentTarget.querySelector('.dshWbModeSwitch')?.focus() } } },
        h('button', { type: 'button', className: 'dshWbWorkbenchHome', title: tr('工作台主页'), 'aria-label': tr('打开工作台主页'), 'aria-current': marketSelected ? 'page' : undefined, onClick: () => { setOpen(false); service.showMarket() } },
          h(MarketIcon, { name: 'market', size: 16 }), h('span', null, tr('工作台'))),
        switcherHint && h('div', { className: 'dshWbSwitcherHint', role: 'status' }, h('span', null, tr('在此切换会话与不同工作台')), h('button', { type: 'button', onClick: () => service.dismissSwitcherHint() }, tr('知道了'))),
        pinned.length > 0
          ? h('button', { type: 'button', className: 'dshWbModeSwitch', 'aria-describedby': 'dsh-wb-current-mode-tooltip', 'aria-label': both(`切换工作台，当前：${active?.title || tr('会话')}`, `Switch workbench, current: ${active?.title || tr('会话')}`), 'aria-haspopup': 'menu', 'aria-expanded': open, disabled, onClick: () => setOpen((value) => !value) },
            h('span', { className: 'dshWbCurrentModeLabel' }, active?.title || tr('会话')), h(MarketIcon, { name: 'switch', size: 16 }), h('span', { id: 'dsh-wb-current-mode-tooltip', className: 'dshWbModeNameTooltip', role: 'tooltip' }, active?.title || tr('会话')))
          : h('span', { className: 'dshWbCurrentMode', title: tr('会话'), 'aria-label': both('当前模式：会话', 'Current mode: Sessions') }, h('span', { className: 'dshWbCurrentModeLabel' }, tr('会话'))),
        open && pinned.length > 0 && h('div', { ref: menuRef, className: 'dshWbModeMenu', role: 'menu', 'aria-label': tr('选择会话模式') },
          h('button', { type: 'button', className: 'dshWbModeOption', role: 'menuitemradio', 'aria-checked': !state.active, onClick: chooseNative },
            h(MarketIcon, { name: 'home', size: 16 }), h('span', { className: 'dshWbModeOptionLabel' }, tr('会话')), h('span', { className: 'dshWbModeOptionCheck', 'aria-hidden': true }, !state.active ? '✓' : '')),
          ...pinned.map((item, index) => h('div', { key: item.id, className: 'dshWbModeOptionRow', role: 'none', 'data-dragging': draggingId === item.id || undefined, 'data-drop-edge': dropTarget?.id === item.id ? dropTarget.edge : undefined, onDragOver: (event) => onDragOver(event, item.id), onDrop: (event) => onDrop(event, item.id) },
            h('button', { type: 'button', className: 'dshWbModeOption', role: 'menuitemradio', 'aria-checked': item.id === state.active, onClick: () => chooseWorkbench(item) },
              h(WorkbenchIcon, { entry: item, size: 16 }), h('span', { className: 'dshWbModeOptionLabel' }, item.title), h('span', { className: 'dshWbModeOptionCheck', 'aria-hidden': true }, item.id === state.active ? '✓' : '')),
            pinned.length > 1 && h('button', { type: 'button', role: 'menuitem', className: 'dshWbModeDragHandle', draggable: !disabled, disabled, title: both(`拖拽调整${item.title}顺序`, `Drag to reorder ${item.title}`), 'aria-label': both(`${item.title}，当前位置 ${index + 1}/${pinned.length}，使用上下方向键调整顺序`, `${item.title}, position ${index + 1} of ${pinned.length}. Use the up and down arrow keys to reorder.`), 'aria-keyshortcuts': 'ArrowUp ArrowDown', 'aria-roledescription': both('拖拽排序手柄', 'Reorder handle'), onKeyDown: (event) => onHandleKeyDown(event, item, index), onDragStart: (event) => onDragStart(event, item), onDragEnd: clearDrag }, h(MarketIcon, { name: 'gripVertical', size: 16 })))),
          h('span', { className: 'dshWbSrOnly', role: 'status', 'aria-live': 'polite', 'aria-atomic': true }, announcement)))
    }
    function MetaItem({ icon, label, value }) {
      return h('span', { className: 'dshWbMetaItem', title: label }, h(MarketIcon, { name: icon }), h('b', null, value), h('small', null, label))
    }
    const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
    // The listing owner is a GitHub login, so its avatar comes from GitHub.
    function AuthorItem({ entry, showVersion = true }) {
      const login = typeof entry.owner === 'string' && GITHUB_LOGIN.test(entry.owner) ? entry.owner : ''
      const [failed, setFailed] = React.useState(false)
      const name = login || entry.author || tr('暂无')
      const avatar = login ? `https://github.com/${login}.png?size=40` : typeof entry.avatar === 'string' && /^https:\/\//.test(entry.avatar) ? entry.avatar : ''
      return h('span', { className: 'dshWbMetaItem dshWbAuthor', title: both(`作者：${name}`, `Author: ${name}`) },
        avatar && !failed
          ? h('img', { className: 'dshWbAvatar', src: avatar, alt: '', loading: 'lazy', onError: () => setFailed(true) })
          : h(MarketIcon, { name: 'author' }),
        h('b', null, name),
        showVersion && entry.version && h('small', { className: 'dshWbCardVersion' }, `· v${entry.version}`))
    }
    function metricValue(...values) { return values.find(value => Number.isSafeInteger(value) && value >= 0) }
    function EntryMeta({ entry, showVersion = true }) {
      return h('div', { className: 'dshWbMeta', 'aria-label': tr('工作台信息') }, h(AuthorItem, { entry, showVersion }), h(EntryMetrics, { entry }))
    }
    function EntryMetrics({ entry }) {
      if (entry.listed !== true) return null
      const downloads = metricValue(entry.metrics?.npmDownloads30d?.value, entry.metrics?.githubReleaseDownloads?.value, entry.installations, entry.installCount)
      const stars = metricValue(entry.metrics?.githubStars?.value, entry.githubStars)
      return h('span', { className: 'dshWbMetrics', 'aria-label': tr('工作台信息') },
        h(MetaItem, { icon: 'star', label: stars === undefined ? tr('GitHub Stars：暂无数据') : 'GitHub Stars', value: stars === undefined ? '—' : compactCount(stars) }),
        h(MetaItem, { icon: 'install', label: downloads === undefined ? tr('下载数：暂无数据') : tr('下载数'), value: downloads === undefined ? '—' : compactCount(downloads) }))
    }
    // The card link includes the workbench icon so its underline covers both.
    function EntryTitle({ entry, showIcon = false }) {
      const href = entry.listed === true && typeof entry.repository === 'string' && /^https:\/\/github\.com\//.test(entry.repository) ? entry.repository : ''
      const icon = showIcon && h('span', { className: 'dshWbCardIcon', 'aria-hidden': true }, h(WorkbenchIcon, { entry, size: 15 }))
      const title = h('span', { className: 'dshWbTitleText' }, entry.title)
      return href ? h('a', { className: 'dshWbTitleLink', href, target: '_blank', rel: 'noopener noreferrer', title: both(`在 GitHub 上查看${entry.title || ''}`, `View ${entry.title || ''} on GitHub`) }, icon, title) : h('span', { className: 'dshWbTitleLink' }, icon, title)
    }
    function Preview({ entry, detail = false }) {
      const [screenshots, setFailedScreenshot] = useScreenshots(entry)
      const screenshot = screenshots[0]
      if (detail) return null
      if (screenshot) return h('img', { className: 'dshWbCardScreenshot', src: screenshot, alt: both(`${entry.title || tr('工作台')}产品截图`, `${entry.title || tr('工作台')} screenshot`), loading: 'lazy', style: { objectPosition: entry.screenshotPosition || 'center' }, onError: () => setFailedScreenshot(screenshot) })
      const columns = entry.layout?.businessSide === 'left' ? '1fr 1.8fr' : '1.45fr 1fr'
      return h('div', { className: 'dshWbPreview', role: 'img', 'aria-label': both(`${entry.title}界面预览（模拟）`, `${entry.title} simulated preview`) },
        h('div', { className: 'dshWbPreviewBar', 'aria-hidden': true }, h('span', { className: 'dshWbPreviewDot' }), h('span', { className: 'dshWbPreviewDot' }), h('span', { className: 'dshWbPreviewDot' })),
        h('div', { className: 'dshWbPreviewCanvas', style: { gridTemplateColumns: columns } },
          h('div', { className: 'dshWbPreviewPane', style: { order: entry.layout?.businessSide === 'left' ? 2 : 1 } }, h('em'), tr('会话'), h('i'), h('i')),
          h('div', { className: 'dshWbPreviewPane', style: { order: entry.layout?.businessSide === 'left' ? 1 : 2 } }, h('em'), entry.panelTitle || tr('业务区域'), h('i'), h('i'))))
    }
    function ScreenshotGallery({ entry }) {
      const [screenshots, failScreenshot] = useScreenshots(entry)
      const [lightbox, setLightbox] = React.useState(null)
      const [index, setIndex] = React.useState(0)
      const trackRef = React.useRef(null)
      const lightboxCloseRef = React.useRef(null)
      const triggerRef = React.useRef(null)
      const screenshotKey = JSON.stringify(screenshots)
      React.useEffect(() => {
        setIndex(0)
        if (trackRef.current) trackRef.current.scrollLeft = 0
        setLightbox(null)
      }, [screenshotKey])
      React.useEffect(() => {
        if (!lightbox) return undefined
        lightboxCloseRef.current?.focus()
        const handler = (event) => { if (event.key === 'Escape') setLightbox(null) }
        document.addEventListener('keydown', handler)
        return () => { document.removeEventListener('keydown', handler); triggerRef.current?.focus() }
      }, [lightbox])
      const openLightbox = (event, src) => { triggerRef.current = event.currentTarget; setLightbox(src) }
      // A scroll-snap track, so trackpad and touch swipes work natively.
      const go = (next) => {
        const track = trackRef.current
        const target = Math.max(0, Math.min(screenshots.length - 1, next))
        if (track) track.scrollTo({ left: target * track.clientWidth, behavior: 'smooth' })
        setIndex(target)
      }
      if (screenshots.length === 0) return null
      const many = screenshots.length > 1
      const carousel = h('div', { className: 'dshWbCarousel', role: 'region', 'aria-roledescription': tr('轮播'), 'aria-label': both(`${entry.title || tr('工作台')}产品截图`, `${entry.title || tr('工作台')} screenshots`),
        onKeyDown: (event) => { if (event.key === 'ArrowLeft') { event.preventDefault(); go(index - 1) } else if (event.key === 'ArrowRight') { event.preventDefault(); go(index + 1) } } },
        h('div', { ref: trackRef, className: 'dshWbCarouselTrack', onScroll: (event) => { const track = event.currentTarget; if (track.clientWidth) setIndex(Math.round(track.scrollLeft / track.clientWidth)) } },
          screenshots.map((src, i) => h('button', { key: src, type: 'button', className: 'dshWbCarouselSlide', 'aria-label': both(`放大截图 ${i + 1}/${screenshots.length}`, `Enlarge screenshot ${i + 1} of ${screenshots.length}`), tabIndex: i === index ? 0 : -1, onClick: (event) => openLightbox(event, src) },
            h('img', { src, alt: '', loading: i === 0 ? 'eager' : 'lazy', onError: () => failScreenshot(src) })))),
        many && h('button', { type: 'button', className: 'dshWbCarouselNav', 'data-side': 'prev', 'aria-label': tr('上一张'), disabled: index === 0, onClick: () => go(index - 1) }, h(MarketIcon, { name: 'chevronLeft', size: 18 })),
        many && h('button', { type: 'button', className: 'dshWbCarouselNav', 'data-side': 'next', 'aria-label': tr('下一张'), disabled: index === screenshots.length - 1, onClick: () => go(index + 1) }, h(MarketIcon, { name: 'chevronRight', size: 18 })),
        many && h('div', { className: 'dshWbCarouselDots', 'aria-hidden': true }, screenshots.map((src, i) => h('span', { key: src, 'data-active': i === index }))),
        many && h('span', { className: 'dshWbCarouselCount', 'aria-live': 'polite' }, `${index + 1} / ${screenshots.length}`))
      if (!lightbox) return carousel
      return h(React.Fragment, null, carousel, h('div', { className: 'dshWbDetailLightbox', role: 'dialog', 'aria-modal': 'true', 'data-window-drag-exclude': true, 'aria-label': tr('截图放大预览'), onClick: () => setLightbox(null) },
        h('button', { ref: lightboxCloseRef, type: 'button', className: 'dshWbLightboxClose', 'aria-label': tr('关闭截图预览'), onClick: () => setLightbox(null) }, '×'),
        h('img', { src: lightbox, alt: both(`${entry.title || tr('工作台')}截图放大`, `Enlarged ${entry.title || tr('工作台')} screenshot`), onClick: (event) => event.stopPropagation() })))
    }
    function useDialogFocus(open, onClose, dialogRef) {
      const closeRef = React.useRef(onClose)
      closeRef.current = onClose
      React.useEffect(() => {
        if (!open) return undefined
        const previousFocus = document.activeElement
        const market = document.querySelector('.dshWbMarket')
        const wasInert = market?.inert === true
        if (market) market.inert = true
        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        const handler = (event) => {
          if (event.key === 'Escape') { event.preventDefault(); closeRef.current() }
          if (event.key !== 'Tab' || !dialogRef.current) return
          const focusable = [...dialogRef.current.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex]:not([tabindex="-1"])')]
          if (focusable.length === 0) { event.preventDefault(); dialogRef.current.focus(); return }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
        }
        document.addEventListener('keydown', handler)
        return () => {
          document.removeEventListener('keydown', handler)
          document.body.style.overflow = previousOverflow
          if (market && !wasInert) market.inert = false
          if (previousFocus?.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus()
        }
      }, [open, dialogRef])
    }
    function InstructionPreview({ service }) {
      if (!service.instructionPreview) return null
      const t = service.ctx.locale.bind(CREATE_NS)
      return h(Modal, { open: true, title: t('instructions'), closeLabel: t('close'), backdropBlur: false,
        onClose: () => { service.instructionPreview = null; service.publish() } },
      h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: '55vh', overflowY: 'auto', margin: 0 } }, service.instructionPreview))
    }
    function DetailModal({ entry, onClose }) {
      const dialogRef = React.useRef(null)
      useDialogFocus(!!entry, onClose, dialogRef)
      if (!entry) return null
      // Render through a portal to body: the market panel declares container-type,
      // which would otherwise resolve a fixed-position overlay against that panel
      // and clip it with its own overflow.
      return require('react-dom').createPortal(
        h('div', { className: 'dshWbModalBackdrop', 'data-window-drag-exclude': true, onClick: onClose },
          h('div', { ref: dialogRef, className: 'dshWbModal', role: 'dialog', 'aria-modal': 'true', 'aria-label': both(`${entry.title || tr('工作台')} 详情`, `${entry.title || tr('工作台')} details`), tabIndex: -1, onClick: (event) => event.stopPropagation() },
            h('div', { className: 'dshWbActions', style: { marginBottom: 14 } },
              h('h2', { style: { fontSize: 18, lineHeight: '26px', flex: 1, display: 'flex', alignItems: 'center', gap: 8 } }, h('span', { className: 'dshWbCardIcon', 'aria-hidden': true }, h(WorkbenchIcon, { entry, size: 16 })), h(EntryTitle, { entry })),
              h(Button, { autoFocus: true, onClick: onClose }, tr('关闭'))
            ),
            h(ScreenshotGallery, { entry }),
            entry.description && h('p', null, entry.description),
            h(EntryMeta, { entry }),
            h('p', { className: 'dshWbMuted' }, both(`适用人群：${entry.audience || tr('暂无')}。${entry.requirements || ''}`, `Audience: ${entry.audienceEn || entry.audience || tr('暂无')}. ${entry.requirementsEn || entry.requirements || ''}`))
          )
        ),
        document.body
      )
    }
    function ConfirmMarketUpdate({ entry, risk, disabled, onCancel, onConfirm }) {
      const dialogRef = React.useRef(null)
      const dismiss = () => { if (!disabled) onCancel() }
      useDialogFocus(true, dismiss, dialogRef)
      return require('react-dom').createPortal(
        h('div', { className: 'dshWbModalBackdrop', 'data-window-drag-exclude': true, onClick: dismiss },
          h('div', { ref: dialogRef, className: 'dshWbModal dshWbConfirm', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dsh-wb-replacement-title', 'aria-describedby': 'dsh-wb-replacement-description', tabIndex: -1, onClick: event => event.stopPropagation() },
            h('div', { className: 'dshWbConfirmIcon', 'aria-hidden': true }, h(MarketIcon, { name: 'refresh', size: 18 })),
            h('h2', { id: 'dsh-wb-replacement-title', style: { fontSize: 18, lineHeight: '26px' } }, both(`更新「${entry.title || entry.id}」？`, `Update “${entry.title || entry.id}”?`)),
            h('p', { id: 'dsh-wb-replacement-description', className: 'dshWbMuted' }, tr(risk === 'local' ? '当前工作台来自本地开发。更新将改用市场发布的代码，本地修改不会带入新版本。请先备份安装目录中的重要文件。' : '检测到当前安装内容已被修改。更新将改用市场发布的代码，请先备份需要保留的修改。')),
            h('div', { className: 'dshWbActions' }, h(Button, { autoFocus: true, disabled, onClick: dismiss }, tr('取消')),
              h(Button, { primary: true, disabled, onClick: onConfirm }, tr('确认更新'))))), document.body)
    }
    function ConfirmRemoveModal({ entry, disabled, uninstall, nativeUninstall, recordOnly, onCancel, onConfirm }) {
      const dialogRef = React.useRef(null)
      const dismiss = () => { if (!disabled) onCancel() }
      useDialogFocus(!!entry, dismiss, dialogRef)
      if (!entry) return null
      return require('react-dom').createPortal(
        h('div', { className: 'dshWbModalBackdrop', 'data-window-drag-exclude': true, onClick: dismiss },
          h('div', { ref: dialogRef, className: 'dshWbModal dshWbConfirm', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dsh-workbench-remove-title', 'aria-describedby': 'dsh-workbench-remove-description', tabIndex: -1, onClick: (event) => event.stopPropagation() },
            h('div', { className: 'dshWbConfirmIcon', 'aria-hidden': true }, h(MarketIcon, { name: 'remove', size: 18 })),
            h('h2', { id: 'dsh-workbench-remove-title', style: { fontSize: 18, lineHeight: '26px' } }, both(`${uninstall || nativeUninstall ? tr('卸载') : tr('移除')}「${entry.title || entry.id}」？`, `${uninstall || nativeUninstall ? tr('卸载') : tr('移除')} “${entry.title || entry.id}”?`)),
            h('p', { id: 'dsh-workbench-remove-description', className: 'dshWbMuted' }, uninstall ? tr('这会卸载从市场安装的工作台，并移除左侧固定入口，重启 Harness 后生效。已有会话、项目文件和工作台笔记都会保留，之后重新安装仍可继续使用。') : nativeUninstall ? tr('这会从当前 Profile 卸载工作台插件，并移除左侧固定入口。若插件无法立即卸载，重启 Harness 后生效。已有会话、项目文件和工作台笔记都会保留。') : recordOnly ? tr('这会移除工作台安装记录和左侧固定入口。已有会话、项目文件和工作台笔记都会保留，之后重新安装仍可继续使用。') : tr('这会移除本地工作台和左侧固定入口。已有会话、项目文件和工作台笔记都会保留，之后重新安装仍可继续使用。')),
            h('div', { className: 'dshWbActions' },
              h(Button, { autoFocus: true, disabled, onClick: dismiss }, tr('取消')),
              h(Button, { className: 'dshWbBtn dshWbDanger', disabled, onClick: onConfirm }, uninstall || nativeUninstall ? tr('确认卸载') : tr('确认移除'))))),
        document.body)
    }
    function developmentWorkbenchAgentPrompt(english = isEnglish()) {
      if (english) return `I want to build and use a DSH Desktop workbench locally, without uploading or submitting it. This generic instruction does not contain business requirements; do not choose a workbench concept from it. You may use your own development process; DSH does not control that process.

${DEVELOPMENT_EN_READING} Reuse the requirements I explicitly provided in this conversation. Ask only one necessary question at a time; do not repeat information I already gave or use a fixed questionnaire. If the name is unknown, first ask “What would you like to call this workbench?”; a provisional name is fine and must not block implementation. Then fill gaps about the intended users, main functions, or business scenario based on context. If the core workflow is unclear, suggest a minimal flow based on my answers and let me confirm or adjust it; do not require a complete requirements form. Start when the business goal and minimal scope are sufficiently clear and confirmed. You may inspect directories, existing documentation, and uncommitted changes read-only, but names, examples, or existing code do not establish my intent by themselves. While the business intent or scope is unclear, wait for my answer to the current question. Until then, do not create or change business code, UI, or package files, and do not build, pack, install, or submit. With an empty directory and no business goal, stop after asking; a name alone is not a business brief.

Local development and installation require no GitHub account, repository or repository URL. Omit repository for local-only workbenches; DSH derives their stable identity from the client package name. Never ask the user to create a repository to install locally.

Use business language for requirements discovery, layout suggestions, confirmation choices, and installation or completion status, such as “Show the business content on a full page and open AI conversation when needed” or “Talk while viewing supporting information.” Do not ask ordinary users to confirm code fields such as \`customFrame\`, \`register()\`, \`repository\`, \`dshHomePath\`, or \`reconcileLocalProviders\`, internal identities, or placeholder repository URLs; do not present lengthy implementation details as choices. The Agent handles technical fields during development under this standard. Missing publication identity must not block confirmed local development, and a real repository must never be fabricated. Ask only for practical information affecting the business or installation, such as “Which folder should hold the data?” Explain technical details briefly when the user asks. Lead completion reports with what works, actual operations tested, and items still pending verification; put changed files and technical checks in a short appendix, then end with the usage handoff required below.

Development execution (for the Agent): Once requirements are clear, define the smallest business flow and preserve existing uncommitted changes. Under Section 4, choose a standard split or \`customFrame\` and design first use without a session: do not default the product design to a persistent conversation pane. Recommend a business-first full page for content review, renovation management, reports, or dashboards; create or restore a conversation and display it only when the user requests AI help. A standard split suits conversation-led tasks or compact companion tools. If the primary task is unclear, suggest layouts and confirm it with the user. In a split, check the host generic guidance beside the business panel. With \`customFrame\`, provide your own first-use action and place the host-provided \`conversation\` node when needed. Then implement the package format in Section 3 (the package.json dsh fields, cordis.patch.yml, server and client entries), workbench behavior, and UI; run relevant tests and builds. If scripts/check-workbench-package.mjs exists, use it to verify the package. Make the business area responsive to its own container width, not only window breakpoints. Check first entry without a session, an owned session, expanded and collapsed sidebar, and a narrow window. Use realistic Chinese and English content to catch single-character vertical wrapping, clipped controls, and page-wide horizontal overflow; preserve host shared entrances.

Then install the workbench in this DSH Desktop using an installation method actually supported by this version; do not ask me to re-enter project information. After building and verifying the archive, the model calls install_local_workbench({ path: "<absolute local .tgz path>", replace: false }) directly. This uses Plugin Manager installBundle; users do not enter paths or operate an installation page. Pass replace: true only for an authorized update of the same workbench. Inspect application: verify the UI for applied; only restart-required calls for restarting Harness. Failed, cancelled and overridden do not mean applied. If you are running inside the DSH Desktop session that needs restarting, do not close or restart DSH Desktop or Harness yourself, and do not use process probes such as \`ps\` or \`pgrep\` to manage the restart. After the user restarts Harness, offer two optional paths: (1) Try it directly: expand the sidebar, click the current workbench name / switch area to the right of “Workbenches” at the upper left, and select the new workbench. If it is missing, check its entry and running state in Workbench Market → Installed, then switch after it loads or is enabled. New local workbenches are added to the switch menu automatically when loaded; there is no separate “Add” button. (2) Continue Agent verification: return to the original development conversation and tell the Agent “Restart complete”; the Agent then follows Section 8 to check loading, the installed list, the switch entry, and the real business UI. I may try it independently without returning to the conversation. Checks the Agent has not actually performed remain pending verification; installation success does not mean all acceptance checks passed. If you run outside the target app, follow the normal restart process.

If this Desktop version has no supported local installation method, or you cannot operate it, keep the verified package and precisely state which steps remain; do not claim it loaded. Report changed files, self-test results, actual loading state, and unverified items.

After every workbench development handoff, the final response must end with a prominent three-point “What to do next” block, after all change descriptions, self-test results, file links, and technical appendices. Do not leave the reminder only at the beginning, and do not append any content after these three points:
1. Development result: Use the actual workbench name and state the development and installation status. Say “Developed and installed locally” only when both actually succeeded; if development is incomplete or installation failed, explain the blocker honestly. Do not claim it loaded or all acceptance checks passed.
2. How to restart: When installation succeeded and a restart is needed, ask the user to wait until the current task finishes, then click “Restart now” in the top banner or choose Harness → Restart Harness; normally only Harness needs restarting, without quitting DSH Desktop. Suggest fully quitting and reopening DSH Desktop only if Harness restart does not load the workbench and troubleshooting confirms this is needed. Do not close or restart the app the user is working in yourself. If no restart is needed or installation is incomplete, say so; do not present restarting as a fix for failed installation.
3. Where to open it: After restarting, expand the sidebar and use the current name / switch area beside “Workbenches” at the upper left to select the newly created workbench (give its actual name). If missing, go to Workbench Market → Installed, find the entry marked “Local,” and check its running state; switch after it loads or is enabled. The user can try it directly, or optionally return to the original conversation and say “Restart complete” for continued verification; returning to the conversation is not required to use it. If installation is incomplete, state that this entry remains unconfirmed until installation and loading succeed.`
      return `我想在本机制作和使用一个 DSH Desktop 工作台，不需要上传或投稿。这条通用指令没有提供业务需求，不能据此直接决定做什么工作台。你可以使用自己的开发流程，DSH 不控制开发过程。

${DEVELOPMENT_GUIDE_READING}先复用我在当前对话中明确提供的需求。每次只问一个必要问题，不重复已提供的信息，不使用固定问卷。名称未知时先问“这个工作台想叫什么名字？”，允许暂定名，名称不应阻碍开工；再按已有上下文补问目标使用者、主要功能或业务场景。核心流程不清楚时，根据我的回答给出最小流程建议，让我确认或调整，不要求我填全需求表。业务目标和最小范围足够明确并经确认后即可开始。可以只读检查项目目录、已有说明和未提交更改，但目录名、示例或现有代码不能自行当作我的开发意图。业务意图或范围仍不清楚时，等待我回答当前问题；此前不要创建或修改业务代码、界面或包文件，也不要构建、打包、安装或投稿。空目录且没有业务目标时，到提问为止；只回答了名称不等于确认业务需求。

本地开发和安装无需 GitHub 账号、仓库或仓库 URL。纯本地工作台省略 repository，由 DSH 按客户端包名生成稳定身份。不得要求用户为本地安装创建仓库。

需求引导、布局建议、确认选项以及安装和完成状态都使用业务语言，例如“整页展示业务内容，需要时再打开 AI 对话”或“边对话边查看辅助资料”。不要要求普通用户确认 \`customFrame\`、\`register()\`、\`repository\`、\`dshHomePath\`、\`reconcileLocalProviders\` 等代码字段、内部身份或占位仓库地址，也不要大段呈现内部实现后让用户选择。技术字段由 Agent 在开发执行时按本规范处理；缺少发布身份不能阻断已明确的本地开发，不得捏造真实仓库。确实需要用户提供信息时，只询问影响业务或安装的实际问题，例如“要保存在哪个文件夹？”；用户主动询问技术细节时再简短解释。完成汇报先说明能做什么、哪些操作已实测和哪些仍待验证，修改文件与技术检查作为简短附录，最后按下方要求提示用户如何开始使用。

开发执行（由 Agent 处理）：需求明确后，确定最小业务流程，不要覆盖已有的未提交更改。按规范第 4 节明确选择标准分栏或 customFrame，并设计首次无会话时的入口：不要把常驻会话区当作默认产品设计。内容审核、装修管理、报表、看板等优先建议业务整页；用户主动请求 AI 协助时才创建或恢复会话并显示会话区。对话主导或紧凑伴随工具适合标准分栏。主任务不明确时，先给用户布局建议并确认。标准分栏要检查宿主通用引导与业务面板并列的状态；customFrame 要自行提供首次使用入口，并在需要时放置宿主的 conversation 节点。再按规范第 3 节完成包格式（package.json 的 dsh 字段、cordis.patch.yml、服务端和客户端入口），实现工作台功能和界面，运行相关测试与构建；若存在 scripts/check-workbench-package.mjs，用它校验工作台包。业务区按自身容器宽度重排，不只依赖整窗断点。分别检查首次无会话、已关联会话、侧栏展开/收起及较窄窗口，用真实长度的中英文内容确认没有单字竖排、控件裁切或整页横向溢出，并保留宿主公共入口。

完成后，按当前可用的插件安装方式把工作台装到我这台 DSH Desktop，不要让我重新填写项目信息。模型完成构建和包校验后，直接调用 install_local_workbench({ path: "<本机 .tgz 绝对路径>", replace: false })，内部统一使用 Plugin Manager 的 installBundle，无需用户填写路径或操作安装页面。更新用户已授权修改的同名工作台时传 replace: true。读取 application：applied 时直接核验界面，只有 restart-required 才提示用户重启 Harness；失败、取消和 overridden 不算已生效。若你正运行在这台需要重启的 DSH Desktop 会话内，不要自行关闭或重启 DSH Desktop、Harness，也不要用 ps、pgrep 等进程探测来尝试管理重启；用户重启 Harness 后，给用户两条可选路径：① 直接试用：展开左侧栏，点击左上角「工作台」右侧的当前工作台名称／切换区域，选择新工作台；若未显示，进入工作台市场的「已安装」检查条目和运行状态，加载或启用成功后再切换。新本地工作台加载后会自动加入切换菜单，不存在单独的「添加」按钮。② 继续 Agent 验收：回到原开发对话告诉 Agent「重启好了」，由 Agent 按第 8 节继续检查加载、已安装列表、切换入口和真实业务界面。用户可自行试用，不必返回对话；Agent 尚未实测的项目仍标为待验证，安装成功不能表述为全部验收通过。按规范第 8 节“本地自测清单”分别记录「已安装的工作台」、左侧入口和界面证据。若你运行在目标应用之外，可按正常重启流程操作。

若当前版本没有可用的本地安装方式，或你不能操作这台 DSH Desktop，请保留经过校验的包，准确说明缺少的步骤，不要声称已加载。报告修改的文件、自测结果、实际加载状态和未验证的项目。

每次完成工作台开发后，最终回复必须以醒目的「接下来怎么用」三点提示收尾，放在所有修改说明、自测结果、文件链接和技术附录之后；不能只在开头提醒，也不能在这三点之后追加内容：
1. 开发结果：用工作台实际名称说明已完成的开发和安装状态。只有确实完成开发并安装后才能说“已开发好并安装到本机”；未完成或安装失败时如实说明卡在哪里，不得声称已加载或全部验收通过。
2. 如何重启：安装成功且需要重启时，请用户等当前任务结束后，点击顶部提示中的「立即重启」，或使用菜单「Harness → 重启 Harness」；通常只需重启 Harness，无需退出 DSH Desktop。只有重启 Harness 后仍未正常加载且排查确认需要时，才建议完整退出并重新打开 DSH Desktop。不得自行关闭或重启用户正在使用的应用；无需重启或安装未完成时如实说明，不把重启当作安装失败的解决办法。
3. 去哪里打开：重启后，展开左侧栏，在左上角「工作台」右侧的当前名称／切换区域，选择刚制作的工作台（写出实际名称）。若没看到，进入「工作台市场 → 已安装」查找带「本地」标识的条目并检查运行状态，加载或启用成功后再切换。用户可以直接试用；如需继续验收，也可以回到原对话说「重启好了」，不必返回对话才能使用。安装未完成时明确此入口仍待安装和加载后确认。`
    }
    // One line, no Markdown or YAML syntax: the text lands in a prompt and a PR body.
    const categorySuggestion = (value) => String(value || '').replace(/[\r\n`"'<>{}\[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 20)
    function categoryInstruction(category, suggestion) {
      if (!category?.id) return '分类按市场仓库 data/categories.json 选最贴切的一个。'
      const wanted = category.id === 'other' && categorySuggestion(suggestion)
      return `category 填 ${category.id}（${category.name}），这是作者自己选的分类，不要改成别的。${wanted ? `现有分类都不合适，请在 PR 描述里写一句“建议新增分类：${wanted}”，由市场维护者决定是否新增。` : ''}`
    }
    function englishCategoryInstruction(category, suggestion) {
      if (!category?.id) return 'Choose the best category from market repository data/categories.json.'
      const wanted = category.id === 'other' && categorySuggestion(suggestion)
      return `Set category to ${category.id} (${category.names?.en || category.name}); the author selected it, so do not replace it. ${wanted ? `In the PR description, suggest a new category: ${wanted}. Market maintainers decide whether to add it.` : ''}`
    }
    function submissionWorkbenchAgentPrompt({ category, suggestion, english = isEnglish() } = {}) {
      if (english) return `I want to submit an existing DSH Desktop workbench to the public Workbench Market. First verify its project, final installable version, real local installation and testing, and a repository I am authorized to publish. This generic instruction does not imply those prerequisites are done. If project or acceptance evidence is missing, explain and perform the checks you can; do not invent verification or submit prematurely.

${ACCEPTANCE_EN_READING} Confirm the repository and content to publish. Do not expose credentials, business data, or unauthorized private code. Once submission prerequisites and publication scope are confirmed, follow the standard's listing process: commit code to my own public GitHub repository and choose the source-only, GitHub Release, or npm path based on an actual installable source. Read real project scripts and tool help before running commands; do not invent release commands.

Then submit one PR to ${WORKBENCH_MARKET_REPO}, adding only data/workbenches/<owner>__<repo>.yml. Follow its catalog/README.md: url, name, category, description.zh, and description.en are required; screenshots contains 1–5 genuine image URLs in my repository; tarball may be specified for a Release package. ${englishCategoryInstruction(category, suggestion)} Do not fill in version, npm package name, or checksum, or edit generated files. Use GitHub web or gh only as already authorized. If login or authorization to publish is missing, finish the safe preparation and state precisely what is needed.

Before submitting, verify every item in Section 6's acceptance checklist. The PR begins review; local submission status is not saved. Say “submitted” only with a real PR URL. Say “listed” only after merge and after the market catalog contains the entry. Finally report the release URL, PR URL, catalog visibility, acceptance evidence, and remaining work.`
      return `我想将已有的 DSH Desktop 工作台投稿到公共工作台市场。请先核实工作台项目、最终可安装版本、本机安装实测结果和我有权公开的仓库；这条通用指令不代表这些前提已经完成。若项目或验收证据缺失，先说明并完成能做的检查，不要凭空声称已验证或直接提交。

${ACCEPTANCE_READING}先确认要公开的仓库和内容，不得公开密钥、业务数据或未经授权的私有代码。确认投稿前提和公开范围后，按规范的上架流程，把代码提交到我自己的公开 GitHub 仓库，并根据项目已有的可安装来源选择仅源码、GitHub Release 或 npm 路径。先读取项目真实脚本和工具帮助，不要编造发布命令。

然后向 ${WORKBENCH_MARKET_REPO} 提交一个 PR，只新增 data/workbenches/<owner>__<repo>.yml。格式以该仓库的 catalog/README.md 为准：url、name、category、description.zh 和 description.en 必填，screenshots 填 1–5 张我仓库里的真实截图地址，没有 npm 时可以填 tarball。${categoryInstruction(category, suggestion)}不要填写版本、npm 包名或校验值，也不要修改生成的文件。使用我已经授权的 GitHub 网页或 gh；缺少登录或公开授权时，先完成能完成的部分，再准确说明缺什么。

提交前按规范第 6 节的验收清单逐项自查。提交 PR 就是进入审核，本机不保存投稿状态。只有拿到真实 PR URL 才能说“已提交”；PR 合并且市场目录能读到条目后才能说“已上架”。最后给我发布地址、PR URL、目录是否可见、验收证据和仍未完成的事项。`
    }
    function submissionAgentPrompt(mode = 'development') {
      return mode === 'submission' ? submissionWorkbenchAgentPrompt() : developmentWorkbenchAgentPrompt()
    }
    async function copySubmissionPrompt(text, targetWindow = window) {
      if (targetWindow.navigator?.clipboard?.writeText) return targetWindow.navigator.clipboard.writeText(text)
      const textarea = targetWindow.document.createElement('textarea')
      textarea.value = text
      textarea.setAttribute('readonly', '')
      Object.assign(textarea.style, { position: 'fixed', opacity: '0', pointerEvents: 'none' })
      targetWindow.document.body.appendChild(textarea)
      textarea.select()
      try {
        if (!targetWindow.document.execCommand?.('copy')) throw new Error('浏览器未允许复制。')
      } finally { textarea.remove() }
    }
    const SUBMISSION_STATUS_TEXT = {
      open: '审核中：PR 已提交，正在等待检查和维护者审核。',
      draft: '草稿：PR 还是草稿状态，标记为可审核后才会进入审核。',
      'changes-requested': '需修改：审核者要求修改，请在 GitHub 上查看意见并更新 PR。',
      merged: '已合并：市场目录更新后，工作台就会出现在工作台市场中。',
      closed: '已关闭：这个 PR 没有合并。可以在 GitHub 上查看原因。'
    }
    const SUBMISSION_STATUS_EN = {
      open: 'Under review: The PR is waiting for checks and maintainer review.',
      draft: 'Draft: Mark the PR ready for review to start the review process.',
      'changes-requested': 'Changes requested: Read the review on GitHub and update the PR.',
      merged: 'Merged: The workbench will appear after the market catalog updates.',
      closed: 'Closed: This PR was not merged. Check GitHub for details.'
    }
    function SubmissionStatus({ service }) {
      const [link, setLink] = React.useState('')
      const [result, setResult] = React.useState(null)
      const [error, setError] = React.useState('')
      const [checking, setChecking] = React.useState(false)
      const check = async (event) => {
        event.preventDefault()
        setChecking(true)
        setError('')
        setResult(null)
        try { setResult(await service.readSubmissionStatus(link)) }
        catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
        finally { setChecking(false) }
      }
      return h('form', { className: 'dshWbStatusForm', onSubmit: check },
        h('label', null, h('span', null, tr('AI 助手已提交上架申请（PR）？粘贴链接查看进度')),
          h('input', { type: 'url', value: link, placeholder: 'https://github.com/dataelement/awesome-dsh-workbench/pull/…', 'aria-label': tr('上架申请 PR 链接'), onChange: (event) => setLink(event.target.value) })),
        h(Button, { type: 'submit', disabled: checking || !link.trim() }, checking ? tr('正在查询…') : tr('查询')),
        h('div', { role: 'status', 'aria-live': 'polite', className: 'dshWbStatusResult' },
          error && h('p', { className: 'dshWbMuted' }, both(`无法查询：${error}`, `Could not check: ${error}`)),
          result && h('p', null, h('strong', null, `#${result.number} ${result.title}`), h('br'), (isEnglish() ? SUBMISSION_STATUS_EN : SUBMISSION_STATUS_TEXT)[result.status] || result.status, ' ',
            h('a', { href: result.url, target: '_blank', rel: 'noopener noreferrer' }, tr('在 GitHub 查看')))))
    }
    function sortMarketEntries(entries, sortBy) {
      const valueFor = (entry) => {
        if (sortBy === 'stars') return metricValue(entry.metrics?.githubStars?.value, entry.githubStars)
        if (sortBy === 'downloads') return metricValue(entry.metrics?.npmDownloads30d?.value, entry.metrics?.githubReleaseDownloads?.value, entry.installations, entry.installCount)
        if (sortBy === 'updated') {
          const timestamp = typeof entry.updatedAt === 'string' ? Date.parse(entry.updatedAt) : NaN
          return Number.isFinite(timestamp) ? timestamp : undefined
        }
        return typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : undefined
      }
      return entries.map((entry, index) => ({ entry, index, value: valueFor(entry) })).sort((left, right) => {
        if (left.value === undefined || right.value === undefined) return left.value === undefined ? (right.value === undefined ? left.index - right.index : 1) : -1
        const order = sortBy === 'name'
          ? left.value.localeCompare(right.value, isEnglish() ? 'en-US' : 'zh-CN', { numeric: true })
          : right.value - left.value
        return order || left.index - right.index
      }).map(({ entry }) => entry)
    }
    function FailureHint({ id, kind, detail }) {
      const label = kind === 'update' ? tr('更新失败') : kind === 'install' ? tr('安装失败') : tr('加载失败')
      const tooltipId = `dsh-wb-failure-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`
      return h('span', { className: 'dshWbFailureHint', role: 'status' },
        h('span', { className: 'dshWbFailureIcon', tabIndex: 0, 'aria-label': both(`${label}详情：${tr(detail)}`, `${label} details: ${tr(detail)}`), 'aria-describedby': tooltipId }, h(MarketIcon, { name: 'failure', size: 17 })),
        h('span', { id: tooltipId, className: 'dshWbFailureTooltip', role: 'tooltip', tabIndex: 0 }, `${label}：${tr(detail)}`))
    }
    const { Menu, Modal: InstallModal, Button: UiButton, IconDownloadOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives/client')
    function WorkbenchInstallMenu({ service, onInstalled }) {
      const t = service.ctx.locale.bind(INSTALL_NS)
      const { localInstall: install } = useWorkbench(service)
      const [menuOpen, setMenuOpen] = React.useState(false)
      const [uploadOpen, setUploadOpen] = React.useState(false)
      const busy = service.localInstallBusy()
      React.useEffect(() => {
        if (uploadOpen && install.phase === 'installed') {
          setUploadOpen(false)
          onInstalled()
        }
      }, [uploadOpen, install.phase, onInstalled])
      const chooseMethod = id => {
        setMenuOpen(false)
        if (id === 'conversation') service.run(service.startInstallConversation())
        else {
          if (install.phase === 'installed') service.updateLocalInstall({ phase: 'idle', file: null, requestId: null, pendingBuilds: [], error: '' })
          // Let the menu restore its trigger focus before the dialog captures it.
          setTimeout(() => setUploadOpen(true), 0)
        }
      }
      return h(React.Fragment, null,
        h(Menu, { open: menuOpen, onClose: () => setMenuOpen(false), align: 'end', portal: true, autoFocus: true,
          items: [{ id: 'conversation', label: t('chat') }, { id: 'upload', label: t('upload') }], onSelect: chooseMethod,
          anchor: h(UiButton, { 'data-dsh-wb-primitive': true, variant: 'outline', icon: h(IconDownloadOutlineRegular, { size: 16 }), disabled: busy, 'aria-haspopup': 'menu', 'aria-expanded': menuOpen, onClick: () => setMenuOpen(open => !open) }, t('title')) }),
        uploadOpen && h(UploadWorkbenchModal, { service, onClose: () => setUploadOpen(false), onInstalled: () => { setUploadOpen(false); onInstalled() } }))
    }
    function UploadWorkbenchModal({ service, onClose, onInstalled }) {
      const t = service.ctx.locale.bind(INSTALL_NS)
      const { localInstall: install } = useWorkbench(service)
      const [dragging, setDragging] = React.useState(false)
      const fileInput = React.useRef(null)
      const busy = service.localInstallBusy()
      const selectionLocked = service.localInstallUnresolved()
      const canInstall = install.file && ['selected', 'error', 'cancelled'].includes(install.phase)
      const dismiss = () => { if (!busy) onClose() }
      const chooseFiles = files => {
        if (selectionLocked || !files?.length) return
        if (files.length > 1) {
          service.updateLocalInstall({ phase: 'error', file: null, requestId: null, pendingBuilds: [], error: t('oneFile') })
          return
        }
        service.selectWorkbenchPackage(files[0])
      }
      return h(InstallModal, {
        open: true, onClose: dismiss, title: t('upload'), closeLabel: t('close'), description: t('uploadHelp'), className: 'dshWbInstallModal', contentClassName: 'dshWbInstallContent',
        footer: h(React.Fragment, null,
          h(UiButton, { variant: 'outline', disabled: busy, onClick: dismiss }, t('close')),
          selectionLocked && install.requestId && h(UiButton, { variant: 'outline', disabled: install.cancelling, onClick: () => void service.cancelWorkbenchPackageInstall() }, t('cancel')),
          install.phase === 'unknown' && h(UiButton, { variant: 'outline', disabled: busy, onClick: () => { if (!service.localInstallBusy()) onInstalled() } }, t('installed')),
          install.phase === 'unknown' && h(UiButton, { variant: 'primary', disabled: busy, onClick: () => void service.queryWorkbenchPackageInstall() }, t('query')),
          install.phase !== 'unknown' && h(UiButton, { variant: 'primary', disabled: !canInstall || busy, onClick: () => void service.installWorkbenchPackage(install.pendingBuilds) }, t(install.pendingBuilds.length ? 'approve' : install.phase === 'error' ? 'retry' : 'confirm')))
      }, h('div', { 'aria-busy': busy },
        h('input', { ref: fileInput, type: 'file', accept: '.tgz,.tar.gz', className: 'dshWbSrOnly', tabIndex: -1, 'aria-hidden': true, disabled: selectionLocked,
          onChange: event => { const files = [...(event.currentTarget.files || [])]; event.currentTarget.value = ''; chooseFiles(files) } }),
        h('button', { type: 'button', 'data-modal-autofocus': true, className: 'dshWbDropzone', 'data-dragging': dragging, disabled: selectionLocked,
          onClick: () => fileInput.current?.click(),
          onDragOver: event => { event.preventDefault(); if (!selectionLocked) setDragging(true) },
          onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false) },
          onDrop: event => { event.preventDefault(); setDragging(false); chooseFiles(event.dataTransfer.files) } },
          h(MarketIcon, { name: 'upload', size: 30 }), h('strong', null, install.file ? install.file.name : t('drop')), h('span', null, t('formats'))),
        h('div', { role: 'status', 'aria-live': 'polite' },
          install.phase === 'installing' && h('p', null, t(install.cancelling ? 'cancelling' : 'installing')),
          install.phase === 'querying' && h('p', null, t('querying')),
          install.phase === 'cancelled' && h('p', null, t('cancelled'))),
        (install.error || install.phase === 'unknown') && h('div', { role: 'alert' },
          h('p', null, t(install.phase === 'unknown' ? 'unknown' : 'failed')),
          install.error && h('details', null, h('summary', null, t('details')), h('pre', { className: 'dshWbInstallDiagnostic' }, install.error))),
        install.pendingBuilds.length > 0 && h('div', null, h('p', null, t('builds')), h('ul', null, ...install.pendingBuilds.map(name => h('li', { key: name }, name))))))
    }
    function Market({ service }) {
      useHostLocale(service)
      const { state, catalog, categories: marketCategories = [], ready, pending, installing, catalogLoaded, catalogError, catalogRefreshing, checkingUpdates, native, togglingPlugin, removingPlugin, removedWorkbenchIds = [] } = useWorkbench(service)
      const workbenchEnabled = React.useSyncExternalStore(workbenchPreference.subscribe.bind(workbenchPreference), workbenchPreference.getSnapshot.bind(workbenchPreference))
      const [requestedTab, setTab] = React.useState(null)
      const marketCollections = service.getMarketCollections()
      const marketTabs = service.getMarketTabs()
      const collectionIds = marketTabs.map(collection => collection.id)
      const tab = requestedTab === 'submit' || collectionIds.includes(requestedTab) ? requestedTab : collectionIds[0] || 'market'
      const [search, setSearch] = React.useState('')
      const [category, setCategory] = React.useState('all')
      const [sortBy, setSortBy] = React.useState('stars')
      const [detail, setDetail] = React.useState(null)
      const [removing, setRemoving] = React.useState(null)
      const [openPrompt, setOpenPrompt] = React.useState(null)
      const [copyStatus, setCopyStatus] = React.useState(null)
      const [submitCategory, setSubmitCategory] = React.useState('')
      const [categoryIdea, setCategoryIdea] = React.useState('')
      const [replacing, setReplacing] = React.useState(null)
      const PAGE_SIZE = 24
      const [visibleCount, setVisibleCount] = React.useState(PAGE_SIZE)
      if (typeof React.useEffect === 'function') {
        React.useEffect(() => { setVisibleCount(PAGE_SIZE) }, [tab, search, category, sortBy])
      }
      const installMarket = (entry) => {
        const bundle = service.native.bundles[service.pluginFor(entry)]
        if ((entry.installed || (bundle && bundle.installed !== false) || service.installedVersionFor(entry)) && service.updateRiskFor(entry)) setReplacing({ entry, risk: service.updateRiskFor(entry) })
        else service.run(service.installFromMarket(entry.catalogId || entry.id).catch(error => {
          const risk = confirmationRisk(error)
          if (!risk) throw error
          setReplacing({ entry, risk })
        }))
      }
      if (!workbenchEnabled) return h('section', { className: 'dshWb dshWbMarket', 'aria-label': tr('工作台市场') },
        h('div', { className: 'dshWbDisabledHint' }, h('h1', null, tr('工作台功能已关闭')), h('p', { className: 'dshWbMuted' }, tr('可在 设置 → 通用 中重新开启。'))))
      const createText = service.ctx.locale?.bind ? service.ctx.locale.bind(CREATE_NS) : key => createCopy[isEnglish() ? 'en' : 'zh'][key]
      const developmentPrompt = developmentWorkbenchAgentPrompt()
      const completeDevelopmentPrompt = developmentPrompt + '\n\n' + createText('starter')
      const chosenCategory = marketCategories.find((item) => item.id === submitCategory)
      const submissionPrompt = submissionWorkbenchAgentPrompt({ category: chosenCategory, suggestion: categoryIdea })
      const disabled = !ready || pending > 0 || service.blocked
      const added = state.added
      const favorites = state.favorites || []
      const unavailableEntry = (id) => ({ id, title: id, category: tr('其他'), categoryId: 'other', unavailable: true, description: both('提供此工作台的插件当前未加载。', 'The plugin for this workbench is not loaded.'), loadFailure: both('工作台插件当前未加载。', 'The workbench plugin is not loaded.') })
      const localizedCatalog = catalog.map((entry) => displayEntry(tab === 'mine' ? service.installedEntry(entry) : entry))
      const marketEntries = localizedCatalog.filter((entry) => entry.listed === true)
      const installedEntries = [
        ...added.filter((id) => !removedWorkbenchIds.includes(id) &&
          (localizedCatalog.some((entry) => entry.id === id) || !service.hasUsablePackageAlias(id, catalog)))
          .map((id) => localizedCatalog.find((entry) => entry.id === id) || unavailableEntry(id)),
        ...localizedCatalog.filter((entry) => entry.installed && !added.includes(entry.id))
      ]
      const allEntries = tab === 'mine'
        ? installedEntries
        : tab === 'favorites'
          ? favorites.map((id) => localizedCatalog.find((entry) => entry.catalogId === id || entry.id === id) || unavailableEntry(id))
          : tab === 'market' ? marketEntries : []
      const activeCollection = marketCollections.find(collection => collection.id === tab)
      const collectionRenderer = activeCollection?.render
      const defaultControls = activeCollection?.controls !== false
      const categoryKey = (entry) => entry.categoryId || (entry.local ? 'local' : entry.categoryNames?.zh || entry.category || 'other')
      const categories = [{ id: 'all', name: tr('全部') }, ...[...new Set(allEntries.map(categoryKey))].map((id) => ({ id, name: id === 'local' ? tr('本地') : allEntries.find((entry) => categoryKey(entry) === id)?.category || tr('其他') }))]
      // Hidden host controls must not keep filtering the product's default cards.
      const query = defaultControls ? search.toLowerCase().trim() : ''
      const effectiveCategory = defaultControls ? category : 'all'
      const entries = sortMarketEntries(allEntries.filter((entry) => (effectiveCategory === 'all' || categoryKey(entry) === effectiveCategory) && `${entry.title || ''} ${entry.titleEn || ''} ${entry.name || ''} ${entry.description || ''} ${entry.descriptionEn || ''} ${entry.author || ''} ${entry.category || ''} ${entry.categoryNames?.zh || ''}`.toLowerCase().includes(query)), defaultControls ? sortBy : 'stars')
      const displayedEntries = entries.slice(0, visibleCount)
      const hasMore = visibleCount < entries.length
      const selected = (tab === 'mine' ? catalog.map(displayEntry) : allEntries).find((entry) => (entry.catalogId || entry.id) === detail)
      const removingEntry = allEntries.find((entry) => entry.id === removing) || localizedCatalog.find((entry) => entry.id === removing)
      const removingStale = removingEntry && service.staleRecordFor(removingEntry)
      const selectCollection = (value) => { setTab(value); setCategory('all'); setDetail(null); setVisibleCount(PAGE_SIZE) }
      const navigateCollections = (event) => {
        const values = collectionIds
        const current = values.indexOf(tab)
        let next = current
        if (event.key === 'ArrowRight') next = (current + 1) % values.length
        else if (event.key === 'ArrowLeft') next = (current - 1 + values.length) % values.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = values.length - 1
        else return
        event.preventDefault()
        selectCollection(values[next])
        requestAnimationFrame(() => document.getElementById(`dsh-workbench-${values[next]}-tab`)?.focus())
      }
      const copyPrompt = async (text) => {
        try { await copySubmissionPrompt(text); setCopyStatus({ id: `${Date.now()}-${Math.random()}`, text: tr('已复制'), tone: 'success' }) }
        catch { setCopyStatus({ id: `${Date.now()}-${Math.random()}`, text: tr('复制失败，请展开指令手动复制。'), developmentFallback: text === completeDevelopmentPrompt }) }
      }
      const renderDefault = () => h(React.Fragment, null,
          h('div', { className: 'dshWbGrid', 'data-tab': tab }, displayedEntries.map((entry) => {
            const catalogId = entry.catalogId || entry.id
            const isFavorite = favorites.includes(catalogId)
            const pluginName = service.pluginFor(entry)
            const activation = service.activationFor(entry)
            const bundle = pluginName && native?.bundles?.[pluginName]
            const hasNativeControl = !!bundle && !bundle.readOnlyReason && !bundle.error
            const localRemoval = !entry.listed ? service.localRemovalStatus(entry) : null
            const staleRecord = service.staleRecordFor(entry)
            const orphanRecord = entry.unavailable && !pluginName && !service.marketInstallFor(entry.id)
            const canUninstall = orphanRecord || staleRecord || (localRemoval ? localRemoval.removable : !!service.marketInstallFor(entry.id) || (native?.status === NATIVE_STATUS.ready && !!bundle && bundle.installed !== false && bundle.removable === true))
            const removalLabel = orphanRecord ? tr('移除失联记录') : staleRecord ? tr('移除残留记录') : tr('卸载')
            const installed = !removedWorkbenchIds.includes(catalogId) && !service.marketInstallUnconfirmed(entry) && (entry.pendingRestart || entry.pendingReload || (native?.status === NATIVE_STATUS.ready && pluginName
              ? !!bundle && bundle.installed !== false
              : entry.installed || !!service.installRecordFor(catalogId)))
            // Native inventory describes the package actually on disk. The market
            // record survives a stopped provider; the listing is for uninstalled cards.
            const installedVersion = service.installedVersionFor(entry)
            const marketVersion = entry.listed && (entry.listedVersion || entry.version)
            const deviceVersionText = typeof installedVersion === 'string' && installedVersion.trim()
            const marketVersionText = typeof marketVersion === 'string' && marketVersion.trim()
            const cardVersion = tab === 'mine' ? deviceVersionText : marketVersionText
            const bothVersions = installed && deviceVersionText && marketVersionText && deviceVersionText !== marketVersionText
            const versionText = bothVersions
              ? `${tr('本机')} v${deviceVersionText} · ${tr('市场')} v${marketVersionText}`
              : cardVersion && `v${cardVersion}`
            const updateAvailable = installed && service.updateAvailableFor(entry)
            const awaitingRestart = installed && service.pendingRestart.has(catalogId)
            const awaitingReload = installed && service.pendingReload.has(catalogId)
            const updating = installed && installing === catalogId
            const installedFailure = installed && !!entry.loadFailure
            const canRetryInstalled = installedFailure && entry.failureKind !== 'update' && entry.listed && !!entry.distribution && !updateAvailable && !awaitingRestart && !awaitingReload
            const showUpdate = (updateAvailable || updating || awaitingRestart || awaitingReload || (installedFailure && entry.failureKind === 'update')) && !canRetryInstalled
            const updateLabel = awaitingRestart ? tr('重启后生效') : awaitingReload ? tr('刷新后生效') : updating ? tr('更新中…') : tr('更新')
            const updateTitle = awaitingRestart ? both(`${entry.title}安装完成，重启 Harness 后生效`, `${entry.title} installed. Restart Harness to apply.`) : awaitingReload ? both(`${entry.title}安装完成，刷新页面后生效`, `${entry.title} installed. Reload the page to apply.`) : updating ? both(`正在更新${entry.title}`, `Updating ${entry.title}`) : both(`${updateLabel}${entry.title}至 v${entry.listedVersion}`, `Update ${entry.title} to v${entry.listedVersion}`)
            return h('article', { key: catalogId, className: 'dshWbCard' },
              h('div', { className: 'dshWbMedia' }, h('button', { type: 'button', className: 'dshWbMediaOpen', 'aria-describedby': `dsh-wb-preview-tooltip-${catalogId}`, 'aria-label': both(`查看${entry.title}详情`, `View ${entry.title} details`), onClick: () => setDetail(catalogId) }, h(Preview, { entry }), h('span', { className: 'dshWbMediaZoom', 'aria-hidden': true }, h(MarketIcon, { name: 'zoom', size: 18 }))), h('span', { id: `dsh-wb-preview-tooltip-${catalogId}`, className: 'dshWbControlTooltip', role: 'tooltip' }, tr('查看详情'))),
              h('div', { className: 'dshWbCardBody' },
                h('div', { className: 'dshWbCardTitle' }, h('h2', null, h(EntryTitle, { entry })), tab === 'mine' && service.isLocalEntry(entry) && h('span', { className: 'dshWbCategory' }, tr('本地')), tab === 'mine' && h('span', { className: 'dshWbControlHint dshWbSwitchHint' }, h('button', { type: 'button', className: 'dshWbRunSwitch', role: 'switch', 'aria-checked': activation === 'on', 'aria-label': both(`${entry.title}运行状态`, `${entry.title} running state`), 'aria-describedby': `dsh-wb-switch-tooltip-${catalogId}`, disabled: disabled || !!togglingPlugin || !hasNativeControl || activation === 'unknown', onClick: () => service.run(service.setPluginEnabled(pluginName, activation !== 'on')) }), h('span', { id: `dsh-wb-switch-tooltip-${catalogId}`, className: 'dshWbControlTooltip', role: 'tooltip' }, activation === 'unknown' ? tr('原生插件状态暂不可用') : activation === 'on' ? tr('停用') : tr('启用')))),
                h('div', { className: 'dshWbAuthorRow' }, h(AuthorItem, { entry, showVersion: false }), versionText && h('span', { className: 'dshWbCardVersion' }, versionText)),
                h('div', { className: 'dshWbDescriptionHint' }, h('p', { className: 'dshWbMuted dshWbCardDescription' }, entry.description || tr('这个工作台暂时还没有填写介绍。'))),
                h('div', { className: 'dshWbActions' },
                  h('div', { className: 'dshWbCardVersionActions' },
                    h(EntryMetrics, { entry }),
                    showUpdate && h('button', { type: 'button', className: 'dshWbUpdate', title: updateTitle, 'aria-label': updateTitle, 'aria-busy': updating, disabled: disabled || !!installing || awaitingRestart, onClick: () => awaitingReload ? service.reloadPage() : installMarket(entry) }, h(MarketIcon, { name: 'refresh', size: 14 }), h('span', { className: 'dshWbUpdateText' }, updateLabel)),
                    installedFailure && FailureHint({ id: catalogId, kind: entry.failureKind, detail: entry.loadFailure }),
                    canRetryInstalled && h('button', { type: 'button', className: 'dshWbRetry', title: updating ? both(`正在重试安装${entry.title}`, `Retrying installation of ${entry.title}`) : both(`重试安装${entry.title}`, `Retry installing ${entry.title}`), 'aria-label': updating ? both(`正在重试安装${entry.title}`, `Retrying installation of ${entry.title}`) : both(`重试安装${entry.title}`, `Retry installing ${entry.title}`), 'aria-busy': updating, disabled: disabled || !!installing, onClick: () => installMarket(entry) }, h(MarketIcon, { name: 'refresh', size: 17 }))),
                  h('div', { className: 'dshWbCardControls' },
                  entry.listed === true && entry.repository && h('span', { className: 'dshWbControlHint' }, h('a', { className: 'dshWbRoundButton', href: entry.repository, target: '_blank', rel: 'noopener noreferrer', 'aria-describedby': `dsh-wb-github-tooltip-${catalogId}`, 'aria-label': both(`在 GitHub 查看${entry.title}`, `View ${entry.title} on GitHub`) }, h(MarketIcon, { name: 'github', size: 16 })), h('span', { id: `dsh-wb-github-tooltip-${catalogId}`, className: 'dshWbControlTooltip', role: 'tooltip' }, tr('查看 GitHub'))),
                  (entry.listed === true || isFavorite) && h('span', { className: 'dshWbControlHint' }, h('button', { type: 'button', className: 'dshWbFavorite', 'aria-describedby': `dsh-wb-favorite-tooltip-${catalogId}`, 'aria-label': isFavorite ? both(`取消收藏${entry.title}`, `Remove ${entry.title} from favorites`) : both(`收藏${entry.title}`, `Add ${entry.title} to favorites`), 'aria-pressed': isFavorite, disabled: disabled, onClick: () => service.run(service.toggleFavorite(catalogId)) }, h(MarketIcon, { name: 'bookmark', size: 17 })), h('span', { id: `dsh-wb-favorite-tooltip-${catalogId}`, className: 'dshWbControlTooltip', role: 'tooltip' }, isFavorite ? tr(entry.listed === true ? '已收藏' : '取消收藏') : both('收藏', 'Favorite'))),
                  tab === 'mine' && !canUninstall && h('span', { className: 'dshWbFailureHint dshWbRemovalHint' },
                    h('span', { className: 'dshWbFailureIcon', tabIndex: 0, 'aria-label': tr(localRemoval?.reason) || tr('原生插件状态未知或不可卸载'), 'aria-describedby': `dsh-wb-uninstall-reason-${catalogId}` }, h(MarketIcon, { name: 'failure', size: 17 })),
                    h('span', { id: `dsh-wb-uninstall-reason-${catalogId}`, className: 'dshWbFailureTooltip', role: 'tooltip', tabIndex: 0 }, tr(localRemoval?.reason) || tr('原生插件状态未知或不可卸载'))),
                  entry.loadFailure && !installed && !updating
                    ? h(React.Fragment, null,
                      FailureHint({ id: catalogId, kind: entry.failureKind, detail: entry.loadFailure }),
                      !entry.unavailable && h('button', { type: 'button', className: 'dshWbRetry', title: installing === catalogId ? both(`正在重试安装${entry.title}`, `Retrying installation of ${entry.title}`) : entry.listed && entry.distribution ? tr('重试安装') : tr('重新加载'), 'aria-label': installing === catalogId ? both(`正在重试安装${entry.title}`, `Retrying installation of ${entry.title}`) : both(`${entry.listed && entry.distribution ? tr('重试安装') : tr('重新加载')}${entry.title}`, `${entry.listed && entry.distribution ? tr('重试安装') : tr('重新加载')} ${entry.title}`), 'aria-busy': installing === catalogId, disabled: disabled || !!installing, onClick: () => entry.listed && entry.distribution ? installMarket(entry) : service.run(service.load()) }, h(MarketIcon, { name: 'refresh', size: 17 })),
                      entry.failureKind === 'install' && !added.includes(entry.id) && !service.installs[catalogId] && (!bundle || bundle.installed === false) && h('button', { type: 'button', className: 'dshWbRetry', title: tr('清除失败提示'), 'aria-label': tr('清除失败提示'), onClick: () => service.clearInstallFailure(catalogId) }, h('span', { 'aria-hidden': true }, '×')))
                    : tab === 'mine'
                    ? h('button', { type: 'button', className: !entry.listed ? 'dshWbUninstall dshWbLocalUninstall' : 'dshWbUninstall', title: canUninstall ? both(`${removalLabel}${entry.title}`, `${removalLabel} ${entry.title}`) : tr(localRemoval?.reason) || tr('原生插件状态未知或不可卸载'), 'aria-label': both(`${removalLabel}${entry.title}`, `${removalLabel} ${entry.title}`), 'aria-describedby': !canUninstall ? `dsh-wb-uninstall-reason-${catalogId}` : undefined, disabled: disabled || !!removingPlugin || !canUninstall, onClick: () => setRemoving(entry.id) }, removalLabel)
                    : installed
                      ? h('span', { className: 'dshWbInstalled', role: 'status' }, tr('已安装'))
                      : entry.distribution
                        ? h(Button, { primary: true, disabled: disabled || !!installing, onClick: () => installMarket(entry) }, installing === catalogId ? tr('正在安装…') : tr('安装'))
                        : entry.listed === true && entry.repository && h('a', { className: 'dshWbBtn dshWbPrimary', href: entry.repository, target: '_blank', rel: 'noopener noreferrer' }, tr('查看安装说明'))))))
          }), entries.length === 0 && (tab !== 'market' || (ready && !catalogRefreshing) || catalogLoaded) && h('div', { className: 'dshWbEmpty' }, h('div', null,
            h('strong', null, tab === 'market' && !catalogLoaded && catalogError ? tr('市场目录暂不可用') : tab === 'favorites' && !search ? tr('还没有收藏工作台') : tab === 'mine' && !search ? tr('还没有安装工作台') : tr('没有找到匹配的工作台')),
            h('p', { className: 'dshWbMuted' }, tab === 'market' && !catalogLoaded && catalogError ? tr('请重试读取目录，或使用已安装的工作台。') : tab === 'favorites' && !search ? tr('把鼠标移到市场卡片上，点击书签即可收藏。') : tab === 'mine' && !search ? tr('到工作台市场选择一个工作台开始。') : tr('试试其他关键词或分类。'))))),
          hasMore && h('div', { className: 'dshWbMoreContainer' },
            h(Button, { className: 'dshWbBtn dshWbMore', onClick: () => setVisibleCount((current) => current + PAGE_SIZE) }, tr('加载更多')),
            h('p', { className: 'dshWbMoreCount' }, isEnglish() ? `Showing ${displayedEntries.length} of ${entries.length}` : `已显示 ${displayedEntries.length} / 共 ${entries.length} 个工作台`))
      )
      return h('section', { className: `dshWb dshWbMarket${detail != null || removing != null ? ' dshWbMarketModalOpen' : ''}`, 'aria-label': tr('工作台市场') },
        h('header', { className: 'dshWbMarketHeader', 'data-window-drag': true },
          h('div', { className: 'dshWbMarketHeaderText' },
            h('h1', null, tab === 'submit' ? tr('制作属于你的工作台') : tr('工作台')),
            h('p', { className: 'dshWbMuted' }, tab === 'submit' ? tr('跟着 AI 助手做出工作台，先在本机试用，满意后还可以上架分享。') : tr('有序组织专属界面、会话与资料')), tab !== 'submit' && (defaultControls || activeCollection?.search === true) && h('label', { className: 'dshWbSearch' }, h(MarketIcon, { name: 'search' }), h('input', { type: 'search', placeholder: tr('搜索名称、作者或分类'), 'aria-label': tr('搜索工作台'), value: search, onChange: (event) => { setSearch(event.target.value); setVisibleCount(PAGE_SIZE) } }))),
          h('div', { className: 'dshWbMarketHeaderActions' },
            h(WorkbenchInstallMenu, { service, onInstalled: () => { selectCollection('mine'); setSearch(''); setCategory('all') } }),

            h(UiButton, { 'data-dsh-wb-primitive': true, variant: tab !== 'submit' ? 'primary' : 'outline', className: 'dshWbCreate', icon: h(MarketIcon, { name: tab === 'submit' ? 'search' : 'plus' }), onClick: () => { setTab(tab === 'submit' ? 'market' : 'submit'); setDetail(null); setCopyStatus(null) } }, tab === 'submit' ? tr('返回工作台市场') : tr('制作我的工作台')))),
        h(Notice, { service, showCatalogStatus: true }),
        tab !== 'submit' && h('div', { className: 'dshWbToolbar' },
          h('div', { className: 'dshWbTabs' }, h('div', { role: 'tablist', 'aria-label': tr('工作台集合') },
            ...marketTabs.map(collection => h(Button, { key: collection.id, id: `dsh-workbench-${collection.id}-tab`, role: 'tab', tabIndex: tab === collection.id ? 0 : -1, 'aria-selected': tab === collection.id, 'aria-controls': `dsh-workbench-${collection.id}-panel`, onKeyDown: navigateCollections, onClick: () => selectCollection(collection.id) }, collection.renderLabel ? collection.renderLabel({ service, count: collection.id === 'favorites' ? favorites.length : collection.id === 'mine' ? installedEntries.length : undefined }) : collection.label || (collection.id === 'market' ? tr('市场') : collection.id === 'favorites' ? `${tr('我的收藏')} (${favorites.length})` : `${tr('已安装')} (${installedEntries.length})`))))),
          defaultControls && h('div', { className: 'dshWbBrowseTools' },
            h('span', { className: 'dshWbRefreshHint' }, h(Button, { className: 'dshWbBtn dshWbRefresh', 'aria-describedby': 'dsh-workbench-refresh-tooltip', 'aria-label': checkingUpdates ? tr('正在检查更新') : tab === 'mine' ? tr('检查更新') : tr('刷新目录'), 'aria-busy': catalogRefreshing || checkingUpdates, disabled: catalogRefreshing || checkingUpdates, onClick: () => service.run(tab === 'mine' ? service.checkUpdates() : service.refreshCatalog()) }, h(MarketIcon, { name: 'refresh', size: 17 })), h('span', { id: 'dsh-workbench-refresh-tooltip', className: 'dshWbControlTooltip', role: 'tooltip' }, checkingUpdates ? tr('正在检查更新') : tab === 'mine' ? tr('检查更新') : tr('刷新目录'))),
            h('label', { className: 'dshWbSort' }, h('select', { 'aria-label': tr('按分类筛选'), value: category, onChange: (event) => { setCategory(event.target.value); setVisibleCount(PAGE_SIZE) } }, categories.map((value) => h('option', { key: value.id, value: value.id }, value.id === 'all' ? tr('全部类型') : value.name)))),
            h('label', { className: 'dshWbSort' }, h('select', { 'aria-label': tr('工作台排序方式'), value: sortBy, onChange: (event) => { setSortBy(event.target.value); setVisibleCount(PAGE_SIZE) } },
              h('option', { value: 'stars' }, tr('Star 数量')),
              h('option', { value: 'downloads' }, tr('下载量')),
              h('option', { value: 'updated' }, tr('更新时间')),
              h('option', { value: 'name' }, tr('名称')))))),
        tab === 'submit' && h('section', { id: 'dsh-workbench-submit-panel', className: 'dshWbSubmit', 'aria-label': tr('制作我的工作台'), tabIndex: 0 },
          h('div', { className: 'dshWbSteps', 'aria-label': tr('工作台制作步骤') },
            h('div', { className: 'dshWbStep' },
              h('span', { className: 'dshWbStepNum' }, '1'),
              h('strong', null, createText('title')),
              h('p', null, createText('hint'), ' ', h('a', { href: developmentPageUrl(), target: '_blank', rel: 'noopener noreferrer' }, tr('工作台开发规范'))),
              h('div', { className: 'dshWbStepActions' },
                h(Button, { primary: true, disabled: disabled || !!service.workbenchCreation, onClick: () => service.run(service.createWorkbench(developmentPrompt)) }, createText(service.workbenchCreation ? 'creating' : 'create')),
                h('button', { type: 'button', className: 'dshWbStepLink', onClick: () => copyPrompt(completeDevelopmentPrompt) }, createText('copy'))),
              copyStatus?.developmentFallback && h('textarea', { className: 'dshWbPrompt', readOnly: true, value: completeDevelopmentPrompt, 'aria-label': tr('发给 AI 助手的开发指令'), onFocus: (event) => event.currentTarget.select() })),
            h('div', { className: 'dshWbStep' },
              h('span', { className: 'dshWbStepNum' }, '2'),
              h('strong', null, tr('重启 Harness，试试你的工作台')),
              h('p', null, both('你可以在左上角的「工作台」中切换到自己制作的工作台。安装完成后，仅当提示需要重启时，等 AI 助手完成任务，再点击顶部提示中的「立即重启」（或菜单「Harness → 重启 Harness」），再打开工作台试试你平时会用到的功能，看看是否符合预期。有问题或想调整的地方，继续告诉 AI 助手，让它帮你修改。只想自己用的话，到这一步就完成了。', 'You can switch to the workbench you created from “Workbench” in the top-left corner. If installation requires a restart, wait until your AI assistant has finished, then click “Restart now” in the top banner (or choose Harness → Restart Harness), open your workbench, try the features you would normally use, and see if they work as expected. Tell your AI assistant about any problems or changes you want so it can help you adjust it. For personal use, you can stop here.'))),
            h('div', { className: 'dshWbStep' },
              h('span', { className: 'dshWbStepNum' }, '3'),
              h('strong', null, tr('想上架？把提交指令发给 AI 助手')),
              h('p', null, both('想让更多人用到你的工作台？复制下方的提交指令，发给帮你开发的 AI 助手。它会按照', 'Want others to use your workbench? Copy the submission instructions below and send them to the AI assistant that helped you build it. It will follow the '), h('a', { href: acceptancePageUrl(), target: '_blank', rel: 'noopener noreferrer' }, tr('工作台市场验收规范')), both('，帮你把代码上传到自己的 GitHub 仓库、准备简介和截图，再向', ', help upload the code to your GitHub repository, prepare a description and screenshots, and submit a listing request (PR) to the '), h('a', { href: WORKBENCH_MARKET_REPO, target: '_blank', rel: 'noopener noreferrer' }, tr('工作台市场仓库')), both('提交上架申请（PR）。需要登录账号或授权时，跟着 AI 助手的提示完成即可。', '. Follow your AI assistant’s prompts when account sign-in or authorization is needed.')),
              marketCategories.length > 0 && h('div', { className: 'dshWbSubmitCategory' },
                h('label', null, h('span', null, tr('上架分类')),
                  h('select', { value: submitCategory, onChange: (event) => setSubmitCategory(event.target.value), 'aria-label': tr('上架分类') },
                    h('option', { value: '' }, tr('让 AI 助手帮我选')),
                    marketCategories.map((item) => h('option', { key: item.id, value: item.id }, isEnglish() ? item.names?.en || item.name : item.name)))),
                submitCategory === 'other' && h('label', null, h('span', null, tr('想要的新分类（可选）')),
                  h('input', { type: 'text', maxLength: 20, value: categoryIdea, placeholder: tr('例如：法务合规'), onChange: (event) => setCategoryIdea(event.target.value), 'aria-label': tr('想要的新分类') }))),
              h('div', { className: 'dshWbStepActions' },
                h(Button, { primary: true, onClick: () => copyPrompt(submissionPrompt) }, tr('复制提交指令')),
                h('button', { type: 'button', className: 'dshWbStepLink', onClick: () => setOpenPrompt(openPrompt === 'submission' ? null : 'submission') }, openPrompt === 'submission' ? tr('收起指令') : tr('查看指令'))),
              openPrompt === 'submission' && h('textarea', { className: 'dshWbPrompt', readOnly: true, value: submissionPrompt, 'aria-label': tr('发给 AI 助手的提交指令'), onFocus: (event) => event.currentTarget.select() }),
              h(SubmissionStatus, { service }))),
          h('p', { className: 'dshWbMuted dshWbSubmitOutcome' }, tr('PR 是 GitHub 上的提交审核请求。提交后可在上方粘贴链接查看进度，以 GitHub 上的状态为准，本机不保存提交状态。审核通过、PR 合并并且市场目录更新后，工作台才会上架。')),
          copyStatus && h(Toast, { key: copyStatus.id, text: copyStatus.text, tone: copyStatus.tone, holdMs: 2000, onDone: () => setCopyStatus((current) => current?.id === copyStatus.id ? null : current) })),
        tab !== 'submit' && h('section', { id: `dsh-workbench-${tab}-panel`, role: 'tabpanel', 'aria-labelledby': `dsh-workbench-${tab}-tab`, tabIndex: 0 },
          collectionRenderer ? collectionRenderer({ service, renderDefault, search }) : renderDefault()),
        replacing && h(ConfirmMarketUpdate, { entry: replacing.entry, risk: replacing.risk, disabled: !!installing, onCancel: () => setReplacing(null), onConfirm: () => { service.run(service.installFromMarket(replacing.entry.catalogId || replacing.entry.id, { confirmedReplacement: true })); setReplacing(null) } }),
        detail != null && h(DetailModal, { entry: selected, onClose: () => setDetail(null) }),
        removing != null && h(ConfirmRemoveModal, { entry: removingEntry, disabled: disabled || !!installing || !!removingPlugin, onCancel: () => setRemoving(null), uninstall: !removingStale && !removingEntry?.unavailable && !!service.marketInstallFor(removing), nativeUninstall: !removingStale && !removingEntry?.unavailable && !service.marketInstallFor(removing), recordOnly: !!removingStale || !!removingEntry?.unavailable, onConfirm: () => service.run((removingEntry?.unavailable ? service.clearUnavailableRecord(removing) : removingStale ? service.removeStaleWorkbenchRecord(removing) : service.removeWorkbench(removing)).then(() => setRemoving(null))) }))
    }
    function Notebook({ service, entry }) {
      const { state, drafts, pending, error } = useWorkbench(service)
      const value = drafts[entry.id] ?? state.notes[entry.id] ?? ''
      const dirty = Object.hasOwn(drafts, entry.id)
      return h('div', null, h('h3', null, entry.panelTitle), h('p', { className: 'dshWbMuted' }, entry.hint),
        h('textarea', { value, maxLength: 100000, 'aria-label': entry.panelTitle, placeholder: entry.placeholder, onChange: (event) => service.editNote(entry.id, event.target.value) }),
        h('p', { className: 'dshWbMuted', role: 'status' }, error ? tr('保存失败，当前内容仍保留在界面中。') : dirty || pending ? tr('正在保存…') : tr('已保存在本地 · 此工作台的会话共用这份笔记')))
    }
    class PanelBoundary extends React.Component {
      state = { error: false }
      static getDerivedStateFromError() { return { error: true } }
      render() { return this.state.error ? h(PanelFailure, { service: this.props.service }) : this.props.children }
    }
    function PanelFailure({ service }) {
      useHostLocale(service)
      return h('section', { className: 'dshWbPanelFailure', role: 'alert' },
        h('span', { className: 'dshWbPanelFailureIcon' }, h(MarketIcon, { name: 'failure', size: 28 })),
        h('h2', null, tr('工作台加载失败')),
        h('p', null, tr('请检查该工作台是否已正确安装，重启 DSH 后重试；若仍失败，请联系工作台作者修复。')))
    }
    // The portal destination stays stable; providers may dock its mount anywhere
    // inside their own main-area layout without remounting the native input.
    function ConversationMount({ container }) {
      const previous = React.useRef(null)
      const attach = React.useCallback((node) => {
        if (node) node.appendChild(container)
        else if (container.parentNode === previous.current) container.remove()
        previous.current = node
      }, [container])
      return h('div', { ref: attach, style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0, height: '100%' } })
    }
    /** @param {{ as?: string, entry: { headerLayout?: 'default' | 'compact', customFrame?: boolean, embedded?: boolean, layout?: { businessSide?: 'left' | 'right' } }, children?: unknown }} props */
    function HeaderHost({ as = 'div', entry, children, ...props }) {
      const root = React.useRef(null)
      React.useLayoutEffect(() => {
        const node = root.current
        const eligible = entry.headerLayout === 'compact' && (entry.customFrame === true || entry.layout?.businessSide === 'left')
        if (!node || !eligible) return
        let marked = null
        let warned = false
        const update = () => {
          const candidates = node.querySelectorAll('[data-dsh-workbench-toolbar]')
          const toolbar = candidates.length === 1 ? candidates[0] : null
          if (candidates.length !== 1 && !warned) { console.warn('[workbenches] compact layout needs exactly one data-dsh-workbench-toolbar; using default layout'); warned = true }
          if (toolbar === marked) return
          marked?.removeAttribute('data-dsh-compact-toolbar')
          marked = toolbar
          if (toolbar) { toolbar.setAttribute('data-dsh-compact-toolbar', ''); node.setAttribute('data-dsh-compact-valid', 'true') }
          else node.removeAttribute('data-dsh-compact-valid')
        }
        update()
        const observer = new MutationObserver(update)
        observer.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-dsh-workbench-toolbar'] })
        return () => { observer.disconnect(); marked?.removeAttribute('data-dsh-compact-toolbar'); node.removeAttribute('data-dsh-compact-valid') }
      }, [entry.headerLayout, entry.customFrame, entry.embedded, entry.layout?.businessSide])
      return h(as, { ...props, ref: root }, children)
    }
    // Only unoccupied pieces of the existing caption band become native drag
    // regions. Never overlay controls, infer a provider header, or move content.
    function mountNativeDragRegions(frame) {
      if (document.documentElement.dataset.platform !== 'darwin') return () => {}
      const controls = 'button,a,input,select,textarea,label,summary,iframe,canvas,video,audio,[role=button],[role=tab],[role=combobox],[role=slider],[role=menu],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=spinbutton],[role=listbox],[role=option],[role=dialog],[role=tree],[role=treeitem],[contenteditable]:not([contenteditable=false]),[tabindex],[draggable=true],[data-dsh-no-drag],[data-window-drag=false],[onclick],[onmousedown],[onpointerdown]'
      const layer = document.createElement('div')
      layer.className = 'dshWbNativeDragLayer'
      layer.setAttribute('aria-hidden', 'true')
      frame.appendChild(layer)
      let ticket = 0
      let signature = ''
      const observed = new Set()
      const resize = new ResizeObserver(() => schedule())
      const intersect = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) })
      const valid = (r) => r.right > r.left && r.bottom > r.top
      const subtract = (r, cut) => {
        const overlap = intersect(r, cut)
        if (!valid(overlap)) return [r]
        return [
          { ...r, bottom: overlap.top }, { ...r, top: overlap.bottom },
          { left: r.left, right: overlap.left, top: overlap.top, bottom: overlap.bottom },
          { left: overlap.right, right: r.right, top: overlap.top, bottom: overlap.bottom },
        ].filter(valid)
      }
      const update = () => {
        ticket = 0
        const html = document.documentElement
        const collapsed = !!frame.closest('[data-sidebar-collapsed]')
        const bounds = frame.getBoundingClientRect()
        const caption = frame.querySelector(':scope > .dshWbCaptionRow')
        const separateRow = caption && getComputedStyle(caption).display !== 'none'
        let parts = []
        if (html.dataset.platform === 'darwin' && html.dataset.fullscreen !== 'true' && !separateRow) {
          const height = parseFloat(getComputedStyle(frame).getPropertyValue('--dsh-frame-top-clearance')) || 48
          const band = intersect(bounds, { left: 0, top: 0, right: window.innerWidth, bottom: Math.min(window.innerHeight, bounds.top + height) })
          if (valid(band)) parts = [band]
          if (collapsed) {
            const leading = parseFloat(getComputedStyle(frame).getPropertyValue('--dsh-frame-leading-clearance')) || 160
            parts = parts.flatMap((r) => subtract(r, { left: bounds.left, top: bounds.top, right: bounds.left + leading, bottom: bounds.top + height }))
          }
        }
        const targets = new Set([frame])
        for (const element of frame.querySelectorAll(controls)) {
          if (layer.contains(element)) continue
          targets.add(element)
          // Include transformed fragments, then clip to visible scroll ancestors.
          for (const rect of element.getClientRects()) {
            let visible = intersect({ left: rect.left - 1, top: rect.top - 1, right: rect.right + 1, bottom: rect.bottom + 1 }, bounds)
            for (let ancestor = element.parentElement; valid(visible) && ancestor && ancestor !== frame; ancestor = ancestor.parentElement) {
              const style = getComputedStyle(ancestor)
              const box = ancestor.getBoundingClientRect()
              if (/(hidden|clip|scroll|auto)/.test(style.overflowX)) visible = { ...visible, left: Math.max(visible.left, box.left), right: Math.min(visible.right, box.right) }
              if (/(hidden|clip|scroll|auto)/.test(style.overflowY)) visible = { ...visible, top: Math.max(visible.top, box.top), bottom: Math.min(visible.bottom, box.bottom) }
            }
            if (valid(visible)) parts = parts.flatMap((r) => subtract(r, visible))
            // Fail closed for pathological fragmented control layouts.
            if (parts.length > 256) parts = []
          }
        }
        // A scroll gutter is an interaction surface even without semantic roles.
        for (const element of frame.querySelectorAll('*')) {
          if (!parts.length || layer.contains(element)) continue
          const rect = element.getBoundingClientRect()
          if (!parts.some((part) => valid(intersect(part, rect)))) continue
          const style = getComputedStyle(element)
          if (!/(auto|scroll)/.test(style.overflowX + style.overflowY)) continue
          targets.add(element)
          const vertical = Math.max(0, element.offsetWidth - element.clientWidth - parseFloat(style.borderLeftWidth || '0') - parseFloat(style.borderRightWidth || '0'))
          const horizontal = Math.max(0, element.offsetHeight - element.clientHeight - parseFloat(style.borderTopWidth || '0') - parseFloat(style.borderBottomWidth || '0'))
          if (vertical) parts = parts.flatMap((part) => subtract(part, style.direction === 'rtl' ? { left: rect.left, right: rect.left + vertical + 1, top: rect.top, bottom: rect.bottom } : { left: rect.right - vertical - 1, right: rect.right, top: rect.top, bottom: rect.bottom }))
          if (horizontal) parts = parts.flatMap((part) => subtract(part, { left: rect.left, right: rect.right, top: rect.bottom - horizontal - 1, bottom: rect.bottom }))
          if (parts.length > 256) parts = []
        }
        for (const element of observed) if (!targets.has(element)) { resize.unobserve(element); observed.delete(element) }
        for (const element of targets) if (!observed.has(element)) { resize.observe(element); observed.add(element) }
        const next = JSON.stringify(parts)
        if (next === signature) return
        signature = next
        layer.replaceChildren(...parts.map((r) => {
          const segment = document.createElement('div')
          segment.className = 'dshWbNativeDragSegment'
          Object.assign(segment.style, { left: `${r.left - bounds.left}px`, top: `${r.top - bounds.top}px`, width: `${r.right - r.left}px`, height: `${r.bottom - r.top}px` })
          return segment
        }))
      }
      function schedule() { if (!ticket) ticket = requestAnimationFrame(update) }
      const mutation = new MutationObserver((records) => {
        // Ignore our generated regions, including their own child replacement.
        if (records.some((record) => !layer.contains(record.target) && !(record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every((node) => node === layer)))) schedule()
      })
      mutation.observe(frame, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'role', 'tabindex', 'contenteditable', 'draggable', 'data-dsh-no-drag', 'data-window-drag', 'onclick', 'onmousedown', 'onpointerdown', 'data-dsh-compact-valid'] })
      const platform = new MutationObserver(schedule)
      platform.observe(document.documentElement, { attributes: true, attributeFilter: ['data-platform', 'data-fullscreen'] })
      // Sidebar flags live on a host ancestor, outside provider DOM.
      for (let ancestor = frame.parentElement; ancestor; ancestor = ancestor.parentElement) platform.observe(ancestor, { attributes: true, attributeFilter: ['data-sidebar-collapsed', 'class', 'style'] })
      window.addEventListener('resize', schedule)
      document.addEventListener('scroll', schedule, true)
      frame.addEventListener('transitionend', schedule, true)
      frame.addEventListener('animationend', schedule, true)
      update()
      return () => { mutation.disconnect(); platform.disconnect(); resize.disconnect(); cancelAnimationFrame(ticket); window.removeEventListener('resize', schedule); document.removeEventListener('scroll', schedule, true); frame.removeEventListener('transitionend', schedule, true); frame.removeEventListener('animationend', schedule, true); layer.remove() }
    }
    function Frame({ service, conversation }) {
      useHostLocale(service)
      const { state, catalog, ready, pending } = useWorkbench(service)
      const workbenchEnabled = React.useSyncExternalStore(workbenchPreference.subscribe.bind(workbenchPreference), workbenchPreference.getSnapshot.bind(workbenchPreference))
      // The list snapshot changes whenever the main-view retention moves.
      React.useSyncExternalStore(React.useCallback((listener) => service.ctx.sessions.list.subscribe(listener), [service]), () => service.ctx.sessions.list.getSnapshot())
      const workspaces = React.useSyncExternalStore(React.useCallback((listener) => service.ctx.workspaces.list.subscribe(listener), [service]), () => service.ctx.workspaces.list.getSnapshot())
      const [workspaceId, setWorkspaceId] = React.useState('')
      const frameRef = React.useRef(null)
      React.useLayoutEffect(() => frameRef.current ? mountNativeDragRegions(frameRef.current) : undefined, [workbenchEnabled])
      const [conversationContainer] = React.useState(() => {
        const node = document.createElement('div')
        Object.assign(node.style, { display: 'flex', flexDirection: 'column', flex: '1', minHeight: '0', minWidth: '0', height: '100%' })
        return node
      })
      // Disabling Workbench restores the untouched native conversation instead
      // of leaving a disabled Workbench frame in the main area.
      if (!workbenchEnabled) return conversation
      const entry = state.active && catalog.find((item) => item.id === state.active)
      // Catalog-only entries can remain pinned after their runtime package is
      // removed or while an install is waiting for restart. Never pass their
      // missing Component to React: one unavailable workbench must not blank
      // the native conversation or every other installed workbench.
      const loaded = catalog.filter((item) => state.added.includes(item.id) && typeof item.Component === 'function')
      const runtimeEntry = typeof entry?.Component === 'function' ? entry : null
      const id = runtimeEntry?.id
      const customFrame = runtimeEntry?.customFrame === true
      const conversationMount = h(ConversationMount, { container: conversationContainer })
      const currentSession = service.currentSession()
      const hasCurrentSession = !!(entry && currentSession != null && state.sessionBindings[currentSession] === entry.id)
      const disabled = !ready || pending > 0 || service.blocked
      const visibleWorkspaces = workspaces.items.filter((item) => service.workspaceVisible(item.workspaceId, state.active))
      const chosen = visibleWorkspaces.find((item) => item.workspaceId === workspaceId) || service.defaultWorkspace()
      return h('div', { className: 'dshWb dshWbFrame', ref: frameRef, 'data-dsh-workbench-active': entry ? '' : undefined }, runtimeEntry && h('div', { className: 'dshWbCaptionRow', 'aria-hidden': true }), h(Notice, { service }), h(InstructionPreview, { service }),
        require('react-dom').createPortal(conversation, conversationContainer),
        ...loaded.filter((item) => item.customFrame === true).map((item) => h(HeaderHost, { entry: item, key: item.id, className: 'dshWbCustomFrame', hidden: id !== item.id, style: { position: 'relative', overflow: 'hidden', flex: 1, minHeight: 0, minWidth: 0, width: '100%', maxWidth: '100%', display: 'flex', flexDirection: 'column', boxSizing: 'border-box' } }, h(PanelBoundary, { service }, h(item.Component, { service, entry: item, active: id === item.id, conversation: id === item.id ? h('div', { style: { display: hasCurrentSession ? 'contents' : 'none' } }, conversationMount) : null })))),
        h('div', { className: 'dshWbBody', hidden: customFrame, style: { '--workbench-business-width': `${(entry?.layout?.businessWidth ?? 0.36) * 100}%` } },
          h('div', { className: 'dshWbConversation' },
            entry && !hasCurrentSession && h('section', { className: 'dshWbInit' },
              h('h2', null, both('需要 AI 协助时，开始对话', 'Start a conversation for AI help')),
              h('p', { className: 'dshWbMuted' }, both('你可以先使用业务面板。需要 AI 协助时，选择工作区开始对话，会话会关联到这个工作台。', 'You can use the business panel first. When you need AI help, choose a workspace to start a conversation linked to this workbench.')),
              chosen && h('div', { className: 'dshWbInitWorkspace' },
                h('label', { htmlFor: 'dsh-wb-init-workspace' }, both('使用已有工作区', 'Use an existing workspace')),
                h('div', { className: 'dshWbInitWorkspaceRow' }, h('select', { id: 'dsh-wb-init-workspace', 'aria-label': tr('选择工作区'), value: chosen.workspaceId, disabled, onChange: (event) => setWorkspaceId(event.target.value) }, ...visibleWorkspaces.map((item) => h('option', { key: item.workspaceId, value: item.workspaceId }, item.title))),
                h(Button, { primary: true, disabled, onClick: () => service.run(service.newSession(chosen.workspaceId)) }, both('开始对话', 'Start conversation')))),
              h('div', { className: 'dshWbInitNew' },
                h('p', { className: 'dshWbMuted dshWbInitHint' }, both(chosen ? '想在新的项目中使用？' : '先选择一个项目文件夹作为工作区。', chosen ? 'Working on a new project?' : 'Choose a project folder to use as your workspace.')),
                h(Button, { primary: !chosen, disabled, onClick: () => service.run(service.newWorkspaceSession()) }, both('新建工作区并开始对话', 'Create workspace and start conversation')))),
            // One fixed position for the native conversation: changing workbench
            // content or moving to a custom dock does not remount its input tree.
            h('div', { style: { display: entry && !hasCurrentSession ? 'none' : 'contents' } }, !customFrame && conversationMount)),
          ...loaded.filter((item) => !item.customFrame).map((item) => h(HeaderHost, { as: 'aside', entry: item, key: item.id, className: 'dshWbBusiness', 'data-side': item.layout?.businessSide, 'data-embedded': item.embedded === true, hidden: id !== item.id, 'aria-label': item.panelTitle }, h(PanelBoundary, { service }, h(item.Component, { service, entry: item }))))))
    }
    function apply(ctx) {
      hostLocale = ctx.locale
      ctx.effect(() => ctx.locale.register(CREATE_NS, createCopy), 'workbenches: creation dictionaries')
      ctx.effect(() => ctx.locale.register(DOWNLOAD_NS, downloadCopy), 'workbenches: download dictionaries')
      ctx.effect(() => ctx.locale.register(REGISTRATION_NS, registrationCopy), 'workbenches: registration dictionaries')
      ctx.effect(() => ctx.locale.register(INSTALL_NS, installCopy), 'workbenches: install dictionaries')
      ctx.effect(() => ctx.locale.register(RESTART_NS, restartCopy), 'desktop: restart dictionaries')
      const service = new Workbenches(ctx)
      ctx.effect(() => ctx.reflect.provide('desktopWorkbenches', service), 'workbenches: service')
      ctx.inject?.(['inputTriggers'], scoped => {
        let disposed = false
        import('/api/desktop-workbenches/create-workbench.mjs').then(({ createInstructionSource }) => {
          if (disposed || service.instructionSourceDispose) return
          service.instructionSourceDispose = scoped.effect(() => scoped.inputTriggers.registerSource(createInstructionSource(text => { service.instructionPreview = text; service.publish() })), 'workbenches: instruction reference')
        }).catch(error => { if (!disposed) service.run(Promise.reject(error)) })
        return () => { disposed = true; service.instructionSourceDispose = null }
      })
      ctx.effect(() => {
        const state = ctx.modules?.entries?.state
        let previous = new Map()
        const report = () => {
          const current = new Map()
          for (const { id, message } of state?.getSnapshot?.().failures || []) {
            current.set(id, message)
            if (previous.get(id) !== message) console.warn('[desktop-plugin] ' + JSON.stringify({ sourcePackage: id, stage: 'client', message }))
          }
          previous = current
          service.publish()
        }
        report()
        return state?.subscribe?.(report)
      }, 'workbenches: client module failures')
      ctx.effect(() => {
        const refresh = () => service.run(service.refreshNative())
        const disposeChanged = ctx.remote?.$on?.('plugin-manager/changed', refresh)
        const disposeReset = ctx.on?.('connection/reset', refresh)
        return () => { disposeChanged?.(); disposeReset?.() }
      }, 'workbenches: native plugin status')
      ctx.effect(() => service.watchRestartStatus(), 'workbenches: local installation restart notice')
      ctx.effect(maintainStyles, 'workbenches: styles')
      ctx.effect(() => {
        const update = () => document.documentElement.toggleAttribute('data-dsh-workbench-active', workbenchPreference.getSnapshot() && !!service.state.active)
        const unsubscribe = service.subscribe(update)
        update()
        return () => { unsubscribe(); document.documentElement.removeAttribute('data-dsh-workbench-active') }
      }, 'workbenches: global session entry')
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL, inject: () => ({ service }) }, Market))
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'desktop-restart-notice', locale: RESTART_NS, inject: () => ({ service, t: ctx.locale.bind(RESTART_NS) }) }, RestartNotice))
      ctx.slots.inject('sidebar.quickSwitcher', () => ctx.slots.register({ name: 'sidebar.quickSwitcher', inject: () => ({ service }) }, WorkbenchSidebarSwitcher))
      ctx.slots.inject('sidebar.workspaces', () => ctx.slots.inject('sidebar.session.leading', () => ctx.slots.register({ name: 'sidebar.session.leading', inject: () => ({ service }) }, SessionWorkbenchIcon)))
      function WorkbenchEnableSetting() {
        React.useLayoutEffect(ensureStyles)
        const enabled = React.useSyncExternalStore(workbenchPreference.subscribe.bind(workbenchPreference), workbenchPreference.getSnapshot.bind(workbenchPreference))
      useHostLocale()
      return h('div', { className: 'dshWbSetting' }, h('div', { className: 'dshWbSettingText' }, h('strong', null, tr('启用工作台功能')), h('small', null, tr('开启后可使用工作台市场和已安装的工作台；关闭后所有工作台不加载，不影响已保存的会话和数据。'))),
          h(Switch, { checked: enabled, onChange: (next) => service.setEnabled(next), label: tr('启用工作台功能') }))
      }
      ctx.slots.inject('settings.general.item', () => ctx.slots.register({ name: 'settings.general.item', id: 'desktop-workbench-enable', order: 34 }, WorkbenchEnableSetting))
      ctx.slots.inject('desktop.workbench.frame', () => ctx.slots.register({ name: 'desktop.workbench.frame', inject: () => ({ service }) }, Frame))
      ctx.effect(() => typeof ctx.uiWorkspace.registerSessionFilter === 'function'
        ? ctx.uiWorkspace.registerSessionFilter((sessionId) => service.sessionVisible(sessionId), service.subscribe.bind(service))
        : undefined, 'workbenches: sidebar session scope')
      ctx.effect(() => typeof ctx.uiWorkspace.registerWorkspaceFilter === 'function'
        ? ctx.uiWorkspace.registerWorkspaceFilter((workspaceId) => service.workspaceVisible(workspaceId), service.subscribeWorkspaceVisibility.bind(service))
        : undefined, 'workbenches: sidebar workspace scope')
      ctx.effect(() => typeof ctx.uiWorkspace.registerWorkspaceDeleteHandler === 'function'
        ? ctx.uiWorkspace.registerWorkspaceDeleteHandler((workspaceId) => service.hideWorkspace(workspaceId))
        : undefined, 'workbenches: scoped workspace removal')
      ctx.effect(() => typeof ctx.uiWorkspace.registerSessionStarter === 'function'
        ? ctx.uiWorkspace.registerSessionStarter(() => {
          // Global buttons, shortcuts and commands must not bypass the workbench's
          // own creation flow. Providers create sessions through service.newSession.
          return workbenchPreference.getSnapshot() && !!service.state.active
        })
        : undefined, 'workbenches: new session scope')
      ctx.effect(() => ctx.sessions.list.subscribe(() => service.selectionChanged()), 'workbenches: session navigation')
      ctx.effect(() => ctx.uiWorkspace.registerSessionReuseFilter((sessionId) => !service.state.sessionBindings[sessionId]), 'workbenches: blank session reuse')
      ctx.effect(() => ctx.uiWorkspace.registerSessionOpener((sessionId, source = 'explicit-session', context) => {
        if (!workbenchPreference.getSnapshot()) return false
        if (service.internalSessionOpen === sessionId) return false
        if (source === 'workspace' && service.routeWorkspaceSession(sessionId, context)) return true
        const id = service.state.sessionBindings[sessionId]
        if (!service.ready || !id || !service.state.added.includes(id) || !service.catalog.has(id) || service.activationFor(service.catalog.get(id)) === 'off') return false
        service.run(service.open(id, sessionId))
        return true
      }), 'workbenches: open linked session')
      ctx.effect(() => {
        service.run(service.load())
        const beforeUnload = (event) => { if (service.pending || service.blocked || service.draftNotes.size) { event.preventDefault(); event.returnValue = '' } }
        window.addEventListener('beforeunload', beforeUnload)
        return () => { window.removeEventListener('beforeunload', beforeUnload); service.dispose() }
      }, 'workbenches: lifecycle')
    }
    return { apply, inject: ['slots', 'layout', 'sessions', 'workspaces', 'uiWorkspace', 'modules', 'remote', 'remote.pluginManager', 'locale'], Workbenches, Frame, Market, Notebook, RestartNotice, submissionAgentPrompt, developmentWorkbenchAgentPrompt, submissionWorkbenchAgentPrompt, copySubmissionPrompt }
  }
})
