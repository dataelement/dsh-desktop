import type { PluginStartupFailure } from '../shared/plugin-startup-failure'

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
  let dirty = true
  let retryAt = 0
  let delay = 1000
  let bundles: ReadonlyMap<string, FailureBundle> = new Map()
  const observed = new Set<string>()
  const originals = new Map<string, FailureBundle>()
  const deferred = new Map<string, string>()
  return {
    retryDelay() { return retryAt ? Math.max(0, retryAt - Date.now()) : undefined },
    invalidate(name?: string, pendingVersion?: string) {
      // A committed generation can be waiting for restart while node_modules
      // still points at the previous version. Never infer this from an attempt.
      if (name && pendingVersion) deferred.set(name, pendingVersion)
      else if (name) deferred.delete(name)
      dirty = true
    },
    collect(inactive: readonly PluginStartupFailure[]): PluginStartupFailure[] {
      const failures = [...startup, ...inactive]
      const names = new Set<string>()
      for (const failure of failures) {
        const name = owner(failure)
        if (name && !failure.shipped) names.add(name)
      }
      // Inactive entries may recover without a manager event. Only new names or
      // a changed Profile require filesystem reads, not every status heartbeat.
      if (!names.size) retryAt = 0
      if (names.size && Date.now() >= retryAt && (dirty || [...names].some(name => !observed.has(name)))) {
        try {
          bundles = readBundles(names)
          dirty = false
          retryAt = 0
          delay = 1000
          observed.clear()
          for (const name of names) {
            observed.add(name)
            const item = bundles.get(name)
            if (item && !originals.has(name)) originals.set(name, item)
          }
        } catch (error) {
          // An unreadable snapshot must not erase diagnostics or fail ready.
          dirty = true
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
        if (!original) return failure.stage !== 'skipped' || !observed.has(name)
        const current = bundles.get(name)
        if (!current || (original.installed && !current.installed)) return false
        if (!current.enabled && (original.enabled || failure.stage === 'skipped')) return false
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
          visible.push({ packageName: name, pluginVersion: version, stage: 'restart-required' })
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
  publish: (rows: readonly PluginStartupFailure[]) => void
) {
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
      status.invalidate()
      const rows = await collect()
      if (disposed || changed) return
      const encoded = JSON.stringify(rows)
      if (encoded !== last) {
        publish(rows)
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
    change(name?: string, version?: string) {
      if (disposed) return
      status.invalidate(name, version)
      if (changed) return
      changed = true
      schedule()
    },
    dispose() { disposed = true; clearTimeout(timer) }
  }
}
