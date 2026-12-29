import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import type { PlatformSession } from '@deepseek-ai/dsh-deepseek-account'
import { parsePluginOperationRecord, type PluginOperationRecord } from '@deepseek-ai/dsh-plugin-manager/diagnostic'
import {
  HIDE_CONSOLE_BOOTSTRAP_ENV,
  hideConsoleImportArguments
} from 'dsh-desktop-market-installer/windows-hide-console'
import { desktopNodeEnvironment } from './node-environment'
import { DesktopParentAuthentication } from './parent-authentication'
import { readPluginActivations, readPluginStartupFailureList, type PluginActivation, type PluginStartupFailure } from '../../../shared/plugin-startup-failure'

interface ReadyEvent extends DesktopHostReady {
  readonly type: 'ready'
}

interface FatalEvent {
  readonly type: 'fatal'
  readonly message: string
  readonly diagnostic?: string
  readonly pluginFailures?: readonly PluginStartupFailure[]
}

interface PluginStatusEvent {
  readonly type: 'plugin-status'
  readonly pluginFailures?: readonly PluginStartupFailure[]
  readonly pluginActivations?: readonly PluginActivation[]
}

interface PlatformSessionEvent {
  readonly type: 'platform-session'
  readonly session: PlatformSession | null
}

type DesktopHostEvent = ReadyEvent | FatalEvent | PluginStatusEvent | PlatformSessionEvent | {
  readonly type: 'starting'
  readonly runId: string
} | { readonly type: 'shutdown-complete' } | {
  readonly type: 'boot-injections'
  readonly requestId: number
  readonly injections?: readonly unknown[]
  readonly error?: string
} | {
  readonly type: 'file-drag-resource'
  readonly requestId: number
  readonly resource: { readonly path: string, readonly sha256: string, readonly size: number } | null
  readonly error?: string
} | {
  readonly type: 'update-tasks'
  readonly requestId: number
  readonly active: boolean
  readonly error?: string
} | {
  readonly type: 'quit-inspection'
  readonly requestId: number
  readonly activeTasks: boolean
  readonly scheduledTasks: boolean
  readonly error?: string
}

type DesktopHostControlResponse = Extract<DesktopHostEvent, { readonly requestId: number }>

export interface DesktopQuitInspection {
  readonly activeTasks: boolean
  readonly scheduledTasks: boolean
}

/** Quit inspection deadline. A slower Host counts as unknown work. */
export const QUIT_INSPECTION_DEADLINE_MS = 2_000

/**
 * Total wait from Host spawn until `ready`. Cold plugin import from an asar
 * on Windows has stayed in progress past 60s, so the previous budget killed a
 * Host that was still loading. Loader lines keep printing during a real stall,
 * so this stays a total deadline rather than an idle timer.
 */
export const HOST_STARTUP_DEADLINE_MS = 180_000

/** Tests pass a short override. Production omits it and keeps {@link HOST_STARTUP_DEADLINE_MS}. */
export function hostStartupDeadline(override?: number): number {
  return override ?? HOST_STARTUP_DEADLINE_MS
}

const MAX_HOST_DIAGNOSTIC_CHARS = 64 * 1024
const DISCONNECT_GRACE_MS = 300
const EXIT_DRAIN_MS = 100
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

export interface DesktopHostReady {
  readonly url: string
  readonly injections?: readonly unknown[]
  readonly enabledPlugins?: readonly string[]
  readonly pluginFailures?: readonly PluginStartupFailure[]
  readonly pluginActivations?: readonly PluginActivation[]
}

/** The child exited, but task teardown did not finish successfully. */
export class DesktopHostUncleanExitError extends Error {}

/**
 * A Host failure reported over IPC before the process exited.
 * `diagnostic` stays off the enumerable properties so a crash report can print it verbatim.
 */
export class DesktopHostFatalError extends Error {
  readonly #diagnostic: string | undefined
  readonly #pluginFailures: readonly PluginStartupFailure[] | undefined

  constructor(
    message: string,
    diagnostic: string | undefined,
    pluginFailures?: readonly PluginStartupFailure[]
  ) {
    super(message)
    this.#diagnostic = diagnostic
    this.#pluginFailures = pluginFailures
  }

  get diagnostic(): string | undefined {
    return this.#diagnostic
  }

  get pluginFailures(): readonly PluginStartupFailure[] | undefined {
    return this.#pluginFailures
  }
}

