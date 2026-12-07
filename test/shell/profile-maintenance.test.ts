import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ShellProfileMaintenance } from '../../src/main/shell/profile-maintenance'
import type { ProfileInspection, ProfileMaintenanceResult } from '../../src/main/profile/profile-maintenance'
import type { PackageCommandRuntime } from '../../src/main/profile/profile-plugin-command'

const deps = vi.hoisted(() => ({
  inspect: vi.fn<typeof import('../../src/main/profile/profile-maintenance').inspectProfiles>(),
  repair: vi.fn<typeof import('../../src/main/profile/profile-maintenance').repairProfilesIncrementally>(),
  install: vi.fn<typeof import('../../src/main/profile/profile-plugin-command').installProfileDependenciesWithDsh>(),
  project: vi.fn<typeof import('dsh-desktop-market-installer/generations/projection').projectGenerations>(),
  entry: vi.fn<(runtimeDir: string) => string>()
}))

vi.mock('../../src/main/profile/profile-maintenance', () => ({
  inspectProfiles: deps.inspect, repairProfilesIncrementally: deps.repair
}))
vi.mock('../../src/main/profile/profile-plugin-command', () => ({ installProfileDependenciesWithDsh: deps.install }))
vi.mock('dsh-desktop-market-installer/generations/projection', () => ({ projectGenerations: deps.project }))
vi.mock('../../src/main/shell/upstream-api', () => ({ installedDshEntryPath: deps.entry }))

