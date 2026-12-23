import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { boot, inactiveEntries } from '@deepseek-ai/dsh-app-boot'
import type { PluginOperation } from '@deepseek-ai/dsh-plugin-manager'
import { expect, it, vi } from 'vitest'
import { createPluginFailureStatus, watchPluginFailures } from '../../src/host/plugin-failure-status'
import { installedPluginActivation, onPluginInventoryChange, readFailureBundles, watchPluginActivations } from '../../src/host/upstream-api'
import { inactiveEntryFailures, skippedBundleFailures, skippedLaunchFailures } from '../../src/host/fatal-diagnostic'
import { readPluginActivations } from '../../src/shared/plugin-startup-failure'

it('accepts only complete activation identities, never secret configuration', () => {
  const row = { packageName: 'demo', pluginVersion: '1', entryId: 'p' }
  expect(readPluginActivations([{ ...row, config: 'private' }, { ...row, pluginVersion: '' }, null, {}])).toEqual([row])
  expect(readPluginActivations(row)).toEqual([])
})

it('publishes late success immediately only for the still-current Loader instance', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-late-success-'))
  const key = Symbol.for(dir)
  let release: () => void = () => {}
  Object.defineProperty(globalThis, key, { configurable: true, value: new Promise<void>(r => { release = r }) })
  vi.stubEnv('DSH_OPTIONAL_STARTUP_MS', '150')
  const owner = { packageName: 'demo', version: '1', shipped: false }
  const ids = ['ok', 'slow', 'failed', 'removed', 'late-import']
  const rows = ids.map(id => ({ id, name: `./${id}.mjs`, __dshPluginOwner: owner }))
  const wait = `await globalThis[Symbol.for(${JSON.stringify(dir)})]`
  let ctx: Awaited<ReturnType<typeof boot>> | undefined
  try {
    await writeFile(join(dir, 'cordis.yml'), '[]\n')
    for (const id of ids) {
      await writeFile(join(dir, `${id}.mjs`), id === 'late-import' ? `${wait}; export function apply() {}` :
        `export async function apply() { ${id === 'ok' ? '' : wait}; ${id === 'failed' ? 'throw Error("late failure")' : ''} }`)
    }
    ctx = await boot('test', join(dir, 'cordis.yml'), [{ insert: rows }])
    const activated = vi.fn()
    const evidence = watchPluginActivations(ctx, activated)
    const inactive = await inactiveEntries(ctx, false)
    evidence.observe(inactive)
    expect(inactiveEntryFailures(inactive).filter(f => f.stage === 'hang')).toHaveLength(4)
    expect(evidence.initial()).toEqual([{ packageName: 'demo', pluginVersion: '1', entryId: 'ok' }])
    const removed = [...ctx.loader.entries()].find(row => row.options.id === 'removed')
    expect(removed).toBeDefined()
    await removed?.update({ disabled: true })
    release()
    await vi.waitFor(() => expect(activated).toHaveBeenCalledTimes(2), { timeout: 2000 })
    expect(activated.mock.calls.map(([row]) => row.entryId).sort()).toEqual(['late-import', 'slow'])
    expect(inactiveEntryFailures(await inactiveEntries(ctx, false))).toMatchObject([{ entryId: 'failed', stage: 'apply' }])
  } finally {
    release()
    await ctx?.fiber.dispose()
    vi.unstubAllEnvs()
    Reflect.deleteProperty(globalThis, key)
    expect(dirname(resolve(dir))).toBe(resolve(tmpdir()))
    expect(basename(dir)).toMatch(/^dsh-late-success-/u)
    await rm(dir, { recursive: true, force: true })
  }
}, 10000)

it('delivers activation without a timer, preserving sibling failures, and resends a coalesced same-version reinstall', async () => {
  vi.useFakeTimers()
  const ok = { packageName: 'demo', entryId: 'a', pluginVersion: '1' }
  const sibling = { ...ok, entryId: 'b', stage: 'hang' }
  const status = createPluginFailureStatus([], () => new Map())
  const publish = vi.fn()
  const monitor = watchPluginFailures(status, [{ ...ok, stage: 'hang' }, sibling], async () => [sibling], publish)
  try {
    monitor.activated(ok)
    expect(publish).toHaveBeenCalledExactlyOnceWith([sibling], [ok])
    monitor.change('demo')
    monitor.change('demo', '1')
    await vi.advanceTimersByTimeAsync(100)
    expect(publish).toHaveBeenCalledTimes(2)
    expect(publish).toHaveBeenLastCalledWith([sibling])
  } finally { monitor.dispose(); vi.useRealTimers() }
})

