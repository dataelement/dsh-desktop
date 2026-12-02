import type { ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { DesktopParentAuthentication } from '../../src/main/shell/backend/parent-authentication'

function channel(send: (message: object, callback: (error: Error | null) => void) => void): Pick<ChildProcess, 'send'> {
  // The credential owner uses only ChildProcess.send's message/callback overload.
  return { send: send as ChildProcess['send'] }
}

describe('main-owned authentication credential', () => {
  it('generates 32 random bytes per Host and delivers once with no public fields', async () => {
    const owner = new DesktopParentAuthentication()
    await expect(owner.readyCookie()).rejects.toThrow('before the authentication handoff')
    const messages: object[] = []
    const send = vi.fn((message: object, callback: (error: Error | null) => void) => { messages.push(message); callback(null) })
    const first = owner.deliver(channel(send))
    expect(owner.deliver(channel(send))).toBe(first)
    await first
    expect(send).toHaveBeenCalledTimes(1)
    const cookie = await owner.readyCookie()
    expect(cookie).toMatch(/^dsh-desktop-session=[A-Za-z0-9_-]{43}$/u)
    expect(Buffer.from(cookie.split('=')[1] ?? '', 'base64url')).toHaveLength(32)
    expect(messages[0]).toEqual({ type: 'desktop-auth', secret: cookie.split('=')[1] })
    expect(JSON.stringify(owner)).toBe('{}')
    const other = new DesktopParentAuthentication()
    await other.deliver(channel(send))
    expect(await other.readyCookie()).not.toBe(cookie)
  })

  it.each(['throw', 'callback'] as const)('redacts underlying IPC failure (%s)', async mode => {
    const owner = new DesktopParentAuthentication()
    const sent = channel((message, callback) => {
      const error = new Error(JSON.stringify(message))
      if (mode === 'throw') throw error
      callback(error)
    })
    await expect(owner.deliver(sent)).rejects.toThrow(/^dsh desktop host authentication handoff failed$/u)
    await expect(owner.readyCookie()).rejects.toThrow(/^dsh desktop host authentication handoff failed$/u)
  })
})
