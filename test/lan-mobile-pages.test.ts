import { describe, expect, it } from 'vitest'
import {
  applyPendingCreatedSessions,
  renderDesktopPairingPage,
  renderMobilePage,
  renderMobileReconnectPage,
  renderPairingPinPage,
  type PendingCreatedSession
} from '../src/main/mobile/lan-mobile-pages'

describe('LAN mobile page', () => {
  it('renders product identity safely across all mobile surfaces', () => {
    const productName = `Acme & <img src=x onerror='bad'>`
    const escaped = 'Acme &amp; &lt;img src=x onerror=&#39;bad&#39;&gt;'
    const home = renderMobilePage({ locale: 'en', productName })
    const reconnect = renderMobileReconnectPage('zh', 'lan', { productName })
    const pin = renderPairingPinPage('en', productName)
    const desktop = renderDesktopPairingPage({ locale: 'en', productName, qrSvg: '', pairingUrl: '', expiresAt: 0, connected: false })
    for (const page of [home, reconnect, pin, desktop]) {
      expect(page).toContain(escaped)
      expect(page).not.toContain(productName)
      for (const match of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
        expect(() => new Function(match[1] ?? '')).not.toThrow()
      }
    }
    const pinData = /const T=(.*?);\s*async function submitPin/s.exec(pin)?.[1]
    expect(JSON.parse(pinData ?? '{}').unavailable).toContain(productName)
    expect(renderMobilePage({ locale: 'en' })).toContain('<title>DSH Mobile</title>')
    expect(renderPairingPinPage('en')).toContain('<title>Pairing DSH</title>')
    expect(renderMobileReconnectPage('en')).toContain('<title>Reconnect DSH</title>')
  })

  it('emits parseable browser JavaScript', () => {
    const html = renderMobilePage({ locale: 'zh' })
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]!)
    expect(scripts).not.toHaveLength(0)
    for (const script of scripts) expect(() => new Function(script)).not.toThrow()
  })

  it('uses the DSH brand color and follows system dark mode', () => {
    const html = renderMobilePage({ locale: 'en' })
    expect(html).toContain('--brand:#4d6bfe')
    expect(html).toContain('prefers-color-scheme:dark')
    expect(html).toContain('content="#ffffff" media="(prefers-color-scheme:light)"')
    expect(html).toContain('content="#141416" media="(prefers-color-scheme:dark)"')
    expect(html).toContain('/brand-logo/light')
    expect(html).not.toContain('id="chatTitle"')
    expect(html).toContain('body.chat-open header{display:none}')
    expect(html).toContain('body.chat-open .shell{padding:env(safe-area-inset-top) 14px 0}')
    expect(html).toContain('.chat-toolbar{position:absolute;inset:0 0 auto;z-index:2;min-height:40px;padding:0;background:transparent')
    expect(html).toContain('background:var(--card)!important;box-shadow:0 2px 8px')
    expect(html).toContain('.chat-open .messages{padding-top:4px;padding-bottom:calc(84px + var(--tunnel-warn-h))}')
    expect(html).toContain('.composer{position:absolute;z-index:2;inset:auto 0 0;padding:10px 0 5px;background:transparent;pointer-events:none}')
    expect(html).toContain('.composer-inner:focus-within{border-color:color-mix')
    expect(html).toContain('box-shadow:inset 0 0 0 1px color-mix')
    expect(html).not.toContain('class="send-label"')
    expect(html).toContain('id="send" class="primary" aria-label="Send" disabled')
    expect(html).toContain('.composer .primary,.primary.cancel{width:40px;min-width:40px;border-radius:50%')
    expect(html).toContain('id="prompt" rows="1"')
    expect(html).toContain('function syncPromptUi()')
    expect(html).toContain("prompt.style.height='40px'")
    expect(html).toContain('Math.min(150,Math.max(40,prompt.scrollHeight))')
    expect(html).toContain("$('prompt').oninput=syncPromptUi")
    expect(html).toContain('@media(display-mode:standalone)')
    expect(html).not.toContain("</svg>返回</button>")
    expect(html).not.toContain("</svg>Back</button>")
    expect(html).toContain("document.body.classList.add('chat-open')")
    expect(html).toContain("document.body.classList.remove('chat-open')")
    expect(html).toContain("history.replaceState({view:'sessions'},'')")
    expect(html).toContain("history.pushState({view:'chat',sessionId:id")
    expect(html).toContain("window.addEventListener('popstate'")
    expect(html).toContain("if(history.state?.view==='chat')history.back()")
    expect(html).toContain("function showSessionList()")
    expect(html).toContain("try{await loadWorkspaces();syncWorkspaceUi()}catch(e){showError('listError',e)}await loadSessions()")
    expect(html).toContain('pendingCreatedSessions.push({workspaceId,sessionId:created.sessionId})')
    expect(html).toContain(`pendingCreatedSessions=${applyPendingCreatedSessions.name}(workspaces,pendingCreatedSessions,serverItems,archivedIds)`)
    expect(html).toContain(applyPendingCreatedSessions.toString())
    expect(html).not.toContain('pending.applied')
    expect(html).toContain('workspace.sessionIds=[created.sessionId,...ids]')
    expect(html).toContain("function handleHistory(state)")
    expect(html).toContain("function recentSession()")
    expect(html).toContain("await openRecentSession()")
    expect(html).toContain("new EventSource('/api/session/stream?sessionId='")
    expect(html).toContain("source.addEventListener('snapshot'")
    expect(html).toContain("source.addEventListener('event'")
    expect(html).toContain('requestAnimationFrame(()=>flushStreamRender(sessionId))')
    expect(html).toContain('function patchLastStreamMessage(messages)')
    expect(html).toContain("queueStreamRender(sessionId,type!=='assistant/chunk')")
    expect(html).toContain("if(type!=='assistant/chunk')schedulePendingSync(sessionId)")
    expect(html).not.toContain("applyHistory({events:streamEvents,projections:streamProjections},pendingQuestion,false);void rpc('interaction.pending'")
    expect(html.indexOf('openSessionStream(id);await loadHistory(true)')).toBeGreaterThan(-1)
    expect(html).toContain('id="questionComposer" class="question-composer" hidden')
    expect(html).toContain("rpc('interaction.pending',{sessionId})")
    expect(html).toContain("rpc('interaction.answer',{rpcId:current.rpcId")
    expect(html).toContain("rpc('interaction.cancel',{rpcId:current.rpcId")
    expect(html).toContain("block.name==='ask_user_question'")
    expect(html).toContain('Submit answers')
    expect(html).toContain('Recommended')
    expect(html).not.toContain('id="presetControl"')
    expect(html).not.toContain('class="preset-control"')
    expect(html).toContain('id="settings" class="settings-trigger"')
    expect(html).toContain('id="sessionSettings" class="session-settings" hidden')
    expect(html).toContain('#composer .session-settings{z-index:1;bottom:calc(76px + var(--tunnel-warn-h))}')
    expect(html).toContain("rpc('agentPreset.list',{})")
    expect(html).toContain("rpc('agentPreset.select',{sessionId:activeSession,agentPreset:next})")
    expect(html).toContain("rpc('session.models',{sessionId})")
    expect(html).toContain("rpc('session.selectModel',{sessionId:activeSession,provider,model")
    expect(html).toContain("rpc('session.create',{workspaceId})")
    expect(html).not.toContain("session.create',{workspaceId,...(agentPreset")
    expect(html).toContain("preset.availability!=='hidden'||preset.id===currentPreset")
    expect(html).toContain('"presetAgent":"Agent mode"')
    expect(html).toContain('"presetChat":"Chat mode"')
    expect(html).toContain('"presetStandard":"Legacy mode"')
    expect(html).not.toContain('创造模式')
    expect(html).not.toContain('Creator mode')
    expect(html).not.toContain('presetCordis')
    expect(renderMobilePage({ locale: 'zh' })).toContain('"presetAgent":"智能体模式"')
    expect(html).toContain('function presetIsLocked(){return!sessionBlank||optimisticPrompts.length>0}')
    expect(html).toContain('sessionBlank=false;awaitingTurnStartedAt=Date.now()-1000;agentRunning=true')
    expect(html).toContain('Preset is locked after the first message.')
    expect(html).toContain('function modelSelectionOf(projections){const selection=projections&&projections.values&&projections.values.modelSelection;return normalizeSelection(selection&&selection.next)}')
    expect(html).toContain('if(!value||typeof value.provider!==\'string\'||!value.provider||typeof value.model!==\'string\'||!value.model)return null')
    expect(html).toContain('const selected=modelSelectionOf(summary&&summary.projections)||modelSelectionOf(streamProjections);if(selected)modelCatalog.current=selected')
    expect(html).toContain('function showSessionModel(selection){const next=normalizeSelection(selection);if(!next||settingsBusy||!modelCatalog||sameModelSelection(modelCatalog.current,next))return;modelCatalog.current=next;if(!$(\'sessionSettings\').hidden)renderSessionSettings()}')
    expect(html).toContain("if(type==='model/selection')showSessionModel(entry.data)")
    expect(html).toContain('showSessionModel(modelSelectionOf(value.projections))')
    expect(html).toContain('const selected=normalizeSelection(value&&value.selected)||normalizeSelection({provider,model,...(reasoningEffort?{reasoningEffort}:{})});if(selected)modelCatalog.current=selected')
    expect(html).not.toContain('modelCatalog.current=modelCatalog.default=value.selected')
    expect(html).toContain('if(model)model.disabled=settingsBusy||!routable')
    expect(html).toContain("else if(e.target.id==='modelSelect'){const chosen=selectedModelEntry();syncEffortOptions();selectModel(chosen)}")
    expect(html).toContain('id="todoDock" class="todo-dock"')
    expect(html).toContain('function updateTodos(projections)')
    expect(html).toContain('projections?.values?.todos')
    expect(html).toContain('Deep diving...</div>')
    expect(html).toContain("box.innerHTML=messages.map(renderMessage).join('')+status")
    expect(html).not.toContain('id="turnStatus"')
    expect(html).toContain('.messages .turn-status{align-self:flex-start;flex:none;margin:3px 4px}')
    expect(html).not.toContain("||'<div class=\"empty\">'+L.noSessions+'</div>'")
    expect(html).toContain('.thinking[data-state=running] .activity-summary:after')
    expect(html).not.toContain('.thinking[data-state=running] summary:after')
    expect(html).toContain('function messagesWithOptimistic(durable)')
    expect(html).toContain('targetCount:nextOptimisticTarget(text)')
    expect(html).toContain("optimisticPrompts=optimisticPrompts.filter(item=>(counts.get(item.text)||0)<item.targetCount)")
    expect(html).toContain('class=\"skeleton\"')
    expect(html).toContain(
      'const delay=streamConnected?HISTORY_POLL_IDLE_CAP_MS:agentRunning||pendingQuestion?HISTORY_POLL_ACTIVE_MS:idlePollMs'
    )
    expect(html).toContain('HISTORY_POLL_ACTIVE_MS=250,HISTORY_POLL_IDLE_MS=750')
    // An idle chat left open must not keep refetching the whole history forever.
    expect(html).toContain('if(!activeSession||document.hidden)return')
    expect(html).toContain(
      'idlePollMs=Math.min(Math.round(idlePollMs*1.5),HISTORY_POLL_IDLE_CAP_MS)'
    )
    expect(html).toContain("t==='user/message'")
    expect(html).toContain("message.source?.kind==='user'")
    expect(html).toContain("t==='assistant/message'")
    expect(html).not.toContain('id=\"stop\"')
    expect(html).toContain('id=\"cancel\"')
    expect(html).toContain("chunk.type==='text-delta'")
    expect(html).toContain("block?.type==='text'")
    expect(html).toContain('font-size:16px')
    expect(html).toContain('maximum-scale=1')
    expect(html).toContain('rel="apple-touch-icon" href="/app-icon"')
    expect(html).toContain('apple-mobile-web-app-capable')
    expect(html).toContain("chunk.type!=='reasoning-delta'")
    expect(html).toContain('class=\"thinking\" data-state=')
    expect(html).toContain("streamKey=kind+':'+String(chunk.index??0)")
    expect(html).not.toContain("(streaming?' open':'')")
    expect(html).toContain('class="thinking" data-state="\'+state+\'"')
    expect(html).toContain(
      'key=JSON.stringify([messages,pendingQuestion?.rpcId||null,agentRunning,currentTodos,todoExpanded])'
    )
    expect(html).toContain('class=\"tool\" data-state=')
    expect(html).toContain('class=\"activity-leading\"')
    expect(html).toContain('class=\"activity-dot\"')
    expect(html).toContain('class=\"activity-summary\"')
    expect(html).toContain('function reasoningSummary(text,streaming)')
    expect(html).toContain('.thinking,.tool{position:relative;margin:0;white-space:normal}')
    expect(html).not.toContain('.thinking,.tool{border:1px solid var(--line)')
    expect(html).toContain('function markdown(text)')
    expect(html).toContain('function tableCells(line)')
    expect(html).toContain('class=\"table-wrap\"')
    expect(html).toContain('flex-direction:column;gap:0')
    expect(html).toContain('visualViewport')
    expect(html).toContain('var(--app-height,100dvh)')
    expect(html).toContain('id=\"workspaceHint\"')
    expect(html).toContain('id=\"newSession\" class=\"new-session\" disabled')
    expect(html).toContain('class=\"session-hero\"')
    expect(html).toContain('class=\"workspace-panel\"')
    expect(html).toContain('padding:calc(6px + env(safe-area-inset-top))')
    expect(html).toContain('header{height:48px')
    expect(html).toContain('.session-hero{display:flex;align-items:center')
    expect(html).toContain('padding:7px 2px 11px')
    expect(html).toContain('.session-actions select{flex:1;min-width:0;height:39px')
    expect(html).toContain('id=\"sessionCount\" class=\"session-count\"')
    expect(html).toContain('class=\"session-mark\"')
    expect(html).toContain('class=\"row-copy\"')
    expect(html).toContain("workspaces[0].workspaceId")
    expect(html).toContain('function refreshAll()')
    expect(html).toContain('function relativeTime(value)')
    expect(html).toContain("<time>'+esc(relativeTime(s.updatedAt))+'</time>")
    expect(html).toContain("$('workspaceHint').hidden=selected")
    expect(html).toContain('showToast(L.refreshed)')
    expect(html).not.toContain("esc(s.cwd||s.sessionId)")
    expect(html).toContain('@keyframes connectedPulse')
    expect(html).not.toContain('Connected on local network')
    expect(html).toContain("fetch('/api/status',{cache:'no-store'})")
    expect(html).toContain("location.replace('/disconnected')")
    expect(html).toContain('setInterval(checkConnection,1500)')
    expect(html).toContain('function showUnreachableOverlay()')
    expect(html).toContain('This remote address is no longer valid. Scan the new QR code in Connect Phone on the computer.')
    expect(html).toContain('This remote link expires in about {n} min')
    expect(html).toContain('id="tunnelWarn" class="tunnel-warn"')
    expect(html.indexOf('class="composer-inner"')).toBeLessThan(html.indexOf('id="tunnelWarn" class="tunnel-warn"'))
    expect(html).toContain('.tunnel-warn{margin:4px 16px 0;padding:0;background:transparent;color:var(--muted);font-size:11px;line-height:1.3;text-align:center;white-space:nowrap')
    expect(html).toContain('body.tunnel-warn-open{--tunnel-warn-h:18px}')
    expect(html).not.toContain('position:fixed;left:50%;bottom:calc(12px + env(safe-area-inset-bottom))')
    expect(html).toContain("status.classList.add('error-state')")
    expect(html).toContain("if(r.status===401)")
    expect(html).toContain('e.disconnected=true')
    expect(html).toContain("function showError(id,error)")
    expect(html).toContain("showError('chatError',e)")
    expect(html).not.toContain("$('chatError').textContent=e.message")
    expect(html).toContain('archivedIds=value.archivedSessionIds||[]')
    expect(html).toContain('archivedSessionIds=archivedIds')
    expect(html).toContain('archived=new Set(archivedSessionIds)')
    expect(html).not.toContain('new Set(value.archivedSessionIds||[])')
    expect(html).toContain('!archived.has(s.sessionId)')
  })

  it('renders an adaptive reconnect action for the Home Screen app', () => {
    const zh = renderMobileReconnectPage('zh')
    const en = renderMobileReconnectPage('en')
    const tunnelZh = renderMobileReconnectPage('zh', 'tunnel')
    expect(zh).toContain('连接已断开')
    expect(zh).toContain('href="/reconnect">重新连接')
    expect(zh).toContain('请确保手机和电脑连接到同一 Wi-Fi，然后点下面的按钮重新连接。')
    const unavailable = renderMobileReconnectPage('zh', 'lan', { resumeUnavailable: true })
    expect(unavailable).toContain('这部手机没有可恢复的连接。请回到电脑前，扫描「连接手机」里的新二维码。')
    expect(unavailable).not.toContain('href="/reconnect"')
    expect(zh).not.toContain('class="approval"')
    expect(zh).not.toContain('class="network"')
    expect(zh).not.toContain('class="symbol"')
    expect(en).toContain('Connection lost')
    expect(tunnelZh).toContain('输入连接密码')
    expect(tunnelZh).toContain('隧道地址仍可用')
    expect(tunnelZh).not.toContain('连接到同一 Wi-Fi')
    for (const html of [zh, en]) {
      expect(html).toContain('prefers-color-scheme:dark')
      expect(html).toContain('/brand-logo/light')
      expect(html).toContain('/brand-logo/dark')
    }
  })

  it('uses DSH styling on both pairing surfaces', () => {
    const desktop = renderDesktopPairingPage({
      qrSvg: '<svg></svg>',
      pairingUrl: 'http://192.168.1.2/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'en',
      connected: false
    })
    const phone = renderPairingPinPage('en')
    for (const html of [desktop, phone]) {
      expect(html).toContain('prefers-color-scheme:dark')
      for (const script of [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
        (match) => match[1]!
      ))
        expect(() => new Function(script)).not.toThrow()
    }
    expect(desktop).toContain('/desktop/disconnect')
    expect(desktop).toContain('class="pin-panel')
    expect(desktop).not.toContain('--request-bg:#f5f7ff')
    expect(desktop).toContain('prefers-color-scheme:dark')
    expect(phone).toContain('/brand-logo/light')
    const home = renderMobilePage({ locale: 'en' })
    expect(home).toContain('id="recentSessions"')
    expect(home).toContain('Connected to your computer')
    expect(desktop).toContain('<svg class="device"')
    expect(desktop).toContain('class="toPhone"')
    expect(desktop).toContain('class="onPhone"')
    expect(desktop).toContain('--paper:#1d1d20')
    expect(desktop).toMatch(/\.qr\{[^}]*background:#fff/)
    expect(desktop).toContain('.qr:has(.qr-loading.show){background:var(--button)}')
    expect(desktop).toMatch(/\.qr-loading\{[^}]*color:var\(--sub\)/)
    expect(desktop).toContain('Connecting over the internet…')
    expect(desktop).toContain('Copied')
    expect(desktop).not.toContain('Link copied')
    expect(desktop).not.toContain('id="copyToast"')
    expect(desktop).toContain('id="copyBtn" class="copy"')
    expect(desktop).toContain('id="copyTip"')
    expect(desktop).toContain('class="copy-icon"')
    expect(desktop).toContain('async function copyUrl()')
    expect(desktop).toContain('Switching to WiFi connection mode')
    expect(desktop).toContain('class="mode-switch" role="group"')
    expect(desktop).toContain('id="qrLoading" class="qr-loading" role="status"')
    expect(desktop).toContain('class="spinner" aria-hidden="true"')
    expect(desktop).toContain('id="urlRow" class="meta"')
    expect(desktop).toContain('id="pinPanel" class="pin-panel')
    expect(desktop).toContain("Can't open? Try another link")
    expect(desktop).toContain('id="fallbackLink" class="fallback-link hide"')
    expect(desktop).toContain("fetch('/desktop/tunnel/fallback'")
    expect(desktop).toContain('async function switchFallback()')
    expect(desktop).toContain("pinAction('/desktop/pin/consent'")
    expect(desktop).toContain('function startTunnelProgress(enableTunnel)')
    expect(desktop).toContain("byId('qrLoading').classList.add('show')")
    expect(desktop).toContain("byId('qrLoading').classList.remove('show')")
    expect(desktop).not.toContain('tunnelProgressValue')
    expect(desktop).not.toContain('tunnelProgressBar')
    expect(desktop).toContain('aria-label="Phone pairing QR code"><svg></svg></div>')
    expect(desktop).toContain("byId('qrCode').innerHTML=j.qrSvg")
    expect(desktop).not.toContain("document.getElementById('qrContainer').innerHTML=j.qrSvg")
    expect(desktop).toContain('if(phoneConnected||modeSwitching||tunnelLoading||pinBusy)return')
    expect(desktop).toContain('if(selectedTunnelTab===enableTunnel&&tunnelActive===enableTunnel&&pairingUrl)return')
    expect(desktop).toContain('Phone connected')
    expect(desktop).toContain('Keep this computer awake and DSH running.')
    expect(desktop).toContain('onclick="window.close()">Done</button>')
    expect(desktop).toContain("document.body.classList.toggle('phone-connected'")
    expect(desktop).toContain('function syncModeControls(connected)')
    expect(desktop).not.toContain('📶')
    expect(desktop).not.toContain('🌐')
    const modePanel = desktop.slice(
      desktop.indexOf('class="lead"'),
      desktop.indexOf('<div id="pinPanel"')
    )
    expect(modePanel).toContain('class="mode-switch"')
    expect(modePanel.indexOf('class="mode-switch"')).toBeLessThan(
      modePanel.indexOf('class="hint" id="modeHint"')
    )
    expect(phone).toContain('prefers-color-scheme:dark')
    expect(phone).toContain('--brand:#4d6bfe')
    expect(phone).toContain('--bg:#141416')
    expect(phone).toContain('/brand-logo/dark')
    expect(phone).toContain('background:var(--panel)')
    expect(phone).toContain('content="#141416" media="(prefers-color-scheme:dark)"')
    expect(phone).toContain("fetch('/pair/verify'")
    expect(phone).toContain('Enter pairing password')
    expect(phone).toContain('Show password on the computer')
    expect(phone).toContain('Cannot reach the desktop. Start DSH Desktop and try again.')
    expect(phone).toContain("location.replace('/')")
    expect(phone).not.toContain("location.href='/'")
  })

  it.each([true, false])('moves one illustration per connection and respects motion preference (motion=%s)', motion => {
    const html = renderDesktopPairingPage({
      locale: 'en', connected: false, pairingUrl: 'http://localhost/pair', expiresAt: Date.now() + 60_000,
      qrSvg: '<svg></svg>'
    })
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
    const elements = pairingPageElements()
    const lead = elements.get('lead')
    const paired = elements.get('pairedArt')
    const body = elements.get('body')
    let animations = 0
    const device = {
      parentNode: lead,
      getBoundingClientRect: () => ({ x: device.parentNode === lead ? 10 : 150, y: 20, width: 180, height: 100 }),
      animate: () => { animations++; return { cancel() {} } }
    }
    for (const parent of [lead, paired]) {
      Object.assign(parent, { prepend: () => { device.parentNode = parent }, addEventListener() {} })
    }
    const document = {
      body, getElementById: elements.get,
      querySelector: (selector: string) => selector === '.device' ? device : lead
    }
    const run = new Function('document', 'matchMedia', 'fetch', 'setInterval', script + ';return renderConnection')
    const renderConnection = run(document, () => ({ matches: motion, addEventListener() {} }),
      async () => ({ ok: false }), () => 0) as (connected: boolean) => void
    renderConnection(true)
    expect(device.parentNode).toBe(paired)
    expect(body.classList.contains('justJoined')).toBe(motion)
    expect(elements.get('btnTunnel').disabled).toBe(true)
    renderConnection(true)
    expect(animations).toBe(motion ? 1 : 0)
    renderConnection(false)
    expect(device.parentNode).toBe(lead)
    expect(body.classList.contains('justJoined')).toBe(false)
    expect(elements.get('btnTunnel').disabled).toBe(false)
  })

  it('keeps the loading layer intact across consecutive mode switches', async () => {
    const desktop = renderDesktopPairingPage({
      qrSvg: '<svg id="initial"></svg>',
      pairingUrl: 'http://192.168.1.2/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'en',
      connected: false
    })
    const script = /<script>([\s\S]*?)<\/script>/.exec(desktop)?.[1]
    expect(script).toBeTruthy()

    const classList = () => {
      const values = new Set<string>()
      return {
        add: (...names: string[]) => names.forEach((name) => values.add(name)),
        remove: (...names: string[]) => names.forEach((name) => values.delete(name)),
        toggle: (name: string, force?: boolean) => {
          const next = force ?? !values.has(name)
          if (next) values.add(name)
          else values.delete(name)
          return next
        },
        contains: (name: string) => values.has(name)
      }
    }
    const ids = [
      'qrLoading',
      'tunnelLoadingText',
      'arc',
      'actionError',
      'btnLan',
      'btnTunnel',
      'url',
      'qrCode',
      'fallbackLink',
      'modeHint',
      'tunnelError',
      'pinPanel',
      'pinValue',
      'pinHint',
      'pinConsent',
      'pinActions',
      'connection',
      'expires',
      'qrPanel',
      'qrContainer',
      'urlRow',
      'retryTunnel',
      'noLink',
      'pinInstruction',
      'pinPrivacy',
      'pinReset'
    ]
    const elements = Object.fromEntries(
      ids.map((id) => [
        id,
        {
          id,
          classList: classList(),
          disabled: false,
          hidden: false,
          checked: false,
          setAttribute: (_name: string, _value: string) => undefined,
          textContent: '',
          innerHTML: '',
          offsetWidth: 152,
          style: { width: '' }
        }
      ])
    )
    const document = {
      ...pairingArtFixture(),
      body: { classList: classList() },
      getElementById: (id: string) => elements[id]
    }
    const toggleResults = [
      {
        ok: true,
        active: true,
        pairingUrl: 'https://example.trycloudflare.com/pair?token=test',
        qrSvg: '<svg id="tunnel"></svg>',
        expiresAt: Date.now() + 60_000,
        pairingPin: '123456',
        pinRevealed: true
      },
      {
        ok: true,
        active: false,
        pairingUrl: 'http://192.168.1.2/pair?token=next',
        qrSvg: '<svg id="lan"></svg>',
        expiresAt: Date.now() + 60_000
      }
    ]
    const fetch = async (input: string) => {
      if (input === '/desktop/tunnel/toggle') {
        const value = toggleResults.shift()
        return { ok: true, json: async () => value }
      }
      if (input === '/desktop/status') {
        return { ok: true, json: async () => ({ connected: false }) }
      }
      if (input === '/desktop/tunnel/status') {
        return { ok: true, json: async () => ({ active: false }) }
      }
      throw new Error(`Unexpected request: ${input}`)
    }
    const run = new Function(
      'document',
      'fetch',
      'navigator',
      'setInterval',
      'setTimeout',
      'location',
      'window',
      `${script};return {switchMode}`
    )
    const api = run(
      document,
      fetch,
      { clipboard: { writeText: () => undefined } },
      () => 0,
      (callback: () => void) => {
        callback()
        return 0
      },
      { reload: () => undefined },
      { close: () => undefined }
    ) as { switchMode: (enabled: boolean) => Promise<void> }
    const loadingNode = elements.qrLoading

    const enteringTunnel = api.switchMode(true)
    expect(elements.qrLoading?.classList.contains('show')).toBe(true)
    expect(elements.urlRow?.hidden).toBe(true)
    expect(elements.qrContainer?.hidden).toBe(false)
    expect(elements.qrCode?.hidden).toBe(true)
    await enteringTunnel
    expect(elements.pinPanel?.hidden).toBe(false)
    expect(elements.qrPanel?.hidden).toBe(true)
    expect(elements.pinValue?.textContent).toBe('123456')
    expect(elements.qrCode?.innerHTML).toBe('<svg id="tunnel"></svg>')
    expect(elements.qrLoading).toBe(loadingNode)
    expect(elements.qrLoading?.classList.contains('show')).toBe(false)
    expect(elements.tunnelLoadingText?.textContent).toBe('Connecting over the internet…')
    expect(elements.url?.textContent).toBe('https://example.trycloudflare.com/pair?token=test')

    const returningToWifi = api.switchMode(false)
    expect(elements.qrLoading?.classList.contains('show')).toBe(true)
    expect(elements.urlRow?.hidden).toBe(true)
    await returningToWifi
    expect(elements.urlRow?.hidden).toBe(false)
    expect(elements.qrCode?.innerHTML).toBe('<svg id="lan"></svg>')
    expect(elements.pinPanel?.hidden).toBe(true)
    expect(elements.qrPanel?.hidden).toBe(false)
    expect(elements.qrLoading).toBe(loadingNode)
    expect(elements.qrLoading?.classList.contains('show')).toBe(false)
    expect(elements.tunnelLoadingText?.textContent).toBe('Switching to WiFi connection mode')
    expect(elements.url?.textContent).toBe('http://192.168.1.2/pair?token=next')
    expect(toggleResults).toHaveLength(0)
  })

  it('does not offer the LAN address as the internet pairing link', async () => {
    const desktop = renderDesktopPairingPage({
      qrSvg: '<svg id="lan"></svg>',
      pairingUrl: 'http://192.168.1.2/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'zh',
      connected: false
    })
    expect(desktop).toContain('公网链接生成后会显示在这里')
    const script = /<script>([\s\S]*?)<\/script>/.exec(desktop)?.[1]
    expect(script).toBeTruthy()
    const elements = pairingPageElements()
    elements.url.textContent = 'http://192.168.1.2/pair?token=test'
    elements.qrCode.innerHTML = '<svg id="lan"></svg>'
    let active = false
    let release: (value: { ok: boolean; error?: string }) => void = () => undefined
    const fetch = async (input: string) => {
      if (input === '/desktop/tunnel/toggle') {
        const value = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
          release = resolve
        })
        return { ok: true, json: async () => value }
      }
      if (input === '/desktop/status') {
        return { ok: true, json: async () => ({ connected: false }) }
      }
      if (input === '/desktop/tunnel/status') {
        return { ok: true, json: async () => active
          ? { active, pairingUrl: 'https://example.invalid/pair', qrSvg: '<svg id="remote"></svg>' }
          : { active, pairingUrl: 'http://192.168.1.2/pair', qrSvg: '<svg id="lan"></svg>' }
        }
      }
      throw new Error(`Unexpected request: ${input}`)
    }
    const api = runPairingScript(script ?? '', elements, fetch)

    await new Promise<void>(resolve => setImmediate(resolve))
    const switching = api.switchMode(true)
    expect(elements.url.textContent).toBe('公网链接生成后会显示在这里')
    expect(elements.qrCode.innerHTML).toBe('')
    expect(elements.url.textContent).not.toContain('192.168')
    release({ ok: false, error: 'Unable to create an internet tunnel.' })
    await switching
    expect(elements.url.textContent).toBe('公网链接生成后会显示在这里')
    expect(elements.tunnelError.textContent).toContain('隧道建立失败')
    await api.poll()
    expect(elements.get('retryTunnel').hidden).toBe(false)
    expect(elements.qrCode.innerHTML).toBe('')
    expect(elements.url.textContent).not.toContain('192.168')

    // A late tunnel result must recover without a second click.
    active = true
    await api.poll()
    expect(elements.get('retryTunnel').hidden).toBe(true)
    expect(elements.tunnelError.hidden).toBe(true)
    expect(elements.qrCode.hidden).toBe(false)
    expect(elements.qrCode.innerHTML).toBe('<svg id="remote"></svg>')
    expect(elements.url.textContent).toBe('https://example.invalid/pair')
  })

  it.each(['refused', 'response lost', 'delayed switch', 'pin'] as const)(
    'recovers from an unsuccessful switch to Wi-Fi (%s)', async outcome => {
      const remote = 'https://example.invalid/pair?token=remote'
      const lan = 'http://192.168.1.2/pair?token=lan'
      const expiresAt = Date.now() + 60_000
      const qrSvg = '<svg id="remote"></svg>'
      const pin = outcome === 'pin'
      const html = renderDesktopPairingPage({
        qrSvg, pairingUrl: remote, expiresAt, locale: 'zh', connected: false,
        tunnelActive: true, tunnelProvider: 'cloudflare', pinRevealed: pin, pairingPin: '123456'
      })
      const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''
      const elements = pairingPageElements()
      const { get, url, qrCode } = elements
      url.textContent = remote
      qrCode.innerHTML = qrSvg
      const wifi = { active: false, pairingUrl: lan, qrSvg: '<svg id="lan"></svg>', expiresAt }
      let switched = false
      let count = 0
      const api = runPairingScript(script, elements, async input => {
        if (input === '/desktop/status') return { ok: true, json: async () => ({ connected: false }) }
        if (input === '/desktop/tunnel/toggle') {
          if (++count === 1) {
            if (outcome === 'response lost') {
              switched = true
              throw new Error('Response lost')
            }
            return { ok: false, json: async () => ({ ok: false, error: 'Switch refused' }) }
          }
          switched = true
          return { ok: true, json: async () => ({ ...wifi, ok: true }) }
        }
        expect(input).toBe('/desktop/tunnel/status')
        return { ok: true, json: async () => switched ? wifi : {
          active: true, provider: 'cloudflare', pairingUrl: remote, qrSvg, expiresAt,
          pinRevealed: pin, pairingPin: '123456'
        } }
      })

      // Let the initial status poll finish before testing a second, fresh poll.
      await new Promise<void>(resolve => setImmediate(resolve))
      const switching = api.switchMode(false)
      expect(qrCode.hidden).toBe(true)
      expect(get('urlRow').hidden).toBe(true)
      await switching
      expect(get('btnTunnel').classList.contains('active')).toBe(true)
      expect(get('btnLan').disabled).toBe(false)
      expect(get('modeHint').classList.contains('switch-error')).toBe(true)
      expect(get('modeHint').textContent).toContain('Wi-Fi')
      expect(get('pinPanel').hidden).toBe(!pin)
      expect(get('qrPanel').hidden).toBe(pin)
      expect(qrCode.innerHTML).toBe(qrSvg)
      expect(url.textContent).toBe(remote)
      if (!pin) expect(get('urlRow').hidden).toBe(false)

      await api.poll()
      if (outcome !== 'response lost') {
        expect(get('modeHint').classList.contains('switch-error')).toBe(true)
        expect(get('btnTunnel').classList.contains('active')).toBe(true)
        if (pin) expect(get('pinValue').textContent).toBe('123456')
        else expect(qrCode.hidden).toBe(false)
        if (outcome === 'delayed switch') {
          switched = true
          await api.poll()
        } else {
          await api.switchMode(false)
        }
      }
      expect(get('modeHint').classList.contains('switch-error')).toBe(false)
      expect(get('modeHint').textContent).toContain('同一 Wi-Fi')
      expect(get('btnLan').classList.contains('active')).toBe(true)
      expect(get('pinPanel').hidden).toBe(true)
      expect(qrCode.hidden).toBe(false)
      expect(qrCode.innerHTML).toBe(wifi.qrSvg)
      expect(url.textContent).toBe(lan)
    }
  )

  it('localizes both pairing surfaces from the desktop preference', () => {
    const desktop = renderDesktopPairingPage({
      qrSvg: '<svg></svg>',
      pairingUrl: 'http://192.168.1.2/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'zh',
      connected: false
    })
    const phone = renderPairingPinPage('zh')
    expect(desktop).toContain('<html lang="zh-CN">')
    expect(desktop).toContain('用手机继续对话')
    expect(desktop).toContain('同一 Wi-Fi')
    expect(desktop).toContain('互联网')
    expect(desktop).toContain('将手机和电脑连到同一 Wi-Fi。')
    expect(desktop).toContain('正在建立互联网连接…')
    expect(desktop).toContain('用手机相机扫码，在浏览器中打开 DSH。')
    expect(desktop).toContain('无需安装 App。')
    const footer = desktop.split('<footer>')[1]?.split('</footer>')[0] ?? ''
    expect(footer.match(/<a /g)).toHaveLength(1)
    const connected = desktop.split('id="connection"')[1]?.split('</section>')[0] ?? ''
    expect(connected).toContain('utm_content=phone#mobile-access')
    expect(connected).toContain('企业版提供独立 App')
    expect(connected).not.toContain('token=test')
    expect(footer).toContain('>企业版提供独立 App<svg')
    expect(footer).not.toContain('了解企业版')
    expect(footer).not.toContain('安卓 App 需接入')
    expect(footer).not.toContain('token=test')
    expect(footer).toContain('utm_content=phone#mobile-access')
    expect(footer).toContain('target="_blank" rel="noreferrer noopener"')
    expect(desktop).toContain('生成长期密码')
    expect(desktop).toContain('id="pinPanel" class="pin-panel" hidden')
    expect(desktop).toContain('[hidden],.hide,')
    expect(desktop).toContain(
      '跨网络连接，扫码后输入 6 位密码。'
    )
    expect(desktop).toContain('断开连接')
    expect(desktop).toContain('请保持电脑唤醒，并让 DSH 继续运行。')
    expect(desktop).toContain('onclick="window.close()">完成</button>')
    expect(desktop).toContain('已复制')
    expect(desktop).not.toContain('链接已复制')
    expect(desktop).toContain('扫码打不开？换一条线路')
    expect(desktop).toContain('正在切换备用线路')
    expect(desktop).toContain('id="copyBtn"')
    expect(desktop).toContain('id="copyTip"')
    expect(desktop).not.toContain('id="copyToast"')
    expect(phone).toContain('输入连接密码')
    expect(phone).toContain('在电脑上查看密码')
    expect(phone).toContain('暂时无法连接桌面端，请先启动 DSH Desktop。')
  })

  it('renders the temporary pin hint with remaining seconds from one helper', () => {
    const desktop = renderDesktopPairingPage({
      qrSvg: '<svg></svg>',
      pairingUrl: 'https://example.trycloudflare.com/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'zh',
      connected: false,
      tunnelActive: true,
      pairingPin: '123456',
      pinConsent: false,
      pinRevealed: true,
      pinExpiresAt: Date.now() + 258_000
    })
    expect(desktop).toMatch(/id="pinHint" class="pin-hint">\d+ 秒后失效/)
    expect(desktop).toContain('id="pinValue" class="pin-value">123456</div>')
    expect(desktop).toContain('id="qrPanel" hidden')
    expect(desktop).toContain('重新扫码')
    expect(desktop).toContain('生成长期密码')
  })

  it('renders a compact management state when a phone is already connected', () => {
    const desktop = renderDesktopPairingPage({
      qrSvg: '<svg></svg>',
      pairingUrl: 'http://192.168.1.2/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'en',
      connected: true
    })
    expect(desktop).toContain('<body class="phone-connected">')
    expect(desktop).toContain('class="connection show"')
    expect(desktop).toContain('Phone connected')
    expect(desktop).toContain('.phone-connected .pairing,.phone-connected footer')
    expect(desktop).toContain('onclick="switchMode(false)" disabled>')
    expect(desktop).toContain('onclick="switchMode(true)" disabled>')
    expect(desktop).toContain('button:disabled{cursor:default;opacity:.58}')
    expect(desktop).toContain('id="fallbackLink" class="fallback-link hide"')
  })

  it('shows tunnel errors only on the internet tab', () => {
    const wifi = renderDesktopPairingPage({
      qrSvg: '<svg></svg>',
      pairingUrl: 'http://192.168.1.2/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'zh',
      connected: false,
      tunnelActive: false,
      tunnelError: 'Unable to create an internet tunnel. Cloudflare: reset'
    })
    const internet = renderDesktopPairingPage({
      qrSvg: '<svg></svg>',
      pairingUrl: 'https://primary.trycloudflare.com/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'zh',
      connected: false,
      tunnelActive: true,
      tunnelProvider: 'cloudflare',
      tunnelError: 'Unable to create an internet tunnel. Cloudflare: reset'
    })
    expect(wifi).toContain('id="tunnelError" class="tunnel-err" role="status"></div>')
    expect(wifi).not.toContain('id="tunnelError" class="tunnel-err show"')
    expect(wifi).toContain('selectedTunnelTab=false')
    expect(internet).toContain(
      'id="tunnelError" class="tunnel-err show" role="status">隧道建立失败：Unable to create an internet tunnel. Cloudflare: reset</div>'
    )
    expect(internet).toContain('selectedTunnelTab=true')
  })

  it('keeps the internet tab selected after a failed tunnel switch', async () => {
    const desktop = renderDesktopPairingPage({
      qrSvg: '<svg id="initial"></svg>',
      pairingUrl: 'http://192.168.1.2/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'zh',
      connected: false
    })
    const script = /<script>([\s\S]*?)<\/script>/.exec(desktop)?.[1]
    expect(script).toBeTruthy()

    const classList = () => {
      const values = new Set<string>()
      return {
        add: (...names: string[]) => names.forEach((name) => values.add(name)),
        remove: (...names: string[]) => names.forEach((name) => values.delete(name)),
        toggle: (name: string, force?: boolean) => {
          const next = force ?? !values.has(name)
          if (next) values.add(name)
          else values.delete(name)
          return next
        },
        contains: (name: string) => values.has(name)
      }
    }
    const ids = [
      'qrLoading',
      'tunnelLoadingText',
      'arc',
      'actionError',
      'btnLan',
      'btnTunnel',
      'url',
      'qrCode',
      'fallbackLink',
      'modeHint',
      'tunnelError',
      'pinPanel',
      'pinValue',
      'pinHint',
      'pinConsent',
      'pinActions',
      'connection',
      'expires',
      'qrPanel',
      'qrContainer',
      'urlRow',
      'retryTunnel',
      'noLink',
      'pinInstruction',
      'pinPrivacy',
      'pinReset'
    ]
    const elements = Object.fromEntries(
      ids.map((id) => [
        id,
        {
          id,
          classList: classList(),
          disabled: false,
          hidden: false,
          checked: false,
          setAttribute: (_name: string, _value: string) => undefined,
          textContent: '',
          innerHTML: '',
          offsetWidth: 152,
          style: { width: '' }
        }
      ])
    )
    const document = {
      ...pairingArtFixture(),
      body: { classList: classList() },
      getElementById: (id: string) => elements[id]
    }
    const fetch = async (input: string, init?: { body?: string }) => {
      if (input === '/desktop/tunnel/toggle') {
        const enable = init?.body ? (JSON.parse(init.body) as { enable?: boolean }).enable : true
        if (enable) {
          return {
            ok: true,
            json: async () => ({
              ok: false,
              error: 'Unable to create an internet tunnel. Cloudflare: reset'
            })
          }
        }
        return {
          ok: true,
          json: async () => ({
            ok: true,
            active: false,
            pairingUrl: 'http://192.168.1.2/pair?token=test',
            qrSvg: '<svg id="lan"></svg>'
          })
        }
      }
      if (input === '/desktop/status') {
        return { ok: true, json: async () => ({ connected: false }) }
      }
      if (input === '/desktop/tunnel/status') {
        return { ok: true, json: async () => ({ active: false }) }
      }
      throw new Error(`Unexpected request: ${input}`)
    }
    const run = new Function(
      'document',
      'fetch',
      'navigator',
      'setInterval',
      'setTimeout',
      'location',
      'window',
      `${script};return {switchMode,selectedTunnelTab:()=>selectedTunnelTab}`
    )
    const api = run(
      document,
      fetch,
      { clipboard: { writeText: () => undefined } },
      () => 0,
      (callback: () => void) => {
        callback()
        return 0
      },
      { reload: () => undefined },
      { close: () => undefined }
    ) as { switchMode: (enabled: boolean) => Promise<void>; selectedTunnelTab: () => boolean }

    await api.switchMode(true)
    expect(api.selectedTunnelTab()).toBe(true)
    expect(elements.btnTunnel?.classList.contains('active')).toBe(true)
    expect(elements.btnLan?.classList.contains('active')).toBe(false)
    expect(elements.tunnelError?.classList.contains('show')).toBe(true)
    expect(elements.tunnelError?.textContent).toContain('隧道建立失败：')
    expect(elements.tunnelError?.textContent).toContain('Unable to create an internet tunnel')
    expect(elements.modeHint?.textContent).toContain('跨网络连接，扫码后输入 6 位密码。')

    await api.switchMode(false)
    expect(api.selectedTunnelTab()).toBe(false)
    expect(elements.btnLan?.classList.contains('active')).toBe(true)
    expect(elements.tunnelError?.classList.contains('show')).toBe(false)
    expect(elements.tunnelError?.textContent).toContain('Unable to create an internet tunnel')
  })

  it('shows the backup-link action only for an active Cloudflare tunnel', () => {
    const cloudflare = renderDesktopPairingPage({
      qrSvg: '<svg></svg>',
      pairingUrl: 'https://primary.trycloudflare.com/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'en',
      connected: false,
      tunnelActive: true,
      tunnelProvider: 'cloudflare'
    })
    const pinggy = renderDesktopPairingPage({
      qrSvg: '<svg></svg>',
      pairingUrl: 'https://fallback.a.pinggy.link/pair?token=test',
      expiresAt: Date.now() + 60_000,
      locale: 'en',
      connected: false,
      tunnelActive: true,
      tunnelProvider: 'pinggy'
    })
    expect(cloudflare).toContain('id="fallbackLink" class="fallback-link"')
    expect(cloudflare).not.toContain('id="fallbackLink" class="fallback-link hide"')
    expect(pinggy).toContain('id="fallbackLink" class="fallback-link hide"')
  })
})
describe('pending created sessions', () => {
  const serverItems = [
    { workspaceId: 'w1', title: 'One', sessionIds: ['s1'] },
    { workspaceId: 'w2', title: 'Two', sessionIds: [] as string[] }
  ]
  const pending: PendingCreatedSession[] = [{ workspaceId: 'w1', sessionId: 's-new' }]

  function cloneWorkspaces(items: typeof serverItems) {
    return items.map((workspace) => ({
      ...workspace,
      sessionIds: [...(Array.isArray(workspace.sessionIds) ? workspace.sessionIds : [])]
    }))
  }

  it('reapplies a session the server snapshot has not caught up to', () => {
    const first = cloneWorkspaces(serverItems)
    const stillPending = applyPendingCreatedSessions(first, pending, serverItems, [])
    expect(first[0]?.sessionIds).toEqual(['s-new', 's1'])
    expect(stillPending).toEqual(pending)

    const second = cloneWorkspaces(serverItems)
    const stillPendingAgain = applyPendingCreatedSessions(second, stillPending, serverItems, [])
    expect(second[0]?.sessionIds).toEqual(['s-new', 's1'])
    expect(stillPendingAgain).toEqual(pending)
    expect(serverItems[0]?.sessionIds).toEqual(['s1'])
    expect(serverItems[1]?.sessionIds).toEqual([])
  })

  it('drops the pending entry once any workspace lists the session', () => {
    const seen = [
      { workspaceId: 'w1', title: 'One', sessionIds: ['s-new', 's1'] },
      { workspaceId: 'w2', title: 'Two', sessionIds: [] as string[] }
    ]
    const workspaces = cloneWorkspaces(seen)
    expect(applyPendingCreatedSessions(workspaces, pending, seen, [])).toEqual([])
    expect(workspaces[0]?.sessionIds).toEqual(['s-new', 's1'])
    expect(seen[0]?.sessionIds).toEqual(['s-new', 's1'])
  })

  it('drops the pending entry once the session is archived', () => {
    const workspaces = cloneWorkspaces(serverItems)
    expect(applyPendingCreatedSessions(workspaces, pending, serverItems, ['s-new'])).toEqual([])
    expect(workspaces[0]?.sessionIds).toEqual(['s1'])
  })

  it('keeps the pending entry when its workspace is not in the snapshot', () => {
    const other = [{ workspaceId: 'w2', title: 'Two', sessionIds: ['s1'] }]
    const workspaces = cloneWorkspaces(other)
    expect(applyPendingCreatedSessions(workspaces, pending, other, [])).toEqual(pending)
    expect(workspaces[0]?.sessionIds).toEqual(['s1'])
    expect(workspaces).toHaveLength(1)
  })
})

