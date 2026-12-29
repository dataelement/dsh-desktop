import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, WebContentsView, ipcMain, type IpcMainEvent, type WebContents } from 'electron'
import { getDesktopDialogBounds } from './desktop-dialog-bounds'
import { publishUpdateStatus, trustUpdateContents, watchUpdateStatus } from '../update/update-manager'

const READY_TIMEOUT_MS = 8_000
let noticeReadyOwner: DesktopDialogView | undefined

export interface DesktopDialogAboutInfo {
  desktopVersion: string
  harnessVersion?: string
  locale: string
}

export interface DesktopDialogViewOptions {
  pagePath: string
  preloadPath: string
  productName: string
  noticeReady: () => boolean
  onVisibility?: (open: boolean) => void
}

/**
 * Bind the notice-card request that opens the shell dialog. The returned
 * disposer must run when the owning window closes, otherwise a later window
 * would keep the previous listener and its closed-over window.
 */
export function bindMainWindowOpenUpdateDialog(
  window: BrowserWindow,
  openUpdate: () => void
): () => void {
  const handler = (event: IpcMainEvent): void => {
    if (window.isDestroyed() || event.sender !== window.webContents) return
    openUpdate()
  }
  ipcMain.on('desktop:open-update-dialog', handler)
  return () => {
    ipcMain.off('desktop:open-update-dialog', handler)
  }
}

/**
 * One shell-owned dialog view per window. Content refreshes do not restack it;
 * only a real show attaches the view above the current children.
 */
export class DesktopDialogView {
  private view: WebContentsView | undefined
  private attached = false
  private disposed = false
  private ready = false
  private loading: Promise<void> | undefined
  private revealPending = 0
  private generation = 0
  private stopTrust: (() => void) | undefined
  private stopWatch: (() => void) | undefined
  private readonly resizeHandler = (): void => this.resize()
  private readonly fullscreenHandler = (): void => this.resize()

  constructor(
    private readonly window: BrowserWindow,
    private readonly options: DesktopDialogViewOptions
  ) {
    this.window.on('resize', this.resizeHandler)
    this.window.on('maximize', this.resizeHandler)
    this.window.on('unmaximize', this.resizeHandler)
    this.window.on('enter-full-screen', this.fullscreenHandler)
    this.window.on('leave-full-screen', this.fullscreenHandler)
    ipcMain.on('desktop:dialog-ready', this.onReady)
    ipcMain.on('desktop:dialog-dismissed', this.onDismissed)
    ipcMain.on('desktop:dialog-reveal', this.onReveal)
    noticeReadyOwner = this
    ipcMain.handle('desktop:notice-ready', event => {
      if (noticeReadyOwner !== this || !this.isDialogSender(event.sender)) {
        throw new Error('dsh desktop: rejected dialog IPC from an unowned renderer')
      }
      return this.options.noticeReady()
    })
  }

  contents(): WebContents | undefined {
    const contents = this.view?.webContents
    return contents !== undefined && !contents.isDestroyed() ? contents : undefined
  }

  isOpen(): boolean {
    return this.attached
  }

  async showAbout(info: DesktopDialogAboutInfo): Promise<void> {
    const generation = ++this.generation
    await this.ensureReady()
    if (this.disposed || generation !== this.generation) return
    this.attach()
    this.contents()?.send('desktop:show-about', info)
  }

  async showUpdate(): Promise<void> {
    const generation = ++this.generation
    await this.ensureReady()
    if (this.disposed || generation !== this.generation) return
    this.attach()
    const contents = this.contents()
    if (contents === undefined) return
    publishUpdateStatus(contents)
    contents.send('desktop:dialog-present', { kind: 'update' })
  }

  async reveal(): Promise<void> {
    // Reveal is not a new presentation request, so it must not bump generation
    // and cancel an in-flight showAbout()/showUpdate().
    const generation = this.generation
    this.revealPending += 1
    try {
      await this.ensureReady()
      if (this.disposed || generation !== this.generation) return
      this.attach()
    } finally {
      this.revealPending -= 1
    }
  }

  dismiss(): void {
    this.cancelPendingPresentation()
    this.notifyDetached()
  }

  restack(): void {
    if (!this.attached || this.disposed || this.window.isDestroyed() || this.view === undefined) return
    this.window.contentView.removeChildView(this.view)
    this.window.contentView.addChildView(this.view)
    this.resize()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.generation += 1
    this.window.off('resize', this.resizeHandler)
    this.window.off('maximize', this.resizeHandler)
    this.window.off('unmaximize', this.resizeHandler)
    this.window.off('enter-full-screen', this.fullscreenHandler)
    this.window.off('leave-full-screen', this.fullscreenHandler)
    ipcMain.off('desktop:dialog-ready', this.onReady)
    ipcMain.off('desktop:dialog-dismissed', this.onDismissed)
    ipcMain.off('desktop:dialog-reveal', this.onReveal)
    if (noticeReadyOwner === this) {
      ipcMain.removeHandler('desktop:notice-ready')
      noticeReadyOwner = undefined
    }
    this.destroyView()
  }

