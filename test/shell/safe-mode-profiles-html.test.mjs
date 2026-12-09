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
    const option = document.getElementById('profile-selector').options[0]
    expect(option.value).toBe('Enterprise')
    expect(option.querySelector('.profile-option-name').textContent).toBe('Enterprise')
    expect(option.querySelector('.profile-option-status').textContent).toBe('<img src=x>')
    expect(option.querySelector('.profile-option-detail').textContent).toBe('<script>bad()</script>')
    expect(option.querySelector('img, script')).toBeNull()
    document.getElementById('profiles-repair').click()
    expect(action).toHaveBeenCalledExactlyOnceWith('profiles-repair', { profiles: ['Enterprise'] })
    expect(document.getElementById('profile-maintenance').getAttribute('aria-busy')).toBe('true')
    expect(document.getElementById('profile-feedback').textContent).toBe(locale === 'zh' ? '正在修复 Profile…' : 'Repairing Profiles…')
    document.getElementById('profiles-repair-all').click()
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('lists all inspection reports in the menu and only repairs eligible profiles', () => {
    const { document, action } = page('en', {
      reports: [
        { name: 'linked', status: 'linked', repairable: false },
        { name: 'Enterprise', status: 'ready' },
        { name: 'busy', status: 'busy', repairable: false },
        { name: 'invalid', status: 'invalid', repairable: false }
      ], canInspect: true, canRepair: true
    })
    const selector = document.getElementById('profile-selector')
    expect(Array.from(selector.options, option => [option.value, option.disabled])).toEqual([
      ['linked', true], ['Enterprise', false], ['busy', true], ['invalid', true]
    ])
    expect(document.getElementById('profile-reports')).toBeNull()
    expect(selector.value).toBe('Enterprise')
    const repair = document.getElementById('profiles-repair')
    selector.value = 'busy'
    repair.click()
    expect(action).not.toHaveBeenCalled()
    selector.value = 'Enterprise'
    repair.click()
    expect(action).toHaveBeenCalledWith('profiles-repair', { profiles: ['Enterprise'] })
  })

  it('disables selected repair when every report is inspection-only', () => {
    const { document, action } = page('en', {
      reports: [{ name: 'linked', status: 'linked', repairable: false }], canInspect: true, canRepair: true
    })
    const selector = document.getElementById('profile-selector')
    expect(selector.disabled).toBe(false)
    expect(selector.selectedOptions[0].textContent).toBe('View statuses')
    expect(selector.options[1].disabled).toBe(true)
    expect(selector.options[1].querySelector('.profile-option-status').textContent).toBe('linked')
    expect(document.getElementById('profiles-repair').disabled).toBe(true)
    document.getElementById('profiles-repair').click()
    expect(action).not.toHaveBeenCalled()
  })

  it('uses the labelled native select and repairs only the chosen profile', () => {
    const { document, action } = page('zh', {
      reports: [{ name: 'desktop', status: '就绪' }, { name: 'web', status: '就绪' }],
      canInspect: true, canRepair: true
    })
    const selector = document.getElementById('profile-selector')
    expect(selector.tagName).toBe('SELECT')
    expect(selector.labels[0].textContent).toBe('选择 Profile')
    expect(selector.value).toBe('desktop')
    selector.value = 'web'
    document.getElementById('profiles-repair').click()
    expect(action).toHaveBeenCalledExactlyOnceWith('profiles-repair', { profiles: ['web'] })
    expect(selector.disabled).toBe(true)
  })

  it.each(['profiles-inspect', 'profiles-repair-all'])('sends %s with the expected selection', id => {
    const { document, action } = page('en', { reports: [{ name: 'desktop', status: 'ok' }], canInspect: true, canRepair: true })
    document.getElementById(id).click()
    expect(action).toHaveBeenCalledWith(id === 'profiles-inspect' ? id : 'profiles-repair', id === 'profiles-inspect' ? {} : { all: true })
  })

  it.each(['en', 'zh'])('shows bridge errors as text and permits retry (%s)', async locale => {
    const { document } = page(locale, { reports: [], canInspect: true, canRepair: false }, vi.fn().mockRejectedValue(new Error('<img> offline')))
    expect(document.getElementById('profile-selector').disabled).toBe(true)
    document.getElementById('profiles-inspect').click()
    await vi.waitFor(() => expect(document.getElementById('profile-feedback').textContent).toContain('<img> offline'))
    expect(document.getElementById('profile-feedback').querySelector('img')).toBeNull()
    expect(document.getElementById('profile-maintenance').getAttribute('aria-busy')).toBe('false')
    expect(document.getElementById('profiles-inspect').disabled).toBe(false)
  })
})
