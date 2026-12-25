import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { projectRoot } from './patch-path'

interface ClientModuleExports {
  createClientModuleSystem(
    target: { mode: string; pendingQueue: unknown[]; load?: (registration: unknown) => void },
    bootstrap: { id: string; exports: unknown },
    options: { boot: unknown; staticModules: readonly unknown[] }
  ): {
    entries: {
      state: { getSnapshot(): { failures: Array<{ id: string; message: string }> } }
      start(loader: FakeLoader, manifest: unknown): Promise<void>
    }
    manifest: unknown
  }
}

interface FakeEntry {
  id: string
  options: { id?: string; name: string }
  failure?: Error
  fiber?: { state: number; ctx?: { fiber: unknown } }
}

interface FakeLoader {
  ctx: { effect(register: () => unknown): void; on(event: string, callback: (...args: unknown[]) => unknown, options?: { prepend: boolean }): void }
  ensureId(options: FakeEntry['options']): string
  create(options: FakeEntry['options'], parent: null, position: number, settleFailure: boolean): Promise<string>
  resolve(id: string): FakeEntry
  entries(): Iterable<FakeEntry>
  await(): Promise<void>
}

async function loadClientModules(): Promise<ClientModuleExports> {
  const source = await readFile(
    join(projectRoot, 'node_modules/@deepseek-ai/dsh-client-modules/lib/client.js'),
    'utf8'
  )
  let loaded: ClientModuleExports | undefined
  vm.runInNewContext(source, {
    setTimeout, clearTimeout,
    structuredClone,
    window: {
      __ModuleLoader__: {
        load({ factory }: { factory: (require: (name: string) => never) => ClientModuleExports }) {
          loaded = factory((name) => { throw new Error(`unexpected require: ${name}`) })
        }
      }
    }
  })
  if (!loaded) throw new Error('client modules bundle did not register')
  return loaded
}

function boot(inject: string[], id = 'broken-plugin'): {
  rev: string
  entries: Array<{ id: string; url: string; rev: string; inject: string[] }>
  batches: Array<{ phase: string; url: string; rev: string; entries: string[] }>
} {
  return {
    rev: 'boot-1',
    entries: [{ id, url: `/plugins/${id}/client.js?rev=1`, rev: '1', inject }],
    batches: [{ phase: 'application', url: `/??${id}/client.js&rev=1`, rev: '1', entries: [id] }]
  }
}

function failingLoader(id = 'broken-plugin'): FakeLoader {
  const entries = new Map<string, FakeEntry>()
  return {
    ctx: { effect(register) { register() }, on() {} },
    ensureId(options) {
      options.id ??= options.name
      return options.id
    },
    async create(options, _parent, _position, settleFailure) {
      expect(settleFailure).toBe(true)
      const entryId = options.id ?? options.name
      entries.set(entryId, { id: entryId, options, failure: new Error('incompatible client API') })
      return entryId
    },
    resolve(id) {
      const entry = entries.get(id)
      if (!entry) throw new Error(`missing entry ${id}`)
      return entry
    },
    entries() {
      return entries.values()
    },
    async await() {}
  }
}

describe('client workbench failure isolation', () => {
  it('does not let an unrelated or superseded fiber clear the current page failure', async () => {
    const api = await loadClientModules()
    const modules = api.createClientModuleSystem({ mode: 'queue', pendingQueue: [] },
      { id: '@deepseek-ai/dsh-client-modules', exports: api }, { boot: boot([]), staticModules: [] })
    const loader = failingLoader()
    let status: ((fiber: unknown) => unknown) | undefined
    loader.ctx.on = (event, listener) => { if (event === 'internal/status') status = listener }
    const create = loader.create
    loader.create = async (...args) => {
      const id = await create(...args)
      const entry = loader.resolve(id)
      entry.fiber = { state: 0, ctx: { fiber: { entry, state: 0 } } }
      return id
    }
    await modules.entries.start(loader, modules.manifest)
    const entry = loader.resolve('broken-plugin')
    expect(status).toBeTypeOf('function')
    status?.({ entry: { ...entry }, state: 2 })
    status?.({ entry, state: 2 })
    expect(modules.entries.state.getSnapshot().failures).toHaveLength(1)
  })

  it('keeps client boot alive and records a failed optional plugin', async () => {
    const api = await loadClientModules()
    const wire = boot(['dsh-desktop-workbenches'])
    const modules = api.createClientModuleSystem(
      { mode: 'queue', pendingQueue: [] },
      { id: '@deepseek-ai/dsh-client-modules', exports: api },
      { boot: wire, staticModules: [] }
    )

    await expect(modules.entries.start(failingLoader(), modules.manifest)).resolves.toBeUndefined()
    expect(modules.entries.state.getSnapshot().failures).toEqual([{
      id: 'broken-plugin',
      message: 'Error: incompatible client API'
    }])
  })

  it('still rejects a failed required client module', async () => {
    const api = await loadClientModules()
    const required = '@deepseek-ai/dsh-client-ui-layout'
    const wire = boot([], required)
    const modules = api.createClientModuleSystem(
      { mode: 'queue', pendingQueue: [] },
      { id: '@deepseek-ai/dsh-client-modules', exports: api },
      { boot: wire, staticModules: [] }
    )

    await expect(modules.entries.start(failingLoader(required), modules.manifest)).rejects.toThrow(
      'incompatible client API'
    )
  })
})
