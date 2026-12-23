export interface MobilePageOptions {
  locale: 'en' | 'zh'
  productName?: string
}

export interface PendingCreatedSession {
  workspaceId: string
  sessionId: string
}

interface PendingWorkspace {
  workspaceId?: string
  sessionIds?: string[]
}

interface PendingServerWorkspace {
  sessionIds?: unknown
}

/**
 * Keep a phone-created session in its workspace until the follow snapshot
 * lists or archives it. Each workspace reload replaces the local list with
 * the server snapshot, so an id the server has not caught up to has to be
 * spliced in again.
 */
export function applyPendingCreatedSessions(
  workspaces: PendingWorkspace[],
  pending: PendingCreatedSession[],
  serverItems: PendingServerWorkspace[],
  archivedIds: readonly string[]
): PendingCreatedSession[] {
  const stillPending: PendingCreatedSession[] = []
  for (const item of pending) {
    const seen = serverItems.some((workspace) => (
      Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(item.sessionId)
    )) || archivedIds.includes(item.sessionId)
    if (seen) continue
    const workspace = workspaces.find((candidate) => candidate.workspaceId === item.workspaceId)
    const sessionIds = workspace?.sessionIds
    if (workspace && Array.isArray(sessionIds) && !sessionIds.includes(item.sessionId)) {
      workspace.sessionIds = [item.sessionId, ...sessionIds]
    }
    stillPending.push({ workspaceId: item.workspaceId, sessionId: item.sessionId })
  }
  return stillPending
}

