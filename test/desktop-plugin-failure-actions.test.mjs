// @vitest-environment jsdom
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const source = await readFile('packages/dsh-desktop-client-ui/client.js', 'utf8')
const ok = value => ({ ok: true, value })
const row = { name: 'demo', version: '1', status: 'skipped', thirdParty: true }
let root
beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true })
afterEach(async () => {
  if (root) await act(async () => root.unmount())
  root = undefined
  document.body.replaceChildren()
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
})

async function fixture(rows = [row], locale = 'zh', safeMode = false) {
  let definition, slot, publish
  const messages = new Map()
  const storage = new Map()
  const localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
  const confirm = vi.fn(() => true), openBundle = vi.fn(), unsubscribe = vi.fn()
  const restartHarness = vi.fn(async () => ({ ok: true }))
  const bridge = { subscribe: vi.fn(listener => { publish = listener; listener(rows); return unsubscribe }), retry: vi.fn(async () => ({ ok: true })) }
  const manager = {
    listBundles: vi.fn(async () => ok([{ name: 'demo', version: '1', enabled: true, installed: true }])),
    listVersions: vi.fn(async () => ok({ status: 'listed', installed: '1', registry: 'registry', versions: [
      { version: '5', bundle: true, incompatible: {} }, { version: '4', bundle: true, prerelease: true },
      { version: '3', bundle: true, deprecated: 'old' }, { version: '2', bundle: true }
    ] })),
    updateBundle: vi.fn(async () => ok({ step: 'install', result: { application: 'restart-required' } })),
    setBundleEnabled: vi.fn(async () => ok({ application: 'applied' }))
  }
  vm.runInNewContext(source, {
    document: { getElementById: () => true },
    window: { __ModuleLoader__: { load: value => { definition = value } }, confirm, localStorage,
      dshDesktop: { restartHarness }, dshDesktopPluginFailures: safeMode ? undefined : bridge }
  })
  definition.factory(id => id === 'react' ? React : {}).apply({
    effect: setup => setup(), theme: { overrideTokens: vi.fn() },
    get: key => ({ remote: { pluginManager: manager }, pluginNavigation: { openBundle } })[key],
    locale: {
      register: (name, dictionary) => { messages.set(name, dictionary) },
      bind: name => (key, params) => messages.get(name)[locale][key].replace(/\{(\w+)\}/g, (_, k) => params[k])
    },
    slots: {
      inject: (name, cb) => { if (name === 'shell.overlay') cb() },
      register: (config, component) => { slot = { config, component } }
    }
  })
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
  return { manager, bridge, openBundle, confirm, click, container, unsubscribe, publish, slot, restartHarness, reload }
}

it('opens official details and updates only the latest eligible version after confirmation', async () => {
  const { manager, openBundle, confirm, click, container } = await fixture()
  await click('插件详情')
  expect(openBundle).toHaveBeenCalledWith('demo')
  confirm.mockReturnValueOnce(false)
  await click('更新')
  expect(manager.updateBundle).not.toHaveBeenCalled()
  await click('更新')
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('从 1 更新至 2'))
  expect(manager.updateBundle).toHaveBeenCalledWith('demo', '2', { registry: 'registry' })
  expect(container.textContent).toContain('重启后生效')
  await click('关闭')
  expect(container.textContent).toBe('')
})

