import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { DesktopAuthenticationEnd, receiveDesktopSecret } from '../../src/host/authentication'
import { acceptsDesktopCookie } from '../../src/host/authentication-provider'

class Channel extends EventEmitter { connected = true }
const secret = randomBytes(32).toString('base64url')

describe('private Desktop authentication receipt', () => {
  it('receives one canonical credential and ends its lifetime on duplicate delivery', async () => {
    const channel = new Channel()
    const receipt = receiveDesktopSecret(channel)
    channel.emit('message', { type: 'desktop-auth', secret })
    await expect(receipt.secret).resolves.toBe(secret)
    expect(receipt.signal.aborted).toBe(false)
    channel.emit('message', { type: 'desktop-auth', secret })
    expect(receipt.signal.reason.message).toContain('already received')
    expect(channel.listenerCount('message')).toBe(0)
    expect(channel.listenerCount('disconnect')).toBe(0)
  })

  it.each([null, {}, { type: 'desktop-auth', secret: 'bad' }, { type: 'desktop-auth', secret, extra: true },
    { type: 'desktop-auth', secret: 'A'.repeat(42) + 'B' }])('rejects malformed credential messages without echoing them: %j', async message => {
    const channel = new Channel()
    const receipt = receiveDesktopSecret(channel)
    const rejected = expect(receipt.secret).rejects.toThrow('invalid')
    channel.emit('message', message && typeof message === 'object' && 'type' in message ? message : { type: 'desktop-auth' })
    await rejected
    expect(String(receipt.signal.reason)).not.toContain(secret)
  })

  it.each(['shutdown', 'disconnected'] as const)('ends pending receipt on %s', async kind => {
    const channel = new Channel()
    const receipt = receiveDesktopSecret(channel)
    const rejected = expect(receipt.secret).rejects.toBeInstanceOf(DesktopAuthenticationEnd)
    if (kind === 'shutdown') channel.emit('message', { type: 'shutdown' })
    else channel.emit('disconnect')
    await rejected
    expect(receipt.signal.aborted).toBe(true)
  })

  it('rejects absent delivery on timeout and removes listeners', async () => {
    vi.useFakeTimers()
    try {
      const channel = new Channel()
      const receipt = receiveDesktopSecret(channel, 10)
      const rejected = expect(receipt.secret).rejects.toThrow('timed out')
      await vi.advanceTimersByTimeAsync(10)
      await rejected
      expect(channel.listenerCount('message')).toBe(0)
    } finally { vi.useRealTimers() }
  })

  it('disconnect after delivery revokes the receipt lifetime', async () => {
    const channel = new Channel()
    const receipt = receiveDesktopSecret(channel)
    channel.emit('message', { type: 'desktop-auth', secret })
    await receipt.secret
    channel.emit('disconnect')
    expect(receipt.signal.reason).toBeInstanceOf(DesktopAuthenticationEnd)
  })
})

describe('Desktop cookie verifier', () => {
  it('accepts the private cookie and rejects token and duplicate cookie admission', () => {
    expect(acceptsDesktopCookie('other=x; dsh-desktop-session=' + secret, secret)).toBe(true)
    for (const cookie of [undefined, '', 'dsh-token=' + secret, 'dsh-desktop-session=wrong',
      'dsh-desktop-session=' + secret + '; dsh-desktop-session=' + secret,
      'dsh-desktop-session=' + randomBytes(32).toString('base64url')]) {
      expect(acceptsDesktopCookie(cookie, secret)).toBe(false)
    }
  })
})