function fixture() {
  const runtime: PackageCommandRuntime = {
    dshHome: '/stale/home', profile: 'stale-profile', dshEntryPath: '/stale/entry.js',
    nodeExecutablePath: '/fixture/helper', pnpmEntryPath: '/fixture/pnpm.cjs',
    pnpmRunnerPath: '/fixture/pnpm-runner.mjs', hideConsoleBootstrapPath: '/fixture/hide-console.mjs',
    environment: { PATH: '/fixture/bin', ELECTRON_RUN_AS_NODE: '1' }
  }
  const options = {
    dshHome: '/fixture/home', runtimeDir: '/fixture/runtime',
    activeProfiles: vi.fn<() => readonly string[]>(() => ['desktop-safe-mode']),
    packageRuntime: vi.fn(() => runtime), note: vi.fn<(line: string) => void>()
  }
  return { runtime, options, adapter: new ShellProfileMaintenance(options) }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => { throw new Error('Promise not initialized') }
  let reject: (reason: Error) => void = () => { throw new Error('Promise not initialized') }
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

describe('ShellProfileMaintenance', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    deps.inspect.mockResolvedValue([])
    deps.repair.mockResolvedValue([])
    deps.install.mockResolvedValue({ ok: true })
    deps.entry.mockReturnValue('/fixture/runtime/dsh-entry.js')
  })

  it('forwards the current active list and bundled directory for read-only inspection', async () => {
    const { options, adapter } = fixture()
    const inspections: ProfileInspection[] = [{
      name: 'Enterprise_TEAM', directory: '/fixture/home/profiles/Enterprise_TEAM', kind: 'normal',
      status: 'needs-repair', conflicts: [], missingDependencies: ['missing-plugin']
    }]
    deps.inspect.mockResolvedValue(inspections)
    await expect(adapter.inspect()).resolves.toBe(inspections)
    expect(deps.inspect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      dshHome: options.dshHome, bundledNodeModulesPath: join(options.runtimeDir, 'node_modules'),
      activeProfiles: ['desktop-safe-mode'], note: options.note
    }))
    options.activeProfiles.mockReturnValue(['desktop', 'Enterprise_TEAM'])
    await adapter.inspect()
    expect(deps.inspect).toHaveBeenLastCalledWith(expect.objectContaining({ activeProfiles: ['desktop', 'Enterprise_TEAM'] }))
    expect(deps.repair).not.toHaveBeenCalled()
    expect(deps.install).not.toHaveBeenCalled()
    expect(deps.project).not.toHaveBeenCalled()
    expect(options.packageRuntime).not.toHaveBeenCalled()
    expect(deps.entry).not.toHaveBeenCalled()
  })

  it.each<{ selection: readonly string[] | 'all' }>([
    { selection: ['Enterprise_TEAM', 'web'] }, { selection: 'all' }
  ])(
    'forwards the exact repair selection $selection and current active profiles', async ({ selection }) => {
      const { options, adapter } = fixture()
      options.activeProfiles.mockReturnValue(['desktop-safe-mode', 'web'])
      const results: ProfileMaintenanceResult[] = [{ name: 'Enterprise_TEAM', status: 'repaired', removed: [] }]
      deps.repair.mockResolvedValue(results)
      await expect(adapter.repair(selection)).resolves.toBe(results)
      expect(deps.repair).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        selection, activeProfiles: ['desktop-safe-mode', 'web'], dshHome: options.dshHome,
        bundledNodeModulesPath: join(options.runtimeDir, 'node_modules'), note: options.note,
        install: expect.any(Function), project: expect.any(Function)
      }))
      expect(deps.repair.mock.calls[0]?.[0].selection).toBe(selection)
    }
  )

  it('uses the selected profile and current package runtime for installation and projection', async () => {
    const { runtime, options, adapter } = fixture()
    const selected = 'Enterprise_TEAM'
    deps.repair.mockImplementation(async input => {
      await expect(input.install(selected)).resolves.toEqual({ ok: true })
      await input.project(selected)
      return []
    })
    await adapter.repair([selected])
    expect(options.packageRuntime).toHaveBeenCalledTimes(1)
    expect(deps.entry).toHaveBeenCalledExactlyOnceWith(options.runtimeDir)
    expect(deps.install).toHaveBeenCalledExactlyOnceWith({
      ...runtime, dshHome: options.dshHome, profile: selected, dshEntryPath: '/fixture/runtime/dsh-entry.js'
    })
    expect(deps.project).toHaveBeenCalledExactlyOnceWith(options.dshHome, selected)
  })

  it.each(['runtime', 'entry'] as const)('rejects a missing %s prerequisite before repair and allows retry', async prerequisite => {
    const { options, adapter } = fixture()
    const failure = new Error(prerequisite + ' unavailable')
    if (prerequisite === 'runtime') options.packageRuntime.mockImplementationOnce(() => { throw failure })
    else deps.entry.mockImplementationOnce(() => { throw failure })

    await expect(adapter.repair(['Enterprise_TEAM'])).rejects.toBe(failure)
    expect(deps.repair).not.toHaveBeenCalled()
    expect(deps.install).not.toHaveBeenCalled()
    expect(deps.project).not.toHaveBeenCalled()

    deps.repair.mockImplementation(async input => {
      await input.install('Enterprise_TEAM')
      await input.project('Enterprise_TEAM')
      return [{ name: 'Enterprise_TEAM', status: 'repaired', removed: [] }]
    })
    await expect(adapter.repair(['Enterprise_TEAM'])).resolves.toEqual([
      { name: 'Enterprise_TEAM', status: 'repaired', removed: [] }
    ])
    expect(deps.repair).toHaveBeenCalledTimes(1)
    expect(deps.install).toHaveBeenCalledTimes(1)
    expect(deps.project).toHaveBeenCalledExactlyOnceWith(options.dshHome, 'Enterprise_TEAM')
  })

  it('rejects overlapping repair until the first settles, then allows another repair', async () => {
    const { adapter } = fixture()
    const pending = deferred<ProfileMaintenanceResult[]>()
    deps.repair.mockReturnValueOnce(pending.promise)
    const first = adapter.repair(['web'])
    await expect(adapter.repair('all')).rejects.toThrow('Profile maintenance is already running')
    expect(deps.repair).toHaveBeenCalledTimes(1)
    pending.resolve([{ name: 'web', status: 'repaired', removed: [] }])
    await expect(first).resolves.toEqual([{ name: 'web', status: 'repaired', removed: [] }])
    await expect(adapter.repair('all')).resolves.toEqual([])
    expect(deps.repair).toHaveBeenCalledTimes(2)
  })

  it('preserves repair failure and releases the pending guard in finally for retry', async () => {
    const { adapter } = fixture()
    const pending = deferred<ProfileMaintenanceResult[]>()
    const failure = new Error('installer failed')
    deps.repair.mockReturnValueOnce(pending.promise)
    const first = adapter.repair(['Enterprise_TEAM'])
    const rejected = expect(first).rejects.toBe(failure)
    await expect(adapter.repair(['web'])).rejects.toThrow('Profile maintenance is already running')
    pending.reject(failure)
    await rejected
    await expect(adapter.repair(['Enterprise_TEAM'])).resolves.toEqual([])
    expect(deps.repair).toHaveBeenCalledTimes(2)
  })
})
