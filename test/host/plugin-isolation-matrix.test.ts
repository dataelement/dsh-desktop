import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { ProfileRuntimeResolution, boot, inactiveEntries, recomposeProfile, reconcileProfilePatches } from '@deepseek-ai/dsh-app-boot'

const temporary: string[] = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function withEnv<T>(run: () => Promise<T>): Promise<T> {
  const previousWait = process.env.DSH_OPTIONAL_STARTUP_MS
  const previousLoader = process.env.DSH_LOADER_TIMEOUT_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  process.env.DSH_LOADER_TIMEOUT_MS = '4000'
  try {
    return await run()
  } finally {
    if (previousWait === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previousWait
    if (previousLoader === undefined) delete process.env.DSH_LOADER_TIMEOUT_MS
    else process.env.DSH_LOADER_TIMEOUT_MS = previousLoader
  }
}

async function fixture(files: Record<string, string>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-matrix-'))
  temporary.push(directory)
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  for (const [name, source] of Object.entries(files)) await writeFile(join(directory, name), source)
  return directory
}

type MatrixEntry = {
  options: { id?: string }
  __dshStuck?: boolean
  fiber?: { state?: number }
  lastImportError?: unknown
  update: (options: object, create?: boolean, force?: boolean) => Promise<void>
}

function row(ctx: { loader: { entries: () => Iterable<MatrixEntry> } }, id: string): MatrixEntry | undefined {
  return [...ctx.loader.entries()].find(entry => entry.options.id === id)
}

function flag(name: string): unknown {
  return (globalThis as Record<string, unknown>)[name]
}

function setFlag(name: string, value: unknown): void {
  ;(globalThis as Record<string, unknown>)[name] = value
}

async function start(directory: string, plugin: string) {
  return boot('matrix-test', join(directory, 'cordis.yml'), [{
    insert: [
      { id: 'ok', name: './ok.mjs' },
      { id: 'p', name: `./${plugin}` }
    ]
  }])
}

async function reload(ctx: Awaited<ReturnType<typeof boot>>, rows: { id: string, name: string, disabled?: boolean, config?: Record<string, unknown> }[]) {
  const started = Date.now()
  await reconcileProfilePatches(ctx, [{ insert: rows }], 'matrix-test')
  expect(Date.now() - started).toBeLessThan(5_000)
}

it('does not freeze later reloads after a stuck import finishes', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'late.mjs': 'await new Promise(resolve => setTimeout(resolve, 700))\nexport const name = "late"\nexport function apply() { globalThis.__matrixLate = (globalThis.__matrixLate ?? 0) + 1 }\n'
    })
    const ctx = await start(directory, 'late.mjs')
    expect(row(ctx, 'p')?.__dshStuck).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 900))
    expect(row(ctx, 'p')?.fiber?.state).toBe(2)
    expect(row(ctx, 'p')?.__dshStuck).not.toBe(true)
    await reload(ctx, [
      { id: 'ok', name: './ok.mjs' },
      { id: 'p', name: './late.mjs' },
      { id: 'ok2', name: './ok.mjs' }
    ])
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 15_000)

