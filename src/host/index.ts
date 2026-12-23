import { randomUUID } from 'node:crypto'
import { DesktopAuthenticationEnd, receiveDesktopSecret } from './authentication'
import { withHostProfileUse } from './profile-use'
import type { PluginOperationRunId } from '@deepseek-ai/dsh-plugin-manager/diagnostic'
import { localDragResource } from './file-drag'
import { installOperationDiagnostics } from './operation-diagnostics'
import { authenticateDesktopHost, enabledPluginIds, inactiveEntries, loadHostProfile, onPluginInventoryChange, pluginOperationHost, quitInspectionHost, readFailureBundles, runHostProfile } from './upstream-api'
import { createPluginFailureStatus, watchPluginFailures } from './plugin-failure-status'
import { delimiter, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerOfficeEngineResolution } from '../../build/office-engine-resolution.mjs'
import { HIDE_CONSOLE_BOOTSTRAP_ENV } from 'dsh-desktop-market-installer/windows-hide-console'
import { collectPluginStartupFailures, formatFatalDiagnostic, inactiveEntryFailures, skippedBundleFailures, skippedLaunchFailures } from './fatal-diagnostic'
import type { PluginStartupFailure } from '../shared/plugin-startup-failure'
import { installDesktopQuitInspection, type DesktopQuitInspection } from './quit-inspection'
export { formatFatalDiagnostic } from './fatal-diagnostic'
import { loadLayeredEnv, reportSkippedBundles } from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'

const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/u

export function packageManagerEnvironment(
  environment: NodeJS.ProcessEnv,
  executable: string,
  nodeBin: string
): Readonly<Record<string, string>> {
  return {
    ELECTRON_RUN_AS_NODE: '1',
    DSH_DESKTOP_NODE_EXECUTABLE: executable,
    PATH: `${nodeBin}${delimiter}${environment.PATH ?? ''}`,
    ...(environment[HIDE_CONSOLE_BOOTSTRAP_ENV] === undefined
      ? {}
      : { [HIDE_CONSOLE_BOOTSTRAP_ENV]: environment[HIDE_CONSOLE_BOOTSTRAP_ENV] })
  }
}

