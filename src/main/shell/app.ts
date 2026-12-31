import { requireDesktopPlatform } from '../../shared/desktop-platform'
import type { PluginStartupFailure } from '../../shared/plugin-startup-failure'
import { attachDesktopProductWindow, readDesktopProductMobileExtension, disposeDesktopProduct, readDesktopProductEnvironment, startDesktopProduct } from './product-runtime'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, powerMonitor, protocol, session, shell, Tray, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron'
import { DesktopStorageManager } from '../profile/desktop-storage'
import { prepareDesktopProfileForHost } from './profile-startup'
import { ShellProfileMaintenance } from './profile-maintenance'
import { FATAL_REPORT_NAME, recordFatalFailure, redactFatalText } from '../recovery/fatal-entry'
import { restoreLegacyModelLists } from '../profile/legacy-model-list'
import { migrateWebProfile } from '../profile/profile-rename'
import { backupStorageBeforeUpgrade } from '../profile/storage-upgrade-backup'
import { discardStaleStorageDowngradeSnapshots, inspectStorageDowngrade, prepareStorageDowngrade, recoverInterruptedStorageDowngrade, undoStorageDowngrade } from '../profile/storage-downgrade'
import { compareVersions } from '../update/version-catalog'
import { migrateLegacyAgentPresets, rewriteSessionModePresets } from '../profile/legacy-preset-migration'
import { installationDirectoryEnvironment } from './installation-directory'
import { desktopDiagnostics, initializeDesktopService } from '../desktop-service'
import { emptyGpuExitContext, type GpuExitContext } from '../gpu-fallback'
import { appBundlePathFromExecutable, quarantineAppBundleLaunchAgents } from '../desktop-service/launch-agent-audit'
import { DESKTOP_SCHEME, installDesktopProtocol } from '../desktop-protocol'
import { normalRelaunchArguments, relaunchArguments, shouldStartInSafeMode } from '../safe-mode'
import { RepairDrafts } from '../repair-drafts'
import { RepairAgentService } from '../repair-agent'
import { RepairSessionStore } from '../recovery/repair-agent-sessions'
import { LanMobileBridge } from '../mobile/lan-mobile-bridge'
import { createFilePairingPinStore, pairingPinStorePath } from '../mobile/pairing-pin-store'
import { ensureSafeModeProfile, SAFE_MODE_PROFILE } from '../recovery/safe-mode-profile'
import { checkForUpdates, getUpdateStatus, initializeUpdateManager, publishUpdateStatus, registerUpdateHandlers, startAutomaticUpdateChecks, startUpdateManager, trustUpdateContents } from '../update/update-manager'
import { bindMainWindowOpenUpdateDialog, DesktopDialogView } from './desktop-dialog-view'
import { aboutDetail, bundledHarnessVersion } from '../version-info'
import {
  resolveHarnessLocale,
  type HarnessLocale
} from '../application-locale'
import { defaultWebHome, type WebHomePreview } from '../profile/web-home-import'
import { skipBlockingWindowsDevHmr } from '../development-environment'
import { resolveDesktopIdentity } from './product-identity'
import { loadDesktopProductEntry } from './product-entry'
import { desktopBrandLogoPaths } from './brand-logo'
import { workspaceDirectoryPrompt } from './directory-picker'
import { clearNativeLocaleAttempt, confirmNativeLocaleRestart, NativeDirectoryPicker, nativeLocaleRelaunchArguments, shouldCalibrateNativeLocale } from './native-locale'
import { nativeLocaleMessages } from './native-locale-messages'
import { savedDesktopLocaleValue } from './desktop-locale-preference'
import { inheritMissingDesktopTheme, savedDesktopThemePreference } from './desktop-theme-preference'
import { desktopLocale as matchDesktopLocale, desktopLanguageState, effectiveNativeLocale, legacyLocale } from '../../shared/desktop-locale'
import { updateText } from '../../shared/desktop-update-messages'
import { desktopDailyText } from '../../shared/desktop-daily-messages'
import { desktopMenuMessages } from './menu-messages'
import { usesDesktopCaption, type DesktopMenuCommand } from '../../shared/desktop-menu'
import { parseWindowsMenuRequest, windowsMenuTemplate } from '../windows-menu'
import { applyMacosWindowBackdrop } from '../macos-window-backdrop'
import { desktopWindowChrome, windowsChromeBackground, windowsTitleBarOverlay } from './window-chrome'
import { buildWebImportViewModel } from '../web-import-view'
import { DesktopBackendController } from './backend/backend-controller'
import { DesktopBootSession, retainDesktopBoot } from './backend/boot-session'
import { DesktopHostFatalError, DesktopHostProcess } from './backend/host-process'
import { createCrashUpload } from './crash-upload'
import { HarnessLog } from './harness-log'
import { continueAfterHostStartup, createHostFailureIntake } from './host-failure-intake'
import { readDesktopLoginShellEnvironment, resolveDesktopLoginShellConfig } from './backend/login-shell-environment'
import { attachDesktopStorage } from './desktop-storage-bridge'
import { ENTERPRISE_URL, aboutUsesPage, buildDarwinDesktopMenu, buildWindowsApplicationMenu, externalUrlToOpen, insertFileMenu, shortcutFileMenuLabels } from './enterprise-menu'
import { installDesktopShortcuts, type DesktopShortcutController } from './keyboard'
import { installDesktopFileDrag } from './file-drag'
import { runQuitSteps } from './quit-steps'
import { DesktopQuitConfirmation } from './quit-confirmation'
import { SidebarBrowserGuests } from '../sidebar-browser'
import { SIDEBAR_BROWSER_IPC } from '../../shared/sidebar-browser'
import { officeLaunchPaths, resolvePrimaryRuntime } from './office-launch'
import { isSplashPageUrl } from './splash-page'
import { HarnessRestartSessions, resumeHarnessRestart, runHarnessRestart, type HarnessRestartSteps } from './harness-restart'
import { isWebImportPageUrl, offerWebHomeImport, readWebImportAction, type WebImportChoice } from './web-import-offer'
import { resolveDesktopPaths } from './paths'
import { writeDesktopProductPatch } from './product-patch'
import {
  desktopMobilePort,
  hostSessionCookie,
  loopbackHarnessOrigin,
  mobileOpenFailure,
  SAFE_MODE_RENDERER_FLAG
} from './mobile-pairing'
import { presentMobilePairing } from './mobile-window'
import { DESKTOP_PROFILE } from './safe-mode-page'
import { isStartupRecoveryPageUrl, loadStartupRecoveryPlan, readStartupRecoveryNavigation, recordStartupRepairRound } from './startup-recovery'
import { readWebBootFailure } from './plugin-failure-identify'
import { createPluginRecoveryController } from './plugin-recovery-controller'
import { pluginRetryMessages } from './plugin-retry-messages'
import { isThirdPartyPackageName } from '../recovery/plugin-recovery'
import { runStartupRecovery } from './startup-recovery-session'
import { createStartupRecoveryGate, presentWebBootFailure } from './startup-recovery-gate'
import { OperationJournal } from './operation-journal'
import { pluginOperationDirectory } from './plugin-operations'
import { pruneCrashReports, RendererConsoleTail, writeCrashReport, type CrashReportSource } from './crash-report'
import { runOperationReportJob, type OperationReportJobResult } from './operation-report-job'
import { evaluatePluginMarketCompatibility, type PluginHealthReport } from '../recovery/plugin-market-check'
import { listInstalledProfilePlugins } from '../recovery/plugin-recovery'
import { upgradePluginToGeneration } from '../profile/plugin-upgrade'
import {
  cleanupVerifiedRemovalBackup,
  resolvePluginRemovalBackup,
  restorePluginRemovalBackup,
  snapshotPluginRemovalLedger
} from '../profile/plugin-removal'
import { electronNodeExecutable } from './backend/electron-node-executable'
import { installedPluginVersion, pluginPnpmRunnerPath, pnpmEntryPath, upgradeTargets } from './plugin-maintenance'
import { applyRepairNavigation, safeModeRepairPrompt, sidebarRepairPrompt } from './repair-session'
import { runSafeModeManager } from './safe-mode-manager'
import { DESKTOP_IPC, PLATFORM_IPC, SCHEME, assertDesktopSender } from './window/ipc'
import { DesktopPlatformView, platformBounds } from './window/platform-view'
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, WindowStateManager } from './window/window-state'
import { dispatchAppDocument, removeLegacyHostCookies } from './window/web-document'
import { LOOPBACK_SOCKET_FILTER, loopbackSocketHeaderPatch } from './window/loopback-socket-headers'
import { desktopFileUrl } from '../desktop-navigation'
import {
  applyPersistedGpuFallback,
  attachBackgroundClose,
  attachMainWindowRecovery,
  DesktopStability,
  handleDesktopHostFailure,
  type PageRecovery
} from './stability-session'
import { installStdioErrorGuard } from './stdio-error-guard'

installStdioErrorGuard()

protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
    codeCache: true
  }
}, {
  scheme: DESKTOP_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
    codeCache: true
  }
}])

let cachedDesktopPackageMetadata: { value: unknown } | undefined

function readDesktopPackageMetadata(): unknown {
  if (cachedDesktopPackageMetadata !== undefined) return cachedDesktopPackageMetadata.value
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8'))
    cachedDesktopPackageMetadata = { value: parsed }
    return parsed
  } catch (error) {
    // Identity must never silently fall back to a different data directory.
    throw new Error('Unable to read Desktop product identity metadata.', { cause: error })
  }
}

function desktopDevelopmentBuild(metadata: unknown = readDesktopPackageMetadata()): boolean {
  if (!app.isPackaged) return true
  return typeof metadata === 'object' && metadata !== null && (metadata as Record<string, unknown>).dshDesktopChannel === 'development'
}

// False until userData points at the configured identity. Fatal handling must not
// write recovery or crash records while paths still resolve to Electron defaults.
let desktopIdentityConfigured = false

function configureDesktopIdentity(): void {
  const identity = resolveDesktopIdentity(readDesktopPackageMetadata(), app.isPackaged, app.getPath('appData'))
  app.setName(identity.name)
  app.setPath('userData', identity.userData)
  desktopIdentityConfigured = true
}

// The lock owner must answer later launches from the moment it holds the lock;
// the real handler replaces this once the main window controller exists.
let focusExistingInstance: () => void = () => {}

// Attach before app.whenReady so a main-process exception during startup is queued.
// Every packaged build reports, including dshDesktopChannel=development. Unpackaged dev does not.
let readGpuExitContext: () => GpuExitContext = () => emptyGpuExitContext()
let reportStartupFailure: (error: unknown) => void = () => {}

let quitting = false
let skipQuitConfirmation = false
let sessionEnding = false
let pageRecovery: PageRecovery | undefined
let windowState: WindowStateManager | undefined
let windowsTray: Tray | undefined
let backendReady = false
let recoveryReceiver: ((url: string) => void) | undefined
const rendererConsole = new RendererConsoleTail()
let activeOperationJournal: OperationJournal | undefined
let operationReportJob: Promise<OperationReportJobResult> | undefined
let operationReportAbort: AbortController | undefined
let operationReportsStopping = false

function harnessHome(): string {
  return join(app.getPath('userData'), 'harness')
}

