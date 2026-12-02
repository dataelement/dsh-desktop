import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildSafeModeViewModel } from '../../src/main/safe-mode'

const html = await readFile(new URL('../../build/safe-mode.html', import.meta.url), 'utf8')
const windows = []
afterEach(() => windows.splice(0).forEach(window => window.close()))

function page(locale, maintenance, action = vi.fn(() => new Promise(() => {}))) {
  const model = buildSafeModeViewModel({ locale, plugins: ['example-plugin'], profileMaintenance: maintenance })
  const url = 'https://desktop.test/safe-mode.html?state=' + encodeURIComponent(JSON.stringify(model))
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' })
  windows.push(dom.window)
  dom.window.dshSafeMode = { action }
  dom.window.eval(Array.from(dom.window.document.querySelectorAll('script'), script => script.textContent).join('\n'))
  return { document: dom.window.document, action, window: dom.window }
}

describe('Safe Mode profile maintenance HTML', () => {
  it('hides maintenance for legacy callers while retaining plugins', () => {
    const { document } = page('en')
    expect(document.getElementById('profile-maintenance').hidden).toBe(true)
    expect(document.getElementById('items').textContent).toContain('example-plugin')
  })

  it.each(['en', 'zh'])('renders exact names and unsafe reports as text with accessible busy state (%s)', locale => {
    const { document, action } = page(locale, {
      reports: [{ name: 'Enterprise', status: '<img src=x>', detail: '<script>bad()</script>' }], canInspect: true, canRepair: true
    })
    expect(document.getElementById('profile-selector').textContent).toBe('Enterprise')
    expect(document.getElementById('profile-reports').textContent).toContain('<img src=x>')
    expect(document.getElementById('profile-reports').querySelector('img, script')).toBeNull()
    document.getElementById('profiles-repair').click()
    expect(action).toHaveBeenCalledExactlyOnceWith('profiles-repair', { profiles: ['Enterprise'] })
    expect(document.getElementById('profile-maintenance').getAttribute('aria-busy')).toBe('true')
    expect(document.getElementById('profile-feedback').textContent).toBe(locale === 'zh' ? '正在修复 Profile…' : 'Repairing Profiles…')
    document.getElementById('profiles-repair-all').click()
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('lists all inspection reports but offers only repairable profiles for selected repair', () => {
    const { document, action } = page('en', {
      reports: [
        { name: 'linked', status: 'linked', repairable: false },
        { name: 'Enterprise', status: 'ready' },
        { name: 'busy', status: 'busy', repairable: false },
        { name: 'invalid', status: 'invalid', repairable: false }
      ], canInspect: true, canRepair: true
    })
    expect(Array.from(document.getElementById('profile-selector').options, option => option.value)).toEqual(['Enterprise'])
    expect(document.getElementById('profile-reports').children).toHaveLength(4)
    document.getElementById('profiles-repair').click()
    expect(action).toHaveBeenCalledWith('profiles-repair', { profiles: ['Enterprise'] })
  })

  it('disables selected repair when every report is inspection-only', () => {
    const { document, action } = page('en', {
      reports: [{ name: 'linked', status: 'linked', repairable: false }], canInspect: true, canRepair: true
    })
    expect(document.getElementById('profile-selector').disabled).toBe(true)
    expect(document.getElementById('profiles-repair').disabled).toBe(true)
    expect(document.getElementById('profile-reports').textContent).toContain('linked')
    document.getElementById('profiles-repair').click()
    expect(action).not.toHaveBeenCalled()
  })

  it.each(['profiles-inspect', 'profiles-repair-all'])('sends %s with the expected selection', id => {
    const { document, action } = page('en', { reports: [{ name: 'desktop', status: 'ok' }], canInspect: true, canRepair: true })
    document.getElementById(id).click()
    expect(action).toHaveBeenCalledWith(id === 'profiles-inspect' ? id : 'profiles-repair', id === 'profiles-inspect' ? {} : { all: true })
  })

  it.each(['en', 'zh'])('shows bridge errors as text and permits retry (%s)', async locale => {
    const { document } = page(locale, { reports: [], canInspect: true, canRepair: false }, vi.fn().mockRejectedValue(new Error('<img> offline')))
    document.getElementById('profiles-inspect').click()
    await vi.waitFor(() => expect(document.getElementById('profile-feedback').textContent).toContain('<img> offline'))
    expect(document.getElementById('profile-feedback').querySelector('img')).toBeNull()
    expect(document.getElementById('profile-maintenance').getAttribute('aria-busy')).toBe('false')
    expect(document.getElementById('profiles-inspect').disabled).toBe(false)
  })
})
