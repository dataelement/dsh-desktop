import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prepareDesktopProfileForHost } from '../../src/main/shell/profile-startup'
import { DesktopBackendController } from '../../src/main/shell/backend/backend-controller'

const deps = vi.hoisted(() => ({ repair: vi.fn(), project: vi.fn(), lease: vi.fn() }))
vi.mock('../../src/main/profile/profile-maintenance', () => ({ cleanProfiles: deps.repair, prepareProfileWithLease: deps.lease }))
vi.mock('../../src/main/profile/generation-launch', () => ({ prepareGenerationsForLaunch: deps.project }))

const options = () => ({
  dshHome: '/fixture/home', runtimeDir: '/fixture/installation', safeMode: false, note: vi.fn()
})

describe('desktop Profile startup', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    deps.repair.mockResolvedValue([])
    deps.lease.mockImplementation(async (_options: unknown, _name: string, run: () => Promise<void>) => run())
    deps.project.mockResolvedValue(undefined)
  })

  it('skips normal Profile repair and generation preparation entirely in Safe Mode', async () => {
    await prepareDesktopProfileForHost({ ...options(), safeMode: true })
    expect(deps.repair).not.toHaveBeenCalled()
    expect(deps.project).not.toHaveBeenCalled()
  })

  it.each([{ removed: [] }, { removed: ['@deepseek-ai/dsh-schedule'] }])('prepares generations after repair returns $removed without an installer callback', async ({ removed }) => {
    deps.repair.mockResolvedValue(removed)
    const input = options()
    await prepareDesktopProfileForHost(input)
    expect(deps.repair).toHaveBeenCalledExactlyOnceWith({
      dshHome: input.dshHome,
      bundledNodeModulesPath: join(input.runtimeDir, 'node_modules'),
      note: input.note
    })
    expect(deps.project).toHaveBeenCalledExactlyOnceWith(input.dshHome, input.note, 'desktop')
    expect(deps.repair.mock.invocationCallOrder[0]).toBeLessThan(deps.project.mock.invocationCallOrder[0] ?? 0)
  })

  it('waits for removal to finish before preparing generations', async () => {
    let finishRepair: ((removed: string[]) => void) | undefined
    deps.repair.mockImplementation(() => new Promise<string[]>(resolve => { finishRepair = resolve }))
    const preparation = prepareDesktopProfileForHost(options())
    expect(deps.repair).toHaveBeenCalledTimes(1)
    expect(deps.project).not.toHaveBeenCalled()
    if (finishRepair === undefined) throw new Error('Repair did not start')
    finishRepair(['@deepseek-ai/dsh-schedule'])
    await preparation
    expect(deps.project).toHaveBeenCalledTimes(1)
  })

  it('blocks Host creation and generation sweep on repair failure, then retries through the same preparation', async () => {
    const input = options()
    const failure = new Error('core shadow removal failed')
    deps.repair.mockRejectedValueOnce(failure).mockResolvedValue([])
    const host = { start: vi.fn().mockResolvedValue(undefined), stop: vi.fn().mockResolvedValue(undefined) }
    const create = vi.fn(() => host)
    const backend = new DesktopBackendController(create, () => {})
    await expect(backend.start(() => prepareDesktopProfileForHost(input))).rejects.toThrow(failure)
    expect(create).not.toHaveBeenCalled()
    expect(deps.project).not.toHaveBeenCalled()
    await backend.start(() => prepareDesktopProfileForHost(input))
    expect(create).toHaveBeenCalledTimes(1)
    expect(deps.repair).toHaveBeenCalledTimes(2)
    await backend.stop()
    await backend.start(() => prepareDesktopProfileForHost(input))
    expect(deps.repair).toHaveBeenCalledTimes(3)
    await backend.stop()
  })

  it('preserves generation preparation failures and does not create a Host', async () => {
    const failure = new Error('generation projection failed')
    deps.project.mockRejectedValue(failure)
    const create = vi.fn()
    const backend = new DesktopBackendController(create, () => {})
    await expect(backend.start(() => prepareDesktopProfileForHost(options()))).rejects.toThrow(failure)
    expect(deps.repair).toHaveBeenCalledTimes(1)
    expect(create).not.toHaveBeenCalled()
  })
})
