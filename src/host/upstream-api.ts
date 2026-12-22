/** Version-sensitive Harness calls used by the desktop host. */
import type { Context } from '@deepseek-ai/cordis'
import { acceptsDesktopCookie } from './authentication-provider'
import type { QuitInspectionHost } from './quit-inspection'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-workspace'
export { StartupError } from '@deepseek-ai/dsh-app-boot'
import { runProfile } from '@deepseek-ai/dsh/profile-boot'
import { SAFE_MODE_PROFILE } from '../shared/safe-mode-profile'
import { readInstallationPlugins } from './installation-plugins'
import { readPluginInventory } from '@deepseek-ai/dsh-host-plugin-inventory'
import type { PluginLocalizedMeta } from '@deepseek-ai/dsh-package-manifest'
import { parseFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import { SessionId, type SessionId as SessionIdentity } from '@deepseek-ai/dsh-session/types'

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
  await ctx.plugin({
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

/** A session file address. Absolute addresses are not draggable. */
export function sessionDragAddress(address: string): { readonly sessionId: SessionIdentity, readonly path: string } | undefined {
  const parsed = parseFileAddress(address)
  if (parsed?.scope !== 'session') return undefined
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
