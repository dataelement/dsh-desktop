import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { createMainWindowFromSource } from './main-window-factory-fixture'

it('registers the main window without replacing its navigation policy', async () => {
  const session = {}
  const webContents = { session, on: vi.fn(), setWindowOpenHandler: vi.fn() }
  const window = { webContents, on: vi.fn(), setMenuBarVisibility: vi.fn() }
  const installWindowPermissions = vi.fn()
  const track = vi.fn()
  const created = await createMainWindowFromSource(fileURLToPath(new URL('../../src/main/shell/app.ts', import.meta.url)), {
    BrowserWindow: class { constructor() { return window } },
    app: { getName: () => 'Permission test' },
    windowState: { getState: () => ({}), validateBounds: () => ({ width: 800, height: 600 }), track },
    MIN_WINDOW_WIDTH: 400, MIN_WINDOW_HEIGHT: 300,
    process: { platform: 'win32' }, nativeTheme: { shouldUseDarkColors: false },
    desktopWindowChrome: () => ({}), usesDesktopCaption: () => true,
    tracksApplicationZoom: () => true, installWindowPermissions
  })
  expect(created).toBe(window)
  expect(installWindowPermissions).toHaveBeenCalledExactlyOnceWith(session, webContents, true)
  expect(webContents.setWindowOpenHandler).toHaveBeenCalledTimes(1)
  expect(webContents.on.mock.calls.map(([event]) => event)).toContain('will-navigate')
  expect(webContents.on.mock.calls.map(([event]) => event)).not.toContain('will-attach-webview')
  expect(track).toHaveBeenCalledWith(window, expect.any(Object))
})
