import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const code = await readFile(new URL('../packages/dsh-desktop-market-installer/client.js', import.meta.url), 'utf8')
const ok = value => ({ ok: true, value })
const bundle = (extra = {}) => ({ name: 'dshmarket', installed: true, availability: 'profile', enabled: true, removable: true, version: '1.66.47', ...extra })
const changed = (extra = {}) => ok({ changed: true, application: 'restart-required', stage: 'enable', target: 'dshmarket', enabled: true, ...extra })
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve() }

function setup({ bundles = [], composed = false, language = 'en', desktop = {}, productName } = {}) {
  let inventory = bundles
  let exported
  let dictionaries
  let style
  const slots = new Map()
  const disposers = []
  const events = new Map()
  const resetEvents = new Map()
  const listen = map => (name, callback) => { map.set(name, callback); return () => map.delete(name) }
  const fetch = vi.fn(() => { throw new Error('HTTP calls are forbidden, including calls without Origin') })
  const setTimeout = vi.fn(() => { throw new Error('Polling is forbidden') })
  const manager = {
    listBundles: vi.fn(async () => ok(inventory)),
    installBundle: vi.fn(async () => { inventory = [bundle()]; return changed() }),
    setBundleEnabled: vi.fn(async () => { inventory = [bundle()]; return changed() }),
    removeBundle: vi.fn(async () => { inventory = []; return changed({ stage: 'remove', enabled: false }) })
  }
  let activeRender
  const React = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: initial => {
      const current = activeRender
      const index = current.index++
      if (!(index in current.state)) current.state[index] = initial
      return [current.state[index], value => { current.state[index] = typeof value === 'function' ? value(current.state[index]) : value }]
    },
    useEffect: effect => { if (!activeRender.mounted) activeRender.effects.push(effect) },
    useSyncExternalStore: (_subscribe, snapshot) => snapshot()
  }
  const document = {
    querySelector: () => style,
    createElement: () => ({ dataset: {}, remove: vi.fn(() => { style = undefined }) }),
    head: { appendChild: item => { style = item } }
  }
  const sandbox = { document, fetch, setTimeout, dshDesktop: desktop,
    __DSH_BOOT__: { entries: composed ? [{ id: 'dshmarket' }] : [] },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail } },
    window: { __DSH_PRODUCT_NAME__: productName, dispatchEvent: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), __ModuleLoader__: { load({ factory }) { exported = factory(() => React) } } }
  }
  vm.runInNewContext(code, sandbox)
  const ctx = {
    remote: { pluginManager: manager, $on: listen(events) }, on: listen(resetEvents),
    effect: effect => { const dispose = effect(); if (typeof dispose === 'function') disposers.push(dispose) },
    locale: { register: (_ns, value) => { dictionaries = value }, bind: () => key => dictionaries[language][key] },
    slots: { inject: (name, register) => {
      expect(['plugins.tab', 'settings.section', 'sidebar.panellist', 'main', 'plugins.add.actions', 'plugins.detail.section']).toContain(name)
      register()
    }, register: (options, Component) => { slots.set(options.id, { options, Component, props: options.inject() }) } }
  }
  exported.apply(ctx)
  const controller = slots.get(composed ? 'desktop-market-management' : 'market').props.controller
  const mount = id => {
    const { Component, props } = slots.get(id)
    const current = { index: 0, state: [], effects: [], mounted: false }
    return { render() {
      activeRender = current; current.index = 0
      const tree = Component(props)
      if (!current.mounted) { current.mounted = true; for (const effect of current.effects) effect() }
      return tree
    } }
  }
  return { manager, controller, slots, dictionaries: () => dictionaries, mount, events, resetEvents, fetch, setTimeout,
    inject: exported.inject, getStyle: () => style,
    dispose: () => {
      for (const dispose of disposers.reverse()) dispose()
      expect(fetch).not.toHaveBeenCalled()
      expect(setTimeout).not.toHaveBeenCalled()
    } }
}
function find(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(child => find(child, predicate))
  if (!node || typeof node !== 'object') return []
  return [...(predicate(node) ? [node] : []), ...find(node.props?.children, predicate)]
}
const text = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node && typeof node === 'object' ? text(node.props?.children) : ''
const button = (tree, label) => find(tree, node => node.type === 'button' && text(node) === label)[0]