export interface DesktopHostProcessOptions {
  node: string
  entry: string
  runtimeDir: string
  projectDir: string
  dshHome: string
  profile?: string
  inspectPort?: number
  environment?: NodeJS.ProcessEnv
  /**
   * Windows-only `--import` that attaches one hidden console before the Host
   * entry. Absent, non-Windows, or missing files leave argv unchanged.
   */
  hideConsoleBootstrapPath?: string
  primaryRuntime?: string
  packageManager?: { readonly pnpm: string, readonly nodeBin: string }
  onFailure?: (error: Error) => void
  onPlatformSession?: (session: PlatformSession | null) => void
  onPluginOperation?: (record: PluginOperationRecord) => void
  onPluginStatus?: (failures: readonly PluginStartupFailure[], recovered: readonly PluginActivation[]) => void
  /** Raw child output, before the harness log prefixes it. */
  onOutput?: (source: 'stdout' | 'stderr', chunk: string) => void
  /**
   * Child has exited. Finish a partial log line. Stop and restart do not wait
   * for this, and an inherited pipe that never closes must not block them.
   */
  onProcessExit?: (code: number | null, signal: NodeJS.Signals | null) => void
  /** Replaces {@link HOST_STARTUP_DEADLINE_MS} for tests. Production omits it. */
  startupDeadlineMs?: number
}

/** Node argv for one Host. `--import` stays ahead of the script so Node consumes it. */
export function hostLaunchArguments(
  options: Pick<DesktopHostProcessOptions, 'entry' | 'runtimeDir' | 'projectDir' | 'inspectPort' | 'packageManager' | 'hideConsoleBootstrapPath'> & {
    primaryRuntime: string
  },
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): string[] {
  const bootstrapEnvironment = options.hideConsoleBootstrapPath === undefined
    ? environment
    : { ...environment, [HIDE_CONSOLE_BOOTSTRAP_ENV]: options.hideConsoleBootstrapPath }
  return [
    '--expose-internals',
    ...hideConsoleImportArguments(bootstrapEnvironment, platform),
    ...(options.inspectPort === undefined ? [] : [`--inspect=127.0.0.1:${String(options.inspectPort)}`]),
    options.entry,
    options.runtimeDir,
    options.projectDir,
    options.primaryRuntime,
    ...(options.packageManager === undefined ? [] : [options.packageManager.pnpm, options.packageManager.nodeBin])
  ]
}

/** One Web backend running under the Electron executable in Node mode. */
export class DesktopHostProcess {
  private readonly authentication = new DesktopParentAuthentication()
  private startupTimer: ReturnType<typeof setTimeout> | undefined
  private ready = false
  private readyReceived = false
  private runId: string | undefined
  private child: ChildProcess | undefined
  private readyResolve: (ready: DesktopHostReady) => void = () => {}
  private readyReject: (error: Error) => void = () => {}
  private readonly readyPromise = new Promise<DesktopHostReady>((resolve, reject) => {
    this.readyResolve = resolve
    this.readyReject = reject
  })
  private exitPromise: Promise<void> | undefined
  private stderr = ''
  private failureReported = false
  private stopping = false
  private shutdownCompleted = false
  private nextControlId = 1
  private readonly controlRequests = new Map<number, {
    resolve: (response: DesktopHostControlResponse) => void
    reject: (error: Error) => void
  }>()

  constructor(private readonly options: DesktopHostProcessOptions) {}