export function renderMobilePage({ locale, productName = 'DSH Desktop' }: MobilePageOptions): string {
  const mobileName = productName === 'DSH Desktop' ? 'DSH Mobile' : productName
  const zh = locale === 'zh'
  return `<!doctype html>
<html lang="${zh ? 'zh-CN' : 'en'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
  <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme:light)">
  <meta name="theme-color" content="#141416" media="(prefers-color-scheme:dark)">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="${escapeHtml(mobileName)}">
  <link rel="icon" href="/app-icon">
  <link rel="apple-touch-icon" href="/app-icon">
  <title>${escapeHtml(mobileName)}</title>
  <style>
    :root{color-scheme:light;--paper:#fff;--sidebar:#f7f8fa;--ink:#18191c;--muted:#81858c;--line:#e5e7eb;--card:#fff;--hover:#f2f3f5;--surface:#f7f7f5;--brand:#4d6bfe;--tunnel-warn-h:0px}
    @media(prefers-color-scheme:dark){:root{color-scheme:dark;--paper:#141416;--sidebar:#19191b;--ink:#f5f5f6;--muted:#95979d;--line:#303034;--card:#1d1d20;--hover:#29292d;--surface:#202023;--brand:#6f86ff}}
    *{box-sizing:border-box}html,body{height:100%;overflow:hidden}body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    button,input,textarea,select{font:inherit}.shell{max-width:760px;height:var(--app-height,100dvh);margin:auto;padding:calc(6px + env(safe-area-inset-top)) 14px calc(8px + env(safe-area-inset-bottom));display:flex;flex-direction:column}
    header{height:48px;display:flex;flex:none;align-items:center;justify-content:space-between;padding:0 3px}.brand{font-size:15px;font-weight:600;letter-spacing:-.01em;display:flex;align-items:center;gap:8px}.brand img{width:35px;height:20px;object-fit:contain}.brand .dark-logo{display:none}@media(prefers-color-scheme:dark){.brand .light-logo{display:none}.brand .dark-logo{display:block}}.status{width:8px;height:8px;border-radius:50%;margin-right:4px;background:#35a867;box-shadow:0 0 0 0 rgba(53,168,103,.42);animation:connectedPulse 1.8s ease-out infinite}.status.connecting{background:var(--muted);animation:none}.status.error-state{background:#e34d59;animation:none}@keyframes connectedPulse{70%{box-shadow:0 0 0 7px rgba(53,168,103,0)}100%{box-shadow:0 0 0 0 rgba(53,168,103,0)}}
    .view{display:none;min-height:0}.view.active{display:flex;flex:1;flex-direction:column}.toolbar{display:flex;flex:none;gap:8px;align-items:center;padding:12px 0}.toolbar select{flex:1;min-width:0}#sessionsView{padding-top:2px}.session-hero{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 2px 11px}.session-heading{min-width:0}.session-heading h1{margin:0;font-size:24px;line-height:1.15;letter-spacing:-.035em;font-weight:650}.session-heading p{margin:0 0 1px;color:var(--muted);font-size:10.5px}.workspace-panel{flex:none;border:1px solid var(--line);border-radius:14px;background:var(--surface);padding:9px}.workspace-label{display:block;margin:0 2px 4px;color:var(--muted);font-size:10px;font-weight:600;letter-spacing:.08em;text-transform:uppercase}.session-actions{display:flex;gap:7px}.session-actions select{flex:1;min-width:0;height:39px;background:var(--card);font-weight:500}.icon-button{display:grid;place-items:center;width:39px;height:39px;padding:0;background:var(--card)}.icon-button.refreshing svg{animation:spin .65s linear infinite}.new-session{display:flex;align-items:center;gap:5px;height:36px;flex:none;border-color:var(--ink);border-radius:11px;padding:6px 11px;background:var(--ink);color:var(--paper);font-weight:600}.new-session:hover{background:var(--ink);opacity:.86}.new-session:disabled{cursor:default;opacity:.35}.new-session svg{display:block}.workspace-hint{color:var(--muted);font-size:12px;line-height:1.4;padding:7px 2px 1px}.workspace-hint[hidden]{display:none}.list-heading{display:flex;align-items:center;justify-content:space-between;padding:14px 2px 6px}.list-heading strong{font-size:13px;font-weight:650}.session-count{display:grid;place-items:center;min-width:24px;height:20px;border-radius:999px;background:var(--surface);color:var(--muted);font-size:11px;font-variant-numeric:tabular-nums}body.chat-open header{display:none}body.chat-open .shell{padding:env(safe-area-inset-top) 14px 0}#chatView{position:relative}.chat-toolbar{position:absolute;inset:0 0 auto;z-index:2;min-height:40px;padding:0;background:transparent;pointer-events:none}.back{display:grid;place-items:center;flex:none;width:40px;height:40px;border:1px solid var(--line)!important;border-radius:50%;padding:0!important;background:var(--card)!important;box-shadow:0 2px 8px rgba(0,0,0,.06);pointer-events:auto}.back:hover{background:var(--hover)!important}.back svg{display:block}
    select,button,textarea{border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:10px;padding:10px 12px}button{cursor:pointer}button:hover{background:var(--hover)}button.primary{display:flex;align-items:center;justify-content:center;gap:6px;flex:none;min-width:68px;height:40px;border:1px solid var(--ink);border-radius:13px;padding:0 11px 0 13px;background:var(--ink);color:var(--paper);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--paper) 10%,transparent),0 2px 5px rgba(0,0,0,.14);transition:transform .14s ease,opacity .14s ease,box-shadow .14s ease}.primary svg{display:block;flex:none}.primary:hover:not(:disabled){background:var(--ink);opacity:.88;transform:translateY(-1px)}.primary:active:not(:disabled){transform:translateY(0);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--paper) 8%,transparent),0 1px 2px rgba(0,0,0,.12)}.primary:disabled{cursor:default;border-color:var(--line);background:var(--surface);color:var(--muted);box-shadow:none}button.quiet{background:transparent}
    .list{display:grid;grid-template-columns:minmax(0,1fr);min-width:0;align-content:start;gap:8px;overflow-y:auto;padding:0 0 12px}.row{width:100%;min-width:0;display:flex;align-items:center;gap:11px;text-align:left;background:var(--card);border:1px solid var(--line);border-radius:15px;padding:12px;transition:background .16s ease,transform .16s ease}.row:hover,.row:active{background:var(--surface);transform:translateY(-1px)}.session-mark{display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:11px;background:var(--surface);color:var(--ink)}.row-copy{min-width:0;flex:1}.row strong{display:block;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.row time{display:block;margin-top:2px;color:var(--muted);font-size:11px;font-variant-numeric:tabular-nums}.row-chevron{flex:none;color:var(--muted);opacity:.7}.empty{display:flex;min-height:190px;align-items:center;justify-content:center;flex-direction:column;padding:42px 18px;text-align:center;color:var(--muted)}.empty-mark{display:grid;place-items:center;width:44px;height:44px;margin-bottom:12px;border-radius:14px;background:var(--surface);color:var(--ink)}.empty strong{color:var(--ink);font-size:14px}.empty span:last-child{max-width:220px;margin-top:4px;font-size:12px}.messages{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:0;padding:18px 4px}.chat-open .messages{padding-top:4px;padding-bottom:calc(84px + var(--tunnel-warn-h))}.message{max-width:100%;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink);line-height:1.65}.message.user{align-self:flex-end;max-width:82%;background:var(--hover);border-radius:22px;padding:9px 15px;margin:8px 0 14px}.message.assistant{align-self:stretch;padding:0 4px;margin:0}.message .role{display:none}
    .markdown{white-space:normal}.markdown>*:first-child{margin-top:0}.markdown>*:last-child{margin-bottom:0}.markdown p{margin:0 0 10px}.markdown h1,.markdown h2,.markdown h3{line-height:1.3;margin:18px 0 8px}.markdown h1{font-size:22px}.markdown h2{font-size:19px}.markdown h3{font-size:16px}.markdown ul{margin:8px 0;padding-left:22px}.markdown pre{overflow:auto;background:var(--hover);border:1px solid var(--line);border-radius:10px;padding:12px;font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace}.markdown code{background:var(--hover);border-radius:5px;padding:2px 5px;font:13px ui-monospace,SFMono-Regular,Menlo,monospace}.markdown pre code{padding:0;background:none}.markdown a{color:var(--brand)}.table-wrap{width:100%;overflow-x:auto;margin:10px 0;-webkit-overflow-scrolling:touch}.markdown table{width:100%;min-width:420px;border-collapse:collapse;font-size:13px;line-height:1.5}.markdown th,.markdown td{padding:9px 10px;border:1px solid var(--line);text-align:left;vertical-align:top}.markdown th{background:var(--hover);font-weight:600}.thinking,.tool{position:relative;margin:0;white-space:normal}.thinking summary,.tool summary{position:relative;min-height:34px;cursor:pointer;list-style:none;border-radius:6px;padding:5px 2px;color:var(--ink);font-size:14px;line-height:24px;display:flex;align-items:center;gap:0;overflow:hidden}.thinking summary:hover,.tool summary:hover{background:var(--hover)}.thinking summary::-webkit-details-marker,.tool summary::-webkit-details-marker{display:none}.activity-leading{width:16px;height:16px;display:grid;place-items:center;flex:none;margin-right:6px;color:var(--muted)}.activity-leading svg{display:block}.activity-title{flex:none;font-weight:400}.activity-dot{width:2px;height:2px;margin:0 8px;border-radius:50%;background:var(--muted);opacity:.7;flex:none}.activity-summary{position:relative;min-width:0;flex:1;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.activity-chevron{width:16px;height:16px;display:grid;place-items:center;flex:none;color:var(--muted);transition:transform .14s ease}.thinking[open] .activity-chevron,.tool[open] .activity-chevron{transform:rotate(90deg)}.thinking-body{padding:3px 0 7px 22px;color:var(--muted);font-size:13px;line-height:22px}.tool-body{padding:3px 0 8px 20px;color:var(--muted);font-size:12px}.tool-body strong{display:block;margin:7px 0 3px;font-weight:500}.tool-status.error,.tool[data-state=error] .activity-leading{color:#e34d59}.tool pre{max-height:260px;white-space:pre-wrap;overflow:auto;overflow-wrap:anywhere;margin:0 0 4px;border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:10px;padding:10px 12px;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace}.thinking[data-state=running] .activity-summary:after,.tool[data-state=running] .activity-summary:after{content:'';position:absolute;inset:0 auto 0 -240px;width:240px;pointer-events:none;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--paper) 72%,transparent),transparent);animation:activitySweep 2.6s ease-out infinite}.streaming:after{content:' ';display:inline-block;width:6px;height:15px;margin-left:2px;vertical-align:-2px;background:var(--brand);animation:pulse .7s infinite alternate}.turn-status{height:26px;display:inline-flex;align-items:center;margin:0 4px 6px;pointer-events:none;color:transparent;-webkit-text-fill-color:transparent;background:linear-gradient(90deg,var(--brand) 0%,var(--brand) 40%,color-mix(in srgb,var(--brand) 35%,var(--paper)) 50%,var(--brand) 60%,var(--brand) 100%);background-position:100% 0;background-size:250% 100%;-webkit-background-clip:text;background-clip:text;font-size:14px;font-weight:600;white-space:nowrap;animation:deepDiveShimmer 1.8s linear infinite}
    [hidden]{display:none!important}.message:empty{display:none}.composer{position:absolute;z-index:2;inset:auto 0 0;padding:10px 0 5px;background:transparent;pointer-events:none}.composer-inner{min-height:58px;display:flex;gap:8px;align-items:flex-end;border:1px solid var(--line);border-radius:23px;padding:8px 8px 8px 16px;background:var(--card);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--paper) 70%,transparent),0 2px 8px rgba(0,0,0,.06),0 14px 34px rgba(0,0,0,.06);pointer-events:auto;transition:border-color .16s ease,box-shadow .16s ease,transform .16s ease}.composer-inner:focus-within{border-color:color-mix(in srgb,var(--ink) 28%,var(--line));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--paper) 72%,transparent),0 3px 10px rgba(0,0,0,.08),0 18px 38px rgba(0,0,0,.08);transform:translateY(-1px)}.composer textarea{flex:1;height:40px;min-height:40px;max-height:150px;overflow-y:auto;resize:none;border:0;outline:0;border-radius:0;padding:9px 0;background:transparent;color:var(--ink);caret-color:var(--brand);font-size:16px;letter-spacing:-.01em}.composer textarea::placeholder{color:var(--muted);opacity:.68}.composer .primary,.primary.cancel{width:40px;min-width:40px;border-radius:50%;padding:0;background:var(--ink);border-color:var(--ink)}.settings-trigger{display:grid;place-items:center;width:40px;min-width:40px;height:40px;border-radius:50%;padding:0;background:var(--surface);color:var(--muted)}.settings-trigger[aria-expanded=true]{border-color:var(--ink);background:var(--ink);color:var(--paper)}.session-settings{position:absolute;right:8px;bottom:calc(76px + var(--tunnel-warn-h));width:min(350px,calc(100vw - 28px));max-height:min(62vh,470px);overflow-y:auto;border:1px solid var(--line);border-radius:18px;padding:15px;background:var(--card);box-shadow:0 8px 26px rgba(0,0,0,.1),0 24px 60px rgba(0,0,0,.12);pointer-events:auto}.settings-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}.settings-head strong{font-size:15px;font-weight:650}.settings-close{display:grid;place-items:center;width:28px;height:28px;border:0;border-radius:50%;padding:0;background:transparent;color:var(--muted);font-size:20px;line-height:1}.setting-field{display:block;margin-top:11px}.setting-field>span{display:block;margin:0 2px 5px;color:var(--muted);font-size:11px;font-weight:600}.setting-field select{width:100%;height:42px;background:var(--surface)}.setting-field select:disabled{opacity:.55}.setting-note{margin:5px 2px 0;color:var(--muted);font-size:11px;line-height:1.4}.settings-error{min-height:17px;margin-top:7px;color:#e34d59;font-size:11px}.settings-loading{padding:14px 2px;color:var(--muted);font-size:12px}.todo-dock{margin:0 0 8px;border:1px solid var(--line);border-radius:14px;background:var(--surface);overflow:hidden;pointer-events:auto}.todo-header{width:100%;height:38px;display:flex;align-items:center;gap:8px;border:0;border-radius:0;padding:0 11px;background:transparent;text-align:left}.todo-lead,.todo-chevron{display:grid;place-items:center;flex:none;color:var(--muted)}.todo-title{flex:none;font-size:13px;font-weight:600}.todo-progress{min-width:0;flex:1;color:var(--muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.todo-list{display:grid;gap:7px;max-height:180px;overflow-y:auto;margin:0;padding:1px 12px 10px;list-style:none}.todo-item{min-width:0;display:flex;align-items:center;gap:9px;color:var(--muted);font-size:13px}.todo-glyph{display:grid;place-items:center;width:16px;height:16px;flex:none}.todo-item[data-status=completed] .todo-glyph{color:#35a867}.todo-item[data-status=in_progress] .todo-glyph{color:var(--brand);animation:spin 1s linear infinite}.todo-content{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.turn-running .messages{padding-bottom:calc(116px + var(--tunnel-warn-h))}.todo-open .messages{padding-bottom:calc(130px + var(--tunnel-warn-h))}.turn-running.todo-open .messages{padding-bottom:calc(162px + var(--tunnel-warn-h))}.todo-expanded .messages{padding-bottom:min(42vh,calc(300px + var(--tunnel-warn-h)))}.turn-running.todo-expanded .messages{padding-bottom:min(42vh,calc(332px + var(--tunnel-warn-h)))}.turn-running .session-settings{bottom:calc(108px + var(--tunnel-warn-h))}.todo-open .session-settings{bottom:calc(122px + var(--tunnel-warn-h))}.turn-running.todo-open .session-settings{bottom:calc(154px + var(--tunnel-warn-h))}.todo-expanded .session-settings{bottom:min(42vh,calc(292px + var(--tunnel-warn-h)))}.turn-running.todo-expanded .session-settings{bottom:min(42vh,calc(324px + var(--tunnel-warn-h)))}.primary[hidden]{display:none}.question-composer{position:absolute;z-index:3;inset:auto 0 0;padding:10px 0 5px;pointer-events:none}.question-shell{max-height:min(70vh,580px);display:flex;flex-direction:column;border:1px solid var(--line);border-radius:23px;background:var(--card);box-shadow:0 4px 16px rgba(0,0,0,.08),0 22px 54px rgba(0,0,0,.1);overflow:hidden;pointer-events:auto}.question-top{display:flex;align-items:center;gap:9px;flex:none;padding:13px 16px 10px;border-bottom:1px solid var(--line)}.question-mark{display:grid;place-items:center;width:24px;height:24px;border-radius:8px;background:var(--surface);color:var(--ink)}.question-context{min-width:0;flex:1}.question-context strong{display:block;font-size:13px;font-weight:650}.question-context span{display:block;color:var(--muted);font-size:11px}.question-close{width:30px;height:30px;display:grid;place-items:center;border:0;border-radius:50%;padding:0;background:transparent;color:var(--muted)}.question-body{min-height:0;overflow-y:auto;padding:14px 16px 4px;-webkit-overflow-scrolling:touch}.question-title{margin:0;font-size:17px;line-height:1.45;letter-spacing:-.015em;font-weight:620}.question-detail{margin-top:7px;color:var(--muted);font-size:13px}.question-options{display:grid;gap:7px;margin-top:13px}.question-option{width:100%;display:flex;align-items:flex-start;gap:10px;border:1px solid var(--line);border-radius:13px;padding:10px 11px;background:var(--card);text-align:left}.question-option.selected{border-color:var(--ink);background:var(--surface)}.option-control{display:grid;place-items:center;width:19px;height:19px;flex:none;margin-top:1px;border:1px solid var(--muted);border-radius:50%;font-size:11px}.multi .option-control{border-radius:6px}.question-option.selected .option-control{border-color:var(--ink);background:var(--ink);color:var(--paper)}.option-copy{min-width:0;flex:1}.option-label{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:14px}.recommendation{border-radius:999px;background:var(--surface);color:var(--muted);padding:1px 6px;font-size:10px}.option-description{display:block;margin-top:2px;color:var(--muted);font-size:12px;line-height:1.45}.custom-label{display:block;margin:13px 1px 5px;color:var(--muted);font-size:11px;font-weight:600}.question-custom{width:100%;min-height:54px;max-height:110px;resize:vertical;border:1px solid var(--line);border-radius:13px;padding:10px 11px;background:var(--surface);outline:none}.question-custom:focus{border-color:color-mix(in srgb,var(--ink) 35%,var(--line))}.question-error{min-height:18px;padding:5px 16px 0;color:#e34d59;font-size:11px}.question-actions{display:flex;align-items:center;gap:7px;flex:none;padding:8px 12px 12px}.question-actions button{height:38px;padding:0 12px;border-radius:11px}.question-actions .spacer{flex:1}.question-actions .submit-answer{border-color:var(--ink);background:var(--ink);color:var(--paper);font-weight:600}.question-actions button:disabled{opacity:.45;cursor:default}.question-open .messages{padding-bottom:min(64vh,520px)}.error{color:#e34d59;font-size:13px;margin:8px 0}.toast{position:fixed;left:50%;top:calc(64px + env(safe-area-inset-top));z-index:5;transform:translate(-50%,-8px);background:var(--ink);color:var(--paper);border-radius:999px;padding:6px 11px;font-size:12px;opacity:0;pointer-events:none;transition:.18s ease}.toast.show{opacity:1;transform:translate(-50%,0)}.loading{display:grid;gap:12px;padding:22px 4px}.skeleton{height:14px;border-radius:7px;background:var(--hover);animation:pulse 1.1s ease-in-out infinite alternate}.skeleton:nth-child(2){width:82%}.skeleton:nth-child(3){width:64%}@keyframes pulse{to{opacity:.35}}@keyframes spin{to{transform:rotate(360deg)}}@keyframes activitySweep{0%{left:-240px}90%,to{left:100%}}@keyframes deepDiveShimmer{to{background-position:0 0}}@media(display-mode:standalone){.chat-open .messages{padding-bottom:calc(84px + env(safe-area-inset-bottom) + var(--tunnel-warn-h))}.chat-open.turn-running .messages{padding-bottom:calc(116px + env(safe-area-inset-bottom) + var(--tunnel-warn-h))}.chat-open.todo-open .messages{padding-bottom:calc(130px + env(safe-area-inset-bottom) + var(--tunnel-warn-h))}.chat-open.turn-running.todo-open .messages{padding-bottom:calc(162px + env(safe-area-inset-bottom) + var(--tunnel-warn-h))}.chat-open.todo-expanded .messages{padding-bottom:min(42vh,calc(300px + env(safe-area-inset-bottom) + var(--tunnel-warn-h)))}.chat-open.turn-running.todo-expanded .messages{padding-bottom:min(42vh,calc(332px + env(safe-area-inset-bottom) + var(--tunnel-warn-h)))}.chat-open.question-open .messages{padding-bottom:min(64vh,520px)}.composer,.question-composer{padding-bottom:calc(5px + env(safe-area-inset-bottom))}}@media(prefers-reduced-motion:reduce){.skeleton,.status,.icon-button.refreshing svg,.thinking[data-state=running] .activity-summary:after,.tool[data-state=running] .activity-summary:after,.turn-status,.todo-item[data-status=in_progress] .todo-glyph{animation:none}.composer-inner,.primary{transition:none}}
    /* Keep the popover anchored to its trigger; composer docks may grow behind it. */
    #composer .session-settings{z-index:1;bottom:calc(76px + var(--tunnel-warn-h))}
    .tunnel-warn{margin:4px 16px 0;padding:0;background:transparent;color:var(--muted);font-size:11px;line-height:1.3;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none}
    body.tunnel-warn-open{--tunnel-warn-h:18px}
    .messages .turn-status{align-self:flex-start;flex:none;margin:3px 4px}
  </style>
</head>
<body><main class="shell">
  <div id="toast" class="toast" role="status"></div>
  <header><div class="brand"><img class="light-logo" src="/brand-logo/light" alt=""><img class="dark-logo" src="/brand-logo/dark" alt=""><span>${escapeHtml(productName)}</span></div><div id="status" class="status connecting" role="status" aria-label="${zh ? '正在连接' : 'Connecting'}"></div></header>
  <section id="sessionsView" class="view active">
    <div class="session-hero"><div class="session-heading"><p>${zh ? '移动工作台' : 'Mobile workspace'}</p><h1>${zh ? '继续对话' : 'Continue working'}</h1></div><button id="newSession" class="new-session" disabled><svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 3.5V12.5M3.5 8H12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>${zh ? '新会话' : 'New session'}</button></div>
    <div class="workspace-panel"><label class="workspace-label" for="workspace">${zh ? '当前工作区' : 'Current workspace'}</label><div class="session-actions"><select id="workspace" aria-label="${zh ? '当前工作区' : 'Current workspace'}"></select><button id="refresh" class="icon-button" aria-label="${zh ? '刷新' : 'Refresh'}"><svg width="17" height="17" viewBox="0 0 20 20" fill="none"><path d="M16 7.5A6.5 6.5 0 1 0 16 13M16 7.5V3.5M16 7.5H12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div><div id="workspaceHint" class="workspace-hint"></div></div>
    <div class="list-heading"><strong>${zh ? '最近会话' : 'Recent sessions'}</strong><span id="sessionCount" class="session-count">0</span></div>
    <div id="sessions" class="list"></div><div id="listError" class="error"></div>
  </section>
  <section id="chatView" class="view">
    <div class="toolbar chat-toolbar"><button id="back" class="quiet back" aria-label="${zh ? '返回会话列表' : 'Back to sessions'}"><svg width="20" height="20" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M10.5 3L5.5 8L10.5 13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
    <div id="messages" class="messages"></div><div id="chatError" class="error"></div>
    <div id="questionComposer" class="question-composer" hidden></div>
    <div id="composer" class="composer"><div id="sessionSettings" class="session-settings" hidden></div><section id="todoDock" class="todo-dock" aria-label="${zh ? '任务' : 'To-dos'}" hidden></section><div class="composer-inner"><textarea id="prompt" rows="1" placeholder="${zh ? '给智能体发消息' : 'Message the agent'}"></textarea><button id="settings" class="settings-trigger" aria-label="${zh ? '会话设置' : 'Session settings'}" aria-expanded="false"><svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M3 5h7M13 5h2M3 13h2M8 13h7M10 3v4M6 11v4" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/></svg></button><button id="send" class="primary" aria-label="${zh ? '发送' : 'Send'}" disabled><svg width="17" height="17" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 12V4M8 4 4.75 7.25M8 4l3.25 3.25" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button id="cancel" class="primary cancel" aria-label="${zh ? '停止生成' : 'Stop generating'}" hidden><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" rx="2" fill="currentColor"/></svg></button></div><div id="tunnelWarn" class="tunnel-warn" hidden></div></div>
  </section>
</main>
<script>
${applyPendingCreatedSessions.toString()}
const L=${scriptJson({
    noSessions: zh ? '还没有会话' : 'No sessions yet',
    emptyHint: zh ? '创建一个新会话，从这里继续电脑上的工作。' : 'Start a session and continue your desktop work here.',
    untitled: zh ? '未命名会话' : 'Untitled session',
    failed: zh ? '请求失败' : 'Request failed',
    chooseWorkspace: zh ? '请先选择一个工作区。' : 'Choose a workspace first.',
    running: zh ? '运行中' : 'Running',
    done: zh ? '完成' : 'Done',
    toolFailed: zh ? '失败' : 'Failed',
    input: zh ? '输入' : 'Input',
    output: zh ? '输出' : 'Output'
    ,noWorkspaces: zh ? `暂无工作区，请先在 ${productName} 中创建第一个工作区。` : `No workspaces yet. Create your first workspace in ${productName}.`
    ,refreshed: zh ? '已刷新' : 'Updated'
    ,justNow: zh ? '刚刚' : 'Now'
    ,minute: zh ? ' 分钟前' : 'm ago'
    ,hour: zh ? ' 小时前' : 'h ago'
    ,day: zh ? ' 天前' : 'd ago'
    ,questionNeeded: zh ? '需要你的回答' : 'Your input is needed'
    ,questionProgress: zh ? '个问题' : 'questions'
    ,customAnswer: zh ? '或者输入其他回答' : 'Or enter another answer'
    ,customPlaceholder: zh ? '输入你的回答…' : 'Type your answer…'
    ,skip: zh ? '跳过' : 'Skip'
    ,previous: zh ? '上一个' : 'Back'
    ,next: zh ? '下一个' : 'Next'
    ,submitAnswer: zh ? '提交回答' : 'Submit answers'
    ,cancelQuestions: zh ? '取消这次提问' : 'Cancel this request'
    ,chooseAnswer: zh ? '请选择一个选项、输入回答，或跳过。' : 'Choose an option, enter an answer, or skip.'
    ,recommended: zh ? '推荐' : 'Recommended'
    ,answering: zh ? '正在提交…' : 'Submitting…'
    ,approvalWaiting: zh ? '等待审批' : 'Waiting for approval'
    ,approvalNeeded: zh ? '需要授权后才能继续' : 'Approval is required to continue'
    ,approvalEscalation: zh ? '工具 {toolName} 请求越权执行' : 'Tool {toolName} requests privileged execution'
    ,approvalReject: zh ? '拒绝' : 'Reject'
    ,approvalAllowOnce: zh ? '允许一次' : 'Allow once'
    ,approvalDesktop: zh ? '需要在电脑上授权' : 'Approve this on the computer'
    ,approvalDesktopHint: zh ? '当前任务在等一次授权。请稍候，或先停止这一轮。' : 'This task is waiting for approval. Wait a moment, or stop this turn.'
    ,approvalStop: zh ? '停止' : 'Stop'
    ,presetStandard: zh ? '标准模式' : 'Standard mode'
    ,presetCode: zh ? 'PTC 模式' : 'PTC mode'
    ,presetMinimal: zh ? '极简模式' : 'Minimal mode'
    ,presetCordis: zh ? '创造模式' : 'Creator mode'
    ,customPreset: zh ? '自定义' : 'Custom'
    ,sessionSettings: zh ? '会话设置' : 'Session settings'
    ,preset: zh ? 'Preset' : 'Preset'
    ,model: zh ? '模型' : 'Model'
    ,reasoningEffort: zh ? '思考强度' : 'Reasoning effort'
    ,presetLocked: zh ? '发送首条消息后，Preset 已锁定。' : 'Preset is locked after the first message.'
    ,presetEditable: zh ? '仅可在发送第一条消息前更改。' : 'Can be changed before the first message only.'
    ,settingsLoading: zh ? '正在读取模型与 Preset…' : 'Loading models and presets…'
    ,settingsUpdated: zh ? '会话设置已更新' : 'Session settings updated'
    ,noModels: zh ? '当前没有可选模型' : 'No models are available'
    ,defaultEffort: zh ? '默认' : 'Default'
    ,todoTitle: zh ? '任务' : 'To-dos'
    ,todoDone: zh ? '已完成' : 'completed'
    ,todoActive: zh ? '进行中' : 'in progress'
    ,todoPending: zh ? '待处理' : 'pending'
  })};
  const HISTORY_POLL_ACTIVE_MS=250,HISTORY_POLL_IDLE_MS=750,HISTORY_POLL_IDLE_CAP_MS=5000,PENDING_SYNC_DEBOUNCE_MS=150;
  let idlePollMs=HISTORY_POLL_IDLE_MS;
  let activeSession=null,poll=null,sessionStream=null,streamConnected=false,streamEvents=[],streamProjections=null,streamRenderFrame=null,streamNeedsFullPaint=false,streamRevision=0,pendingSyncTimer=null,workspaces=[],presets=[],sessionSummaries=[],archivedSessionIds=[],pendingCreatedSessions=[],historyBusy=false,lastHistoryKey='',lastDurableMessages=[],optimisticPrompts=[],latestUserTextCounts=new Map(),agentRunning=false,awaitingTurnStartedAt=0,pendingQuestion=null,pendingApproval=null,approvalHint=false,approvalBusy=false,questionIndex=0,questionDrafts={},questionBusy=false,sessionBlank=true,currentPreset=null,modelCatalog=null,settingsBusy=false,currentTodos=[],todoExpanded=false;
const $=id=>document.getElementById(id);
async function rpc(method,payload={}){let r;try{r=await fetch('/api/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({method,payload})})}catch{const e=new Error('');e.disconnected=true;throw e}if(r.status===401){const e=new Error('');e.disconnected=true;throw e}let j;try{j=await r.json()}catch{throw new Error(L.failed)}if(!r.ok||!j.ok)throw new Error(j.error||L.failed);return j.value}
function showError(id,error){$(id).textContent=error?.disconnected?'':error?.message||L.failed}
function stepKey(d){return String(d.turn)+':'+String(d.step)}
function contentBlocks(content){return(Array.isArray(content)?content:[]).flatMap(block=>{if(block?.type==='text'&&block.text)return[{kind:'text',text:block.text}];if(block?.type==='reasoning'&&block.text)return[{kind:'reasoning',text:block.text}];if(block?.type==='tool-call')return[{kind:'tool',id:block.id,name:block.name,args:block.arguments,status:'running'}];return[]})}
function visibleMessages(events){const out=[],steps=new Map();function ensureStep(d){const key=stepKey(d);if(!steps.has(key)){steps.set(key,{role:'assistant',blocks:[],streaming:true});out.push(steps.get(key))}return steps.get(key)}for(const entry of events){const e=entry.event||entry,d=e.data||{},t=String(e.type||'').toLowerCase();if(t==='user/message'){const message=d.message||d;if(message.source?.kind==='user'){const blocks=contentBlocks(message.content).filter(block=>block.kind==='text');if(blocks.length)out.push({role:'user',blocks})}continue}if(t==='assistant/chunk'){const chunk=d.chunk||{};if(chunk.type!=='text-delta'&&chunk.type!=='reasoning-delta')continue;const node=ensureStep(d),kind=chunk.type==='text-delta'?'text':'reasoning',streamKey=kind+':'+String(chunk.index??0);let block=node.blocks.find(item=>item?._streamKey===streamKey);if(!block){block={kind,text:'',_streamKey:streamKey};node.blocks.push(block)}block.text+=chunk.text||chunk.delta||'';continue}if(t==='assistant/message'){const node=ensureStep(d);node.blocks=contentBlocks(d.message?.content);node.streaming=false;continue}if(t==='tool/call'){const node=ensureStep(d);if(!node.blocks.some(block=>block?.kind==='tool'&&block.id===d.callId))node.blocks.push({kind:'tool',id:d.callId,name:d.name,args:d.arguments,status:'running'});continue}if(t==='tool/result'){const node=ensureStep(d),result=(d.message?.content||[]).find(block=>block?.type==='tool-result'),id=result?.toolCallId;let tool=node.blocks.find(block=>block?.kind==='tool'&&block.id===id);if(!tool){tool={kind:'tool',id,name:id||'tool',args:'',status:'running'};node.blocks.push(tool)}tool.status=d.error||result?.isError?'error':'done';tool.result=(result?.content||[]).filter(block=>block?.type==='text').map(block=>block.text).join('\\n');node.streaming=false}}return out.filter(node=>node.blocks?.some(Boolean))}
function inlineMarkdown(text){return esc(text).replace(/\\x60([^\\x60]+)\\x60/g,'<code>$1</code>').replace(/\\*\\*([^*]+)\\*\\*/g,'<strong>$1</strong>').replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^ )]+)\\)/g,'<a href="$2" target="_blank" rel="noreferrer">$1</a>')}
function tableCells(line){let value=line.trim();if(value.startsWith('|'))value=value.slice(1);if(value.endsWith('|'))value=value.slice(0,-1);return value.split('|').map(cell=>cell.trim())}
function markdown(text){const lines=String(text||'').split('\\n');let html='',code=false,list=false;for(let i=0;i<lines.length;i++){const line=lines[i];if(line.trim().startsWith(String.fromCharCode(96,96,96))){if(list){html+='</ul>';list=false}html+=code?'</code></pre>':'<pre><code>';code=!code;continue}if(code){html+=esc(line)+'\\n';continue}const next=lines[i+1]||'',separator=next.trim().replace(/^\\||\\|$/g,'').split('|');if(line.includes('|')&&separator.length>0&&separator.every(cell=>/^\\s*:?-{3,}:?\\s*$/.test(cell))){if(list){html+='</ul>';list=false}const headers=tableCells(line);html+='<div class="table-wrap"><table><thead><tr>'+headers.map(cell=>'<th>'+inlineMarkdown(cell)+'</th>').join('')+'</tr></thead><tbody>';i+=2;while(i<lines.length&&lines[i].includes('|')&&lines[i].trim()){html+='<tr>'+tableCells(lines[i]).map(cell=>'<td>'+inlineMarkdown(cell)+'</td>').join('')+'</tr>';i++}i--;html+='</tbody></table></div>';continue}const heading=line.match(/^(#{1,3})\\s+(.+)$/);if(heading){if(list){html+='</ul>';list=false}const level=heading[1].length;html+='<h'+level+'>'+inlineMarkdown(heading[2])+'</h'+level+'>';continue}const bullet=line.match(/^[-*]\\s+(.+)$/);if(bullet){if(!list){html+='<ul>';list=true}html+='<li>'+inlineMarkdown(bullet[1])+'</li>';continue}if(list){html+='</ul>';list=false}if(line.trim())html+='<p>'+inlineMarkdown(line)+'</p>'}if(list)html+='</ul>';if(code)html+='</code></pre>';return html}
function pretty(value){if(!value)return'';try{return JSON.stringify(JSON.parse(value),null,2)}catch{return String(value)}}
function activityIcon(kind){return kind==='think'?'<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M7 1.75a4 4 0 0 0-2.66 6.98c.43.38.66.88.66 1.4v.12h4v-.12c0-.52.23-1.02.66-1.4A4 4 0 0 0 7 1.75Z" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"/><path d="M5.4 12h3.2M5.75 10.25h2.5" stroke="currentColor" stroke-width="1.15" stroke-linecap="round"/></svg>':'<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><rect x="1.75" y="2.25" width="10.5" height="9.5" rx="2" stroke="currentColor" stroke-width="1.15"/><path d="m4 5 1.5 1.5L4 8M7.5 8h2.5" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round"/></svg>'}
function activityChevron(){return'<span class="activity-chevron" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="m4.5 2.5 3.5 3.5-3.5 3.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'}
function reasoningSummary(text,streaming){const lines=String(text||'').split('\\n').map(line=>line.trim()).filter(Boolean);return lines.length?(streaming?lines[lines.length-1]:lines[0]):L.running}
  function renderBlock(block,streaming){if(!block)return'';if(block.kind==='text')return'<div class="markdown'+(streaming?' streaming':'')+'">'+markdown(block.text)+'</div>';if(block.kind==='reasoning'){const state=streaming?'running':'ok';return'<details class="thinking" data-state="'+state+'"><summary><span class="activity-leading">'+activityIcon('think')+'</span><span class="activity-title">Think</span><span class="activity-dot" aria-hidden="true"></span><span class="activity-summary">'+esc(reasoningSummary(block.text,streaming))+'</span>'+activityChevron()+'</summary><div class="thinking-body markdown'+(streaming?' streaming':'')+'">'+markdown(block.text)+'</div></details>'}if(block.kind==='tool'){if(pendingQuestion&&block.status==='running'&&block.name==='ask_user_question')return'';const label=block.status==='running'?L.running:block.status==='error'?L.toolFailed:L.done;return'<details class="tool" data-state="'+esc(block.status)+'"><summary><span class="activity-leading">'+activityIcon('tool')+'</span><span class="activity-title tool-name">'+esc(block.name||'tool')+'</span><span class="activity-dot" aria-hidden="true"></span><span class="activity-summary tool-status '+esc(block.status)+'">'+label+'</span>'+activityChevron()+'</summary><div class="tool-body">'+(block.args?'<strong>'+L.input+'</strong><pre>'+esc(pretty(block.args))+'</pre>':'')+(block.result?'<strong>'+L.output+'</strong><pre>'+esc(block.result)+'</pre>':'')+'</div></details>'}return''}
function renderMessage(message){const blocks=message.blocks.filter(Boolean);return'<div class="message '+message.role+'">'+blocks.map((block,index)=>renderBlock(block,message.streaming&&index===blocks.length-1&&(block.kind==='text'||block.kind==='reasoning'))).join('')+'</div>'}
  function syncPromptUi(){const prompt=$('prompt');prompt.style.height='40px';prompt.style.height=Math.min(150,Math.max(40,prompt.scrollHeight))+'px';$('send').disabled=agentRunning||!prompt.value.trim()}
  function updateRunning(events){let running=false,latestStart=0;for(const entry of events){const event=entry.event||entry,t=String(event.type||'').toLowerCase();if(t==='turn/start'){running=true;latestStart=Math.max(latestStart,Number(event.time)||0)}else if(t==='turn/end')running=false}if(awaitingTurnStartedAt&&latestStart>=awaitingTurnStartedAt){awaitingTurnStartedAt=0}agentRunning=running||awaitingTurnStartedAt>0;$('send').hidden=agentRunning;$('cancel').hidden=!agentRunning;$('prompt').disabled=agentRunning;syncPromptUi()}
  function todoProgress(){const done=currentTodos.filter(item=>item.status==='completed').length,active=currentTodos.filter(item=>item.status==='in_progress').length,pending=currentTodos.length-done-active;return[(done?done+' '+L.todoDone:''),(active?active+' '+L.todoActive:''),(pending?pending+' '+L.todoPending:'')].filter(Boolean).join(' · ')}
  function todoGlyph(status){if(status==='completed')return'<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="6" stroke="currentColor" stroke-width="1.2"/><path d="m4 7 2 2 4-4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';if(status==='in_progress')return'<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 1a6 6 0 1 1-5.2 3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>';return'<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="6" stroke="currentColor" stroke-width="1.2" stroke-dasharray="2.4 2.4"/></svg>'}
  function renderTodoDock(){const host=$('todoDock'),visible=currentTodos.length>0;host.hidden=!visible;document.body.classList.toggle('todo-open',visible);document.body.classList.toggle('todo-expanded',visible&&todoExpanded);if(!visible){host.innerHTML='';return}const chevron=todoExpanded?'m3.5 5 3.5 3.5L10.5 5':'m3.5 9 3.5-3.5L10.5 9';host.innerHTML='<button class="todo-header" aria-expanded="'+todoExpanded+'"><span class="todo-lead"><svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M4.75 3h7M4.75 7h7M4.75 11h7M2 3h.01M2 7h.01M2 11h.01" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg></span><span class="todo-title">'+L.todoTitle+'</span><span class="todo-progress">'+esc(todoProgress())+'</span><span class="todo-chevron"><svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="'+chevron+'" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span></button>'+(todoExpanded?'<ul class="todo-list">'+currentTodos.map(item=>'<li class="todo-item" data-status="'+esc(item.status)+'"><span class="todo-glyph">'+todoGlyph(item.status)+'</span><span class="todo-content">'+esc(item.content)+'</span></li>').join('')+'</ul>':'')}
  function updateTodos(projections){const value=projections?.values?.todos;if(value===null)currentTodos=[];else if(Array.isArray(value))currentTodos=value.filter(item=>item&&typeof item.content==='string'&&['pending','in_progress','completed'].includes(item.status));renderTodoDock()}
  function presetLabel(preset){const builtIn={standard:L.presetStandard,code:L.presetCode,minimal:L.presetMinimal,cordis:L.presetCordis};const name=preset.trust==='system'&&builtIn[preset.id]?builtIn[preset.id]:preset.name||preset.id;return preset.trust==='user'?name+' · '+L.customPreset:name}
  function presetIsLocked(){return!sessionBlank||optimisticPrompts.length>0}
  function closeSessionSettings(){$('sessionSettings').hidden=true;$('sessionSettings').innerHTML='';$('settings').setAttribute('aria-expanded','false')}
  function normalizeSelection(value){if(!value||typeof value.provider!=='string'||!value.provider||typeof value.model!=='string'||!value.model)return null;const reasoningEffort=typeof value.reasoningEffort==='string'&&value.reasoningEffort?value.reasoningEffort:'';return{provider:value.provider,model:value.model,...(reasoningEffort?{reasoningEffort}:{})}}
  function modelSelectionOf(projections){const selection=projections&&projections.values&&projections.values.modelSelection;return normalizeSelection(selection&&selection.next)}
  function sameModelSelection(left,right){return!!left&&!!right&&left.provider===right.provider&&left.model===right.model&&(left.reasoningEffort||'')===(right.reasoningEffort||'')}
  function showSessionModel(selection){const next=normalizeSelection(selection);if(!next||settingsBusy||!modelCatalog||sameModelSelection(modelCatalog.current,next))return;modelCatalog.current=next;if(!$('sessionSettings').hidden)renderSessionSettings()}
  function selectedModelEntry(){const value=$('modelSelect')?.value||'',parts=value.split('\u001f'),group=(modelCatalog?.groups||[]).find(item=>item.id===parts[0]);return{group,model:group?.models?.find(item=>item.id===parts[1])}}
  function syncEffortOptions(){const field=$('effortField'),select=$('effortSelect'),entry=selectedModelEntry().model,efforts=entry?.reasoning?.efforts||[];if(!field||!select)return;field.hidden=!efforts.length;if(!efforts.length){select.innerHTML='';return}const previous=select.value,current=(modelCatalog?.current??modelCatalog?.default)?.reasoningEffort,preferred=efforts.some(item=>item.id===previous)?previous:efforts.some(item=>item.id===current)?current:entry.reasoning.defaultEffort||efforts[0].id;select.innerHTML=efforts.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.name)+'</option>').join('');select.value=preferred}
  function syncSettingsControls(){const locked=presetIsLocked(),preset=$('presetSelect'),note=$('presetNote');if(preset)preset.disabled=settingsBusy||locked;if(note)note.textContent=locked?L.presetLocked:L.presetEditable;const model=$('modelSelect'),effort=$('effortSelect'),routable=(modelCatalog?.routableProviders?.length??0)>0||modelCatalog?.routable===true;if(model)model.disabled=settingsBusy||!routable;if(effort)effort.disabled=settingsBusy||!routable}
  function renderSessionSettings(){const host=$('sessionSettings');if(!modelCatalog){host.innerHTML='<div class="settings-head"><strong>'+L.sessionSettings+'</strong><button class="settings-close" data-settings-close aria-label="Close">×</button></div><div class="settings-loading">'+L.settingsLoading+'</div>';return}const current=modelCatalog.current??modelCatalog.default??{},modelValue=current.provider+'\u001f'+current.model,presetFallback=presets.find(item=>item.isDefault)?.id||presets[0]?.id||'',presetValue=presets.some(item=>item.id===currentPreset)?currentPreset:presetFallback;host.innerHTML='<div class="settings-head"><strong>'+L.sessionSettings+'</strong><button class="settings-close" data-settings-close aria-label="Close">×</button></div><label class="setting-field"><span>'+L.model+'</span><select id="modelSelect"'+(!modelCatalog.groups?.length?' disabled':'')+'>'+(modelCatalog.groups||[]).map(group=>'<optgroup label="'+esc(group.name)+'">'+(group.models||[]).map(model=>'<option value="'+esc(group.id+'\u001f'+model.id)+'">'+esc(model.name)+'</option>').join('')+'</optgroup>').join('')+'</select></label><label id="effortField" class="setting-field" hidden><span>'+L.reasoningEffort+'</span><select id="effortSelect"></select></label><label class="setting-field"><span>'+L.preset+'</span><select id="presetSelect">'+presets.map(item=>'<option value="'+esc(item.id)+'">'+esc(presetLabel(item))+'</option>').join('')+'</select></label><div id="presetNote" class="setting-note"></div><div id="settingsError" class="settings-error">'+(!modelCatalog.groups?.length?L.noModels:'')+'</div>';if((modelCatalog.groups||[]).some(group=>(group.models||[]).some(model=>group.id+'\u001f'+model.id===modelValue)))$('modelSelect').value=modelValue;if($('presetSelect'))$('presetSelect').value=presetValue;syncEffortOptions();syncSettingsControls()}
  async function refreshActiveSessionSummary(){if(!activeSession)return;const value=await rpc('session.list',{}),summary=(value.items||[]).find(item=>item.sessionId===activeSession);if(summary){sessionBlank=summary.blank;currentPreset=summary.agentPreset||currentPreset;sessionSummaries=value.items||[]}syncSettingsControls()}
  async function openSessionSettings(){if(!$('sessionSettings').hidden){closeSessionSettings();return}const sessionId=activeSession;if(!sessionId)return;$('sessionSettings').hidden=false;$('settings').setAttribute('aria-expanded','true');modelCatalog=null;renderSessionSettings();try{const [models,presetValue,sessions]=await Promise.all([rpc('session.models',{sessionId}),rpc('agentPreset.list',{}),rpc('session.list',{})]);if(activeSession!==sessionId)return;modelCatalog=models;presets=(presetValue.presets||[]).filter(preset=>!preset.broken);sessionSummaries=sessions.items||[];const summary=sessionSummaries.find(item=>item.sessionId===sessionId);if(summary){sessionBlank=summary.blank;currentPreset=summary.agentPreset||currentPreset}const selected=modelSelectionOf(summary&&summary.projections)||modelSelectionOf(streamProjections);if(selected)modelCatalog.current=selected;renderSessionSettings()}catch(e){if(activeSession!==sessionId)return;modelCatalog={default:{provider:'',model:''},routableProviders:[],groups:[],failures:[]};renderSessionSettings();showError('settingsError',e)}}
  async function selectPreset(){const select=$('presetSelect');if(!select||settingsBusy||presetIsLocked()||!activeSession)return;const previous=currentPreset,next=select.value;if(!next||next===previous)return;settingsBusy=true;syncSettingsControls();try{const value=await rpc('agentPreset.select',{sessionId:activeSession,agentPreset:next});currentPreset=value.agentPreset;showToast(L.settingsUpdated)}catch(e){select.value=previous||select.value;showError('settingsError',e);await refreshActiveSessionSummary().catch(()=>{})}finally{settingsBusy=false;syncSettingsControls()}}
  async function selectModel(chosen){const select=$('modelSelect');if(!select||settingsBusy||!activeSession)return;const entry=chosen||selectedModelEntry(),provider=entry.group?.id,model=entry.model?.id;if(!provider||!model)return;settingsBusy=true;syncSettingsControls();const reasoningEffort=$('effortSelect')?.value||entry.model?.reasoning?.defaultEffort;try{const value=await rpc('session.selectModel',{sessionId:activeSession,provider,model,...(reasoningEffort?{reasoningEffort}:{})});const selected=normalizeSelection(value&&value.selected)||normalizeSelection({provider,model,...(reasoningEffort?{reasoningEffort}:{})});if(selected)modelCatalog.current=selected;renderSessionSettings();showToast(L.settingsUpdated)}catch(e){showError('settingsError',e);syncSettingsControls()}finally{settingsBusy=false;syncSettingsControls()}}
  function durableUserTextCounts(messages){const counts=new Map();for(const message of messages){if(message.role!=='user')continue;const text=message.blocks?.filter(block=>block?.kind==='text').map(block=>block.text).join('\\n')||'';counts.set(text,(counts.get(text)||0)+1)}return counts}
  function messagesWithOptimistic(durable){const counts=durableUserTextCounts(durable);optimisticPrompts=optimisticPrompts.filter(item=>(counts.get(item.text)||0)<item.targetCount);latestUserTextCounts=counts;lastDurableMessages=durable;return[...durable,...optimisticPrompts.map(item=>({role:'user',blocks:[{kind:'text',text:item.text}],optimistic:true}))]}
  function nextOptimisticTarget(text){let target=latestUserTextCounts.get(text)||0;for(const item of optimisticPrompts)if(item.text===text)target=Math.max(target,item.targetCount);return target+1}
  function paintMessages(messages,stickToBottom=false){const box=$('messages'),nearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<90,status=agentRunning&&!pendingQuestion&&!pendingApproval&&!approvalHint?'<div class="turn-status" role="status" aria-live="polite">Deep diving...</div>':'';box.innerHTML=messages.map(renderMessage).join('')+status;if(stickToBottom||nearBottom)box.scrollTop=box.scrollHeight}
  function syncTurnStatus(){const box=$('messages'),current=box.querySelector('.turn-status'),visible=agentRunning&&!pendingQuestion&&!pendingApproval&&!approvalHint;if(visible&&!current)box.insertAdjacentHTML('beforeend','<div class="turn-status" role="status" aria-live="polite">Deep diving...</div>');else if(!visible&&current)current.remove()}
  function patchLastStreamMessage(messages){const box=$('messages'),nodes=box.querySelectorAll(':scope > .message'),index=messages.length-1,message=messages[index],nearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<90;if(!message||message.role!=='assistant'||index!==nodes.length-1){paintMessages(messages,false);return}nodes[index].outerHTML=renderMessage(message);syncTurnStatus();if(nearBottom)box.scrollTop=box.scrollHeight}
  function recommendation(label){const match=String(label||'').match(/\\s*\\((Recommended|推荐)\\)\\s*$/i);return{label:match?String(label).slice(0,match.index).trim():String(label||''),recommended:!!match}}
  function questionDraft(question){return questionDrafts[question.id]||(questionDrafts[question.id]={selected:[],custom:'',skipped:false})}
  function approvalText(pending){const display=pending?.displayReason||{},tool=pending?.toolName;return ${zh ? 'display.zh||display.en' : 'display.en||display.zh'}||pending?.reason||(tool?L.approvalEscalation.replace('{toolName}',tool):L.approvalNeeded)}
  function renderApprovalComposer(){const host=$('questionComposer'),composer=$('composer');if(pendingApproval?.rpcId){host.hidden=false;composer.hidden=true;document.body.classList.add('question-open');host.innerHTML='<div class="question-shell"><div class="question-top"><span class="question-mark">'+activityIcon('tool')+'</span><div class="question-context"><strong>'+esc(L.approvalWaiting)+'</strong></div></div><div class="question-body"><h2 class="question-title">'+esc(approvalText(pendingApproval))+'</h2></div><div id="questionError" class="question-error"></div><div class="question-actions"><button data-approval-action="reject">'+L.approvalReject+'</button><span class="spacer"></span><button class="submit-answer" data-approval-action="allow">'+L.approvalAllowOnce+'</button></div></div>';host.querySelectorAll('button').forEach(button=>button.disabled=approvalBusy);return true}if(approvalHint){host.hidden=false;composer.hidden=true;document.body.classList.add('question-open');host.innerHTML='<div class="question-shell"><div class="question-top"><span class="question-mark">'+activityIcon('tool')+'</span><div class="question-context"><strong>'+esc(L.approvalDesktop)+'</strong></div></div><div class="question-body"><p class="question-detail">'+esc(L.approvalDesktopHint)+'</p></div><div class="question-actions"><button data-approval-action="stop">'+L.approvalStop+'</button></div></div>';return true}return false}
  function syncPendingApproval(next,hint){const approval=next&&next.rpcId?next:null,nextHint=!approval&&hint===true,changed=(pendingApproval?.rpcId||null)!==(approval?.rpcId||null)||approvalHint!==nextHint;pendingApproval=approval;approvalHint=nextHint;if(changed){approvalBusy=false;renderQuestionComposer()}}
  function renderQuestionComposer(){const host=$('questionComposer'),composer=$('composer');if(renderApprovalComposer())return;if(!pendingQuestion||!pendingQuestion.questions?.length){host.hidden=true;composer.hidden=false;document.body.classList.remove('question-open');host.innerHTML='';return}questionIndex=Math.max(0,Math.min(questionIndex,pendingQuestion.questions.length-1));const question=pendingQuestion.questions[questionIndex],draft=questionDraft(question),options=question.options||[],last=questionIndex===pendingQuestion.questions.length-1;host.hidden=false;composer.hidden=true;document.body.classList.add('question-open');host.innerHTML='<div class="question-shell"><div class="question-top"><span class="question-mark">'+activityIcon('tool')+'</span><div class="question-context"><strong>'+esc(question.header||L.questionNeeded)+'</strong><span>'+(questionIndex+1)+' / '+pendingQuestion.questions.length+' '+L.questionProgress+'</span></div><button class="question-close" data-question-action="cancel" aria-label="'+esc(L.cancelQuestions)+'">×</button></div><div class="question-body"><h2 class="question-title">'+esc(question.question)+'</h2>'+(question.detail?'<div class="question-detail markdown">'+markdown(question.detail)+'</div>':'')+(options.length?'<div class="question-options'+(question.multiSelect?' multi':'')+'">'+options.map((option,index)=>{const display=recommendation(option.label),selected=draft.selected.includes(option.label);return'<button class="question-option'+(selected?' selected':'')+'" data-option-index="'+index+'"><span class="option-control">'+(selected?'✓':'')+'</span><span class="option-copy"><span class="option-label">'+esc(display.label)+(display.recommended?'<span class="recommendation">'+L.recommended+'</span>':'')+'</span>'+(option.description?'<span class="option-description">'+esc(option.description)+'</span>':'')+'</span></button>'}).join('')+'</div>':'')+'<label class="custom-label" for="questionCustom">'+L.customAnswer+'</label><textarea id="questionCustom" class="question-custom" placeholder="'+esc(L.customPlaceholder)+'">'+esc(draft.custom)+'</textarea></div><div id="questionError" class="question-error"></div><div class="question-actions">'+(questionIndex?'<button data-question-action="previous">'+L.previous+'</button>':'<button data-question-action="cancel">'+L.cancelQuestions+'</button>')+'<span class="spacer"></span><button data-question-action="skip">'+L.skip+'</button><button class="submit-answer" data-question-action="continue">'+(questionBusy?L.answering:last?L.submitAnswer:L.next)+'</button></div></div>';host.querySelectorAll('button').forEach(button=>button.disabled=questionBusy)}
  function syncPendingQuestion(next){const changed=(pendingQuestion?.rpcId||null)!==(next?.rpcId||null);pendingQuestion=next;if(changed){questionIndex=0;questionDrafts={};questionBusy=false;renderQuestionComposer()}}
  async function readRpc(method,sessionId){try{return{ok:true,value:await rpc(method,{sessionId})}}catch{return{ok:false}}}
  function applyPendingReads(pending,approval,state){if(pending.ok)syncPendingQuestion(pending.value);syncPendingApproval(approval.ok?approval.value:pendingApproval,state.ok?Array.isArray(state.value?.pendingInput)&&state.value.pendingInput.includes('approval'):approvalHint)}
  async function decideApproval(outcome){if(!pendingApproval||approvalBusy)return;approvalBusy=true;renderQuestionComposer();const current=pendingApproval;try{await rpc('approval.decide',{rpcId:current.rpcId,sessionId:current.sessionId,outcome});approvalBusy=false;renderQuestionComposer();lastHistoryKey='';await loadHistory(false)}catch(e){approvalBusy=false;renderQuestionComposer();showError('questionError',e)}}
  function advanceQuestion(skip=false){if(!pendingQuestion||questionBusy)return;const question=pendingQuestion.questions[questionIndex],draft=questionDraft(question);draft.custom=String($('questionCustom')?.value||'').trim();if(skip){draft.selected=[];draft.custom='';draft.skipped=true}else{draft.skipped=false;if(!draft.selected.length&&!draft.custom){$('questionError').textContent=L.chooseAnswer;return}}if(questionIndex<pendingQuestion.questions.length-1){questionIndex+=1;renderQuestionComposer()}else submitQuestionAnswers()}
  async function submitQuestionAnswers(){if(!pendingQuestion||questionBusy)return;questionBusy=true;renderQuestionComposer();const current=pendingQuestion;const answers=current.questions.map(question=>{const draft=questionDraft(question);return{id:question.id,selected:!question.multiSelect&&draft.custom?[]:draft.selected,...(draft.custom?{custom:draft.custom}:{})}});try{await rpc('interaction.answer',{rpcId:current.rpcId,sessionId:current.sessionId,answers});lastHistoryKey='';await loadHistory(false)}catch(e){questionBusy=false;renderQuestionComposer();showError('questionError',e)}}
  async function cancelQuestionRequest(){if(!pendingQuestion||questionBusy)return;questionBusy=true;renderQuestionComposer();const current=pendingQuestion;try{await rpc('interaction.cancel',{rpcId:current.rpcId,sessionId:current.sessionId});lastHistoryKey='';await loadHistory(false)}catch(e){questionBusy=false;renderQuestionComposer();showError('questionError',e)}}
async function loadWorkspaces(){const previous=$('workspace').value,value=await rpc('workspace.list'),serverItems=value.items||[],archivedIds=value.archivedSessionIds||[];workspaces=serverItems.map(w=>({...w,sessionIds:[...(Array.isArray(w.sessionIds)?w.sessionIds:[])]}));pendingCreatedSessions=${applyPendingCreatedSessions.name}(workspaces,pendingCreatedSessions,serverItems,archivedIds);archivedSessionIds=archivedIds;if(workspaces.length){$('workspace').innerHTML=workspaces.map(w=>'<option value="'+esc(w.workspaceId)+'">'+esc(w.title||w.path)+'</option>').join('');$('workspace').value=workspaces.some(w=>w.workspaceId===previous)?previous:workspaces[0].workspaceId}else $('workspace').innerHTML='<option value="">'+L.noWorkspaces+'</option>'}
  function syncWorkspaceUi(){const selected=!!$('workspace').value;$('newSession').disabled=!selected;$('workspaceHint').hidden=selected;$('workspaceHint').textContent=selected?'':L.noWorkspaces;if(selected)$('listError').textContent=''}
function relativeTime(value){const parsed=typeof value==='number'?value:Date.parse(value),elapsed=Math.max(0,Date.now()-(Number.isFinite(parsed)?parsed:Date.now())),minutes=Math.floor(elapsed/60000);if(minutes<1)return L.justNow;if(minutes<60)return minutes+L.minute;const hours=Math.floor(minutes/60);if(hours<24)return hours+L.hour;return Math.floor(hours/24)+L.day}
async function loadSessions(){try{const value=await rpc('session.list',{}),wid=$('workspace').value,w=workspaces.find(x=>x.workspaceId===wid),allowed=w?new Set(w.sessionIds):new Set(),archived=new Set(archivedSessionIds);sessionSummaries=value.items||[];const items=sessionSummaries.filter(s=>allowed.has(s.sessionId)&&!archived.has(s.sessionId)).sort((a,b)=>b.updatedAt-a.updatedAt);$('sessionCount').textContent=String(items.length);$('sessions').innerHTML=!wid?'':items.length?items.map(s=>{const title=titleFor(s);return'<button class="row" data-id="'+esc(s.sessionId)+'" data-title="'+esc(title)+'"><span class="session-mark"><svg width="17" height="17" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 5.75C4 4.78 4.78 4 5.75 4h8.5C15.22 4 16 4.78 16 5.75v5.5c0 .97-.78 1.75-1.75 1.75H9l-3.5 2.5V13A1.5 1.5 0 0 1 4 11.5V5.75Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg></span><span class="row-copy"><strong>'+esc(title)+'</strong><time>'+esc(relativeTime(s.updatedAt))+'</time></span><svg class="row-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg></button>'}).join(''):'<div class="empty"><span class="empty-mark"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 5.75C4 4.78 4.78 4 5.75 4h8.5C15.22 4 16 4.78 16 5.75v5.5c0 .97-.78 1.75-1.75 1.75H9l-3.5 2.5V13A1.5 1.5 0 0 1 4 11.5V5.75Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg></span><strong>'+L.noSessions+'</strong><span>'+L.emptyHint+'</span></div>';document.querySelectorAll('.row').forEach(b=>b.onclick=()=>openSession(b.dataset.id,b.dataset.title));$('listError').textContent=''}catch(e){showError('listError',e)}}
function recentSession(){const archived=new Set(archivedSessionIds),owned=new Set(workspaces.flatMap(w=>w.sessionIds||[]));return sessionSummaries.filter(s=>owned.has(s.sessionId)&&!archived.has(s.sessionId)).sort((a,b)=>b.updatedAt-a.updatedAt)[0]}
async function openRecentSession(){const recent=recentSession();if(!recent)return;const owner=workspaces.find(w=>(w.sessionIds||[]).includes(recent.sessionId));if(owner&&$('workspace').value!==owner.workspaceId){$('workspace').value=owner.workspaceId;syncWorkspaceUi();await loadSessions()}await openSession(recent.sessionId,titleFor(recent),true)}
  async function createSession(){const workspaceId=$('workspace').value;if(!workspaceId){$('listError').textContent=L.chooseWorkspace;return}try{const created=await rpc('session.create',{workspaceId});const workspace=workspaces.find(w=>w.workspaceId===workspaceId);if(workspace){const ids=workspace.sessionIds||[];if(!ids.includes(created.sessionId))workspace.sessionIds=[created.sessionId,...ids]}if(!pendingCreatedSessions.some(item=>item.workspaceId===workspaceId&&item.sessionId===created.sessionId))pendingCreatedSessions.push({workspaceId,sessionId:created.sessionId});sessionSummaries.push({sessionId:created.sessionId,updatedAt:Date.now(),running:false,blank:true,agentPreset:created.agentPreset});await openSession(created.sessionId)}catch(e){showError('listError',e)}}
function showToast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(showToast.timer);showToast.timer=setTimeout(()=>$('toast').classList.remove('show'),1000)}
  async function refreshAll(){const button=$('refresh');button.disabled=true;button.classList.add('refreshing');try{await loadWorkspaces();syncWorkspaceUi();await loadSessions();showToast(L.refreshed)}catch(e){showError('listError',e)}finally{setTimeout(()=>{button.disabled=false;button.classList.remove('refreshing')},350)}}
function titleFor(s){const p=s.projections&&s.projections.values||{};return p.title||p.sessionTitle||p['session.title']||L.untitled}
  function resetOptimisticMessages(){lastDurableMessages=[];optimisticPrompts=[];latestUserTextCounts=new Map();awaitingTurnStartedAt=0;agentRunning=false;currentTodos=[];todoExpanded=false;renderTodoDock()}
  function closeSessionStream(){if(sessionStream)sessionStream.close();if(streamRenderFrame!==null)cancelAnimationFrame(streamRenderFrame);if(pendingSyncTimer!==null)clearTimeout(pendingSyncTimer);sessionStream=null;streamConnected=false;streamEvents=[];streamProjections=null;streamRenderFrame=null;streamNeedsFullPaint=false;streamRevision=0;pendingSyncTimer=null}
  function applyHistory(value,pending,initial){if(pending!==undefined)syncPendingQuestion(pending);const events=value.events||[],durable=visibleMessages(events);if(durable.some(message=>message.role==='user'))sessionBlank=false;const messages=messagesWithOptimistic(durable);updateRunning(events);updateTodos(value.projections);const key=JSON.stringify([messages,pendingQuestion?.rpcId||null,agentRunning,currentTodos,todoExpanded]);syncSettingsControls();showSessionModel(modelSelectionOf(value.projections));if(key!==lastHistoryKey){paintMessages(messages,initial);lastHistoryKey=key;idlePollMs=HISTORY_POLL_IDLE_MS}}
  function flushStreamRender(sessionId){streamRenderFrame=null;if(activeSession!==sessionId)return;const durable=visibleMessages(streamEvents),messages=messagesWithOptimistic(durable);if(durable.some(message=>message.role==='user'))sessionBlank=false;updateRunning(streamEvents);syncSettingsControls();if(streamNeedsFullPaint)paintMessages(messages,false);else patchLastStreamMessage(messages);streamNeedsFullPaint=false;lastHistoryKey='';idlePollMs=HISTORY_POLL_IDLE_MS}
  function queueStreamRender(sessionId,fullPaint){streamNeedsFullPaint=streamNeedsFullPaint||fullPaint;if(streamRenderFrame===null)streamRenderFrame=requestAnimationFrame(()=>flushStreamRender(sessionId))}
  function schedulePendingSync(sessionId){if(pendingSyncTimer!==null)return;pendingSyncTimer=setTimeout(()=>{pendingSyncTimer=null;if(activeSession===sessionId)void syncSessionPending(sessionId)},PENDING_SYNC_DEBOUNCE_MS)}
  async function syncSessionPending(sessionId){const [pending,approval,state]=await Promise.all([readRpc('interaction.pending',sessionId),readRpc('approval.pending',sessionId),readRpc('session.state',sessionId)]);if(activeSession!==sessionId)return;applyPendingReads(pending,approval,state)}
  function openSessionStream(sessionId){closeSessionStream();const source=new EventSource('/api/session/stream?sessionId='+encodeURIComponent(sessionId));sessionStream=source;source.addEventListener('snapshot',event=>{if(activeSession!==sessionId)return;const frame=JSON.parse(event.data);streamEvents=frame.records||[];streamProjections=frame.projections;streamConnected=true;streamRevision+=1;applyHistory({events:streamEvents,projections:streamProjections},pendingQuestion,false)});source.addEventListener('event',event=>{if(activeSession!==sessionId)return;const frame=JSON.parse(event.data),entry=frame.event||frame,type=String(entry.type||'').toLowerCase();if(type==='model/selection')showSessionModel(entry.data);streamEvents.push(frame);streamRevision+=1;queueStreamRender(sessionId,type!=='assistant/chunk');if(type!=='assistant/chunk')schedulePendingSync(sessionId)});source.onerror=()=>{streamConnected=false;schedulePoll()}}
  async function showSessionList(){clearTimeout(poll);poll=null;closeSessionStream();closeSessionSettings();activeSession=null;resetOptimisticMessages();syncPendingQuestion(null);syncPendingApproval(null,false);document.body.classList.remove('chat-open');$('chatView').classList.remove('active');$('sessionsView').classList.add('active');try{await loadWorkspaces();syncWorkspaceUi()}catch(e){showError('listError',e)}await loadSessions()}
  async function openSession(id,title,fromHistory=false){clearTimeout(poll);closeSessionStream();if(!fromHistory)history.pushState({view:'chat',sessionId:id,title:title||L.untitled},'');activeSession=id;const summary=sessionSummaries.find(item=>item.sessionId===id);sessionBlank=summary?.blank??true;currentPreset=summary?.agentPreset||null;modelCatalog=null;closeSessionSettings();lastHistoryKey='';resetOptimisticMessages();syncPendingQuestion(null);syncPendingApproval(null,false);document.body.classList.add('chat-open');$('sessionsView').classList.remove('active');$('chatView').classList.add('active');$('messages').innerHTML='<div class="loading"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>';openSessionStream(id);await loadHistory(true);schedulePoll()}
function handleHistory(state){if(state?.view==='chat'&&state.sessionId)openSession(state.sessionId,state.title,true);else showSessionList()}
  // Each poll refetches the last 100 messages through Harness, so an idle chat
  // left open used to cost the desktop a full history serialisation every
  // 750ms indefinitely. Back off while nothing changes, and stop entirely
  // while the tab is hidden.
  function schedulePoll(){clearTimeout(poll);poll=null;if(!activeSession||document.hidden)return;const delay=streamConnected?HISTORY_POLL_IDLE_CAP_MS:agentRunning||pendingQuestion||pendingApproval||approvalHint?HISTORY_POLL_ACTIVE_MS:idlePollMs;poll=setTimeout(()=>{void loadHistory(false)},delay)}
  async function loadHistory(initial){if(!activeSession||historyBusy)return;historyBusy=true;const revision=streamRevision;try{const sessionId=activeSession,[value,pending,approval,state]=await Promise.all([rpc('session.history',{sessionId,maxMessages:100}),rpc('interaction.pending',{sessionId}),readRpc('approval.pending',sessionId),readRpc('session.state',sessionId)]);if(activeSession!==sessionId)return;if(streamConnected&&streamRevision!==revision){syncPendingQuestion(pending);applyPendingReads({ok:false},approval,state);return}applyHistory(value,pending,initial);applyPendingReads({ok:false},approval,state);if(!streamConnected&&!agentRunning&&!pendingQuestion&&!pendingApproval&&!approvalHint)idlePollMs=Math.min(Math.round(idlePollMs*1.5),HISTORY_POLL_IDLE_CAP_MS);$('chatError').textContent=''}catch(e){showError('chatError',e)}finally{historyBusy=false;schedulePoll()}}
async function send(){const text=$('prompt').value.trim();if(!text||!activeSession)return;const optimistic={id:String(Date.now())+Math.random(),text,targetCount:nextOptimisticTarget(text)};optimisticPrompts.push(optimistic);sessionBlank=false;awaitingTurnStartedAt=Date.now()-1000;agentRunning=true;syncSettingsControls();$('send').hidden=true;$('cancel').hidden=false;$('prompt').disabled=true;$('send').disabled=true;$('prompt').value='';syncPromptUi();paintMessages([...lastDurableMessages,...optimisticPrompts.map(item=>({role:'user',blocks:[{kind:'text',text:item.text}],optimistic:true}))],true);lastHistoryKey='';try{await rpc('session.prompt',{sessionId:activeSession,mode:'steer',content:[{type:'text',text}],clientTimeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});await loadHistory(false)}catch(e){optimisticPrompts=optimisticPrompts.filter(item=>item.id!==optimistic.id);awaitingTurnStartedAt=0;agentRunning=false;$('send').hidden=false;$('cancel').hidden=true;$('prompt').disabled=false;showError('chatError',e);$('prompt').value=text;paintMessages([...lastDurableMessages,...optimisticPrompts.map(item=>({role:'user',blocks:[{kind:'text',text:item.text}],optimistic:true}))],true);await refreshActiveSessionSummary().catch(()=>{})}finally{syncPromptUi();syncSettingsControls()}}
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function syncViewport(){const viewport=window.visualViewport;document.documentElement.style.setProperty('--app-height',(viewport?.height||window.innerHeight)+'px');if(document.activeElement===$('prompt'))requestAnimationFrame(()=>$('prompt').scrollIntoView({block:'end'}))}
document.addEventListener('visibilitychange',()=>{if(document.hidden){clearTimeout(poll);poll=null;return}idlePollMs=HISTORY_POLL_IDLE_MS;if(activeSession)void loadHistory(false);void checkConnection()});
window.visualViewport?.addEventListener('resize',syncViewport);window.visualViewport?.addEventListener('scroll',syncViewport);window.addEventListener('resize',syncViewport);syncViewport();
history.replaceState({view:'sessions'},'');window.addEventListener('popstate',event=>handleHistory(event.state));
  $('workspace').onchange=()=>{syncWorkspaceUi();loadSessions()};$('newSession').onclick=createSession;$('refresh').onclick=refreshAll;$('settings').onclick=openSessionSettings;$('sessionSettings').onclick=e=>{if(e.target.closest('[data-settings-close]'))closeSessionSettings()};$('sessionSettings').onchange=e=>{if(e.target.id==='presetSelect')selectPreset();else if(e.target.id==='modelSelect'){const chosen=selectedModelEntry();syncEffortOptions();selectModel(chosen)}else if(e.target.id==='effortSelect')selectModel()};$('todoDock').onclick=e=>{if(e.target.closest('.todo-header')){todoExpanded=!todoExpanded;renderTodoDock();lastHistoryKey='';paintMessages(messagesWithOptimistic(lastDurableMessages),false)}};$('send').onclick=send;$('prompt').oninput=syncPromptUi;$('prompt').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();send()}};$('prompt').onfocus=syncViewport;$('back').onclick=()=>{if(history.state?.view==='chat')history.back();else showSessionList()};$('cancel').onclick=async()=>{if(activeSession){awaitingTurnStartedAt=0;await rpc('session.cancel',{sessionId:activeSession});lastHistoryKey='';await loadHistory(false)}};$('questionComposer').onclick=e=>{const approvalAction=e.target.closest('[data-approval-action]')?.dataset.approvalAction;if(approvalAction==='allow'){void decideApproval('allowed-once');return}if(approvalAction==='reject'){void decideApproval('rejected');return}if(approvalAction==='stop'){if(activeSession)void rpc('session.cancel',{sessionId:activeSession}).then(()=>loadHistory(false)).catch(()=>{});return}const option=e.target.closest('[data-option-index]');if(option&&pendingQuestion&&!questionBusy){const question=pendingQuestion.questions[questionIndex],draft=questionDraft(question),label=question.options[Number(option.dataset.optionIndex)]?.label;if(label){draft.skipped=false;if(question.multiSelect)draft.selected=draft.selected.includes(label)?draft.selected.filter(item=>item!==label):[...draft.selected,label];else{draft.selected=[label];draft.custom=''}renderQuestionComposer()}return}const action=e.target.closest('[data-question-action]')?.dataset.questionAction;if(action==='continue')advanceQuestion(false);else if(action==='skip')advanceQuestion(true);else if(action==='cancel')cancelQuestionRequest();else if(action==='previous'&&pendingQuestion){const question=pendingQuestion.questions[questionIndex],draft=questionDraft(question);draft.custom=String($('questionCustom')?.value||'').trim();questionIndex=Math.max(0,questionIndex-1);renderQuestionComposer()}};$('questionComposer').oninput=e=>{if(e.target.id==='questionCustom'&&pendingQuestion){const question=pendingQuestion.questions[questionIndex],draft=questionDraft(question);draft.custom=e.target.value;if(!question.multiSelect&&draft.custom.trim()){draft.selected=[];$('questionComposer').querySelectorAll('.question-option.selected').forEach(option=>{option.classList.remove('selected');const control=option.querySelector('.option-control');if(control)control.textContent=''})}}};$('questionComposer').onkeydown=e=>{if(e.target.id==='questionCustom'&&e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&!e.isComposing&&e.keyCode!==229){e.preventDefault();advanceQuestion(false)}};document.addEventListener('click',e=>{if(!$('sessionSettings').hidden&&!e.target.closest('#sessionSettings')&&!e.target.closest('#settings'))closeSessionSettings()});document.addEventListener('keydown',e=>{if(e.key==='Escape')closeSessionSettings()});
const unreachableCopy=${JSON.stringify(zh ? '远程地址已失效，请在电脑上的「连接手机」扫描新二维码' : 'This remote address is no longer valid. Scan the new QR code in Connect Phone on the computer.')};
const tunnelWarnCopy=${JSON.stringify(zh ? '远程链接约 {n} 分钟后失效，请及时收尾' : 'This remote link expires in about {n} min. Finish up soon.')};
let unreachableStreak=0,tunnelExpiryTimer=null;
function showUnreachableOverlay(){let host=$('unreachable');if(!host){host=document.createElement('div');host.id='unreachable';host.style.cssText='position:fixed;inset:0;z-index:9;display:grid;place-items:center;padding:24px;background:color-mix(in srgb,var(--paper) 88%,transparent)';host.innerHTML='<div style="max-width:320px;text-align:center"><strong style="font-size:20px">'+${JSON.stringify(zh ? '连接已断开' : 'Connection lost')}+'</strong><p style="color:var(--muted);line-height:1.6">'+unreachableCopy+'</p></div>';document.body.appendChild(host)}host.hidden=false}
function hideUnreachableOverlay(){const host=$('unreachable');if(host)host.hidden=true}
function renderTunnelWarning(expiresAt){const host=$('tunnelWarn');if(!host)return;if(!expiresAt){host.hidden=true;document.body.classList.remove('tunnel-warn-open');return}const minutes=Math.max(0,Math.ceil((expiresAt-Date.now())/60000));host.textContent=tunnelWarnCopy.replace('{n}',String(minutes));const show=minutes>0;host.hidden=!show;document.body.classList.toggle('tunnel-warn-open',show)}
async function checkConnection(){if(document.hidden)return;const status=$('status');try{const response=await fetch('/api/status',{cache:'no-store'});status.classList.remove('connecting','error-state');if(response.ok){unreachableStreak=0;hideUnreachableOverlay();status.setAttribute('aria-label',${JSON.stringify(zh ? '已连接' : 'Connected')});let body={};try{body=await response.json()}catch{}renderTunnelWarning(typeof body.tunnelExpiresAt==='number'?body.tunnelExpiresAt:undefined)}else{if(response.status===401){location.replace('/disconnected');return}status.classList.add('error-state');$('listError').textContent='';$('chatError').textContent='';status.setAttribute('aria-label',${JSON.stringify(zh ? '已断开' : 'Disconnected')})}}catch{status.classList.remove('connecting');status.classList.add('error-state');$('listError').textContent='';$('chatError').textContent='';status.setAttribute('aria-label',${JSON.stringify(zh ? '已断开' : 'Disconnected')});unreachableStreak+=1;if(unreachableStreak>=3)showUnreachableOverlay()}}
setInterval(checkConnection,1500);checkConnection();
(async()=>{try{await loadWorkspaces();syncWorkspaceUi();await loadSessions();await openRecentSession()}catch(e){showError('listError',e)}})();
</script></body></html>`
}