it('clears a hand-written timeout without a recorded version and keeps sibling failures', () => {
  const status = createPluginFailureStatus([], () => new Map())
  const publish = vi.fn()
  const monitor = watchPluginFailures(status, [
    { stage: 'hang', packageName: 'demo', entryId: 'hand' },
    { stage: 'hang', packageName: 'demo', entryId: 'sibling', pluginVersion: '1' }
  ], async () => [], publish)
  monitor.activated({ packageName: 'demo', pluginVersion: '1', entryId: 'hand' })
  expect(publish).toHaveBeenLastCalledWith([
    { stage: 'hang', packageName: 'demo', entryId: 'sibling', pluginVersion: '1' }
  ], [{ packageName: 'demo', pluginVersion: '1', entryId: 'hand' }])
  monitor.dispose()
})

it('does not throw when the Profile manifest is being rewritten or malformed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-broken-profile-'))
  try {
    await writeFile(join(dir, 'package.json'), '{')
    expect(installedPluginActivation(dir, 'demo', 'hand')).toBeUndefined()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('uses a verified installed package fallback for a hand-written row without loader ownership', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-hand-row-'))
  const release = vi.fn()
  let ctx: Awaited<ReturnType<typeof boot>> | undefined
  try {
    await writeFile(join(dir, 'cordis.yml'), '[]\n')
    await mkdir(join(dir, 'node_modules', 'demo'), { recursive: true })
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { demo: '1.0.0' } }))
    await writeFile(join(dir, 'node_modules', 'demo', 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0', exports: './index.mjs' }))
    await writeFile(join(dir, 'node_modules', 'demo', 'index.mjs'), 'export function apply() {}\n')
    ctx = await boot('test', join(dir, 'cordis.yml'), [{ insert: [{ id: 'hand', name: 'demo' }] }])
    const row = [...ctx.loader.entries()].find(entry => entry.options.id === 'hand')
    expect(row).toBeDefined()
    const evidence = watchPluginActivations(ctx, release, name => name === 'demo'
      ? { packageName: 'demo', pluginVersion: '1.0.0', entryId: 'hand' } : undefined)
    evidence.observe([{ entry: row as never }])
    // The fallback is consulted only for a bare package name on an ACTIVE
    // current instance; a file path cannot be inferred as a package.
    expect(evidence.initial()).toEqual([{ packageName: 'demo', pluginVersion: '1.0.0', entryId: 'hand' }])
    expect(release).not.toHaveBeenCalled()
  } finally {
    await ctx?.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})

it('coalesces real events, retries a failed read, falls back when quiet and stops on disposal', async () => {
  vi.useFakeTimers()
  const ctx = new Context()
  const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
  const read = vi.fn(() => new Map([['demo', { installed: true, enabled: true, version: '1' }]]))
  const status = createPluginFailureStatus(skippedLaunchFailures('[{"packageName":"demo"}]'), read)
  const collect = vi.fn(async () => status.collect([]))
  const publish = vi.fn()
  const watcher = watchPluginFailures(status, status.collect([]), collect, publish)
  ctx.effect(() => watcher.dispose)
  onPluginInventoryChange(ctx, watcher.change)
  try {
    await vi.advanceTimersByTimeAsync(29000)
    expect(collect).not.toHaveBeenCalled()
    read.mockImplementationOnce(() => { throw new Error('temp') }).mockReturnValueOnce(new Map())
    ctx.emit('app-boot/config-reload')
    ctx.emit('plugin-manager/changed', { reason: 'bundle' })
    await vi.advanceTimersByTimeAsync(100)
    expect(collect).toHaveBeenCalledOnce()
    expect(publish).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(publish).toHaveBeenCalledExactlyOnceWith([])
    await vi.advanceTimersByTimeAsync(30000)
    expect(publish).toHaveBeenCalledTimes(2)
    await ctx.fiber.dispose()
    await vi.advanceTimersByTimeAsync(31000)
    expect(collect).toHaveBeenCalledTimes(3)
  } finally { watcher.dispose(); warn.mockRestore(); vi.useRealTimers() }
})

it('does not overlap collections or deliver a superseded or disposed result', async () => {
  vi.useFakeTimers()
  const status = createPluginFailureStatus([], () => new Map())
  const send = vi.fn()
  let release: () => void = () => {}
  const collect = vi.fn(() => new Promise<[{ packageName: string }]>(resolve => {
    release = () => resolve([{ packageName: 'obsolete' }])
  }))
  const monitor = watchPluginFailures(status, [], collect, send)
  try {
    monitor.change()
    await vi.advanceTimersByTimeAsync(100)
    monitor.change()
    await vi.advanceTimersByTimeAsync(31000)
    expect(collect).toHaveBeenCalledOnce()
    release()
    await vi.advanceTimersByTimeAsync(100)
    expect(collect).toHaveBeenCalledTimes(2)
    monitor.dispose()
    release()
    await vi.advanceTimersByTimeAsync(31000)
    expect(send).not.toHaveBeenCalled()
    expect(collect).toHaveBeenCalledTimes(2)
  } finally { monitor.dispose(); vi.useRealTimers() }
})

