import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  loadMode: 'ok',
  views: [] as unknown[],
  ipcOn: new Map(),
  ipcHandle: new Map()
}))

vi.mock('electron', () => {
  class FakeWebContents {
    destroyed = false
    listeners = new Map()
    loadURL = vi.fn(async () => {
      if (native.loadMode === 'hang') return new Promise(() => {})
      if (native.loadMode === 'fail') throw new Error('load-failed')
    })
    send = vi.fn()
    focus = vi.fn()
    setWindowOpenHandler = vi.fn()
    isDestroyed = (): boolean => this.destroyed
    close = (): void => { this.destroyed = true }
    on(event: string, listener: (...args: unknown[]) => void): this {
      const list = this.listeners.get(event) ?? []
      list.push(listener)
      this.listeners.set(event, list)
      return this
    }
    off(event: string, listener: (...args: unknown[]) => void): this {
      this.listeners.set(event, (this.listeners.get(event) ?? []).filter((item: unknown) => item !== listener))
      return this
    }
    removeAllListeners(): this {
      this.listeners.clear()
      return this
    }
  }
  class FakeWebContentsView {
    webContents = new FakeWebContents()
    setBackgroundColor = vi.fn()
    setBounds = vi.fn()
    constructor(options: unknown) {
      native.views.push({ options, contents: this.webContents })
    }
  }
  return {
    WebContentsView: FakeWebContentsView,
    BrowserWindow: class {},
    ipcMain: {
      on: (channel: string, listener: (event: { sender: unknown }) => void) => {
        const listeners = native.ipcOn.get(channel) ?? new Set()
        listeners.add(listener)
        native.ipcOn.set(channel, listeners)
      },
      off: (channel: string, listener: (event: { sender: unknown }) => void) => {
        native.ipcOn.get(channel)?.delete(listener)
      },
      handle: (channel: string, handler: (event: { sender: unknown }) => unknown) => {
        native.ipcHandle.set(channel, handler)
      },
      removeHandler: (channel: string) => { native.ipcHandle.delete(channel) }
    }
  }
})

vi.mock('../../src/main/update/update-manager', () => ({
  publishUpdateStatus: vi.fn(),
  trustUpdateContents: () => () => {},
  watchUpdateStatus: () => () => {}
}))

interface DialogViewFixture {
  options: { webPreferences?: { additionalArguments?: string[] } }
  contents: {
    loadURL: {
      mockImplementation: (fn: () => Promise<unknown>) => void
      mockRejectedValue: (error: Error) => void
    }
    send: {
      mockClear: () => void
      mock: { calls: unknown[][] }
    } & ((...args: unknown[]) => void)
  }
}

function latestView(): DialogViewFixture {
  const view = native.views[0] as DialogViewFixture | undefined
  if (view === undefined) throw new Error('missing dialog view')
  return view
}

function emitReady(contents: unknown): void {
  for (const listener of native.ipcOn.get('desktop:dialog-ready') ?? []) listener({ sender: contents })
}

function emitDismissed(contents: unknown): void {
  for (const listener of native.ipcOn.get('desktop:dialog-dismissed') ?? []) listener({ sender: contents })
}

function createWindow() {
  return Object.assign(new EventEmitter(), {
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    getContentSize: () => [1100, 720] as [number, number],
    isDestroyed: () => false,
    isFullScreen: () => false
  })
}

