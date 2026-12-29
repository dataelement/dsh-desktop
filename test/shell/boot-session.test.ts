import { describe, expect, it } from 'vitest'
import { DesktopBackendController, type DesktopBackendHost } from '../../src/main/shell/backend/backend-controller'
import { DesktopBootSession, retainDesktopBoot, type DesktopBootReady } from '../../src/main/shell/backend/boot-session'
import { dispatchAppDocument } from '../../src/main/shell/window/web-document'

describe('desktop boot session', () => {
  it('uses the published injections on the first boot and refreshes later documents', async () => {
    const session = new DesktopBootSession()
    let refreshes = 0
    session.publish(session.capture(), {
      ...bootReady('4010', ['system']),
      refreshInjections: async () => { refreshes += 1; return ['refreshed'] }
    })
    await expect(session.readBoot('document-a')).resolves.toMatchObject({ injections: ['system'] })
    await expect(session.readBoot('document-a')).resolves.toMatchObject({ injections: ['refreshed'] })
    await expect(session.readBoot('document-b')).resolves.toMatchObject({ injections: ['refreshed'] })
    expect(refreshes).toBe(2)
  })

  it('keeps a failed first boot pending so its retry still uses published injections', async () => {
    const session = new DesktopBootSession()
    session.publish(session.capture(), bootReady('4010', ['system']))
    let current = false
    await expect(session.readBoot('document-a', () => current)).rejects.toThrow('Desktop Host is unavailable')
    current = true
    await expect(session.readBoot('document-a')).resolves.toMatchObject({ injections: ['system'] })
  })

  it('limits generation fallback and records a redacted log entry', async () => {
    const logs: string[] = []
    const session = new DesktopBootSession({ log: line => logs.push(line) })
    session.publish(session.capture(), {
      ...bootReady('4010', ['system']),
      refreshInjections: async () => { throw new Error('timeout with cookie=secret') }
    })
    await session.readBoot('document-a')
    await expect(session.readBoot('document-b')).resolves.toMatchObject({ stale: true })
    await expect(session.readBoot('document-b')).resolves.toMatchObject({ stale: true })
    await expect(session.readBoot('document-c')).resolves.toMatchObject({ stale: true })
    await expect(session.readBoot('document-c')).rejects.toThrow('Desktop Host is unavailable')
    expect(logs).toHaveLength(3)
    expect(logs[0]).toContain('generation=')
    expect(logs[0]).not.toContain('secret')
  })

  it('ignores stale document refresh failures when counting generation fallbacks', async () => {
    const session = new DesktopBootSession()
    const gates: Array<{ reject: (error: Error) => void }> = []
    session.publish(session.capture(), {
      ...bootReady('4010', ['published']),
      refreshInjections: () => new Promise((_resolve, reject) => { gates.push({ reject }) })
    })
    await session.readBoot('document-a')
    for (const documentId of ['document-b', 'document-c', 'document-d']) {
      let current = true
      const pending = session.readBoot(documentId, () => current)
      await new Promise(resolve => { setImmediate(resolve) })
      current = false
      gates.shift()?.reject(new Error('refresh failed'))
      await expect(pending).rejects.toThrow('Desktop Host is unavailable')
    }
    for (let i = 0; i < 3; i++) {
      const pending = session.readBoot('document-e')
      await new Promise(resolve => { setImmediate(resolve) })
      gates.shift()?.reject(new Error('refresh failed'))
      await expect(pending).resolves.toMatchObject({ stale: true, injections: ['published'] })
    }
    const exhausted = session.readBoot('document-e')
    await new Promise(resolve => { setImmediate(resolve) })
    gates.shift()?.reject(new Error('refresh failed'))
    await expect(exhausted).rejects.toThrow('Desktop Host is unavailable')
  })

  it('does not let a stale document refresh success reset the current fallback budget', async () => {
    const session = new DesktopBootSession()
    const gates: Array<{ resolve: (value: readonly unknown[]) => void; reject: (error: Error) => void }> = []
    session.publish(session.capture(), {
      ...bootReady('4010', ['published']),
      refreshInjections: () => new Promise((resolve, reject) => { gates.push({ resolve, reject }) })
    })
    await session.readBoot('document-a')
    for (let i = 0; i < 2; i++) {
      const pending = session.readBoot('document-live')
      await new Promise(resolve => { setImmediate(resolve) })
      gates.shift()?.reject(new Error('refresh failed'))
      await expect(pending).resolves.toMatchObject({ stale: true })
    }
    let staleCurrent = true
    const stale = session.readBoot('document-stale', () => staleCurrent)
    await new Promise(resolve => { setImmediate(resolve) })
    staleCurrent = false
    gates.shift()?.resolve(['fresh'])
    await expect(stale).rejects.toThrow('Desktop Host is unavailable')
    const remaining = session.readBoot('document-live')
    await new Promise(resolve => { setImmediate(resolve) })
    gates.shift()?.reject(new Error('refresh failed'))
    await expect(remaining).resolves.toMatchObject({ stale: true })
    const exhausted = session.readBoot('document-live')
    await new Promise(resolve => { setImmediate(resolve) })
    gates.shift()?.reject(new Error('refresh failed'))
    await expect(exhausted).rejects.toThrow('Desktop Host is unavailable')
  })

  it('refreshes the active theme on repair navigation and every subsequent reload', async () => {
    const session = new DesktopBootSession()
    let preference = 'light'
    session.publish(session.capture(), {
      ...bootReady('4010', ['system']),
      refreshInjections: async () => [preference]
    })
    await expect(session.readBoot('document-a')).resolves.toMatchObject({ injections: ['system'] })
    for (const [documentId, theme] of [['document-b', 'light'], ['document-c', 'dark'], ['document-d', 'system']] as const) {
      preference = theme
      await expect(session.readBoot(documentId)).resolves.toMatchObject({ injections: [theme] })
    }
  })

  it('rejects a refresh that completes after a Host restart and keeps concurrent reloads current', async () => {
    const session = new DesktopBootSession()
    let release: (() => void) | undefined
    const pending = new Promise<readonly unknown[]>(resolve => { release = () => resolve(['stale']) })
    const generation = session.capture()
    session.publish(generation, { ...bootReady('4010', ['light']), refreshInjections: () => pending })
    await session.readBoot()
    const reload = session.readBoot()
    await new Promise(resolve => { setImmediate(resolve) })
    const replacement = session.suspend()
    session.publish(replacement, bootReady('4011', ['dark']))
    release?.()
    await expect(reload).rejects.toThrow('Desktop Host is unavailable')
    await expect(Promise.all([session.readBoot(), session.readBoot()])).resolves.toEqual([
      { injections: ['dark'], streamBaseUrl: 'http://127.0.0.1:4011' },
      { injections: ['dark'], streamBaseUrl: 'http://127.0.0.1:4011' }
    ])
  })

  it('never replays startup colors or a retired Host response after a failed refresh', async () => {
    const session = new DesktopBootSession()
    let fail = true
    session.publish(session.capture(), {
      ...bootReady('4010', ['dark']),
      refreshInjections: async () => {
        if (fail) throw new Error('refresh failed')
        session.publish(session.suspend(), bootReady('4011', ['light']))
        return ['dark']
      }
    })
    await session.readBoot()
    await expect(session.readBoot()).resolves.toMatchObject({ injections: ['dark'], stale: true })
    fail = false
    await expect(session.readBoot()).rejects.toThrow('Desktop Host is unavailable')
    await expect(session.readBoot()).resolves.toMatchObject({ injections: ['light'] })
  })

  it('returns the ready generation and drops it when that start is no longer ready', async () => {
    const session = new DesktopBootSession()
    const first = session.suspend()
    session.publish(first, bootReady('4010', ['first']))
    await expect(session.readBoot()).resolves.toEqual({
      injections: ['first'],
      streamBaseUrl: 'http://127.0.0.1:4010'
    })

    const second = session.suspend()
    expect(session.ready).toBeUndefined()
    session.publish(first, bootReady('4010', ['first']))
    await expect(session.readBoot()).rejects.toThrow('Desktop Host is unavailable')
    const withheld = await dispatchAppDocument(new Request('dsh-app://app/api/session'), session.documentTarget('/unused'))
    expect(withheld.status).toBe(503)

    session.publish(second, bootReady('4011', ['second']))
    await expect(session.readBoot()).resolves.toEqual({
      injections: ['second'],
      streamBaseUrl: 'http://127.0.0.1:4011'
    })
  })

  it('waits for the replacement Host and does not answer with the previous injections', async () => {
    const session = new DesktopBootSession()
    const host = new ScriptedHost(session)
    const controller = controllerFor(session, host)
    host.push(bootReady('4010', ['first']))
    await startAndTrack(session, controller)
    await expect(session.readBoot()).resolves.toMatchObject({ injections: ['first'] })

    host.fail(new Error('host down'))
    await expect(session.readBoot()).rejects.toThrow('Desktop Host is unavailable')
    const withheld = await dispatchAppDocument(new Request('dsh-app://app/api/session'), session.documentTarget('/unused'))
    expect(withheld.status).toBe(503)

    host.hold()
    host.push(bootReady('4011', ['second']))
    const replacement = startAndTrack(session, controller)
    let settled = false
    const pending = session.readBoot().then(value => {
      settled = true
      return value
    }, (error: unknown) => {
      settled = true
      throw error
    })
    await new Promise(resolve => { setImmediate(resolve) })
    expect(settled).toBe(false)
    expect(session.ready).toBeUndefined()
    host.release()
    await expect(pending).resolves.toEqual({
      injections: ['second'],
      streamBaseUrl: 'http://127.0.0.1:4011'
    })
    await replacement
  })

  it('drops a boot payload from an attempt that fails before it becomes ready', async () => {
    const session = new DesktopBootSession()
    const host = new ScriptedHost(session)
    const controller = controllerFor(session, host)
    host.hold()
    host.push(bootReady('4010', ['late']))
    const starting = startAndTrack(session, controller)
    await new Promise(resolve => { setImmediate(resolve) })
    host.fail(new Error('host down'))
    host.release()
    await expect(starting).rejects.toThrow('host down')
    await expect(session.readBoot()).rejects.toThrow('host down')
    expect(session.ready).toBeUndefined()
  })
})

