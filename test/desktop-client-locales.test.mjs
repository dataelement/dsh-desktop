// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/src/client/focus.ts'
import '@deepseek-ai/dsh-client-ui-primitives/src/client/input-modality.ts'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { resolve } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true })
afterEach(() => {
  document.body.replaceChildren()
  document.documentElement.removeAttribute('data-input-modality')
  delete window.dshDesktop
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
  vi.restoreAllMocks()
})

it('uses Harness locale for every desktop client action and keeps registrations disposable', async () => {
  const source = await readFile(resolve('packages/dsh-desktop-client-ui/client.js'), 'utf8')
  let definition
  let active = 'ja'
  const dictionaries = new Map()
  const registrations = []
  const effects = []
  const confirm = vi.fn(() => false)
  vm.runInNewContext(source, {
    document: { getElementById: () => true, documentElement: { get lang() { throw new Error('DOM language must not be read') } } },
    window: { __ModuleLoader__: { load: (value) => { definition = value } }, dshDesktop: { openInFinder: vi.fn() }, confirm }
  })
  const plugin = definition.factory((id) => {
    if (id === 'react') return {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState: (initial) => [initial, vi.fn()]
    }
    if (id === '@deepseek-ai/dsh-client-ui-primitives/client') return { MenuItemButton: 'menu-item' }
    throw new Error(id)
  })
  plugin.apply({
    effect: (setup) => { const dispose = setup(); if (dispose) effects.push(dispose) },
    theme: { overrideTokens: () => () => undefined },
    locale: {
      register: (ns, messages) => { dictionaries.set(ns, messages); return () => dictionaries.delete(ns) },
      bind: (ns) => (key, params = {}) => {
        const messages = dictionaries.get(ns)
        const value = messages?.[active]?.[key] ?? messages?.en?.[key]
        if (!value) throw new Error(`Missing ${ns}:${active}:${key}`)
        return value.replace(/\{(\w+)\}/g, (match, name) => name in params ? String(params[name]) : match)
      }
    },
    slots: {
      inject: (_name, callback) => { const result = callback(); if (result?.[Symbol.iterator]) for (const _entry of result) void _entry; return result },
      register: (config, component) => { registrations.push({ config, component }); return () => {} }
    }
  })
  for (const messages of dictionaries.values()) {
    expect(Object.keys(messages).sort()).toEqual(['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh'])
    for (const entries of Object.values(messages)) {
      expect(Object.keys(entries).sort()).toEqual(Object.keys(messages.en ?? {}).sort())
      for (const [key, value] of Object.entries(entries)) {
        expect(value.trim()).not.toBe('')
        expect(value.match(/\{\w+\}/g) ?? []).toEqual(messages.en?.[key]?.match(/\{\w+\}/g) ?? [])
      }
    }
  }
  const deletion = registrations.find(item => item.config.id === 'desktop-delete-session')
  const injected = deletion.config.inject()
  const sessionProps = { ...injected, sessionId: 'session', displayTitle: '<My session>', useMenuOpenState: () => [true, vi.fn()] }
  const japanese = deletion.component(sessionProps)
  expect(japanese.children).toContain('セッションを完全に削除')
  japanese.props.onSelect()
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('<My session>'))
  expect(confirm).toHaveBeenCalledWith(expect.not.stringContaining('{title}'))
  active = 'fr'
  expect(deletion.component(sessionProps).children).toContain('Supprimer définitivement la session')
  expect(registrations.some(item => item.config.id === 'desktop-unread-session')).toBe(false)
  for (const dispose of effects) dispose()
  expect(dictionaries.size).toBe(0)
})