describe('recommended market ordinary PluginManager client', () => {
  it.each(['en', 'zh'])('renders the product name while retaining the market identity (%s)', language => {
    const app = setup({ language, productName: 'Example 桌面' })
    const page = text(app.mount('market').render())
    expect(page).toContain('Example 桌面')
    expect(page).toContain('dsh-market')
    expect(page).not.toContain('DSH Desktop')
    app.dispose()
  })

  it('contributes composed market management to the alpha.3 Plugins tabs', () => {
    const app = setup({ composed: true })
    expect(app.slots.has('desktop-host-plugins')).toBe(false)
    expect(app.slots.get('desktop-market-management').options).toMatchObject({ name: 'plugins.tab', id: 'desktop-market-management' })
    expect(app.slots.get('desktop-market-management').options.label()).toBe('Install and update')
    expect(app.slots.get('desktop-market-settings').options).toMatchObject({ name: 'settings.section', id: 'desktop-market-settings', order: 40 })
    expect(app.slots.get('desktop-market-settings').options.label()).toBe('Plugin market')
    expect(app.slots.get('desktop-market-settings').Component).toBe(app.slots.get('desktop-market-management').Component)
    app.dispose()
  })

  it('installs through the remote contract with no HTTP calls (including no-Origin calls) or polling', async () => {
    const app = setup()
    await flush()
    expect(app.inject).toContain('remote.pluginManager')
    expect(app.controller.getSnapshot().status.phase).toBe('absent')
    const page = app.mount('market')
    expect(text(page.render())).toContain('Installs the latest version at or above 1.66.47')
    expect(text(page.render())).not.toContain('^1.66.47')
    const zh = setup({ language: 'zh' })
    await flush()
    expect(text(zh.mount('market').render())).toContain('将安装不低于 1.66.47 的最新版本')
    zh.dispose()
    button(page.render(), 'Install plugin market').props.onClick()
    await flush()
    expect(app.manager.installBundle).toHaveBeenCalledExactlyOnceWith('dshmarket@^1.66.47', { enabled: true })
    expect(app.controller.getSnapshot().status).toMatchObject({ phase: 'installed', enabled: true, application: 'restart-required', installedVersion: '1.66.47' })
    expect(text(page.render())).toContain('Restart Harness once')
    expect(app.fetch).not.toHaveBeenCalled()
    expect(app.setTimeout).not.toHaveBeenCalled()
    app.dispose()
  })

  it('holds the busy state across changed events and ignores duplicate install/remove attempts', async () => {
    const app = setup()
    await flush()
    const pending = deferred()
    app.manager.installBundle.mockReturnValueOnce(pending.promise)
    const installing = app.controller.install()
    const page = app.mount('market')
    expect(button(page.render(), 'Install plugin market').props.disabled).toBe(true)
    await app.events.get('plugin-manager/changed')()
    expect(app.controller.getSnapshot().status.phase).toBe('installing')
    await app.controller.install()
    await app.controller.uninstall()
    expect(app.manager.installBundle).toHaveBeenCalledTimes(1)
    expect(app.manager.removeBundle).not.toHaveBeenCalled()
    pending.resolve(changed())
    await installing
    expect(app.controller.getSnapshot().status.phase).not.toBe('installing')
    app.dispose()
  })

  it.each(['failed', 'cancelled', 'overridden'])('does not mistake ok:true application=%s for installation success and allows retry', async application => {
    const app = setup()
    await flush()
    app.manager.installBundle.mockResolvedValueOnce(changed({ application, error: { code: 'operation-error', diagnostic: 'install rejected' } }))
    await app.controller.install()
    const page = app.mount('market')
    expect(text(page.render())).toContain('install rejected')
    expect(button(page.render(), 'Try again').props.disabled).toBe(false)
    await app.controller.install()
    expect(app.controller.getSnapshot().error).toBeUndefined()
    expect(app.controller.getSnapshot().status.enabled).toBe(true)
    app.dispose()
  })

  it.each([
    { ok: false, error: { code: 'remote-error', diagnostic: 'remote rejected' } },
    new Error('connection lost')
  ])('recovers from transport failure without staying busy', async result => {
    const app = setup()
    await flush()
    if (result instanceof Error) app.manager.installBundle.mockRejectedValueOnce(result)
    else app.manager.installBundle.mockResolvedValueOnce(result)
    await app.controller.install()
    expect(app.controller.getSnapshot().error).toMatch(/remote rejected|connection lost/)
    expect(app.controller.getSnapshot().status.phase).not.toBe('installing')
    await app.controller.install()
    expect(app.manager.installBundle).toHaveBeenCalledTimes(2)
    app.dispose()
  })

  it('enables an installed disabled market instead of reinstalling and distinguishes applied results', async () => {
    const app = setup({ bundles: [bundle({ enabled: false })] })
    await flush()
    const page = app.mount('market')
    expect(button(page.render(), 'Enable plugin market').props.disabled).toBe(false)
    app.manager.setBundleEnabled.mockImplementationOnce(async () => changed({ application: 'applied' }))
    await app.controller.install()
    expect(app.manager.setBundleEnabled).toHaveBeenCalledExactlyOnceWith('dshmarket', true)
    expect(app.manager.installBundle).not.toHaveBeenCalled()
    expect(app.controller.getSnapshot().status.application).toBe('applied')
    app.dispose()
  })

  it('refreshes inventory after manager changes and connection resets, ignoring stale reads', async () => {
    const app = setup()
    await flush()
    expect(app.manager.listBundles).toHaveBeenCalledWith(undefined)
    const stale = deferred()
    app.manager.listBundles.mockReturnValueOnce(stale.promise)
    const oldRefresh = app.events.get('plugin-manager/changed')()
    app.manager.listBundles.mockResolvedValueOnce(ok([bundle({ enabled: false })]))
    await app.resetEvents.get('connection/reset')()
    stale.resolve(ok([])); await oldRefresh
    expect(app.controller.getSnapshot().status).toMatchObject({ phase: 'installed', enabled: false })
    app.dispose()
  })

  it('reports inventory failures and repairs missing packages with installBundle', async () => {
    const app = setup({ bundles: [bundle({ availability: 'missing' })] })
    await flush()
    expect(app.controller.getSnapshot().status.phase).toBe('incomplete')
    app.manager.listBundles.mockResolvedValueOnce({ ok: false, error: { diagnostic: 'inventory unavailable' } })
    await app.controller.refresh()
    expect(app.controller.getSnapshot().error).toBe('inventory unavailable')
    await app.controller.install()
    expect(app.manager.installBundle).toHaveBeenCalledTimes(1)
    app.dispose()
  })

  it('keeps the uninstalled management copy and shows the install card only after restart', async () => {
    const installed = setup({ composed: true, bundles: [bundle()] })
    await flush()
    await installed.controller.uninstall()
    const management = text(installed.mount('desktop-market-management').render())
    expect(management).toContain('Plugin market uninstalled')
    expect(management).toContain('Restart Harness to finish.')
    expect(installed.slots.has('market')).toBe(false)
    installed.dispose()

    const restarted = setup()
    await flush()
    expect([...restarted.slots.keys()]).toEqual(['market'])
    expect(text(restarted.mount('market').render())).toContain('Install plugin market')
    expect(restarted.slots.has('desktop-market')).toBe(false)
    restarted.dispose()
  })

  it('uses ordinary removeBundle and retains its restart outcome without touching the desktop uninstall bridge', async () => {
    const uninstallMarket = vi.fn()
    const app = setup({ composed: true, bundles: [bundle()], desktop: { uninstallMarket } })
    await flush()
    const page = app.mount('desktop-market-management')
    expect(button(page.render(), 'Uninstall plugin market').props.disabled).toBe(false)
    const pending = deferred()
    app.manager.removeBundle.mockImplementationOnce(async () => { await pending.promise; return changed({ stage: 'remove', enabled: false }) })
    const removing = app.controller.uninstall()
    expect(button(page.render(), 'Uninstall plugin market').props.disabled).toBe(true)
    await app.controller.uninstall()
    expect(app.manager.removeBundle).toHaveBeenCalledExactlyOnceWith('dshmarket')
    pending.resolve(); await removing
    expect(app.controller.getSnapshot().status.application).toBe('restart-required')
    expect(uninstallMarket).not.toHaveBeenCalled()
    app.dispose()
  })

  it.each([
    changed({ application: 'failed', error: { diagnostic: 'remove failed' } }),
    changed({ changed: false }),
    { ok: false, error: { diagnostic: 'remove unavailable' } }
  ])('exposes failed/no-op removal and re-enables the uninstall action', async result => {
    const app = setup({ composed: true, bundles: [bundle()] })
    await flush()
    app.manager.removeBundle.mockResolvedValueOnce(result)
    await app.controller.uninstall()
    const page = app.mount('desktop-market-management')
    expect(text(page.render())).toContain('Plugin market could not be uninstalled.')
    expect(button(page.render(), 'Uninstall plugin market').props.disabled).toBe(false)
    expect(app.controller.getSnapshot().error).toBeTruthy()
    await app.controller.uninstall()
    expect(app.controller.getSnapshot().status.phase).toBe('uninstalled')
    expect(text(page.render())).toContain('Plugin market uninstalled')
    app.dispose()
  })

  it('cleans up events, style and subscriptions, and ignores pending operations after disposal', async () => {
    const app = setup()
    await flush()
    const notify = vi.fn()
    const unsubscribe = app.controller.subscribe(notify)
    await app.controller.refresh()
    expect(notify).toHaveBeenCalledTimes(1)
    unsubscribe()
    const pending = deferred()
    app.manager.installBundle.mockReturnValueOnce(pending.promise)
    const installing = app.controller.install()
    const snapshot = app.controller.getSnapshot()
    const style = app.getStyle()
    const reads = app.manager.listBundles.mock.calls.length
    app.dispose()
    pending.resolve(changed()); await installing
    expect(app.controller.getSnapshot()).toBe(snapshot)
    expect(app.manager.listBundles).toHaveBeenCalledTimes(reads)
    expect(app.events.size).toBe(0)
    expect(app.resetEvents.size).toBe(0)
    expect(style.remove).toHaveBeenCalledTimes(1)
    expect(app.getStyle()).toBeUndefined()
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('ignores pending inventory after disposal', async () => {
    const app = setup()
    await flush()
    const pending = deferred()
    app.manager.listBundles.mockReturnValueOnce(pending.promise)
    const refreshing = app.controller.refresh()
    const snapshot = app.controller.getSnapshot()
    app.dispose()
    pending.resolve(ok([bundle()])); await refreshing
    expect(app.controller.getSnapshot()).toBe(snapshot)
  })

  it('honors the host restartRequired flag even when the manager applied its persisted change', async () => {
    const app = setup()
    await flush()
    app.manager.installBundle.mockResolvedValueOnce(changed({ application: 'applied', restartRequired: true }))
    app.manager.listBundles.mockResolvedValueOnce(ok([bundle()]))
    await app.controller.install()
    expect(app.controller.getSnapshot().status.application).toBe('restart-required')
    expect(text(app.mount('market').render())).toContain('Restart Harness once')
    app.dispose()
  })

  it('offers enable in the composed management tab and respects a non-removable bundle', async () => {
    const app = setup({ composed: true, bundles: [bundle({ enabled: false, removable: false })] })
    await flush()
    const tree = app.mount('desktop-market-management').render()
    expect(button(tree, 'Uninstall plugin market').props.disabled).toBe(true)
    expect(button(tree, 'Enable plugin market').props.disabled).toBe(false)
    button(tree, 'Enable plugin market').props.onClick()
    await flush()
    expect(app.manager.setBundleEnabled).toHaveBeenCalledExactlyOnceWith('dshmarket', true)
    app.dispose()
  })

  it.each([
    [false, false, 'en'], [false, true, 'zh'], [true, false, 'zh'], [true, true, 'en']
  ])('offers explicit replacement in composed=%s enabled=%s locale=%s without changing selection', async (composed, enabled, language) => {
    const app = setup({ composed, language, bundles: [bundle({ version: '1.66.40', enabled })] })
    await flush()
    const copy = app.dictionaries()[language]
    const page = app.mount(composed ? 'desktop-market-management' : 'market')
    const label = copy.update + ' · dshmarket@^1.66.47'
    const pending = deferred()
    app.manager.installBundle.mockImplementationOnce(async () => {
      await pending.promise
      return changed({ application: 'applied', restartRequired: true, enabled })
    })
    button(page.render(), label).props.onClick()
    expect(app.controller.getSnapshot().status.phase).toBe('installing')
    expect(button(page.render(), label).props.disabled).toBe(true)
    expect(text(page.render())).toContain(copy.installing)
    await app.controller.update()
    expect(app.manager.installBundle).toHaveBeenCalledExactlyOnceWith('dshmarket@^1.66.47', { expectedName: 'dshmarket', replace: true, enabled })
    expect(app.manager.setBundleEnabled).not.toHaveBeenCalled()
    pending.resolve(); await flush()
    expect(app.controller.getSnapshot().status).toMatchObject({ phase: 'installed', enabled, application: 'restart-required' })
    expect(text(page.render())).toContain(copy.updateRestartHint)
    expect(button(page.render(), copy.restart)).toBeDefined()
    app.dispose()
  })

  it.each(['failed', 'cancelled', 'overridden'])('retains a disabled selection and permits retry after replacement application=%s', async application => {
    const app = setup({ composed: true, bundles: [bundle({ version: '1.66.40', enabled: false })] })
    await flush()
    const page = app.mount('desktop-market-management')
    app.manager.installBundle.mockResolvedValueOnce(changed({ application, error: { diagnostic: 'replacement failed' } }))
    await app.controller.update()
    expect(app.controller.getSnapshot().status.enabled).toBe(false)
    expect(text(page.render())).toContain('Recommended plugin market update failed.')
    expect(text(page.render())).toContain('replacement failed')
    expect(button(page.render(), 'Update/reinstall recommended version · dshmarket@^1.66.47').props.disabled).toBe(false)
    app.manager.installBundle.mockResolvedValueOnce(changed({ application: 'applied', enabled: false }))
    await app.controller.update()
    expect(app.controller.getSnapshot().error).toBeUndefined()
    expect(text(page.render())).toContain('Recommended version updated; the enabled setting is preserved.')
    app.dispose()
  })

  it.each(['2.0.0', '3.1.0-beta.1', undefined, 'invalid'])('prevents recommended-major replacement for installed version %s', async version => {
    const app = setup({ bundles: [bundle({ version })] })
    await flush()
    const page = app.mount('market')
    expect(button(page.render(), 'Update/reinstall recommended version · dshmarket@^1.66.47').props.disabled).toBe(true)
    expect(text(page.render())).toContain('avoid a downgrade')
    await app.controller.update()
    expect(app.manager.installBundle).not.toHaveBeenCalled()
    app.dispose()
  })

  it.each(['1.66.47', '1.88.4'])('hides the recommended replacement once installed version %s already satisfies the pin', async version => {
    const app = setup({ composed: true, bundles: [bundle({ version })] })
    await flush()
    const page = app.mount('desktop-market-settings')
    expect(text(page.render())).toContain(version)
    expect(button(page.render(), 'Update/reinstall recommended version · dshmarket@^1.66.47')).toBeUndefined()
    expect(text(page.render())).not.toContain('avoid a downgrade')
    await app.controller.update()
    expect(app.manager.installBundle).not.toHaveBeenCalled()
    app.dispose()
  })

  it.each([false, true])('omits built-in image controls and bridge calls when composed=%s', async composed => {
    const desktop = new Proxy({}, { get: () => { throw new Error('The plugin market must not read the removed image bridge') } })
    const app = setup({ composed, desktop })
    await flush()
    expect([...app.slots.keys()]).toEqual(composed ? ['desktop-market-management', 'desktop-market-settings'] : ['market'])
    const tree = app.mount(composed ? 'desktop-market-management' : 'market').render()
    expect(find(tree, node => node.props?.['data-testid'] === 'built-in-image-generation-control')).toHaveLength(0)
    expect(app.getStyle().textContent).not.toContain('dshDesktopBuiltInImage')
    app.dispose()
  })

  it.each(['zh', 'en'])('preserves the recommended entry and matching dictionaries in %s', async language => {
    const app = setup({ language })
    await flush()
    expect(text(app.mount('market').render())).toContain(app.dictionaries()[language].community)
    expect(app.dictionaries().zh).toHaveProperty('enable')
    expect(Object.keys(app.dictionaries().zh).sort()).toEqual(Object.keys(app.dictionaries().en).sort())
    expect(Object.keys(app.dictionaries().en).some(key => key.startsWith('builtInImage'))).toBe(false)
    app.dispose()
  })
})

function hostSetup({ market, preset = [], plugins = true } = {}) {
  let exported
  let activeRender
  let inventory = []
  let releaseMarketService
  let restoreMarketService
  let controller
  let enableError
  let removeError
  const listeners = new Map()
  const entries = new Map()
  const mounted = new Map()
  const changedListeners = []
  const notify = (name) => { for (const listener of listeners.get(name) || []) listener() }
  const slotKey = (options) => `${options.name}:${options.id || options.key}`
  const slots = {
    entriesOfSlot: (name) => entries.get(name) || [],
    subscribe(name, fn) {
      const list = listeners.get(name) || []
      list.push(fn)
      listeners.set(name, list)
      return () => listeners.set(name, (listeners.get(name) || []).filter((item) => item !== fn))
    },
    inject(name, register) {
      if (name === 'plugins.tab' && !plugins) return
      register()
    },
    register(options, Component) {
      const name = options.name
      const injected = typeof options.inject === 'function' ? options.inject() : undefined
      if (injected?.controller) controller = injected.controller
      const record = { options, component: Component, locale: options.locale, injected }
      const list = entries.get(name) || []
      list.push(record)
      entries.set(name, list)
      mounted.set(slotKey(options), { options, Component, injected })
      const dispose = () => {
        entries.set(name, (entries.get(name) || []).filter((item) => item !== record))
        if (mounted.get(slotKey(options))?.Component === Component) mounted.delete(slotKey(options))
        notify(name)
      }
      record.dispose = dispose
      notify(name)
      return dispose
    }
  }
  for (const options of preset) slots.register(options, () => null)
  const sandbox = {
    document: { querySelector: () => undefined, createElement: () => ({ dataset: {} }), head: { appendChild() {} } },
    fetch: () => { throw new Error('HTTP calls are forbidden') },
    setTimeout: () => { throw new Error('Polling is forbidden') },
    __DSH_BOOT__: { entries: [{ id: 'dshmarket' }] },
    window: { __ModuleLoader__: { load({ factory }) { exported = factory(() => ({
      Fragment: Symbol('Fragment'),
      createElement: (type, props, ...children) => ({
        type,
        props: { ...props, children: children.length <= 1 ? children[0] : children }
      }),
      useState: initial => {
        if (!activeRender) return [initial, () => {}]
        const current = activeRender
        const index = current.index++
        if (!(index in current.state)) current.state[index] = initial
        return [current.state[index], value => {
          current.state[index] = typeof value === 'function' ? value(current.state[index]) : value
        }]
      },
      useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
      useRef: (initial) => ({ current: initial ?? null }),
      useEffect: () => {}
    })) } } }
  }
  vm.runInNewContext(code, sandbox)
  exported.apply({
    remote: {
      pluginManager: {
        listBundles: async () => ok(inventory),
        setBundleEnabled: async () => {
          if (enableError) throw new Error(enableError)
          inventory = inventory.map((item) => item?.name === 'dshmarket' ? { ...item, enabled: true } : item)
          return changed({ stage: 'enable', enabled: true })
        },
        removeBundle: async () => {
          if (removeError) throw new Error(removeError)
          inventory = []
          return changed({ stage: 'remove', enabled: false })
        }
      },
      $on: (name, callback) => {
        if (name !== 'plugin-manager/changed') return () => {}
        changedListeners.push(callback)
        return () => {
          const index = changedListeners.indexOf(callback)
          if (index >= 0) changedListeners.splice(index, 1)
        }
      }
    },
    on: () => () => {},
    effect: (effect) => effect(),
    locale: { register() {}, bind: () => (key) => key },
    slots,
    inject(services, callback) {
      if (!services.includes('market') || !market) return
      restoreMarketService = () => callback({ market })
      releaseMarketService = callback({ market })
    }
  })
  return {
    entries,
    mounted,
    controller: () => controller,
    failEnable(message = 'enable failed') { enableError = message },
    failRemove(message = 'remove failed') { removeError = message },
    add(options) { return slots.register(options, () => null) },
    async setInventory(next) {
      inventory = next
      for (const callback of [...changedListeners]) await callback()
    },
    releaseMarket() {
      const release = releaseMarketService
      releaseMarketService = undefined
      if (typeof release === 'function') release()
    },
    restoreMarket() {
      if (typeof restoreMarketService === 'function') releaseMarketService = restoreMarketService()
    },
    mount(key) {
      const slot = mounted.get(key)
      const current = { index: 0, state: [] }
      return { render() {
        activeRender = current
        current.index = 0
        const tree = slot.Component(slot.injected || {})
        activeRender = undefined
        return tree
      } }
    }
  }
}

describe('composed market doors follow the live slots', () => {
  it('insets the sidebar market page the same way as the plugins page', () => {
    const app = setup()
    const css = app.getStyle().textContent
    expect(css).toContain('.dshDesktopMarketPanel[data-plugin-panel]{--plugin-page-inset:clamp(24px, 4vw, 48px);box-sizing:border-box;height:100%;padding-inline:var(--plugin-page-inset)}')
    expect(css).not.toContain('max-width:960px')
    app.dispose()
  })

  it('fills settings and the sidebar when the market can render and both doors are empty', () => {
    const market = { render: vi.fn((props) => ({ type: 'market', props })), setSettingsVisible: vi.fn() }
    const host = hostSetup({ market })
    const catalog = host.mounted.get('settings.section:desktop-market-catalog')
    expect(catalog.options.label()).toBe('nav')
    expect(catalog.Component({ preferredSubsectionId: 'installed' }).props.children).toEqual({
      type: 'market', props: { preferredSubsectionId: 'installed', surface: 'settings' }
    })
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
    const icon = host.mounted.get('sidebar.panellist:desktop-market').Component({ size: 16 })
    expect(icon.props.children[0].props.children).toHaveLength(8)
    expect(icon.props.children[1].props.transform).toBe('rotate(9 12.39 3.74)')
    expect(host.mounted.get('main:desktop-market').Component({}).props.children.props.surface).toBe('sidebar')
    expect(host.mounted.get('plugins.tab:desktop-market-management').options.label()).toBe('managementTab')
    expect(host.mounted.has('settings.section:desktop-market-settings')).toBe(false)
    expect(market.setSettingsVisible).not.toHaveBeenCalled()
    expect(host.entries.get('settings.section').filter((entry) => entry.options.id === 'desktop-market-catalog')).toHaveLength(1)
  })

  it('keeps the market settings entry and still supplies a sidebar row', () => {
    const market = { render: vi.fn(() => ({ type: 'market' })), setSettingsVisible: vi.fn() }
    const host = hostSetup({
      market,
      preset: [{ name: 'settings.section', id: 'market', locale: 'dsh-market' }]
    })
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-settings')).toBe(false)
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
    expect(market.setSettingsVisible).not.toHaveBeenCalled()
  })

  it('treats a market-owned settings entry as occupied even when its id changed', () => {
    const host = hostSetup({
      market: { render: () => null },
      preset: [{ name: 'settings.section', id: 'custom-market', locale: 'dsh-market' }]
    })
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
  })

  it('yields the sidebar when the market later claims dsh-market', () => {
    const host = hostSetup({ market: { render: () => null } })
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
    host.add({ name: 'sidebar.panellist', id: 'dsh-market', locale: 'dsh-market' })
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('main:desktop-market')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(true)
  })

  it('yields a sidebar row identified only by the market locale', () => {
    const host = hostSetup({
      market: { render: () => null },
      preset: [{ name: 'sidebar.panellist', id: 'custom-row', locale: 'dsh-market' }]
    })
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(true)
  })

  it('leaves the sidebar empty after the market withdraws its own row', () => {
    const host = hostSetup({
      market: { render: () => null },
      preset: [{ name: 'sidebar.panellist', id: 'dsh-market' }]
    })
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    host.entries.get('sidebar.panellist').find((entry) => entry.options.id === 'dsh-market').dispose()
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('main:desktop-market')).toBe(false)
  })

  it('keeps a hidden settings door hidden when the market reports it', () => {
    const market = { render: () => null, settingsVisible: () => false, setSettingsVisible: vi.fn() }
    const host = hostSetup({ market })
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-settings')).toBe(false)
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('plugins.tab:desktop-market-management')).toBe(true)
    expect(market.setSettingsVisible).not.toHaveBeenCalled()
  })

  it('does not refill settings after the user hides a door the market reported', () => {
    let visible = true
    const market = { render: () => null, settingsVisible: () => visible }
    const host = hostSetup({
      market,
      preset: [{ name: 'settings.section', id: 'market', locale: 'dsh-market' }]
    })
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    visible = false
    host.entries.get('settings.section').find((entry) => entry.options.id === 'market').dispose()
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
  })

  it('supplies a sidebar when the visible settings door has no switch of its own', () => {
    const market = { render: () => null, settingsVisible: () => true, setSettingsVisible: vi.fn() }
    const host = hostSetup({
      market,
      preset: [{ name: 'settings.section', id: 'market', locale: 'dsh-market' }]
    })
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
    expect(market.setSettingsVisible).not.toHaveBeenCalled()
  })

  it('does not supply a sidebar when only the settings door remains on a market with switches', () => {
    const market = { render: () => null, settingsVisible: () => true }
    const host = hostSetup({
      market,
      preset: [
        { name: 'settings.section', id: 'market', locale: 'dsh-market' },
        { name: 'plugins.add.actions', id: 'dsh-market-browse', locale: 'dsh-market' }
      ]
    })
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('plugins.tab:desktop-market-management')).toBe(true)
  })

  it('treats the market detail section as its own door switch', () => {
    const host = hostSetup({
      market: { render: () => null, settingsVisible: () => true },
      preset: [{ name: 'plugins.detail.section', id: 'dsh-market-source', locale: 'dsh-market' }]
    })
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(true)
  })

  it('drops the desktop sidebar once the market add action appears', () => {
    const host = hostSetup({ market: { render: () => null, settingsVisible: () => true } })
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
    host.add({ name: 'plugins.add.actions', id: 'dsh-market-browse', locale: 'dsh-market' })
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('main:desktop-market')).toBe(false)
  })

  it('fills settings after the market withdraws its own section', () => {
    const host = hostSetup({
      market: { render: () => null },
      preset: [{ name: 'settings.section', id: 'market' }]
    })
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    host.entries.get('settings.section').find((entry) => entry.options.id === 'market').dispose()
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(true)
    expect(host.mounted.has('settings.section:desktop-market-settings')).toBe(false)
  })

  it('removes the old market doors when the installed package is disabled', async () => {
    const host = hostSetup({
      market: { render: () => ({ type: 'market' }) },
      preset: [{ name: 'settings.section', id: 'market' }]
    })
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
    expect(host.mounted.has('main:desktop-market')).toBe(true)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    await host.setInventory([bundle({ enabled: false, version: '1.66.21' })])
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('main:desktop-market')).toBe(false)
    host.releaseMarket()
    host.entries.get('settings.section').find((entry) => entry.options.id === 'market').dispose()
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('main:desktop-market')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-settings')).toBe(false)
    expect(host.mounted.has('plugins.tab:desktop-market-management')).toBe(true)
    const tree = host.mount('plugins.tab:desktop-market-management').render()
    expect(text(tree)).not.toContain('removed')
    expect(button(tree, 'install')).toBeUndefined()
    expect(button(tree, 'enable')).toBeDefined()
    await host.setInventory([bundle({ enabled: true, version: '1.66.21' })])
    host.add({ name: 'settings.section', id: 'market' })
    host.restoreMarket()
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
    expect(host.mounted.has('main:desktop-market')).toBe(true)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-settings')).toBe(false)

    const early = hostSetup({
      market: { render: () => ({ type: 'market' }) },
      preset: [{ name: 'settings.section', id: 'market' }]
    })
    early.releaseMarket()
    early.entries.get('settings.section').find((entry) => entry.options.id === 'market').dispose()
    expect(early.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(early.mounted.has('main:desktop-market')).toBe(false)
    expect(early.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(early.mounted.has('settings.section:desktop-market-settings')).toBe(false)
  })

  it('keeps the old market doors closed when enabling a disabled package fails', async () => {
    const host = hostSetup({
      market: { render: () => ({ type: 'market' }) },
      preset: [{ name: 'settings.section', id: 'market' }]
    })
    await host.setInventory([bundle({ enabled: false, version: '1.66.21' })])
    host.entries.get('settings.section').find((entry) => entry.options.id === 'market').dispose()
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    host.failEnable()
    const enabling = host.controller().install()
    expect(host.controller().getSnapshot().status?.phase).toBe('installing')
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    await enabling
    expect(host.controller().getSnapshot().status?.phase).toBe('error')
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('main:desktop-market')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-settings')).toBe(false)

    const enabled = hostSetup({
      market: { render: () => ({ type: 'market' }) }
    })
    await enabled.setInventory([bundle()])
    let hidden = false
    const unsubscribe = enabled.controller().subscribe(() => {
      if (!enabled.mounted.has('sidebar.panellist:desktop-market')) hidden = true
    })
    enabled.failRemove()
    await enabled.controller().uninstall()
    unsubscribe()
    expect(hidden).toBe(false)
    expect(enabled.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
    expect(enabled.controller().getSnapshot().status?.phase).toBe('error')
  })

  it('removes the old market doors when the package is uninstalled or already absent', async () => {
    const host = hostSetup({
      market: { render: () => ({ type: 'market' }) },
      preset: [{ name: 'settings.section', id: 'market' }]
    })
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
    await host.setInventory([bundle()])
    await host.controller().uninstall()
    expect(host.controller().getSnapshot().status?.phase).toBe('uninstalled')
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    await host.setInventory([])
    expect(host.controller().getSnapshot().status?.phase).toBe('absent')
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('main:desktop-market')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-settings')).toBe(false)
    await host.setInventory([bundle()])
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(true)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    host.releaseMarket()
    host.entries.get('settings.section').find((entry) => entry.options.id === 'market').dispose()
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('plugins.tab:desktop-market-management')).toBe(true)

    const absent = hostSetup({
      market: { render: () => ({ type: 'market' }) },
      preset: [{ name: 'settings.section', id: 'market' }]
    })
    await absent.setInventory([])
    absent.releaseMarket()
    absent.entries.get('settings.section').find((entry) => entry.options.id === 'market').dispose()
    expect(absent.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(absent.mounted.has('main:desktop-market')).toBe(false)
    expect(absent.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(absent.mounted.has('settings.section:desktop-market-settings')).toBe(false)
  })

  it('leaves an older settings entry in place and does not invent a sidebar without render', () => {
    const market = { setSettingsVisible: vi.fn() }
    const host = hostSetup({
      market,
      preset: [{ name: 'settings.section', id: 'market' }]
    })
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('settings.section:desktop-market-settings')).toBe(false)
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(host.mounted.has('plugins.tab:desktop-market-management')).toBe(true)
    expect(market.setSettingsVisible).not.toHaveBeenCalled()
  })

  it('keeps one repair entry when the market service cannot render and registered nothing', () => {
    const market = { setSettingsVisible: vi.fn() }
    const host = hostSetup({ market })
    expect(host.mounted.has('settings.section:desktop-market-settings')).toBe(true)
    expect(host.mounted.get('settings.section:desktop-market-settings').options.label()).toBe('nav')
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(false)
    expect(host.mounted.has('sidebar.panellist:desktop-market')).toBe(false)
    expect(market.setSettingsVisible).not.toHaveBeenCalled()
  })

  it('puts install and update in settings when the host has no plugins tab', () => {
    const host = hostSetup({ market: { render: () => null }, plugins: false })
    expect(host.mounted.has('plugins.tab:desktop-market-management')).toBe(false)
    expect(host.mounted.get('settings.section:desktop-market-install').options.label()).toBe('managementTab')
    expect(host.mounted.has('settings.section:desktop-market-catalog')).toBe(true)
  })
})
