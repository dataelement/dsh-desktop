import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const flatten = node => !node || typeof node !== 'object' ? [] : Array.isArray(node)
  ? node.flatMap(flatten) : [node, ...flatten(node.props?.children)]
const evaluate = node => typeof node.type === 'function' ? node.type(node.props) : node

async function sidebar({ collapsed = false, panels = [], unpinned = [], contribution, darwinDesktop = false, windowsTitlebar = false } = {}) {
  let plugin
  let registration
  let Root
  const calls = []
  const jsx = (type, props, key) => ({ type, props, key })
  const store = initial => {
    let current = initial
    return { getSnapshot: () => current, set: value => { current = value }, subscribe: () => () => {} }
  }
  const primitives = { Tooltip: 'Tooltip', Menu: 'Menu', useModalLayer() {}, isDarwinDesktop: () => darwinDesktop }
  const dependencies = {
    react: { useState: value => [value, () => {}], useRef: current => ({ current }), useEffect() {}, useLayoutEffect() {}, useMemo: value => value(), useCallback: fn => fn, useId: () => 'sidebar-test' },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@deepseek-ai/dsh-client-store': { createSnapshotStore: store },
    '@deepseek-ai/dsh-client-ui-slots/client': { resolveSlotLabel: label => label },
    '@deepseek-ai/dsh-client-ui-primitives/client': primitives
  }
  const sandbox = { window: { __ModuleLoader__: { load({ factory }) { plugin = factory(id => dependencies[id]) } } } }
  // Capture the public slot registration from the actual unchanged factory.
  vm.runInNewContext(await readFile(new URL('../node_modules/@deepseek-ai/dsh-client-ui-sidebar/lib/client.js', import.meta.url), 'utf8'), sandbox)
  sandbox.document = { documentElement: { hasAttribute: name => windowsTitlebar && name === 'data-windows-titlebar' } }
  const startSession = vi.fn()
  const selectPanel = vi.fn()
  const toggleSidebar = vi.fn()
  plugin.apply({
    get: name => name === 'uiWorkspace' ? { startSession } : undefined, layout: { selectPanel, toggleSidebar },
    locale: { register() {}, subscribe: () => () => {} }, effect() {}, shortcuts: { catalog: {} },
    slots: {
      inject: (_name, callback) => { const result = callback(); if (result?.[Symbol.iterator]) for (const _ of result) {} },
      registerFactory: () => () => {},
      register(options, component) { if (options.name === 'sidebar') { registration = options; Root = component }; return () => {} },
      entriesOfSlot: () => [], subscribe: () => () => {}
    }
  })
  expect(registration.children['sidebar.primaryNavigation']).toEqual({ kind: 'single', scope: 'root' })
  const { hooks: _hooks, ...injected } = registration.inject()
  const props = {
    ...injected, collapsed, width: 240, drawer: false,
    usePanels: select => select(panels), useEntryPins: select => select(unpinned),
    useEntryActions: select => select(true), useShortcuts: select => select([]),
    usePanelInfo: select => select({ activePanelId: 'plugins' }), useRemoteAccess: () => true,
    t: key => key,
    renderFactorySlot(name, owner, options) {
      calls.push({ name, owner, options })
      return { type: 'factory-slot', props: { name, owner, options } }
    },
    renderSlot(name, owner, options) {
      calls.push({ name, owner, options })
      if (name === 'sidebar.primaryNavigation') return contribution ? contribution(owner) : options.fallback
      return { type: 'slot', props: { name, owner, options } }
    }
  }
  return { render: () => Root(props), calls, startSession, selectPanel, toggleSidebar }
}

const panels = [{ id: 'plugins', label: 'Plugins', order: 0 }, { id: 'schedules', label: 'Schedules', order: 1 }, { id: 'custom', label: 'Custom', order: 2 }]

