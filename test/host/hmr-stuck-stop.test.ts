import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { boot } from '@deepseek-ai/dsh-app-boot'
import Hmr from '@deepseek-ai/dsh-hmr'
import { Entry, EntryTree } from '@deepseek-ai/cordis-plugin-loader'

const temporary: string[] = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

type StopPlan = {
  pending: unknown[]
  manifests: Set<string>
  evicted: Set<string>
  plugins: Set<unknown>
  fibers: Set<unknown>
}

type StopHarness = {
  ctx: unknown
  manifests: { invalidate: (path: string) => void }
  evict: (urls: Iterable<string>) => () => void
  stopPlanned: (plan: StopPlan) => Promise<void>
  reconcileProfile: () => Promise<{ restartReason?: string; warnings: string[] }>
}

async function reconcileHarness(ctx: Awaited<ReturnType<typeof boot>>, directory: string, plan: StopPlan) {
  await writeFile(join(directory, 'package.json'), '{"dsh":{"profile":{"bundles":[]}}}')
  const profile = { dir: directory, home: directory, patchPath: join(directory, 'cordis.patch.yml'), overlayPaths: [] }
  const harness = Object.create(Hmr.prototype) as StopHarness
  const planReplacement = vi.fn(async () => plan)
  const evict = vi.fn(() => () => {})
  // Real HMR transaction, Loader and fibers; only the module cache scan is synthetic.
  Object.assign(harness, {
    ctx, executing: { getStore: () => true }, ownerContext: { get: (name: string) => name === 'profileContext' ? profile : undefined },
    manifests: { invalidate() {} }, evict, hasEsmCache: () => true, profileModules: () => [], planReplacement,
    files: { now: Date.now, compare: () => ({ stale: ['file:///changed.js'] }), observe() {} }
  })
  return { harness, planReplacement, evict }
}

function entryOf(ctx: Awaited<ReturnType<typeof boot>>, id: string) {
  return [...ctx.loader.entries()].find(item => item.options.id === id)
}

// `__dshStuck` is added by the Loader patch and is not part of the upstream Entry type.
function isStuck(entry: object | undefined): boolean {
  return entry !== undefined && Reflect.get(entry, '__dshStuck') === true
}

it('evicts the changed module only after ordinary cleanup finishes', async () => {
  const harness = Object.create(Hmr.prototype) as StopHarness
  const events: string[] = []
  const fiber = { await: async () => { await Promise.resolve(); events.push('cleaned') } }
  harness.ctx = { loader: { entries: () => [] }, registry: { delete: () => events.push('stop') } }
  harness.manifests = { invalidate: () => events.push('manifest') }
  harness.evict = () => { events.push('evict'); return () => {} }
  await harness.stopPlanned({ pending: [], manifests: new Set(['manifest']), evicted: new Set(['module']), plugins: new Set(['plugin']), fibers: new Set([fiber]) })
  expect(events).toEqual(['stop', 'cleaned', 'manifest', 'evict'])
})

it('observes an initialization once even if two callers share it', async () => {
  const notify = vi.fn()
  const fiber = { await: vi.fn(async () => undefined), isReady: true, state: 2 }
  const entry = Object.create(Entry.prototype) as Entry
  Object.defineProperties(entry, { disabled: { value: false }, _dshEntryId: { value: 'demo' }, _dshOwner: { value: { packageName: 'demo' } } })
  Object.assign(entry, {
    ctx: { registry: { use: () => fiber, plugin: () => fiber }, reflect: { notify }, logger: { error() {} } },
    loader: { getTasks: () => [], showLog() {}, unwrapExports() {} },
    options: { id: 'demo', name: 'demo' }, parent: { tree: { store: { demo: entry }, import: async () => ({}) } },
    _patchContext: async () => {}
  })
  await Promise.all([entry.init(), entry.init()])
  expect(fiber.await).toHaveBeenCalledOnce()
  expect(notify).toHaveBeenCalledExactlyOnceWith(['loader'])
})

it.each([1, 2])('bounds the entire file-watch import phase when module %i stalls', async stalled => {
  // Two namespaces exporting the same plugin exercise both primary import and importRemaining.
  vi.useFakeTimers()
  vi.stubEnv('DSH_OPTIONAL_STARTUP_MS', '300')
  try {
    const plugin = { apply() {} }
    const rows = [1, 2].map(i => ({
      parent: { tree: { ctx: { baseUrl: 'file:///fixture/' } } },
      moduleNamespace: { default: plugin }, options: { name: `file:///fixture/mod-${i}.mjs` }
    }))
    const loadCache = new Map(rows.map(row => [row.options.name, {
      url: row.options.name, linked: [], module: { getNamespace: () => row.moduleNamespace }
    }]))
    let finish: (value: object) => void = () => { throw new Error('missing deferred import') }
    const late = new Promise<object>(resolve => { finish = resolve })
    const importer = vi.fn(async (url: string) => {
      if (url.endsWith(`${stalled}.mjs`)) return late
      await new Promise(resolve => setTimeout(resolve, 200))
      return { default: plugin }
    })
    const rollback = vi.fn(), remove = vi.fn()
    const runtime = { fibers: [] }
    const hmr = Object.create(Hmr.prototype) as {
      runExclusive(operation: () => Promise<void>): Promise<void>; partialReload(): Promise<void>
    }
    Object.assign(hmr, {
      executing: new AsyncLocalStorage(), operations: Promise.resolve(),
      internal: { loadCache }, accepted: new Set(loadCache.keys()), declined: new Set(),
      analyzeChanges: async () => {}, evict: () => rollback,
      ctx: {
        loader: { entries: () => rows, import: importer, unwrapExports: (ns: { default: object }) => ns.default },
        registry: { get: () => runtime, delete: remove }, logger: { warn() {} }
      }
    })
    const result = hmr.runExclusive(() => hmr.partialReload()).catch((err: Error) => err.message)
    const next = vi.fn(async () => {})
    const queued = hmr.runExclusive(next)
    await vi.advanceTimersByTimeAsync(299)
    expect(importer).toHaveBeenCalledTimes(stalled)
    expect(next).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(next).toHaveBeenCalledOnce()
    expect(await result).toMatch(/import.*restart required/)
    await queued
    finish({ default: plugin })
    await vi.advanceTimersByTimeAsync(500)
    expect(rollback).toHaveBeenCalledOnce()
    expect(remove).not.toHaveBeenCalled()
    expect(importer).toHaveBeenCalledTimes(stalled)
  } finally {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  }
})

