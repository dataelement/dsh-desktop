import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { PluginOperation } from '@deepseek-ai/dsh-plugin-manager'
import { expect, it, vi } from 'vitest'
import { createPluginFailureStatus, watchPluginFailures } from '../../src/host/plugin-failure-status'
import { onPluginInventoryChange, readFailureBundles } from '../../src/host/upstream-api'
import { skippedBundleFailures, skippedLaunchFailures } from '../../src/host/fatal-diagnostic'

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
    for (let i = 0; i < 30; i++) status.collect([])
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