it('does not start a stuck import after the row is disabled or removed', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'late-disable.mjs': 'await new Promise(resolve => setTimeout(resolve, 700))\nexport const name = "late-disable"\nexport function apply() { globalThis.__matrixDisabled = true }\n',
      'late-remove.mjs': 'await new Promise(resolve => setTimeout(resolve, 700))\nexport const name = "late-remove"\nexport function apply() { globalThis.__matrixRemoved = true }\n'
    })
    const disabled = await start(directory, 'late-disable.mjs')
    await reload(disabled, [
      { id: 'ok', name: './ok.mjs' },
      { id: 'p', name: './late-disable.mjs', disabled: true }
    ])
    await new Promise(resolve => setTimeout(resolve, 900))
    expect(flag('__matrixDisabled')).not.toBe(true)
    await Promise.race([disabled.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])

    setFlag('__matrixRemoved', false)
    const removed = await start(directory, 'late-remove.mjs')
    await reload(removed, [{ id: 'ok', name: './ok.mjs' }])
    await new Promise(resolve => setTimeout(resolve, 900))
    expect(flag('__matrixRemoved')).not.toBe(true)
    expect(row(removed, 'p')).toBeUndefined()
    await Promise.race([removed.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 15_000)

it('reloads a stuck row when the same module is updated in place', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'hang.mjs': 'export const name = "hang"\nexport async function apply() { globalThis.__matrixHang = (globalThis.__matrixHang ?? 0) + 1; await new Promise(() => {}) }\n'
    })
    const ctx = await start(directory, 'hang.mjs')
    const entry = [...ctx.loader.entries()].find(item => item.options.id === 'p')
    expect(row(ctx, 'p')?.__dshStuck).toBe(true)
    const started = Date.now()
    await recomposeProfile(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'p', name: './hang.mjs' }
      ]
    }], 'matrix-test', { running: entry === undefined ? [] : [entry] })
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(flag('__matrixHang')).toBeGreaterThan(1)
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 15_000)

it('reports the real import error after a stuck import later fails', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'latebad.mjs': 'await new Promise((_, reject) => setTimeout(() => reject(new Error("late import boom")), 700))\nexport const name = "latebad"\nexport function apply() {}\n',
      'latebad-again.mjs': 'await new Promise((_, reject) => setTimeout(() => reject(new Error("late import boom again")), 700))\nexport const name = "latebad-again"\nexport function apply() {}\n',
      'slow.mjs': 'await new Promise(resolve => setTimeout(resolve, 250))\nexport const name = "slow"\nexport function apply() { globalThis.__matrixSlow = true }\n',
      'never.mjs': 'await new Promise(() => {})\nexport const name = "never"\nexport function apply() {}\n'
    })
    const ctx = await start(directory, 'latebad.mjs')
    await new Promise(resolve => setTimeout(resolve, 900))
    const failures = await inactiveEntries(ctx, false)
    const failed = failures.find(failure => failure.id === 'p')
    expect(String(failed?.outcome.kind === 'failed' ? failed.outcome.error : '')).toContain('late import boom')
    expect(row(ctx, 'p')?.__dshStuck).not.toBe(true)

    const started = Date.now()
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'p', name: './slow.mjs' }
      ]
    }], 'matrix-test')
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(flag('__matrixSlow')).toBe(true)
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])

    const hanging = await start(directory, 'latebad-again.mjs')
    await new Promise(resolve => setTimeout(resolve, 900))
    const hangStarted = Date.now()
    await reconcileProfilePatches(hanging, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'p', name: './never.mjs' }
      ]
    }], 'matrix-test')
    expect(Date.now() - hangStarted).toBeLessThan(5_000)
    expect(row(hanging, 'p')?.__dshStuck).toBe(true)
    await Promise.race([hanging.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 20_000)

it('does not restart unrelated stuck plugins when another plugin updates', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'hang.mjs': 'export const name = "hang"\nexport async function apply() { globalThis.__matrixUnrelated = (globalThis.__matrixUnrelated ?? 0) + 1; await new Promise(() => {}) }\n'
    })
    const list = [
      { id: 'ok', name: './ok.mjs' },
      { id: 's1', name: './hang.mjs' },
      { id: 's2', name: './hang.mjs' },
      { id: 's3', name: './hang.mjs' }
    ]
    const ctx = await boot('matrix-test', join(directory, 'cordis.yml'), [{ insert: list }])
    expect(row(ctx, 's1')?.__dshStuck).toBe(true)
    const before = flag('__matrixUnrelated') as number
    const okRow = [...ctx.loader.entries()].find(entry => entry.options.id === 'ok')
    const started = Date.now()
    await recomposeProfile(ctx, [{ insert: list }], 'matrix-test', { running: okRow === undefined ? [] : [okRow] })
    expect(Date.now() - started).toBeLessThan(5_000)
    // The three stuck plugins keep their pending apply; only the updated row is touched.
    expect(flag('__matrixUnrelated')).toBe(before)
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 20_000)