  async start(): Promise<DesktopHostReady> {
    if (this.child !== undefined) return this.readyPromise
    // argv[4] is exposed as DSH_PRIMARY_RUNTIME before profile evaluation.
    // An empty value would make the Host look beside its runtime directory. This
    // install keeps the payload under office-runtime, so the shell always passes that path.
    // `--import` is a Node flag and is not part of that argv.
    const primaryRuntime = this.options.primaryRuntime ?? join(this.options.runtimeDir, '..', 'runtime', 'primary-runtime')
    const environment: NodeJS.ProcessEnv = {
      ...this.options.environment,
      DSH_DESKTOP_PROFILE: this.options.profile ?? 'desktop',
      ...(this.options.hideConsoleBootstrapPath === undefined
        ? {}
        : { [HIDE_CONSOLE_BOOTSTRAP_ENV]: this.options.hideConsoleBootstrapPath })
    }
    const child = spawn(this.options.node, hostLaunchArguments({
      ...this.options,
      primaryRuntime
    }, environment), {
      cwd: this.options.projectDir,
      env: desktopNodeEnvironment(this.options.node, undefined, environment, this.options.dshHome),
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    })
    this.child = child
    this.startupTimer = setTimeout(() => {
      this.fail(new Error('dsh desktop host authentication/startup timed out'))
      child.kill('SIGTERM')
    }, hostStartupDeadline(this.options.startupDeadlineMs))
    // IPC disconnect normally precedes exit. Revoke access immediately but
    // let the fatal IPC or final process diagnostic own the failure report.
    let disconnected: ReturnType<typeof setTimeout> | undefined
    let exited = false
    child.once('disconnect', () => {
      this.ready = false
      if (exited || this.failureReported || this.stopping) return
      disconnected = setTimeout(() => {
        if (!exited && !this.failureReported && !this.stopping) {
          this.fail(new Error('dsh desktop host authentication channel disconnected'))
          child.kill('SIGTERM')
        }
      }, DISCONNECT_GRACE_MS)
    })
    const capture = (source: 'stdout' | 'stderr') => (chunk: string): void => {
      if (source === 'stderr') this.stderr = redactHostOutput(this.stderr + chunk).slice(-MAX_HOST_DIAGNOSTIC_CHARS)
      try {
        this.options.onOutput?.(source, chunk)
      } catch (error) {
        console.error('desktop host log sink failed', error)
      }
    }
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', capture('stdout'))
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', capture('stderr'))
    child.on('message', (message: unknown) => { this.receive(child, message) })
    child.once('error', error => { this.fail(error) })
    this.exitPromise = new Promise(resolve => {
      // Spawn failures emit `error` without an `exit` event.
      child.once('error', () => { if (child.pid === undefined) resolve() })
      // A plugin subprocess may inherit stdout/stderr and keep those pipes open
      // after the Host exits. Waiting for `close` then makes a successful stop
      // time out and prevents restart even after SIGKILL. Process lifetime ends
      // at `exit`; pipe cleanup is not proof that the old Host is still alive.
      child.once('exit', (code, signal) => {
        exited = true
        this.ready = false
        clearTimeout(disconnected)
        clearTimeout(this.startupTimer)
        resolve()
        const finish = (): void => {
          child.off('close', finish)
          clearTimeout(drain)
          try {
            this.options.onProcessExit?.(code, signal)
          } catch (error) {
            console.error('desktop host log finish failed', error)
          }
          if (this.failureReported) return
          const reason = code !== 0 && code !== null ? `exited with ${code}` : signal ? `stopped (${signal})` : 'stopped'
          this.fail(new DesktopHostFatalError(`dsh desktop host ${reason}`, this.stderr.trim() || undefined))
        }
        // A crash can leave its last stack chunk queued after exit. Never
        // wait indefinitely for a grandchild that inherited the output pipes.
        const drain = setTimeout(finish, EXIT_DRAIN_MS)
        if (this.stopping || this.failureReported) finish()
        else child.once('close', finish)
      })
    })
    return this.readyPromise
  }

  /** Main-only cookie for the current, successfully authenticated Host. */
  async readyCookie(): Promise<string> {
    await this.readyPromise
    if (!this.ready || this.failureReported || this.stopping) throw new Error('dsh desktop host authentication is unavailable')
    return this.authentication.readyCookie()
  }

  async updateTasks(action: 'inspect' | 'lock' | 'unlock'): Promise<boolean> {
    const response = await this.control(
      { type: 'update-tasks', action },
      10_000,
      'desktop update: task inspection timed out',
      'desktop update'
    )
    if (response.type !== 'update-tasks') throw new Error('desktop update: Host answered with a different control response')
    return response.active
  }

  async refreshBootInjections(): Promise<readonly unknown[]> {
    const response = await this.control(
      { type: 'boot-injections' }, 10_000, 'Desktop boot injection refresh timed out', 'desktop boot'
    )
    if (response.type !== 'boot-injections' || !response.injections) throw new Error('Invalid desktop boot response')
    return response.injections
  }