// Exercise the desktop slot with React. The public Menu primitive owns placement,
// keyboard navigation and focus. Simulate only its conditional row lifecycle here.
function Menu({ anchor, open, children, onClose, side, portal, className }) {
  return React.createElement('span', { className }, anchor, open && React.createElement('div', {
    role: 'menu', 'data-side': side, 'data-portal': portal,
    onKeyDown: event => { if (event.key === 'Escape') onClose() }
  }, children))
}
function MenuItemButton({ children, onSelect, disabled, separatorBefore }) {
  return React.createElement(React.Fragment, null,
    separatorBefore && React.createElement('hr'),
    React.createElement('button', { role: 'menuitem', onClick: onSelect, disabled }, children))
}
async function mountUtilities(bridge) {
  const openExternal = vi.fn()
  const openSettings = vi.fn()
  const Tooltip = vi.fn(({ children }) => children)
  const source = await readFile(resolve('packages/dsh-desktop-client-ui/client.js'), 'utf8')
  let definition
  let active = 'zh'
  const dictionaries = new Map()
  const effects = []
  let registration
  window.dshDesktop = bridge
  vm.runInNewContext(source, {
    document,
    window: { dshDesktop: bridge, open: openExternal, __ModuleLoader__: { load: value => { definition = value } } },
    Error
  })
  const plugin = definition.factory(id => {
    if (id === 'react') return React
    if (id === '@deepseek-ai/dsh-client-ui-primitives/client') return { Menu, MenuItemButton, Tooltip }
    throw new Error(id)
  })
  plugin.apply({
    effect: setup => { const cleanup = setup(); if (cleanup) effects.push(cleanup) },
    theme: { overrideTokens: () => () => undefined },
    locale: {
      register: (ns, messages) => { dictionaries.set(ns, messages); return () => dictionaries.delete(ns) },
      // Like Harness bind(), this function identity stays stable across switches.
      bind: ns => (key, params = {}) => {
        const template = dictionaries.get(ns)?.[active]?.[key] ?? dictionaries.get(ns)?.en?.[key]
        if (!template) throw new Error(`Missing ${ns}:${active}:${key}`)
        return template.replace(/\{(\w+)\}/g, (match, name) => name in params ? String(params[name]) : match)
      }
    },
    slots: {
      inject: (_name, callback) => { const result = callback(); if (result?.[Symbol.iterator]) for (const _entry of result) void _entry; return result },
      register: (config, component) => {
        if (config.name === 'settings.launcher') registration = { config, component }
        return () => {}
      }
    }
  })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const props = { ...registration.config.inject(), wide: true, openSettings, settingsOpen: false }
  const render = () => root.render(React.createElement(registration.component, props))
  await act(async () => { render() })
  let disposed = false
  const trigger = container.querySelector('[data-dsh-settings-trigger]')
  const toggle = () => act(async () => { trigger.click() })
  const clickItem = async selector => {
    if (!container.querySelector('[role=menu]')) await toggle()
    await act(async () => { container.querySelector(selector).closest('[role=menuitem]').click() })
  }
  return {
    container, trigger, toggle, clickItem, openSettings, openExternal,
    tooltip: () => Tooltip.mock.lastCall[0],
    async update(overrides) { Object.assign(props, overrides); await act(async () => { render() }) },
    async language(locale) { active = locale; await act(async () => { render() }) },
    clickRepair: () => clickItem('[data-dsh-repair-entry]'),
    async dispose() {
      if (disposed) return
      disposed = true
      await act(async () => { root.unmount() })
      for (const cleanup of effects.reverse()) cleanup()
      container.remove()
      expect(dictionaries.size).toBe(0)
    }
  }
}

it.each([true, false])('groups launch actions under one gear without a synthetic update (wide=%s)', async wide => {
  const bridge = { openRepairAgent: vi.fn(async () => ({ ok: true })), openMobilePairing: vi.fn(async () => {}) }
  const view = await mountUtilities(bridge)
  const { container, trigger } = view
  try {
    await view.update({ wide, settingsShortcut: { keys: ['⌘', ','], aria: 'Meta+,' } })
    expect(trigger.getAttribute('aria-keyshortcuts')).toBe('Meta+,')
    await view.update({ settingsShortcut: { keys: ['Ctrl', ','], aria: 'Control+,' } })
    expect(trigger.getAttribute('aria-keyshortcuts')).toBe('Control+,')
    await view.update({ settingsShortcut: undefined })
    expect(trigger.hasAttribute('aria-keyshortcuts')).toBe(false)
    expect(container.querySelectorAll('button')).toHaveLength(1)
    expect(trigger.getAttribute('aria-label')).toBe('设置')
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.textContent).toBe(wide ? '设置' : '')
    expect(view.tooltip()).toMatchObject({ label: '设置', disabled: false, onlyWhenClipped: wide })
    expect(trigger.querySelector('svg')).not.toBeNull()
    expect(window.getComputedStyle(trigger.parentElement).width).toBe('100%')
    expect(window.getComputedStyle(trigger).width).toBe(wide ? '100%' : '36px')
    expect(window.getComputedStyle(trigger).height).toBe(wide ? '44px' : '36px')
    const other = document.createElement('button')
    container.append(other)
    expect(window.getComputedStyle(other).width).not.toBe('36px')
    await act(async () => { trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })) })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(view.tooltip().disabled).toBe(true)
    const menu = container.querySelector('[role=menu]')
    expect(menu.dataset.side).toBe('top')
    expect(menu.dataset.portal).toBe('true')
    expect([...menu.querySelectorAll('[role=menuitem]')].map(button => button.textContent))
      .toEqual(['设置', '连接手机', '维修模式', '团队部署与支持'])
    expect(menu.querySelector('hr').nextElementSibling.textContent).toBe('团队部署与支持')
    await view.clickItem('[role=menuitem]')
    expect(view.openSettings).toHaveBeenCalledOnce()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await view.clickItem('[data-dsh-mobile-entry]')
    expect(bridge.openMobilePairing).toHaveBeenCalledOnce()
    expect(bridge.openRepairAgent).not.toHaveBeenCalled()
    await view.clickRepair()
    expect(bridge.openRepairAgent).toHaveBeenCalledOnce()
    await view.clickItem('[data-dsh-team-entry]')
    expect(view.openExternal).toHaveBeenCalledExactlyOnceWith(
      'https://dshdesktop.com/zh/enterprise/?utm_source=dsh_desktop&utm_medium=app&utm_content=menu',
      '_blank', 'noopener,noreferrer')
    await view.toggle()
    await view.update({ settingsOpen: true })
    expect(container.querySelector('[role=menu]')).toBeNull()
  } finally { await view.dispose() }
})