it('restarts a stuck row even when the entry list also changes', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'hang.mjs': 'export const name = "hang"\nexport async function apply() { globalThis.__matrixListChange = (globalThis.__matrixListChange ?? 0) + 1; await new Promise(() => {}) }\n'
    })
    const ctx = await boot('matrix-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 's1', name: './hang.mjs' }
      ]
    }])
    expect(row(ctx, 's1')?.__dshStuck).toBe(true)
    const before = flag('__matrixListChange') as number
    const s1 = [...ctx.loader.entries()].find(entry => entry.options.id === 's1')
    const started = Date.now()
    await recomposeProfile(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 's1', name: './hang.mjs' },
        { id: 'added', name: './ok.mjs' }
      ]
    }], 'matrix-test', { running: s1 === undefined ? [] : [s1] })
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(flag('__matrixListChange')).toBeGreaterThan(before)
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 20_000)

it('marks every hanging retried row stuck instead of waiting on the second', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'hangA.mjs': 'export const name = "hangA"\nexport async function apply() { await new Promise(() => {}) }\n',
      'hangB.mjs': 'export const name = "hangB"\nexport async function apply() { await new Promise(() => {}) }\n'
    })
    const list = [
      { id: 'ok', name: './ok.mjs' },
      { id: 'a', name: './hangA.mjs' },
      { id: 'b', name: './hangB.mjs' }
    ]
    const ctx = await boot('matrix-test', join(directory, 'cordis.yml'), [{ insert: list }])
    const running = [...ctx.loader.entries()].filter(entry => entry.options.id === 'a' || entry.options.id === 'b')
    const started = Date.now()
    await recomposeProfile(ctx, [{ insert: list }], 'matrix-test', { running })
    expect(Date.now() - started).toBeLessThan(6_000)
    expect(row(ctx, 'a')?.__dshStuck).toBe(true)
    expect(row(ctx, 'b')?.__dshStuck).toBe(true)
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 20_000)

it('does not block a recompose when a running plugin hangs on reapply', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'cfg.mjs': 'export default { name: "cfg", reusable: false, apply(ctx, cfg) { if (cfg && cfg.hang) return new Promise(() => {}) } }\n'
    })
    const ctx = await boot('matrix-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'c', name: './cfg.mjs', config: { hang: false } }
      ]
    }])
    expect(row(ctx, 'c')?.fiber?.state).toBe(2)
    const ok = { id: 'ok', name: './ok.mjs' }
    const added = { id: 'added', name: './ok.mjs' }
    await reload(ctx, [ok, { id: 'c', name: './cfg.mjs', config: { hang: true } }])
    expect(row(ctx, 'c')?.__dshStuck).toBe(true)
    // Later changes must actually apply, not just return.
    await reload(ctx, [ok, { id: 'c', name: './cfg.mjs', config: { hang: true } }, added])
    expect(row(ctx, 'added')?.fiber?.state).toBe(2)
    await reload(ctx, [ok, { id: 'c', name: './cfg.mjs', config: { hang: false } }, added])
    expect(row(ctx, 'c')?.fiber?.state).toBe(2)
    expect(row(ctx, 'c')?.__dshStuck).not.toBe(true)
    await reload(ctx, [ok, { id: 'c', name: './cfg.mjs', config: { hang: true } }, added])
    await reload(ctx, [ok, added])
    expect(row(ctx, 'c')).toBeUndefined()
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 30_000)