  async inspectQuit(): Promise<DesktopQuitInspection> {
    const response = await this.control(
      { type: 'quit-inspection' },
      QUIT_INSPECTION_DEADLINE_MS,
      'desktop quit: inspection timed out',
      'desktop quit'
    )
    if (response.type !== 'quit-inspection') throw new Error('desktop quit: Host answered with a different control response')
    return { activeTasks: response.activeTasks, scheduledTasks: response.scheduledTasks }
  }

  async resolveDragResource(address: string, signal?: AbortSignal): Promise<
    { readonly path: string, readonly sha256: string, readonly size: number } | null
  > {
    const response = await this.control(
      { type: 'file-drag-resource', address },
      12_000,
      'File drag authorization timed out',
      'file drag',
      signal
    )
    if (response.type !== 'file-drag-resource') throw new Error('Host returned a different control response')
    return response.resource
  }

  async stop(requireGraceful = false): Promise<void> {
    const child = this.child
    if (child === undefined) return
    this.stopping = true
    this.options.onPlatformSession?.(null)
    if (child.connected) child.send({ type: 'shutdown' }, error => { if (error !== null) this.fail(error) })
    const exited = this.exitPromise ?? Promise.resolve()
    const graceful = await exitsWithin(exited, 10_000)
    if (!graceful) child.kill('SIGTERM')
    if (!await exitsWithin(exited, 5_000)) {
      child.kill('SIGKILL')
      if (!await exitsWithin(exited, 5_000)) throw new Error('dsh desktop host did not exit after SIGKILL')
    }
    this.child = undefined
    if (requireGraceful && (!graceful || child.exitCode !== 0 || !this.shutdownCompleted)) {
      throw new DesktopHostUncleanExitError(
        `desktop update: Host did not complete graceful task teardown (exit ${String(child.exitCode)}, signal ${String(child.signalCode)}, shutdown acknowledged ${String(this.shutdownCompleted)}, graceful deadline exceeded ${String(!graceful)})`
      )
    }
  }

  private receive(child: ChildProcess, message: unknown): void {
    if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'plugin-operation') {
      const record = 'record' in message ? parsePluginOperationRecord(message.record) : undefined
      if (record !== undefined && record.runId === this.runId) {
        try {
          this.options.onPluginOperation?.(record)
        } catch {
          console.error('desktop plugin operation diagnostic sink failed')
        }
      }
      return
    }
    const event = readDesktopHostEvent(message)
    if (event === undefined) {
      this.fail(new Error('dsh desktop host sent an invalid IPC event'))
      child.kill('SIGTERM')
      return
    }
    if (event.type === 'starting') {
      if (this.runId !== undefined) {
        this.fail(new Error('dsh desktop host repeated its authentication startup'))
        child.kill('SIGTERM')
        return
      }
      this.runId = event.runId
      void this.authentication.deliver(child).catch((error: Error) => { this.fail(error); child.kill('SIGTERM') })
    } else if (event.type === 'ready') {
      if (this.readyReceived) {
        this.fail(new Error('dsh desktop host repeated readiness'))
        child.kill('SIGTERM')
        return
      }
      this.readyReceived = true
      void this.authentication.readyCookie().then(() => {
        if (this.failureReported || this.stopping || !child.connected) return
        clearTimeout(this.startupTimer)
        this.ready = true
        this.readyResolve({
          url: event.url,
          injections: event.injections,
          ...(event.enabledPlugins === undefined ? {} : { enabledPlugins: event.enabledPlugins }),
          ...(event.pluginActivations === undefined ? {} : { pluginActivations: event.pluginActivations }),
          ...(event.pluginFailures === undefined ? {} : { pluginFailures: event.pluginFailures })
        })
      }).catch((error: Error) => { this.fail(error); child.kill('SIGTERM') })
    }
    else if (event.type === 'platform-session') this.options.onPlatformSession?.(event.session)
    else if (event.type === 'shutdown-complete') {
      if (this.stopping) this.shutdownCompleted = true
      else this.fail(new Error('dsh desktop host acknowledged an unrequested shutdown'))
    } else if (event.type === 'plugin-status') {
      try {
        this.options.onPluginStatus?.(event.pluginFailures ?? [], event.pluginActivations ?? [])
      } catch (error) {
        console.error('desktop plugin status listener failed', error)
      }
    } else if (event.type === 'fatal') this.fail(new DesktopHostFatalError(event.message, event.diagnostic, event.pluginFailures))
    else {
      const request = this.controlRequests.get(event.requestId)
      if (event.error === undefined) request?.resolve(event)
      else request?.reject(new Error(event.error))
    }
  }

  private async control(
    request: { readonly type: 'update-tasks', readonly action: 'inspect' | 'lock' | 'unlock' }
      | { readonly type: 'boot-injections' }
      | { readonly type: 'quit-inspection' }
      | { readonly type: 'file-drag-resource', readonly address: string },
    deadlineMs: number,
    deadlineMessage: string,
    operation: string,
    signal?: AbortSignal
  ): Promise<DesktopHostControlResponse> {
    const child = this.child
    if (child === undefined || !child.connected || this.failureReported || this.stopping) {
      throw new Error(`${operation}: Host is unavailable`)
    }
    signal?.throwIfAborted()
    const requestId = this.nextControlId++
    let timer: ReturnType<typeof setTimeout> | undefined
    const abort = (): void => {
      if (request.type === 'file-drag-resource' && child.connected) {
        child.send({ type: 'file-drag-cancel', requestId }, () => {})
      }
      const reason: unknown = signal?.reason
      this.controlRequests.get(requestId)?.reject(reason instanceof Error ? reason : new Error(deadlineMessage))
    }
    try {
      return await new Promise<DesktopHostControlResponse>((resolve, reject) => {
        this.controlRequests.set(requestId, { resolve, reject })
        timer = setTimeout(abort, deadlineMs)
        signal?.addEventListener('abort', abort, { once: true })
        child.send({ ...request, requestId }, error => { if (error !== null) reject(error) })
      })
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      this.controlRequests.delete(requestId)
    }
  }

  private fail(error: Error): void {
    clearTimeout(this.startupTimer)
    this.ready = false
    if (this.runId !== undefined) Object.assign(error, { hostRunId: this.runId })
    this.options.onPlatformSession?.(null)
    this.readyReject(error)
    for (const request of this.controlRequests.values()) request.reject(error)
    this.controlRequests.clear()
    if (!this.failureReported && !this.stopping) {
      this.failureReported = true
      try {
        this.options.onFailure?.(error)
      } catch (listenerError) {
        console.error('desktop host failure listener failed', listenerError)
      }
    }
  }
}