it('reports only the still-live task when a loader wait expires', async () => {
  const rows = ['stuck', 'abandoned', 'loading'].map(state => ({
    _dshLoad: state, __dshStuck: state === 'stuck', options: { id: state, name: state },
    fiber: { inertia: new Promise(() => {}) }, _failure: vi.fn(() => new Error(state))
  }))
  const tree = Object.create(EntryTree.prototype) as { getTasks(): unknown[]; await(options: { timeout: number }): Promise<void> }
  Object.assign(tree, { entries: () => rows.values() })
  expect(tree.getTasks()).toHaveLength(1)
  await expect(tree.await({ timeout: 10 })).rejects.toThrow('loading')
  expect(rows.map(row => row._failure.mock.calls.length)).toEqual([0, 0, 1])
})

// HMR stops the plugins of changed files while holding its transaction lock. A stuck
// row's fiber never settles, so waiting on it used to hold every later plugin operation.
it('requires restart before stopping any plugin in a batch containing a stuck row', async () => {
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  // Boot releases the stuck row after this budget; stopPlanned's own bound uses it
  // too, so a regression that waits on the stuck fiber shows up as a long stop below.
  process.env.DSH_OPTIONAL_STARTUP_MS = '300'
  const directory = await mkdtemp(join(tmpdir(), 'hmr-stuck-stop-'))
  temporary.push(directory)
  try {
    await writeFile(join(directory, 'cordis.yml'), '[]\n')
    await writeFile(join(directory, 'ok.mjs'), `export function apply(ctx) { ctx.provide('hmrHealthy', () => 'ready') }`)
    await writeFile(join(directory, 'hang.mjs'), 'export async function apply() { await new Promise(() => {}) }\n')
    const ctx = await boot('hmr-test', join(directory, 'cordis.yml'), [{
      insert: [{ id: 'ok', name: './ok.mjs' }, { id: 's', name: './hang.mjs' }]
    }])
    const entry = entryOf(ctx, 's')
    expect(isStuck(entry)).toBe(true)
    const fiber = entry?.fiber?.ctx.fiber
    expect(fiber).toBeDefined()
    const healthy = entryOf(ctx, 'ok')?.fiber?.ctx.fiber
    const readService = () => Reflect.get(ctx, 'hmrHealthy')?.()
    expect(readService()).toBe('ready')
    process.env.DSH_OPTIONAL_STARTUP_MS = '10000'
    const { harness, planReplacement, evict } = await reconcileHarness(ctx, directory, {
      pending: [],
      manifests: new Set(),
      evicted: new Set(),
      plugins: new Set([healthy?.runtime?.callback, fiber?.runtime?.callback]),
      fibers: new Set([healthy, fiber])
    })
    const started = Date.now()
    for (let i = 0; i < 2; i++) {
      const result = await harness.reconcileProfile()
      expect(result.restartReason).toBe('module-comparison')
      expect(result.warnings[0]).toContain('restart required')
    }
    expect(planReplacement).toHaveBeenCalledOnce()
    expect(evict).not.toHaveBeenCalled()
    expect(Date.now() - started).toBeLessThan(5_000)
    const callback = fiber?.runtime?.callback
    expect(callback).toBeDefined()
    expect(readService()).toBe('ready')
    expect(entryOf(ctx, 'ok')?.fiber?.ctx.fiber).toBe(healthy)
    if (callback !== undefined) expect(ctx.registry.has(callback)).toBe(true)
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 15_000)

it('bounds a hanging cleanup of a changed plugin and names it', async () => {
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '300'
  const directory = await mkdtemp(join(tmpdir(), 'hmr-stuck-stop-'))
  temporary.push(directory)
  try {
    await writeFile(join(directory, 'cordis.yml'), '[]\n')
    await writeFile(join(directory, 'disp.mjs'), 'export function apply(ctx) { ctx.effect(() => () => new Promise(() => {}), "hanging cleanup") }\n')
    const ctx = await boot('hmr-test', join(directory, 'cordis.yml'), [{ insert: [{ id: 'd', name: './disp.mjs' }] }])
    const entry = entryOf(ctx, 'd')
    expect(isStuck(entry)).toBe(false)
    const fiber = entry?.fiber?.ctx.fiber
    const { harness, evict } = await reconcileHarness(ctx, directory, {
      pending: [], manifests: new Set(), evicted: new Set(),
      plugins: new Set([fiber?.runtime?.callback]), fibers: new Set([fiber])
    })
    const started = Date.now()
    const result = await harness.reconcileProfile()
    expect(Date.now() - started).toBeLessThan(3_000)
    expect(result.restartReason).toBe('module-comparison')
    expect(result.warnings[0]).toContain('./disp.mjs (d)')
    expect(evict).not.toHaveBeenCalled()
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 15_000)
