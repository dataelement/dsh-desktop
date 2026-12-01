import type { DesktopShortcutInput } from '@deepseek-ai/dsh-client-shortcuts/protocol'

/** Rejects queued guest input after focus has moved to another embedding element. */
export function acceptsGuestKeyboardInput(document: Document, input: DesktopShortcutInput): boolean {
  if (input.kind !== 'iframe' && input.kind !== 'webview') return true
  const element = document.activeElement
  if (element === null || !element.isConnected || input.frameName === '') return false
  if (input.kind === 'iframe') {
    return element instanceof HTMLIFrameElement
      && element.matches('iframe[data-sidebar-browser-frame], iframe[data-html-preview]')
      && element.name === input.frameName
  }
  return element.matches('webview[data-sidebar-browser-frame]')
    && element.getAttribute('name') === input.frameName
}