/** Drop credential query values before host output is kept for a failure. */
export function redactHostOutput(text: string): string {
  return text.replace(/([?&]token=)[^&\s]+/gu, '$1[redacted]')
}

export function readDesktopHostEvent(message: unknown): DesktopHostEvent | undefined {
  if (typeof message !== 'object' || message === null || !('type' in message)) return undefined
  const candidate = message as Record<string, unknown>
  switch (candidate.type) {
    case 'starting':
      return typeof candidate.runId === 'string' && RUN_ID.test(candidate.runId)
        ? { type: 'starting', runId: candidate.runId }
        : undefined
    case 'shutdown-complete':
      return { type: 'shutdown-complete' }
    case 'ready':
      return typeof candidate.url === 'string' && isPrivateHostUrl(candidate.url) ? {
        type: 'ready',
        url: candidate.url,
        injections: injections(candidate.injections),
        ...pluginIds(candidate.enabledPlugins),
        ...activationField(candidate.pluginActivations),
        ...pluginFailuresField(candidate.pluginFailures)
      } : undefined
    case 'platform-session':
      return platformSession(candidate.session)
    case 'fatal':
      return typeof candidate.message === 'string' && (candidate.diagnostic === undefined || typeof candidate.diagnostic === 'string')
        ? {
          type: 'fatal',
          message: candidate.message,
          ...(typeof candidate.diagnostic === 'string' ? { diagnostic: candidate.diagnostic } : {}),
          ...pluginFailuresField(candidate.pluginFailures)
        }
        : undefined
    case 'boot-injections': {
      if (!isSafeInteger(candidate.requestId)) return undefined
      const requestId = candidate.requestId
      if (typeof candidate.error === 'string') return { type: 'boot-injections', requestId, error: candidate.error }
      return Array.isArray(candidate.injections) && candidate.error === undefined
        ? { type: 'boot-injections', requestId, injections: candidate.injections } : undefined
    }
    case 'plugin-status':
      return { type: 'plugin-status', ...pluginFailuresField(candidate.pluginFailures), ...activationField(candidate.pluginActivations) }
    case 'update-tasks':
      return isSafeInteger(candidate.requestId) && typeof candidate.active === 'boolean'
        && (candidate.error === undefined || typeof candidate.error === 'string')
        ? {
          type: 'update-tasks',
          requestId: candidate.requestId,
          active: candidate.active,
          ...(typeof candidate.error === 'string' ? { error: candidate.error } : {})
        }
        : undefined
    case 'file-drag-resource':
      return dragResource(candidate)
    case 'quit-inspection':
      return isSafeInteger(candidate.requestId) && typeof candidate.activeTasks === 'boolean'
        && typeof candidate.scheduledTasks === 'boolean'
        && (candidate.error === undefined || typeof candidate.error === 'string')
        ? {
          type: 'quit-inspection',
          requestId: candidate.requestId,
          activeTasks: candidate.activeTasks,
          scheduledTasks: candidate.scheduledTasks,
          ...(typeof candidate.error === 'string' ? { error: candidate.error } : {})
        }
        : undefined
    default:
      return undefined
  }
}