describe('desktop pairing page QR expiry self-healing', () => {
  it('reloads the page when the pairing countdown reaches zero and no phone is connected', () => {
    const html = renderDesktopPairingPage({
      qrSvg: '<svg></svg>',
      pairingUrl: 'http://192.168.1.4:39871/pair?token=abc123',
      expiresAt: Date.now() + 60_000,
      locale: 'en',
      connected: false,
      tunnelActive: false,
      tunnelLoading: false,
      tunnelUrl: undefined,
      tunnelError: undefined
    })
    const countdown = /function updateCountdown\(\)\{[\s\S]*?\n  \}/.exec(html)?.[0]
    expect(countdown).toBeTruthy()
    expect(countdown).toContain('T.expired')
    expect(countdown).toContain('location.reload()')
    expect(countdown).toContain('phoneConnected')
    expect(countdown).toContain('pairingUrl')
    expect(countdown).toContain('modeSwitching')
  })
})

describe('desktop pairing page expiry copy', () => {
  it('describes automatic refresh instead of asking the user to reopen the window', () => {
    const html = renderDesktopPairingPage({
      qrSvg: '<svg></svg>',
      pairingUrl: 'http://192.168.1.4:39871/pair?token=abc123',
      expiresAt: Date.now() + 60_000,
      locale: 'en',
      connected: false,
      tunnelActive: false,
      tunnelLoading: false,
      tunnelUrl: undefined,
      tunnelError: undefined
    })
    expect(html).toContain('QR expired. Refreshing automatically')
    expect(html).not.toContain('Reopen this window')
  })
})

