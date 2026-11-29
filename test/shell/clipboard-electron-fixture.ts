import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { app, BrowserWindow, clipboard, nativeTheme, protocol, session, type Session, type WebFrameMain } from 'electron'
import { secureWindow } from '../../src/main/security'
import { installWindowPermissions } from '../../src/main/window-permissions'
import { createMainWindowFromSource } from './main-window-factory-fixture'

const root = process.env.DSH_CLIPBOARD_FIXTURE_ROOT
const source = process.env.DSH_CLIPBOARD_APP_SOURCE
if (root === undefined || source === undefined) throw new Error('Clipboard fixture paths are required')
const appSource = source
app.setName('DSH Clipboard Test')
for (const name of ['userData', 'logs', 'crashDumps'] as const) {
  mkdirSync(join(root, name), { recursive: true })
  app.setPath(name, join(root, name))
}
protocol.registerSchemesAsPrivileged([{ scheme: 'dsh-app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])
app.on('window-all-closed', () => undefined)
const watchdog = setTimeout(() => { console.error('Clipboard fixture watchdog expired'); app.exit(2) }, 35_000)
const traces: unknown[] = []
type CopyResult = { stage: string, ok: boolean, error?: string, focused: boolean, copied: boolean, unchanged: boolean, actual: string, elapsedMs: number }
const results: CopyResult[] = []

function tracePermissions(target: Session): void {
  const check = target.setPermissionCheckHandler.bind(target)
  target.setPermissionCheckHandler = handler => check(handler === null ? null : (contents, permission, origin, details) => {
    const allowed = handler(contents, permission, origin, details)
    traces.push({ kind: 'check', owner: contents?.id, permission, origin, ...details, allowed })
    return allowed
  })
  const request = target.setPermissionRequestHandler.bind(target)
  target.setPermissionRequestHandler = handler => request(handler === null ? null : (contents, permission, callback, details) => {
    handler(contents, permission, allowed => {
      traces.push({ kind: 'request', owner: contents.id, permission, ...details, allowed })
      callback(allowed)
    }, details)
  })
}

async function focus(window: BrowserWindow): Promise<void> {
  window.show()
  app.focus({ steal: true })
  window.focus()
  const deadline = Date.now() + 3_000
  do {
    if (await window.webContents.executeJavaScript('document.hasFocus()')) return
    await new Promise(resolve => setTimeout(resolve, 30))
  } while (Date.now() < deadline)
  throw new Error('Clipboard control window could not receive focus')
}

async function write(window: BrowserWindow, stage: string, frame?: WebFrameMain): Promise<CopyResult> {
  await focus(window)
  if (frame !== undefined) await frame.executeJavaScript('window.focus()', true)
  const value = `dsh-clipboard-${stage}`
  await clipboard.writeText('unchanged')
  assert.equal(await clipboard.readText(), 'unchanged', 'The runner clipboard must accept the control value')
  const code = `(async () => {
    try { await navigator.clipboard.writeText(${JSON.stringify(value)}); return { ok: true, focused: document.hasFocus() } }
    catch (error) { return { ok: false, error: String(error), focused: document.hasFocus() } }
  })()`
  const result: { ok: boolean, error?: string, focused: boolean } = await (frame ?? window.webContents).executeJavaScript(code, true)
  const started = Date.now()
  let actual = await clipboard.readText()
  // Renderer completion can precede the native clipboard commit observed by the main process.
  while (result.ok && actual !== value && Date.now() - started < 2_000) {
    await new Promise(resolve => setTimeout(resolve, 20))
    actual = await clipboard.readText()
  }
  const outcome = { stage, ...result, copied: actual === value, unchanged: actual === 'unchanged', actual, elapsedMs: Date.now() - started }
  results.push(outcome)
  return outcome
}

function copied(result: CopyResult): void {
  assert.equal(result.ok, true, `Copy denied during ${result.stage}`)
  assert.equal(result.copied, true, `Clipboard did not receive the text during ${result.stage}`)
}

function denied(result: CopyResult): void {
  assert.equal(result.ok, false, `Copy unexpectedly resolved during ${result.stage}`)
  assert.equal(result.unchanged, true, `Denied copy changed the clipboard during ${result.stage}`)
}

async function mainWindow(): Promise<BrowserWindow> {
  const created = await createMainWindowFromSource(appSource, {
    app, BrowserWindow, process, nativeTheme, installWindowPermissions,
    windowState: { getState: () => ({}), validateBounds: () => ({ width: 800, height: 600 }), track: () => undefined },
    MIN_WINDOW_WIDTH: 400, MIN_WINDOW_HEIGHT: 300,
    desktopWindowChrome: () => ({}), usesDesktopCaption: () => false,
    tracksApplicationZoom: () => true, applyMacosWindowBackdrop: () => undefined,
    DESKTOP_IPC: { windowFullscreen: 'test:fullscreen' }, rendererConsole: [],
    readStartupRecoveryNavigation: () => undefined, isStartupRecoveryPageUrl: () => false,
    isWebImportPageUrl: () => false, isSplashPageUrl: () => false, SCHEME: 'dsh-app', URL
  })
  assert.ok(created instanceof BrowserWindow)
  await created.loadURL('dsh-app://app/')
  return created
}

const html = '<!doctype html><title>Clipboard permission test</title><body>Copy test</body>'
const server = createServer((_request, response) => { response.setHeader('Content-Type', 'text/html'); response.end(html) })
app.whenReady().then(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address !== null && typeof address !== 'string')
  const loopback = `http://127.0.0.1:${address.port}/`
  session.defaultSession.protocol.handle('dsh-app', () => new Response(html, { headers: { 'Content-Type': 'text/html' } }))
  tracePermissions(session.defaultSession)

  // A separate legacy session proves that focus, user gesture and the runner clipboard work.
  const control = new BrowserWindow({ show: false, webPreferences: { partition: 'clipboard-control', sandbox: true, contextIsolation: true, nodeIntegration: false } })
  tracePermissions(control.webContents.session)
  secureWindow(control)
  await control.loadURL(loopback)
  copied(await write(control, 'legacy-control'))
  control.destroy()

  const main = await mainWindow()
  const startup = await write(main, 'main-startup')
  const pairing = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  secureWindow(pairing)
  await pairing.loadURL(loopback)
  copied(await write(pairing, 'pairing-own-copy'))
  const opened = await write(main, 'main-pairing-open')
  pairing.destroy()
  const closed = await write(main, 'main-pairing-destroyed')

  const unregistered = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  await unregistered.loadURL('dsh-app://app/')
  denied(await write(unregistered, 'unregistered-window'))
  unregistered.destroy()
  await focus(main)
  const read: boolean = await main.webContents.executeJavaScript('(async () => { try { await navigator.clipboard.readText(); return true } catch { return false } })()', true)
  assert.equal(read, false, 'Clipboard reads must remain denied')

  for (const host of ['app', 'other']) {
    await main.webContents.executeJavaScript(`new Promise(resolve => {
      const frame = document.createElement('iframe'); frame.allow = 'clipboard-write';
      frame.onload = resolve; frame.src = 'dsh-app://${host}/frame'; document.body.append(frame)
    })`)
    const frame = main.webContents.mainFrame.frames.find(item => item.url === `dsh-app://${host}/frame`)
    assert.ok(frame)
    denied(await write(main, `subframe-${host}`, frame))
  }
  main.destroy()
  const replacement = await mainWindow()
  const recreated = await write(replacement, 'main-recreated')
  replacement.destroy()
  console.log('CLIPBOARD-RESULTS', JSON.stringify({ results, traces }))
  for (const result of [startup, opened, closed, recreated]) copied(result)
  console.log('CLIPBOARD-ELECTRON-COMPLETE')
  clearTimeout(watchdog)
  server.close()
  app.exit(0)
}).catch((error: unknown) => {
  console.error(error)
  console.error('CLIPBOARD-RESULTS', JSON.stringify({ results, traces }))
  for (const window of BrowserWindow.getAllWindows()) window.destroy()
  server.close()
  app.exit(1)
})