it('retries an unreadable inventory without a new change event or a tight loop', () => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const startup = skippedLaunchFailures('[{"packageName":"demo"}]')
    const read = vi.fn(() => new Map([['demo', { installed: true, enabled: true, version: '1' }]]))
    const status = createPluginFailureStatus(startup, read)
    expect(status.collect([])).toEqual(startup)
    status.invalidate()
    read.mockImplementationOnce(() => { throw new Error('temp') }).mockImplementationOnce(() => { throw new Error('temp') })
    expect(status.collect([])).toEqual(startup)
    for (let i = 0; i < 20; ++i) status.collect([])
    expect(read).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1000)
    expect(status.collect([])).toEqual(startup)
    expect(read).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(1999)
    status.collect([])
    expect(read).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(1)
    read.mockReturnValueOnce(new Map())
    expect(status.collect([])).toEqual([])
  } finally { warn.mockRestore(); vi.useRealTimers() }
})

it('keeps a launch-only skip visible, refreshes persisted switches, removes stale versions and restores rollback evidence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-failure-inventory-'))
  const pkg = join(dir, 'node_modules', 'demo')
  await mkdir(pkg, { recursive: true })
  await mkdir(join(dir, '.dsh-market'))
  const ctx = new Context()
  const read = vi.fn((names: ReadonlySet<string>) => readFailureBundles(dir, names))
  const startup = skippedLaunchFailures(JSON.stringify([{ packageName: 'demo' }]))
  const status = createPluginFailureStatus(startup, read)
  onPluginInventoryChange(ctx, status.invalidate)
  const change = async (version: string | undefined, selected = true, disabled = false) => {
    await writeFile(join(dir, 'package.json'), JSON.stringify({
      dependencies: version ? { demo: version } : {}, dsh: { profile: { bundles: selected && version ? ['demo'] : [] } }
    }))
    if (version) await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: 'demo', version }))
    await writeFile(join(dir, '.dsh-market', 'state.json'), JSON.stringify({ disabled: disabled ? ['demo'] : [] }))
    ctx.emit('plugin-manager/changed', { reason: 'bundle' })
  }
  try {
    await change('1.0.0')
    expect(status.collect([])).toEqual(startup)
    expect(read).toHaveBeenCalledTimes(1)
    const operation = {
      id: '22222222-2222-4222-8222-222222222222' as PluginOperation['id'],
      time: '2026-12-23T04:59:00Z', target: 'demo', reason: 'install', stage: 'install',
      phase: 'settled', version: '2.0.0'
    } as const
    ctx.emit('plugin-manager/operation', { ...operation, changed: false, application: 'failed' })
    expect(status.collect([])).toEqual(startup)
    ctx.emit('plugin-manager/operation', { ...operation, changed: true, application: 'restart-required', restartReason: 'package-moved' })
    const restart = [{ packageName: 'demo', pluginVersion: '2.0.0', stage: 'restart-required' }]
    expect(status.collect([])).toEqual(restart)
    expect(status.collect([])).toEqual(restart)
    ctx.emit('plugin-manager/operation', { ...operation, changed: true, version: '1.0.0', application: 'restart-required' })
    expect(status.collect([])).toEqual(startup)
    status.invalidate('demo')
    await change('1.0.0', false)
    expect(status.collect([])).toEqual([])
    await change('1.0.0', true, true)
    expect(status.collect([])).toEqual([])
    await change(undefined)
    expect(status.collect([])).toEqual([])
    await change('2.0.0')
    expect(status.collect([])).toEqual(restart)
    expect(createPluginFailureStatus([], read).collect([])).toEqual([])
    const newFailure = { stage: 'apply', owner: { packageName: 'demo', version: '2.0.0' } }
    expect(status.collect([newFailure])).toEqual([newFailure])
    await change('1.0.0')
    expect(status.collect([newFailure])).toEqual(startup)
  } finally {
    await ctx.fiber.dispose()
    expect(dirname(resolve(dir))).toBe(resolve(tmpdir()))
    expect(basename(dir)).toMatch(/^dsh-failure-inventory-/u)
    await rm(dir, { recursive: true, force: true })
  }
})

it('keeps a selected shared bundle failure when the profile has no local version', () => {
  const failure = { stage: 'import', owner: { packageName: 'shared', version: '1' } }
  const status = createPluginFailureStatus([], () => new Map([['shared', { installed: false, enabled: true }]]))
  expect(status.collect([failure])).toEqual([failure])
})

it('keeps unreadable prepare failures until a repaired package is available, without filtering shipped failures', () => {
  const prepare = skippedBundleFailures([{ packageName: 'broken', reason: 'missing manifest' }])
  const shipped = { packageName: 'shipped', stage: 'import', shipped: true }
  let version: string | undefined
  const status = createPluginFailureStatus(prepare, () => new Map([['broken', { installed: true, enabled: true, version }]]))
  expect(status.collect([shipped])).toEqual([...prepare, shipped])
  version = '2.0.0'
  status.invalidate()
  expect(status.collect([shipped])).toEqual([shipped])
})
