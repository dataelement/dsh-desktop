import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, protocol, session } from 'electron'
import { DesktopHostProcess } from '../../src/main/shell/backend/host-process'
import { DesktopBootSession } from '../../src/main/shell/backend/boot-session'
import { dispatchAppDocument } from '../../src/main/shell/window/web-document'
import { assertDesktopSender, DESKTOP_IPC, SCHEME } from '../../src/main/shell/window/ipc'
import { writeDesktopProductPatch } from '../../src/main/shell/product-patch'
import { ensureSafeModeProfile, SAFE_MODE_PROFILE } from '../../src/main/recovery/safe-mode-profile'
import { SAFE_MODE_RENDERER_FLAG } from '../../src/main/shell/mobile-pairing'
import { savedDesktopLocaleValue } from '../../src/main/shell/desktop-locale-preference'
import { installDesktopShortcuts } from '../../src/main/shell/keyboard'
import { LOOPBACK_SOCKET_FILTER, loopbackSocketHeaderPatch } from '../../src/main/shell/window/loopback-socket-headers'

const root = process.env.DSH_AUTH_UI_ROOT
const temporary = process.env.DSH_AUTH_UI_TEMP
if (root === undefined || temporary === undefined) throw new Error('Native fixture directories required')
for (const name of ['userData', 'logs', 'crashDumps'] as const) {
  const path = join(temporary, name)
  mkdirSync(path, { recursive: true })
  app.setPath(name, path)
}
const home = join(temporary, 'harness')
process.env.DSH_HOME = home
app.on('window-all-closed', () => undefined)
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }])
const boot = new DesktopBootSession()
const frontend = join(root, 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist')
const errors: string[] = []
let window: BrowserWindow | undefined
let host: DesktopHostProcess | undefined
let safeMode = false
let failingHost: DesktopHostProcess | undefined
const watchdog = setTimeout(() => { console.error('Native authentication UI deadline exceeded'); app.exit(2) }, 140_000)
ipcMain.on('dsh:storage-load-sync', event => { event.returnValue = {} })
ipcMain.on('dsh:storage-sync', () => undefined)
ipcMain.handle('updates:status', () => ({ phase: 'idle' }))
ipcMain.handle(DESKTOP_IPC.localeBootstrap, async () => ({ languages: [...app.getPreferredSystemLanguages()],
  preference: await savedDesktopLocaleValue(home, safeMode ? SAFE_MODE_PROFILE : 'desktop') ?? null }))
ipcMain.handle(DESKTOP_IPC.nativeThemeSet, () => undefined)
ipcMain.handle('desktop-titlebar:set-theme', () => undefined)
ipcMain.handle(DESKTOP_IPC.mobileStatus, () => ({ connected: false }))
ipcMain.handle(DESKTOP_IPC.repairDraftGet, () => ({}))
const shortcuts = installDesktopShortcuts(() => window, app.getPath('userData'), process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux', () => undefined)
ipcMain.handle(DESKTOP_IPC.boot, event => {
  assertDesktopSender(event, ['app'])
  assert.equal(event.sender.id, window?.webContents.id)
  assert.equal(event.senderFrame, event.sender.mainFrame)
  return boot.readBoot()
})
ipcMain.handle(DESKTOP_IPC.bootFailed, (event, message: unknown) => {
  assertDesktopSender(event, ['app'])
  errors.push(typeof message === 'string' ? message : 'Non-text boot failure')
})
async function mount(mode: string, safe: boolean): Promise<void> {
  window = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: {
    preload: join(root ?? '', 'out', 'preload', 'app.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true,
    additionalArguments: safe ? [SAFE_MODE_RENDERER_FLAG] : []
  } })
  shortcuts.attach(window)
  window.webContents.on('preload-error', (_event, _path, error) => { errors.push(error.message) })
  window.webContents.on('console-message', event => {
    if (event.level === 'error' && !event.message.includes('Electron Security Warning')) errors.push(event.message)
  })
  await window.loadURL('dsh-app://app/')
  const result: { cookie: string; serializedBoot: string; loaderMode: string; composerCount: number; mobile: string } = await window.webContents.executeJavaScript("new Promise((resolve, reject) => { const deadline = Date.now() + 35000; const timer = setInterval(async () => { const inputs = [...document.querySelectorAll('[data-composer-card] [data-composer-input][role=\"textbox\"][aria-multiline=\"true\"]')].filter(element => { const rect = element.getBoundingClientRect(); return element.checkVisibility({checkOpacity:true, checkVisibilityCSS:true}) && rect.width > 100 && rect.height > 20 && rect.top >= 0 && rect.bottom <= innerHeight }); if (window.__ModuleLoader__?.mode !== 'queue' && inputs.length === 1) { clearInterval(timer); resolve({cookie:document.cookie, serializedBoot:JSON.stringify(await dshDesktopBoot.ready()), loaderMode:window.__ModuleLoader__?.mode, composerCount:inputs.length, mobile:typeof dshDesktop.openMobilePairing}) } else if (Date.now() > deadline) { clearInterval(timer); reject(new Error('Composer/bootstrap did not mount: ' + document.body.innerText.slice(0,1000))) } }, 100) })")
  assert.equal(result.composerCount, 1)
  assert.equal(result.loaderMode, 'live')
  assert.equal(result.cookie.length === 0, true, 'Renderer cookie jar must stay empty')
  assert.equal(result.mobile, safe ? 'undefined' : 'function')
  const cookie = boot.ready?.cookie
  assert.ok(cookie)
  assert.equal(result.serializedBoot.includes(cookie.slice(cookie.indexOf('=') + 1)), false)
  assert.equal((await session.defaultSession.cookies.get({})).some(item => item.name.startsWith('dsh-')), false)
  assert.deepEqual(errors, [])
  console.log('PASS ' + mode + ' bootstrap-active composer-visible cookie-main-only')
}
async function start(safe: boolean): Promise<void> {
  safeMode = safe
  const generation = boot.suspend()
  const profile = safe ? await ensureSafeModeProfile(home, 'desktop') : join(home, 'profiles', 'desktop')
  if (!safe) {
    await mkdir(profile, { recursive: true })
    await writeFile(join(profile, 'package.json'), JSON.stringify({ name: 'dsh-profile-desktop', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } }))
    await writeFile(join(profile, 'cordis.yml'), '[]\n')
    await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
  }
  const current = new DesktopHostProcess({ node: process.execPath, entry: join(root ?? '', 'out/main/host.js'), runtimeDir: root ?? '', projectDir: profile,
    dshHome: home, profile: safe ? SAFE_MODE_PROFILE : 'desktop', primaryRuntime: join(temporary ?? '', 'unused-runtime'),
    environment: { DSH_DESKTOP_PATCH_FILE: await writeDesktopProductPatch(home, safe ? 'safe' : 'desktop') }
  })
  host = current
  const attempt = (async () => {
    const ready = await current.start()
    assert.equal(new URL(ready.url).search, '')
    assert.equal((await fetch(ready.url)).status, 401)
    const cookie = await current.readyCookie()
    boot.publish(generation, {
      url: ready.url, injections: ready.injections ?? [], cookie,
      refreshInjections: () => (failingHost ?? current).refreshBootInjections()
    })
  })()
  boot.track(attempt)
  await attempt
}
async function verifyRetry(owner: BrowserWindow): Promise<void> {
  // The fixture ignores the first refresh and explicitly rejects the second.
  const child = new DesktopHostProcess({ node: process.execPath, entry: join(root ?? '', 'test/host/fixtures/host-child.mjs'),
    runtimeDir: home, projectDir: home, dshHome: home, environment: { FIXTURE_MODE: 'refresh-errors' } })
  try {
    await child.start()
    failingHost = child
    // Navigate from a settled document, not while the previous renderer is registering plugins.
    await new Promise(resolve => setTimeout(resolve, 1500))
    await owner.loadURL('dsh-app://app/')
    await waitForVisible(owner, '[data-dsh-boot] #dsh-boot-retry button')
    assert.equal(await owner.webContents.executeJavaScript('document.querySelector("dialog[open]") === null && document.querySelector("[data-dsh-boot-spinner]").hidden'), true)
    await owner.webContents.executeJavaScript('document.querySelector("#dsh-boot-retry button").click()')
    await waitForVisible(owner, '#dsh-boot-retry button')
    failingHost = undefined
    await owner.webContents.executeJavaScript('document.querySelector("#dsh-boot-retry button").click()')
    await waitForVisible(owner, '[data-composer-card] [data-composer-input][role="textbox"]')
    assert.equal(await owner.webContents.executeJavaScript('document.querySelector("#dsh-boot-retry") === null'), true)
    assert.deepEqual(errors, [])
    console.log('PASS refresh-retry')
  } finally {
    failingHost = undefined
    await child.stop()
  }
}

