import { shell, type BrowserWindow } from 'electron'
import { isTrustedAppUrl } from './security-policy'
import { installWindowPermissions } from './window-permissions'

export function secureWindow(
  window: Pick<BrowserWindow, 'webContents'>,
  { allowMicrophone = false, controlledBrowser = false, externalPopupUrl }: {
    allowMicrophone?: boolean
    controlledBrowser?: boolean
    /** Restrict this window to reloads and one exact external popup destination. */
    externalPopupUrl?: string
  } = {}
): void {
  const openExternal = (url: string) => {
    if (!url.startsWith('https://') && !url.startsWith('http://')) return
    void shell.openExternal(url).catch((error: unknown) => {
      console.error('[desktop] Failed to open external link:', error)
    })
  }
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (externalPopupUrl === undefined && isTrustedAppUrl(url)) return { action: 'allow' }
    if (externalPopupUrl === undefined || url === externalPopupUrl) openExternal(url)
    return { action: 'deny' }
  })

  window.webContents.on('will-navigate', (event, url) => {
    if (externalPopupUrl !== undefined) {
      if (url !== window.webContents.getURL()) event.preventDefault()
      return
    }
    if (isTrustedAppUrl(url)) return
    event.preventDefault()
    openExternal(url)
  })

  // Only the primary window has a separately installed, lease-scoped guest policy.
  if (!controlledBrowser) window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  installWindowPermissions(window.webContents.session, window.webContents, allowMicrophone)
}
