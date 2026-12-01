const installations = new WeakMap<Window, () => void>()

/** Complements main's will-navigate guard, which Chromium skips for about:blank. */
export function installAppNavigationGuard(window: Window): () => void {
  installations.get(window)?.()
  // Subframes (including recovery/Safe Mode) and guest leases own their navigation.
  if (window.top !== window || window.location.protocol !== 'dsh-app:' || window.location.host !== 'app') {
    return () => undefined
  }
  // Older runtimes keep main's navigation protection when Navigation API is absent.
  if (!('navigation' in window) || !(window.navigation instanceof EventTarget)) return () => undefined
  const navigation = window.navigation
  const onNavigate = (event: Event): void => {
    if (!('destination' in event) || typeof event.destination !== 'object' || event.destination === null
      || !('url' in event.destination) || typeof event.destination.url !== 'string') return
    if (new URL(event.destination.url).protocol === 'about:') event.preventDefault()
  }
  const dispose = (): void => {
    navigation.removeEventListener('navigate', onNavigate)
    window.removeEventListener('unload', dispose)
    if (installations.get(window) === dispose) installations.delete(window)
  }
  navigation.addEventListener('navigate', onNavigate)
  window.addEventListener('unload', dispose, { once: true })
  installations.set(window, dispose)
  return dispose
}
