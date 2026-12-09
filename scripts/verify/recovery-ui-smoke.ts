import { app, BrowserWindow, ipcMain, shell, desktopCapturer } from 'electron'
import { strict as assert } from 'node:assert'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SAFE_MODE_FRAME_CHANNEL, SAFE_MODE_FRAME_UPDATE_CHANNEL, SafeModeFrame } from '../../src/main/safe-mode-frame'
import { buildSafeModeViewModel } from '../../src/main/safe-mode'
import { buildPluginRecoveryViewModel } from '../../src/main/plugin-recovery-view'
import { WINDOWS_TITLEBAR_HEIGHT } from '../../src/shared/desktop-menu'
import { secureWindow } from '../../src/main/security'

const scale = process.env.RECOVERY_UI_SCALE || '1'
const output = join(process.env.RECOVERY_UI_OUTPUT!, `scale-${scale}`)
mkdirSync(output, { recursive: true })
app.setPath('userData', join(output, 'profile'))
app.commandLine.appendSwitch('force-device-scale-factor', scale)
app.on('window-all-closed', () => {})
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const results: unknown[] = []
const external: string[] = []
shell.openExternal = async url => { external.push(url) }
ipcMain.on('dsh:storage-load-sync', event => { event.returnValue = {} })
ipcMain.on('dsh:storage-sync', () => {})
ipcMain.handle('updates:status', () => ({ phase: 'idle', currentVersion: '0.0.0', manual: false }))
ipcMain.handle('mobile:status', () => ({ connected: false }))
ipcMain.handle('desktop-titlebar:popup-menu', () => {})
ipcMain.handle('desktop-titlebar:set-theme', () => {})

async function capture(contents: Electron.WebContents, path: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeFileSync(path, (await contents.capturePage(undefined, { stayAwake: true })).toPNG())
      return
    } catch (error) {
      if (attempt === 2) throw new Error(`Unable to capture ${path}`, { cause: error })
      await delay(250)
    }
  }
}

async function verifyProfilePicker(contents: Electron.WebContents): Promise<void> {
  const model = buildSafeModeViewModel({ locale: 'zh', plugins: [], profileMaintenance: {
    reports: [
      { name: 'desktop', status: '就绪' },
      { name: 'enterprise', status: '使用中', detail: 'active-in-this-application', repairable: false },
      { name: 'web', status: '需要维修' }
    ],
    canInspect: true, canRepair: true
  } })
  for (const theme of ['light', 'dark']) {
    await contents.loadFile(join(process.cwd(), 'build', 'safe-mode.html'), { query: { state: JSON.stringify(model), theme } })
    contents.focus()
    await contents.executeJavaScript(`(() => {
      const select = document.getElementById('profile-selector');
      select.focus();
      select.showPicker();
    })()`, true)
    await delay(60)
    const picker = await contents.executeJavaScript(`(() => {
      const select = document.getElementById('profile-selector');
      const rows = Array.from(select.options, option => option.getBoundingClientRect());
      return {
        open: select.matches(':open'),
        renderedInPage: rows.every(row => row.height >= 33.5 && row.width > 0 && row.bottom <= visualViewport.height + 0.5),
        profiles: Array.from(select.options, option => [option.value, option.querySelector('.profile-option-status').textContent, option.disabled]),
        detail: select.options[1].querySelector('.profile-option-detail').textContent,
        triggerStatusHidden: getComputedStyle(select.querySelector('selectedcontent .profile-option-status')).display === 'none',
        outsideReports: document.getElementById('profile-reports') !== null,
        value: select.value,
      };
    })()`)
    assert.deepEqual(picker, {
      open: true, renderedInPage: true,
      profiles: [['desktop', '就绪', false], ['enterprise', '使用中', true], ['web', '需要维修', false]],
      detail: 'active-in-this-application', triggerStatusHidden: true, outsideReports: false, value: 'desktop'
    }, `Profile picker in ${theme} theme`)
    await capture(contents, join(output, `safe-mode-profile-picker-zh-${theme}.png`))
    assert.equal(await contents.executeJavaScript("document.getElementById('profile-selector').matches(':open')"), true)
    for (const keyCode of ['Down', 'Return']) {
      contents.sendInputEvent({ type: 'keyDown', keyCode })
      contents.sendInputEvent({ type: 'keyUp', keyCode })
    }
    await delay(60)
    const selection = await contents.executeJavaScript(`(() => {
      const select = document.getElementById('profile-selector');
      return { open: select.matches(':open'), value: select.value };
    })()`)
    assert.deepEqual(selection, { open: false, value: 'web' }, `Keyboard selection in ${theme} theme`)
  }
  const readOnly = { ...model, profileMaintenance: {
    reports: [{ name: 'enterprise', status: '使用中', repairable: false }], canInspect: true, canRepair: true
  } }
  await contents.loadFile(join(process.cwd(), 'build', 'safe-mode.html'), { query: { state: JSON.stringify(readOnly) } })
  const readOnlyPicker = await contents.executeJavaScript(`(() => {
    const select = document.getElementById('profile-selector');
    select.showPicker();
    return {
      open: select.matches(':open'),
      visibleReport: select.options[1].getBoundingClientRect().height > 0,
      repairDisabled: document.getElementById('profiles-repair').disabled
    };
  })()`, true)
  assert.deepEqual(readOnlyPicker, { open: true, visibleReport: true, repairDisabled: true })
}