it('keeps the settings ring on keyboard focus return but not pointer focus return', async () => {
  const theme = document.createElement('style')
  theme.textContent = await readFile(resolve('node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles/base.css'), 'utf8')
  const view = await mountUtilities({ openRepairAgent: vi.fn() })
  document.head.append(theme)
  try {
    const { trigger } = view
    trigger.focus()
    await act(async () => { trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })) })
    const row = view.container.querySelector('[role=menuitem]')
    row.focus()
    await act(async () => { row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    // Menu restores the trigger with the Harness automatic-focus marker on Escape.
    focusWithoutRing(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(view.tooltip().disabled).toBe(false)
    expect(document.documentElement.dataset.inputModality).toBe('keyboard')
    expect(trigger.matches('[data-dsh-automatic-focus]:focus')).toBe(true)
    expect(getComputedStyle(trigger).outline).toContain('solid')
    trigger.blur()
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }))
    focusWithoutRing(trigger)
    expect(document.documentElement.dataset.inputModality).toBe('pointer')
    expect(getComputedStyle(trigger).outline).toBe('none')
  } finally {
    theme.remove()
    await view.dispose()
  }
})

it('shows the repair mode name when the language changes with the gear menu open', async () => {
  const view = await mountUtilities({ openRepairAgent: vi.fn() })
  try {
    await view.toggle()
    for (const [locale, label] of Object.entries({
      zh: '维修模式', en: 'Repair mode', ja: '修復モード', es: 'Modo de reparación',
      fr: 'Mode réparation', de: 'Reparaturmodus', ru: 'Режим восстановления', pt: 'Modo de reparo'
    })) {
      await view.language(locale)
      expect(view.container.querySelector('[data-dsh-repair-entry]').textContent, locale).toBe(label)
    }
  } finally { await view.dispose() }
})

it('keeps live phone state ahead of a late snapshot and localizes the connected menu', async () => {
  let notify
  let finish
  const status = new Promise(resolve => { finish = resolve })
  const view = await mountUtilities({
    openMobilePairing: vi.fn(),
    getMobileStatus: () => status,
    onMobileStatus: listener => { notify = listener }
  })
  try {
    await act(async () => { notify({ connected: true }); finish({ connected: false }) })
    const badge = () => view.trigger.querySelector('[data-connected]')
    expect(getComputedStyle(badge()).right).toBe('0px')
    await view.update({ wide: false })
    expect(getComputedStyle(badge()).right).toBe('-2px')
    await view.update({ wide: true })
    await view.toggle()
    expect(view.container.querySelector('[data-dsh-mobile-entry]').textContent).toBe('管理手机连接已连接')
    expect(view.container.querySelector('[data-dsh-repair-entry]')).toBeNull()
    await view.language('en')
    expect(view.trigger.getAttribute('aria-label')).toBe('Settings')
    expect(view.trigger.textContent).toBe('Settings')
    expect(view.container.querySelector('small').textContent).toBe('Connected')
    expect(view.container.querySelector('[data-dsh-team-entry]').textContent).toBe('Team deployment and support')
    await act(async () => { notify({ connected: false }) })
    expect(badge()).toBeNull()
    expect(view.container.querySelector('[data-dsh-mobile-entry]').textContent).toBe('Connect phone')
  } finally { await view.dispose() }
})