  private readonly onReady = (event: IpcMainEvent): void => {
    if (!this.isDialogSender(event.sender)) return
    this.ready = true
  }

  private readonly onDismissed = (event: IpcMainEvent): void => {
    if (!this.isDialogSender(event.sender)) return
    // Renderer-initiated hide already updated local attach state. Do not echo
    // detached, or a later login-page status could no longer reveal the view.
    this.cancelPendingPresentation()
  }

  private cancelPendingPresentation(): void {
    // A late idle notice after detach must not cancel the next show.
    if (!this.attached && this.loading === undefined && this.revealPending === 0) return
    this.generation += 1
    this.detach()
  }

  private readonly onReveal = (event: IpcMainEvent): void => {
    if (!this.isDialogSender(event.sender)) return
    const generation = this.generation
    void this.reveal().catch((error: unknown) => {
      console.error('[desktop-dialog] unable to reveal dialog', error)
      if (generation === this.generation) this.dismiss()
    })
  }

  private notifyDetached(): void {
    const contents = this.contents()
    if (contents === undefined) return
    contents.send('desktop:dialog-detached')
  }

  private isDialogSender(sender: WebContents): boolean {
    return this.contents() === sender
  }

  private async ensureReady(): Promise<void> {
    if (this.disposed) throw new Error('desktop-dialog-disposed')
    if (this.ready && this.contents() !== undefined) return
    if (this.loading) {
      await this.loading
      if (this.ready && this.contents() !== undefined) return
    }
    this.loading = this.loadView()
    try {
      await this.loading
    } finally {
      this.loading = undefined
    }
  }

  private async loadView(): Promise<void> {
    this.destroyView()
    if (!existsSync(this.options.pagePath) || !existsSync(this.options.preloadPath)) {
      throw new Error('desktop-dialog-resource-missing')
    }
    const view = new WebContentsView({
      webPreferences: {
        preload: this.options.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        additionalArguments: [`--dsh-product-name=${encodeURIComponent(this.options.productName)}`]
      }
    })
    this.view = view
    view.setBackgroundColor('#00000000')
    const contents = view.webContents
    this.stopTrust = trustUpdateContents(contents)
    this.stopWatch = watchUpdateStatus(contents)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', event => { event.preventDefault() })
    contents.on('will-redirect', event => { event.preventDefault() })
    contents.on('render-process-gone', () => {
      if (this.view === view) this.destroyView()
    })
    let settleReady: { resolve: () => void, reject: (error: Error) => void } | undefined
    const ready = new Promise<void>((resolve, reject) => {
      settleReady = { resolve, reject }
    })
    const onReady = (event: IpcMainEvent): void => {
      if (event.sender !== contents) return
      settleReady?.resolve()
    }
    const onGone = (): void => {
      settleReady?.reject(new Error('desktop-dialog-renderer-gone'))
    }
    ipcMain.on('desktop:dialog-ready', onReady)
    contents.on('render-process-gone', onGone)
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('desktop-dialog-ready-timeout'))
      }, READY_TIMEOUT_MS)
    })
    const loaded = contents.loadURL(pathToFileURL(this.options.pagePath).href)
    try {
      await Promise.race([loaded.then(() => ready), timeout])
      this.ready = true
    } catch (error) {
      this.destroyView()
      throw error
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      ipcMain.off('desktop:dialog-ready', onReady)
      if (!contents.isDestroyed()) contents.off('render-process-gone', onGone)
      // A hung or failed load can settle after this waiter is abandoned.
      void loaded.catch(() => undefined)
      void ready.catch(() => undefined)
      void timeout.catch(() => undefined)
    }
  }

  private attach(): void {
    if (this.disposed || this.window.isDestroyed() || this.view === undefined) return
    if (!this.attached) {
      this.window.contentView.addChildView(this.view)
      this.attached = true
      this.options.onVisibility?.(true)
    }
    this.resize()
    this.contents()?.focus()
  }

  private detach(): void {
    if (!this.attached) return
    if (!this.window.isDestroyed() && this.view !== undefined) {
      this.window.contentView.removeChildView(this.view)
    }
    this.attached = false
    this.options.onVisibility?.(false)
  }

  private resize(): void {
    if (!this.attached || this.disposed || this.window.isDestroyed() || this.view === undefined) return
    const [width = 0, height = 0] = this.window.getContentSize()
    this.view.setBounds(getDesktopDialogBounds({
      width,
      height,
      platform: process.platform,
      fullscreen: this.window.isFullScreen()
    }))
  }

  private destroyView(): void {
    this.detach()
    this.ready = false
    this.stopTrust?.()
    this.stopWatch?.()
    this.stopTrust = undefined
    this.stopWatch = undefined
    const view = this.view
    this.view = undefined
    if (view === undefined) return
    try {
      const contents = view.webContents
      if (!contents.isDestroyed()) {
        contents.removeAllListeners()
        contents.close()
      }
    } catch {
      // The window may already have destroyed child views.
    }
  }
}
