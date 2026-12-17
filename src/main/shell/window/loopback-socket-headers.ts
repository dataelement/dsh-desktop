/** BrowserWindow.webContents throws after destroy. Optional chaining only skips null. */
export interface WebContentsSource {
  isDestroyed(): boolean
  readonly webContents: {
    isDestroyed(): boolean
    readonly id: number
  }
}

export interface LoopbackSocketHeaderInput {
  hostUrl: string | undefined
  cookie: string | undefined
  requestUrl: string
  requestHeaders: Record<string, string>
  webContentsId: number | undefined
  window: WebContentsSource | undefined
}

export interface LoopbackSocketHeaderPatch {
  cancel?: boolean
  requestHeaders?: Record<string, string>
}

export const LOOPBACK_SOCKET_FILTER = { urls: ['ws://127.0.0.1/*', 'wss://127.0.0.1/*'] }

/**
 * Id of a window that can still receive the Harness socket.
 * A destroyed BrowserWindow is still an object, so this must not read webContents until isDestroyed() is false.
 * The getter can still throw if destruction lands between the check and the read.
 */
export function liveWebContentsId(window: WebContentsSource | undefined): number | undefined {
  if (window === undefined || window.isDestroyed()) return undefined
  try {
    const contents = window.webContents
    if (contents.isDestroyed()) return undefined
    return contents.id
  } catch {
    return undefined
  }
}

/** Header patch for the main window's loopback Harness socket. Never throws; an empty patch leaves the request unchanged. */
export function loopbackSocketHeaderPatch(input: LoopbackSocketHeaderInput): LoopbackSocketHeaderPatch {
  try {
    const url = input.hostUrl
    const cookie = input.cookie
    if (url === undefined || cookie === undefined || input.webContentsId !== liveWebContentsId(input.window)) return {}
    const target = new URL(url)
    const requested = new URL(input.requestUrl)
    if (requested.host !== target.host || requested.protocol !== (target.protocol === 'https:' ? 'wss:' : 'ws:')) return {}
    const headers = Object.fromEntries(Object.entries(input.requestHeaders).map(([name, value]) => [name.toLowerCase(), value]))
    if (headers.origin !== 'dsh-app://app') return { cancel: true }
    return { requestHeaders: { ...headers, origin: target.origin, cookie, 'sec-fetch-site': 'same-origin' } }
  } catch {
    return {}
  }
}