function bootReady(port: string, injections: readonly string[]): DesktopBootReady {
  return {
    url: `http://127.0.0.1:${port}/boot?generation=${injections[0] ?? 'empty'}`,
    injections,
    cookie: 'dsh=session'
  }
}

function controllerFor(session: DesktopBootSession, host: ScriptedHost): DesktopBackendController<ScriptedHost> {
  session.suspend()
  return new DesktopBackendController(onFailure => {
    host.fail = onFailure
    return host
  }, state => { retainDesktopBoot(session, state.phase) })
}

function startAndTrack(session: DesktopBootSession, controller: DesktopBackendController<ScriptedHost>): Promise<void> {
  const starting = controller.start(async () => {})
  session.track(starting)
  return starting
}

class ScriptedHost implements DesktopBackendHost {
  fail: (error: Error) => void = () => {}
  private readonly queue: DesktopBootReady[] = []
  private releaseStart: (() => void) | undefined
  private gate: Promise<void> = Promise.resolve()

  constructor(private readonly session: DesktopBootSession) {}

  push(ready: DesktopBootReady): void {
    this.queue.push(ready)
  }

  hold(): void {
    this.gate = new Promise(resolve => { this.releaseStart = resolve })
  }

  release(): void {
    const release = this.releaseStart
    this.releaseStart = undefined
    this.gate = Promise.resolve()
    release?.()
  }

  async start(): Promise<void> {
    const generation = this.session.capture()
    await this.gate
    const ready = this.queue.shift()
    if (ready === undefined) throw new Error('missing boot generation')
    this.session.publish(generation, ready)
  }

  stop(): Promise<void> {
    return Promise.resolve()
  }
}