it('clears the stuck mark when a slow reapply finishes, so the next change waits for cleanup', async () => {
  await withEnv(async () => {
    setFlag('__matrixOrder', [])
    const directory = await fixture({
      'slow.mjs': 'export default { name: "slow", reusable: false, async apply(ctx, cfg) { globalThis.__matrixOrder.push("apply " + cfg.v); ctx.effect(() => async () => { await new Promise(r => setTimeout(r, 150)); globalThis.__matrixOrder.push("cleaned " + cfg.v) }, "slow cleanup"); if (cfg.delay) await new Promise(r => setTimeout(r, cfg.delay)) } }\n'
    })
    const ctx = await boot('matrix-test', join(directory, 'cordis.yml'), [{
      insert: [{ id: 's', name: './slow.mjs', config: { v: 1 } }]
    }])
    await reload(ctx, [{ id: 's', name: './slow.mjs', config: { v: 2, delay: 1_000 } }])
    expect(row(ctx, 's')?.__dshStuck).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 1_500))
    expect(row(ctx, 's')?.__dshStuck).toBe(false)
    expect(row(ctx, 's')?.fiber?.state).toBe(2)
    setFlag('__matrixOrder', [])
    await reload(ctx, [{ id: 's', name: './slow.mjs', config: { v: 3 } }])
    await new Promise(resolve => setTimeout(resolve, 400))
    // A row left stuck restarts without waiting, which puts "apply 3" first.
    expect(flag('__matrixOrder')).toEqual(['cleaned 2', 'apply 3'])
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 20_000)

it('applies later changes after a disabled plugin cleanup hangs', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'disp.mjs': 'export const name = "disp"\nexport function apply(ctx) { globalThis.__matrixDisp = (globalThis.__matrixDisp ?? 0) + 1; ctx.effect(() => () => new Promise(() => {}), "hanging cleanup") }\n'
    })
    const ok = { id: 'ok', name: './ok.mjs' }
    const added = { id: 'added', name: './ok.mjs' }
    const ctx = await start(directory, 'disp.mjs')
    const before = flag('__matrixDisp') as number
    await reload(ctx, [ok, { id: 'p', name: './disp.mjs', disabled: true }])
    await reload(ctx, [ok, { id: 'p', name: './disp.mjs', disabled: true }, added])
    expect(row(ctx, 'added')?.fiber?.state).toBe(2)
    await reload(ctx, [ok, { id: 'p', name: './disp.mjs' }, added])
    expect(row(ctx, 'p')?.fiber?.state).toBe(2)
    expect(flag('__matrixDisp')).toBe(before + 1)
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 30_000)

const HANGING_CLEANUP = 'export const name = "disp"\nexport function apply(ctx) { ctx.effect(() => () => new Promise(() => {}), "hanging cleanup") }\n'

function captureWarnings(ctx: Awaited<ReturnType<typeof boot>>): { lines: string[], restore: () => void } {
  const prototype: { warn: (...args: unknown[]) => unknown } = Object.getPrototypeOf(ctx.logger)
  const lines: string[] = []
  const spy = vi.spyOn(prototype, 'warn').mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(' '))
  })
  return { lines, restore: () => spy.mockRestore() }
}