async function reportFatal(error: unknown, source: CrashReportSource = 'host'): Promise<void> {
  const message = redactFatalText(error instanceof Error && error.message.length > 0 ? error.message : 'Desktop host failed')
  console.error(error)
  let saved = false
  let crashPath: string | undefined
  if (desktopIdentityConfigured) {
    try {
      await recordFatalFailure(harnessHome(), error)
      saved = true
    } catch (failure) {
      console.error(failure)
    }
    crashPath = await persistCrashReport(error, source)
  }
  const parent = BrowserWindow.getFocusedWindow() ?? undefined
  const chinese = app.getLocale().toLowerCase().startsWith('zh')
  const crashNote = crashPath === undefined ? '' : `\n${chinese ? '崩溃记录：' : 'Crash log: '}${crashPath}`
  const detail = (saved ? 'The desktop host stopped. A recovery report was saved.' : 'The desktop host stopped.') + crashNote
  // Safe Mode cannot repair an unresolved identity, so offer Close only.
  const alreadySafe = !desktopIdentityConfigured || process.env.DSH_DESKTOP_SAFE_MODE === '1' || shouldStartInSafeMode(process.argv)
  const box = {
    type: 'error' as const,
    message,
    detail,
    buttons: alreadySafe
      ? [chinese ? '关闭' : 'Close']
      : [chinese ? '以安全模式重启' : 'Restart as Safe Mode', chinese ? '关闭' : 'Close'],
    defaultId: 0,
    cancelId: alreadySafe ? 0 : 1,
    noLink: true
  }
  const result = await (parent === undefined ? dialog.showMessageBox(box) : dialog.showMessageBox(parent, box)).catch((failure: unknown) => {
    console.error(failure)
    return undefined
  })
  if (!alreadySafe && result?.response === 0) restartInSafeMode()
}

async function persistCrashReport(error: unknown, source: CrashReportSource): Promise<string | undefined> {
  let directory: string
  try {
    directory = app.getPath('logs')
  } catch (failure) {
    console.error(failure)
    return undefined
  }
  const planned = !quitting && !operationReportsStopping
  const path = await writeCrashReport(directory, {
    operationHistoryPlanned: planned,
    source,
    phase: backendReady ? 'running' : 'startup',
    error,
    ...(error instanceof DesktopHostFatalError && error.diagnostic !== undefined ? { hostDiagnostic: error.diagnostic } : {}),
    rendererConsole: rendererConsole.snapshot(),
    app: {
      name: app.name,
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron ?? '',
      node: process.versions.node,
      locale: app.getLocale()
    },
    time: new Date()
  })
  if (path !== undefined && planned && operationReportJob === undefined) {
    operationReportAbort = new AbortController()
    operationReportJob = runOperationReportJob({
      reportPath: path,
      directory: pluginOperationDirectory(app.getPath('userData')),
      limits: { bytes: 64 * 1024, recordBytes: 4096, records: 100, outputBytes: 64 * 1024 },
      journal: activeOperationJournal?.status() ?? null
    }, { timeoutMs: 500, cancellationGraceMs: 100 }, operationReportAbort.signal)
    void operationReportJob.finally(() => {
      operationReportJob = undefined
      operationReportAbort = undefined
    })
  }
  return path
}