async function main(): Promise<void> {
  await app.whenReady()
  const parent = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 640,
    show: true, frame: process.platform !== 'darwin',
    ...(process.platform === 'win32' ? {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { color: '#00000000', symbolColor: '#fafafa', height: WINDOWS_TITLEBAR_HEIGHT },
      autoHideMenuBar: true
    } : {}),
    backgroundColor: '#18181b',
    webPreferences: { sandbox: true, contextIsolation: true, preload: process.env.RECOVERY_UI_TITLEBAR_PRELOAD }
  })
  parent.setMenuBarVisibility(false)
  secureWindow(parent)
  const names = ['calendar-plugin', 'search-plugin', 'notes-plugin', '@community/billing-plugin', '@community/longer-agent-memory-plugin', 'mobile-plugin']
  let closed = 0
  for (const scenario of ['safe-mode', 'plugin-recovery', 'multiple-plugins', 'market-offline', 'unidentified-plugin']) {
    const page = scenario === 'unidentified-plugin' || scenario === 'multiple-plugins' || scenario === 'market-offline' ? 'plugin-recovery' : scenario
    await parent.loadURL('data:text/html,<body style="background:%2318181b;color:%23999">DSH Desktop</body>')
    // In the app the Safe Mode page is an iframe the Harness page's preload
    // mounts over its main pane; here it fills the window, which gives the
    // same viewport its layout must fit.
    const contents = parent.webContents
    const rendererErrors: string[] = []
    contents.on('console-message', event => { if (event.level === 'error') rendererErrors.push(event.message) })
    for (const locale of ['zh', 'en'] as const) for (const theme of ['light', 'dark']) for (const [width, height] of [[1280,800], [900,640]]) {
      parent.setSize(width!, height!)
      if (process.platform === 'win32') {
        parent.setTitleBarOverlay({ color: '#00000000', symbolColor: theme === 'dark' ? '#fafafa' : '#18181b', height: WINDOWS_TITLEBAR_HEIGHT })
      }
      const model = page === 'safe-mode' ? buildSafeModeViewModel({ locale, plugins: names }) : buildPluginRecoveryViewModel({
        locale, rollbackVersion: '0.12.0',
        plugins: scenario === 'unidentified-plugin' ? [] : (scenario === 'multiple-plugins' || scenario === 'market-offline') ? names.slice(0, 3) : [names[0]!], removedPlugins: [],
        pluginChecks: scenario === 'market-offline' ? names.slice(0, 3).map(packageName => ({ packageName, hint: 'ENOTFOUND — 请重新检查更新' })) : scenario === 'multiple-plugins' ? names.slice(0, 3).map((packageName, index) => ({
          packageName, hint: index === 1 ? '已是 latest，仍阻挡启动，请卸载此插件。' : '可尝试升级，兼容性未确认；升级后仍需验证启动。',
          removalRecommended: index === 1,
          upgradeCandidate: index === 1 ? undefined : { packageName, targetVersion: '2.0.0' }
        })) : undefined,
        snapshot: { phase: 'failed', message: 'Plugin startup conflict', logs: ['duplicate prefix route "/calendar/api"'] }
      })
      if ('pluginItems' in model) {
        model.pluginItems.forEach((item, index) => {
          item.installedVersion = '0.4.0'
          if (index < 3) return
          Object.assign(item, { upgradeReady: true, upgradeVersion: '0.5.1', statusTone: 'success',
            statusLabel: locale === 'zh' ? '（发现新版本 v0.5.1）' : '(Update available v0.5.1)',
            upgradeButtonLabel: locale === 'zh' ? '升级至 v0.5.1' : 'Upgrade to v0.5.1' })
        })
        model.upgradeReadyCount = 3
        model.upgradeAllLabel = locale === 'zh' ? '一键升级 3 个已适配插件' : 'Upgrade 3 compatible plugins'
      }
      await contents.loadFile(join(process.cwd(), 'build', `${page}.html`), { query: { state: JSON.stringify(model), theme, icon: 'app-icon.png' } })
      contents.focus()
      await delay(150)
      assert.equal(BrowserWindow.getAllWindows().length, 1, 'The page must not create another native window')
      // At a fractional scale factor the viewport is a fractional number of
      // CSS pixels (800 / 1.5 = 533.33); innerHeight rounds that down while a
      // full-height layout's bottom edge does not, so edges are compared
      // against the visual viewport's exact size.
      const layout = await contents.executeJavaScript(`(() => {
        const content=document.querySelector('.content'), list=document.querySelector('.plugins'), footer=document.querySelector('.footer');
        const cr=content.getBoundingClientRect(), fr=footer.getBoundingClientRect();
        const vw=visualViewport.width, vh=visualViewport.height, epsilon=0.5;
        return { width:innerWidth, height:innerHeight, viewport:[vw,vh], dpr:devicePixelRatio,
          outerScroll:document.documentElement.scrollHeight>vh+epsilon || document.documentElement.scrollWidth>vw+epsilon,
          contentScroll:content.scrollHeight>content.clientHeight,
          listScroll:list ? list.scrollHeight>list.clientHeight : false,
          buttonsVisible:[...document.querySelectorAll('.actions button:not([hidden])')].filter(b=>b.getBoundingClientRect().height).every(b=>{const r=b.getBoundingClientRect();return r.top>=cr.top-epsilon&&r.bottom<=cr.bottom+epsilon&&r.right<=vw+epsilon}),
          footerBottom:fr.bottom,
          footerVisible:fr.bottom<=vh+epsilon,
          headerTop:document.querySelector('.header').getBoundingClientRect().top,
          captionBottom:document.querySelector('[data-dsh-windows-menu]').getBoundingClientRect().bottom,
          wechatLabel:document.querySelector('#community-wechat').innerText }
      })()`)
      const where = `${scenario} ${locale} ${theme} ${width}x${height} -> ${JSON.stringify(layout)}`
      assert.ok(layout.headerTop >= layout.captionBottom - 0.5, `page header must stay below Windows caption menus: ${where}`)
      assert.equal(layout.outerScroll, false, `page must not scroll as a whole: ${where}`)
      assert.equal(layout.footerVisible, true, `footer must end inside the viewport: ${where}`)
      if (page === 'safe-mode') {
        assert.equal(layout.contentScroll, false, `content must not scroll: ${where}`)
        assert.equal(layout.buttonsVisible, true, `actions must stay inside the content: ${where}`)
        if (width === 1280) assert.equal(layout.listScroll, false, `list must fit: ${where}`)
      }
      if (page === 'plugin-recovery') {
        const visibleLabels = (selector: string) => contents.executeJavaScript(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).filter(b => b.getBoundingClientRect().height > 0).map(b => b.textContent)`)
        const actions = await visibleLabels('.actions button')
        const agentLabel = locale === 'zh' ? '让 Agent 帮我修' : 'Ask Agent to help'
        const decision = await visibleLabels('#decision-row button')
        assert.equal(decision.filter((label: string) => label === agentLabel).length, scenario === 'unidentified-plugin' ? 1 : 0)
        if (scenario === 'unidentified-plugin') assert.deepEqual(actions, [agentLabel])
        else {
          assert.equal(actions.includes(locale === 'zh' ? '一键修复' : 'Repair now'), true)
          const aside = await visibleLabels('.decision-aside button')
          assert.equal(aside.includes(locale === 'zh' ? '回退应用至 0.12.0' : 'Restore app 0.12.0'), true, 'Rollback remains available on the left of the decision row')
        }
        assert.equal(await contents.executeJavaScript('document.querySelectorAll("[role=progressbar]").length'), 0)
        assert.equal(await contents.executeJavaScript('document.querySelectorAll("#plugins button").length'), 0)

      }
      const prefix = `${scenario}-${locale}-${theme}-${width}`
      await capture(contents, join(output, `${prefix}.png`))
      const before = contents.getURL()
      await contents.executeJavaScript("document.getElementById('community-wechat').dispatchEvent(new PointerEvent('pointerenter'))")
      await delay(60)
      const popup = await contents.executeJavaScript(`(()=>{const p=document.getElementById('wechat-popover'),r=p.getBoundingClientRect(),img=document.getElementById('wechat-qr');return {open:p.matches(':popover-open'),image:img.complete&&img.naturalWidth===400,visible:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight}})()`)
      assert.deepEqual(popup, { open: true, image: true, visible: true })
      await capture(contents, join(output, `${prefix}-qr.png`))
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
      await delay(60)
      assert.equal(await contents.executeJavaScript("document.getElementById('wechat-popover').matches(':popover-open')"), false)
      assert.equal(external.length, 0, 'WeChat must not open an external page')
      await contents.executeJavaScript("document.getElementById('community-discord').click()")
      await delay(60)
      assert.equal(contents.getURL(), before)
      assert.deepEqual(external.splice(0), ['https://discord.gg/7Xgf3qe3Qp'])
      if (scenario === 'unidentified-plugin') {
        const action = await contents.executeJavaScript(`(() => {
          let action;
          window.dshRecovery = { action: value => { action = value } };
          document.getElementById('primary').click();
          return { action, disabled: document.getElementById('primary').disabled };
        })()`)
        assert.deepEqual(action, { action: 'agent', disabled: true })
      }
      if (scenario === 'multiple-plugins' || scenario === 'market-offline') {
        const repair = await contents.executeJavaScript(`(() => {
          let action;
          window.dshRecovery = { action: value => { action = value } };
          document.getElementById('primary').click();
          return action;
        })()`)
        assert.equal(repair, 'auto-process')
      }
      results.push({ page, scenario, locale, theme, requestedSize: [width,height], layout, popup })
    }
    assert.deepEqual(rendererErrors, [])
  }
  await verifyProfilePicker(parent.webContents)
  await parent.loadFile(join(process.cwd(), 'build', 'application-rollback.html'), { query: { state: '{}' } })
  await delay(100)
  const rollbackCaption = await parent.webContents.executeJavaScript(`(() => ({
    headerTop: document.querySelector('header').getBoundingClientRect().top,
    captionBottom: document.querySelector('[data-dsh-windows-menu]').getBoundingClientRect().bottom
  }))()`)
  assert.ok(rollbackCaption.headerTop >= rollbackCaption.captionBottom, 'Rollback header must clear Windows caption menus')
  // The Safe Mode frame is driven over IPC to the host page: the URL to show,
  // in-place model updates, and null to take the page down. Closing is
  // idempotent and follows the parent window.
  const sent: unknown[][] = []
  const send = parent.webContents.send.bind(parent.webContents)
  parent.webContents.send = (channel: string, ...args: unknown[]) => { sent.push([channel, ...args]); send(channel, ...args) }
  const frame = new SafeModeFrame(parent, () => { closed++ })
  const frameUrl = 'dsh-desktop://desktop/safe-mode.html?state=%7B%7D&seq=1'
  frame.show(frameUrl)
  frame.applyUpdate({ seq: '1', model: { seq: '1' } })
  assert.deepEqual(sent, [[SAFE_MODE_FRAME_CHANNEL, frameUrl], [SAFE_MODE_FRAME_UPDATE_CHANNEL, { seq: '1', model: { seq: '1' } }]])
  frame.close(); frame.close(); await delay(60)
  assert.equal(closed, 1)
  assert.equal(frame.isDestroyed(), true)
  assert.deepEqual(sent.slice(2), [[SAFE_MODE_FRAME_CHANNEL, null]])
  frame.show(frameUrl)
  assert.equal(sent.length, 3, 'A closed frame must not show again')
  // Save a native-window thumbnail as well as renderer captures where the
  // runner supports it (a machine without screen-capture permission cannot).
  try {
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1280, height: 800 } })
    const source = sources.find(item => item.id === parent.getMediaSourceId())
    if (source && !source.thumbnail.isEmpty()) writeFileSync(join(output, 'native-window.png'), source.thumbnail.toPNG())
  } catch (error) {
    console.warn(`native-window thumbnail skipped: ${error instanceof Error ? error.message : String(error)}`)
  }
  const lateFrame = new SafeModeFrame(parent, () => { closed++ })
  lateFrame.show(frameUrl)
  parent.destroy(); await delay(60)
  assert.equal(lateFrame.isDestroyed(), true)
  assert.equal(closed, 2)
  writeFileSync(join(output, 'results.json'), JSON.stringify({ platform: process.platform, arch: process.arch, scale, results, closed }, null, 2))
  console.log(JSON.stringify({ platform: process.platform, scale, variants: results.length, status: 'passed' }))
}
main().then(() => app.quit()).catch(error => { console.error(error); app.exit(1) })
