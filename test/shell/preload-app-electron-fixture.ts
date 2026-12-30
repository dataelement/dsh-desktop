import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, protocol } from 'electron'
import { openAfterSplash } from '../../src/main/shell/splash-page'
import { DESKTOP_IPC } from '../../src/main/shell/window/ipc'

const root = process.env.DSH_PRELOAD_FIXTURE_ROOT
if (root === undefined) throw new Error('Fixture root required')
for (const name of ['userData', 'logs', 'crashDumps'] as const) {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  app.setPath(name, path)
}
app.on('window-all-closed', () => undefined)
protocol.registerSchemesAsPrivileged(['dsh-app', 'dsh-desktop'].map(scheme => ({
  scheme, privileges: { standard: true, secure: true, supportFetchAPI: true }
})))
ipcMain.on('dsh:storage-load-sync', event => { event.returnValue = {} })
ipcMain.handle('updates:status', () => ({}))
ipcMain.handle('desktop-titlebar:set-theme', () => undefined)
const watchdog = setTimeout(() => app.exit(2), 40_000)

async function evaluate(window: BrowserWindow, script: string): Promise<unknown> {
  return window.webContents.executeJavaScript(script, true)
}
async function waitFor(window: BrowserWindow, script: string): Promise<void> {
  const deadline = Date.now() + 5_000
  let detail = 'pending'
  while (Date.now() < deadline) {
    // A guest or subframe can throw until it is attached and same-origin. That is not ready yet.
    const result = await evaluate(window, `(() => { try { return Boolean(${script}) ? 'ready' : '' } catch (error) { return error instanceof Error ? error.name + ': ' + error.message : String(error) } })()`)
    if (result === 'ready') return
    if (typeof result === 'string' && result !== '') detail = result
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out: ${script} (${detail})`)
}
async function open(host = 'app'): Promise<BrowserWindow> {
  const window = new BrowserWindow({ show: false, webPreferences: {
    preload: join(root ?? '', 'preload.cjs'), contextIsolation: true, sandbox: true, webviewTag: true
  } })
  window.webContents.on('preload-error', (_event, _path, error) => { console.error(error) })
  await window.loadURL(`dsh-app://${host}/index.html`)
  return window
}

async function checkSplashHistory(): Promise<void> {
  const window = new BrowserWindow({ show: false })
  const splash = join(app.getPath('userData'), 'splash.html')
  writeFileSync(splash, '<title>Waiting</title>')
  await window.loadFile(splash, { query: { productName: 'Desktop' } })
  const loadApp = async (): Promise<boolean> => {
    await window.loadURL('dsh-app://app/index.html')
    await evaluate(window, "document.querySelector('input').value = 'draft'")
    return true
  }
  const history = window.webContents.navigationHistory
  assert.equal(await openAfterSplash(window, splash, loadApp, () => false), true)
  assert.equal(history.canGoBack(), false, 'Back must not return to the splash page')
  assert.equal(await evaluate(window, "document.querySelector('input').value"), 'draft')

  // A failed load or superseded restart must leave navigation to the current owner.
  await window.loadFile(splash)
  assert.equal(await openAfterSplash(window, splash, async () => false, () => false), false)
  assert.equal(history.canGoBack(), true)
  assert.equal(await openAfterSplash(window, splash, loadApp, () => true), false)
  assert.equal(history.canGoBack(), true)

  // The restarted app can push a route before the initial load resolves.
  await window.loadFile(splash)
  await openAfterSplash(window, splash, async () => {
    await loadApp()
    await evaluate(window, "history.pushState(null, '', '#chat')")
    return true
  }, () => false)
  assert.equal(history.length(), 2)
  history.goBack()
  await waitFor(window, "location.href === 'dsh-app://app/index.html'")
  assert.equal(history.canGoBack(), false)
  assert.equal(history.canGoForward(), true)
  assert.equal(await evaluate(window, "document.querySelector('input').value"), 'draft')
  history.goForward()
  await waitFor(window, "location.hash === '#chat'")
  window.destroy()
  console.log('PASS splash-history')
}

async function run(): Promise<void> {
  await app.whenReady()
  protocol.handle('dsh-app', () => new Response('<!doctype html><html><body><input id=app-input></body></html>', { headers: { 'content-type': 'text/html' } }))
  protocol.handle('dsh-desktop', () => new Response('<!doctype html><title>Safe Mode fixture</title>', { headers: { 'content-type': 'text/html' } }))
  assert.match(process.versions.electron ?? '', /^44\./)
  await checkSplashHistory()
  const window = await open()
  assert.equal(await evaluate(window, 'typeof navigation.addEventListener'), 'function')
  console.log('PASS electron-44-navigation-api', process.versions.electron)
  let willNavigate = 0
  window.webContents.on('will-navigate', () => { willNavigate += 1 })
  for (const target of ['about:blank', 'about:blank#lease', 'about:srcdoc']) {
    const result = await evaluate(window, `(async () => { try { await navigation.navigate(${JSON.stringify(target)}).finished; return 'committed' } catch (error) { return error.name } })()`)
    assert.equal(result, 'AbortError', target)
    assert.equal(window.webContents.getURL(), 'dsh-app://app/index.html')
  }
  await evaluate(window, `window.aboutEvents = []; navigation.addEventListener('navigate', event => { if (event.destination.url.startsWith('about:')) aboutEvents.push(event.defaultPrevented) }); location.href = 'about:blank#location'; true`)
  assert.deepEqual(await evaluate(window, 'aboutEvents'), [true])
  assert.equal(window.webContents.getURL(), 'dsh-app://app/index.html')
  assert.equal(willNavigate, 0)
  await evaluate(window, "location.hash = 'allowed'; true")
  await waitFor(window, "location.hash === '#allowed'")
  console.log('PASS about-navigation')

  await evaluate(window, `window.inputs = []; window.unsubscribe = dshDesktop.keyboard.subscribe(input => inputs.push(input));
    const frame = document.createElement('iframe'); frame.id = 'frame'; frame.name = 'shared'; frame.dataset.sidebarBrowserFrame = ''; document.body.append(frame);
    const guest = document.createElement('webview'); guest.id = 'guest'; guest.setAttribute('name', 'shared'); guest.setAttribute('data-sidebar-browser-frame', ''); guest.src = 'about:blank#lease'; guest.style = 'width:300px;height:150px'; document.body.append(guest); true`)
  await waitFor(window, "document.getElementById('guest').getWebContentsId() > 0")
  async function input(kind: string, frameName: string, accepted: boolean): Promise<void> {
    await evaluate(window, 'inputs.length = 0')
    window.webContents.send(DESKTOP_IPC.shortcutsInput, { kind, frameName, code: 'KeyK', control: false, alt: false, shift: false, meta: true, repeat: false, revision: 'fixture-revision' })
    await evaluate(window, 'new Promise(resolve => setTimeout(resolve, 40))')
    assert.equal(await evaluate(window, 'inputs.length'), accepted ? 1 : 0, `${kind}:${frameName}`)
  }
  await evaluate(window, "document.getElementById('guest').focus(); true")
  await waitFor(window, "document.activeElement.id === 'guest'")
  await input('webview', 'shared', true)
  await input('iframe', 'shared', false)
  await input('webview', '', false)
  await input('webview', 'other', false)
  await evaluate(window, "document.getElementById('guest').removeAttribute('data-sidebar-browser-frame'); true")
  await input('webview', 'shared', false)
  await evaluate(window, "document.getElementById('guest').setAttribute('data-html-preview', ''); true")
  await input('webview', 'shared', false)
  await evaluate(window, "document.getElementById('frame').focus(); true")
  await input('iframe', 'shared', true)
  await input('webview', 'shared', false)
  await input('iframe', '', false)
  await input('iframe', 'other', false)
  await evaluate(window, "document.getElementById('frame').removeAttribute('data-sidebar-browser-frame'); true")
  await input('iframe', 'shared', false)
  await evaluate(window, "document.getElementById('frame').setAttribute('data-html-preview', ''); true")
  await input('iframe', 'shared', true)
  await evaluate(window, "document.getElementById('frame').remove(); true")
  await input('iframe', 'shared', false)
  await input('keyboard', '', true)
  await evaluate(window, "document.getElementById('guest').remove(); true")
  await input('webview', 'shared', false)
  await evaluate(window, 'unsubscribe(); true')
  await input('keyboard', '', false)
  console.log('PASS guest-focus')

  await evaluate(window, `const recovery = document.createElement('iframe'); recovery.id = 'recovery'; recovery.src = 'dsh-app://app/recovery'; document.body.append(recovery); true`)
  await waitFor(window, "document.getElementById('recovery').contentWindow.location.href === 'dsh-app://app/recovery' && document.getElementById('recovery').contentDocument?.readyState === 'complete'")
  await evaluate(window, `document.getElementById('recovery').contentWindow.location.href = 'about:blank#recovery'; true`)
  await waitFor(window, "document.getElementById('recovery').contentWindow.location.href === 'about:blank#recovery'")
  const safeModeLoaded = new Promise<void>(resolve => {
    const onFrameLoaded = (): void => {
      if (!window.webContents.mainFrame.frames.some(frame => frame.url === 'dsh-desktop://desktop/safe-mode.html')) return
      window.webContents.removeListener('did-frame-finish-load', onFrameLoaded)
      resolve()
    }
    window.webContents.on('did-frame-finish-load', onFrameLoaded)
  })
  window.webContents.send(DESKTOP_IPC.safeModeFrame, 'dsh-desktop://desktop/safe-mode.html')
  await safeModeLoaded
  await evaluate(window, "document.querySelector('#dsh-desktop-safe-mode-frame iframe').src = 'about:blank#safe-mode'; true")
  await waitFor(window, "document.querySelector('#dsh-desktop-safe-mode-frame iframe').contentWindow.location.href === 'about:blank#safe-mode'")
  window.webContents.send(DESKTOP_IPC.safeModeFrame, undefined)
  await waitFor(window, "document.getElementById('dsh-desktop-safe-mode-frame') === null")
  console.log('PASS iframe-recovery')
  const guestWindow = await open('guest')
  await evaluate(guestWindow, "navigation.navigate('about:blank#lease'); true")
  await waitFor(guestWindow, "location.href === 'about:blank#lease'")
  guestWindow.destroy()
  console.log('PASS origin-scope')

  await evaluate(window, 'preloadFixture.remount(); preloadFixture.remount(); true')
  assert.equal(await evaluate(window, `(async () => { try { await navigation.navigate('about:blank').finished } catch (error) { return error.name } })()`), 'AbortError')
  await evaluate(window, 'preloadFixture.dispose(); true')
  await evaluate(window, "navigation.navigate('about:blank#disposed'); true")
  await waitFor(window, "location.href === 'about:blank#disposed'")
  window.destroy()
  const fallback = await open()
  await evaluate(fallback, 'preloadFixture.withoutNavigation(); true')
  await evaluate(fallback, "location.href = 'about:blank#fallback'; true")
  await waitFor(fallback, "location.href === 'about:blank#fallback'")
  fallback.destroy()
  console.log('PASS cleanup-fallback')
}
void run().then(() => { clearTimeout(watchdog); app.exit(0) }, error => { console.error(error); clearTimeout(watchdog); app.exit(1) })
