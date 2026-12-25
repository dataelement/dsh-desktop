import type { PluginActivation, PluginStartupFailure } from '../shared/plugin-startup-failure'

export interface FailureBundle {
  installed: boolean
  enabled: boolean
  version?: string
}

const owner = (failure: PluginStartupFailure) => failure.owner?.packageName ?? failure.packageName
const FALLBACK_MS = 30_000

/** Keep launch evidence even when a failed update temporarily removes the old package.
 * The Loader's launch-only skips must not be mistaken for persisted user switches. */
export function createPluginFailureStatus(
  startup: readonly PluginStartupFailure[],
  readBundles: (names: ReadonlySet<string>) => ReadonlyMap<string, FailureBundle>
) {
  let retryAt = 0
  let delay = 1000
  let bundles = new Map<string, FailureBundle | undefined>()
  const originals = new Map<string, FailureBundle>()
  const deferred = new Map<string, string>()
  return {
    retryDelay() { return retryAt ? Math.max(0, retryAt - Date.now()) : undefined },
    invalidate(name?: string, pendingVersion?: string) {
      // A committed generation can be waiting for restart while node_modules
      // still points at the previous version. Never infer this from an attempt.
      if (name && pendingVersion) deferred.set(name, pendingVersion)
      else if (name) deferred.delete(name)
    },
    collect(inactive: readonly PluginStartupFailure[]): PluginStartupFailure[] {
      const failures = [...startup, ...inactive]
      const names = new Set<string>()
      for (const failure of failures) {
        const name = owner(failure)
        if (name && !failure.shipped) names.add(name)
      }
      // The watcher coalesces events; the quiet fallback also checks external changes.
      if (!names.size) {
        retryAt = 0
        delay = 1000
      } else if (Date.now() >= retryAt) {
        try {
          const snapshot = readBundles(names)
          // Keep explicit misses, so a transient read failure cannot resurrect a removed skip.
          bundles = new Map([...names].map(name => [name, snapshot.get(name)]))
          retryAt = 0
          delay = 1000
          for (const name of names) {
            const item = bundles.get(name)
            if (item && !originals.has(name)) originals.set(name, item)
          }
        } catch (error) {
          // An unreadable snapshot must not erase diagnostics or fail ready.
          retryAt = Date.now() + delay
          delay = Math.min(delay * 2, FALLBACK_MS)
          console.error('Desktop Host: could not refresh plugin failure inventory', error instanceof Error ? error.name : 'unknown')
        }
      }
      const pending = new Map<string, string>()
      const visible = failures.filter(failure => {
        const name = owner(failure)
        if (!name || failure.shipped) return true
        const original = originals.get(name)
        if (!original) return failure.stage !== 'skipped' || !bundles.has(name)
        const current = bundles.get(name)
        if (!current || (original.installed && !current.installed)) return false
        // A hand-written insert has no bundle switch, even when selected at launch.
        if (!current.enabled && (original.enabled || (failure.stage === 'skipped' && !failure.isolationOnly))) return false
        const version = failure.owner?.version ?? failure.pluginVersion ?? original.version
        // A selected bundle can resolve through profiles/node_modules without
        // a local dependency. Missing local metadata is not proof of an update.
        const effective = deferred.get(name) ?? current.version
        // The current Host retains its launch skip. A newer installed manifest
        // does not mean this bundle can participate before a fresh Host starts.
        if (failure.stage === 'skipped' && effective && version !== effective) pending.set(name, effective)
        return effective === undefined || version === effective
      })
      for (const [name, version] of pending) {
        if (!visible.some(row => owner(row) === name)) {
          const isolationOnly = failures.some(row => owner(row) === name && row.isolationOnly)
          visible.push({ packageName: name, pluginVersion: version, stage: 'restart-required', ...(isolationOnly ? { isolationOnly } : {}) })
        }
      }
      return visible
    }
  }
}

/** Coalesce change notifications. A change while collecting supersedes that
 * snapshot; a quiet Host only checks for late activation or external changes. */
export function watchPluginFailures(
  status: ReturnType<typeof createPluginFailureStatus>,
  initial: readonly PluginStartupFailure[],
  collect: () => Promise<readonly PluginStartupFailure[]>,
  publish: (rows: readonly PluginStartupFailure[], recovered?: readonly PluginActivation[]) => void
) {
  let visible = initial
  let last = JSON.stringify(initial)
  let disposed = false
  let busy = false
  let changed = false
  let timer: ReturnType<typeof setTimeout>
  function schedule() {
    if (disposed || busy) return
    clearTimeout(timer)
    timer = setTimeout(() => { void refresh() }, changed ? 50 : status.retryDelay() ?? FALLBACK_MS)
  }
  async function refresh() {
    if (disposed) return
    busy = true
    changed = false
    try {
      const rows = await collect()
      if (disposed || changed) return
      const encoded = JSON.stringify(rows)
      if (encoded !== last) {
        publish(rows)
        visible = rows
        last = encoded
      }
    } catch (error) {
      console.error('Desktop Host: could not collect plugin failures', error)
    } finally {
      busy = false
      schedule()
    }
  }
  schedule()
  return {
    activated(row: PluginActivation) {
      if (disposed) return
      // Report now, even if the next scan races an update or the user quits.
      // Do not let an in-flight pre-activation scan put the hang back.
      if (busy) changed = true
      visible = visible.filter(f => {
        if (f.stage !== 'hang' || f.entryId !== row.entryId || owner(f) !== row.packageName) return true
        const version = f.pluginVersion ?? f.owner?.version
        return version !== undefined && version !== row.pluginVersion
      })
      last = JSON.stringify(visible)
      publish(visible, [row])
    },
    change(name?: string, version?: string) {
      if (disposed) return
      status.invalidate(name, version)
      // A remove + same-version reinstall may be coalesced into an identical snapshot.
      if (name) last = ''
      if (changed) return
      changed = true
      schedule()
    },
    dispose() { disposed = true; clearTimeout(timer) }
  }
}
