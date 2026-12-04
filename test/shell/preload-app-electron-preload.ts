import '../../src/preload/app'
import { contextBridge } from 'electron'
import { installAppNavigationGuard } from '../../src/preload/app-navigation'

let dispose = (): void => undefined
contextBridge.exposeInMainWorld('preloadFixture', {
  remount: () => { dispose = installAppNavigationGuard(window) },
  dispose: () => dispose(),
  withoutNavigation: () => {
    installAppNavigationGuard(window)()
    Object.defineProperty(window, 'navigation', { value: undefined, configurable: true })
    dispose = installAppNavigationGuard(window)
  }
})