it('waits once for a disabled plugin whose cleanup hangs and names it', async () => {
  await withEnv(async () => {
    process.env.DSH_OPTIONAL_STARTUP_MS = '1500'
    const directory = await fixture({ 'disp.mjs': HANGING_CLEANUP })
    const ok = { id: 'ok', name: './ok.mjs' }
    const ctx = await start(directory, 'disp.mjs')
    const warnings = captureWarnings(ctx)
    try {
      const started = Date.now()
      await reconcileProfilePatches(ctx, [{ insert: [ok, { id: 'p', name: './disp.mjs', disabled: true }] }], 'matrix-test')
      // The Loader waits the 1.5s budget once; waiting the reload grace on the same
      // fiber again would take about 5s.
      expect(Date.now() - started).toBeLessThan(3_000)
      expect(warnings.lines.some(line => line.includes('cleanup of disabled plugin ./disp.mjs (p)'))).toBe(true)
      expect(warnings.lines.some(line => line.includes('cleanup of replaced plugins'))).toBe(false)
    } finally {
      warnings.restore()
    }
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 20_000)

it('does not block later changes when a removed plugin cleanup hangs during resolution recomposition', async () => {
  await withEnv(async () => {
    const directory = await fixture({ 'disp.mjs': HANGING_CLEANUP })
    const ok = { id: 'ok', name: './ok.mjs' }
    const added = { id: 'added', name: './ok.mjs' }
    const ctx = await start(directory, 'disp.mjs')
    // A resolution whose latest generation equals itself takes the removal path
    // without republishing packages.
    const resolution = Object.create(ProfileRuntimeResolution.prototype)
    resolution.computeLatestResolution = async () => resolution
    ctx.provide('pluginPackages')
    ctx.set('pluginPackages', { resolution, replace() {} })
    const warnings = captureWarnings(ctx)
    try {
      const started = Date.now()
      await recomposeProfile(ctx, [{ insert: [ok] }], 'matrix-test')
      expect(Date.now() - started).toBeLessThan(5_000)
      expect(row(ctx, 'p')).toBeUndefined()
      expect(warnings.lines.some(line => line.includes('cleanup of removed plugins') && line.includes('./disp.mjs (p)'))).toBe(true)
      await recomposeProfile(ctx, [{ insert: [ok, added] }], 'matrix-test')
      expect(row(ctx, 'added')?.fiber?.state).toBe(2)
    } finally {
      warnings.restore()
    }
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 20_000)

it('rejects a reload with a clear reason when the profile context is disposed mid-way', async () => {
  await withEnv(async () => {
    process.env.DSH_OPTIONAL_STARTUP_MS = '1000'
    const directory = await fixture({ 'never.mjs': 'await new Promise(() => {})\nexport function apply() {}\n' })
    const ok = { id: 'ok', name: './ok.mjs' }
    const ctx = await boot('matrix-test', join(directory, 'cordis.yml'), [{ insert: [ok] }])
    const reloading = reconcileProfilePatches(ctx, [{ insert: [ok, { id: 'n', name: './never.mjs' }] }], 'matrix-test')
    await new Promise(resolve => setTimeout(resolve, 100))
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
    await expect(reloading).rejects.toThrow(/profile context was disposed/)
  })
}, 20_000)

it('retries a stuck import only when the update targets it', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'never.mjs': 'await new Promise(() => {})\nexport function apply() {}\n',
      'never2.mjs': 'await new Promise(() => {})\nexport function apply() {}\n'
    })
    const list = [
      { id: 'ok', name: './ok.mjs' },
      { id: 'a', name: './never.mjs' },
      { id: 'b', name: './never2.mjs' }
    ]
    const ctx = await boot('matrix-test', join(directory, 'cordis.yml'), [{ insert: list }])
    const generation = (id: string) => (row(ctx, id) as { _dshInitGeneration?: number } | undefined)?._dshInitGeneration
    const a = generation('a')
    const b = generation('b')
    const okRow = [...ctx.loader.entries()].find(entry => entry.options.id === 'ok')
    await recomposeProfile(ctx, [{ insert: list }], 'matrix-test', { running: okRow === undefined ? [] : [okRow] })
    expect(generation('a')).toBe(a)
    expect(generation('b')).toBe(b)
    await expect(recomposeProfile(ctx, [{ insert: list }], 'matrix-test', { requiredIds: ['a'] })).rejects.toThrow(/did not activate/)
    expect(generation('a')).toBeGreaterThan(a ?? 0)
    expect(generation('b')).toBe(b)
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 20_000)

it('keeps a concurrent import when the same row is updated again', async () => {
  await withEnv(async () => {
    const directory = await fixture({
      'slow.mjs': 'await new Promise(resolve => setTimeout(resolve, 350))\nexport const name = "slow"\nexport function apply() { globalThis.__matrixConcurrent = true }\n'
    })
    const ctx = await boot('matrix-test', join(directory, 'cordis.yml'), [{
      insert: [{ id: 'ok', name: './ok.mjs' }]
    }])
    const first = reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'p', name: './slow.mjs' }
      ]
    }], 'matrix-test')
    await new Promise(resolve => setTimeout(resolve, 80))
    const entry = row(ctx, 'p')
    const second = entry === undefined ? Promise.resolve() : entry.update({}, false, true)
    await Promise.all([first, second])
    const deadline = Date.now() + 2_000
    while (flag('__matrixConcurrent') !== true && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
    expect(flag('__matrixConcurrent')).toBe(true)
    expect(row(ctx, 'p')?.fiber?.state).toBe(2)
    await Promise.race([ctx.fiber.dispose(), new Promise(resolve => setTimeout(resolve, 2_000))])
  })
}, 15_000)
