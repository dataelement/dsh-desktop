import { describe, expect, it, vi } from 'vitest'
import { mountPluginFailureNotice, pluginFailureNotices } from '../../src/preload/plugin-failure-notice'
import { DESKTOP_IPC } from '../../src/main/shell/window/ipc'

const ipc = vi.hoisted(() => ({ invoke: vi.fn(), on: vi.fn(), off: vi.fn(), exposeInMainWorld: vi.fn() }))
vi.mock('electron', () => ({ ipcRenderer: ipc, contextBridge: ipc }))

describe('desktop plugin notice bridge', () => {
  it('exposes only display fields and preserves separate skip, failure and timeout states', () => {
    expect(pluginFailureNotices([
      { stage: 'skipped', owner: { packageName: 'a', packageDir: '/private', version: '1' }, message: 'skipped until retry' },
      { stage: 'skipped', packageName: 'b', message: 'skipped for this launch' },
      { stage: 'skipped', packageName: 'manual', entryId: 'left', isolationOnly: true },
      { stage: 'restart-required', packageName: 'updated', pluginVersion: '2' },
      { stage: 'import', packageName: 'c', message: 'private details', chain: [{ packageName: 'd', baseUrl: '/private' }] },
      { stage: 'hang', packageName: 'e', shipped: true, entryId: 'llm', message: 'fiber state 1' },
      { stage: 'prepare', packageName: 'f', message: 'supports Host platforms' }, null
    ])).toEqual([
      { name: 'a', version: '1', status: 'skipped', thirdParty: true },
      { name: 'b', status: 'once', thirdParty: true },
      { name: 'manual', status: 'skipped', entryId: 'left', thirdParty: true, isolationOnly: true },
      { name: 'updated', version: '2', status: 'restartRequired', thirdParty: true },
      { name: 'c', status: 'failed', thirdParty: true },
      { name: 'e', status: 'timeout', thirdParty: false }
    ])
  })

  it('does not overwrite newer status events with a late read and releases the IPC listener', async () => {
    ipc.invoke.mockResolvedValueOnce([{ packageName: 'old' }])
    mountPluginFailureNotice()
    const bridge = ipc.exposeInMainWorld.mock.calls[0]?.[1] as { subscribe: (listener: () => void) => () => void }
    const listener = vi.fn()
    const dispose = bridge.subscribe(listener)
    const receive = ipc.on.mock.calls[0]?.[1] as (event: unknown, rows: unknown[]) => void
    receive({}, [{ packageName: 'new' }])
    await Promise.resolve()
    expect(listener).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ name: 'new' })])
    dispose()
    expect(ipc.off).toHaveBeenCalledWith(DESKTOP_IPC.pluginFailuresChanged, receive)
  })

  it('passes the exact visible version and scoped row to the retry handler', async () => {
    mountPluginFailureNotice()
    const bridge = ipc.exposeInMainWorld.mock.calls.at(-1)?.[1] as { retry(name: string, version: string, entryId: string): Promise<unknown> }
    const [notice] = pluginFailureNotices([{ stage: 'skipped', packageName: 'demo', pluginVersion: '1', entryId: 'left:a' }])
    expect(notice).toMatchObject({ name: 'demo', version: '1', entryId: 'left:a' })
    await bridge.retry('demo', '1', 'left:a')
    expect(ipc.invoke).toHaveBeenCalledWith(DESKTOP_IPC.pluginRetry, 'demo', '1', 'left:a')
  })
})
