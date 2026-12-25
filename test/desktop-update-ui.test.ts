import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'

// jsdom is an existing runtime test dependency without bundled declarations.
// Keep the adapter limited to the browser APIs this harness exercises.
type TestDom = { window: Window & typeof globalThis }
const { JSDOM } = createRequire(import.meta.url)('jsdom') as { JSDOM: new (html: string) => TestDom }
import type { UpdateStatus } from '../src/shared/contracts'
import { updateText } from '../src/shared/desktop-update-messages'

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, payload: unknown) => void>(),
  invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(),
  send: vi.fn()
}))
vi.mock('electron', () => ({ ipcRenderer: {
  on: (channel: string, listener: (event: unknown, payload: unknown) => void) => ipc.handlers.set(channel, listener),
  removeListener: (channel: string) => ipc.handlers.delete(channel),
  invoke: ipc.invoke,
  send: ipc.send
} }))

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected test UI node')
  return value
}

let dom: TestDom | undefined
async function mount(initial: Promise<UpdateStatus>) {
  vi.resetModules()
  ipc.handlers.clear()
  ipc.invoke.mockReset()
  ipc.invoke.mockImplementation(channel => channel === 'updates:status' ? initial : Promise.resolve())
  dom = new JSDOM('<button id="origin">Original focus</button>')
  const roots = new Map<Element, ShadowRoot>()
  const original = dom.window.Element.prototype.attachShadow
  vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init: ShadowRootInit) {
    const shadow = original.call(this, init)
    roots.set(this, shadow)
    return shadow
  })
  vi.stubGlobal('window', dom.window)
  vi.stubGlobal('document', dom.window.document)
  vi.stubGlobal('HTMLElement', dom.window.HTMLElement)
  vi.stubGlobal('ShadowRoot', dom.window.ShadowRoot)
  const module = await import('../src/preload/desktop-update-ui')
  module.mountDesktopUpdateUi()
  await Promise.resolve()
  const host = required(document.getElementById('dsh-desktop-update-root'))
  const about = required(document.getElementById('dsh-desktop-about-root'))
  const shadow = required(roots.get(host))
  const aboutShadow = required(roots.get(about))
  return {
    host, shadow, aboutShadow,
    emit: (status: UpdateStatus) => ipc.handlers.get('updates:status-changed')?.({}, status),
    showAbout: () => ipc.handlers.get('desktop:show-about')?.({}, { desktopVersion: '1.0.0', harnessVersion: '2.0.0', locale: 'zh' })
  }
}
afterEach(() => {
  dom?.window.dispatchEvent(new dom.window.Event('unload'))
  dom?.window.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const status = (phase: UpdateStatus['phase'], extra: Partial<UpdateStatus> = {}): UpdateStatus => ({ phase, currentVersion: '1.0.0', manual: true, presentationId: 7, ...extra })

describe('desktop update presentation at the IPC boundary', () => {
  it('renders the window identity in update and About dialogs', async () => {
    const arg = '--dsh-product-name=' + encodeURIComponent('Product $& <Dev>')
    process.argv.push(arg)
    try {
      const ui = await mount(Promise.resolve(status('idle', { manual: false })))
      ui.emit(status('up-to-date', { locale: 'en', presentationId: 8 }))
      expect(ui.shadow.querySelector('.title')?.textContent).toBe('Product $& <Dev> v1.0.0')
      expect(ui.shadow.querySelector('[role=dialog]')?.getAttribute('aria-label')).toContain('Product $& <Dev>')
      ui.showAbout()
      expect(ui.aboutShadow.querySelector('.about-card')?.textContent).toContain('Product $& <Dev>')
      expect(ui.aboutShadow.querySelector('.about-card')?.textContent).toContain('Harness')
    } finally {
      process.argv.splice(process.argv.indexOf(arg), 1)
    }
  })
  it('defers an automatic update offer until all workbench notices close without dismissing the release', async () => {
    const ui = await mount(Promise.resolve(status('available', { manual: false, availableVersion: '1.1.0' })))
    const notice = document.createElement('aside')
    notice.setAttribute('data-dsh-workbench-notice', '')
    document.body.appendChild(notice)
    await Promise.resolve()
    expect(ui.host.style.display).toBe('none')
    const details = notice.cloneNode() as HTMLElement
    document.body.appendChild(details)
    notice.remove()
    await Promise.resolve()
    expect(ui.host.style.display).toBe('none')
    details.remove()
    await Promise.resolve()
    expect(ui.host.style.display).toBe('block')
    expect(ui.shadow.querySelector('.title')?.textContent).toContain('1.1.0')
    expect(ipc.invoke).not.toHaveBeenCalledWith('updates:skip', expect.anything())
  })

  it('keeps manual checks and active update progress available during workbench failure', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    const notice = document.createElement('aside')
    notice.setAttribute('data-dsh-workbench-notice', '')
    document.body.appendChild(notice)
    await Promise.resolve()
    ui.emit(status('available', { manual: true, availableVersion: '1.1.0', presentationId: 8 }))
    expect(ui.host.style.display).toBe('block')
    expect(ui.shadow.querySelector('[role="dialog"]')).not.toBeNull()
    ui.emit(status('checking', { manual: false }))
    ui.emit(status('downloading', { manual: false, availableVersion: '1.1.0', percent: 20 }))
    expect(ui.host.style.display).toBe('block')
    ui.emit(status('error', { manual: false, message: 'Download failed' }))
    expect(ui.host.style.display).toBe('block')
  })

  it('redraws an open update and About panel when the live language changes to a non-legacy locale', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    ui.emit(status('available', { locale: 'en', availableVersion: '1.1.0', presentationId: 8 }))
    ipc.handlers.get('desktop:ui-locale')?.({}, 'ja')
    expect(ui.shadow.querySelector('.title')?.textContent).toContain('新しいバージョン')
    expect(ui.shadow.querySelector('.primary')?.textContent).toBe('更新')
    ui.showAbout()
    ipc.handlers.get('desktop:ui-locale')?.({}, 'fr')
    expect(ui.aboutShadow.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('À propos de DSH Desktop')
    expect(ui.aboutShadow.querySelector('.version-switch')?.textContent).toBe('Changer de version')
    expect(ui.aboutShadow.querySelector('.tooltip')?.textContent).toBe('Harness est mis à jour avec DSH Desktop.')
  })
  it('translates a missing Harness version at render time when About changes language', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    ipc.handlers.get('desktop:show-about')?.({}, { desktopVersion: '1.0.0', locale: 'en' })
    expect(ui.aboutShadow.querySelector('.about-line')?.textContent).toContain(`Harness ${updateText('en', 'unknown')}`)
    for (const locale of ['ja', 'zh', 'fr'] as const) {
      ipc.handlers.get('desktop:ui-locale')?.({}, locale)
      expect(ui.aboutShadow.querySelector('.about-line')?.textContent).toContain(`Harness ${updateText(locale, 'unknown')}`)
      expect(ui.aboutShadow.querySelector('.about-line')?.textContent).not.toContain('Harness Unknown')
      expect(ui.aboutShadow.querySelector('.about-line')?.textContent).not.toContain('undefined')
    }
  })

  it('retranslates a generic non-Error action failure without retaining the original language', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    ipc.invoke.mockImplementation(async channel => {
      if (channel === 'updates:download') throw { reason: 'non-Error rejection' }
      return undefined
    })
    ui.emit(status('available', { locale: 'zh', availableVersion: '1.1.0', presentationId: 8 }))
    ui.shadow.querySelector<HTMLButtonElement>('.primary')?.click()
    await Promise.resolve()
    await Promise.resolve()
    expect(ui.shadow.querySelector('.description')?.textContent).toBe(updateText('zh', 'actionFailed'))
    for (const locale of ['ja', 'en', 'fr'] as const) {
      ipc.handlers.get('desktop:ui-locale')?.({}, locale)
      expect(ui.shadow.querySelector('.description')?.textContent).toBe(updateText(locale, 'actionFailed'))
      expect(ui.shadow.textContent).not.toContain('dsh-desktop:update-action-failed')
    }
  })

  it.each(['zh', 'en'] as const)('renders safe Markdown notes in %s with a keyboard-scrollable region', async locale => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    ui.emit(status('checking', { locale, presentationId: 8 }))
    ui.emit(status('available', { locale, presentationId: 8, availableVersion: '1.1.0', releaseNotes: '# Changes\n- **Fixed** scrolling\n- Use `code`\n\n3. Third\n4. Fourth\n\n<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n[unsafe](javascript:alert(1))' }))
    const notes = required(ui.shadow.querySelector<HTMLElement>('.release-notes'))
    expect(notes.querySelector('h3')?.textContent).toBe('Changes')
    expect(notes.querySelectorAll('ul > li')).toHaveLength(2)
    expect(notes.querySelector('strong')?.textContent).toBe('Fixed')
    expect(notes.querySelector('code')?.textContent).toBe('code')
    expect(notes.querySelector('ol')?.getAttribute('start')).toBe('3')
    expect(notes.querySelectorAll('ol > li')).toHaveLength(2)
    expect(notes.querySelector('script,img,a')).toBeNull()
    expect(notes.textContent).toContain('<script>alert(1)</script>')
    expect(notes.tabIndex).toBe(0)
    expect(notes.getAttribute('aria-label')).toBe(locale === 'zh' ? '更新日志' : 'What’s new')
    ui.emit(status('available', { locale, presentationId: 8, availableVersion: '1.1.0', releaseNotes: '- Refreshed' }))
    expect(ui.shadow.querySelectorAll('.release-notes')).toHaveLength(1)
    expect(ui.shadow.querySelectorAll('.release-notes li')).toHaveLength(1)
  })

  it.each(['up-to-date', 'error', 'unsupported', 'checking'] as const)('does not replay historical manual %s snapshots or same-request events', async phase => {
    const ui = await mount(Promise.resolve(status(phase)))
    expect(ui.host.style.display).toBe('none')
    ui.emit(status(phase))
    expect(ui.host.style.display).toBe('none')
    ui.emit(status('checking', { presentationId: 8 }))
    expect(ui.shadow.querySelector('[role="dialog"]')).not.toBeNull()
    ui.emit(status('up-to-date', { presentationId: 8 }))
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('latest version')
    ui.shadow.querySelector<HTMLButtonElement>('.confirm')?.click()
    expect(ui.host.style.display).toBe('none')
    ui.emit(status('up-to-date', { presentationId: 8 }))
    expect(ui.host.style.display).toBe('none')
  })

  it.each(['startup', 'runtime'] as const)('uses a corner notification for automatic %s releases and stays silent without one', async source => {
    const ui = await mount(Promise.resolve(status('up-to-date', { manual: false, source })))
    expect(ui.host.style.display).toBe('none')
    ui.emit(status('available', { manual: false, source, availableVersion: '1.1.0' }))
    expect(ui.shadow.querySelector('[role="status"]')).not.toBeNull()
    expect(ui.shadow.querySelector('[role="dialog"]')).toBeNull()
    expect(ui.host.hasAttribute('data-dsh-update-corner-visible')).toBe(true)
    expect(ui.host.style.right).toBe('20px')
    expect(ui.host.style.bottom).toBe('20px')
    ui.shadow.querySelector<HTMLButtonElement>('.details')?.click()
    expect(ui.shadow.querySelector('[role="dialog"]')).not.toBeNull()
    expect(ui.host.hasAttribute('data-dsh-update-corner-visible')).toBe(false)
    ui.emit(status('downloading', { manual: false, source, availableVersion: '1.1.0', percent: 25 }))
    expect(ui.shadow.querySelector('[role="dialog"]')).not.toBeNull()
  })

  it('closes the manual check dialog on update and continues in the corner card', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    document.getElementById('origin')?.focus()
    ipc.invoke.mockImplementation(async channel => {
      if (channel !== 'updates:download') return undefined
      await Promise.resolve()
      ui.emit(status('downloading', { locale: 'zh', presentationId: 8, availableVersion: '1.1.0', percent: 12 }))
      return undefined
    })
    ui.emit(status('checking', { locale: 'zh', presentationId: 8 }))
    ui.emit(status('available', { locale: 'zh', presentationId: 8, availableVersion: '1.1.0' }))
    expect(ui.shadow.querySelector('[role="dialog"]')).not.toBeNull()
    expect(ui.host.hasAttribute('data-dsh-update-corner-visible')).toBe(false)
    ui.shadow.querySelector<HTMLButtonElement>('.primary')?.click()
    expect(ui.shadow.querySelector('[role="dialog"]')).toBeNull()
    expect(ui.shadow.querySelector('[role="status"]')?.textContent).toContain('0%')
    expect(ui.host.hasAttribute('data-dsh-update-corner-visible')).toBe(true)
    expect(ui.host.style.right).toBe('20px')
    expect(ui.host.style.bottom).toBe('20px')
    expect(document.activeElement?.id).toBe('origin')
    await Promise.resolve()
    await Promise.resolve()
    expect(ui.shadow.querySelector('[role="dialog"]')).toBeNull()
    expect(ui.shadow.querySelector('[role="status"]')?.textContent).toContain('12%')
    expect(ui.host.hasAttribute('data-dsh-update-corner-visible')).toBe(true)
    ui.emit(status('downloaded', { locale: 'zh', presentationId: 8, availableVersion: '1.1.0' }))
    expect(ui.shadow.querySelector('[role="dialog"]')).toBeNull()
    expect(ui.shadow.querySelector('[role="status"]')?.textContent).toContain('重新启动并安装')
    expect(ui.host.style.right).toBe('20px')
    expect(ui.host.style.bottom).toBe('20px')
  })

  it('returns a failed manual download to the centered error dialog', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    ipc.invoke.mockImplementation(async channel => {
      if (channel === 'updates:download') throw new Error('Download connection interrupted')
      return undefined
    })
    ui.emit(status('available', { presentationId: 8, availableVersion: '1.1.0' }))
    ui.shadow.querySelector<HTMLButtonElement>('.primary')?.click()
    await Promise.resolve()
    await Promise.resolve()
    const dialog = ui.shadow.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('Download connection interrupted')
    expect(ui.host.hasAttribute('data-dsh-update-corner-visible')).toBe(false)
    expect(ui.shadow.querySelector('[role="status"]')).toBeNull()
  })

  it.each(['available', 'downloading', 'downloaded'] as const)('retains a historical manual %s update as a corner notification across same-ID progress', async phase => {
    const ui = await mount(Promise.resolve(status(phase, { availableVersion: '1.1.0', percent: 25 })))
    expect(ui.shadow.querySelector('[role="status"]')).not.toBeNull()
    ui.emit(status('downloading', { availableVersion: '1.1.0', percent: 75 }))
    expect(ui.shadow.querySelector('[role="dialog"]')).toBeNull()
    expect(ui.shadow.textContent).toContain('75%')
    ui.emit(status('error', { message: 'Old download failed' }))
    expect(ui.host.hasAttribute('data-dsh-update-corner-visible')).toBe(false)
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('Old download failed')
    expect(Array.from(ui.shadow.querySelectorAll('button')).some(button => button.textContent === 'Retry')).toBe(true)
  })

  it.each(['available', 'up-to-date'] as const)('does not carry an open manual dialog into a fresh automatic %s result', async phase => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    ui.emit(status('up-to-date', { presentationId: 10 }))
    expect(ui.shadow.querySelector('[role="dialog"]')).not.toBeNull()
    ui.emit(status('checking', { manual: false, source: 'runtime', presentationId: 10 }))
    expect(ui.host.style.display).toBe('none')
    ui.emit(status(phase, { manual: false, source: 'runtime', presentationId: 10, ...(phase === 'available' ? { availableVersion: '1.1.0' } : {}) }))
    expect(ui.shadow.querySelector('[role="dialog"]')).toBeNull()
    if (phase === 'available') {
      expect(ui.shadow.querySelector('[role="status"]')).not.toBeNull()
      expect(ui.host.style.right).toBe('20px')
    } else expect(ui.host.style.display).toBe('none')
  })

  it('does not let a late initial snapshot overwrite a live manual request', async () => {
    let resolve: (value: UpdateStatus) => void = () => { throw new Error('Snapshot promise not initialized') }
    const initial = new Promise<UpdateStatus>(done => { resolve = done })
    const ui = await mount(initial)
    ui.emit(status('checking', { presentationId: 9 }))
    resolve(status('up-to-date'))
    await initial
    await Promise.resolve()
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('Checking for updates')
    expect(ui.host.dataset.updatePhase).toBe('checking')
  })

  it('reports a main-process download error even when the download invoke resolves, and allows a real retry sequence', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    const failure = status('error', { manual: false, source: 'startup', message: 'Download connection interrupted' })
    ipc.invoke.mockImplementation(async channel => {
      if (channel === 'updates:download') {
        ui.emit(status('downloading', { manual: false, source: 'startup', availableVersion: '1.1.0', percent: 15 }))
        ui.emit(failure)
        return failure
      }
      if (channel === 'updates:check') {
        ui.emit(status('checking', { presentationId: 8 }))
        ui.emit(status('available', { presentationId: 8, availableVersion: '1.1.0' }))
      }
      return undefined
    })
    ui.emit(status('available', { manual: false, source: 'startup', availableVersion: '1.1.0' }))
    expect(ui.shadow.querySelector('[role="dialog"]')).toBeNull()
    Array.from(ui.shadow.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Update')?.click()
    await Promise.resolve()
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('Download connection interrupted')
    const retry = Array.from(ui.shadow.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Retry')
    expect(retry).toBeDefined()
    retry?.click()
    expect(ipc.invoke).toHaveBeenCalledWith('updates:check')
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('New version')
    Array.from(ui.shadow.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Update')?.click()
    await Promise.resolve()
    expect(ipc.invoke.mock.calls.filter(([channel]) => channel === 'updates:download')).toHaveLength(2)
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('Download connection interrupted')
  })

  it('does not suppress a new download failure with an old dismissed error, or replay the new error after closing it', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    ui.emit(status('error', { message: 'Previous manual failure' }))
    ui.shadow.querySelector<HTMLButtonElement>('.confirm:last-child')?.click()
    expect(ui.host.style.display).toBe('none')
    const failure = status('error', { manual: false, source: 'runtime', message: 'New automatic download failed' })
    ipc.invoke.mockImplementation(async () => {
      ui.emit(status('downloading', { manual: false, source: 'runtime', availableVersion: '1.1.0', percent: 25 }))
      ui.emit(failure)
      return failure
    })
    ui.emit(status('checking', { manual: false, source: 'runtime' }))
    ui.emit(status('available', { manual: false, source: 'runtime', availableVersion: '1.1.0' }))
    Array.from(ui.shadow.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Update')?.click()
    await Promise.resolve()
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('New automatic download failed')
    ui.shadow.querySelector<HTMLButtonElement>('.confirm:last-child')?.click()
    ui.emit(failure)
    expect(ui.host.style.display).toBe('none')
  })

  it('shows Ignore on the offer and after download but not during download or installation', async () => {
    const release = { manual: false, availableVersion: '1.1.0' }
    const ui = await mount(Promise.resolve(status('available', release)))
    const ignore = () => Array.from(ui.shadow.querySelectorAll('button')).find(button => button.textContent === 'Ignore')
    expect(ignore()).toBeDefined()
    required(ui.shadow.querySelector<HTMLButtonElement>('.actions .primary')).click()
    expect(ui.shadow.querySelector('.actions')).toBeNull()
    for (const percent of [0, 28, 100]) {
      ui.emit(status('downloading', { ...release, percent }))
      expect(ui.shadow.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe(String(percent))
      expect(ui.shadow.querySelector('.actions')).toBeNull()
      expect(ignore()).toBeUndefined()
    }
    ui.emit(status('downloaded', release))
    expect(ui.shadow.querySelector('[role=progressbar]')).toBeNull()
    expect(ignore()).toBeDefined()
    required(ui.shadow.querySelector<HTMLButtonElement>('.actions .primary')).click()
    expect(ipc.invoke).toHaveBeenCalledWith('updates:install')
    expect(ignore()).toBeUndefined()
  })

  it('surfaces a fresh failure after historical manual download progress was dismissed', async () => {
    const ui = await mount(Promise.resolve(status('downloading', { availableVersion: '1.1.0', percent: 25 })))
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
    expect(ui.host.style.display).toBe('none')
    ui.emit(status('error', { message: 'Restored download failed' }))
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('Restored download failed')
    expect(Array.from(ui.shadow.querySelectorAll('button')).some(button => button.textContent === 'Retry')).toBe(true)
  })

  it('keeps live manual errors and explicit retry centered', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    ui.emit(status('error', { presentationId: 10, message: 'Manual check failed' }))
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('Manual check failed')
    Array.from(ui.shadow.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Retry')?.click()
    expect(ipc.invoke).toHaveBeenCalledWith('updates:check')
    ui.emit(status('checking', { presentationId: 11 }))
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('Checking for updates')
  })

  it('follows the desktop theme and recopies theme tokens when it changes', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    const about = required(document.getElementById('dsh-desktop-about-root'))
    const stylesheet = required(ui.shadow.querySelector('style')).textContent ?? ''
    const darkRules = stylesheet.slice(stylesheet.indexOf(':host([data-dsh-theme="dark"])'))
    expect(ui.host.dataset.dshTheme).toBe('light')
    expect(about.dataset.dshTheme).toBe('light')
    expect(ui.host.style.getPropertyValue('color-scheme')).toBe('light')
    expect(stylesheet).not.toContain('prefers-color-scheme')
    expect(darkRules).toContain('rgba(255, 255, 255, .12)')
    expect(darkRules).toContain('#34363b')
    expect(darkRules).not.toContain('#f0f2f5')

    document.body.style.setProperty('--dsw-alias-bg-layer-1', '#112233')
    document.body.setAttribute('data-ds-dark-theme', '')
    await Promise.resolve()
    expect(ui.host.dataset.dshTheme).toBe('dark')
    expect(about.dataset.dshTheme).toBe('dark')
    expect(ui.host.style.getPropertyValue('color-scheme')).toBe('dark')
    expect(about.style.getPropertyValue('color-scheme')).toBe('dark')
    expect(ui.host.style.getPropertyValue('--dsw-alias-bg-layer-1')).toBe('#112233')
    expect(about.style.getPropertyValue('--dsw-alias-bg-layer-1')).toBe('#112233')

    document.body.style.removeProperty('--dsw-alias-bg-layer-1')
    document.body.removeAttribute('data-ds-dark-theme')
    await Promise.resolve()
    expect(ui.host.dataset.dshTheme).toBe('light')
    expect(about.dataset.dshTheme).toBe('light')
    expect(ui.host.style.getPropertyValue('--dsw-alias-bg-layer-1')).toBe('')
    expect(about.style.getPropertyValue('--dsw-alias-bg-layer-1')).toBe('')
  })

  it('focuses the About container initially and preserves visible keyboard controls', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    document.getElementById('origin')?.focus()
    ui.showAbout()
    const card = required(ui.aboutShadow.querySelector<HTMLElement>('.about-card'))
    expect(card.tabIndex).toBe(-1)
    expect(ui.aboutShadow.activeElement).toBe(card)
    const switcher = required(card.querySelector<HTMLButtonElement>('.version-switch'))
    const confirm = required(card.querySelector<HTMLButtonElement>('.confirm'))
    expect(switcher.tabIndex).toBe(0)
    expect(confirm.tabIndex).toBe(0)
    confirm.focus()
    expect(ui.aboutShadow.activeElement).toBe(confirm)
    expect(ui.aboutShadow.querySelector('style')?.textContent).toContain('button:focus-visible { outline:2px')
    confirm.click()
    expect(document.activeElement?.id).toBe('origin')
  })

  it('closes either dialog from the corner and keeps only one open', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    ui.showAbout()
    const aboutClose = required(ui.aboutShadow.querySelector<HTMLButtonElement>('.dialog-close'))
    expect(aboutClose.getAttribute('aria-label')).toBe('关闭')
    expect(ui.aboutShadow.querySelector('.version-switch')?.textContent).toContain('版本切换')
    aboutClose.click()
    expect(ui.aboutShadow.querySelector('.about-card')).toBeNull()

    ui.showAbout()
    ui.emit(status('checking', { locale: 'zh', presentationId: 12 }))
    expect(ui.aboutShadow.querySelector('.about-card')).toBeNull()
    expect(ui.shadow.querySelector('[role="dialog"]')?.textContent).toContain('正在检查更新')
    expect(ui.shadow.activeElement?.classList.contains('dialog-close')).toBe(false)
    expect(ui.shadow.querySelector('style')?.textContent).toContain('.dialog-close:focus, .dialog-close:focus-visible { outline:none; }')
    ui.emit(status('error', {
      locale: 'zh',
      presentationId: 12,
      message: 'Desktop update service is unavailable'
    }))
    const updateDialog = required(ui.shadow.querySelector<HTMLElement>('[role="dialog"]'))
    expect(updateDialog.textContent).toContain('更新失败')
    expect(updateDialog.textContent).toContain('桌面更新服务不可用。')
    expect(updateDialog.textContent).not.toContain('Desktop update service is unavailable')
    expect(updateDialog.tabIndex).toBe(-1)
    expect(ui.shadow.activeElement).toBe(updateDialog)
    required(updateDialog.querySelector<HTMLButtonElement>('.dialog-close')).click()
    expect(ui.host.style.display).toBe('none')

    ui.emit(status('error', { locale: 'en', presentationId: 13, message: 'Manual check failed' }))
    expect(ui.shadow.querySelector('[role="dialog"]')).not.toBeNull()
    ui.showAbout()
    expect(ui.host.style.display).toBe('none')
    expect(ui.aboutShadow.querySelector('.about-card')).not.toBeNull()
  })

  it('switches an open dialog when the desktop language changes', async () => {
    const ui = await mount(Promise.resolve(status('idle', { manual: false })))
    ui.showAbout()
    ipc.handlers.get('desktop:ui-locale')?.({}, 'en')
    expect(ui.aboutShadow.querySelector('.version-switch')?.textContent).toContain('Switch version')
    expect(ui.aboutShadow.querySelector('.dialog-close')?.getAttribute('aria-label')).toBe('Close')
    ipc.handlers.get('desktop:ui-locale')?.({}, 'zh')
    expect(ui.aboutShadow.querySelector('.version-switch')?.textContent).toContain('版本切换')
  })

  it('keeps the workspace surface on the corner notice and leaves About to the dialog view', async () => {
    vi.resetModules()
    ipc.handlers.clear()
    ipc.invoke.mockReset()
    ipc.invoke.mockImplementation(channel => channel === 'updates:status' ? Promise.resolve(status('idle', { manual: false })) : Promise.resolve())
    dom = new JSDOM('<button id="origin">Original focus</button>')
    vi.stubGlobal('window', dom.window)
    vi.stubGlobal('document', dom.window.document)
    vi.stubGlobal('HTMLElement', dom.window.HTMLElement)
    vi.stubGlobal('ShadowRoot', dom.window.ShadowRoot)
    const module = await import('../src/preload/desktop-update-ui')
    module.mountDesktopUpdateUi({ surface: 'notice' })
    await Promise.resolve()
    expect(document.getElementById('dsh-desktop-about-root')).toBeNull()
    ipc.handlers.get('updates:status-changed')?.({}, status('available', { availableVersion: '1.1.0', presentationId: 8 }))
    const host = required(document.getElementById('dsh-desktop-update-root'))
    expect(host.hasAttribute('data-dsh-update-corner-visible')).toBe(true)
    expect(host.style.display).toBe('block')
  })

  it('keeps the dialog view attached when About replaces an open update dialog', async () => {
    vi.resetModules()
    ipc.handlers.clear()
    ipc.invoke.mockReset()
    ipc.send.mockReset()
    ipc.invoke.mockImplementation(channel => channel === 'updates:status' ? Promise.resolve(status('idle', { manual: false })) : Promise.resolve())
    dom = new JSDOM('<button id="origin">Original focus</button>')
    vi.stubGlobal('window', dom.window)
    vi.stubGlobal('document', dom.window.document)
    vi.stubGlobal('HTMLElement', dom.window.HTMLElement)
    vi.stubGlobal('ShadowRoot', dom.window.ShadowRoot)
    const module = await import('../src/preload/desktop-update-ui')
    module.mountDesktopUpdateUi({ surface: 'dialog' })
    await Promise.resolve()
    ipc.handlers.get('desktop:dialog-present')?.({}, { kind: 'update' })
    ipc.handlers.get('updates:status-changed')?.({}, status('checking', { locale: 'zh', presentationId: 12 }))
    const host = required(document.getElementById('dsh-desktop-update-root'))
    const about = required(document.getElementById('dsh-desktop-about-root'))
    expect(host.style.display).toBe('block')
    ipc.send.mockClear()
    ipc.handlers.get('desktop:show-about')?.({}, { desktopVersion: '1.0.0', harnessVersion: '2.0.0', locale: 'zh' })
    expect(host.style.display).toBe('none')
    expect(about.style.display).toBe('flex')
    expect(ipc.send).not.toHaveBeenCalledWith('desktop:dialog-dismissed')
  })

  it('detaches the dialog view after an automatic check hides an open manual result', async () => {
    vi.resetModules()
    ipc.handlers.clear()
    ipc.invoke.mockReset()
    ipc.send.mockReset()
    ipc.invoke.mockImplementation(channel => channel === 'updates:status' ? Promise.resolve(status('idle', { manual: false })) : Promise.resolve())
    dom = new JSDOM('<button id="origin">Original focus</button>')
    vi.stubGlobal('window', dom.window)
    vi.stubGlobal('document', dom.window.document)
    vi.stubGlobal('HTMLElement', dom.window.HTMLElement)
    vi.stubGlobal('ShadowRoot', dom.window.ShadowRoot)
    const module = await import('../src/preload/desktop-update-ui')
    module.mountDesktopUpdateUi({ surface: 'dialog' })
    await Promise.resolve()
    ipc.handlers.get('desktop:dialog-present')?.({}, { kind: 'update' })
    ipc.handlers.get('updates:status-changed')?.({}, status('up-to-date', { locale: 'zh', presentationId: 10 }))
    const host = required(document.getElementById('dsh-desktop-update-root'))
    expect(host.style.display).toBe('block')
    ipc.send.mockClear()
    ipc.handlers.get('updates:status-changed')?.({}, status('checking', { manual: false, source: 'runtime', presentationId: 10 }))
    expect(host.style.display).toBe('none')
    expect(ipc.send).toHaveBeenCalledWith('desktop:dialog-dismissed')
  })

  it('sends dismiss once when the user closes the update dialog', async () => {
    vi.resetModules()
    ipc.handlers.clear()
    ipc.invoke.mockReset()
    ipc.send.mockReset()
    ipc.invoke.mockImplementation(channel => channel === 'updates:status' ? Promise.resolve(status('idle', { manual: false })) : Promise.resolve())
    dom = new JSDOM('<button id="origin">Original focus</button>')
    const roots = new Map<Element, ShadowRoot>()
    const original = dom.window.Element.prototype.attachShadow
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init: ShadowRootInit) {
      const shadow = original.call(this, init)
      roots.set(this, shadow)
      return shadow
    })
    vi.stubGlobal('window', dom.window)
    vi.stubGlobal('document', dom.window.document)
    vi.stubGlobal('HTMLElement', dom.window.HTMLElement)
    vi.stubGlobal('ShadowRoot', dom.window.ShadowRoot)
    const module = await import('../src/preload/desktop-update-ui')
    module.mountDesktopUpdateUi({ surface: 'dialog' })
    await Promise.resolve()
    ipc.handlers.get('desktop:dialog-present')?.({}, { kind: 'update' })
    ipc.handlers.get('updates:status-changed')?.({}, status('up-to-date', { presentationId: 11 }))
    const host = required(document.getElementById('dsh-desktop-update-root'))
    const shadow = required(roots.get(host))
    ipc.send.mockClear()
    required(shadow.querySelector<HTMLButtonElement>('.dialog-close')).click()
    expect(ipc.send.mock.calls.filter(call => call[0] === 'desktop:dialog-dismissed')).toHaveLength(1)
    ipc.handlers.get('updates:status-changed')?.({}, status('idle', { manual: false, presentationId: 11 }))
    expect(host.style.display).toBe('none')
    expect(ipc.send.mock.calls.filter(call => call[0] === 'desktop:dialog-dismissed')).toHaveLength(1)
  })

  it('does not reveal the dialog again after the shell detaches it', async () => {
    vi.resetModules()
    ipc.handlers.clear()
    ipc.invoke.mockReset()
    ipc.send.mockReset()
    ipc.invoke.mockImplementation(channel => channel === 'updates:status' ? Promise.resolve(status('idle', { manual: false })) : Promise.resolve())
    dom = new JSDOM('<button id="origin">Original focus</button>')
    vi.stubGlobal('window', dom.window)
    vi.stubGlobal('document', dom.window.document)
    vi.stubGlobal('HTMLElement', dom.window.HTMLElement)
    vi.stubGlobal('ShadowRoot', dom.window.ShadowRoot)
    const module = await import('../src/preload/desktop-update-ui')
    module.mountDesktopUpdateUi({ surface: 'dialog' })
    await Promise.resolve()
    ipc.handlers.get('desktop:dialog-present')?.({}, { kind: 'update' })
    ipc.handlers.get('updates:status-changed')?.({}, status('up-to-date', { locale: 'zh', presentationId: 14 }))
    const host = required(document.getElementById('dsh-desktop-update-root'))
    expect(host.style.display).toBe('block')
    ipc.send.mockClear()
    ipc.handlers.get('desktop:dialog-detached')?.({}, undefined)
    expect(host.style.display).toBe('none')
    ipc.handlers.get('updates:status-changed')?.({}, status('available', { manual: false, availableVersion: '1.1.0', presentationId: 15 }))
    expect(host.style.display).toBe('none')
    expect(ipc.send).not.toHaveBeenCalledWith('desktop:dialog-reveal')
    ipc.handlers.get('desktop:dialog-present')?.({}, { kind: 'update' })
    ipc.handlers.get('updates:status-changed')?.({}, status('available', { manual: true, availableVersion: '1.1.0', presentationId: 16 }))
    expect(host.style.display).toBe('block')
  })

  it('reveals the dialog again after an automatic hide if the shell did not end the session', async () => {
    vi.resetModules()
    ipc.handlers.clear()
    ipc.invoke.mockReset()
    ipc.send.mockReset()
    ipc.invoke.mockImplementation(channel => channel === 'updates:status' ? Promise.resolve(status('idle', { manual: false })) : Promise.resolve())
    dom = new JSDOM('<button id="origin">Original focus</button>')
    vi.stubGlobal('window', dom.window)
    vi.stubGlobal('document', dom.window.document)
    vi.stubGlobal('HTMLElement', dom.window.HTMLElement)
    vi.stubGlobal('ShadowRoot', dom.window.ShadowRoot)
    const module = await import('../src/preload/desktop-update-ui')
    module.mountDesktopUpdateUi({ surface: 'dialog' })
    await Promise.resolve()
    ipc.handlers.get('desktop:dialog-present')?.({}, { kind: 'update' })
    ipc.handlers.get('updates:status-changed')?.({}, status('up-to-date', { locale: 'zh', presentationId: 17 }))
    const host = required(document.getElementById('dsh-desktop-update-root'))
    expect(host.style.display).toBe('block')
    ipc.handlers.get('updates:status-changed')?.({}, status('checking', { manual: false, source: 'runtime', presentationId: 17 }))
    expect(host.style.display).toBe('none')
    expect(ipc.send).toHaveBeenCalledWith('desktop:dialog-dismissed')
    ipc.send.mockClear()
    ipc.handlers.get('updates:status-changed')?.({}, status('available', { manual: false, availableVersion: '1.1.0', presentationId: 18 }))
    expect(host.style.display).toBe('block')
    expect(ipc.send).toHaveBeenCalledWith('desktop:dialog-reveal')
  })
})
