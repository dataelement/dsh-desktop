import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'
import React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { auditStartupEntries, StartupError } from '@deepseek-ai/dsh-app-boot'

const sidebarPath = new URL('../node_modules/@deepseek-ai/dsh-client-ui-sidebar/lib/client.js', import.meta.url)
const conversationPath = new URL('../node_modules/@deepseek-ai/dsh-client-ui-conversation/lib/client.js', import.meta.url)

function loadSidebar() {
  let exports
  const document = {
    documentElement: { hasAttribute: (name) => name === 'data-platform' },
    querySelector: () => null,
    createElement: () => ({ dataset: {} }),
    head: { appendChild: () => {} }
  }
  const window = {
    setTimeout,
    clearTimeout,
    __ModuleLoader__: { load: ({ factory }) => {
      exports = factory(name => {
        if (name === 'react') return React
        if (name === 'react/jsx-runtime') return jsxRuntime
        if (name === '@deepseek-ai/dsh-client-store') return { createSnapshotStore: initial => ({ getSnapshot: () => initial, set: () => {} }) }
        if (name === '@deepseek-ai/dsh-client-ui-slots/client') return { resolveSlotLabel: value => value }
        if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return new Proxy({ isDarwinDesktop: () => false, Tooltip: ({ children }) => children, Menu: ({ anchor, children }) => React.createElement(React.Fragment, null, anchor, children) }, { get: (target, key) => target[key] ?? (() => null) })
        throw new Error(`Unexpected module ${name}`)
      })
    } }
  }
  return readFile(sidebarPath, 'utf8').then(code => {
    vm.runInNewContext(code, { window, document })
    return exports
  })
}