function pairingArtFixture() {
  const lead = {}
  const device = { parentNode: lead }
  return {
    documentElement: { lang: 'zh-CN' },
    querySelector: (selector: string) => selector === '.device' ? device : lead
  }
}

interface PairingElement {
  id: string
  setAttribute: (name: string, value: string) => void
  classList: {
    add: (...names: string[]) => void
    remove: (...names: string[]) => void
    toggle: (name: string, force?: boolean) => boolean
    contains: (name: string) => boolean
  }
  disabled: boolean
  hidden: boolean
  checked: boolean
  textContent: string
  innerHTML: string
  offsetWidth: number
  style: { width: string }
}

function pairingPageElements(): {
  get(id: string): PairingElement
  url: PairingElement
  qrCode: PairingElement
  tunnelError: PairingElement
} {
  const store = new Map<string, PairingElement>()
  const get = (id: string): PairingElement => {
    const existing = store.get(id)
    if (existing) return existing
    const values = new Set<string>()
    const element: PairingElement = {
      id,
      setAttribute: () => undefined,
      classList: {
        add: (...names: string[]) => names.forEach((name) => values.add(name)),
        remove: (...names: string[]) => names.forEach((name) => values.delete(name)),
        toggle: (name: string, force?: boolean) => {
          const next = force ?? !values.has(name)
          if (next) values.add(name)
          else values.delete(name)
          return next
        },
        contains: (name: string) => values.has(name)
      },
      disabled: false,
      hidden: false,
      checked: false,
      textContent: '',
      innerHTML: '',
      offsetWidth: 152,
      style: { width: '' }
    }
    store.set(id, element)
    return element
  }
  return { get, url: get('url'), qrCode: get('qrCode'), tunnelError: get('tunnelError') }
}

function runPairingScript(
  script: string,
  elements: { get(id: string): PairingElement },
  fetch: (input: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>
): { switchMode: (enabled: boolean) => Promise<void>; poll: () => Promise<void> } {
  const classList = () => {
    const values = new Set<string>()
    return {
      add: (...names: string[]) => names.forEach((name) => values.add(name)),
      remove: (...names: string[]) => names.forEach((name) => values.delete(name)),
      toggle: (name: string, force?: boolean) => {
        const next = force ?? !values.has(name)
        if (next) values.add(name)
        else values.delete(name)
        return next
      },
      contains: (name: string) => values.has(name)
    }
  }
  const run = new Function(
    'document',
    'fetch',
    'navigator',
    'setInterval',
    'setTimeout',
    'location',
    'window',
    `${script};return {switchMode,poll}`
  )
  return run(
    {
      ...pairingArtFixture(),
      body: { classList: classList() },
      getElementById: (id: string) => elements.get(id)
    },
    fetch,
    { clipboard: { writeText: () => undefined } },
    () => 0,
    (callback: () => void) => {
      callback()
      return 0
    },
    { reload: () => undefined },
    { close: () => undefined }
  ) as { switchMode: (enabled: boolean) => Promise<void>; poll: () => Promise<void> }
}
