import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_UPDATE_CONFIG } from '../src/main/update/update-config'

const mocks = vi.hoisted(() => ({
  root: '',
  config: vi.fn(), skipped: vi.fn(), catalog: vi.fn(), send: vi.fn(), policy: vi.fn(), netFetch: vi.fn(),
  handlers: new Map<string, (...args: any[]) => void>(),
  updater: { setFeedURL: vi.fn(), checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), quitAndInstall: vi.fn(), on: vi.fn(), autoDownload: false, allowDowngrade: false, allowPrerelease: false }
}))
vi.mock('../src/main/update/package-update-config', () => ({ readPackageUpdateConfig: mocks.config }))
vi.mock('../src/main/update/version-catalog', async importOriginal => ({ ...await importOriginal<object>(), fetchAvailableReleases: mocks.catalog }))
vi.mock('../src/main/update/skipped-version', async importOriginal => ({ ...await importOriginal<object>(), readSkippedVersion: mocks.skipped }))
vi.mock('../src/main/desktop-service', () => ({ checkDesktopUpdate: mocks.policy }))
vi.mock('electron-updater', () => ({ default: { autoUpdater: mocks.updater } }))
vi.mock('electron', () => ({
  app: { getAppPath: () => process.cwd(), isPackaged: true, getVersion: () => '0.8.0', getPath: () => mocks.root, isReady: () => true },
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: mocks.send } }] },
  powerMonitor: { on: vi.fn(), removeListener: vi.fn() },
  ipcMain: { handle: vi.fn() },
  net: { fetch: mocks.netFetch }
}))
vi.mock('../src/main/update/update-policy', async importOriginal => ({ ...await importOriginal<object>(), supportsAutoUpdates: () => true }))

let manager: typeof import('../src/main/update/update-manager')
beforeEach(async () => {
  vi.resetModules(); vi.clearAllMocks(); mocks.handlers.clear()
  mocks.root = await mkdtemp(join(tmpdir(), 'dsh-install-ready-'))
  mocks.updater.on.mockImplementation((event, callback) => { mocks.handlers.set(event, callback) })
  mocks.config.mockReturnValue(DEFAULT_UPDATE_CONFIG)
  mocks.skipped.mockReturnValue(undefined)
  mocks.policy.mockResolvedValue({ updateAvailable: true, version: '0.9.0', feedUrl: 'https://dshdesktop.com/updates/archive/0.9.0/' })
  mocks.updater.checkForUpdates.mockImplementation(async () => {
    mocks.handlers.get('update-available')!({ version: '0.9.0' })
    return { updateInfo: { version: '0.9.0' } }
  })
  mocks.updater.downloadUpdate.mockImplementation(async () => {
    mocks.handlers.get('update-downloaded')!({ version: '0.9.0' })
    return []
  })
  manager = await import('../src/main/update/update-manager')
})
afterEach(async () => {
  manager.stopUpdateManager()
  await rm(mocks.root, { recursive: true, force: true })
})

it('lets a manual check finish after initializeUpdateManager without starting automatic checks', async () => {
  manager.initializeUpdateManager()
  expect(manager.isUpdateCheckReady()).toBe(true)
  expect(manager.isUpdateInstallReady()).toBe(false)
  await manager.checkForUpdates(true)
  expect(manager.getUpdateStatus().phase).toBe('available')
  expect(mocks.updater.checkForUpdates).toHaveBeenCalled()
})

it('refuses install before callbacks are ready and leaves the downloaded state unchanged', async () => {
  manager.initializeUpdateManager()
  await manager.checkForUpdates(true)
  await manager.downloadAvailableUpdate()
  expect(manager.getUpdateStatus().phase).toBe('downloaded')
  await manager.installDownloadedUpdate()
  expect(manager.getUpdateStatus().phase).toBe('downloaded')
  expect(mocks.updater.quitAndInstall).not.toHaveBeenCalled()
})

it('allows install after the install lifecycle is registered', async () => {
  manager.initializeUpdateManager()
  manager.registerUpdateInstallLifecycle({ prepareToInstall: async () => {}, installFailed: async () => {} })
  expect(manager.isUpdateInstallReady()).toBe(true)
  await manager.checkForUpdates(true)
  await manager.downloadAvailableUpdate()
  await manager.installDownloadedUpdate()
  expect(mocks.updater.quitAndInstall).toHaveBeenCalledWith(false, true)
})

it('publishes installReady after the install lifecycle is registered', () => {
  manager.initializeUpdateManager()
  mocks.send.mockClear()
  manager.registerUpdateInstallLifecycle({ prepareToInstall: async () => {}, installFailed: async () => {} })
  expect(mocks.send).toHaveBeenCalledWith('updates:status-changed', expect.objectContaining({ installReady: true }))
})

it('does not start automatic checks until startAutomaticUpdateChecks', async () => {
  vi.useFakeTimers()
  try {
    manager.startUpdateManager({ prepareToInstall: async () => {}, canCheckAutomatically: () => true })
    expect(manager.isUpdateInstallReady()).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.updater.checkForUpdates).not.toHaveBeenCalled()
    manager.startAutomaticUpdateChecks(() => true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(mocks.updater.checkForUpdates).toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
