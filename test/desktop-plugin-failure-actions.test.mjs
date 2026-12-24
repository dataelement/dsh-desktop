// @vitest-environment jsdom
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { Context, Service } from '@deepseek-ai/cordis'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const source = await readFile('packages/dsh-desktop-client-ui/client.js', 'utf8')
const ok = value => ({ ok: true, value })
const row = { name: 'demo', version: '1', status: 'skipped', thirdParty: true }
let root
const fibers = []
beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true })
afterEach(async () => {
  if (root) await act(async () => root.unmount())
  root = undefined
  while (fibers.length) await fibers.pop().dispose()
  document.body.replaceChildren()
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
})

async function fixture(rows = [row], locale = 'zh', safeMode = false, cordis) {
  let definition, slot, publish, mountManager
  const messages = new Map()
  const storage = new Map()
  const localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
  const confirm = vi.fn(() => true), openBundle = vi.fn(), unsubscribe = vi.fn()
  const restartHarness = vi.fn(async () => ({ ok: true }))
  let client = { syncing: false, failures: [] }
  const subscriptions = new Set()
  const entries = {
    state: { getSnapshot: () => client, subscribe: listener => { subscriptions.add(listener); return () => subscriptions.delete(listener) } },
    retry: vi.fn(async () => {})
  }
  function sync(ids, syncing = false) {
    client = { syncing, failures: ids.map(id => ({ id, message: '/private/client.js' })) }
    for (const listener of subscriptions) listener()
  }
  const bridge = { subscribe: vi.fn(listener => { publish = listener; listener(rows); return unsubscribe }), retry: vi.fn(async () => ({ ok: true })), openLog: vi.fn(async () => ok()) }
  const manager = {
    listBundles: vi.fn(async () => ok([{ name: 'demo', version: '1', enabled: true, installed: true }])),
    listVersions: vi.fn(), updateBundle: vi.fn(),
    setBundleEnabled: vi.fn(async () => ok({ application: 'applied' }))
  }
  const logError = vi.fn()
  vm.runInNewContext(source, {
    console: { error: logError },
    document: { getElementById: () => true },
    window: { __ModuleLoader__: { load: value => { definition = value } }, confirm, localStorage,
      dshDesktop: { restartHarness }, dshDesktopPluginFailures: safeMode ? undefined : bridge }
  })
  const plugin = definition.factory(id => id === 'react' ? React : {})
  const services = {
    theme: { overrideTokens: vi.fn() }, pluginNavigation: { openBundle }, modules: { entries },
    locale: {
      register: (name, dictionary) => { messages.set(name, dictionary) },
      bind: name => (key, params) => messages.get(name)[locale][key].replace(/\{(\w+)\}/g, (_, k) => params[k])
    },
    slots: {
      inject: (name, cb) => { if (name === 'shell.overlay') cb() },
      register: (config, component) => { slot = { config, component } }
    }
  }
  if (cordis) {
    const ctx = new Context()
    for (const name of ['sessions', 'uiWorkspace', 'configForms', 'sidebarRight', 'sidebarRightTabs']) ctx.provide(name, {})
    for (const [name, service] of Object.entries(services)) ctx.provide(name, service)
    new Service(ctx, 'remote')
    mountManager = async () => {
      const owner = ctx.plugin(scope => { Object.assign(new Service(scope, 'remote.pluginManager'), manager) })
      fibers.push(owner)
      await owner
      return () => owner.dispose()
    }
    if (cordis.present) await mountManager()
    const fiber = ctx.plugin(plugin)
    fibers.push(fiber)
    await fiber
  } else {
    const remote = { get pluginManager() { throw new Error('cannot get property "remote.pluginManager" without inject') } }
    plugin.apply({
      ...services, effect: setup => setup(), get: key => key === 'remote' ? remote : services[key],
      inject: (names, setup) => {
        expect(names).toEqual(['remote', 'remote.pluginManager'])
        setup({ remote: { pluginManager: manager } })
      }
    })
  }
  const container = document.body.appendChild(document.createElement('div'))
  if (slot) {
    root = createRoot(container)
    await act(async () => root.render(React.createElement(slot.component, slot.config.inject())))
  }
  const click = async label => {
    const button = [...container.querySelectorAll('button')].find(el => el.textContent === label)
    expect(button).toBeDefined()
    await act(async () => button.click())
  }
  const reload = async () => {
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(React.createElement(slot.component, slot.config.inject())))
  }
  return { manager, bridge, openBundle, confirm, click, container, unsubscribe, publish, slot, restartHarness, reload, entries, sync, subscriptions, logError, mountManager }
}