export function renderMobileReconnectPage(
  locale: 'en' | 'zh',
  connectionMode: 'lan' | 'tunnel' = 'lan',
  options: { expired?: boolean; resumeUnavailable?: boolean; productName?: string } = {}
): string {
  const zh = locale === 'zh'
  const productName = options.productName ?? 'DSH Desktop'
  const shortName = productName === 'DSH Desktop' ? 'DSH' : productName
  const expired = options.expired === true
  const resumeUnavailable = options.resumeUnavailable === true
  const text = {
    title: zh ? `重新连接 ${shortName}` : `Reconnect ${shortName}`,
    heading: zh ? '连接已断开' : 'Connection lost',
    action:
      connectionMode === 'tunnel' && !expired
        ? zh
          ? '输入连接密码'
          : 'Enter pairing password'
        : zh
          ? '重新连接'
          : 'Reconnect',
    guidance: resumeUnavailable
      ? zh
        ? '这部手机没有可恢复的连接。请回到电脑前，扫描「连接手机」里的新二维码。'
        : 'This phone has no saved connection. Go back to the computer and scan the new QR code.'
      : connectionMode === 'tunnel'
        ? expired
          ? zh
            ? '远程地址已失效，请在电脑上的「连接手机」扫描新二维码。'
            : 'This remote address is no longer valid. Scan the new QR code in Connect Phone on the computer.'
          : zh
            ? '隧道地址仍可用。输入电脑上显示的连接密码即可继续，不必重新扫码。'
            : 'This tunnel is still reachable. Enter the pairing password shown on the computer.'
        : zh
          ? '请确保手机和电脑连接到同一 Wi-Fi，然后点下面的按钮重新连接。'
          : 'Stay on the same Wi-Fi, then tap the button below to reconnect.'
  }
  const action = resumeUnavailable
    ? ''
    : `<a class="primary" href="/reconnect">${text.action}<svg width="17" height="17" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg></a>`
  return `<!doctype html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover"><meta name="theme-color" content="#ffffff" media="(prefers-color-scheme:light)"><meta name="theme-color" content="#141416" media="(prefers-color-scheme:dark)"><title>${escapeHtml(text.title)}</title><style>:root{color-scheme:light;--bg:#fff;--ink:#18191c;--muted:#81858c}@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#141416;--ink:#f5f5f6;--muted:#95979d}}*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.card{width:100%;max-width:340px;text-align:center}.brand{display:flex;align-items:center;justify-content:center;gap:8px;margin-bottom:22px;font-size:13px;font-weight:600}.brand img{width:35px;height:20px;object-fit:contain}.brand .dark-logo{display:none}@media(prefers-color-scheme:dark){.brand .light-logo{display:none}.brand .dark-logo{display:block}}h1{margin:0;font-size:28px;line-height:1.18;letter-spacing:-.03em}.guidance{margin:13px auto 0;max-width:310px;color:var(--muted);font-size:14px;line-height:1.65}.primary{display:flex;align-items:center;justify-content:center;gap:7px;width:100%;height:50px;margin-top:26px;border-radius:15px;background:var(--ink);color:var(--bg);font-weight:650;text-decoration:none}</style></head><body><main class="card"><div class="brand"><img class="light-logo" src="/brand-logo/light" alt=""><img class="dark-logo" src="/brand-logo/dark" alt=""><span>${escapeHtml(productName)}</span></div><h1>${text.heading}</h1><p class="guidance">${text.guidance}</p>${action}</main></body></html>`
}

