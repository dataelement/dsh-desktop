import type { MessageBoxOptions } from 'electron'
import { quitMessages } from './quit-messages'

/** Serializable Host reply; the IPC receiver must validate both booleans. */
export interface DesktopQuitInspection {
  readonly activeTasks: boolean
  readonly scheduledTasks: boolean
}

export type DesktopQuitPrompt = 'active' | 'scheduled' | 'both' | 'unknown' | undefined

export function resolveDesktopQuitPrompt(inspection: DesktopQuitInspection | 'unknown'): DesktopQuitPrompt {
  if (inspection === 'unknown') return 'unknown'
  if (inspection.activeTasks && inspection.scheduledTasks) return 'both'
  if (inspection.activeTasks) return 'active'
  return inspection.scheduledTasks ? 'scheduled' : undefined
}

export interface DesktopQuitConfirmationOptions {
  locale: () => string
  /** Undefined means no Host exists. A starting/stopping Host must reject rather than return undefined. */
  inspect: () => Promise<DesktopQuitInspection> | undefined
  show: (options: MessageBoxOptions) => Promise<{ response: number }>
  focus?: () => void
  inspectionTimeoutMs?: number
}

/** Confirms intent only. Cleanup stays with the existing stopper and runs after a true result. */
export class DesktopQuitConfirmation {
  private pending: Promise<boolean> | undefined
  private disposed = false
  private cancelInspection: (() => void) | undefined

  constructor(private readonly options: DesktopQuitConfirmationOptions) {}

  confirm(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false)
    if (this.pending !== undefined) {
      this.options.focus?.()
      return this.pending
    }
    const pending = this.decide().finally(() => {
      if (this.pending === pending) this.pending = undefined
    })
    this.pending = pending
    return pending
  }

  /** Update installation and system shutdown bypass the decision and use the existing stopper. */
  dispose(): void {
    this.disposed = true
    this.cancelInspection?.()
  }

  private async inspect(): Promise<DesktopQuitInspection | 'unknown' | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const inspection = this.options.inspect()
      if (inspection === undefined) return undefined
      return await Promise.race([
        inspection,
        new Promise<'unknown'>(resolve => {
          this.cancelInspection = () => resolve('unknown')
          timer = setTimeout(() => resolve('unknown'), this.options.inspectionTimeoutMs ?? 2000)
        })
      ])
    } catch (_error) {
      // Failure is represented explicitly in the prompt, with no raw Host error in UI or logs.
      return 'unknown'
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      this.cancelInspection = undefined
    }
  }

  private async decide(): Promise<boolean> {
    const inspection = await this.inspect()
    if (this.disposed) return false
    const prompt = inspection === undefined ? undefined : resolveDesktopQuitPrompt(inspection)
    if (prompt === undefined) return true
    const messages = quitMessages(this.options.locale())
    try {
      const result = await this.options.show({
        type: 'warning', title: messages.title, message: messages.title, detail: messages[prompt],
        buttons: [messages.quit, messages.cancel], defaultId: 1, cancelId: 1, noLink: true
      })
      return !this.disposed && result.response === 0
    } catch (_error) {
      // A failed native dialog cannot grant consent to stop tasks.
      return false
    }
  }
}