it('offers row retry but no bundle mutation or navigation for isolation-only entries', async () => {
  const { manager, bridge, click, container } = await fixture([{ ...row, isolationOnly: true, entryId: 'manual' }])
  expect(container.textContent).not.toMatch(/停用|详情|更新/)
  await click('重试')
  expect(bridge.retry).toHaveBeenCalledWith('demo', '1', 'manual')
  expect(container.textContent).not.toMatch(/停用|详情|更新/)
  expect(manager.listBundles).not.toHaveBeenCalled()
  expect(manager.setBundleEnabled).not.toHaveBeenCalled()
})

it('disables through the scoped manager in a real Cordis context', async () => {
  const { manager, click, container, confirm } = await fixture([row], 'zh', false, { present: true })
  await click('停用')
  expect(confirm).toHaveBeenCalledOnce()
  expect(manager.setBundleEnabled).toHaveBeenCalledExactlyOnceWith('demo', false)
  expect(container.textContent).toContain('已停用')
})

it('keeps the overlay usable before the manager starts and after it stops in Cordis', async () => {
  const { manager, click, container, confirm, bridge, openBundle, logError, mountManager } =
    await fixture([row], 'zh', false, { present: false })
  expect(container.textContent).toContain('已跳过')
  await click('停用')
  expect(container.textContent).toContain('操作未完成')
  expect(confirm).not.toHaveBeenCalled()
  await click('查看日志')
  await click('详情与更新')
  expect(bridge.openLog).toHaveBeenCalledOnce()
  expect(openBundle).toHaveBeenCalledWith('demo')

  const stop = await mountManager()
  let settle
  manager.listBundles.mockReturnValueOnce(new Promise(resolve => { settle = resolve }))
  await click('停用')
  expect(manager.listBundles).toHaveBeenCalledOnce()
  await stop()
  await act(async () => settle(ok([{ name: 'demo', version: '1', installed: true, enabled: true }])))
  expect(confirm).not.toHaveBeenCalled()
  await click('停用')
  expect(manager.listBundles).toHaveBeenCalledOnce()
  expect(manager.setBundleEnabled).not.toHaveBeenCalled()
  await click('关闭')
  await click('重试')
  expect(bridge.retry).toHaveBeenCalledOnce()
  expect(logError).not.toHaveBeenCalled()
})

it('logs the original action exception without displaying it', async () => {
  const { manager, click, container, logError } = await fixture()
  const error = new Error('inventory failed')
  manager.listBundles.mockRejectedValueOnce(error)
  await click('停用')
  expect(logError).toHaveBeenCalledWith(expect.stringContaining('disable'), error)
  expect(container.textContent).toContain('操作未完成')
  expect(container.textContent).not.toContain(error.message)
})

it('shows page failures, uses only the official page retry, clears recovered entries and unsubscribes', async () => {
  const { sync, entries, container, click, bridge, subscriptions, reload } = await fixture([])
  await act(async () => sync(['demo']))
  expect(container.textContent).toContain('demo · 页面加载失败')
  expect(container.textContent).not.toContain('/private')
  expect(container.textContent).not.toContain('停用')
  await click('重试本页面同步')
  expect(entries.retry).toHaveBeenCalledOnce()
  expect(bridge.retry).not.toHaveBeenCalled()
  await act(async () => sync([]))
  expect(container.textContent).toBe('')
  await reload()
  expect(subscriptions.size).toBe(1)
  await act(async () => root.unmount())
  root = undefined
  expect(subscriptions.size).toBe(0)
})

