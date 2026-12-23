window.__ModuleLoader__.load({
  id: 'dsh-desktop-client-ui',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const { BrandWordmark, MenuItemButton, Tooltip } = require('@deepseek-ai/dsh-client-ui-primitives/client')


    // Small presentation-only primitives shared by PPT and native Office templates.
    // Callers own file import, persistence, translations and template state.
    const templateElement = React.createElement
    function TemplateIcon({ name }) {
      const paths = name === 'create' ? ['m4 20 11-11 3 3L7 23z', 'm14 10 3 3', 'M6 3v4M4 5h4M18 2v4M16 4h4M21 8v4M19 10h4']
        : name === 'edit' ? ['m15 4 5 5', 'M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z']
        : name === 'delete' ? ['M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7'] : ['m6 6 12 12M6 18 18 6']
      return templateElement('svg', { width: name === 'create' ? 28 : 16, height: name === 'create' ? 28 : 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        ...paths.map((d, key) => templateElement('path', { key, d })))
    }
    function TemplateCreateButton({ label, hint, disabled, onClick }) {
      return templateElement('button', { type: 'button', className: 'dsh-template-create', disabled, title: hint, onClick }, templateElement(TemplateIcon, { name: 'create' }), templateElement('span', null, label))
    }
    function TemplateCardActions({ busy, editLabel, deleteLabel, onEdit, onDelete }) {
      return templateElement('div', { className: 'dsh-template-actions' },
        templateElement('button', { type: 'button', disabled: busy, title: editLabel, 'aria-label': editLabel, onClick: onEdit }, templateElement(TemplateIcon, { name: 'edit' })),
        templateElement('button', { type: 'button', disabled: busy, title: deleteLabel, 'aria-label': deleteLabel, onClick: onDelete }, templateElement(TemplateIcon, { name: 'delete' })))
    }
    function TemplateManagementDialog({ deleting, name, description, onNameChange, onDescriptionChange, onSave, onDelete, onRequestDelete, onClose, onCancelDelete, busy, error, t }) {
      const dialog = React.useRef(null), first = React.useRef(null), title = React.useId()
      React.useLayoutEffect(() => {
        const node = dialog.current
        node.showModal(); first.current?.focus()
        return () => { if (node.open) node.close() }
      }, [])
      React.useLayoutEffect(() => { first.current?.focus() }, [deleting])
      const close = () => { if (!busy) onClose() }
      const button = (label, onClick, props = {}) => templateElement('button', { type: 'button', disabled: busy, onClick, ...props }, label)
      return templateElement('dialog', { ref: dialog, className: 'dsh-template-dialog', 'aria-modal': true, 'aria-labelledby': title,
        onCancel: event => { event.preventDefault(); close() },
        onClick: event => {
          if (event.target !== event.currentTarget) return
          const rect = event.currentTarget.getBoundingClientRect()
          if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
        },
        onKeyDown: event => {
          if (event.key !== 'Tab') return
          const fields = [...event.currentTarget.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled)')]
          const first = fields[0], last = fields.at(-1)
          if (!first) { event.preventDefault(); return }
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
        } },
        templateElement('header', null, templateElement('h2', { id: title }, t(deleting ? 'deleteTitle' : 'editTitle')),
          templateElement('button', { type: 'button', className: 'dsh-template-close', disabled: busy, 'aria-label': t('close'), onClick: close }, templateElement(TemplateIcon, { name: 'close' }))),
        deleting ? templateElement('div', { className: 'dsh-template-fields' },
          templateElement('p', { className: 'dsh-template-delete-copy' },
            templateElement('bdi', null, name), templateElement('br'), t('deleteHint')),
          error ? templateElement('div', { role: 'alert', className: 'dsh-template-error' }, error) : null,
          templateElement('footer', null, button(t('cancel'), onCancelDelete ?? close, { ref: first }), button(t(busy ? 'processing' : 'confirmDelete'), onDelete)))
        : templateElement('form', { 'aria-busy': busy, onSubmit: event => { event.preventDefault(); if (!busy && name.trim()) onSave() } },
          templateElement('label', null, t('name'), templateElement('input', { ref: first, value: name, maxLength: 80, required: true, disabled: busy, autoComplete: 'off', onChange: event => onNameChange(event.target.value) })),
          templateElement('label', null, t('description'), templateElement('textarea', { value: description, maxLength: 1000, disabled: busy, placeholder: t('descriptionPlaceholder'), onChange: event => onDescriptionChange(event.target.value) })),
          error ? templateElement('div', { role: 'alert', className: 'dsh-template-error' }, error) : null,
          templateElement('footer', null, button(t('delete'), onRequestDelete), templateElement('button', { type: 'submit', disabled: busy || !name.trim() }, t(busy ? 'processing' : 'update')))))
    }
    const templateControlsCss = `
.dsh-template-create{box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;aspect-ratio:16/9;width:100%;padding:20px;border:2px solid transparent;border-radius:14px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer;transition:background .15s,color .15s}
.dsh-template-create:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 10%,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary)}
.dsh-template-create:disabled{opacity:.55;cursor:default}
.dsh-template-actions{position:absolute;top:8px;right:8px;display:flex;gap:4px;z-index:2;opacity:0;pointer-events:none;transition:opacity .12s}
[data-template-card]:hover .dsh-template-actions,[data-template-card]:focus-within .dsh-template-actions{opacity:1;pointer-events:auto}
.dsh-template-actions button{display:grid;place-items:center;width:28px;height:28px;padding:0;border:1px solid color-mix(in srgb,var(--dsw-alias-label-primary-foreground) 15%,transparent);border-radius:7px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 80%,transparent);color:var(--dsw-alias-label-primary-foreground);cursor:pointer;backdrop-filter:blur(8px)}
.dsh-template-actions button:hover{background:var(--dsw-alias-label-primary)}.dsh-template-actions button:disabled{opacity:.5;cursor:default}
.dsh-template-dialog{box-sizing:border-box;width:min(560px,calc(100vw - 40px));max-height:calc(100dvh - 48px);margin:auto;padding:26px;border:1px solid var(--dsw-alias-border-l2-darkmode-thin);border-radius:20px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;box-shadow:0 24px 80px color-mix(in srgb,var(--dsw-alias-label-primary) 20%,transparent);overflow-y:auto;overscroll-behavior:contain}
.dsh-template-dialog::backdrop{background:color-mix(in srgb,var(--dsw-alias-label-primary) 50%,transparent)}
.dsh-template-dialog header{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:26px}.dsh-template-dialog h2{margin:0;font-size:18px;line-height:26px;font-weight:600}
.dsh-template-dialog .dsh-template-close{display:grid;place-items:center;flex:none;width:28px;height:28px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-template-dialog form,.dsh-template-fields{display:grid;gap:22px}.dsh-template-dialog label{display:grid;gap:9px;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:20px}
.dsh-template-dialog input,.dsh-template-dialog textarea{box-sizing:border-box;width:100%;margin:0;padding:12px 14px;border:1px solid transparent;border-radius:12px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:21px}.dsh-template-dialog textarea{min-height:112px;resize:vertical;max-height:260px}.dsh-template-dialog input::placeholder,.dsh-template-dialog textarea::placeholder{color:var(--dsw-alias-label-tertiary)}
.dsh-template-dialog footer{display:flex;align-items:center;justify-content:flex-end;gap:10px;margin-top:4px}.dsh-template-dialog footer button{min-height:38px;padding:8px 16px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:10px;font:inherit;font-size:14px;line-height:20px;cursor:pointer;transition:transform 120ms cubic-bezier(.23,1,.32,1)}
.dsh-template-dialog :disabled{cursor:default;opacity:.55}.dsh-template-delete-copy{margin:0 0 26px;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:1.65;overflow-wrap:anywhere}.dsh-template-error{margin:0;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}
.dsh-template-create:focus-visible,.dsh-template-actions button:focus-visible,.dsh-template-dialog :is(button,input,textarea):focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
@media(hover:none){.dsh-template-actions{opacity:1;pointer-events:auto}}@media(hover:hover) and (pointer:fine){.dsh-template-dialog button:hover:not(:disabled){filter:brightness(.94)}.dsh-template-dialog .dsh-template-close:hover{background:var(--dsw-alias-interactive-bg-hover)}}@media(prefers-reduced-motion:reduce){.dsh-template-create,.dsh-template-actions,.dsh-template-dialog footer button{transition:none}}
`
    const TemplateLibraryControls = { CreateButton: TemplateCreateButton, CardActions: TemplateCardActions, ManagementDialog: TemplateManagementDialog }

    // Tight bounds of the mark inside its 1000x1000 source artwork.
    const BRAND_MARK_VIEWBOX = { x: 42, y: 218, width: 898, height: 564 }
    // DSH Desktop whale mark: a window with a tail, drawn in currentColor so
    // it follows the surrounding text color in both themes.
    const BRAND_MARK_PATH = "M478.318 218C605.318 218 683.318 287 687.318 404L691.318 472C693.318 525 697.319 556 726.318 574C746.318 587 774.318 585 790.318 562C799.318 550 802.318 539 792.318 534C747.319 513 727.318 472 738.318 428C739.652 420 742.652 418.667 747.318 424C774.318 450 815.318 460 831.318 501C855.318 457 898.318 456 930.318 436C936.318 431.333 939.318 433.333 939.318 442C938.318 496 903.318 535 850.318 547C841.318 570 833.318 592 819.318 622C773.318 723 661.318 782 491.318 782H294.318C161.319 782 74.3183 714 53.3184 592C41.3184 526 38.3184 433 50.3184 375C70.3184 277 113.82 218 234.32 218H478.318ZM571.82 350.5C469.82 333.5 277.82 329.5 164.82 350.5C138.82 355.5 114.318 379 110.318 404C100.318 451 102.318 551 124.318 596C155.318 660 214.319 697 315.318 705C324.318 678 346.319 662 376.318 662C404.318 662 427.318 678 435.318 705C493.318 699 526.318 680 562.318 652C621.318 606 633.749 527.103 633.749 424C633.749 385.144 604.82 355.5 571.82 350.5ZM179.32 264C167.722 264 158.32 273.402 158.32 285C158.32 296.598 167.722 306 179.32 306C190.918 306 200.32 296.598 200.32 285C200.32 273.402 190.918 264 179.32 264ZM245.551 264C233.953 264 224.551 273.402 224.551 285C224.551 296.598 233.953 306 245.551 306C257.149 306 266.551 296.598 266.551 285C266.551 273.402 257.149 264 245.551 264ZM311.782 264C300.184 264 290.782 273.402 290.782 285C290.782 296.598 300.184 306 311.782 306C323.38 306 332.782 296.598 332.782 285C332.782 273.402 323.38 264 311.782 264Z"

    function DesktopBrandMark({ size, className } = {}) {
      const height = size ?? 17
      return React.createElement(
        'svg',
        {
          width: size ?? height * BRAND_MARK_VIEWBOX.width / BRAND_MARK_VIEWBOX.height,
          height,
          className,
          viewBox: `${BRAND_MARK_VIEWBOX.x} ${BRAND_MARK_VIEWBOX.y} ${BRAND_MARK_VIEWBOX.width} ${BRAND_MARK_VIEWBOX.height}`,
          fill: 'none',
          'aria-hidden': 'true'
        },
        React.createElement('path', { d: BRAND_MARK_PATH, fill: 'currentColor' })
      )
    }

    function DesktopBrandName() {
      return React.createElement(BrandWordmark, { includeMark: false })
    }

    function ConversationBrandMark(props) {
      return React.createElement(DesktopBrandMark, props)
    }

    function DeleteSessionMenuItem({ sessionId, displayTitle, useMenuOpenState, deleteSession, t }) {
      const [, setMenuOpen] = useMenuOpenState()
      const label = t('deleteSession')
      const warning = t('deleteWarning', { title: displayTitle || sessionId })
      return React.createElement(MenuItemButton, {
        danger: true,
        onSelect: () => {
          setMenuOpen(false)
          if (!window.confirm(warning)) return
          void Promise.resolve().then(() => deleteSession(sessionId)).catch((reason) => {
            window.alert(reason instanceof Error ? reason.message : String(reason))
          })
        }
      }, label)
    }

    function OpenSessionFolderMenuItem({ sessionId, useMenuOpenState, openInFinder, t }) {
      const [, setMenuOpen] = useMenuOpenState()
      if (typeof window.dshDesktop?.openInFinder !== 'function') return null
      const label = t('openFolder')
      return React.createElement(MenuItemButton, {
        onSelect: () => {
          setMenuOpen(false)
          void Promise.resolve().then(() => openInFinder(sessionId)).catch((reason) => {
            window.alert(reason instanceof Error ? reason.message : String(reason))
          })
        }
      }, label)
    }

    const ACTIONS_NS = 'dsh-desktop-actions'
    const actionMessages = {
      zh: {
        deleteSession: '永久删除会话',
        deleteWarning: '确定删除“{title}”？工作区文件会保留。此操作无法撤销。',
        openFolder: '在文件管理器中打开',
        workspaceUnavailable: '工作区导航不可用',
        directoryUnavailable: '会话工作区目录不可用'
      },
      en: {
        deleteSession: 'Delete session permanently',
        deleteWarning: 'Delete “{title}”? Workspace files are kept. This can’t be undone.',
        openFolder: 'Open in file manager',
        workspaceUnavailable: 'Workspace navigation is unavailable',
        directoryUnavailable: 'Session workspace directory is unavailable'
      },
      ja: {
        deleteSession: 'セッションを完全に削除',
        deleteWarning: '「{title}」を削除しますか？ワークスペースのファイルは保持されます。この操作は取り消せません。',
        openFolder: 'ファイルマネージャーで開く',
        workspaceUnavailable: 'ワークスペースのナビゲーションを利用できません',
        directoryUnavailable: 'セッションのワークスペースディレクトリを利用できません'
      },
      es: {
        deleteSession: 'Eliminar sesión permanentemente',
        deleteWarning: '¿Eliminar «{title}»? Se conservan los archivos del espacio de trabajo. No se puede deshacer.',
        openFolder: 'Abrir en el administrador de archivos',
        workspaceUnavailable: 'La navegación del espacio de trabajo no está disponible',
        directoryUnavailable: 'El directorio de la sesión no está disponible'
      },
      fr: {
        deleteSession: 'Supprimer définitivement la session',
        deleteWarning: 'Supprimer « {title} » ? Les fichiers de l’espace de travail sont conservés. Cette action est irréversible.',
        openFolder: 'Ouvrir dans le gestionnaire de fichiers',
        workspaceUnavailable: 'La navigation de l’espace de travail est indisponible',
        directoryUnavailable: 'Le dossier de la session est indisponible'
      },
      de: {
        deleteSession: 'Sitzung endgültig löschen',
        deleteWarning: '„{title}“ löschen? Die Arbeitsbereichsdateien bleiben erhalten. Dies kann nicht rückgängig gemacht werden.',
        openFolder: 'Im Dateimanager öffnen',
        workspaceUnavailable: 'Arbeitsbereichsnavigation ist nicht verfügbar',
        directoryUnavailable: 'Das Arbeitsbereichsverzeichnis der Sitzung ist nicht verfügbar'
      },
      ru: {
        deleteSession: 'Удалить сеанс навсегда',
        deleteWarning: 'Удалить «{title}»? Файлы рабочей области сохранятся. Это действие нельзя отменить.',
        openFolder: 'Открыть в файловом менеджере',
        workspaceUnavailable: 'Навигация по рабочей области недоступна',
        directoryUnavailable: 'Каталог рабочей области сеанса недоступен'
      },
      pt: {
        deleteSession: 'Excluir sessão permanentemente',
        deleteWarning: 'Excluir “{title}”? Os arquivos do espaço de trabalho serão mantidos. Não é possível desfazer.',
        openFolder: 'Abrir no gerenciador de arquivos',
        workspaceUnavailable: 'A navegação do espaço de trabalho está indisponível',
        directoryUnavailable: 'O diretório da sessão está indisponível'
      }
    }

    const ENTERPRISE_NS = 'dsh-desktop-enterprise-entry'
    function EnterpriseEntry({ t }) {
      return React.createElement('a', {
        href: 'https://dshdesktop.com/zh/enterprise/', target: '_blank', rel: 'noopener noreferrer',
        'data-dsh-enterprise-entry': true
      }, t('learnMore'), React.createElement('span', { 'aria-hidden': true }, ' ↗'))
    }

    const REPAIR_NS = 'dsh-desktop-repair'
    function DesktopUtilityActions({ t, wide }) {
      const [busy, setBusy] = React.useState(false)
      // Internal messages are translated at render time; external diagnostics
      // remain verbatim instead of becoming a stale translated state string.
      const [error, setError] = React.useState(null)
      const [connected, setConnected] = React.useState(false)
      const mounted = React.useRef(true)
      React.useEffect(() => {
        mounted.current = true
        const bridge = window.dshDesktop
        const unsubscribe = bridge?.onMobileStatus?.(status => {
          if (mounted.current) setConnected(status.connected === true)
        })
        void bridge?.getMobileStatus?.().then(status => {
          if (mounted.current) setConnected(status.connected === true)
        }).catch(() => { if (mounted.current) setError({ key: 'phoneFailed', source: 'phone' }) })
        return () => { mounted.current = false; unsubscribe?.() }
      }, [t])
      const bridge = window.dshDesktop
      if (!bridge) return null
      const open = async (operation, source) => {
        if (busy) return
        setBusy(true); setError(null)
        try {
          const result = await operation()
          if (mounted.current && result?.ok === false) {
            setError(typeof result.error === 'string' && result.error !== ''
              ? { diagnostic: result.error, source }
              : { key: 'failed', source })
          }
        } catch (reason) {
          if (mounted.current) setError({ diagnostic: reason instanceof Error ? reason.message : String(reason), source })
        } finally { if (mounted.current) setBusy(false) }
      }
      const icon = (kind) => React.createElement('svg', {
        width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true
      }, kind === 'phone'
        ? React.createElement(React.Fragment, null,
          React.createElement('rect', { x: 7, y: 2.75, width: 10, height: 18.5, rx: 2.25 }),
          React.createElement('path', { d: 'M10.2 5.5h3.6M10.5 18.35h3' }))
        : React.createElement('path', { d: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-7.91 7.91a2.12 2.12 0 0 1-3-3l7.91-7.91a6 6 0 0 1 7.94-7.94z' }))
      const message = error == null ? undefined : (error.key ? t(error.key) : error.diagnostic)
      const phoneShown = typeof bridge.openMobilePairing === 'function' && (wide || connected)
      // A collapsed rail is 36px wide. Keep the sentence off that column and on the
      // button that failed, when that button is still rendered.
      const narrowHint = (source, fallback) => {
        if (wide || error == null || error.source !== source) return fallback
        if (source === 'phone' && !phoneShown) return fallback
        return message || fallback
      }
      return React.createElement('div', {
        'data-dsh-desktop-utilities': true, 'data-wide': wide, ...(wide && message ? { 'data-has-error': true } : {})
      },
        React.createElement('div', { 'data-dsh-desktop-utility-actions': true },
          typeof bridge.openRepairAgent === 'function' && React.createElement(Tooltip, {
            label: narrowHint('repair', t(busy ? 'opening' : 'description')), side: 'top', align: 'end',
            portal: true, maxWidth: 280, delayMs: 0, focusDelayMs: 0
          }, React.createElement('button', {
            type: 'button', disabled: busy,
            'aria-label': t(busy ? 'opening' : 'open'), 'aria-description': t('description'), 'data-dsh-repair-entry': true,
            onClick: () => { void open(() => bridge.openRepairAgent(), 'repair') }
          }, icon('repair'))),
          phoneShown && React.createElement('button', {
            type: 'button', disabled: busy, title: narrowHint('phone', t(connected ? 'phoneManage' : 'phone')),
            'aria-label': t(connected ? 'phoneManage' : 'phone'), 'data-dsh-mobile-entry': true,
            onClick: () => { void open(() => bridge.openMobilePairing(), 'phone') }
          }, icon('phone'), connected && React.createElement('span', { 'data-connected': true, 'aria-hidden': true }))),
        wide && message && React.createElement('span', { role: 'alert', 'data-dsh-utility-error': true }, message))
    }

    // The session-scope slot supplies Harness's public editor actions. Capture the
    // revision before IPC so an async suggestion can never overwrite a user's edit.
    function RepairDraft({ session, input, inputActions }) {
      const currentInput = React.useRef(input)
      currentInput.current = input
      React.useEffect(() => {
        const bridge = window.dshDesktop
        if (typeof bridge?.getRepairDraft !== 'function') return
        let alive = true
        const span = inputActions.captureInsertion()
        const empty = input.draft === '' && input.attachmentIds.length === 0 && input.phase === 'plain'
        void bridge.getRepairDraft(session.sessionId).then(async draft => {
          if (!alive || typeof draft?.token !== 'string') return
          const current = currentInput.current
          if (empty && current.draft === '' && current.attachmentIds.length === 0 && current.phase === 'plain' && typeof draft.text === 'string' && draft.text) {
            if (inputActions.insertText(draft.text, span)) inputActions.persistDraft()
          }
          await bridge.acknowledgeRepairDraft(session.sessionId, draft.token)
        }).catch(error => { console.warn('[desktop-repair] draft initialization failed', error) })
        return () => { alive = false }
      }, [session.sessionId, inputActions])
      return null
    }
    function applyRepair(ctx) {
      ctx.effect(() => ctx.locale.register(REPAIR_NS, {
        zh: { open: '进入维修模式', description: '维修 Agent：协助排查和修复问题。点击进入修复模式，描述问题后发送。', opening: '正在打开维修…', failed: '无法打开维修会话，请重试', phone: '连接手机', phoneManage: '管理手机连接', phoneFailed: '无法读取手机连接状态' },
        en: { open: 'Enter repair mode', description: 'Repair Agent helps diagnose and resolve problems. Click to enter repair mode, describe the issue, and send when ready.', opening: 'Opening repair…', failed: 'Could not open repair. Please retry.', phone: 'Connect phone', phoneManage: 'Manage phone connection', phoneFailed: 'Could not read phone connection status.' },
        ja: {"open": "修復モードに入る", "description": "修復 Agent が問題の診断と解決を支援します。修復モードに入り、問題を説明して送信してください。", "opening": "修復を開いています…", "failed": "修復を開けません。もう一度お試しください。", "phone": "スマートフォンを接続", "phoneManage": "スマートフォン接続を管理", "phoneFailed": "接続状態を取得できません。"},
        es: {"open": "Entrar en modo de reparación", "description": "El agente de reparación ayuda a diagnosticar y resolver problemas. Entre, describa el problema y envíelo cuando esté listo.", "opening": "Abriendo reparación…", "failed": "No se pudo abrir la reparación. Inténtelo de nuevo.", "phone": "Conectar teléfono", "phoneManage": "Administrar conexión del teléfono", "phoneFailed": "No se pudo consultar el estado de conexión."},
        fr: {"open": "Passer en mode réparation", "description": "L’agent de réparation aide à diagnostiquer et résoudre les problèmes. Entrez, décrivez le problème et envoyez-le.", "opening": "Ouverture de la réparation…", "failed": "Impossible d’ouvrir la réparation. Réessayez.", "phone": "Connecter un téléphone", "phoneManage": "Gérer la connexion du téléphone", "phoneFailed": "Impossible de lire l’état de connexion."},
        de: {"open": "Reparaturmodus öffnen", "description": "Der Reparatur-Agent hilft bei Diagnose und Fehlerbehebung. Öffnen Sie den Modus, beschreiben Sie das Problem und senden Sie es ab.", "opening": "Reparatur wird geöffnet…", "failed": "Reparatur konnte nicht geöffnet werden. Bitte erneut versuchen.", "phone": "Telefon verbinden", "phoneManage": "Telefonverbindung verwalten", "phoneFailed": "Verbindungsstatus konnte nicht gelesen werden."},
        ru: {"open": "Открыть режим восстановления", "description": "Агент восстановления помогает выявлять и устранять проблемы. Откройте режим, опишите проблему и отправьте сообщение.", "opening": "Открытие восстановления…", "failed": "Не удалось открыть восстановление. Повторите попытку.", "phone": "Подключить телефон", "phoneManage": "Управлять подключением телефона", "phoneFailed": "Не удалось получить состояние подключения."},
        pt: {"open": "Entrar no modo de reparo", "description": "O agente de reparo ajuda a diagnosticar e resolver problemas. Entre no modo, descreva o problema e envie quando estiver pronto.", "opening": "Abrindo reparo…", "failed": "Não foi possível abrir o reparo. Tente novamente.", "phone": "Conectar telefone", "phoneManage": "Gerenciar conexão do telefone", "phoneFailed": "Não foi possível consultar o estado da conexão."}
      }))
      const bridge = window.dshDesktop
      if (typeof bridge?.getRepairDraft === 'function') ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({ name: 'conversation.input.dock', id: 'desktop-repair-draft' }, RepairDraft))
      if (typeof bridge?.openRepairAgent === 'function' || typeof bridge?.openMobilePairing === 'function') ctx.slots.inject('settings.launcher.action', () => ctx.slots.register({ name: 'settings.launcher.action', id: 'desktop-utilities', locale: REPAIR_NS, inject: () => ({ t: ctx.locale.bind(REPAIR_NS) }) }, DesktopUtilityActions))
    }

    // Ordinary http(s) clicks inside a conversation follow Settings → General → link opening.
    // Links outside that conversation, modifier clicks, the middle button, and explicit window.open stay with the browser.
    function readHttpLink(value, baseHref) {
      if (typeof value !== 'string' || value === '') return undefined
      try {
        const url = new URL(value, baseHref)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
        if (url.username !== '' || url.password !== '') return undefined
        return url.href
      } catch {
        return undefined
      }
    }

    function configuredLinkDestination(linkOpening, browserAvailable) {
      const opening = linkOpening === 'new-tab' ? 'new-tab' : 'sidebar'
      return opening === 'sidebar' && browserAvailable ? 'sidebar' : 'external'
    }

    function linkClickFollowsSetting(event, baseHref) {
      if (event.defaultPrevented || event.button !== 0) return undefined
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return undefined
      const target = event.target
      const anchor = target !== null && typeof target === 'object' && typeof target.closest === 'function'
        ? target.closest('a[href]')
        : undefined
      if (anchor === undefined || anchor === null || anchor.hasAttribute('download')) return undefined
      return readHttpLink(anchor.getAttribute('href'), baseHref)
    }

    function conversationSessionId(event) {
      const target = event.target
      const root = target !== null && typeof target === 'object' && typeof target.closest === 'function'
        ? target.closest('[data-conversation-session]')
        : undefined
      if (root === undefined || root === null || typeof root.getAttribute !== 'function') return undefined
      const sessionId = root.getAttribute('data-conversation-session')
      return typeof sessionId === 'string' && sessionId !== '' ? sessionId : undefined
    }

    function installConfiguredLinkClicks(ctx) {
      const forms = ctx.configForms
      const sidebar = ctx.sidebarRight
      const tabs = ctx.sidebarRightTabs
      if (forms === undefined || typeof forms.get !== 'function'
        || sidebar === undefined || typeof sidebar.openTabIn !== 'function'
        || tabs === undefined || typeof tabs.get !== 'function') return
      const settings = forms.get('ui-chat')
      if (settings === undefined || typeof settings.getSnapshot !== 'function') return
      ctx.effect(() => {
        if (typeof window.addEventListener !== 'function') return
        // Capture runs before a tool-row link stops the bubble, so search and fetch
        // links use the same setting as markdown. Stopping the event keeps chat
        // from opening the same address again and keeps the row from toggling.
        const onClick = (event) => {
          const url = linkClickFollowsSetting(event, window.location.href)
          if (url === undefined) return
          const sessionId = conversationSessionId(event)
          if (sessionId === undefined) return
          const linkOpening = settings.getSnapshot()?.value?.linkOpening
          const destination = configuredLinkDestination(linkOpening, tabs.get('browser') !== undefined)
          event.preventDefault()
          event.stopPropagation()
          if (destination === 'sidebar') {
            sidebar.openTabIn(sessionId, 'browser', { params: { url }, revealIfOpened: false })
            return
          }
          window.open(url, '_blank', 'noopener,noreferrer')
        }
        window.addEventListener('click', onClick, true)
        return () => window.removeEventListener('click', onClick, true)
      })
    }

    const FAILURE_NS = 'desktopPluginFailures'
    const failureMessages = {
      zh: {
        skipped: '已跳过，修复后请点重试', once: '本次未加载', timeout: '启动超时', failed: '未能启动', chat: '暂时无法登录或对话。',
        retry: '重试', update: '更新', disable: '停用', details: '插件详情', dismiss: '关闭', restart: '重启', logs: '查看日志', busy: '处理中…',
        confirmDisable: '确认在当前配置中停用 {name}？插件文件和数据会保留。',
        confirmUpdate: '将 {name} 从 {from} 更新至 {to}？此次更新会影响当前配置中的所有会话。',
        confirmRestart: '立即重启 Harness？正在运行的任务可能会中断。',
        restartRequired: '插件已更新，重启 Harness 后才能加载新版本。',
        updateLater: '已安装更新，重启后生效。', skippedUpdate: '已安装更新。本次启动已跳过该插件，请重启后检查加载状态。',
        restored: '更新未完成，已回滚到原版本。', restoreLater: '更新未完成，已回滚到原版本，重启后生效。',
        restoreFailed: '更新和回滚均失败，请查看插件详情和日志，必要时重新安装。',
        restoreOverridden: '更新未完成，原版本的恢复被其他配置覆盖。请检查插件详情。',
        noUpdate: '未找到兼容的正式更新版本。', stale: '插件状态已变化，请查看插件详情。',
        updated: '已安装更新，请在插件详情确认加载状态。', disabled: '已停用。', later: '操作已保存，重启后生效。',
        unavailable: '操作未完成，请查看插件详情或日志。', refused: '无法查询版本，请在插件详情检查来源和网络。'
      },
      en: {
        skipped: 'Skipped. Retry after fixing', once: 'Not loaded this time', timeout: 'Startup timed out', failed: 'Failed to start', chat: 'Sign-in or chat is temporarily unavailable.',
        retry: 'Retry', update: 'Update', disable: 'Disable', details: 'Plugin details', dismiss: 'Dismiss', restart: 'Restart', logs: 'View logs', busy: 'Working…',
        confirmDisable: 'Disable {name} in this profile? Its files and data will be kept.',
        confirmUpdate: 'Update {name} from {from} to {to}? This affects all sessions in this profile.',
        confirmRestart: 'Restart Harness now? This may interrupt running tasks.',
        restartRequired: 'Plugin updated. Restart Harness to load the new version.',
        updateLater: 'Update installed. Restart to apply it.', skippedUpdate: 'Update installed. This plugin was skipped this launch. Restart to check its activation.',
        restored: 'Update not completed. The previous version was restored.', restoreLater: 'Update not completed. Restart to apply the restored version.',
        restoreFailed: 'Update and rollback failed. Check plugin details and logs; you may need to reinstall.',
        restoreOverridden: 'Update not completed. Another setting overrides the restored version. Check plugin details.',
        noUpdate: 'No compatible stable update found.', stale: 'The plugin changed. Check its details.',
        updated: 'Update installed. Check plugin details for activation status.', disabled: 'Disabled.', later: 'Saved. Restart to apply the change.',
        unavailable: 'Action not completed. Check plugin details or logs.', refused: 'Could not check versions. Check the source and network in plugin details.'
      }
    }

    // Only use Host-listed registry releases. Never install by guessed spec, approve builds or grant exemptions here.
    function pluginFailureActions(ctx, bridge) {
      const unwrap = answer => {
        if (!answer?.ok) throw new Error('Remote unavailable')
        return answer.value
      }
      return async (action, row, t, current, retain) => {
        const { name, version } = row
        if (action === 'details') {
          ctx.get('pluginNavigation').openBundle(name)
          return
        }
        if (action === 'retry' || action === 'logs' || action === 'restart') {
          if (action === 'restart' && !window.confirm(t('confirmRestart'))) return
          const reply = await (action === 'retry' ? bridge.retry(name, version, row.entryId) : action === 'logs' ? bridge.openLog() : window.dshDesktop.restartHarness())
          return !reply?.ok ? 'unavailable' : action === 'retry' ? 'later' : undefined
        }
        if (!row.thirdParty || row.status === 'once') return 'unavailable'
        const manager = ctx.get('remote').pluginManager
        const inventory = unwrap(await manager.listBundles({ names: [name] }))
        const item = inventory.find(bundle => bundle.name === name)
        if (!current() || !item?.installed || item.readOnlyReason || item.official || (version && version !== item.version)) return 'stale'
        let change
        if (action === 'disable') {
          if (!item.enabled) return 'disabled'
          if (!window.confirm(t('confirmDisable', { name }))) return
          retain()
          change = unwrap(await manager.setBundleEnabled(name, false))
        } else if (action === 'update') {
          const list = unwrap(await manager.listVersions(name, {}))
          if (list.status !== 'listed') return 'refused'
          if (!current() || list.installed !== item.version) return 'stale'
          const candidate = list.versions.find(v => v.bundle && !v.prerelease && v.incompatible === undefined && v.deprecated === undefined)
          if (!candidate) return 'noUpdate'
          if (!window.confirm(t('confirmUpdate', { name, from: list.installed, to: candidate.version }))) return
          retain()
          const result = unwrap(await manager.updateBundle(name, candidate.version, { registry: list.registry }))
          if (result.step !== 'install') return 'unavailable'
          if (result.restore) {
            switch (result.restore.application) {
              case 'applied': return 'restored'
              case 'restart-required': return 'restoreLater'
              case 'overridden': return 'restoreOverridden'
              default: return 'restoreFailed'
            }
          }
          change = result.result
          if (change?.application === 'restart-required') return 'updateLater'
          // Updating the package does not rewrite this running Host's launch-time skip list.
          if (change?.application === 'applied' && row.status === 'skipped') return 'skippedUpdate'
        }
        if (change?.application === 'restart-required') return 'later'
        if (change?.application !== 'applied') return 'unavailable'
        return action === 'update' ? 'updated' : 'disabled'
      }
    }

    function FailureRow({ row, t, execute, dismiss, compact, retain, restartRequired }) {
      const { detached, recurring } = row
      const [feedback, setFeedback] = React.useState('')
      const [secondary, setSecondary] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const active = React.useRef(false)
      React.useEffect(() => {
        active.current = true
        return () => { active.current = false }
      }, [])
      const label = row.entryId ? `${row.name} (${row.entryId})` : row.name
      const button = action => React.createElement('button', {
        key: action, type: 'button', disabled: busy || (action === 'retry' && !row.version), 'aria-label': `${t(action)} ${label}`,
        onClick: async () => {
          if (action === 'dismiss') return dismiss(done || detached)
          // A failed restart or details navigation must not erase the update/rollback result.
          const report = ['details', 'logs', 'restart'].includes(action) ? setSecondary : setFeedback
          setSecondary('')
          setBusy(true)
          try {
            const next = await execute(action, row, t, () => active.current, retain)
            if (active.current && next) report(next)
          } catch {
            if (active.current) report('unavailable')
          } finally {
            if (active.current) setBusy(false)
          }
        }
      }, t(action))
      // A receipt describes an earlier occurrence. On reactivation the Host
      // owns the current state, even if the old disable completes late.
      const stale = recurring && ['disabled', 'updated', 'later', 'updateLater', 'skippedUpdate'].includes(feedback)
      React.useEffect(() => {
        if (stale) { setFeedback(''); retain(false) }
      }, [stale, retain])
      const receipt = stale ? '' : feedback
      const restart = restartRequired || ['later', 'updateLater', 'skippedUpdate', 'restoreLater'].includes(receipt)
      const done = restart || ['disabled', 'updated', 'restoreFailed', 'restoreOverridden'].includes(receipt)
      const actions = row.status === 'once' ? [] : restart ? ['restart', 'details'] : !row.thirdParty ? ['restart', 'logs']
        : done || detached ? ['details', 'logs']
          : compact ? ['retry', 'details'] : ['retry', 'update', 'disable', 'details', 'logs']
      const result = done || detached
      return React.createElement('div', { className: 'dsh-plugin-failure-row' },
        React.createElement('span', null, `${label} · ${t(result ? receipt || (restartRequired ? 'restartRequired' : 'busy') : row.status)} ${!result && row.affectsChat ? t('chat') : ''}`),
        ...actions.map(button), (!compact || result) && button('dismiss'),
        receipt && !result && React.createElement('span', null, t(receipt)),
        busy && (!result || receipt) && React.createElement('span', null, t('busy')),
        secondary && React.createElement('span', { role: 'status' }, t(secondary)))
    }

    const failureKey = row => row.status === 'restartRequired' ? JSON.stringify([row.name, row.version, row.status])
      : JSON.stringify([row.name, row.version, row.entryId, row.status, row.thirdParty])

    function PluginFailureNotice({ bridge, execute, t }) {
      const [rows, setRows] = React.useState(new Map())
      const [collapsed, setCollapsed] = React.useState(new Set())
      const storageKey = 'dsh-desktop-plugin-notice-dismissed'
      const [dismissed, setDismissed] = React.useState(() => {
        try { return new Set(JSON.parse(window.localStorage.getItem(storageKey) || '[]')) }
        catch { return new Set() }
      })
      React.useEffect(() => bridge.subscribe(next => setRows(previous => {
        // Only confirmed operations survive removal. If a removed failure
        // recurs, keep rollback diagnostics but not an old success receipt.
        const current = new Map()
        for (const row of next) {
          const key = failureKey(row)
          if (current.has(key) && !row.affectsChat) continue
          const old = previous.get(key)
          current.set(key, { ...row, retained: old?.retained, recurring: old?.detached || old?.recurring })
        }
        for (const [key, row] of previous) {
          if (row.retained && !current.has(key)) current.set(key, { ...row, detached: true })
        }
        return current
      })), [bridge])
      const visible = [], compact = []
      // A skipped bundle can have several failed entries, but its update and restart are package-wide.
      const restarts = new Map(), receipts = new Map()
      for (const [key, row] of rows) {
        if (row.status === 'restartRequired') restarts.set(row.name, key)
        if (row.retained) receipts.set(row.name, key)
      }
      for (const [key, row] of rows) {
        const restartKey = restarts.get(row.name)
        if (restartKey && ((receipts.get(row.name) ?? restartKey) !== key || collapsed.has(restartKey))) continue
        const retain = (value = true) => setRows(previous => {
          const next = new Map(previous)
          const item = previous.get(key)
          if (item?.detached && !value) next.delete(key)
          else if (item) next.set(key, { ...item, retained: value, recurring: false })
          return next
        })
        const persistent = row.status === 'skipped' && row.thirdParty
        const minimized = persistent && collapsed.has(key)
        if (collapsed.has(`done:${key}`) || (!persistent && (row.status === 'once' ? collapsed : dismissed).has(key))) continue
        const dismiss = done => {
          if (row.retained) retain(false)
          // Restart reminders belong to this Host: do not suppress them across page reloads.
          if (restartKey) return setCollapsed(old => new Set(old).add(restartKey))
          if (row.detached) return
          if (persistent || row.status === 'once') return setCollapsed(old => new Set(old).add(done ? `done:${key}` : key))
          const next = new Set([...dismissed, key].slice(-100))
          setDismissed(next)
          try { window.localStorage.setItem(storageKey, JSON.stringify([...next])) }
          catch { /* In-memory dismissal still applies. */ }
        }
        const group = minimized ? compact : visible
        group.push(React.createElement(FailureRow, {
          key, row, t, execute, dismiss, retain, restartRequired: Boolean(restartKey), compact: minimized
        }))
      }
      const panel = (id, group) => group.length ? React.createElement('div', { id, role: 'status', className: 'dsh-plugin-failure' }, ...group) : null
      return React.createElement(React.Fragment, null, panel('dsh-desktop-plugin-failure-notice', visible), panel('dsh-desktop-plugin-skip-retry', compact))
    }

    function installPluginFailureNotice(ctx) {
      const bridge = window.dshDesktopPluginFailures
      if (!bridge) return // Not a desktop application page, or Safe Mode.
      ctx.effect(() => ctx.locale.register(FAILURE_NS, failureMessages))
      const execute = pluginFailureActions(ctx, bridge)
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: 'desktop-plugin-failures', locale: FAILURE_NS,
        inject: () => ({ bridge, execute, t: ctx.locale.bind(FAILURE_NS) })
      }, PluginFailureNotice))
    }

    const inject = ['locale', 'slots', 'sessions', 'uiWorkspace', 'configForms', 'sidebarRight', 'sidebarRightTabs', 'theme']
    function apply(ctx) {
      // Shared page surfaces: keep the built-in light palette and lift dark greys together.
      ctx.effect(() => ctx.theme.overrideTokens('dsh-desktop-client-ui', {
        '--dsw-alias-bg-base': { light: 'var(--dsw-static-neutral-bluish-00)', dark: 'var(--dsw-static-neutral-bluish-900)' },
        '--dsw-alias-bg-document-preview': { light: 'var(--dsw-static-neutral-bluish-100)', dark: 'var(--dsw-static-neutral-bluish-900)' },
        '--dsw-alias-bg-layer-1': { light: 'var(--dsw-static-neutral-bluish-00)', dark: 'color-mix(in srgb, var(--dsw-static-neutral-bluish-875), white 2%)' },
        '--dsw-alias-bg-layer-2': { light: 'var(--dsw-static-neutral-bluish-00)', dark: 'color-mix(in srgb, var(--dsw-static-neutral-bluish-850), white 2%)' }
      }))
      installConfiguredLinkClicks(ctx)
      applyRepair(ctx)
      installPluginFailureNotice(ctx)
      ctx.effect(() => ctx.locale.register(ACTIONS_NS, actionMessages))
      const actionText = ctx.locale.bind(ACTIONS_NS)
      ctx.effect(() => ctx.locale.register(ENTERPRISE_NS, {
        zh: { learnMore: '了解企业版' }, en: { learnMore: 'Explore Enterprise' },
        ja: { learnMore: 'エンタープライズ版について' }, es: { learnMore: 'Conocer la edición empresarial' },
        fr: { learnMore: 'Découvrir la version entreprise' }, de: { learnMore: 'Enterprise-Version entdecken' },
        ru: { learnMore: 'Корпоративная версия' }, pt: { learnMore: 'Conhecer a versão empresarial' }
      }))
      const enterpriseText = ctx.locale.bind(ENTERPRISE_NS)
      ctx.slots.inject('settings.sidebar.footer', () => ctx.slots.register({
        name: 'settings.sidebar.footer', id: 'desktop-enterprise-entry', locale: ENTERPRISE_NS,
        inject: () => ({ t: enterpriseText })
      }, EnterpriseEntry))

      ctx.effect(() => {
        const id = 'dsh-desktop-preset-toolbar-style'
        if (document.getElementById(id)) return
        const style = document.createElement('style')
        style.id = id
        style.textContent = `${templateControlsCss}
          .dsh-plugin-failure { position:fixed; z-index:1000; top:48px; right:16px; max-width:min(720px,calc(100vw - 32px)); max-height:32vh; overflow:auto; border-radius:10px; background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); box-shadow:0 4px 16px color-mix(in srgb,currentColor 18%,transparent); pointer-events:auto; -webkit-app-region:no-drag; }
          #dsh-desktop-plugin-skip-retry { top:auto; bottom:16px; }
          .dsh-plugin-failure-row { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:10px 14px; overflow-wrap:anywhere; }
          .dsh-plugin-failure-row button { color:inherit; background:var(--dsw-alias-bg-layer-1); border:1px solid color-mix(in srgb,currentColor 25%,transparent); border-radius:6px; padding:4px 8px; cursor:pointer; }
          .dsh-plugin-failure-row button:disabled { cursor:wait; opacity:.6; }
          /* A 20% coat of the current tint leaves 80% of the original backdrop visible. */
          @media not (prefers-reduced-transparency: reduce) {
            html[data-platform="darwin"]:not([data-fullscreen]) div:not([data-shortcut-modal]):has(> [data-window-drag] [data-sidebar-toggle]) {
              /* Neutralize the background only; preserve the colors of icons and badges. */
              backdrop-filter: grayscale(100%) brightness(1.08);
              background-color: oklch(from var(--dsw-specific-sidebar-tint) calc(l + (1 - l) * 0.2) 0 0 / 0.2);
            }
          }
          [data-dsh-sidebar-brand-identity] { display:none !important; }
          /* Match the menu tint over an opaque base so scrolling rows cannot show through. */
          [data-menu-material="translucent"] > [id$="-models"] > [data-menu-group] > [data-menu-group-heading][data-stuck] {
            background: linear-gradient(var(--dsw-menu-surface-fill), var(--dsw-menu-surface-fill)),
              var(--dsw-alias-bg-base);
          }
          /* Third-party plugins (dshmarket, dsh-better-sidebar) draw custom icons via ::before on settings nav rows
             and expect the fallback gear to disappear. rc.4's official sidebar no longer uses a navIcon class;
             keep both the old span wrapper and a direct svg so either structure stays hidden. */
          [data-dsh-market-nav-icon] span[class*="navIcon"],
          [data-dsh-market-nav-icon] svg,
          [data-dsh-better-sidebar-settings-nav] span[class*="navIcon"],
          [data-dsh-better-sidebar-settings-nav] svg { display:none !important; }
          [data-dsh-enterprise-entry] {
            display:flex; align-items:center; gap:4px; min-height:36px; padding:0 12px;
            border-radius:8px; color:var(--dsw-alias-label-secondary); font-size:13px;
            line-height:20px; text-decoration:none;
          }
          [data-dsh-enterprise-entry]:hover { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-interactive-bg-hover); }
          [data-dsh-enterprise-entry]:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary); outline-offset:1px; }
          :root { --dsh-page-title-top-spacing:56px; }
          /* Utilities own their button layout; leave other contributions unconstrained. */
          [data-dsh-desktop-utilities] {
            display:flex; align-items:center; flex-wrap:wrap; gap:4px; padding:4px;
            flex:none; min-width:0; max-width:100%;
          }
          [data-dsh-desktop-utilities][data-wide="false"] { flex-direction:column; align-items:center; padding-inline:0; }
          [data-dsh-desktop-utilities] button {
            box-sizing:border-box; appearance:none; -webkit-appearance:none;
            display:inline-flex; align-items:center; justify-content:center; flex:none;
            width:32px; height:32px; padding:0; border:0; border-radius:8px;
            background:transparent; color:var(--dsw-alias-label-secondary); font:inherit; cursor:pointer;
          }
          [data-dsh-desktop-utilities] button:hover:not(:disabled) {
            background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary);
          }
          [data-dsh-desktop-utilities] button:focus-visible {
            outline:2px solid var(--dsw-alias-state-business-primary); outline-offset:2px;
          }
          [data-dsh-desktop-utilities] button:disabled { opacity:.5; cursor:wait; }
          [data-dsh-desktop-utility-actions] { display:flex; align-items:center; gap:4px; flex:none; }
          [data-dsh-desktop-utilities][data-wide="false"] [data-dsh-desktop-utility-actions] { flex-direction:column; }
          [data-dsh-desktop-utilities][data-wide="true"][data-has-error] {
            flex-direction:column; align-items:flex-end;
          }
          [data-dsh-utility-error] {
            min-width:0; max-width:11rem; overflow-wrap:anywhere; font-size:12px; line-height:1.4;
            color:var(--dsw-alias-label-primary);
          }
          /* Top-level page titles align with the sidebar brand row. Keep
             conversation chrome and detail/dialog headers in their own layout. */
          [data-plugin-panel] > header[data-window-drag] {
            padding-top:var(--dsh-page-title-top-spacing);
          }
          [data-dsh-preset-heading] { display:flex; align-items:center; flex-wrap:wrap; gap:12px 16px; }
          [data-dsh-preset-heading] h2 { margin:0; }
          [data-dsh-preset-actions] { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-left:auto; }
          [data-dsh-preset-actions] button { white-space:nowrap; }
          [data-dsh-preset-search] { margin-bottom:16px; }
          [data-dsh-preset-search] input[type=search] {
            box-sizing:border-box; width:100%; min-width:0; height:36px;
            border:1px solid var(--dsw-alias-border-l2); border-radius:10px;
            background:var(--dsw-alias-bg-module-platform); color:var(--dsw-alias-label-primary);
            padding:0 12px; font:inherit; font-size:13px;
          }
          [data-dsh-preset-search] input[type=search]::placeholder { color:var(--dsw-alias-label-caption); }
          [data-dsh-preset-search] input[type=search]:focus-visible {
            outline:2px solid var(--dsw-alias-state-business-primary); outline-offset:2px;
            background:var(--dsw-alias-bg-base);
          }
          /* Light tooltips follow the page surface. :not() beats the theme's light
             body rule without depending on stylesheet order, and does not match the
             dark attribute. The bubble has no edge of its own, so a white fill needs
             a border and shadow on the light canvas. Workbench hints omit data-side. */
          body:not([data-ds-dark-theme]) {
            --dsw-alias-tooltip-bg: var(--dsw-static-neutral-bluish-00);
            --dsw-alias-tooltip-label: var(--dsw-alias-label-primary);
            --dsw-alias-tooltip-key-bg: color-mix(in srgb, var(--dsw-alias-tooltip-bg), black 8%);
          }
          body:not([data-ds-dark-theme]) [role="tooltip"][data-side] {
            border: 1px solid var(--dsw-alias-border-l2);
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
          }
        `
        document.head.appendChild(style)
        return () => style.remove()
      })
      ctx.slots.inject('sidebar.brand.mark', () =>
        ctx.slots.inject('sidebar.brand.name', () =>
          ctx.slots.inject('conversation.hero.brand.mark', function* () {
            yield ctx.slots.register({ name: 'sidebar.brand.mark' }, () => React.createElement(DesktopBrandMark))
            yield ctx.slots.register({ name: 'sidebar.brand.name' }, DesktopBrandName)
            yield ctx.slots.register(
              { name: 'conversation.hero.brand.mark' },
              ConversationBrandMark
            )
          })
        )
      )
      ctx.slots.inject('sidebar.workspaces.session.menu.item', () =>
        ctx.slots.register({
          name: 'sidebar.workspaces.session.menu.item',
          id: 'desktop-delete-session', locale: ACTIONS_NS,
          order: 900,
          inject: () => ({
            t: actionText,
            deleteSession: (sessionId) => {
              const workspace = ctx.get('uiWorkspace')
              if (!workspace) throw new Error(actionText('workspaceUnavailable'))
              return workspace.deleteSession(sessionId)
            }
          })
        }, DeleteSessionMenuItem)
      )
      ctx.slots.inject('sidebar.workspaces.session.menu.item', () =>
        ctx.slots.register({
          name: 'sidebar.workspaces.session.menu.item',
          id: 'desktop-open-session-folder', locale: ACTIONS_NS,
          order: 800,
          inject: () => ({
            t: actionText,
            openInFinder: (sessionId) => {
              const cwd = ctx.get('sessions').list.getSnapshot().byId[sessionId]?.cwd
              if (!cwd) throw new Error(actionText('directoryUnavailable'))
              return window.dshDesktop.openInFinder(cwd)
            }
          })
        }, OpenSessionFolderMenuItem)
      )
    }

    exports.TemplateLibraryControls = TemplateLibraryControls
    exports.apply = apply
    exports.inject = inject
    exports.readHttpLink = readHttpLink
    exports.configuredLinkDestination = configuredLinkDestination
    exports.linkClickFollowsSetting = linkClickFollowsSetting
    exports.conversationSessionId = conversationSessionId
    return module.exports
  }
})
