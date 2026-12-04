import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { afterEach, expect, it, vi } from 'vitest'

const source = await readFile(new URL('../packages/dsh-desktop-workbenches/client.js', import.meta.url), 'utf8')
afterEach(() => vi.useRealTimers())

function fixture() {
  let Workbenches
  const window = {
    sessionStorage: { getItem: () => JSON.stringify({ runtimeId: 'old-runtime', image: true }) },
    localStorage: { getItem: () => null },
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    __ModuleLoader__: { load({ factory }) {
      Workbenches = factory(name => name === 'react' ? { Component: class {} }
        : name === '@deepseek-ai/cordis' ? { Service: { tracker: Symbol() } } : {}).Workbenches
    } }
  }
  vm.runInNewContext(source, { window, document: { querySelector: () => null }, setTimeout, clearTimeout, AbortController })
  const request = vi.fn(async () => Response.json({ restartRequired: false, runtimeId: 'current-runtime' }))
  const service = new Workbenches({}, request)
  return { service, request, window }
}

it('ignores obsolete image restart storage and never subscribes to image restart events', async () => {
  vi.useFakeTimers()
  const { service, window, request } = fixture()
  expect(service.getSnapshot()).toMatchObject({ restartNeeded: false, restartReasons: [] })
  const stop = service.watchRestartStatus()
  await vi.advanceTimersByTimeAsync(0)
  expect(window.addEventListener).not.toHaveBeenCalled()
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/desktop-workbenches/restart-status', { credentials: 'same-origin', cache: 'no-store' })
  expect(service.getSnapshot()).toMatchObject({ restartNeeded: false, restartReasons: [] })
  stop()
  await vi.advanceTimersByTimeAsync(10000)
  expect(request).toHaveBeenCalledTimes(1)
  service.dispose()
})

it('preserves host and local workbench restart reasons and clears local restart outcomes on runtime replacement', async () => {
  const { service, request } = fixture()
  service.recordApplication('local-workbench', { application: 'restart-required' }, 'local-workbench', 'install')
  service.recordApplication('reload-workbench', { application: 'reload-required' }, 'reload-workbench', 'install')
  request.mockImplementationOnce(async () => Response.json({ restartRequired: true, runtimeId: 'before', packages: ['host-workbench'] }))
  await service.refreshRestartStatus()
  expect(service.restartNeeded).toBe(true)
  expect(service.restartReasons()).toEqual(['host-workbench', 'local-workbench'])
  request.mockImplementationOnce(async () => Response.json({ restartRequired: false, runtimeId: 'after', packages: [] }))
  await service.refreshRestartStatus()
  expect(service.restartNeeded).toBe(false)
  expect(service.reloadNeeded).toBe(true)
  expect(service.restartReasons()).toEqual([])
  service.dispose()
})