describe('0.2.3 workbench patch slots', () => {
  it('gives the workbench switcher its own sidebar grid row', async () => {
    const source = await readFile(sidebarPath, 'utf8')
    expect(source).toContain('grid-template-rows:8px max-content max-content 2px minmax(0,1fr)')
    expect(source).toContain('.hHd-Xa_quickSwitcher{grid-area:2/2;min-width:0}')
    expect(source).toContain('.hHd-Xa_panelList{flex-direction:column;flex:none;grid-area:3/2;')
    expect(source).toContain('.hHd-Xa_scrollArea:after{grid-row:4}')
    expect(source).toContain('.hHd-Xa_regionArea{flex-direction:column;grid-area:5/2;')
  })

  it.each([
    { panels: [], unpinned: [], hasActions: false, collapsed: true },
    { panels: [], unpinned: [], hasActions: false, collapsed: false },
    { panels: [{ id: 'plugins', label: 'Plugins' }], unpinned: [], hasActions: false },
    { panels: [{ id: 'plugins', label: 'Plugins' }, { id: 'schedules', label: 'Schedules' }, { id: 'custom', label: 'Custom panel' }], unpinned: ['plugins', 'schedules'], hasActions: true }
  ])('keeps one quick switcher and its native action alongside upstream panel pinning: $hasActions / $unpinned', async ({ panels, unpinned, hasActions, collapsed = false }) => {
    const sidebar = await loadSidebar()
    const registrations = []
    const startSession = vi.fn()
    const ctx = {
      get: () => ({ startSession }),
      effect: () => {},
      locale: { register: () => {}, subscribe: () => {} },
      slots: {
        entriesOfSlot: () => [], subscribe: () => {},
        inject: (_name, callback) => { const result = callback(); if (result?.[Symbol.iterator]) for (const _ of result) {} },
        registerFactory: () => () => {},
        register: (options, Component) => registrations.push({ options, Component })
      },
      shortcuts: { catalog: {} },
      layout: { toggleSidebar: () => {}, selectPanel: () => {} }
    }
    sidebar.apply(ctx)
    const leading = registrations.find(item => item.options.name === 'shell.leading')
    const headerMarkup = renderToStaticMarkup(React.createElement(leading.Component, {
      toggleSidebar: () => {}, startSession, trackEntryClick: () => {}, useRemoteAccess: () => true, useShortcuts: () => [], t: key => key
    }))
    expect(headerMarkup.match(/data-dsh-sidebar-new-session=""/g)).toHaveLength(1)
    const shell = registrations.find(item => item.options.name === 'sidebar')
    expect(shell.options.children['sidebar.quickSwitcher']).toEqual({ kind: 'single', scope: 'root' })
    expect(shell.options.children['sidebar.panellist.actions']).toEqual({ kind: 'list', scope: 'root' })
    expect(shell.options.children['sidebar.settings']).toEqual({ kind: 'single', scope: 'root' })
    expect(shell.options.children['sidebar.footer.action']).toEqual({ kind: 'list', scope: 'root' })
    const selectPanel = vi.fn()
    const setPinned = vi.fn()
    const trackEntryClick = vi.fn()
    const rendered = []
    const markup = renderToStaticMarkup(React.createElement(shell.Component, {
      collapsed, width: 250, startSession, toggleSidebar: () => {}, selectPanel, setPinned, trackEntryClick,
      usePanels: () => panels, useEntryPins: () => unpinned, useEntryActions: () => hasActions,
      useRemoteAccess: () => true,
      useShortcuts: () => [], usePanelInfo: selector => selector({ activePanelId: 'schedules' }), t: key => key,
      renderFactorySlot: () => null,
      renderSlot: (name, owner, options) => {
        rendered.push({ name, owner })
        if (name === 'sidebar.quickSwitcher') return React.createElement('span', null, 'Workbench switcher')
        if (name === 'sidebar.settings') return React.createElement('button', null, 'Settings contribution')
        if (name === 'sidebar.footer.action') return React.createElement('button', null, 'Recovery contribution')
        return options?.children ?? options?.fallback ?? null
      }
    }))
    expect(markup.match(/data-dsh-sidebar-new-session=""/g)).toHaveLength(1)
    const workbenchCode = await readFile(new URL('../packages/dsh-desktop-workbenches/client.js', import.meta.url), 'utf8')
    const visibilityRule = workbenchCode.match(/html\[data-dsh-workbench-active\] \[data-dsh-sidebar-new-session\]\{[^}]+\}/)[0]
    const dom = new JSDOM(`<html><head><style>${visibilityRule}</style></head><body>${markup}${headerMarkup}</body></html>`)
    const buttons = dom.window.document.querySelectorAll('[data-dsh-sidebar-new-session]')
    expect(buttons).toHaveLength(2)
    for (const active of [true, false, true, false]) {
      dom.window.document.documentElement.toggleAttribute('data-dsh-workbench-active', active)
      for (const button of buttons) expect(dom.window.getComputedStyle(button).display === 'none').toBe(active)
    }
    dom.window.close()

    expect(markup).toContain('Workbench switcher')
    const placed = new JSDOM(`<body>${markup}</body>`)
    const scrollArea = placed.window.document.querySelector('.hHd-Xa_scrollArea')
    const switcher = scrollArea?.querySelector('[data-dsh-sidebar-quick-switcher]')
    expect(switcher?.textContent ?? '').toContain('Workbench switcher')
    const panelList = scrollArea?.querySelector('.hHd-Xa_panelList')
    if (panelList) {
      expect(panelList.compareDocumentPosition(switcher) & placed.window.Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    }
    const settings = placed.window.document.querySelector('[data-dsh-sidebar-settings]')
    expect(settings?.textContent).toBe('Settings contribution')
    expect(settings?.previousElementSibling?.textContent).toBe('Recovery contribution')
    placed.window.close()
    for (const name of ['sidebar.settings', 'sidebar.footer.action']) {
      const contributions = rendered.filter(item => item.name === name)
      expect(contributions).toHaveLength(1)
      expect(contributions[0].owner).toEqual({ wide: !collapsed })
    }
    expect(markup.indexOf('Workbench switcher')).toBeGreaterThan(markup.indexOf('class="hHd-Xa_newSession"'))
    if (panels.length) expect(markup.indexOf('Workbench switcher')).toBeLessThan(markup.indexOf('class="hHd-Xa_panelList"'))
    const switchers = rendered.filter(item => item.name === 'sidebar.quickSwitcher')
    expect(switchers).toHaveLength(1)
    expect(switchers[0].owner).toEqual({ wide: !collapsed, startSession })
    switchers[0].owner.startSession('workspace-test')
    expect(startSession).toHaveBeenCalledWith('workspace-test')
    expect(trackEntryClick).not.toHaveBeenCalled()
    const more = rendered.filter(item => item.name === 'sidebar.panellist.actions')
    expect(more).toHaveLength(hasActions && panels.length ? 1 : 0)
    if (hasActions) {
      expect(markup).toContain('aria-label="Plugins"')
      expect(markup).toContain('aria-label="Custom panel"')
      expect(markup).not.toContain('aria-label="Schedules"')
      expect(more[0].owner.entries).toEqual([
        { id: 'schedules', label: 'Schedules', pinned: false, active: true },
        { id: 'custom', label: 'Custom panel', pinned: true, active: false }
      ])
      more[0].owner.onPinnedChange('schedules', true)
      expect(setPinned).toHaveBeenCalledWith('schedules', true)
      more[0].owner.onOpen('schedules')
      expect(selectPanel).toHaveBeenCalledWith('schedules')
      expect(trackEntryClick).toHaveBeenCalledExactlyOnceWith({ menu_name: 'cron', position: 'sidebar_more' })
      more[0].owner.onOpen('custom')
      expect(selectPanel).toHaveBeenLastCalledWith('custom')
      expect(trackEntryClick).toHaveBeenCalledTimes(1)
    }
  })

  it('isolates a failed optional workbench without hiding a failed core entry', async () => {
    const makeEntry = (id, workbench) => ({
      disabled: false,
      parent: { tree: { import: async () => { throw new Error(`${id} import failed`) } } },
      options: { id, name: id, __dshPluginOwner: workbench ? { workbench: true } : undefined },
      lastImportError: new Error(`${id} import failed`),
      _failure: () => new Error(`${id} failed`)
    })
    const optional = makeEntry('third-party-workbench', true)
    const warnings = []
    await expect(auditStartupEntries({ loader: { root: { data: [] }, entries: () => [optional] } }, 'test', line => warnings.push(line))).resolves.toBeUndefined()
    expect(warnings.join('')).toContain('third-party-workbench')
    const core = makeEntry('webserver', false)
    await expect(auditStartupEntries({ loader: { root: { data: [] }, entries: () => [optional, core] } }, 'test', () => {})).rejects.toBeInstanceOf(StartupError)
    const thirdParty = makeEntry('third-party-plugin', false)
    const isolated = []
    await expect(auditStartupEntries({ loader: { root: { data: [] }, entries: () => [thirdParty] } }, 'test', line => isolated.push(line))).resolves.toBeUndefined()
    expect(isolated.join('')).toContain('third-party-plugin')
  })

  it('keeps the native conversation as fallback for the workbench frame', async () => {
    const source = await readFile(conversationPath, 'utf8')
    expect(source).toContain('return renderSlot("desktop.workbench.frame", { conversation }, { fallback: conversation });')
    expect(source).toContain('"desktop.workbench.frame": { kind: "single", scope: "root" }')
  })
})
