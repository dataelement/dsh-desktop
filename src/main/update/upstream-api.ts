// electron-updater 6.8.9 exposes this executor at runtime but omits it from AppUpdater.d.ts.
// Keep the deep import and runtime assignment here when upgrading the locked dependency.
export type { CancellationToken } from 'builder-util-runtime'
export type { DownloadCallOptions } from 'builder-util-runtime/out/httpExecutor.js'
export { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor.js'

export function setUpdateHttpExecutor(updater: object, httpExecutor: object): void {
  Object.assign(updater, { httpExecutor })
}
