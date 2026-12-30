import { describe, expect, it, vi } from 'vitest'
import { createStartupRecoveryGate, presentWebBootFailure } from '../../src/main/shell/startup-recovery-gate'

describe('startup recovery gate', () => {
  it('opens one recovery page at a time and treats later failures as handled', async () => {
    let finish: (presented: boolean) => void = () => {}
    const present = vi.fn((_reason: string) => new Promise<boolean>(resolve => { finish = resolve }))
    const open = createStartupRecoveryGate(present)
    const first = open('host crash')
    await expect(open('web boot failure')).resolves.toBe(true)
    expect(present).toHaveBeenCalledTimes(1)
    finish(true)
    await expect(first).resolves.toBe(true)
    await expect(open('later failure')).resolves.toBe(true)
    expect(present).toHaveBeenCalledTimes(1)
  })

  it('reopens after a page that was not presented or failed to open', async () => {
    const present = vi.fn<(reason: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('page did not open'))
      .mockResolvedValueOnce(true)
    const open = createStartupRecoveryGate(present)
    await expect(open('first')).resolves.toBe(false)
    await expect(open('second')).rejects.toThrow('page did not open')
    await expect(open('third')).resolves.toBe(true)
    expect(present).toHaveBeenCalledTimes(3)
  })
})

describe('web boot failure', () => {
  it('stops at the recovery page when it opens', async () => {
    const reportFatal = vi.fn(async () => {})
    await presentWebBootFailure({ safeMode: false, presentRecovery: async () => true, reportFatal })
    expect(reportFatal).not.toHaveBeenCalled()
  })

  it.each([
    ['is not presented', async () => false],
    ['throws while opening', async () => { throw new Error('The startup recovery page did not open') }]
  ])('falls back to the fatal dialog when the recovery page %s', async (_label, presentRecovery) => {
    const reportFatal = vi.fn(async () => {})
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await presentWebBootFailure({ safeMode: false, presentRecovery, reportFatal })
    } finally {
      consoleError.mockRestore()
    }
    expect(reportFatal).toHaveBeenCalledTimes(1)
  })

  it('reports directly in Safe Mode without opening recovery', async () => {
    const presentRecovery = vi.fn(async () => true)
    const reportFatal = vi.fn(async () => {})
    await presentWebBootFailure({ safeMode: true, presentRecovery, reportFatal })
    expect(presentRecovery).not.toHaveBeenCalled()
    expect(reportFatal).toHaveBeenCalledTimes(1)
  })
})