it('combines client and Host failures while keeping both retry actions', async () => {
  const { container, sync, click, bridge, entries, publish } = await fixture()
  await act(async () => sync(['demo']))
  expect(container.querySelectorAll('.dsh-plugin-failure-row')).toHaveLength(1)
  await click('重试本页面同步')
  expect(entries.retry).toHaveBeenCalledOnce()
  expect(bridge.retry).not.toHaveBeenCalled()
  await act(async () => sync([]))
  expect(container.textContent).not.toContain('页面加载失败')
  await click('重试')
  expect(bridge.retry).toHaveBeenCalledExactlyOnceWith('demo', '1', undefined)
  await act(async () => publish([]))
  expect(container.textContent).toBe('')
})

it('explains the impact of an unavailable market installer without implying other features are unavailable', async () => {
  const { container } = await fixture([{ name: 'dsh-desktop-market-installer', status: 'failed', thirdParty: false }])
  expect(container.textContent).toContain('安装、更新和卸载')
  expect(container.textContent).not.toContain('对话')
})

it('hands skipped plugin updates to the official details page without issuing its own transaction', async () => {
  const { manager, openBundle, confirm, click, container } = await fixture()
  await click('详情与更新')
  expect(openBundle).toHaveBeenCalledExactlyOnceWith('demo')
  expect(manager.listVersions).not.toHaveBeenCalled()
  expect(manager.updateBundle).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
  expect(container.textContent).toContain('请点重试')
})

it('does not disable a different version', async () => {
  const { manager, click, confirm, container } = await fixture()
  manager.listBundles.mockResolvedValueOnce(ok([{ name: 'demo', version: 'new', installed: true, enabled: true }]))
  await click('停用')
  expect(confirm).not.toHaveBeenCalled()
  expect(manager.setBundleEnabled).not.toHaveBeenCalled()
  expect(container.textContent).toContain('插件状态已变化')
})

it('confirms disable, reports failures and supports retrying a failed change', async () => {
  const { manager, click, confirm, container } = await fixture([row], 'en')
  confirm.mockReturnValueOnce(false)
  await click('Disable')
  expect(manager.setBundleEnabled).not.toHaveBeenCalled()
  manager.setBundleEnabled.mockResolvedValueOnce(ok({ application: 'overridden' }))
  await click('Disable')
  expect(container.textContent).toContain('Action not completed')
  await click('Disable')
  expect(manager.setBundleEnabled).toHaveBeenCalledWith('demo', false)
  expect(container.textContent).toContain('Disabled.')
})

it('ignores a stale inventory read after a failure disappears', async () => {
  const { manager, click, confirm, publish } = await fixture()
  let settle
  manager.listBundles.mockReturnValueOnce(new Promise(resolve => { settle = resolve }))
  await click('停用')
  await act(async () => publish([]))
  await act(async () => settle(ok([{ name: 'demo', version: '1', installed: true, enabled: true }])))
  expect(confirm).not.toHaveBeenCalled()
  expect(manager.setBundleEnabled).not.toHaveBeenCalled()
})

it('keeps skipped rows actionable after dismiss, separates failures, and hides actions on one-time skips', async () => {
  const { click, container, bridge, unsubscribe } = await fixture([row, { ...row, name: 'bad', status: 'failed' },
    { ...row, name: 'once', status: 'once' }, { ...row, name: 'core', status: 'timeout', thirdParty: false }])
  expect(container.textContent).toContain('bad · 未能启动')
  expect(container.textContent).toContain('core · 启动超时')
  expect(container.textContent).toContain('once · 本次未加载')
  expect(container.querySelector('[aria-label="重试 once"], [aria-label="停用 core"]')).toBeNull()
  await click('关闭')
  const retry = container.querySelector('#dsh-desktop-plugin-skip-retry [aria-label="重试 demo"]')
  await act(async () => retry.click())
  expect(bridge.retry).toHaveBeenCalledWith('demo', '1', undefined)
  await act(async () => root.unmount())
  root = undefined
  expect(unsubscribe).toHaveBeenCalledOnce()
})

it.each([false, true])('preserves a skipped row until retry is confirmed (compact: %s)', async compact => {
  const { click, confirm, bridge, container, restartHarness } = await fixture([{ ...row, entryId: 'bad' }])
  if (compact) await click('关闭')
  const before = container.textContent
  bridge.retry.mockResolvedValueOnce({ ok: false, cancelled: true })
  await click('重试')
  expect(confirm).not.toHaveBeenCalled()
  expect(bridge.retry).toHaveBeenCalledExactlyOnceWith('demo', '1', 'bad')
  expect(container.textContent).toBe(before)
  await click('重试')
  expect(bridge.retry).toHaveBeenCalledTimes(2)
  expect(container.textContent).toContain('操作已保存，重启后生效')
  expect(restartHarness).not.toHaveBeenCalled()
})

