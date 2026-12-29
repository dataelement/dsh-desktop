/** One Host generation's boot data. The page only receives the generation that is still ready. */
export interface DesktopBootReady {
  readonly url: string
  readonly injections: readonly unknown[]
  readonly refreshInjections?: () => Promise<readonly unknown[]>
  readonly cookie: string
}

export interface DesktopBootPayload {
  readonly injections: readonly unknown[]
  readonly streamBaseUrl: string
  readonly stale?: boolean
}

export interface DesktopBootDocument {
  readonly frontendRoot: string
  readonly hostUrl?: string
  readonly cookie?: string
}

/**
 * Boot injections and the Host cookie for the current start.
 * Leaving ready drops both, and a publish from an older start cannot put them back.
 */
export class DesktopBootSession {
  private generation = 0
  private published: DesktopBootReady | undefined
  private attempt: Promise<void> = Promise.resolve()
  private readonly documents = new Map<string, { generation: number; state: 'pending' | 'booted' }>()
  private readonly refreshFallbacks = new Map<number, number>()
  private readonly log: (line: string) => void

  constructor(options: { log?: (line: string) => void } = {}) {
    this.log = options.log ?? (() => {})
  }

  /** Drop the published generation. A later publish must use the returned generation. */
  suspend(): number {
    this.generation += 1
    this.published = undefined
    this.documents.clear()
    this.refreshFallbacks.clear()
    return this.generation
  }

  /** Generation captured at the start of the current Host attempt. */
  capture(): number {
    return this.generation
  }

  publish(generation: number, ready: DesktopBootReady): void {
    if (generation !== this.generation) return
    this.published = ready
    this.documents.clear()
    this.refreshFallbacks.clear()
  }

  get ready(): DesktopBootReady | undefined {
    return this.published
  }

  /** Follow this start. A replacement Host must replace the previous attempt. */
  track(attempt: Promise<void>): Promise<void> {
    this.attempt = attempt
    return attempt
  }

  async readBoot(documentId = 'legacy', isCurrent: () => boolean = () => true): Promise<DesktopBootPayload> {
    await this.attempt
    const capturedGeneration = this.generation
    const ready = this.published
    if (ready === undefined || !isCurrent()) throw new Error('Desktop Host is unavailable')
    const state = this.documents.get(documentId)
    const firstBoot = state === undefined || state.generation !== capturedGeneration
    if (firstBoot) this.documents.set(documentId, { generation: capturedGeneration, state: 'pending' })
    // Repair navigation and reload must see settings changed since Host startup.
    const refresh = firstBoot || state?.state !== 'booted' ? undefined : ready.refreshInjections
    let injections = ready.injections
    let stale = false
    if (refresh) {
      try {
        injections = await refresh()
        this.refreshFallbacks.delete(capturedGeneration)
      } catch (error) {
        const count = (this.refreshFallbacks.get(capturedGeneration) ?? 0) + 1
        this.refreshFallbacks.set(capturedGeneration, count)
        if (ready !== this.published || capturedGeneration !== this.generation || !isCurrent() || count > 3) {
          throw new Error('Desktop Host is unavailable')
        }
        stale = true
        const detail = (error instanceof Error ? error.message : String(error))
          .replace(/\b(cookie|token|authorization|secret)=\S+/gi, '$1=<redacted>')
          .slice(0, 240)
        this.log(`[desktop] boot injection refresh failed; using published injections generation=${String(capturedGeneration)} stale=true fallback=${String(count)}/3 error=${detail}`)
      }
    }
    if (ready !== this.published || capturedGeneration !== this.generation || !isCurrent()) {
      throw new Error('Desktop Host is unavailable')
    }
    const payload: DesktopBootPayload = {
      injections,
      streamBaseUrl: new URL(ready.url).origin,
      ...(stale ? { stale: true } : {})
    }
    this.documents.set(documentId, { generation: capturedGeneration, state: 'booted' })
    return payload
  }

  documentTarget(frontendRoot: string): DesktopBootDocument {
    const ready = this.published
    if (ready === undefined || ready.cookie.length === 0) return { frontendRoot }
    return { frontendRoot, hostUrl: ready.url, cookie: ready.cookie }
  }
}

/** Clear the boot generation whenever the backend is not ready. */
export function retainDesktopBoot(session: DesktopBootSession, phase: 'starting' | 'ready' | 'error'): void {
  if (phase !== 'ready') session.suspend()
}