/** Ready carries only an owned loopback origin, never authentication parameters. */
function isPrivateHostUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && url.hostname === '127.0.0.1'
      && url.port !== '' && url.username === '' && url.password === ''
      && url.pathname === '/' && url.search === '' && url.hash === ''
  } catch { return false }
}

function injections(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? value : undefined
}

function pluginIds(value: unknown): { readonly enabledPlugins: readonly string[] } | Record<string, never> {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) return {}
  return { enabledPlugins: value }
}

function activationField(value: unknown) {
  const pluginActivations = readPluginActivations(value)
  return pluginActivations.length ? { pluginActivations } : {}
}

function pluginFailuresField(value: unknown): { readonly pluginFailures: readonly PluginStartupFailure[] } | Record<string, never> {
  const failures = readPluginStartupFailureList(value)
  return failures === undefined || failures.length === 0 ? {} : { pluginFailures: failures }
}

function platformSession(session: unknown): PlatformSessionEvent | undefined {
  if (!isPlatformSession(session)) return undefined
  return { type: 'platform-session', session }
}

function isPlatformSession(session: unknown): session is PlatformSession | null {
  if (session === null) return true
  if (typeof session !== 'object' || !('origin' in session) || !('token' in session)) return false
  if (typeof session.origin !== 'string' || typeof session.token !== 'string' || session.token.length === 0) return false
  if (!('userId' in session) || (session.userId !== null && (typeof session.userId !== 'string' || session.userId.length === 0))) return false
  if ('embeddedPageDist' in session && session.embeddedPageDist !== undefined && typeof session.embeddedPageDist !== 'string') return false
  if ('requestHeaders' in session && session.requestHeaders !== undefined && !stringRecord(session.requestHeaders)) return false
  try {
    const url = new URL(session.origin)
    if (url.origin !== session.origin || url.username !== '' || url.password !== '') return false
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  } catch {
    return false
  }
}

function stringRecord(value: unknown): value is Readonly<Record<string, string>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return Object.entries(value).every(([name, item]) => typeof item === 'string'
    && name === name.toLowerCase()
    && !/[\r\n]/u.test(item)
    && !['authorization', 'x-dsh-auth-token', 'host', 'content-length', 'transfer-encoding', 'connection', 'content-type'].includes(name))
}

function dragResource(candidate: Record<string, unknown>): DesktopHostEvent | undefined {
  if (!isSafeInteger(candidate.requestId)) return undefined
  if (candidate.error !== undefined && typeof candidate.error !== 'string') return undefined
  if (!isDragResource(candidate.resource)) return undefined
  return {
    type: 'file-drag-resource',
    requestId: candidate.requestId,
    resource: candidate.resource,
    ...(typeof candidate.error === 'string' ? { error: candidate.error } : {})
  }
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function isDragResource(resource: unknown): resource is { readonly path: string, readonly sha256: string, readonly size: number } | null {
  if (resource === null) return true
  return typeof resource === 'object'
    && 'path' in resource && typeof resource.path === 'string'
    && 'sha256' in resource && typeof resource.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(resource.sha256)
    && 'size' in resource && isSafeInteger(resource.size) && resource.size >= 0
}

async function exitsWithin(exit: Promise<void>, milliseconds: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<false>(resolve => {
    timer = setTimeout(() => { resolve(false) }, milliseconds)
    timer.unref()
  })
  try {
    return await Promise.race([exit.then(() => true), timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