async function main(): Promise<void> {
  // The diagnostic contract brands this startup UUID; randomUUID already returns that shape.
  const runId = randomUUID() as PluginOperationRunId
  const authentication = receiveDesktopSecret(process)
  sendIpc({ type: 'starting', runId }, error => { if (error !== null) authentication.dispose() })
  let secret: string
  try {
    secret = await authentication.secret
    authentication.signal.throwIfAborted()
  } catch (error) {
    if (!(error instanceof DesktopAuthenticationEnd)) throw error
    if (error.kind === 'shutdown') sendIpc({ type: 'shutdown-complete' })
    if (process.connected) process.disconnect()
    return
  }
  const runtimeDir = process.argv[2]
  const projectDir = process.argv[3]
  if (runtimeDir === undefined || projectDir === undefined) {
    throw new Error('dsh desktop host: runtime and project directories are required')
  }
  // argv[4] is the desktop primary runtime. The default composition reads
  // DSH_PRIMARY_RUNTIME while the profile is evaluated; setting it later leaves
  // the bundled Python disabled.
  process.env.DSH_PRIMARY_RUNTIME = process.argv[4] || join(runtimeDir, '..', 'runtime', 'primary-runtime')
  // The packaged engine is spawned by the OS, so it has to resolve under
  // app.asar.unpacked. This path only supplies the archive depth; bin.js is
  // not executed. Outside a package the registration does nothing.
  registerOfficeEngineResolution(join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))
  const installAnchor = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
  const name = profileName()
  const profile = loadHostProfile(name, projectDir, installAnchor)
  reportSkippedBundles('dsh', profile)
  const packageManager = process.argv[5] === undefined ? undefined : {
    command: process.execPath,
    args: ['--expose-internals', process.argv[5]],
    env: packageManagerEnvironment(process.env, process.execPath, process.argv[6] ?? '')
  }
  const application = runHostProfile(runtimeDir, {
    environment: loadLayeredEnv('dsh'),
    profile: name,
    patchFiles: productPatchFiles(),
    args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
    ...(packageManager === undefined ? {} : { packageManager })
  }, { profile, installAnchor })
  let stopping: Promise<void> | undefined
  let inspectQuit: (() => Promise<DesktopQuitInspection>) | undefined
  const dragReads = new Map<number, AbortController>()
  const dragTasks = new Set<Promise<void>>()
  const send = (message: object): Promise<void> => new Promise((resolve, reject) => {
    sendIpc(message, error => { if (error === null) resolve(); else reject(error) })
  })
  const stop = (): Promise<void> => stopping ??= (async () => {
    for (const abort of dragReads.values()) abort.abort()
    await Promise.allSettled(dragTasks)
    const running = await application.catch(() => undefined)
    await running?.shutdown.shutdown(0)
    if (process.connected) await send({ type: 'shutdown-complete' })
    if (process.connected) process.disconnect()
    if (running !== undefined) process.exit()
  })()
  process.on('message', (message: unknown) => {
    if (typeof message !== 'object' || message === null || !('type' in message)) return
    if (message.type === 'shutdown') {
      void stop()
      return
    }
    if (message.type === 'quit-inspection') {
      if (!('requestId' in message) || typeof message.requestId !== 'number'
        || !Number.isSafeInteger(message.requestId) || message.requestId <= 0) return
      const requestId = message.requestId
      const inspector = inspectQuit
      if (inspector === undefined || stopping !== undefined) {
        sendIpc({ type: 'quit-inspection', requestId, activeTasks: false, scheduledTasks: false, error: 'Host task status is unavailable' })
        return
      }
      void inspector().then(result => {
        sendIpc({ type: 'quit-inspection', requestId, ...result })
      }, () => {
        sendIpc({ type: 'quit-inspection', requestId, activeTasks: false, scheduledTasks: false, error: 'Host task inspection failed' })
      })
      return
    }
    if (message.type === 'file-drag-cancel') {
      if ('requestId' in message && typeof message.requestId === 'number') dragReads.get(message.requestId)?.abort()
      return
    }
    if (message.type !== 'file-drag-resource') return
    if (!('requestId' in message) || typeof message.requestId !== 'number' || !Number.isSafeInteger(message.requestId)
      || !('address' in message) || typeof message.address !== 'string') return
    const requestId = message.requestId
    const address = message.address
    const abort = new AbortController()
    dragReads.set(requestId, abort)
    const task = (async () => {
      try {
        if (stopping !== undefined) throw new Error('Host stopping')
        const { ctx } = await application
        const resource = await localDragResource(ctx, address, abort.signal)
        await send({ type: 'file-drag-resource', requestId, resource })
      } catch (error) {
        if (!abort.signal.aborted) console.error(error)
        await send({ type: 'file-drag-resource', requestId, resource: null, error: 'File drag resource unavailable' })
      } finally {
        dragReads.delete(requestId)
      }
    })().catch((error: unknown) => { console.error(error) })
    dragTasks.add(task)
    void task.finally(() => { dragTasks.delete(task) })
  })
  const onAuthenticationEnd = (): void => {
    const reason: unknown = authentication.signal.reason
    if (!(reason instanceof DesktopAuthenticationEnd) && process.connected) {
      sendIpc({ type: 'fatal', message: reason instanceof Error ? reason.message : 'Desktop authentication ended' })
    }
    void stop().catch((error: unknown) => { console.error('Desktop authentication teardown failed', error); process.exitCode = 1 })
  }
  authentication.signal.addEventListener('abort', onAuthenticationEnd, { once: true })
  if (authentication.signal.aborted) onAuthenticationEnd()
  process.once('disconnect', () => { void stop() })
  const { ctx } = await application
  inspectQuit = installDesktopQuitInspection(quitInspectionHost(ctx))
  const canPublish = (): boolean => stopping === undefined && process.connected && !authentication.signal.aborted
  if (!canPublish()) return
  ctx.effect(() => () => {
    authentication.signal.removeEventListener('abort', onAuthenticationEnd)
    authentication.dispose()
  })
  installOperationDiagnostics(pluginOperationHost(ctx), async record => {
    await send({ type: 'plugin-operation', record })
  }, 32, runId)
  const injections = await authenticateDesktopHost(ctx, secret)
  if (!canPublish()) return
  const url = `${ctx.webServer.protocol}//127.0.0.1:${String(ctx.webServer.port)}/`
  const enabledPlugins = await enabledPluginIds(ctx)
  if (!canPublish()) return
  const status = createPluginFailureStatus([
    ...skippedLaunchFailures(process.env.DSH_DESKTOP_SKIP_PLUGINS),
    ...skippedBundleFailures(profile.skippedBundles)
  ], names => readFailureBundles(projectDir, names))
  const collectFailures = async () => status.collect(
    inactiveEntryFailures(await inactiveEntries(ctx, false)).map(failure => annotateReplacementHang(ctx, failure))
  )
  const pluginFailures = await collectFailures()
  sendIpc({
    type: 'ready',
    url,
    injections,
    // Named Loader ids, with anonymous ids replaced by their module name.
    enabledPlugins,
    ...(pluginFailures.length === 0 ? {} : { pluginFailures })
  })
  const monitor = watchPluginFailures(status, pluginFailures, collectFailures, next => {
    if (canPublish()) sendIpc({ type: 'plugin-status', ...(next.length === 0 ? {} : { pluginFailures: next }) })
  })
  ctx.effect(() => monitor.dispose)
  onPluginInventoryChange(ctx, monitor.change)
}