describe('sidebar primary navigation public slot', () => {
  it('keeps native pinned rows and More callbacks when no contribution is registered', async () => {
    const shell = await sidebar({ panels, unpinned: ['plugins', 'custom'] })
    const tree = shell.render()
    const native = flatten(tree).filter(node => node.type?.name === 'PanelRow')
    expect(native.map(node => node.props.id)).toEqual(['plugins', 'schedules'])
    const pluginRow = evaluate(native[0])
    const button = flatten(pluginRow).find(node => node.type === 'button')
    button.props.onClick()
    expect(shell.selectPanel).toHaveBeenCalledExactlyOnceWith('plugins')
    const more = flatten(tree).find(node => node.type?.name === 'PanelMoreMenu')
    expect(more.props.entries.map(entry => entry.id)).toEqual(['schedules', 'custom'])
    more.props.onOpen('custom')
    expect(shell.selectPanel).toHaveBeenLastCalledWith('custom')
    more.props.onOpen('unknown')
    expect(shell.selectPanel).toHaveBeenCalledTimes(2)
    expect(shell.calls.filter(call => call.name === 'sidebar.primaryNavigation')).toHaveLength(1)
    const names = shell.calls.map(call => call.name)
    expect(names.indexOf('sidebar.quickSwitcher')).toBeLessThan(names.indexOf('sidebar.primaryNavigation'))
    expect(names.indexOf('sidebar.primaryNavigation')).toBeLessThan(names.indexOf('sidebar.workspaces'))
  })

  it.each([false, true])('renders one contribution with real navigation callbacks (collapsed=%s)', async collapsed => {
    let owner
    const contribution = vi.fn(props => { owner = props; return { type: 'custom-navigation', props: { style: { width: '100%' }, children: 'A deliberately long full-width navigation contribution' } } })
    const shell = await sidebar({ collapsed, panels, contribution })
    const tree = shell.render()
    expect(contribution).toHaveBeenCalledTimes(1)
    expect(flatten(tree).filter(node => node.type === 'custom-navigation')).toHaveLength(1)
    expect(flatten(tree).filter(node => node.type?.name === 'PanelRow' || node.type?.name === 'PanelMoreMenu')).toHaveLength(0)
    expect(owner.wide).toBe(!collapsed)
    expect(owner.panels).toBe(panels)
    owner.startSession('workspace-id')
    expect(shell.startSession).toHaveBeenCalledExactlyOnceWith('workspace-id')
    owner.selectPanel('schedules')
    expect(shell.selectPanel).toHaveBeenCalledExactlyOnceWith('schedules')
    owner.expandSidebar()
    expect(shell.toggleSidebar).toHaveBeenCalledTimes(collapsed ? 1 : 0)
    owner.renderPanelIcon('plugins')
    expect(shell.calls.at(-1)).toMatchObject({ name: 'sidebar.panellist', owner: { size: 16, active: false }, options: { only: 'plugins' } })
    const clicked = vi.fn()
    const action = evaluate(owner.renderAction({ id: 'custom', label: 'Long accessible custom label', expanded: false, active: true, onClick: clicked }))
    expect(action.props.side).toBe('right')
    expect(action.props.disabled).toBe(!collapsed)
    const button = flatten(action).find(node => node.type === 'button')
    expect(button.props).toMatchObject({ 'aria-label': 'Long accessible custom label', 'aria-current': 'page', 'aria-haspopup': 'menu', 'aria-expanded': false })
    button.props.onClick()
    expect(clicked).toHaveBeenCalledTimes(1)
    const label = flatten(button).find(node => node.type === 'span' && node.props.children === 'Long accessible custom label')
    if (collapsed) expect(label).toBeUndefined()
    else expect(label.props.className).toBeTruthy()
  })

  it('keeps empty native navigation empty while allowing a contribution without panel entries', async () => {
    const empty = await sidebar()
    expect(flatten(empty.render()).filter(node => node.type === 'nav')).toHaveLength(0)
    const custom = await sidebar({ contribution: () => ({ type: 'custom-navigation', props: {} }) })
    expect(flatten(custom.render()).filter(node => node.type === 'custom-navigation')).toHaveLength(1)
  })

  it('omits the macOS logo row so 新会话 stays under the traffic-light strip', async () => {
    const web = await sidebar()
    const mac = await sidebar({ darwinDesktop: true })
    const classNames = tree => flatten(tree).map(node => node.props?.className).filter(Boolean)
    expect(classNames(web.render()).some(name => String(name).includes('logoRow'))).toBe(true)
    expect(classNames(mac.render()).some(name => String(name).includes('logoRow'))).toBe(false)
    expect(classNames(mac.render()).some(name => String(name).includes('topStrip'))).toBe(true)
    expect(flatten(mac.render()).some(node => node.props?.['data-dsh-sidebar-new-session'] !== undefined || node.props?.className?.includes?.('newSession'))).toBe(true)
  })

  it('keeps the Windows titlebar toggle and skips the logo row', async () => {
    const windows = await sidebar({ windowsTitlebar: true })
    const tree = windows.render()
    const classNames = flatten(tree).map(node => node.props?.className).filter(Boolean)
    expect(classNames.some(name => String(name).includes('logoRow'))).toBe(false)
    expect(flatten(tree).some(node => node.props?.['data-sidebar-toggle'] !== undefined)).toBe(true)
    expect(flatten(tree).some(node => node.props?.['data-dsh-sidebar-new-session'] !== undefined || node.props?.className?.includes?.('newSession'))).toBe(true)
  })
})