function stopOperationReports(): Promise<void> {
  operationReportsStopping = true
  operationReportAbort?.abort()
  const job = operationReportJob
  if (job === undefined) return Promise.resolve()
  return new Promise(resolve => {
    const timer = setTimeout(() => { resolve() }, 500)
    void job.finally(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

function officeEnvironment(primaryRuntime: string): Record<string, string> {
  const office = officeLaunchPaths(primaryRuntime)
  if (office === undefined) return {}
  return {
    DSH_DESKTOP_OFFICE_RESOURCES: office.resources,
    DSH_DESKTOP_OFFICE_CLI: office.cli
  }
}

function restartInSafeMode(): void {
  skipQuitConfirmation = true
  app.relaunch({ args: relaunchArguments(clearNativeLocaleAttempt(process.argv)) })
  app.quit()
}

function exitSafeMode(): void {
  skipQuitConfirmation = true
  delete process.env.DSH_DESKTOP_SAFE_MODE
  app.relaunch({ args: normalRelaunchArguments(clearNativeLocaleAttempt(process.argv)) })
  app.quit()
}

function packagedPagePath(name: string): string {
  if (app.isPackaged) return join(process.resourcesPath, name)
  const fromApp = join(app.getAppPath(), 'build', name)
  if (existsSync(fromApp)) return fromApp
  return fileURLToPath(new URL(`../../build/${name}`, import.meta.url))
}

/** Chromium stores zoom per host. Only the application document should be saved or restored. */
function tracksApplicationZoom(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === `${SCHEME}:` && parsed.hostname === 'app'
  } catch {
    return false
  }
}

function createWindow(
  preload: string,
  importPage: string,
  splashPage: string,
  extraArguments: readonly string[]
): BrowserWindow {
  windowState ??= new WindowStateManager(app.getPath('userData'))
  const initialBounds = windowState.validateBounds(windowState.getState())
  const window = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    ...(initialBounds.x !== undefined ? { x: initialBounds.x } : {}),
    ...(initialBounds.y !== undefined ? { y: initialBounds.y } : {}),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    title: app.getName(),
    ...desktopWindowChrome(process.platform, nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      devTools: true,
      webviewTag: true,
      additionalArguments: [...extraArguments, `--dsh-product-name=${encodeURIComponent(app.getName())}`]
    }
  })
  if (process.platform === 'darwin') {
    const notifyFullscreen = (): void => {
      window.webContents.send(DESKTOP_IPC.windowFullscreen, window.isFullScreen())
    }
    window.on('enter-full-screen', notifyFullscreen)
    window.on('leave-full-screen', notifyFullscreen)
    window.webContents.on('did-finish-load', notifyFullscreen)
    // Hidden windows cannot show sidebar vibrancy; remember the palette for restore.
    const applyBackdrop = (): void => { applyMacosWindowBackdrop(window) }
    applyMacosWindowBackdrop(window, nativeTheme.shouldUseDarkColors)
    window.on('minimize', applyBackdrop)
    window.on('hide', applyBackdrop)
    window.on('restore', applyBackdrop)
    window.on('show', applyBackdrop)
  }
  window.on('page-title-updated', event => {
    event.preventDefault()
    window.setTitle(app.getName())
  })
  if (usesDesktopCaption(process.platform)) window.setMenuBarVisibility(false)
  window.webContents.on('console-message', details => {
    if (details.level !== 'error') return
    rendererConsole.push(`${details.sourceId}:${String(details.lineNumber)} ${details.message}`)
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    const external = externalUrlToOpen(url)
    if (external !== undefined) void shell.openExternal(external).catch((error: unknown) => { console.error(error) })
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (readStartupRecoveryNavigation(url) !== undefined) {
      event.preventDefault()
      recoveryReceiver?.(url)
      return
    }
    if (isStartupRecoveryPageUrl(url) || isWebImportPageUrl(url, importPage) || isSplashPageUrl(url, splashPage)) return
    let destination: URL
    try {
      destination = new URL(url)
    } catch {
      event.preventDefault()
      return
    }
    let current: URL | undefined
    try {
      current = new URL(window.webContents.getURL())
    } catch {
      current = undefined
    }
    if (destination.protocol !== `${SCHEME}:` && !(current !== undefined && destination.protocol === 'http:' && destination.origin === current.origin)) {
      event.preventDefault()
      const external = externalUrlToOpen(url)
      if (external !== undefined) void shell.openExternal(external).catch((error: unknown) => { console.error(error) })
    }
  })
  windowState.track(window, { tracksZoom: tracksApplicationZoom })
  return window
}

let desktopDialog: DesktopDialogView | undefined

async function presentAbout(window: BrowserWindow, locale: HarnessLocale): Promise<void> {
  if (window.isDestroyed()) return
  const desktopVersion = app.getVersion()
  const harnessVersion = bundledHarnessVersion(app.getAppPath())
  const info = { desktopVersion, harnessVersion, locale }
  if (desktopDialog !== undefined) {
    try {
      await desktopDialog.showAbout(info)
      return
    } catch (error) {
      console.error('[desktop-dialog] unable to present About', error)
      desktopDialog.dismiss()
    }
  }
  if (window.isDestroyed()) return
  const result = await dialog.showMessageBox(window, {
    type: 'info',
    title: app.name,
    message: updateText(locale, 'about', { app: app.getName() }),
    detail: aboutDetail(desktopVersion, harnessVersion, locale, app.getName()),
    buttons: [updateText(locale, 'checkForUpdates'), updateText(locale, 'close')],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  })
  if (result.response === 0) await presentUpdateCheck(window, locale)
}

async function presentUpdateCheck(window: BrowserWindow, locale: HarnessLocale): Promise<void> {
  if (window.isDestroyed()) return
  if (desktopDialog !== undefined) {
    for (;;) {
      if (window.isDestroyed()) return
      try {
        await desktopDialog.showUpdate()
        break
      } catch (error) {
        console.error('[desktop-dialog] unable to present update check', error)
        desktopDialog.dismiss()
        if (window.isDestroyed()) return
        const result = await dialog.showMessageBox(window, {
          type: 'error',
          message: updateText(locale, 'updateDialogUnavailable'),
          buttons: [updateText(locale, 'retry'), updateText(locale, 'close')],
          defaultId: 0,
          cancelId: 1,
          noLink: true
        })
        if (result.response !== 0) return
      }
    }
  }
  if (window.isDestroyed()) return
  await checkForUpdates(true)
  if (!window.isDestroyed() && desktopDialog?.isOpen() === true) publishUpdateStatus(window.webContents)
}

async function showSplash(window: BrowserWindow, pagePath: string): Promise<void> {
  if (window.isDestroyed()) return
  if (!isSplashPageUrl(window.webContents.getURL(), pagePath) && !await loadDesktopPage(window, desktopFileUrl(pagePath, { productName: app.getName() }))) return
  if (window.isDestroyed()) return
  windowState?.restoreMaximized(window)
  window.show()
}

async function loadDesktopPage(window: BrowserWindow, url: string): Promise<boolean> {
  windowState?.captureApplicationZoom()
  try {
    if (pageRecovery === undefined) {
      if (url.startsWith(`${SCHEME}://`)) {
        console.error(`[desktop] application navigation unavailable before recovery attachment: ${url}`)
        return false
      }
      await window.loadURL(url)
      return !window.isDestroyed()
    }
    return await pageRecovery.navigate(url)
  } catch (error: unknown) {
    console.error(error)
    return false
  }
}

function askWebImport(
  window: BrowserWindow,
  pagePath: string,
  preview: WebHomePreview,
  notice?: string
): Promise<WebImportChoice | undefined> {
  const state = buildWebImportViewModel({
    locale: app.getLocale().toLowerCase().startsWith('zh') ? 'zh' : 'en',
    productName: app.getName(),
    preview,
    notice
  })
  let finish: (choice: WebImportChoice | undefined) => void = () => undefined
  const choice = new Promise<WebImportChoice | undefined>(resolve => {
    finish = value => {
      finish = () => undefined
      resolve(value)
    }
  })
  const onClosed = (): void => finish(undefined)
  window.once('closed', onClosed)
  ipcMain.removeHandler(DESKTOP_IPC.webImportAction)
  ipcMain.handle(DESKTOP_IPC.webImportAction, (event, action: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return { ok: false }
    if (!isWebImportPageUrl(event.sender.getURL(), pagePath)) return { ok: false }
    const parsed = readWebImportAction(action)
    if (parsed === undefined) return { ok: false }
    finish(parsed)
    return { ok: true }
  })
  return loadDesktopPage(window, desktopFileUrl(pagePath, {
    state: JSON.stringify(state),
    theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  })).then(loaded => {
    if (!loaded) {
      finish(undefined)
      return choice
    }
    window.show()
    return choice
  }).finally(() => {
    window.removeListener('closed', onClosed)
  })
}

/** Desktop language for the menu: the live choice, then the saved profile, then the machine language. */
async function savedDesktopMenuLocale(
  dshHome: string,
  safeMode: boolean,
  reported: string | undefined
): Promise<HarnessLocale> {
  if (reported !== undefined) return matchDesktopLocale(reported) ?? 'en'
  const preference = await savedDesktopLocaleValue(dshHome, safeMode ? SAFE_MODE_PROFILE : 'desktop').catch(error => {
    console.warn('[desktop-locale] unable to read saved language', error)
    return undefined
  })
  // Unknown explicit languages use English copy, not an older saved choice.
  if (typeof preference === 'string' && preference.trim() !== '' && preference !== 'auto') {
    return matchDesktopLocale(preference) ?? 'en'
  }
  return resolveHarnessLocale(undefined, app.getPreferredSystemLanguages())
}

async function main(): Promise<void> {
  const adapter = requireDesktopPlatform(process.platform)
  const platform = adapter.platform
  try {
    configureDesktopIdentity()
    app.setAppLogsPath()
    applyPersistedGpuFallback(app.getPath('userData'), app.commandLine, () => { app.disableHardwareAcceleration() })
    if (!app.requestSingleInstanceLock()) {
      app.quit()
      return
    }
    app.on('second-instance', () => { focusExistingInstance() })
    if (app.isPackaged) {
      initializeDesktopService({ getExitContext: () => readGpuExitContext() })
    }
  } catch (error: unknown) {
    await app.whenReady()
    await reportFatal(error, 'main')
    app.exit(1)
    return
  }
  const safeMode = process.env.DSH_DESKTOP_SAFE_MODE === '1' || shouldStartInSafeMode(process.argv)
  const harnessLog = new HarnessLog(join(app.getPath('logs'), 'harness.log'))
  const crashUpload = createCrashUpload({
    diagnostics: () => desktopDiagnostics,
    flushLog: () => harnessLog.flush(),
    pluginNames: async failure => (await recovery.identify(failure)).plugins.filter(isThirdPartyPackageName),
    preserveFailureLog: diagnostic => {
      harnessLog.finishProcessOutput()
      if (diagnostic.length > 0) harnessLog.noteHostDiagnostic(diagnostic)
    }
  })
  reportStartupFailure = error => { crashUpload.startupFailed(error) }
  try {
    await loadDesktopProductEntry(readDesktopPackageMetadata(), app.getAppPath(), safeMode)
  } catch (error: unknown) {
    reportStartupFailure(error)
    await app.whenReady()
    await reportFatal(error, 'main')
    app.exit(1)
    return
  }
  await app.whenReady()
  // Cocoa has already consumed its argument domain. A saved choice therefore
  // needs one fresh process on a Dock/Finder launch, not a late --lang switch.
  const nativeLocaleValue = app.getLocale()
  const nativeLocale = matchDesktopLocale(nativeLocaleValue)
  if (process.platform === 'darwin') {
    try {
      // Use Electron's resolved locale, not merely the Cocoa preference array.
      const preference = effectiveNativeLocale(
        await savedDesktopLocaleValue(harnessHome(), safeMode ? SAFE_MODE_PROFILE : 'desktop'),
        app.getPreferredSystemLanguages()
      )
      if (shouldCalibrateNativeLocale({ platform: process.platform, preference, actual: nativeLocaleValue, argv: process.argv }) && preference !== undefined) {
        app.relaunch({ args: nativeLocaleRelaunchArguments(process.argv, preference) })
        app.quit()
        return
      }
      if (preference !== undefined && preference !== nativeLocale) {
        console.warn('[native-locale] language calibration did not take effect; continuing with the current native language')
      }
    } catch (error) {
      // Language presentation is optional; preserve the normal boot and recovery path.
      console.warn('[native-locale] unable to calibrate language; continuing', error)
    }
  }
  // Only the final GUI process starts shell discovery and the Host.
  const loginShellAbort = new AbortController()
  const loginShell = readDesktopLoginShellEnvironment(
    process.env,
    resolveDesktopLoginShellConfig(process.env),
    { signal: loginShellAbort.signal }
  )
  app.on('will-quit', () => { loginShellAbort.abort() })
  let desktopWindow: BrowserWindow | undefined
  let reportedLocale: string | undefined
  let menuLocale: HarnessLocale = 'en'
  let restartDesktop = async (): Promise<boolean> => false
  registerUpdateHandlers({ locale: () => menuLocale })
  let shortcuts: DesktopShortcutController | undefined
  const dshHome = harnessHome()
  const recovery = createPluginRecoveryController(dshHome, safeMode, bundledHarnessVersion(app.getAppPath()) ?? app.getVersion())
  const applySavedDesktopTheme = async (): Promise<void> => {
    try {
      const preference = await savedDesktopThemePreference(dshHome, safeMode ? SAFE_MODE_PROFILE : 'desktop')
      if (preference !== undefined) nativeTheme.themeSource = preference
    } catch (error) {
      // Appearance is optional; the page can still publish its own choice later.
      console.warn('[desktop-theme] unable to read the saved appearance; continuing', error)
    }
  }
  await applySavedDesktopTheme()
  menuLocale = await savedDesktopMenuLocale(dshHome, safeMode, reportedLocale)
  const refreshApplicationMenu = (): void => {
    if (usesDesktopCaption(process.platform)) {
      const template = buildWindowsApplicationMenu({
        locale: menuLocale,
        connectPhone: () => { void openMobilePairing().catch((error: unknown) => { console.error(error) }) },
        restart: () => { void restartDesktop() },
        ...(safeMode
          ? {}
          : { restartSafeMode: () => { restartInSafeMode() } }),
        showHarnessLog: () => { shell.showItemInFolder(join(app.getPath('logs'), 'harness.log')) },
        checkForUpdates: () => {
          const target = desktopWindow
          if (target === undefined || target.isDestroyed()) return
          void presentUpdateCheck(target, menuLocale).catch((error: unknown) => { console.error(error) })
        },
        quit: () => { app.quit() }
      })
      Menu.setApplicationMenu(Menu.buildFromTemplate(template as MenuItemConstructorOptions[]))
      if (desktopWindow !== undefined && !desktopWindow.isDestroyed()) desktopWindow.setMenuBarVisibility(false)
      return
    }
    if (process.platform !== 'darwin') return
    const template = insertFileMenu(buildDarwinDesktopMenu({
      locale: menuLocale,
      appName: app.name,
      openEnterprise: () => {
        void shell.openExternal(ENTERPRISE_URL).catch((error: unknown) => { console.error(error) })
      },
      showAbout: () => {
        const target = desktopWindow
        if (target === undefined || target.isDestroyed()) return
        void presentAbout(target, menuLocale).catch((error: unknown) => { console.error(error) })
      },
      checkForUpdates: () => {
        const target = desktopWindow
        if (target === undefined || target.isDestroyed()) return
        void presentUpdateCheck(target, menuLocale).catch((error: unknown) => { console.error(error) })
      },
      restart: () => { void restartDesktop() },
      ...(safeMode
        ? {}
        : { restartSafeMode: () => { restartInSafeMode() } }),
      showHarnessLog: () => { shell.showItemInFolder(join(app.getPath('logs'), 'harness.log')) },
      hide: () => { app.hide() },
      hideOthers: () => { Menu.sendActionToFirstResponder('hideOtherApplications:') },
      unhideAll: () => { Menu.sendActionToFirstResponder('unhideAllApplications:') },
      quit: () => { app.quit() }
    }), shortcuts?.fileMenu(shortcutFileMenuLabels(menuLocale)))
    Menu.setApplicationMenu(Menu.buildFromTemplate(template as MenuItemConstructorOptions[]))
  }
  refreshApplicationMenu()
  const primaryRuntime = resolvePrimaryRuntime(
    app.getAppPath(), process.resourcesPath, app.isPackaged, process.env.DSH_DESKTOP_PRIMARY_RUNTIME_DIR
  )
  const preload = fileURLToPath(new URL('../preload/app.cjs', import.meta.url))
  const importPage = packagedPagePath('web-import.html')
  const splashPage = packagedPagePath('splash.html')
  let mainWindow: BrowserWindow | undefined
  const window = createWindow(preload, importPage, splashPage, safeMode ? [SAFE_MODE_RENDERER_FLAG] : [])
  window.webContents.on('console-message', details => {
    if (details.frame === window.webContents.mainFrame && details.frame.url.startsWith(`${SCHEME}://app/`)) {
      harnessLog.notePluginWarning(details.level, details.message)
    }
  })
  desktopWindow = window
  trustUpdateContents(window.webContents)
  initializeUpdateManager()
  desktopDialog = new DesktopDialogView(window, {
    pagePath: packagedPagePath('desktop-dialog.html'),
    preloadPath: fileURLToPath(new URL('../preload/desktop-dialog.cjs', import.meta.url)),
    productName: app.getName(),
    noticeReady: () => !safeMode && aboutUsesPage(window.webContents.getURL(), SCHEME),
    onVisibility: open => {
      if (!window.isDestroyed()) window.webContents.send('desktop:dialog-visibility', open)
    }
  })
  const stopOpenUpdateDialog = bindMainWindowOpenUpdateDialog(window, () => {
    void desktopDialog?.showUpdate().catch((error: unknown) => {
      console.error('[desktop-dialog] unable to present update details', error)
      desktopDialog?.dismiss()
    })
  })
  window.once('closed', () => {
    stopOpenUpdateDialog()
    desktopDialog?.dispose()
    desktopDialog = undefined
  })
  let stopRecoveredHost = async (): Promise<void> => {}
  let releaseRecoveredPage = async (): Promise<void> => {}
  const stability = new DesktopStability({
    platform: process.platform,
    userData: app.getPath('userData'),
    quitting: () => quitting,
    locale: () => legacyLocale(menuLocale),
    note: line => {
      console.error(line)
      harnessLog.note(line)
    },
    stopHost: () => stopRecoveredHost(),
    releasePage: () => releaseRecoveredPage(),
    showMessageBox: options => window.isDestroyed() ? dialog.showMessageBox(options) : dialog.showMessageBox(window, options),
    flushDiagnostics: async () => { await activeOperationJournal?.drain(500) },
    relaunch: () => {
      skipQuitConfirmation = true
      crashUpload.markCleanExit()
      app.relaunch({ args: clearNativeLocaleAttempt(process.argv).slice(1) })
    },
    quit: () => { app.quit() },
    probePage: async () => {
      const contents = window.webContents
      if (window.isDestroyed() || contents.isDestroyed() || contents.isCrashed() || !stability.harnessRendered) return false
      return await contents.executeJavaScript('document.readyState === "complete" && document.body !== null') === true
    }
  })
  readGpuExitContext = () => stability.processRecovery.exitContext
  stability.attachProcessWatch(app)
  if (process.platform !== 'win32') powerMonitor.on('shutdown', () => { sessionEnding = true })
  window.on('query-session-end', () => { sessionEnding = true })
  window.on('session-end', () => {
    sessionEnding = true
    crashUpload.markCleanExit()
    windowState?.flushSync()
  })
  app.on('child-process-gone', (_event, details) => {
    stability.handleGpuProcess({ type: details.type, reason: details.reason, exitCode: details.exitCode })
  })
  pageRecovery = attachMainWindowRecovery(window, stability, {
    onError: error => { stability.processRecovery.start('window') },
    note: line => {
      console.error(line)
      harnessLog.note(line)
    }
  })
  const showMainWindow = (): void => {
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }
  const refreshWindowsTray = (): void => {
    if (process.platform !== 'win32') return
    const icon = packagedPagePath(app.isPackaged ? 'icon.png' : 'app-icon.png')
    if (!existsSync(icon)) return
    if (windowsTray === undefined || windowsTray.isDestroyed()) {
      windowsTray = new Tray(icon)
      windowsTray.on('click', showMainWindow)
    }
    windowsTray.setToolTip(app.name)
    windowsTray.setContextMenu(Menu.buildFromTemplate([
      { label: desktopDailyText(menuLocale, 'trayShow').replace('DSH Desktop', app.name), click: showMainWindow },
      { type: 'separator' },
      { label: desktopMenuMessages(menuLocale).exit, click: () => { app.quit() } }
    ]))
  }
  refreshWindowsTray()
  let flushOnClose = (): void => {}
  attachBackgroundClose(window, {
    platform: process.platform,
    quitting: () => quitting || stability.isQuitting(),
    onClose: () => { flushOnClose() },
    onHidden: refreshWindowsTray
  })
  await showSplash(window, splashPage)
  mainWindow = window
  shortcuts = installDesktopShortcuts(
    () => mainWindow,
    app.getPath('userData'),
    adapter.clientPlatform,
    refreshApplicationMenu
  )
  shortcuts.attach(window)
  refreshApplicationMenu()
  app.on('will-quit', () => { shortcuts?.dispose() })
  app.on('window-all-closed', () => { app.quit() })
  if (!safeMode) {
    const imported = await offerWebHomeImport({
      dshHome,
      webHome: defaultWebHome(),
      choose: (preview, notice) => askWebImport(window, importPage, preview, notice),
      onProgress: line => {
        if (window.isDestroyed()) return
        const script = `(() => { const node = document.getElementById('progress'); if (!node) return; node.textContent = ${JSON.stringify(line)}; node.classList.add('visible'); })()`
        void window.webContents.executeJavaScript(script).catch(() => undefined)
      }
    })
    if (imported === 'cancelled' || window.isDestroyed()) {
      app.quit()
      return
    }
    if (imported !== 'not-offered') await showSplash(window, splashPage)
  }
  await migrateWebProfile(dshHome)
  await recoverInterruptedStorageDowngrade(dshHome)
  await backupStorageBeforeUpgrade(dshHome, (line) => {
    console.warn(line)
    harnessLog.note(line)
  })
  await migrateLegacyAgentPresets(dshHome, (line) => {
    console.warn(line)
    harnessLog.note(line)
  })
  await rewriteSessionModePresets(dshHome, (line) => {
    console.warn(line)
    harnessLog.note(line)
  })
  if (!safeMode) {
    try {
      await restoreLegacyModelLists(dshHome, (line) => console.warn(line))
    } catch {
      console.warn('[model-list] unable to restore saved models; continuing')
    }
    try {
      await inheritMissingDesktopTheme(dshHome)
    } catch (error) {
      console.warn('[desktop-theme] unable to keep the saved appearance; continuing', error)
    }
  }
  await applySavedDesktopTheme()
  const productPatch = await writeDesktopProductPatch(dshHome, safeMode ? 'safe' : 'desktop', readDesktopPackageMetadata(), {
    skipBlockingHmr: skipBlockingWindowsDevHmr(app.isPackaged, process.platform)
  })
  const paths = resolveDesktopPaths(dshHome)
  const projectDir = safeMode ? await ensureSafeModeProfile(dshHome, 'desktop') : paths.profile
  const desktopStorage = new DesktopStorageManager(projectDir, {
    onError: (error, context) => { console.error(`[desktop-storage] ${context}:`, error) }
  })
  flushOnClose = () => { desktopStorage.flushSync() }
  const runtimeDir = app.getAppPath()
  const hostEntry = fileURLToPath(new URL('./host.js', import.meta.url))
  const frontend = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist')
  attachDesktopStorage(ipcMain, desktopStorage, () => mainWindow?.webContents)
  const bootSession = new DesktopBootSession({ log: line => harnessLog.note(line) })
  const desktopDocuments = new Map<number, string>()
  const documentIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  window.webContents.on('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace && url.startsWith(`${SCHEME}://`)) {
      desktopDocuments.delete(window.webContents.id)
    }
  })
  window.webContents.once('destroyed', () => { desktopDocuments.delete(window.webContents.id) })
  bootSession.suspend()
  function hostUrl(): string | undefined {
    return bootSession.ready?.url
  }
  function hostCookie(): string | undefined {
    return bootSession.ready?.cookie
  }
  const sidebarBrowser = new SidebarBrowserGuests(() => loopbackHarnessOrigin(hostUrl()))
  sidebarBrowser.bind(window, (guest, name) => shortcuts?.attachGuest(window, guest, name) ?? (() => undefined))
  ipcMain.handle(SIDEBAR_BROWSER_IPC.acquire, (event, workspace: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('desktop browser: rejected sender')
    }
    assertDesktopSender(event, ['app'])
    return sidebarBrowser.acquire(event.sender, workspace)
  })
  ipcMain.handle(SIDEBAR_BROWSER_IPC.release, async (event, lease: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('desktop browser: rejected sender')
    }
    assertDesktopSender(event, ['app'])
    await sidebarBrowser.release(event.sender, lease)
  })
  // No account session is applied, so usage and top-up stay closed.
  const platformView = new DesktopPlatformView(
    preload,
    () => app.getLocale().toLowerCase().startsWith('zh') ? 'zh_CN' : 'en_US',
    platform,
    app.getVersion(),
    () => false
  )
  let skipEnvironmentJson = '[]'
  let skipThirdPartyThisLaunch = false
  function notifyFailures(rows: readonly PluginStartupFailure[]): void {
    if (!window.isDestroyed()) window.webContents.send(DESKTOP_IPC.pluginFailuresChanged, rows)
  }
  async function presentStartupRecovery(
    owner: BrowserWindow,
    error: unknown,
    extraFailures: readonly PluginStartupFailure[] = []
  ): Promise<boolean> {
    try {
      await recordFatalFailure(dshHome, error)
    } catch (failure) {
      console.error(failure)
    }
    const { plugins, certain, message, diagnostic } = await recovery.identify(error, extraFailures)
    harnessLog.note(`[desktop] plugin recovery detection: ${plugins.length > 0 ? plugins.join(', ') : 'unresolved'}`)
    if (owner.isDestroyed()) return false
    await persistCrashReport(error, 'host')
    const locale = legacyLocale(menuLocale)
    const shownMessage = message.length > 4_000 ? `${message.slice(0, 4_000)}\n…` : message
    const unknownNotice = plugins.length === 0
      ? (locale === 'zh' ? '暂时无法确定启动失败的原因。' : 'The cause of this startup failure could not be identified.')
      : certain
        ? undefined
        : (locale === 'zh' ? `以下插件可能相关，请确认后再停用：${plugins.join('、')}` : `These plugins may be related. Confirm before disabling them: ${plugins.join(', ')}`)
    let roundQuitting = false
    owner.show()
    await runStartupRecovery({
      dshHome,
      profile: DESKTOP_PROFILE,
      message: shownMessage,
      productName: app.getName(),
      plugins,
      launchDirectory: projectDir,
      locale,
      logs: [shownMessage, diagnostic].filter(line => line.length > 0),
      ...(unknownNotice === undefined ? {} : { notice: unknownNotice }),
      loadPlan: () => loadStartupRecoveryPlan({
        dshHome,
        profile: DESKTOP_PROFILE,
        plugins,
        appVersion: app.getVersion(),
        runtimeVersion: bundledHarnessVersion(app.getAppPath()) ?? app.getVersion(),
        locale
      }),
      upgradePlugin: (name, version) => {
        const pnpm = pnpmEntryPath(app.getAppPath(), existsSync)
        if (pnpm === undefined) {
          return Promise.resolve({
            ok: false,
            detail: locale === 'zh' ? '找不到 pnpm，不能升级插件。' : 'pnpm is unavailable, so the plugin cannot be upgraded.'
          })
        }
        return upgradePluginToGeneration({
          dshHome,
          pluginName: name,
          targetVersion: version,
          profile: DESKTOP_PROFILE,
          nodeExecutablePath: electronNodeExecutable(process.execPath),
          pnpmEntryPath: pnpm,
          pnpmRunnerPath: pluginPnpmRunnerPath(app.getAppPath()),
          hideConsoleBootstrapPath: packagedPagePath('windows-hide-console-import.mjs'),
          note: line => { console.info(line) }
        })
      },
      recordRound: (plan, status) => recordStartupRepairRound(dshHome, app.getVersion(), plan, status),
      theme: nativeTheme.themeSource,
      show: async url => {
        if (quitting || roundQuitting || owner.isDestroyed()) return false
        return loadDesktopPage(owner, url)
      },
      bindRound: (deliver, cancel) => {
        const receiver = (url: string): void => {
          if (recoveryReceiver !== receiver) return
          recoveryReceiver = undefined
          deliver(url)
        }
        recoveryReceiver = receiver
        const onClose = (): void => { cancel() }
        const onQuit = (): void => {
          roundQuitting = true
          cancel()
        }
        if (!owner.isDestroyed()) owner.on('closed', onClose)
        app.on('will-quit', onQuit)
        return () => {
          if (recoveryReceiver === receiver) recoveryReceiver = undefined
          if (!owner.isDestroyed()) owner.removeListener('closed', onClose)
          app.removeListener('will-quit', onQuit)
        }
      },
      relaunch: () => {
        skipQuitConfirmation = true
        app.relaunch({ args: normalRelaunchArguments(clearNativeLocaleAttempt(process.argv)) })
        app.quit()
      },
      quit: () => { app.quit() },
      enterSafeMode: restartInSafeMode,
      skippedAllThirdParty: skipThirdPartyThisLaunch,
      skippedPackages: recovery.skippedPackages,
      openLog: () => { void shell.openPath(join(dshHome, FATAL_REPORT_NAME)) },
      skipThirdPartyThisLaunch: async () => {
        await writeFile(join(dshHome, 'desktop-skip-third-party-once'), '1\n')
      },
      isQuitting: () => quitting || roundQuitting
    })
    return true
  }
  const presentStartupRecoveryOnce = createStartupRecoveryGate(presentStartupRecovery)
  void pruneCrashReports(app.getPath('logs'))
  const operationJournal = new OperationJournal(pluginOperationDirectory(app.getPath('userData')), {
    segmentBytes: 256 * 1024,
    recordBytes: 4096,
    queuedBytes: 64 * 1024
  })
  activeOperationJournal = operationJournal
  let desktopHost: DesktopHostProcess | undefined
  let hostEnvironment: NodeJS.ProcessEnv = process.env
  const harnessRestarts = new HarnessRestartSessions()
  let backend!: DesktopBackendController<{ start: () => Promise<void>, stop: () => Promise<void> }>
  let hostReady = false
  function startHost(): Promise<void> {
    return bootSession.track(backend.start(prepareDesktopHost))
  }
  async function retryHost(): Promise<boolean> {
    try {
      await startHost()
    } catch (error: unknown) {
      // The controller has already queued the new failure. Never present the
      // first failure over it or navigate with the rejected boot attempt.
      console.error(error)
      return false
    }
    // Cold start still owns all post-ready work, including the first navigation.
    if (!hostReady || quitting || window.isDestroyed() || backend.state.phase !== 'ready') return true
    const current = harnessRestarts.current() ?? harnessRestarts.begin(window.webContents.getURL())
    if (current !== undefined) await resumeHarnessRestart(harnessRestartSteps(current.id))
    return true
  }
  const hostFailures = createHostFailureIntake({
    quitting: () => quitting,
    handle: failure => {
      const currentBackend = backend
      if (currentBackend === undefined) return Promise.resolve()
      return handleDesktopHostFailure(failure, {
        quitting: () => quitting,
        safeMode,
        recoverConfiguration: () => stability.recoverStartupConfiguration({
          dshHome,
          profile: safeMode ? SAFE_MODE_PROFILE : 'desktop',
          environment: hostEnvironment,
          launchDirectory: projectDir,
          showOpenDialog: options => window.isDestroyed() ? dialog.showOpenDialog(options) : dialog.showOpenDialog(window, options),
          reveal: path => { shell.showItemInFolder(path) }
        }),
        restartHost: async () => {
          await retryHost()
        },
        finishRestart: () => {
          const current = harnessRestarts.current()
          if (current !== undefined) harnessRestarts.end(current.id)
        },
        tryAutoRestart: current => recovery.tryRestart(current, () => !quitting && !window.isDestroyed(), plugin => {
          harnessLog.note(`[desktop] skipping crashed plugin ${plugin} and restarting once`)
          return retryHost()
        }),
        presentPluginRecovery: current => presentStartupRecoveryOnce(window, current),
        reportFatal: current => reportFatal(current)
      })
    },
    degrade: async (failure, recoveryError) => {
      console.error(recoveryError)
      if (quitting) return
      await reportFatal(failure)
    }
  })
  backend = new DesktopBackendController(onFailure => {
    const host = new DesktopHostProcess({
      // Market installs re-exec this binary. The macOS Helper stays in Node mode;
      // launching the app's main executable opens a terminal.
      node: electronNodeExecutable(process.execPath),
      entry: hostEntry,
      runtimeDir,
      projectDir,
      dshHome,
      profile: safeMode ? SAFE_MODE_PROFILE : 'desktop',
      environment: {
        ...hostEnvironment,
        ...(safeMode ? {} : readDesktopProductEnvironment()),
        DSH_DESKTOP_PRODUCT_NAME: app.getName(),
        DSH_CLIENT_VERSION: app.getVersion(),
        DSH_DESKTOP_PATCH_FILE: productPatch,
        ...installationDirectoryEnvironment(process.platform, app.isPackaged, process.execPath),
        DSH_DESKTOP_SKIP_PLUGINS: safeMode ? '[]' : skipEnvironmentJson,
        ...(safeMode ? {} : officeEnvironment(primaryRuntime))
      },
      hideConsoleBootstrapPath: packagedPagePath('windows-hide-console-import.mjs'),
      primaryRuntime,
      onFailure,
      onOutput: (source, chunk) => { harnessLog.writeProcessOutput(source, chunk) },
      onProcessExit: (code, signal) => {
        harnessLog.finishProcessOutput()
        harnessLog.note(`[node] Harness process exited (code ${String(code)}, signal ${String(signal)})`)
      },
      onPluginOperation: record => {
        operationJournal.enqueue(JSON.stringify(record))
        const op = record.operation
        if (desktopHost === host && op.phase === 'settled' && op.desktopUninstalled && op.target) {
          void recovery.uninstalled(op.target)
        }
      },
      onPluginStatus: (failures, recovered) => {
        if (desktopHost === host && !quitting) void recovery.publish(failures, recovered, notifyFailures).catch((error: unknown) => { console.error(error) })
      }
    })
    desktopHost = host
    return {
      start: async () => {
        crashUpload.beginHostAttempt()
        harnessLog.beginLaunch(safeMode ? 'safe-mode' : 'startup')
        harnessLog.note(`[desktop] starting ${new Date().toISOString()}`)
        harnessLog.note(`[desktop] profile ${safeMode ? SAFE_MODE_PROFILE : 'desktop'}`)
        harnessLog.note(`[desktop] patch ${productPatch}`)
        const generation = bootSession.capture()
        recovery.starting()
        const ready = await host.start()
        await recovery.publish(ready.pluginFailures ?? [], ready.pluginActivations ?? [], notifyFailures)
        if (ready.injections === undefined) throw new Error('Desktop Host did not provide boot injections')
        const cookie = await host.readyCookie()
        void removeLegacyHostCookies(session.defaultSession.cookies, ready.url)
          .catch((error: unknown) => { console.error('desktop: legacy Host cookie cleanup failed', error) })
        bootSession.publish(generation, {
          url: ready.url, injections: ready.injections, cookie,
          refreshInjections: () => host.refreshBootInjections()
        })
      },
      stop: () => host.stop()
    }
  }, state => {
    retainDesktopBoot(bootSession, state.phase)
    if (state.phase !== 'ready') recovery.invalidate()
    if (state.phase === 'ready') {
      crashUpload.hostReady()
      harnessLog.note('[desktop] Harness is ready')
    }
    if (state.phase !== 'error' || quitting) return
    void crashUpload.reportHostFailure(state.failure).catch((error: unknown) => { console.error(error) })
    hostFailures.enqueue(state.failure)
  })
  const disposeFileDrag = installDesktopFileDrag(event => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('desktop file drag: rejected sender')
    }
    assertDesktopSender(event, ['app'])
    return window
  }, (address, signal) => desktopHost?.resolveDragResource(address, signal) ?? Promise.resolve(null))
  crashUpload.startSending()
  const createQuitConfirmation = (): DesktopQuitConfirmation => new DesktopQuitConfirmation({
    locale: () => menuLocale,
    inspect: () => {
      if (desktopHost === undefined && backend.state.phase !== 'starting') return undefined
      if (backend.state.phase !== 'ready' || desktopHost === undefined) {
        return Promise.reject(new Error('Desktop Host task status is unavailable'))
      }
      return desktopHost.inspectQuit()
    },
    show: options => window.isDestroyed() ? dialog.showMessageBox(options) : dialog.showMessageBox(window, options),
    focus: showMainWindow
  })
  let quitConfirmation = createQuitConfirmation()
  let installingUpdate = false
  if (app.isPackaged) {
    startUpdateManager({
      canCheckAutomatically: () => hostReady && !quitting && !safeMode,
      rollbackCompatibility: targetVersion => inspectStorageDowngrade(dshHome, targetVersion),
      prepareToInstall: async () => {
        crashUpload.markCleanExit()
        quitConfirmation.dispose()
        quitting = true
        await backend.stop()
        const bundle = appBundlePathFromExecutable(process.execPath)
        if (bundle !== undefined) {
          const result = await quarantineAppBundleLaunchAgents({
            dshHome,
            appBundlePath: bundle,
            log: message => { console.info(message) }
          })
          if (result.failures.length > 0) {
            throw new Error('Unable to stop background services before replacing DSH Desktop.')
          }
        }
        const targetVersion = getUpdateStatus().availableVersion
        if (typeof targetVersion === 'string' && compareVersions(targetVersion, app.getVersion()) < 0) {
          await prepareStorageDowngrade(dshHome, targetVersion)
        }
        installingUpdate = true
      },
      installFailed: async () => {
        installingUpdate = false
        quitting = false
        quitConfirmation = createQuitConfirmation()
        await undoStorageDowngrade(dshHome)
        const restarted = await restartDesktop()
        if (!restarted && !quitting && !window.isDestroyed() && backend.state.phase !== 'ready') {
          console.error('[desktop] host restart after failed install did not finish')
          await retryHost()
        }
        await dialog.showMessageBox({
          type: 'error',
          message: desktopDailyText(menuLocale, 'appInstallFailed'),
          buttons: [updateText(menuLocale, 'ok')]
        })
      }
    })
  }
  let productWindowAttached = false
  async function prepareDesktopHost(): Promise<void> {
    // Consume the one-shot request even if Profile preparation itself fails.
    if (!safeMode) {
      try {
        await readFile(join(dshHome, 'desktop-skip-third-party-once'), 'utf8')
        skipThirdPartyThisLaunch = true
        await unlink(join(dshHome, 'desktop-skip-third-party-once'))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(error)
      }
    }
    const result = await loginShell
    hostEnvironment = result.environment
    await prepareDesktopProfileForHost({
      dshHome, runtimeDir, safeMode,
      note: line => { console.error(line); harnessLog.note(line) }
    })
    if (!safeMode) {
      await startDesktopProduct({ userDataPath: app.getPath('userData'), dshHome, safeMode, version: app.getVersion() })
      if (!productWindowAttached) {
        productWindowAttached = true
        attachDesktopProductWindow(window, {
          checkForUpdates: async () => { await presentUpdateCheck(window, menuLocale) },
          showAbout: async () => { await presentAbout(window, menuLocale) },
          dismissDesktopDialog: () => { desktopDialog?.dismiss() },
          restackDesktopDialog: () => { desktopDialog?.restack() },
          showLogs: async () => { shell.showItemInFolder(join(app.getPath('logs'), 'harness.log')) },
          restartInSafeMode: () => { restartInSafeMode() }
        })
      }
    }
    if (result.failures.length > 0) {
      console.error(`[desktop] login shell: ${result.failures.map(item => `${item.shell} (${item.reason})`).join('; ')}`)
    }
    skipEnvironmentJson = await recovery.prepare(skipThirdPartyThisLaunch)
  }
  const startup = startHost()
  installDesktopProtocol(name => packagedPagePath(name))
  protocol.handle(SCHEME, request => dispatchAppDocument(request, bootSession.documentTarget(frontend)))
  const assertMain = (event: IpcMainInvokeEvent): BrowserWindow => {
    assertDesktopSender(event, ['app'])
    if (mainWindow === undefined || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents
      || event.senderFrame === null || event.senderFrame !== mainWindow.webContents.mainFrame) {
      throw new Error('dsh desktop: rejected IPC from an unowned renderer')
    }
    return mainWindow
  }
  function assertDocument(event: Electron.IpcMainInvokeEvent, documentId: unknown, allowRegister = false): string {
    assertMain(event)
    if (typeof documentId !== 'string' || !documentIdPattern.test(documentId)) throw new Error('dsh desktop: invalid document id')
    const webContentsId = event.sender.id
    const existing = desktopDocuments.get(webContentsId)
    if (existing !== undefined && existing !== documentId) throw new Error('dsh desktop: document id mismatch')
    if (allowRegister) {
      for (const [id, bound] of desktopDocuments) {
        if (id !== webContentsId && bound === documentId) throw new Error('dsh desktop: document id is already bound')
      }
      desktopDocuments.set(webContentsId, documentId)
    }
    if (desktopDocuments.get(webContentsId) !== documentId) throw new Error('dsh desktop: document is not registered')
    return documentId
  }
  const iconPath = existsSync(packagedPagePath('app-icon.png')) ? packagedPagePath('app-icon.png') : undefined
  const brandLogos = desktopBrandLogoPaths([runtimeDir, primaryRuntime])
  async function explicitDesktopLocale(): Promise<string | undefined> {
    if (reportedLocale !== undefined) return reportedLocale
    return savedDesktopLocaleValue(dshHome, safeMode ? SAFE_MODE_PROFILE : 'desktop').catch(error => {
      console.warn('[desktop-locale] unable to read language preference', error)
      return undefined
    })
  }
  ipcMain.handle(DESKTOP_IPC.localeBootstrap, async event => {
    assertMain(event)
    return {
      languages: [...app.getPreferredSystemLanguages()],
      preference: await savedDesktopLocaleValue(dshHome, safeMode ? SAFE_MODE_PROFILE : 'desktop').catch(error => {
        console.warn('[desktop-locale] unable to read language preference', error)
        return undefined
      }) ?? null
    }
  })
  const directoryPicker = new NativeDirectoryPicker()
  ipcMain.on(DESKTOP_IPC.localeChanged, (event, locale: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return
    const state = desktopLanguageState(locale)
    if (state === undefined) return
    const changed = state.active !== reportedLocale
    reportedLocale = state.active
    if (changed) directoryPicker.languageChanged()
    const resolved = state.display
    if (resolved === menuLocale) return
    menuLocale = resolved
    refreshApplicationMenu()
    refreshWindowsTray()
    if (!window.isDestroyed()) {
      window.webContents.send('desktop:ui-locale', menuLocale)
      window.webContents.send('updates:status-changed', getUpdateStatus())
      desktopDialog?.contents()?.send('desktop:ui-locale', menuLocale)
      const dialogContents = desktopDialog?.contents()
      if (dialogContents !== undefined) publishUpdateStatus(dialogContents)
    }
  })
  ipcMain.handle(DESKTOP_IPC.directoryPick, async event => {
    assertMain(event)
    const active = await explicitDesktopLocale()
    const target = effectiveNativeLocale(active, app.getPreferredSystemLanguages())
    const locale = target ?? 'en'
    return directoryPicker.pick({
      locale, target: target ?? active,
      nativeLocale, native: process.platform === 'darwin',
      confirmRestart: () => confirmNativeLocaleRestart({
        locale, appName: app.name,
        confirm: async prompt => {
          const choice = await dialog.showMessageBox(window, {
            type: 'info', ...prompt, defaultId: 0, cancelId: 0, noLink: true
          })
          return choice.response === 1
        },
        savedLocale: async () => effectiveNativeLocale(
          await savedDesktopLocaleValue(dshHome, safeMode ? SAFE_MODE_PROFILE : 'desktop'),
          app.getPreferredSystemLanguages()
        ),
        notSaved: async () => {
          await dialog.showMessageBox(window, {
            type: 'warning',
            message: nativeLocaleMessages[locale].notSaved,
            buttons: [nativeLocaleMessages[locale].close]
          })
        },
        restart: () => {
          skipQuitConfirmation = true
          app.relaunch({ args: nativeLocaleRelaunchArguments(process.argv, locale) })
          app.quit()
        }
      }),
      open: async panelLocale => {
        // Unknown actual native languages use system-provided text rather than
        // claiming an English title matches controls in another language.
        const prompt = panelLocale === undefined ? undefined : workspaceDirectoryPrompt(panelLocale)
        const result = await dialog.showOpenDialog(window, {
          ...(prompt === undefined ? {} : { title: prompt, message: prompt }),
          properties: ['openDirectory', 'createDirectory']
        })
        return result.canceled ? null : result.filePaths[0] ?? null
      }
    })
  })
  let mobileWindow: BrowserWindow | undefined
  const mobileBridge = safeMode ? undefined : new LanMobileBridge({
    // Constructed before startDesktopProduct. Resolve the extension when the
    // bridge starts, after the product runtime exists.
    product: () => readDesktopProductMobileExtension(),
    productName: app.getName(),
    harnessUrl: () => loopbackHarnessOrigin(hostUrl()),
    harnessCookie: () => hostSessionCookie(hostCookie()),
    locale: () => legacyLocale(menuLocale),
    ...(iconPath === undefined ? {} : { appIconPath: iconPath }),
    ...(brandLogos === undefined ? {} : { brandLogoPaths: brandLogos }),
    cloudflaredCacheDir: join(app.getPath('userData'), 'bin'),
    forceCloudflareFailure: process.env.DSH_TUNNEL_FORCE_PINGGY === '1',
    tunnelLog: message => { console.warn(message) },
    port: desktopMobilePort(app.isPackaged && !desktopDevelopmentBuild()),
    // Two desktop apps can pair at once. The bridge still tries this port first.
    fallbackOnAddressInUse: true,
    onReconnectRequested: () => {
      void openMobilePairing('reconnect').catch((error: unknown) => { console.error(error) })
    },
    onConnectedChange: connected => {
      if (window.isDestroyed()) return
      window.webContents.send(DESKTOP_IPC.mobileStatusChanged, { connected })
    },
    pairingPinStore: createFilePairingPinStore(pairingPinStorePath(app.getPath('userData')))
  })
  stopRecoveredHost = async () => {
    await backend.stop()
    await mobileBridge?.stop()
  }
  releaseRecoveredPage = async () => {
    desktopStorage.flushSync()
    if (window.isDestroyed() || window.webContents.isDestroyed()) return
    window.webContents.stop()
    windowState?.captureApplicationZoom()
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      window.loadURL('about:blank').catch((error: unknown) => { console.error(error) }),
      new Promise<void>(resolve => { timer = setTimeout(resolve, 3000) })
    ]).finally(() => { if (timer !== undefined) clearTimeout(timer) })
  }
  async function openMobilePairing(reason: 'manual' | 'reconnect' = 'manual'): Promise<void> {
    if (mobileBridge === undefined) return
    const opened = await presentMobilePairing({
      bridge: mobileBridge,
      reason,
      parent: window.isDestroyed() ? undefined : window,
      ...(mobileWindow === undefined ? {} : { current: mobileWindow }),
      locale: menuLocale,
      ...(iconPath === undefined ? {} : { iconPath }),
      hostReady: hostUrl() !== undefined
    })
    if (opened !== undefined && opened !== mobileWindow) {
      opened.on('closed', () => { if (mobileWindow === opened) mobileWindow = undefined })
    }
    mobileWindow = opened
  }
  if (mobileBridge !== undefined) {
    ipcMain.handle(DESKTOP_IPC.mobileOpen, async event => {
      assertMain(event)
      try {
        await openMobilePairing()
      } catch (error: unknown) {
        console.error(error)
        return mobileOpenFailure(error, menuLocale)
      }
    })
    ipcMain.handle(DESKTOP_IPC.mobileStatus, event => {
      assertMain(event)
      return { connected: mobileBridge.snapshot().connected }
    })
  }
  const repairDrafts = new RepairDrafts()
  const repairSessions = new RepairSessionStore(join(app.getPath('userData'), 'recovery'))
  const presetsDirectory = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh-agent-presets', 'presets')
  const repairAgent = new RepairAgentService({
    harnessUrl: () => loopbackHarnessOrigin(hostUrl()),
    harnessAuthToken: () => undefined,
    harnessCookie: () => hostSessionCookie(hostCookie()),
    environment: () => safeMode ? 'safe' : 'normal',
    sessionStateDirectory: join(app.getPath('userData'), 'recovery'),
    ensureHarnessReady: async () => {},
    workspaceDirectory: dshHome,
    harnessLogPath: join(app.getPath('logs'), 'harness.log'),
    ...(existsSync(presetsDirectory) ? { shippedPresetsDirectory: presetsDirectory } : {}),
    locale: () => legacyLocale(menuLocale),
    appVersion: () => app.getVersion()
  })
  let repairOpening: Promise<{ ok: boolean; error?: string }> | undefined
  function openRepairAgent(prompt: string, fresh: boolean): Promise<{ ok: boolean; error?: string }> {
    repairOpening ??= openRepairAgentNow(prompt, fresh).finally(() => { repairOpening = undefined })
    return repairOpening
  }
  async function openRepairAgentNow(prompt: string, fresh: boolean): Promise<{ ok: boolean; error?: string }> {
    const locale = menuLocale
    if (hostUrl() === undefined) {
      return { ok: false, error: desktopDailyText(locale, 'repairNotReady') }
    }
    const previous = safeMode ? undefined : await repairSessions.load('normal')
    const session = await repairAgent.initSession({ fresh })
    if (!session.ok || session.sessionId === undefined) {
      const detail = (session.error ?? '').split('\n').map(line => line.trim()).filter(line => line.length > 0).slice(0, 2).join(' ').slice(0, 240)
      return {
        ok: false,
        error: `${desktopDailyText(locale, 'repairOpenFailed')}${detail.length > 0 ? `: ${detail}` : '.'}`
      }
    }
    try {
      applyRepairNavigation({
        storage: desktopStorage,
        drafts: repairDrafts,
        sessionId: session.sessionId,
        prompt,
        rememberReturn: !safeMode,
        ...(previous?.sessionId === undefined ? {} : { previousSessionId: previous.sessionId })
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      return { ok: false, error: detail.slice(0, 240) }
    }
    if (!window.isDestroyed()) await loadDesktopPage(window, window.webContents.getURL())
    return { ok: true }
  }
  ipcMain.handle(DESKTOP_IPC.repairOpen, event => {
    assertMain(event)
    const locale = legacyLocale(menuLocale)
    return openRepairAgent(sidebarRepairPrompt(locale, harnessLog.pluginDiagnostics()), true)
  })
  ipcMain.handle(DESKTOP_IPC.repairDraftGet, (event, sessionId: unknown) => {
    assertMain(event)
    return typeof sessionId === 'string' ? repairDrafts.get(sessionId) : {}
  })
  ipcMain.handle(DESKTOP_IPC.repairDraftAck, (event, sessionId: unknown, token: unknown) => {
    assertMain(event)
    return { ok: typeof sessionId === 'string' && typeof token === 'string' && repairDrafts.acknowledge(sessionId, token) }
  })
  ipcMain.handle(DESKTOP_IPC.boot, async (event, documentId: unknown) => {
    const currentDocumentId = assertDocument(event, documentId)
    const generation = bootSession.capture()
    return bootSession.readBoot(currentDocumentId, () => desktopDocuments.get(event.sender.id) === currentDocumentId)
      .then(payload => ({ ...payload, generation }))
  })
  ipcMain.handle(DESKTOP_IPC.bootDocument, (event, documentId: unknown) => {
    assertDocument(event, documentId, true)
    return { ok: true }
  })
  ipcMain.handle(DESKTOP_IPC.pluginFailures, event => {
    assertDesktopSender(event, ['app'])
    return recovery.failures
  })
  ipcMain.handle(DESKTOP_IPC.enterWorkspace, async (event, generation: unknown, documentId: unknown) => {
    assertDocument(event, documentId)
    if (generation !== bootSession.capture() || !bootSession.ready || quitting) return { ok: false }
    return { ok: await recovery.enterWorkspace() }
  })
  ipcMain.handle(DESKTOP_IPC.pluginOpenLog, event => {
    assertDesktopSender(event, ['app'])
    shell.showItemInFolder(join(app.getPath('logs'), 'harness.log'))
    return { ok: true }
  })
  ipcMain.handle(DESKTOP_IPC.pluginRetry, async (event, packageName: unknown, version: unknown, entryId: unknown) => {
    assertMain(event)
    if (typeof packageName !== 'string' || typeof version !== 'string' || !version
      || (entryId !== undefined && (typeof entryId !== 'string' || !entryId))) return { ok: false }
    const result = await recovery.retry(packageName, version, entryId, async () => {
      const text = pluginRetryMessages(menuLocale, packageName)
      const choice = await dialog.showMessageBox(window, {
        type: 'question', message: text.question, detail: text.risk,
        buttons: [text.retry, text.cancel], defaultId: 1, cancelId: 1, noLink: true
      })
      return choice.response === 0
    })
    if (result === 'cancelled') return { ok: false, cancelled: true }
    if (result === 'stale') return { ok: false }
    if (result === 'failed') {
      const text = pluginRetryMessages(menuLocale, packageName)
      await dialog.showMessageBox(window, {
        type: 'warning',
        message: text.failed, detail: text.failureDetail, buttons: [text.close]
      })
      return { ok: false }
    }
    const inspection = desktopHost === undefined ? 'unknown' as const : await desktopHost.inspectQuit().catch(() => 'unknown' as const)
    const busy = inspection === 'unknown' || inspection.activeTasks || inspection.scheduledTasks
    const text = pluginRetryMessages(menuLocale, packageName)
    const choice = await dialog.showMessageBox(window, {
      type: busy ? 'warning' : 'question',
      message: text.saved, detail: busy ? text.busy : text.when,
      buttons: [text.restart, text.later],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    })
    if (choice.response === 0) {
      const restarted = await restartDesktop()
      return restarted ? { ok: true } : { ok: false, retrySaved: true }
    }
    return { ok: true }
  })
  restartDesktop = async () => {
    if (quitting || window.isDestroyed()) return false
    let currentUrl = ''
    try { currentUrl = window.webContents.getURL() } catch { return false }
    const session = harnessRestarts.begin(currentUrl)
    if (session === undefined) return false
    try {
      return await runHarnessRestart(harnessRestartSteps(session.id))
    } catch (error: unknown) {
      console.error(error)
      if (harnessRestarts.isCurrent(session.id)) harnessRestarts.end(session.id)
      return false
    }
  }
  function harnessRestartSteps(sessionId: number): HarnessRestartSteps {
    return {
      sessionId,
      isCurrent: id => harnessRestarts.isCurrent(id),
      end: id => harnessRestarts.end(id),
      cancelled: () => quitting || window.isDestroyed() || window.webContents.isDestroyed(),
      blocked: () => stability.blocksNavigation(),
      showWaiting: showHarnessRestartWaiting,
      stop: () => backend.stop(),
      // Core repair and projection share the backend start preparation.
      // Repair failures must reject startup instead of continuing through this hook.
      prepareStart: () => Promise.resolve(),
      reportPrepareStartFailure: error => {
        console.error('[harness-restart] prepareStart failed', error)
        const detail = error instanceof Error ? error.message : String(error)
        harnessLog.note(`[desktop] harness restart continued after projection failure: ${detail}`)
      },
      start: async () => {
        try {
          await startHost()
        } catch (error: unknown) {
          console.error(error)
          throw error
        }
      },
      resume: async id => {
        if (!harnessRestarts.isCurrent(id)) return false
        const url = harnessRestarts.resumeUrl(id)
        if (url === undefined) return false
        return loadDesktopPage(window, url)
      },
      recoverDocument: () => {
        if (!quitting && !stability.blocksNavigation()) stability.processRecovery.start('window')
      },
      reportStopFailure: reportHarnessStopFailure
    }
  }
  async function showHarnessRestartWaiting(): Promise<boolean> {
    if (window.isDestroyed()) return false
    if (isSplashPageUrl(window.webContents.getURL(), splashPage)) {
      window.show()
      return true
    }
    const loaded = await loadDesktopPage(window, desktopFileUrl(splashPage, { productName: app.getName() }))
    if (!window.isDestroyed()) window.show()
    return loaded
  }
  async function reportHarnessStopFailure(error: unknown): Promise<void> {
    console.error(error)
    const box = {
      type: 'error' as const,
      message: desktopDailyText(menuLocale, 'harnessStopFailed'),
      buttons: [updateText(menuLocale, 'ok')],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    }
    const shown = window.isDestroyed() ? dialog.showMessageBox(box) : dialog.showMessageBox(window, box)
    await shown.catch((failure: unknown) => { console.error(failure) })
  }
  ipcMain.handle(DESKTOP_IPC.restartHarness, async event => {
    assertMain(event)
    return { ok: await restartDesktop() }
  })
  ipcMain.removeHandler('desktop-titlebar:popup-menu')
  ipcMain.handle('desktop-titlebar:popup-menu', (event, name: unknown, x: unknown, y: unknown) => {
    const owner = assertMain(event)
    if (!usesDesktopCaption(process.platform)) throw new Error('The caption menu is only available on Windows and Linux.')
    const request = parseWindowsMenuRequest(name, x, y)
    const zoomFactor = owner.webContents.getZoomFactor()
    const template = windowsMenuTemplate(request.name, menuLocale, zoomFactor, {
      run: command => { void runWindowsCaptionCommand(owner, command).catch((error: unknown) => { console.error(error) }) },
      sendEditingKey: key => { shortcuts?.sendEditingKey(key.keyCode, key.modifiers) }
    }, app.name)
    return new Promise<void>(resolve => {
      Menu.buildFromTemplate(template).popup({
        window: owner,
        x: Math.round(request.x * zoomFactor),
        y: Math.round(request.y * zoomFactor),
        callback: () => resolve()
      })
    })
  })
  ipcMain.removeHandler('desktop-titlebar:set-theme')
  ipcMain.handle('desktop-titlebar:set-theme', (event, isDark: unknown, source: unknown) => {
    const owner = assertMain(event)
    if (typeof isDark !== 'boolean') throw new Error('The DSH Desktop titlebar theme must be a boolean.')
    const themeSource = source === 'light' || source === 'dark' || source === 'system' ? source : undefined
    if (source !== undefined && themeSource === undefined) {
      throw new Error('The DSH Desktop native theme source must be light, dark or system.')
    }
    // themeSource drives prefers-color-scheme on every platform. A resolved
    // boolean would freeze "system". macOS also restyles the sidebar material;
    // Windows and Linux keep the opaque caption path.
    if (themeSource !== undefined) nativeTheme.themeSource = themeSource
    if (process.platform === 'darwin') applyMacosWindowBackdrop(owner, isDark)
    if (usesDesktopCaption(process.platform)) {
      owner.setTitleBarOverlay(windowsTitleBarOverlay(isDark))
      owner.setBackgroundColor(windowsChromeBackground(isDark))
    }
    return { ok: true }
  })
  async function runWindowsCaptionCommand(owner: BrowserWindow, command: DesktopMenuCommand): Promise<void> {
    const contents = owner.webContents
    switch (command) {
      case 'connect-phone':
        await openMobilePairing()
        return
      case 'restart-harness':
        await restartDesktop()
        return
      case 'safe-mode':
        restartInSafeMode()
        return
      case 'show-harness-log':
        shell.showItemInFolder(join(app.getPath('logs'), 'harness.log'))
        return
      case 'check-for-updates':
        await presentUpdateCheck(owner, menuLocale)
        return
      case 'reload':
        contents.reload()
        return
      case 'toggle-devtools':
        contents.toggleDevTools()
        return
      case 'zoom-reset':
        contents.setZoomLevel(0)
        return
      case 'zoom-in':
        contents.setZoomLevel(Math.min(3, contents.getZoomLevel() + 0.5))
        return
      case 'zoom-out':
        contents.setZoomLevel(Math.max(-3, contents.getZoomLevel() - 0.5))
        return
      case 'toggle-fullscreen':
        owner.setFullScreen(!owner.isFullScreen())
        return
      case 'about':
        await presentAbout(owner, menuLocale)
        return
      case 'explore-enterprise':
        await shell.openExternal(ENTERPRISE_URL)
        return
      case 'quit':
        app.quit()
        return
      default:
        return
    }
  }
  let waitForSafeModeAction: ((value: { action: unknown; selection: unknown }) => void) | undefined
  if (safeMode) {
    ipcMain.handle(DESKTOP_IPC.safeModeAction, (event, action: unknown, selection: unknown) => {
      assertMain(event)
      const resolve = waitForSafeModeAction
      waitForSafeModeAction = undefined
      if (resolve === undefined) return { ok: false }
      resolve({ action, selection })
      return { ok: true }
    })
  }
  ipcMain.handle(DESKTOP_IPC.bootFailed, async (event, payload: unknown, documentId: unknown) => {
    assertDocument(event, documentId)
    const report = readWebBootFailure(payload)
    if (report === undefined) {
      throw new Error('dsh desktop: startup failure must be text')
    }
    crashUpload.discardPendingPluginFailure()
    const error = new Error(report.message)
    await presentWebBootFailure({
      safeMode,
      presentRecovery: () => presentStartupRecoveryOnce(window, error, report.failures),
      reportFatal: () => reportFatal(error, 'web-boot')
    })
  })
  ipcMain.handle(PLATFORM_IPC.open, (event, page: unknown, bounds: unknown) => {
    const owner = assertMain(event)
    if (page !== 'usage' && page !== 'top-up') throw new Error('Invalid Platform page')
    return platformView.open(owner, page, platformBounds(bounds))
  })
  ipcMain.handle(PLATFORM_IPC.bounds, (event, bounds: unknown) => {
    assertMain(event)
    platformView.setBounds(platformBounds(bounds))
  })
  ipcMain.handle(PLATFORM_IPC.close, event => {
    assertMain(event)
    platformView.close()
  })
  let rewriteLoopbackSockets = true
  window.once('closed', () => { rewriteLoopbackSockets = false })
  session.defaultSession.webRequest.onBeforeSendHeaders(LOOPBACK_SOCKET_FILTER, (details, callback) => {
    callback(loopbackSocketHeaderPatch({
      hostUrl: hostUrl(),
      cookie: hostCookie(),
      requestUrl: details.url,
      requestHeaders: details.requestHeaders,
      webContentsId: details.webContentsId,
      window: rewriteLoopbackSockets ? mainWindow : undefined
    }))
  })
  focusExistingInstance = showMainWindow
  app.on('activate', () => { showMainWindow() })
  let quitCleanupComplete = false
  const finishQuit = (): void => {
    if (quitting) return
    quitting = true
    quitConfirmation.dispose()
    crashUpload.markCleanExit()
    if (windowsTray !== undefined && !windowsTray.isDestroyed()) windowsTray.destroy()
    windowsTray = undefined
    stability.dispose()
    desktopStorage.flushSync()
    windowState?.flushSync()
    // Safe Mode has no phone bridge. Each step is awaited on its own so
    // closing the Host and the second quit still run.
    void runQuitSteps([
      () => disposeFileDrag(),
      () => stopOperationReports(),
      () => operationJournal.drain(500),
      () => mobileBridge?.stop(),
      () => backend.close(),
      () => disposeDesktopProduct()
    ]).finally(() => {
      quitCleanupComplete = true
      app.quit()
    })
  }
  app.on('before-quit', event => {
    if (quitting) {
      if (!quitCleanupComplete && !installingUpdate) event.preventDefault()
      return
    }
    event.preventDefault()
    if (skipQuitConfirmation || sessionEnding) { finishQuit(); return }
    void quitConfirmation.confirm().then(approved => {
      if (approved) finishQuit()
    }).catch((error: unknown) => { console.error('desktop quit: confirmation failed', error) })
  })
  if (!await continueAfterHostStartup(startup, {
    intake: hostFailures,
    ready: () => !quitting && !window.isDestroyed() && backend.state.phase === 'ready' && bootSession.ready !== undefined
  })) return
  hostReady = true
  backendReady = true
  await discardStaleStorageDowngradeSnapshots(dshHome)
  if (app.isPackaged) startAutomaticUpdateChecks(() => hostReady && !quitting && !safeMode)
  if (hostUrl() === undefined) throw new Error('Desktop Host is unavailable')
  if (mobileBridge !== undefined) {
    void mobileBridge.start().catch((error: unknown) => { console.error(error) })
  }
  const opened = await loadDesktopPage(window, `${SCHEME}://app/`)
  if (!opened) {
    if (!quitting && !stability.blocksNavigation()) stability.processRecovery.start('window')
    return
  }
  windowState?.restoreMaximized(window)
  window.show()
  let desktopHealthReports: PluginHealthReport[] = []
  let desktopHealthLoaded = false
  async function loadDesktopHealthReports(): Promise<readonly PluginHealthReport[]> {
    if (desktopHealthLoaded) return desktopHealthReports
    const locale = legacyLocale(menuLocale)
    const runtimeVersion = bundledHarnessVersion(app.getAppPath()) ?? app.getVersion()
    const names = await listInstalledProfilePlugins(dshHome, DESKTOP_PROFILE)
    desktopHealthReports = await Promise.all(names.map(async name => evaluatePluginMarketCompatibility({
      packageName: name,
      installedVersion: await installedPluginVersion(dshHome, DESKTOP_PROFILE, name),
      currentRuntimeVersion: runtimeVersion,
      timeoutMs: 2_500,
      locale
    })))
    desktopHealthLoaded = true
    return desktopHealthReports
  }
  async function revealPath(path: string, success: string): Promise<{ ok: boolean; notice: string }> {
    const error = await shell.openPath(path)
    if (error !== '') return { ok: false, notice: error }
    return { ok: true, notice: success }
  }
  async function confirmMaintenance(message: string, confirmLabel: string): Promise<boolean> {
    const locale = legacyLocale(menuLocale)
    const result = await dialog.showMessageBox(window, {
      type: 'warning',
      message,
      buttons: [locale === 'zh' ? '取消' : 'Cancel', confirmLabel],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    return result.response === 1
  }
  async function upgradeDesktopPlugins(plugins: readonly string[]): Promise<{ ok: boolean; notice: string }> {
    const locale = legacyLocale(menuLocale)
    const targets = upgradeTargets(plugins, await loadDesktopHealthReports())
    if (targets.length === 0) {
      return {
        ok: false,
        notice: locale === 'zh' ? '所选插件没有可升级的兼容版本。' : 'No compatible upgrade candidate found for selected plugins.'
      }
    }
    const pnpm = pnpmEntryPath(app.getAppPath(), existsSync)
    if (pnpm === undefined) {
      return { ok: false, notice: locale === 'zh' ? '找不到 pnpm，不能升级插件。' : 'pnpm is unavailable, so the plugin cannot be upgraded.' }
    }
    const failed: string[] = []
    for (const target of targets) {
      const result = await upgradePluginToGeneration({
        dshHome,
        pluginName: target.name,
        targetVersion: target.version,
        profile: DESKTOP_PROFILE,
        nodeExecutablePath: electronNodeExecutable(process.execPath),
        pnpmEntryPath: pnpm,
        pnpmRunnerPath: pluginPnpmRunnerPath(app.getAppPath()),
        hideConsoleBootstrapPath: packagedPagePath('windows-hide-console-import.mjs'),
        note: line => { console.info(line) }
      })
      if (!result.ok) failed.push(target.name)
    }
    desktopHealthLoaded = false
    if (failed.length === 0) {
      return {
        ok: true,
        notice: locale === 'zh'
          ? `成功升级 ${targets.length} 个插件。退出安全模式后生效。`
          : `Upgraded ${targets.length} plugin${targets.length === 1 ? '' : 's'}. They load after you exit Safe Mode.`
      }
    }
    return {
      ok: false,
      notice: locale === 'zh' ? `以下插件未能升级：${failed.join('、')}` : `These plugins could not be upgraded: ${failed.join(', ')}`
    }
  }
  async function changeBackup(removalId: string, kind: 'restore' | 'delete'): Promise<{ ok: boolean; notice: string }> {
    const locale = legacyLocale(menuLocale)
    const backup = await resolvePluginRemovalBackup(dshHome, removalId)
    if (backup === undefined) {
      return { ok: false, notice: locale === 'zh' ? '这份恢复备份已不存在。' : 'This recovery backup no longer exists.' }
    }
    if (kind === 'restore' && backup.canRestore !== true) {
      return {
        ok: false,
        notice: locale === 'zh'
          ? `这份备份无法自动恢复：${backup.integrityDetail ?? '恢复材料不存在或不完整'}`
          : `This backup cannot be restored automatically: ${backup.integrityDetail ?? 'recovery material is missing or incomplete'}`
      }
    }
    const confirmed = await confirmMaintenance(
      kind === 'restore'
        ? (locale === 'zh' ? `从这份备份恢复 ${backup.pluginName}？` : `Restore ${backup.pluginName} from this backup?`)
        : (locale === 'zh' ? `永久删除 ${backup.pluginName} 的这份恢复备份？` : `Permanently delete this recovery backup for ${backup.pluginName}?`),
      kind === 'restore' ? (locale === 'zh' ? '恢复' : 'Restore') : (locale === 'zh' ? '永久删除' : 'Delete permanently')
    )
    if (!confirmed) {
      return {
        ok: true,
        notice: kind === 'restore'
          ? (locale === 'zh' ? '未恢复插件，备份保持不变。' : 'The plugin was not restored; the backup is unchanged.')
          : (locale === 'zh' ? '已保留恢复备份。' : 'The recovery backup was kept.')
      }
    }
    const result = kind === 'restore'
      ? await restorePluginRemovalBackup(dshHome, removalId, line => { console.info(line) })
      : await cleanupVerifiedRemovalBackup(dshHome, removalId, line => { console.info(line) })
    if (!result.ok) {
      return {
        ok: false,
        notice: locale === 'zh'
          ? `${kind === 'restore' ? '恢复失败' : '备份未删除'}：${result.reason ?? '未知错误'}`
          : `${kind === 'restore' ? 'Restore failed' : 'Backup kept'}: ${result.reason ?? 'unknown error'}`
      }
    }
    return {
      ok: true,
      notice: kind === 'restore'
        ? (locale === 'zh' ? `已恢复 ${backup.pluginName}。退出安全模式后验证。` : `Restored ${backup.pluginName}. Exit Safe Mode to verify it.`)
        : (locale === 'zh' ? `已永久删除 ${backup.pluginName} 的这份恢复备份。` : `Permanently deleted the recovery backup for ${backup.pluginName}.`)
    }
  }
  if (safeMode) {
    const profileMaintenance = new ShellProfileMaintenance({
      dshHome, runtimeDir,
      activeProfiles: () => [SAFE_MODE_PROFILE],
      note: line => { console.info(line); harnessLog.note(line) },
      packageRuntime: () => {
        const pnpm = pnpmEntryPath(runtimeDir, existsSync)
        if (pnpm === undefined) throw new Error('Bundled pnpm is unavailable for Profile maintenance')
        return {
          dshHome, nodeExecutablePath: electronNodeExecutable(process.execPath),
          pnpmEntryPath: pnpm, pnpmRunnerPath: pluginPnpmRunnerPath(runtimeDir),
          hideConsoleBootstrapPath: packagedPagePath('windows-hide-console-import.mjs'),
          environment: hostEnvironment
        }
      }
    })
    void runSafeModeManager({
      dshHome,
      profile: DESKTOP_PROFILE,
      locale: app.getLocale().toLowerCase().startsWith('zh') ? 'zh' : 'en',
      productName: app.getName(),
      theme: nativeTheme.themeSource,
      show: url => {
        if (window.isDestroyed()) return
        window.webContents.send(DESKTOP_IPC.safeModeFrame, url)
      },
      nextAction: () => new Promise(resolve => { waitForSafeModeAction = resolve }),
      quit: () => { app.quit() },
      exitSafeMode,
      loadBackups: async () => (await snapshotPluginRemovalLedger(dshHome)).backups,
      loadHealthReports: () => loadDesktopHealthReports(),
      loadProfiles: async () => {
        const zh = legacyLocale(menuLocale) === 'zh'
        const labels = {
          ready: zh ? '就绪' : 'Ready', 'needs-repair': zh ? '需要维修' : 'Needs repair',
          busy: zh ? '使用中' : 'In use', skipped: zh ? '已跳过' : 'Skipped',
          invalid: zh ? '配置无效' : 'Invalid', error: zh ? '检查失败' : 'Inspection failed'
        }
        return (await profileMaintenance.inspect()).map(report => ({
          name: report.name, status: labels[report.status],
          repairable: report.kind === 'normal' && report.status !== 'busy' && report.status !== 'error',
          detail: [report.detail,
            ...report.conflicts.map(issue => issue.packageName + ': ' + issue.installedVersion + ' → ' + issue.bundledVersion + ' (' + issue.reason + ')'),
            ...(report.missingDependencies.length ? [(zh ? '缺少依赖：' : 'Missing dependencies: ') + report.missingDependencies.join(', ')] : [])
          ].filter(Boolean).join('\n')
        }))
      },
      repairProfiles: async selection => {
        const zh = legacyLocale(menuLocale) === 'zh'
        const names = selection === 'all' ? (zh ? '全部普通 Profile' : 'all normal Profiles') : selection.join(', ')
        if (!await confirmMaintenance(
          zh ? '对 ' + names + ' 执行增量依赖修复？现有依赖树和锁文件将保留供 pnpm 更新，可能下载缺失依赖并运行安装脚本。使用中的 Profile 会跳过。'
            : 'Incrementally repair ' + names + '? The existing tree and lockfile are retained for pnpm updates. Missing dependencies may download and installation scripts may run. Profiles in use are skipped.',
          zh ? '修复依赖' : 'Repair dependencies'
        )) return { ok: true, notice: zh ? '已取消，依赖未修改。' : 'Cancelled; dependencies were not changed.' }
        const results = await profileMaintenance.repair(selection)
        return {
          ok: results.every(result => result.status === 'repaired'),
          notice: results.length ? results.map(result => result.name + ': ' + (result.status === 'repaired' ? (zh ? '依赖复检完成；运行时需退出安全模式后验证' : 'Dependencies checked; runtime validation requires leaving Safe Mode') : (result.detail ?? result.status))).join('\n')
            : (zh ? '没有可维修的普通 Profile。' : 'No normal Profiles are available for repair.')
        }
      },
      upgradePlugins: plugins => upgradeDesktopPlugins(plugins),
      openRecoveryDirectory: () => revealPath(dshHome, app.getLocale().toLowerCase().startsWith('zh')
        ? '已打开 Profile 恢复材料目录。'
        : 'Opened the Profile recovery material folder.'),
      openBackup: async removalId => {
        const locale = legacyLocale(menuLocale)
        const backup = await resolvePluginRemovalBackup(dshHome, removalId)
        if (backup === undefined) {
          return { ok: false, notice: locale === 'zh' ? '这份恢复备份已不存在。' : 'This recovery backup no longer exists.' }
        }
        return revealPath(backup.backupDirectory, locale === 'zh'
          ? `已打开 ${backup.pluginName} 的恢复备份。`
          : `Opened the recovery backup for ${backup.pluginName}.`)
      },
      restoreBackup: removalId => changeBackup(removalId, 'restore'),
      deleteBackup: removalId => changeBackup(removalId, 'delete'),
      openAgent: prompt => openRepairAgent(
        prompt ?? safeModeRepairPrompt(app.getLocale().toLowerCase().startsWith('zh') ? 'zh' : 'en'),
        true
      ),
      isQuitting: () => quitting || window.isDestroyed()
    }).catch((error: unknown) => { void reportFatal(error) })
  }
}

void main().catch((error: unknown) => {
  console.error(error)
  reportStartupFailure(error)
  void app.whenReady().catch(() => undefined).then(() => reportFatal(error, 'main')).finally(() => { app.exit(1) })
})
