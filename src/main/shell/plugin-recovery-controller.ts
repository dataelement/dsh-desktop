import type { PluginActivation, PluginStartupFailure } from '../../shared/plugin-startup-failure'
import { redactFatalText } from '../recovery/fatal-entry'
import { isThirdPartyPackageName, listInstalledProfilePlugins } from '../recovery/plugin-recovery'
import { DesktopHostFatalError } from './backend/host-process'
import { crashUploadProfile } from './crash-upload'
import { autoRestartPlugin, identifyStartupRecovery } from './plugin-failure-identify'
import { installedPluginVersion } from './plugin-maintenance'
import { handwrittenIsolationRows } from './plugin-isolation'
import { activePluginSkips, clearActivatedSkips, forgetUninstalledPlugin, notePluginHang, rememberPluginSkip, rememberRetriedPlugin, skipEnvironment, tryPluginSkipWrite } from './plugin-skip-record'

const owner = (failure: PluginStartupFailure) => failure.owner?.packageName ?? failure.packageName

/** One Desktop process, possibly several Host attempts. Never cache by message or package. */
export function createPluginRecoveryController(dshHome: string, safeMode: boolean, dshVersion: string) {
  const profile = crashUploadProfile(safeMode)
  const versionOf = (name: string) => installedPluginVersion(dshHome, profile, name)
  const skipped = new Set<string>()
  const removed = new Set<string>()
  const hangs = new Set<string>()
  let failures: readonly PluginStartupFailure[] = []
  let revision = 0
  let mounted = false
  let used = false
  let pending: { packageName: string; pluginVersion: string } | undefined

  async function analyze(error: unknown, extra?: readonly PluginStartupFailure[]) {
    const options = {
      message: redactFatalText(error instanceof Error && error.message ? error.message : 'Desktop host failed'),
      diagnostic: error instanceof DesktopHostFatalError ? error.diagnostic ?? '' : '',
      pluginFailures: error instanceof DesktopHostFatalError ? error.pluginFailures : extra,
      installed: await listInstalledProfilePlugins(dshHome, profile, safeMode ? 'market' : 'switchable'),
      dshHome, profile
    }
    const result = await identifyStartupRecovery(options)
    return { ...result, message: options.message, diagnostic: options.diagnostic, restart: autoRestartPlugin(result, options) }
  }
  const analyses = new WeakMap<Error, ReturnType<typeof analyze>>()
  function identify(error: unknown, extra?: readonly PluginStartupFailure[]) {
    if (!(error instanceof Error) || extra?.length) return analyze(error, extra)
    const existing = analyses.get(error)
    if (existing) return existing
    const task = analyze(error)
    analyses.set(error, task)
    return task
  }

  async function prepare(skipAll: boolean): Promise<string> {
    revision++
    failures = []
    hangs.clear()
    skipped.clear()
    removed.clear()
    if (safeMode) return '[]'
    const managed = new Set(await listInstalledProfilePlugins(dshHome, profile))
    const manual = await handwrittenIsolationRows(dshHome, profile)
    for (const name of managed) manual.delete(name)
    const versions = new Map<string, string>()
    for (const name of [...managed, ...manual.keys()]) {
      const version = await versionOf(name)
      if (version) versions.set(name, version)
    }
    if (pending && (!managed.has(pending.packageName) || versions.get(pending.packageName) !== pending.pluginVersion)) pending = undefined
    const records = (await activePluginSkips(dshHome, versions, dshVersion, profile)).filter(record => {
      const name = record.packageName
      return name && (managed.has(name) || (record.reason === 'hang' && record.entryId && manual.get(name)?.has(record.entryId)))
    })
    if (pending) records.push(pending)
    if (skipAll) {
      records.push(...Array.from(managed, packageName => ({ packageName, thisLaunch: true })))
      for (const [packageName, ids] of manual) {
        if (!versions.has(packageName)) continue
        for (const entryId of ids) records.push({ packageName, entryId, thisLaunch: true })
      }
    }
    for (const { packageName, entryId, reason } of records) {
      if (!packageName) continue
      skipped.add(!entryId || reason === 'crash' ? packageName : `${packageName}\0${entryId}`)
    }
    return skipEnvironment(records, manual)
  }

  async function publish(rows: readonly PluginStartupFailure[], active: readonly PluginActivation[], send: (rows: readonly PluginStartupFailure[]) => void) {
    const seq = ++revision
    // Enqueue the evidence before any async enrichment; later status messages
    // may supersede the UI snapshot but must not lose a confirmed recovery.
    if (!safeMode && active.length) await tryPluginSkipWrite(() => clearActivatedSkips(dshHome, dshVersion, active))
    const candidates = rows.filter(row => !row.shipped && isThirdPartyPackageName(owner(row) ?? ''))
    const managed = new Set(candidates.length && !safeMode ? await listInstalledProfilePlugins(dshHome, profile) : [])
    const manual = !safeMode && candidates.some(row => !managed.has(owner(row) ?? ''))
      ? await handwrittenIsolationRows(dshHome, profile) : new Map<string, Set<string>>()
    const versions = new Map<string, Promise<string | undefined>>()
    const enriched = await Promise.all(rows.map(async row => {
      const name = owner(row)
      const version = row.pluginVersion ?? row.owner?.version
      if (name && (!version || row.stage === 'hang') && !versions.has(name)) versions.set(name, versionOf(name))
      const pluginVersion = version ?? (name ? await versions.get(name) : undefined)
      // A same-version reinstall no longer has a persistent skip, but the
      // current Host still owns its immutable launch mask until restart.
      if (name && row.stage === 'skipped' && removed.has(name)) return { packageName: name, pluginVersion, stage: 'restart-required' }
      const isolationOnly = name && !row.shipped && !managed.has(name) && manual.has(name)
      return { ...row, pluginVersion, ...(isolationOnly ? { isolationOnly: true } : {}) }
    }))
    if (seq !== revision) return
    failures = enriched
    send(failures)
    if (safeMode) return
    for (const row of enriched) {
      const name = owner(row)
      if (row.stage !== 'hang' || !name || row.shipped || !isThirdPartyPackageName(name)) continue
      if (!managed.has(name) && (!row.entryId || !manual.get(name)?.has(row.entryId))) continue
      const key = `${name}\0${row.entryId ?? ''}`
      const version = await versions.get(name)
      if (seq !== revision) return
      if (!version || version !== row.pluginVersion || (row.owner?.version && version !== row.owner.version)) continue
      const attempt = `${key}\0${version}`
      if (hangs.has(attempt)) continue
      hangs.add(attempt)
      await tryPluginSkipWrite(() => notePluginHang(dshHome, name, version, dshVersion, row.entryId))
    }
  }

  return {
    identify, prepare, publish,
    get failures() { return failures },
    get skippedPackages(): ReadonlySet<string> { return skipped },
    invalidate() { revision++ },
    async uninstalled(name: string) {
      if (safeMode || !isThirdPartyPackageName(name)) return
      if (pending?.packageName === name) pending = undefined
      if (await tryPluginSkipWrite(() => forgetUninstalledPlugin(dshHome, name))) removed.add(name)
    },
    starting() { mounted = false },
    async tryRestart(error: unknown, allowed: () => boolean, restart: (name: string) => Promise<boolean>) {
      if (safeMode || mounted || used) return false
      const { restart: name } = await identify(error)
      if (!name) return false
      const version = await versionOf(name)
      if (!version || mounted || used || !allowed()) return false
      used = true
      pending = { packageName: name, pluginVersion: version }
      if (!await restart(name)) pending = undefined
      return true
    },
    async enterWorkspace() {
      if (mounted) return false
      mounted = true
      const record = pending
      pending = undefined
      if (record) await tryPluginSkipWrite(() => rememberPluginSkip(dshHome, { ...record, dshVersion, reason: 'crash' }))
      return true
    },
    async retry(name: string, version: string, entryId?: string, confirmSkip?: () => Promise<boolean>) {
      const target = () => failures.find(row => !row.shipped && owner(row) === name && row.entryId === entryId
        && row.pluginVersion === version && row.stage !== 'restart-required' && row.message !== 'skipped for this launch')
      const stage = target()?.stage
      if (safeMode || !stage || !isThirdPartyPackageName(name)) return 'stale'
      if (stage === 'skipped' && !(await confirmSkip?.())) return 'cancelled'
      // The plugin may have changed while the native confirmation was open.
      const managed = (await listInstalledProfilePlugins(dshHome, profile)).includes(name)
      if (!managed && (!entryId || !(await handwrittenIsolationRows(dshHome, profile)).get(name)?.has(entryId))) return 'stale'
      if (await versionOf(name) !== version || target()?.stage !== stage) return 'stale'
      if (!await tryPluginSkipWrite(() => rememberRetriedPlugin(dshHome, name, version, dshVersion, entryId))) return 'failed'
      if (pending?.packageName === name) pending = undefined
      return 'saved'
    }
  }
}