describe('desktop dialog view lifecycle', () => {
  let root = ''
  let pagePath = ''
  let preloadPath = ''

  beforeEach(async () => {
    vi.resetModules()
    native.loadMode = 'ok'
    native.views.length = 0
    native.ipcOn.clear()
    native.ipcHandle.clear()
    root = await mkdtemp(join(tmpdir(), 'dsh-desktop-dialog-'))
    pagePath = join(root, 'desktop-dialog.html')
    preloadPath = join(root, 'desktop-dialog.cjs')
    await writeFile(pagePath, '<html></html>')
    await writeFile(preloadPath, 'module.exports = {}')
  })

  afterEach(async () => {
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  })

  async function createDialog() {
    const { DesktopDialogView } = await import('../../src/main/shell/desktop-dialog-view')
    const window = createWindow()
    const dialog = new DesktopDialogView(window as never, {
      pagePath,
      preloadPath,
      productName: 'BISHENG Dev',
      noticeReady: () => false
    })
    return { dialog, window }
  }

  function emitOpenUpdateDialog(sender: unknown): void {
    for (const listener of native.ipcOn.get('desktop:open-update-dialog') ?? []) listener({ sender })
  }

  it('passes the product name into the dialog preload arguments', async () => {
    const { dialog, window } = await createDialog()
    const shown = dialog.showAbout({ desktopVersion: '1.0.0', locale: 'zh' })
    await vi.waitFor(() => expect(native.views).toHaveLength(1))
    const view = latestView()
    expect(view.options).toEqual(expect.objectContaining({
      webPreferences: expect.objectContaining({
        additionalArguments: ['--dsh-product-name=BISHENG%20Dev']
      })
    }))
    emitReady(view.contents)
    await shown
    expect(dialog.isOpen()).toBe(true)
    expect(window.contentView.addChildView).toHaveBeenCalledOnce()
    dialog.dispose()
  })

  it('times out a hung page load and detaches the view', async () => {
    native.loadMode = 'hang'
    vi.useFakeTimers()
    const { dialog, window } = await createDialog()
    const shown = dialog.showUpdate()
    await Promise.resolve()
    await Promise.resolve()
    expect(native.views).toHaveLength(1)
    const timedOut = expect(shown).rejects.toThrow('desktop-dialog-ready-timeout')
    await vi.advanceTimersByTimeAsync(8_000)
    await timedOut
    expect(dialog.isOpen()).toBe(false)
    expect(window.contentView.addChildView).not.toHaveBeenCalled()
    dialog.dispose()
  })

  it('cleans up the ready waiter when the page fails to load', async () => {
    native.loadMode = 'fail'
    const { dialog } = await createDialog()
    await expect(dialog.showAbout({ desktopVersion: '1.0.0', locale: 'en' })).rejects.toThrow('load-failed')
    expect(dialog.isOpen()).toBe(false)
    dialog.dispose()
  })

  it('detaches after dialog-dismissed and ignores a repeated dismiss', async () => {
    const { dialog, window } = await createDialog()
    const shown = dialog.showUpdate()
    await vi.waitFor(() => expect(native.views).toHaveLength(1))
    const view = latestView()
    emitReady(view.contents)
    await shown
    expect(dialog.isOpen()).toBe(true)
    emitDismissed(view.contents)
    expect(dialog.isOpen()).toBe(false)
    expect(window.contentView.removeChildView).toHaveBeenCalledOnce()
    emitDismissed(view.contents)
    expect(window.contentView.removeChildView).toHaveBeenCalledOnce()
    dialog.dispose()
  })

  it('drops the previous open-update listener when the main window is rebuilt', async () => {
    const { bindMainWindowOpenUpdateDialog } = await import('../../src/main/shell/desktop-dialog-view')
    const firstContents = { id: 'first' }
    const secondContents = { id: 'second' }
    const firstWindow = { webContents: firstContents, isDestroyed: () => false }
    const secondWindow = { webContents: secondContents, isDestroyed: () => false }
    const openFirst = vi.fn()
    const openSecond = vi.fn()
    const stopFirst = bindMainWindowOpenUpdateDialog(firstWindow as never, openFirst)
    emitOpenUpdateDialog(firstContents)
    expect(openFirst).toHaveBeenCalledOnce()
    stopFirst()
    expect(native.ipcOn.get('desktop:open-update-dialog')?.size ?? 0).toBe(0)
    const stopSecond = bindMainWindowOpenUpdateDialog(secondWindow as never, openSecond)
    emitOpenUpdateDialog(firstContents)
    emitOpenUpdateDialog(secondContents)
    expect(openFirst).toHaveBeenCalledOnce()
    expect(openSecond).toHaveBeenCalledOnce()
    stopSecond()
    expect(native.ipcOn.get('desktop:open-update-dialog')?.size ?? 0).toBe(0)
  })

  it('does not reattach a reveal that dismiss cancelled while loading', async () => {
    const { dialog, window } = await createDialog()
    const pending = dialog.reveal()
    await vi.waitFor(() => expect(native.views).toHaveLength(1))
    dialog.dismiss()
    emitReady(latestView().contents)
    await pending
    expect(dialog.isOpen()).toBe(false)
    expect(window.contentView.addChildView).not.toHaveBeenCalled()
    dialog.dispose()
  })

  it('does not reattach an already ready reveal after dismiss', async () => {
    const { dialog, window } = await createDialog()
    const shown = dialog.showUpdate()
    await vi.waitFor(() => expect(native.views).toHaveLength(1))
    emitReady(latestView().contents)
    await shown
    emitDismissed(latestView().contents)
    expect(dialog.isOpen()).toBe(false)
    const pending = dialog.reveal()
    dialog.dismiss()
    await pending
    expect(dialog.isOpen()).toBe(false)
    expect(window.contentView.addChildView).toHaveBeenCalledOnce()
    dialog.dispose()
  })

  it('does not let a concurrent reveal cancel an in-flight About request', async () => {
    const { dialog } = await createDialog()
    const about = dialog.showAbout({ desktopVersion: '1.0.0', locale: 'en' })
    await vi.waitFor(() => expect(native.views).toHaveLength(1))
    const revealed = dialog.reveal()
    emitReady(latestView().contents)
    await about
    await revealed
    expect(dialog.isOpen()).toBe(true)
    expect(latestView().contents.send).toHaveBeenCalledWith('desktop:show-about', expect.objectContaining({ desktopVersion: '1.0.0' }))
    dialog.dispose()
  })

  it('notifies the dialog renderer when the shell dismisses an idle view', async () => {
    const { dialog } = await createDialog()
    const shown = dialog.showUpdate()
    await vi.waitFor(() => expect(native.views).toHaveLength(1))
    emitReady(latestView().contents)
    await shown
    latestView().contents.send.mockClear()
    emitDismissed(latestView().contents)
    expect(latestView().contents.send).not.toHaveBeenCalledWith('desktop:dialog-detached')
    dialog.dismiss()
    expect(latestView().contents.send).toHaveBeenCalledWith('desktop:dialog-detached')
    dialog.dispose()
  })

  it('ignores a late ready signal after dismiss and still allows the next show', async () => {
    const { dialog, window } = await createDialog()
    const first = dialog.showAbout({ desktopVersion: '1.0.0', locale: 'en' })
    await vi.waitFor(() => expect(native.views).toHaveLength(1))
    const firstView = latestView()
    dialog.dismiss()
    emitReady(firstView.contents)
    await first
    expect(dialog.isOpen()).toBe(false)
    expect(window.contentView.addChildView).not.toHaveBeenCalled()
    const second = dialog.showAbout({ desktopVersion: '1.0.0', locale: 'en' })
    await vi.waitFor(() => expect(native.views.length).toBeGreaterThan(0))
    emitReady(latestView().contents)
    await second
    expect(dialog.isOpen()).toBe(true)
    expect(window.contentView.addChildView).toHaveBeenCalledOnce()
    dialog.dispose()
  })
})