it('does not mutate a different version or report an interrupted update as installed', async () => {
  const { manager, click, confirm, container } = await fixture()
  manager.listBundles.mockResolvedValueOnce(ok([{ name: 'demo', version: 'new', installed: true, enabled: true }]))
  await click('停用')
  expect(confirm).not.toHaveBeenCalled()
  expect(manager.setBundleEnabled).not.toHaveBeenCalled()
  manager.updateBundle.mockResolvedValueOnce(ok({ step: 'remove', result: { application: 'restart-required' } }))
  await click('更新')
  expect(container.textContent).toContain('操作未完成')
  expect(container.textContent).not.toContain('已安装更新')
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

it('reports unavailable updates without calling install, and ignores stale check results', async () => {
  const { manager, click, confirm, container, publish } = await fixture()
  manager.listVersions.mockResolvedValueOnce(ok({ status: 'listed', installed: '1', versions: [] }))
  await click('更新')
  expect(container.textContent).toContain('未找到兼容')
  let settle
  manager.listVersions.mockReturnValueOnce(new Promise(resolve => { settle = resolve }))
  await click('更新')
  await act(async () => publish([]))
  await act(async () => settle(ok({ status: 'listed', installed: '1', versions: [{ version: '2', bundle: true }] })))
  expect(confirm).not.toHaveBeenCalled()
  expect(manager.updateBundle).not.toHaveBeenCalled()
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

it('keeps the rollback diagnosis when the same failure comes back during an update', async () => {
  const { manager, click, publish, container } = await fixture()
  let settle
  manager.updateBundle.mockReturnValueOnce(new Promise(resolve => { settle = resolve }))
  await click('更新')
  await act(async () => publish([]))
  await act(async () => publish([row]))
  await act(async () => settle(ok({ step: 'install', result: { application: 'failed' }, restore: { application: 'applied' } })))
  expect(container.textContent).toContain('已回滚到原版本')
  expect(container.querySelector('[aria-label="重试 demo"]')).not.toBeNull()
})

it('retries only the selected version and entry and refuses retries without a known version', async () => {
  const { container, bridge } = await fixture([{ ...row, entryId: 'first' }, { ...row, entryId: 'second' },
    { ...row, version: undefined, entryId: 'unknown' }])
  const button = text => container.querySelector(`[aria-label="${text}"]`)
  expect(button('重试 demo (unknown)').disabled).toBe(true)
  expect(button('更新 demo (unknown)').disabled).toBe(false)
  expect(button('插件详情 demo (unknown)').disabled).toBe(false)
  await act(async () => button('重试 demo (second)').click())
  expect(bridge.retry).toHaveBeenCalledExactlyOnceWith('demo', '1', 'second')
  expect(button('重试 demo (first)').disabled).toBe(false)
})

it.each([
  ['applied', undefined, '已安装更新。本次启动已跳过', true],
  ['restart-required', undefined, '重启后生效', true],
  ['failed', 'applied', '已回滚到原版本', false],
  ['cancelled', 'restart-required', '已回滚到原版本，重启后生效', true],
  ['failed', 'failed', '更新和回滚均失败', false],
  ['failed', 'overridden', '恢复被其他配置覆盖', false],
  ['failed', undefined, '操作未完成', false]
])('retains update %s and restore %s feedback after Host drops the row', async (application, restore, message, restart) => {
  const { manager, publish, container, click, restartHarness } = await fixture()
  let finish
  manager.updateBundle.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  await click('更新')
  await act(async () => publish([]))
  expect(container.textContent).toContain('处理中')
  await act(async () => finish(ok({ step: 'install', result: { application }, restore: restore && { application: restore } })))
  expect(container.textContent).toContain(message)
  expect(Boolean(container.querySelector('[aria-label="重启 demo"]'))).toBe(restart)
  expect(restartHarness).not.toHaveBeenCalled()
  await click('关闭')
  expect(container.textContent).toBe('')
})

it('keeps restart explicit and preserves the updated state after cancelling or failing to restart', async () => {
  const { manager, click, confirm, restartHarness, container } = await fixture()
  manager.updateBundle.mockResolvedValueOnce(ok({ step: 'install', result: { application: 'applied' } }))
  await click('更新')
  confirm.mockReturnValueOnce(false)
  await click('重启')
  expect(restartHarness).not.toHaveBeenCalled()
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('中断'))
  restartHarness.mockResolvedValueOnce({ ok: false })
  await click('重启')
  expect(container.textContent).toContain('已安装更新')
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
  expect(container.textContent).toContain('Restart Harness to load the new version')
  await click('Plugin details')
  expect(openBundle).toHaveBeenCalledWith('demo')
  await click('Dismiss')
  expect(container.textContent).toBe('')
  await reload()
  expect(buttons()).toEqual(['Restart', 'Plugin details', 'Dismiss'])
  await click('Restart')
  expect(restartHarness).toHaveBeenCalledOnce()
})

it('combines an in-flight update receipt and the Host restart event without losing the final outcome', async () => {
  const { manager, publish, click, container } = await fixture()
  let finish
  manager.updateBundle.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  await click('更新')
  await act(async () => publish([{ ...row, version: '2', status: 'restartRequired' }]))
  await act(async () => finish(ok({ step: 'install', result: { application: 'applied' } })))
  expect(container.querySelectorAll('.dsh-plugin-failure-row')).toHaveLength(1)
  expect(container.textContent).toContain('本次启动已跳过')
  expect([...container.querySelectorAll('button')].map(el => el.textContent)).toEqual(['重启', '插件详情', '关闭'])
  await click('关闭')
  expect(container.textContent).toBe('')
})