function annotateReplacementHang(ctx: unknown, failure: PluginStartupFailure): PluginStartupFailure {
  if (failure.stage !== 'hang') return failure
  const owner = failure.owner?.packageName ?? failure.packageName
  if (owner === undefined || ctx === null || typeof ctx !== 'object' || !('loader' in ctx)) return failure
  const loader = (ctx as { loader?: { entries?: () => Iterable<{ options?: unknown }> } }).loader
  if (loader?.entries === undefined) return failure
  const replaced = [...loader.entries()].some(entry => {
    const options = entry.options
    if (options === null || typeof options !== 'object' || !('__dshPluginModifiedBy' in options)) return false
    const modified = (options as { __dshPluginModifiedBy?: unknown, disabled?: unknown }).__dshPluginModifiedBy
    const disabled = (options as { disabled?: unknown }).disabled === true
    return disabled && Array.isArray(modified) && modified.includes(owner)
  })
  return replaced ? { ...failure, modifiedBy: [owner] } : failure
}

function sendIpc(message: object, callback?: (error: Error | null) => void): void {
  if (!process.connected || process.send === undefined) {
    callback?.(new Error('Desktop parent IPC is disconnected'))
    return
  }
  process.send(message, undefined, undefined, error => {
    if (error !== null) console.error(error)
    callback?.(error)
  })
}

function productPatchFiles(): string[] {
  const configured = process.env.DSH_DESKTOP_PATCH_FILE
  if (configured === undefined || configured === '') return []
  return [configured]
}

function profileName(): string {
  const configured = process.env.DSH_DESKTOP_PROFILE
  if (configured === undefined || configured === '') return 'desktop'
  if (!PROFILE_NAME.test(configured)) throw new Error('dsh desktop host: DSH_DESKTOP_PROFILE must be a short lowercase name')
  return configured
}

function isDirectRun(): boolean {
  const entry = process.argv[1]
  if (entry === undefined) return false
  return pathToFileURL(entry).href === import.meta.url
}

if (isDirectRun()) {
  const projectDirectory = process.argv[3]
  const startup = projectDirectory === undefined
    ? main()
    : withHostProfileUse(projectDirectory, main)
  startup.catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    const diagnostic = formatFatalDiagnostic(error)
    const pluginFailures = collectPluginStartupFailures(error)
    sendIpc({
      type: 'fatal',
      message,
      diagnostic,
      ...(pluginFailures.length === 0 ? {} : { pluginFailures })
    })
    console.error(error)
    process.exitCode = 1
    if (process.connected) process.disconnect()
  })
}