async function waitForVisible(owner: BrowserWindow, selector: string): Promise<void> {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (await owner.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(selector)})?.checkVisibility({checkOpacity:true, checkVisibilityCSS:true})`)) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('Not visible: ' + selector)
}

async function run(): Promise<void> {
  await app.whenReady()
  protocol.handle(SCHEME, request => dispatchAppDocument(request, boot.documentTarget(frontend)))
  session.defaultSession.webRequest.onBeforeSendHeaders(LOOPBACK_SOCKET_FILTER, (details, callback) => {
    const ready = boot.ready
    callback(loopbackSocketHeaderPatch({
      hostUrl: ready?.url,
      cookie: ready?.cookie,
      requestUrl: details.url,
      requestHeaders: details.requestHeaders,
      webContentsId: details.webContentsId,
      window
    }))
  })
  await start(false)
  await mount('normal', false)
  assert.ok(window)
  await verifyRetry(window)
  const old = boot.ready
  assert.ok(old)
  const staleGeneration = boot.capture()
  window?.destroy()
  boot.suspend()
  assert.equal((await dispatchAppDocument(new Request('dsh-app://app/api/desktop/boot'), boot.documentTarget(frontend))).status, 503)
  await assert.rejects(boot.readBoot(), /unavailable/)
  boot.publish(staleGeneration, old)
  assert.equal(boot.documentTarget(frontend).cookie, undefined)
  console.log('PASS stale-generation-rejected')
  await host?.stop()
  await start(false)
  assert.equal(boot.ready?.cookie === old.cookie, false, 'Restart must rotate the private credential')
  const current = boot.ready
  assert.ok(current)
  assert.equal((await fetch(current.url, { headers: { cookie: old.cookie } })).status, 401)
  console.log('PASS credential-rotation')
  await mount('restart', false)
  window?.destroy()
  boot.suspend()
  await host?.stop()
  await start(true)
  await mount('safe', true)
}
void run().then(async () => {
  window?.destroy(); boot.suspend(); await host?.stop(); clearTimeout(watchdog); app.exit(0)
}).catch(async (error: unknown) => {
  console.error(error, JSON.stringify(errors))
  if (window && !window.isDestroyed()) console.error(await window.webContents.executeJavaScript("JSON.stringify({loader:window.__ModuleLoader__?.mode,scripts:[...document.scripts].map(s=>s.src),boot:typeof dshDesktopBoot,bridge:typeof dshDesktop})"))
  window?.destroy(); boot.suspend(); await host?.stop(); clearTimeout(watchdog); app.exit(1)
})