export function renderDesktopPairingPage(options: {
  productName?: string
  qrSvg: string
  pairingUrl: string
  expiresAt: number
  locale: 'en' | 'zh'
  connected: boolean
  tunnelActive?: boolean
  tunnelLoading?: boolean
  internetSelected?: boolean
  pinRevealed?: boolean
  tunnelProvider?: 'cloudflare' | 'pinggy'
  tunnelUrl?: string
  tunnelError?: string
  unexpectedlyClosed?: boolean
  pairingPin?: string
  pinConsent?: boolean
  pinExpiresAt?: number
  tunnelExpiresAt?: number
}): string {
  const zh = options.locale === 'zh'
  const productName = options.productName ?? 'DSH Desktop'
  const text = {
    title: zh ? '连接移动设备' : 'Connect Mobile Device',
    heading: zh ? '连接移动设备' : 'Connect a mobile device',
    lanHint: zh
      ? '扫码即可连接。移动设备与电脑需连接至同一 WiFi，同步实时性高。'
      : 'Scan to connect. Keep the phone and computer on the same WiFi.',
    tunnelHint: zh
      ? '请确认移动设备已联网。打开相机扫描下方二维码，或在移动设备上打开链接。'
      : 'Connect your phone to the internet, then scan the QR code or open the link on your phone.',
    tunnelLoading: zh ? '正在创建全球网络链接' : 'Creating a global network link',
    tunnelPendingUrl: zh ? '公网链接生成后会显示在这里' : 'The public link will appear here',
    lanLoading: zh ? '正在切换至 WiFi 连接模式' : 'Switching to WiFi connection mode',
    modeLan: zh ? 'WiFi连接模式' : 'WiFi Connection Mode',
    modeTunnel: zh ? '互联网连接模式' : 'Internet Connection Mode',
    manageHeading: zh ? '管理手机连接' : 'Manage phone connection',
    connected: zh ? '手机已连接' : 'Phone connected',
    closeHint: zh ? '连接会在后台保持，现在可以关闭此窗口。' : 'The connection stays active in the background. You can close this window now.',
    done: zh ? '完成' : 'Done',
    disconnect: zh ? '断开连接' : 'Disconnect',
    copy: zh ? '复制' : 'Copy',
    copied: zh ? '已复制' : 'Copied',
    enterPin: zh ? '扫码后，请在移动端输入下方密码完成连接。' : 'Enter this password on your phone to finish connecting.',
    enterDurablePin: zh ? '请在移动端输入下方长期密码完成连接。' : 'Enter this long-term password on your phone to connect.',
    rescan: zh ? '重新扫码' : 'Scan again',
    retry: zh ? '重试互联网连接' : 'Retry internet connection',
    noLink: zh ? '暂时无法生成连接链接，请检查网络后重试。' : 'No connection link is available. Check your network and try again.',
    actionError: zh ? '操作未完成，请重试。' : 'Could not complete the action. Please try again.',
    pinExpired: zh ? '密码已过期，请重新扫码。' : 'The password expired. Scan again.',
    pinCountdown: zh ? ' 秒后失效' : 's until expiry',
    pinConsent: zh ? '生成长期密码' : 'Generate long-term password',
    pinPrivacy: zh
      ? '长效密码只保存在本机，不上云、不写入二维码，可随时重置或取消。'
      : 'The durable password stays on this computer. It is not uploaded or added to the QR code.',
    pinReset: zh ? '重置长期密码' : 'Reset long-term password',
    pinCancel: zh ? '取消长期密码' : 'Cancel long-term password',
    pinClosed: zh ? '远程连接已断开，请重新开启。' : 'The remote connection dropped. Turn it back on.',
    refresh: zh ? '' : 'QR refreshes in ',
    seconds: zh ? ' 秒后刷新' : 's',
    expired: zh ? '二维码已过期，正在自动刷新…' : 'QR expired. Refreshing automatically…',
    tunnelError: zh ? '隧道建立失败：' : 'Tunnel failed: ',
    fallbackLink: zh ? '扫码打不开？换一条线路' : "Can't open? Try another link",
    fallbackLoading: zh ? '正在切换备用线路' : 'Switching to a backup link'
  }
  const internetSelected = options.internetSelected ?? Boolean(options.tunnelActive)
  const showPin = Boolean(options.tunnelActive && options.pinRevealed)
  const showQr = Boolean(options.pairingUrl && (!internetSelected || options.tunnelActive))
  const showFallback = Boolean(
    options.tunnelActive && options.tunnelProvider === 'cloudflare' && !options.connected
  )
  const pinSeconds = Math.max(0, Math.ceil(((options.pinExpiresAt ?? 0) - Date.now()) / 1000))
  const initialPinHint = options.pinConsent
    ? ''
    : pinSeconds ? pinSeconds + text.pinCountdown : text.pinExpired
  const hidden = (visible: boolean): string => visible ? '' : ' hidden'
  return `<!doctype html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${text.title}</title><style>
  :root{color-scheme:light;--bg:#fff;--surface:#fff;--panel:#f7f8fa;--ink:#18191c;--muted:#81858c;--line:#e5e7eb;--brand:#4d6bfe;--success-bg:#f2f8f4;--success-ink:#277347;--success-muted:#557565}@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#141416;--surface:#1d1d20;--panel:#202023;--ink:#f5f5f6;--muted:#95979d;--line:#303034;--brand:#6f86ff;--success-bg:#17261d;--success-ink:#75c991;--success-muted:#8ab99a}}*{box-sizing:border-box}html,body{min-height:100%;background:var(--bg)}body{margin:0;color:var(--ink);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.wrap{max-width:476px;margin:auto;padding:24px 24px 30px;text-align:center}.brand{display:flex;align-items:center;justify-content:center;gap:7px;font-size:12px;font-weight:600;margin-bottom:8px}.brand img{width:28px;height:17px;object-fit:contain}.brand .dark-logo{display:none}@media(prefers-color-scheme:dark){.brand .light-logo{display:none}.brand .dark-logo{display:block}}h1{font-size:22px;line-height:1.25;font-weight:650;margin:0}p{margin:0;color:var(--muted)}[hidden]{display:none!important}button:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
  .mode-panel{max-width:374px;margin:24px auto 0;padding:6px 8px 17px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}
  body:not(.phone-connected) .mode-panel{min-height:416px}
  .mode-switch{display:grid;grid-template-columns:1fr 1fr;width:100%;padding:3px;border-radius:11px;gap:3px}
  .mode-btn{min-width:0;min-height:36px;border:0;background:transparent;color:var(--muted);padding:4px 8px;border-radius:9px;font-size:12px;font-weight:550;cursor:pointer;transition:background .15s,color .15s}
  .mode-btn.active{background:var(--surface);color:var(--ink);box-shadow:0 1px 4px rgba(0,0,0,.08)}
  .mode-btn:disabled{cursor:not-allowed;opacity:.5}.mode-btn.active:disabled{opacity:.72}
  .connection{display:none;flex-direction:column;align-items:center;margin:14px auto 0;max-width:390px;padding:22px;border-radius:14px;background:var(--success-bg);color:var(--success-ink)}.connection.show{display:flex}.connection-title{font-size:16px;font-weight:600}.connection-title:before{content:'✓';display:inline-grid;place-items:center;width:24px;height:24px;margin-right:9px;border-radius:50%;background:#35a867;color:white}.connection-hint{max-width:310px;margin-top:8px;color:var(--success-muted);font-size:13px}.connection-actions{display:flex;gap:8px;margin-top:18px}.connection-actions button{min-width:94px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--ink);padding:8px 14px;cursor:pointer}.connection-actions .done{background:var(--ink);color:var(--bg);border-color:var(--ink)}.phone-connected .pairing-content{display:none}.manage-connected .connection-hint,.manage-connected .done{display:none}.manage-connected .connection-actions{margin-top:16px}
  .pairing-content{margin-top:14px;padding:0 8px}.qr{display:inline-flex;background:#fff;padding:4px;margin:0 auto;min-width:184px;min-height:184px;align-items:center;justify-content:center;position:relative}
  .qr svg{width:184px;height:184px;display:block}
  /* The quiet zone stays white so cameras can scan. The wait state has no code yet, so it follows the page theme. */
  .qr:has(.qr-loading.show){background:var(--surface)}
  .qr-loading{position:absolute;inset:0;background:var(--surface);border-radius:9px;display:none;flex-direction:column;align-items:center;justify-content:center;gap:10px;font-size:13px;color:var(--ink);font-weight:550}
  .qr-loading.show{display:flex}
  .loading-copy{display:flex;width:176px;align-items:center;justify-content:space-between;gap:12px}.loading-copy span:first-child{text-align:left}.loading-value{min-width:32px;text-align:right;color:var(--muted);font-variant-numeric:tabular-nums}.tunnel-progress{width:176px;height:5px;overflow:hidden;border-radius:999px;background:var(--line)}.tunnel-progress span{display:block;width:0;height:100%;border-radius:inherit;background:var(--brand);transition:width .08s linear}@media(prefers-reduced-motion:reduce){.tunnel-progress span{transition:none}}
  .hint{font-size:12px;line-height:1.55;max-width:318px;margin:0 auto 14px;padding:0 5px;color:var(--ink)}
  .url-row{display:flex;align-items:center;gap:8px;margin:9px auto 0;max-width:330px}.url{min-width:0;flex:1;font:12px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:var(--panel);border-radius:9px;padding:7px 2px;text-align:left}.copy{position:relative;display:grid;place-items:center;width:28px;height:28px;flex:none;border:0;background:transparent;color:var(--muted);padding:0;cursor:pointer}.copy:hover{color:var(--ink)}.copy-icon{display:block}.copy-done{display:none;place-items:center;width:16px;height:16px;border-radius:50%;background:#35a867;color:#fff}.copy.copied .copy-icon{display:none}.copy.copied .copy-done{display:grid}.copy-done svg{display:block}.copy-tip{position:absolute;left:50%;bottom:calc(100% + 8px);transform:translateX(-50%);background:#fff;color:#18191c;border-radius:6px;padding:5px 8px;font-size:12px;line-height:1.2;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.12);opacity:0;pointer-events:none}.copy-tip:after{content:'';position:absolute;left:50%;top:100%;transform:translateX(-50%);border:5px solid transparent;border-top-color:#fff}.copy:hover .copy-tip,.copy.copied .copy-tip{opacity:1}  .fallback-link{display:inline-block;margin:11px auto 0;border:0;background:transparent;color:var(--brand);font-size:12.5px;text-decoration:underline;text-underline-offset:2px;cursor:pointer}.fallback-link.hide{display:none}.expires{font-size:11px;margin:0 0 4px}
  .pin-panel{display:flex;flex-direction:column;align-items:center;min-height:334px;padding:12px 0 0}.pin-hint{font-size:12px;min-height:18px;margin:24px 0 9px}.pin-hint[hidden]+.pin-value{margin-top:28px}
  .pin-value{margin:0 auto 32px;font:600 clamp(30px,9vw,48px)/1.12 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.16em;padding-left:.16em}
  .pin-actions{display:grid;justify-content:center;gap:9px}.pin-actions button,.retry{min-width:150px;min-height:34px;border:1px solid var(--line);border-radius:7px;background:var(--surface);color:var(--ink);padding:6px 12px;cursor:pointer;font:inherit;font-size:12px}
  .pin-actions button:hover:not(:disabled),.retry:hover:not(:disabled){border-color:var(--muted)}
  .pin-actions button:disabled{opacity:.55;cursor:wait}.pin-foot{margin:13px auto 0;max-width:310px;font-size:11px}
  .pin-reset{margin:12px auto 0;padding:4px 8px;border:0;background:transparent;color:var(--muted);font:inherit;font-size:11px;text-decoration:underline;text-underline-offset:2px;cursor:pointer}
  .pin-foot,.pin-reset{margin-top:auto;padding-top:12px}
  .retry{margin-top:10px}.action-error{margin:10px auto 0;color:var(--brand);font-size:12px}
  .tunnel-err{display:none;color:#e34d59;font-size:12px;margin:5px 7px 0}.tunnel-err.show{display:block}
  </style></head><body class="${options.connected ? 'phone-connected manage-connected' : ''}"><div class="wrap"><div class="brand"><img class="light-logo" src="/brand-logo/light" alt=""><img class="dark-logo" src="/brand-logo/dark" alt=""><span>${escapeHtml(productName)}</span></div><h1>${options.connected ? text.manageHeading : text.heading}</h1>
  <div class="mode-panel">
    <div class="mode-switch" role="group">
      <button id="btnLan" type="button" class="mode-btn${!internetSelected ? ' active' : ''}" aria-pressed="${!internetSelected}" onclick="switchMode(false)"${options.connected ? ' disabled' : ''}>${text.modeLan}</button>
      <button id="btnTunnel" type="button" class="mode-btn${internetSelected ? ' active' : ''}" aria-pressed="${internetSelected}" onclick="switchMode(true)"${options.connected ? ' disabled' : ''}>${text.modeTunnel}</button>
    </div>
    <div id="connection" class="connection${options.connected ? ' show' : ''}"><div class="connection-title">${text.connected}</div><p class="connection-hint">${text.closeHint}</p><div class="connection-actions"><button onclick="disconnectPhone()">${text.disconnect}</button><button class="done" onclick="window.close()">${text.done}</button></div></div>
    <div class="pairing-content">
      <div id="qrPanel"${hidden(!showPin)}>
        <p class="hint" id="modeHint">${internetSelected ? text.tunnelHint : text.lanHint}</p>
        <p id="expires" class="expires"${hidden(showQr && !options.tunnelLoading)}></p>
        <div id="qrContainer" class="qr"${hidden(showQr || Boolean(options.tunnelLoading))}>
          <div id="qrCode"${hidden(showQr && !options.tunnelLoading)}>${options.qrSvg}</div>
          <div id="qrLoading" class="qr-loading${options.tunnelLoading ? ' show' : ''}" role="status">
            <div class="loading-copy"><span id="tunnelLoadingText">${text.tunnelLoading}</span><span id="tunnelProgressValue" class="loading-value">0%</span></div>
            <div class="tunnel-progress" aria-hidden="true"><span id="tunnelProgressBar"></span></div>
          </div>
        </div>
        <div id="urlRow" class="url-row"${hidden(showQr && !options.tunnelLoading)}><div class="url" id="url">${escapeHtml(options.pairingUrl)}</div><button type="button" id="copyBtn" class="copy" onclick="copyUrl()" aria-label="${text.copy}"><svg class="copy-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="5.25" y="5.25" width="7.5" height="7.5" rx="1.4" stroke="currentColor" stroke-width="1.3"/><path d="M3.75 10.25V3.75h6.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="copy-done" aria-hidden="true"><svg width="10" height="10" viewBox="0 0 12 12" fill="none"><path d="M2.4 6.2 4.7 8.5 9.6 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="copy-tip" id="copyTip">${text.copy}</span></button></div>
        <button type="button" id="fallbackLink" class="fallback-link${showFallback ? '' : ' hide'}" onclick="switchFallback()">${text.fallbackLink}</button>
        <div id="tunnelError" class="tunnel-err${internetSelected && options.tunnelError ? ' show' : ''}" role="status">${internetSelected && options.tunnelError ? escapeHtml(text.tunnelError + options.tunnelError) : ''}</div>
        <button type="button" id="retryTunnel" class="retry" onclick="switchMode(true)"${hidden(internetSelected && !options.tunnelActive && !options.tunnelLoading)}>${text.retry}</button>
        <p id="noLink" class="hint"${hidden(!internetSelected && !showQr)}>${text.noLink}</p>
      </div>
      <div id="pinPanel" class="pin-panel"${hidden(showPin)}>
        <p id="pinInstruction" class="hint">${options.pinConsent ? text.enterDurablePin : text.enterPin}</p>
        <p id="pinHint" class="pin-hint"${hidden(!options.pinConsent)}>${initialPinHint}</p>
        <div id="pinValue" class="pin-value">${showPin ? escapeHtml(options.pairingPin ?? '') : ''}</div>
        <div id="pinActions" class="pin-actions">
          <button id="rescan" type="button" onclick="rescan()">${text.rescan}</button>
          <button id="pinConsent" type="button" onclick="setPinConsent(!pinConsent)">${options.pinConsent ? text.pinCancel : text.pinConsent}</button>
        </div>
        <p id="pinPrivacy" class="pin-foot"${hidden(!options.pinConsent)}>${text.pinPrivacy}</p>
        <button id="pinReset" class="pin-reset" type="button" onclick="resetPin()"${hidden(Boolean(options.pinConsent))}>${text.pinReset}</button>
      </div>
    </div>
    <p id="actionError" class="action-error" role="status" hidden></p>
  </div></div>
  <script>
  let end=${options.expiresAt},pairingUrl=${JSON.stringify(options.pairingUrl)},T=${JSON.stringify(text)};
  let tunnelActive=${Boolean(options.tunnelActive)},tunnelLoading=${Boolean(options.tunnelLoading)},selectedTunnelTab=${internetSelected},tunnelProvider=${JSON.stringify(options.tunnelProvider??null)};
  let phoneConnected=${options.connected},modeSwitching=false,tunnelProgressTimer=null,tunnelProgressStartedAt=0,copyFeedbackTimer=null;
  let pinConsent=${Boolean(options.pinConsent)},pinExpiresAt=${options.pinExpiresAt ?? 'null'},pinRevealed=${showPin},pinBusy=false,reopeningDeadPinggy=false;
  let polling=false,mutation=0;
  const byId=id=>document.getElementById(id);
  function showPendingTunnelLink(){pairingUrl='';const url=document.getElementById('url');if(url)url.textContent=T.tunnelPendingUrl;const qr=document.getElementById('qrCode');if(qr)qr.innerHTML=''}
  async function copyUrl(){if(!pairingUrl)return;try{await navigator.clipboard.writeText(pairingUrl)}catch{return}const btn=document.getElementById('copyBtn'),tip=document.getElementById('copyTip');btn.classList.add('copied');tip.textContent=T.copied;clearTimeout(copyFeedbackTimer);copyFeedbackTimer=setTimeout(()=>{btn.classList.remove('copied');tip.textContent=T.copy},1800)}
  function syncFallbackLink(){const link=document.getElementById('fallbackLink');if(!link)return;link.classList.toggle('hide',!(tunnelActive&&tunnelProvider==='cloudflare'&&!phoneConnected&&!modeSwitching&&!tunnelLoading&&!pinRevealed))}
  function syncModeControls(connected){phoneConnected=connected;const disabled=connected||modeSwitching||tunnelLoading||pinBusy;document.getElementById('btnLan').disabled=disabled;document.getElementById('btnTunnel').disabled=disabled;syncFallbackLink()}
  function syncModeSelection(active){document.getElementById('btnLan').classList.toggle('active',!active);document.getElementById('btnTunnel').classList.toggle('active',active);byId('btnLan').setAttribute('aria-pressed',String(!active));byId('btnTunnel').setAttribute('aria-pressed',String(active))}
  function syncTunnelError(){const el=document.getElementById('tunnelError');el.classList.toggle('show',selectedTunnelTab&&!!el.textContent)}
  function setTunnelProgress(value){const progress=Math.max(0,Math.min(100,Math.round(value)));document.getElementById('tunnelProgressBar').style.width=progress+'%';document.getElementById('tunnelProgressValue').textContent=progress+'%'}
  function startTunnelProgress(enableTunnel){const loading=document.getElementById('qrLoading'),duration=enableTunnel?4500:800;clearInterval(tunnelProgressTimer);tunnelProgressStartedAt=Date.now();document.getElementById('tunnelLoadingText').textContent=enableTunnel?T.tunnelLoading:T.lanLoading;setTunnelProgress(0);loading.classList.add('show');tunnelProgressTimer=setInterval(()=>{setTunnelProgress(Math.min(99,(Date.now()-tunnelProgressStartedAt)/duration*100))},50);return duration}
  async function finishTunnelProgress(completed,duration){const loading=document.getElementById('qrLoading');if(completed){const remaining=Math.max(0,duration-(Date.now()-tunnelProgressStartedAt));if(remaining)await new Promise(resolve=>setTimeout(resolve,remaining));setTunnelProgress(100);await new Promise(resolve=>setTimeout(resolve,180))}clearInterval(tunnelProgressTimer);tunnelProgressTimer=null;loading.classList.remove('show');setTunnelProgress(0)}
  async function switchMode(enableTunnel){if(phoneConnected||modeSwitching||tunnelLoading||pinBusy)return;if(selectedTunnelTab===enableTunnel&&tunnelActive===enableTunnel)return;const previous=tunnelActive;const previousProvider=tunnelProvider;let completed=false;modeSwitching=true;mutation++;selectedTunnelTab=enableTunnel;if(enableTunnel)showPendingTunnelLink();syncModeControls(phoneConnected);syncModeSelection(enableTunnel);document.getElementById('modeHint').textContent=enableTunnel?T.tunnelHint:T.lanHint;syncTunnelError();syncPairingView();const progressDuration=startTunnelProgress(enableTunnel);try{const r=await fetch('/desktop/tunnel/toggle',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({enable:enableTunnel})});const j=await r.json();if(j.ok){applyTunnelPayload(j);selectedTunnelTab=enableTunnel;syncModeSelection(enableTunnel);document.getElementById('modeHint').textContent=enableTunnel?T.tunnelHint:T.lanHint;if(j.active)document.getElementById('tunnelError').textContent='';syncTunnelError();completed=true}else{throw new Error(j.error||'Tunnel failed')}}catch(e){tunnelActive=previous;tunnelProvider=previousProvider;syncModeSelection(selectedTunnelTab);document.getElementById('modeHint').textContent=selectedTunnelTab?T.tunnelHint:T.lanHint;document.getElementById('tunnelError').textContent=T.tunnelError+(e.message||e);syncTunnelError()}finally{await finishTunnelProgress(completed,progressDuration);modeSwitching=false;syncPairingView();syncModeControls(phoneConnected)}}
  async function switchFallback(){if(phoneConnected||modeSwitching||tunnelLoading||pinBusy||!tunnelActive||tunnelProvider!=='cloudflare')return;let completed=false;modeSwitching=true;mutation++;syncPairingView();syncModeControls(phoneConnected);const progressDuration=startTunnelProgress(true);document.getElementById('tunnelLoadingText').textContent=T.fallbackLoading;try{const r=await fetch('/desktop/tunnel/fallback',{method:'POST'});const j=await r.json();        if(j.ok){applyTunnelPayload(j);selectedTunnelTab=true;document.getElementById('tunnelError').textContent='';syncTunnelError();completed=true}else{throw new Error(j.error||'Tunnel failed')}}catch(e){document.getElementById('tunnelError').textContent=T.tunnelError+(e.message||e);syncTunnelError()}finally{await finishTunnelProgress(completed,progressDuration);modeSwitching=false;syncPairingView();syncModeControls(phoneConnected)}}
  function syncPairingView(){
    const loading=modeSwitching||tunnelLoading;
    const showPin=selectedTunnelTab&&tunnelActive&&pinRevealed&&!loading;
    const showCode=!!pairingUrl&&(!selectedTunnelTab||tunnelActive)&&!loading;
    byId('qrPanel').hidden=showPin;
    byId('pinPanel').hidden=!showPin;
    byId('qrContainer').hidden=!showCode&&!loading;
    byId('qrCode').hidden=!showCode;
    byId('qrLoading').classList.toggle('show',loading);
    byId('urlRow').hidden=!showCode;
    byId('expires').hidden=!showCode;
    byId('retryTunnel').hidden=!selectedTunnelTab||tunnelActive||loading;
    byId('noLink').hidden=selectedTunnelTab||showCode||loading;
    syncFallbackLink();
  }
  function applyTunnelPayload(j){
    const wasLoading=tunnelLoading;
    tunnelActive=!!j.active;
    tunnelLoading=!!j.loading;
    if(wasLoading&&!tunnelLoading&&!modeSwitching)void finishTunnelProgress(false,0);
    tunnelProvider=j.provider||null;
    const tunnelLink=selectedTunnelTab&&j.active&&j.pairingUrl;
    const lanLink=!selectedTunnelTab&&j.pairingUrl;
    if(tunnelLink||lanLink){
      pairingUrl=j.pairingUrl;
      byId('url').textContent=pairingUrl;
      if(j.qrSvg)byId('qrCode').innerHTML=j.qrSvg;
      if(j.expiresAt)end=j.expiresAt;
    }else if(selectedTunnelTab)showPendingTunnelLink();
    syncPin(j);
    if(j.unexpectedlyClosed&&!j.active){
      byId('tunnelError').textContent=T.pinClosed;
      syncTunnelError();
      if(j.provider==='pinggy'&&selectedTunnelTab&&!phoneConnected&&!modeSwitching&&!pinBusy&&!reopeningDeadPinggy){
        reopeningDeadPinggy=true;
        void switchMode(true).finally(()=>{reopeningDeadPinggy=false});
      }
    }else if(j.error&&selectedTunnelTab){
      byId('tunnelError').textContent=T.tunnelError+j.error;
      syncTunnelError();
    }else if(j.active){
      byId('tunnelError').textContent='';
      syncTunnelError();
    }
    syncPairingView();
    syncModeControls(phoneConnected);
  }
  function renderPinHint(){
    const left=Math.max(0,Math.ceil(((pinExpiresAt||0)-Date.now())/1000));
    byId('pinHint').textContent=left?left+T.pinCountdown:T.pinExpired;
  }
  function syncPin(j){
    pinConsent=!!j.pinConsent;
    pinRevealed=!!j.pinRevealed;
    pinExpiresAt=j.pinExpiresAt||null;
    byId('pinValue').textContent=pinRevealed?(j.pairingPin||''):'';
    byId('pinInstruction').textContent=pinConsent?T.enterDurablePin:T.enterPin;
    byId('pinHint').hidden=pinConsent;
    byId('pinConsent').textContent=pinConsent?T.pinCancel:T.pinConsent;
    byId('pinPrivacy').hidden=pinConsent;
    byId('pinReset').hidden=!pinConsent;
    renderPinHint();
  }
  function showActionError(message){
    const error=byId('actionError');
    error.textContent=message;
    error.hidden=!message;
  }
  async function pinAction(path,body){
    if(pinBusy||modeSwitching||phoneConnected)return;
    pinBusy=true;
    mutation++;
    showActionError('');
    const buttons=['rescan','pinConsent','pinReset'].map(byId);
    for(const button of buttons)button.disabled=true;
    syncModeControls(phoneConnected);
    try{
      const response=await fetch(path,{method:'POST',...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
      const data=await response.json();
      if(!response.ok||!data.ok)throw new Error(data.error||T.actionError);
      applyTunnelPayload(data);
    }catch(error){
      showActionError(error.message||T.actionError);
    }finally{
      pinBusy=false;
      for(const button of buttons)button.disabled=false;
      syncModeControls(phoneConnected);
    }
  }
  function setPinConsent(consent){return pinAction('/desktop/pin/consent',{consent})}
  function resetPin(){return pinAction('/desktop/pin/reset')}
  function rescan(){return pinAction('/desktop/rescan')}
  async function poll(){
    if(polling||modeSwitching||pinBusy)return;
    polling=true;
    const revision=mutation;
    try{
      const [status,tunnel]=await Promise.all([fetch('/desktop/status'),fetch('/desktop/tunnel/status')]);
      if(status.ok){
        const data=await status.json();
        const connected=!!data.connected;
        byId('connection').classList.toggle('show',connected);
        document.body.classList.toggle('phone-connected',connected);
        syncModeControls(connected);
      }
      if(tunnel.ok){
        const data=await tunnel.json();
        if(revision===mutation&&!modeSwitching&&!pinBusy)applyTunnelPayload(data);
      }
    }catch{
      // Keep the last working display on a transient status failure.
    }finally{polling=false}
  }
  async function disconnectPhone(){
    try{
      const response=await fetch('/desktop/disconnect',{method:'POST'});
      if(!response.ok)throw new Error(T.actionError);
      location.reload();
    }catch{showActionError(T.actionError)}
  }
  function updateCountdown(){
    const n=Math.max(0,Math.ceil((end-Date.now())/1000));
    byId('expires').textContent=pairingUrl?(n?T.refresh+n+T.seconds:T.expired):'';
    if(!n&&pairingUrl&&(!selectedTunnelTab||tunnelActive)&&!phoneConnected&&!modeSwitching&&!pinBusy&&!tunnelLoading&&!pinRevealed)location.reload();
    if(pinRevealed&&!pinConsent)renderPinHint();
  }
  updateCountdown();
  if(tunnelLoading)startTunnelProgress(true);
  setInterval(updateCountdown,1000);
  setInterval(poll,800);
  void poll();
  </script></body></html>`
}

