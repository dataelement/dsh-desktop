/** Version-sensitive Harness calls used by the desktop host. */
import type { Context } from '@deepseek-ai/cordis'
import type { Entry } from '@deepseek-ai/cordis-plugin-loader'
import type { PluginActivation } from '../shared/plugin-startup-failure'
import { isThirdPartyPackageName } from '../shared/plugin-package'
import { acceptsDesktopCookie } from './authentication-provider'
import type { QuitInspectionHost } from './quit-inspection'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-workspace'
export { inactiveEntries, StartupError } from '@deepseek-ai/dsh-app-boot'
import { enableDesktopTrialProfile, loadProfileDirectory, readDisabledProfileBundles, readProfileManifest } from '@deepseek-ai/dsh-app-boot'
import { join } from 'node:path'
import type { FailureBundle } from './plugin-failure-status'
import { runProfile } from '@deepseek-ai/dsh/profile-boot'
import { SAFE_MODE_PROFILE } from '../shared/safe-mode-profile'
import { readInstallationPlugins } from './installation-plugins'
import { readPluginInventory } from '@deepseek-ai/dsh-host-plugin-inventory'
import type { PluginLocalizedMeta } from '@deepseek-ai/dsh-package-manifest'
import { parseFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import { SessionId, type SessionId as SessionIdentity } from '@deepseek-ai/dsh-session/types'

/** The child owns one profile for its lifetime, including live recompositions. */
export function loadHostProfile(name: string, dir: string, installAnchor: string) {
  if (name === 'desktop' && process.env.DSH_DESKTOP_SAFE_MODE !== '1') enableDesktopTrialProfile(dir)
  return loadProfileDirectory('dsh', dir, installAnchor)
}

/** Read only persisted profile choices, not the effective Loader tree: a
 * temporarily skipped bundle is still installed and selected by the user. */
export function readFailureBundles(dir: string, names: ReadonlySet<string>): Map<string, FailureBundle> {
  const manifest = readProfileManifest('dsh', dir)
  const selected = new Set(manifest.dsh?.profile?.bundles ?? [])
  const disabled = readDisabledProfileBundles(dir)
  const result = new Map<string, FailureBundle>()
  for (const name of names) {
    const installed = Object.hasOwn(manifest.dependencies ?? {}, name)
    if (!installed && !selected.has(name)) continue
    let version: string | undefined
    if (installed && /^(?:@[\w~-][\w.~-]*\/)?[\w~-][\w.~-]*$/u.test(name)) {
      try {
        version = readProfileManifest('dsh', join(dir, 'node_modules', name)).version
      } catch {
        // Missing or malformed bundle manifests are themselves prepare failures.
      }
    }
    result.set(name, { installed, enabled: selected.has(name) && !disabled.has(name), version })
  }
  return result
}

/** Resolve a hand-written bare package row without making Profile I/O fatal. */
export function installedPluginActivation(dir: string, entryName: string, entryId: string): PluginActivation | undefined {
  if (!isThirdPartyPackageName(entryName)) return undefined
  try {
    const installed = readFailureBundles(dir, new Set([entryName])).get(entryName)
    return installed?.version === undefined ? undefined : { packageName: entryName, pluginVersion: installed.version, entryId }
  } catch (error) {
    console.error('Desktop Host: could not resolve hand-written plugin row', error instanceof Error ? error.name : 'unknown')
    return undefined
  }
}

export function onPluginInventoryChange(ctx: Context, invalidate: (name?: string, pendingVersion?: string) => void): void {
  ctx.on('app-boot/config-reload', () => invalidate())
  ctx.on('plugin-manager/changed', () => invalidate())
  ctx.on('plugin-manager/operation', operation => {
    if (operation.phase !== 'settled' || !operation.target || (operation.reason !== 'install' && operation.reason !== 'remove')) return
    if (operation.application !== 'restart-required' && operation.application !== 'applied') return
    const deferred = operation.reason === 'install' && operation.application === 'restart-required'
    invalidate(operation.target, deferred ? operation.version : undefined)
  })
}

/** Patched Loader metadata is scoped to an Entry, not a package or its children. */
interface DesktopEntry extends Entry {
  readonly _dshOwner?: { packageName?: string; version?: string; shipped?: boolean }
  readonly _dshEntryId?: string
  readonly _dshInitGeneration?: number
  readonly __dshStuck?: boolean
  _dshLoadCurrent?(generation: number): boolean
}

type ActivationFallback = (entryName: string, entryId: string) => PluginActivation | undefined

function activeRow(entry: DesktopEntry, fallback?: ActivationFallback): PluginActivation | undefined {
  const { _dshOwner: owner, _dshEntryId: entryId, _dshInitGeneration: generation } = entry
  // Cordis 4.3 recommends isReady over the numeric ACTIVE state.
  if (entry.fiber?.isReady !== true || !entryId || generation === undefined || !entry._dshLoadCurrent?.(generation)) return undefined
  const name = entry.options.name
  const resolved = owner?.packageName && owner.shipped === false && owner.version
    ? { packageName: owner.packageName, pluginVersion: owner.version }
    : fallback?.(name, entryId)
  if (!resolved) return undefined
  return { ...resolved, entryId }
}

/** Only a current, successfully activated instance can resolve a timeout.
 * A timed-out import has no fiber yet, so pin its Loader generation as well. */
export function watchPluginActivations(ctx: Context, recovered: (row: PluginActivation) => void, fallback?: ActivationFallback) {
  const pending = new WeakMap<Entry, number>()
  ctx.on('internal/status', fiber => {
    const entry: DesktopEntry | undefined = fiber.entry
    if (!entry || fiber.isReady !== true || !pending.has(entry)) return
    // A synchronous apply can emit ACTIVE before registry.plugin returns the fiber to the Loader.
    queueMicrotask(() => {
      if (entry.fiber?.ctx.fiber !== fiber || pending.get(entry) !== entry._dshInitGeneration) return
      const row = activeRow(entry, fallback)
      if (!row) return
      pending.delete(entry)
      recovered(row)
    })
  })
  return {
    observe(entries: readonly { entry?: DesktopEntry | undefined }[]) {
      for (const { entry } of entries) {
        if (entry?.__dshStuck && entry._dshInitGeneration !== undefined) pending.set(entry, entry._dshInitGeneration)
      }
    },
    initial() {
      return [...ctx.loader.entries()].flatMap(entry => activeRow(entry, fallback) ?? [])
    }
  }
}

/** Keep the patched 0.2.3-alpha.3 resolved-profile extension at the upstream boundary. */
export function runHostProfile(
  runtimeDir: string,
  options: Omit<Parameters<typeof runProfile>[0], 'resolvedProfile'>,
  resolvedProfile: Omit<NonNullable<Parameters<typeof runProfile>[0]['resolvedProfile']>, 'installationPlugins'>
): ReturnType<typeof runProfile> {
  return runProfile({
    ...options,
    resolvedProfile: {
      ...resolvedProfile,
      installationPlugins: readInstallationPlugins(runtimeDir, options.profile === SAFE_MODE_PROFILE)
    }
  })
}

/** Register the private credential with Authentication and retain the owner peer for each document. */
export async function authenticateDesktopHost(ctx: Context, secret: string): Promise<() => readonly unknown[]> {
  await ctx.use({
    name: 'desktop-parent-authentication',
    inject: ['connection', 'connection.authentication'],
    apply(scope: Context) {
      const peer = scope.connection.createPeer({ principal: { kind: 'owner' } })
      scope.connection.authentication.register({
        authenticate(request) {
          const cookie = request.headers instanceof Headers ? request.headers.get('cookie') : request.headers.cookie
          return acceptsDesktopCookie(cookie, secret) ? peer : undefined
        }
      })
    }
  }).await()
  const admission = ctx.connection.authentication.authenticate({ headers: { cookie: `dsh-desktop-session=${secret}` } })
  if ('rejection' in admission) throw new Error('Desktop authentication provider did not accept its startup credential')
  return () => ctx.webServer.collectIndexInjections(admission.peer)
}

/** The profile context methods this host uses for operation diagnostics. */
export interface PluginOperationHost {
  on(name: 'plugin-manager/operation', listener: (operation: unknown) => void): void
  effect(execute: () => () => Promise<void>): void
}

/** Subscribe to one manager invocation. The event payload is validated by the caller. */
export function subscribePluginOperations(ctx: PluginOperationHost, listener: (operation: unknown) => void): void {
  ctx.on('plugin-manager/operation', listener)
}

/** Run the disposer when the profile context stops. */
export function disposeWithContext(ctx: PluginOperationHost, dispose: () => Promise<void>): void {
  ctx.effect(() => async () => { await dispose() })
}

/** A session file address. Absolute addresses and files on another execution
 * host are not draggable: the shell can only stage files from this machine. */
export function sessionDragAddress(address: string): { readonly sessionId: SessionIdentity, readonly path: string } | undefined {
  const parsed = parseFileAddress(address)
  if (parsed?.scope !== 'session' || parsed.hostId !== undefined) return undefined
  return { sessionId: SessionId(parsed.sessionId), path: parsed.path }
}

const UNSTABLE_ENTRY_ID = /^[0-9a-f]{8}$/u

/** Display metadata for one Loader entry. Absent when the profile has no package lookup. */
function pluginDisplayMeta(ctx: Context, specifier: string, parentURL: string): PluginLocalizedMeta | undefined {
  const packages = ctx.get('pluginPackages')
  if (packages == null || typeof packages.metaOf !== 'function') return undefined
  return packages.metaOf(specifier, parentURL)
}

/** Enabled plugin ids after disabled expressions run. Anonymous Loader ids are replaced by their module name. */
export async function enabledPluginIds(ctx: Context): Promise<string[]> {
  // 0.2.3-alpha.4 invokes this callback for every entry that has a resolution base.
  const snapshot = await readPluginInventory(ctx, (specifier, parentURL) => pluginDisplayMeta(ctx, specifier, parentURL))
  return snapshot.entries.flatMap(entry => {
    if (!entry.enabled) return []
    return [UNSTABLE_ENTRY_ID.test(entry.entryId) ? entry.moduleName : entry.entryId]
  }).sort()
}

/** The running profile context satisfies the diagnostic host surface. */
export function pluginOperationHost(ctx: Context): PluginOperationHost {
  return {
    on(name, listener) {
      ctx.on(name, listener)
    },
    effect(execute) {
      ctx.effect(execute)
    }
  }
}

/** Read current runtime work without loading persisted sessions. */
export function quitInspectionHost(ctx: Context): QuitInspectionHost {
  return {
    loadedAgents: () => ctx.get('agents')?.list(),
    jobs: sessionId => ctx.get('jobs')?.list(sessionId === undefined ? undefined : SessionId(sessionId)),
    activity: sessionId => ctx.waterfall('workspace/session-activity', { sessionId: SessionId(sessionId) }, () => Promise.resolve([])),
    onDispose(dispose) { ctx.effect(() => dispose) }
  }
}