it.each(['failed', 'timeout'])('does not ask to clear a skip for a %s row', async status => {
  const { click, confirm, bridge } = await fixture([{ ...row, status }])
  await click('重试')
  expect(confirm).not.toHaveBeenCalled()
  expect(bridge.retry).toHaveBeenCalledOnce()
})

it('keeps the saved retry receipt distinct when immediate restart fails', async () => {
  const { click, bridge, container } = await fixture([row])
  bridge.retry.mockResolvedValueOnce({ ok: false, retrySaved: true })
  await click('重试')
  expect(container.textContent).toContain('重试设置已保存')
  expect(container.textContent).not.toContain('操作未完成')
})

it('does not mount or query anything without the ordinary desktop bridge', async () => {
  const { slot, manager, bridge } = await fixture([], 'en', true)
  expect(slot).toBeUndefined()
  expect(manager.listBundles).not.toHaveBeenCalled()
  expect(bridge.subscribe).not.toHaveBeenCalled()
})

it.each([false, true])('shows a recurring failure instead of a stale disabled receipt (late: %s)', async late => {
  const { click, publish, container, manager } = await fixture()
  let settle
  if (late) manager.setBundleEnabled.mockReturnValueOnce(new Promise(resolve => { settle = resolve }))
  await click('停用')
  await act(async () => publish([]))
  expect(container.textContent).toContain(late ? '处理中' : '已停用')
  await act(async () => publish([row]))
  if (late) await act(async () => settle(ok({ application: 'applied' })))
  expect(container.textContent).not.toContain('已停用')
  expect(container.querySelector('[aria-label="重试 demo"]')).not.toBeNull()
  await act(async () => publish([]))
  expect(container.textContent).toBe('')
})

it('retries only the selected version and entry and refuses retries without a known version', async () => {
  const { container, bridge } = await fixture([{ ...row, entryId: 'first' }, { ...row, entryId: 'second' },
    { ...row, version: undefined, entryId: 'unknown' }])
  const button = text => container.querySelector(`[aria-label="${text}"]`)
  expect(button('重试 demo (unknown)').disabled).toBe(true)
  expect(button('详情与更新 demo (unknown)').disabled).toBe(false)
  await act(async () => button('重试 demo (second)').click())
  expect(bridge.retry).toHaveBeenCalledExactlyOnceWith('demo', '1', 'second')
  expect(button('重试 demo (first)').disabled).toBe(false)
})

it('keeps restart explicit after cancelling or failing to restart', async () => {
  const { click, confirm, restartHarness, container } = await fixture([{ ...row, status: 'restartRequired' }])
  confirm.mockReturnValueOnce(false)
  await click('重启')
  expect(restartHarness).not.toHaveBeenCalled()
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('中断'))
  restartHarness.mockResolvedValueOnce({ ok: false })
  await click('重启')
  expect(container.textContent).toContain('插件已安装')
  expect(container.textContent).toContain('操作未完成')
  await click('重启')
  expect(restartHarness).toHaveBeenCalledTimes(2)
})

it('coalesces Host restart messages for an updated package and only dismisses until reload', async () => {
  const pending = { ...row, version: '2', status: 'restartRequired' }
  const { container, click, reload, openBundle, restartHarness } = await fixture([
    { ...pending, entryId: 'first' }, { ...pending, entryId: 'second' }
  ], 'en')
  const buttons = () => [...container.querySelectorAll('button')].map(el => el.textContent)
  expect(buttons()).toEqual(['Restart', 'Plugin details', 'Dismiss'])
  expect(container.textContent).toContain('Plugin installed. Restart Harness to apply the change.')
  await click('Plugin details')
  expect(openBundle).toHaveBeenCalledWith('demo')
  await click('Dismiss')
  expect(container.textContent).toBe('')
  await reload()
  expect(buttons()).toEqual(['Restart', 'Plugin details', 'Dismiss'])
  await click('Restart')
  expect(restartHarness).toHaveBeenCalledOnce()
})