export function renderPairingPinPage(locale: 'en' | 'zh', productName = 'DSH Desktop'): string {
  const shortName = productName === 'DSH Desktop' ? 'DSH' : productName
  const zh = locale === 'zh'
  const text = {
    title: zh ? `连接 ${shortName}` : `Pairing ${shortName}`,
    heading: zh ? '输入连接密码' : 'Enter pairing password',
    hint: zh ? '在电脑「连接手机」窗口查看 6 位密码。' : 'Find the 6-digit password in Connect Phone on the computer.',
    submit: zh ? '连接' : 'Connect',
    showPin: zh ? '在电脑上查看密码' : 'Show password on the computer',
    invalid: zh ? '连接密码不正确。' : 'That pairing password is incorrect.',
    expired: zh ? '密码已过期，请在电脑上扫描新二维码。' : 'This password expired. Scan the new QR code on the computer.',
    rateLimited: zh ? '尝试次数过多，请 {n} 分钟后再试。' : 'Too many attempts. Try again in {n} min.',
    unavailable: zh ? `暂时无法连接桌面端，请先启动 ${productName}。` : `Cannot reach the desktop. Start ${productName} and try again.`,
    connecting: zh ? '正在连接…' : 'Connecting…'
  }
  return `<!doctype html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#ffffff" media="(prefers-color-scheme:light)"><meta name="theme-color" content="#141416" media="(prefers-color-scheme:dark)"><title>${escapeHtml(text.title)}</title><style>:root{color-scheme:light;--bg:#fff;--card:#fff;--panel:#f7f8fa;--ink:#18191c;--muted:#81858c;--line:#e5e7eb;--brand:#4d6bfe}@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#141416;--card:#1d1d20;--panel:#202023;--ink:#f5f5f6;--muted:#95979d;--line:#303034;--brand:#6f86ff}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px}.card{width:100%;max-width:340px;text-align:center}.logo{width:54px;height:54px;display:grid;place-items:center;margin:0 auto 22px;border:1px solid var(--line);border-radius:16px;background:var(--card)}.logo img{width:39px;height:22px;object-fit:contain}.logo .dark-logo{display:none}@media(prefers-color-scheme:dark){.logo .light-logo{display:none}.logo .dark-logo{display:block}}h1{font-size:24px;line-height:1.25;font-weight:600;margin:0 0 8px}p{margin:0;color:var(--muted)}input{width:100%;height:52px;margin-top:22px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);text-align:center;font:28px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.28em}button{width:100%;height:44px;margin-top:12px;border:1px solid var(--ink);border-radius:12px;background:var(--ink);color:var(--bg);font:inherit;font-weight:600;cursor:pointer}button.quiet{border-color:var(--line);background:transparent;color:var(--ink)}.note{min-height:20px;margin-top:14px;padding:10px 12px;border-radius:10px;background:var(--panel);color:#e34d59;font-size:13px}button:disabled{opacity:.55;cursor:default}</style></head><body><div class="card"><div class="logo"><img class="light-logo" src="/brand-logo/light" alt="${escapeHtml(shortName)}"><img class="dark-logo" src="/brand-logo/dark" alt="${escapeHtml(shortName)}"></div><h1>${text.heading}</h1><p>${text.hint}</p><form onsubmit="return submitPin(event)"><input id="pin" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\\d{6}" required><button id="submit" type="submit">${text.submit}</button></form><button class="quiet" type="button" onclick="showPinOnDesktop()">${text.showPin}</button><div id="status" class="note"></div></div><script>const T=${scriptJson(text)};
async function submitPin(event){event.preventDefault();const pin=document.getElementById('pin').value.trim(),status=document.getElementById('status'),submit=document.getElementById('submit');submit.disabled=true;status.textContent=T.connecting;try{const r=await fetch('/pair/verify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pin})});const j=await r.json();if(r.status===429){const minutes=Math.max(1,Math.ceil(Number(j.retryAfter||r.headers.get('retry-after')||60)/60));status.textContent=T.rateLimited.replace('{n}',String(minutes));return false}if(j.ok){location.replace('/');return false}status.textContent=j.rescan||j.error==='expired'?T.expired:T.invalid}catch{status.textContent=T.unavailable}finally{submit.disabled=false}return false}
async function showPinOnDesktop(){try{await fetch('/pair/retry',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})}catch{}}</script></body></html>`
}

function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const replacements: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }
    return replacements[character]!
  })
}
