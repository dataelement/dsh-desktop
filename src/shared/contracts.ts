import type { PluginStartupFailure } from './plugin-startup-failure'
import type { DesktopLocale } from './desktop-locale'

export type RuntimePhase =
  | 'idle'
  | 'starting'
  | 'ready'
  | 'stopping'
  | 'failed'

export interface RuntimeSnapshot {
  phase: RuntimePhase
  message: string
  launchDirectory?: string
  logs: string[]
  url?: string
  /** Per-process launch token; only `GET /?token=` exchanges it for a session cookie. */
  authToken?: string
  pluginFailures?: PluginStartupFailure[]
  /** Desktop-owned failure classification; Harness-reported causes stay in `message`/`pluginFailures`. */
  failureReason?: 'startup-timeout' | 'memory-exhausted'
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'error'
  | 'unsupported'

export interface UpdateStatus {
  phase: UpdatePhase
  currentVersion: string
  availableVersion?: string
  percent?: number
  message?: string
  manual: boolean
  source?: 'startup' | 'runtime' | 'manual'
  /** Changes only when the user explicitly requests another presentation. */
  presentationId?: number
  locale?: DesktopLocale
  /** Plain text only; render without interpreting HTML from update metadata. */
  releaseNotes?: string
  /** Set while an explicitly chosen older version is being installed. */
  downgrade?: boolean
  /** False until install callbacks are registered. Missing means the sender did not report it. */
  installReady?: boolean
}

/** One past release the user may install or roll back to, from the update index. */
export interface AvailableRelease {
  version: string
  tag: string
  archiveUrl: string
}
