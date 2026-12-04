import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prepareDesktopProfileForHost } from '../../src/main/shell/profile-startup'
import { DesktopBackendController } from '../../src/main/shell/backend/backend-controller'

const deps = vi.hoisted(() => ({ project: vi.fn(), lease: vi.fn() }))
vi.mock('../../src/main/profile/profile-maintenance', () => ({ prepareProfileWithLease: deps.lease }))
vi.mock('../../src/main/profile/generation-launch', () => ({ prepareGenerationsForLaunch: deps.project }))

const options = () => ({
  dshHome: '/fixture/home', safeMode: false, note: vi.fn()
})

describe('desktop Profile startup', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    deps.lease.mockImplementation(async (_options: unknown, _name: string, run: () => Promise<void>) => run())
    deps.project.mockResolvedValue(undefined)
  })

  it('skips normal Profile repair and generation preparation entirely in Safe Mode', async () => {
    await prepareDesktopProfileForHost({ ...options(), safeMode: true })
    expect(deps.lease).not.toHaveBeenCalled()
    expect(deps.project).not.toHaveBeenCalled()
  })

  it('only projects desktop under its lease', async () => {
    const input = options()
    await prepareDesktopProfileForHost(input)
    expect(deps.lease).toHaveBeenCalledExactlyOnceWith(input.dshHome, 'desktop', expect.any(Function))
    expect(deps.project).toHaveBeenCalledExactlyOnceWith(input.dshHome, input.note, 'desktop')
  })

  it('preserves generation preparation failures and does not create a Host', async () => {
    const failure = new Error('generation projection failed')
    deps.project.mockRejectedValue(failure)
    const create = vi.fn()
    const backend = new DesktopBackendController(create, () => {})
    await expect(backend.start(() => prepareDesktopProfileForHost(options()))).rejects.toThrow(failure)
    expect(deps.lease).toHaveBeenCalledTimes(1)
    expect(create).not.toHaveBeenCalled()
  })
})
