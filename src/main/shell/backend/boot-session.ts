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
  private initialDocument = true
  private generation = 0
  private published: DesktopBootReady | undefined
  private attempt: Promise<void> = Promise.resolve()
  private readonly refreshFallbacks = new Map<number, number>()
  private readonly log: (line: string) => void

  constructor(options: { log?: (line: string) => void } = {}) {
    this.log = options.log ?? (() => {})
  }

  /** Drop the published generation. A later publish must use the returned generation. */
  suspend(): number {
    this.generation += 1
    this.published = undefined
    this.initialDocument = true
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
    this.initialDocument = true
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
    // Document identity stays in the IPC layer. Refresh follows the Host generation:
    // the first successful boot uses published injections, later documents reload
    // the current Host settings.
    const refresh = this.initialDocument ? undefined : ready.refreshInjections
    let injections = ready.injections
    let stale = false
    if (refresh) {
      let refreshError: unknown
      try {
        injections = await refresh()
      } catch (error) {
        refreshError = error
      }
      // Retired documents must not spend or reset the current generation budget.
      if (ready !== this.published || capturedGeneration !== this.generation || !isCurrent()) {
        throw new Error('Desktop Host is unavailable')
      }
      if (refreshError === undefined) {
        this.refreshFallbacks.delete(capturedGeneration)
      } else {
        const count = (this.refreshFallbacks.get(capturedGeneration) ?? 0) + 1
        this.refreshFallbacks.set(capturedGeneration, count)
        if (count > 3) throw new Error('Desktop Host is unavailable')
        stale = true
        const detail = (refreshError instanceof Error ? refreshError.message : String(refreshError))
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
    this.initialDocument = false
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