it('reports a phone failure on the gear in the rail and keeps it off the repair row', async () => {
  const view = await mountUtilities({
    openMobilePairing: async () => ({ ok: false }),
    openRepairAgent: vi.fn()
  })
  try {
    await view.update({ wide: false })
    await view.clickItem('[data-dsh-mobile-entry]')
    const message = '无法打开手机连接，请重试'
    expect(view.trigger.getAttribute('aria-description')).toBe(message)
    expect(view.container.querySelector('[role=alert]')).toBeNull()
    await view.toggle()
    expect(view.container.querySelector('[data-dsh-mobile-entry]').title).toBe(message)
    expect(view.container.querySelector('[data-dsh-repair-entry]').title).not.toBe(message)
    await view.toggle()
    await view.update({ wide: true })
    expect(view.container.querySelector('[role=alert]').textContent).toBe(message)
    expect(view.tooltip()).toMatchObject({ label: message, disabled: false, onlyWhenClipped: false })
  } finally { await view.dispose() }
})

it('retranslates status and ok-false internal errors with a stable Harness translator', async () => {
  const unsubscribe = vi.fn()
  const bridge = {
    getMobileStatus: vi.fn(async () => { throw new Error('status transport unavailable') }),
    onMobileStatus: vi.fn(() => unsubscribe),
    openRepairAgent: vi.fn(async () => ({ ok: false })),
    openMobilePairing: vi.fn(async () => {})
  }
  const view = await mountUtilities(bridge)
  try {
    expect(view.container.querySelector('[role=alert]').textContent).toBe('无法读取手机连接状态')
    await view.language('ja')
    expect(view.container.querySelector('[role=alert]').textContent).toBe('接続状態を取得できません。')
    expect(bridge.getMobileStatus).toHaveBeenCalledTimes(1)
    expect(bridge.onMobileStatus).toHaveBeenCalledTimes(1)
    await view.clickRepair()
    expect(view.container.querySelector('[role=alert]').textContent).toBe('修復を開けません。もう一度お試しください。')
    await view.language('fr')
    expect(view.container.querySelector('[role=alert]').textContent).toBe('Impossible d’ouvrir la réparation. Réessayez.')
  } finally { await view.dispose() }
  expect(unsubscribe).toHaveBeenCalledTimes(1)
})

it('keeps rejected and returned external diagnostics verbatim after switching language', async () => {
  const bridge = {
    getMobileStatus: vi.fn(async () => ({ connected: false })),
    openRepairAgent: vi.fn()
      .mockRejectedValueOnce(new Error('EACCES: diagnostic <raw>'))
      .mockResolvedValueOnce({ ok: false, error: 'backend diagnostic / original' })
  }
  const view = await mountUtilities(bridge)
  try {
    await view.clickRepair()
    expect(view.container.querySelector('[role=alert]').textContent).toBe('EACCES: diagnostic <raw>')
    await view.language('ja')
    expect(view.container.querySelector('[role=alert]').textContent).toBe('EACCES: diagnostic <raw>')
    expect(view.container.querySelector('[role=alert]').children).toHaveLength(0)
    await view.clickRepair()
    await view.language('de')
    expect(view.container.querySelector('[role=alert]').textContent).toBe('backend diagnostic / original')
  } finally { await view.dispose() }
})

it('ignores pending status and operation outcomes after unmount and unsubscribes', async () => {
  let rejectStatus
  let resolveOperation
  const status = new Promise((_resolve, reject) => { rejectStatus = reject })
  const operation = new Promise(resolve => { resolveOperation = resolve })
  const unsubscribe = vi.fn()
  const view = await mountUtilities({
    getMobileStatus: () => status,
    onMobileStatus: () => unsubscribe,
    openRepairAgent: () => operation
  })
  await view.clickRepair()
  await view.toggle()
  expect(view.container.querySelector('[data-dsh-repair-entry]').closest('button').disabled).toBe(true)
  await view.dispose()
  await act(async () => {
    rejectStatus(new Error('late status failure'))
    resolveOperation({ ok: false })
  })
  expect(unsubscribe).toHaveBeenCalledTimes(1)
  expect(document.querySelector('[data-dsh-utility-error]')).toBeNull()
})
