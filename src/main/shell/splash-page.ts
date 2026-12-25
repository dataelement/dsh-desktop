import { pathToFileURL } from 'node:url'
import type { BrowserWindow } from 'electron'

/** Accept only the packaged whale splash, including a query string. */
export function isSplashPageUrl(url: string, pagePath: string): boolean {
  try {
    const destination = new URL(url)
    if (destination.protocol !== 'file:') return false
    return destination.pathname === pathToFileURL(pagePath).pathname
  } catch {
    return false
  }
}

/** Only the new application's history belongs to the running Host. */
export async function openAfterSplash(
  window: BrowserWindow,
  splashPage: string,
  load: () => Promise<boolean>,
  cancelled: () => boolean
): Promise<boolean> {
  if (!await load() || cancelled() || window.isDestroyed() || window.webContents.isDestroyed()) return false

  // The app may have pushed a route during startup. Keep it and its initial
  // document, but never let Back reach the waiting page or the previous Host.
  const history = window.webContents.navigationHistory
  let index = history.getActiveIndex() - 1
  while (index >= 0 && !isSplashPageUrl(history.getEntryAtIndex(index).url, splashPage)) index--
  for (; index >= 0; index--) history.removeEntryAtIndex(index)
  return true
}
