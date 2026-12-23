import type { PluginStartupFailure } from '../../shared/plugin-startup-failure'
import { redactFatalText } from '../recovery/fatal-entry'
import { isThirdPartyPackageName, listInstalledProfilePlugins } from '../recovery/plugin-recovery'
import { DesktopHostFatalError } from './backend/host-process'
import { crashUploadProfile } from './crash-upload'
import { autoRestartPlugin, identifyStartupRecovery } from './plugin-failure-identify'
import { installedPluginVersion } from './plugin-maintenance'
import { activePluginSkips, clearPluginHang, notePluginHang, readPluginSkipRecords, rememberPluginSkip, rememberRetriedPlugin, skipEnvironment, tryPluginSkipWrite } from './plugin-skip-record'

const owner = (failure: PluginStartupFailure) => failure.owner?.packageName ?? failure.packageName

/** One Desktop process, possibly several Host attempts. Never cache by message or package. */
export function createPluginRecoveryController(dshHome: string, safeMode: boolean, dshVersion: string) {
  const profile = crashUploadProfile(safeMode)
  const versionOf = (name: string) => installedPluginVersion(dshHome, profile, name)
  const skipped = new Set<string>()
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
    if (safeMode) return '[]'
    const installed = await listInstalledProfilePlugins(dshHome, profile)
    const versions = new Map<string, string>()
    for (const name of installed) {
      const version = await versionOf(name)
      if (version) versions.set(name, version)
    }
    if (pending && versions.get(pending.packageName) !== pending.pluginVersion) pending = undefined
    const records = await activePluginSkips(dshHome, versions, dshVersion, profile)
    if (pending) records.push(pending)
    if (skipAll) records.push(...installed.map(packageName => ({ packageName, thisLaunch: true })))
    for (const { packageName, entryId, wholePackage, reason } of records) {
      if (!packageName) continue
      skipped.add(!entryId || wholePackage || reason === 'crash' ? packageName : `${packageName}\0${entryId}`)
    }
    return skipEnvironment(records)
  }

  async function publish(rows: readonly PluginStartupFailure[], initial: boolean, send: (rows: readonly PluginStartupFailure[]) => void) {
    const seq = ++revision
    const versions = new Map<string, Promise<string | undefined>>()
    const enriched = await Promise.all(rows.map(async row => {
      const name = owner(row)
      const version = row.pluginVersion ?? row.owner?.version
      if (name && (!version || row.stage === 'hang') && !versions.has(name)) versions.set(name, versionOf(name))
      return { ...row, pluginVersion: version ?? (name ? await versions.get(name) : undefined) }
    }))
    if (seq !== revision) return
    failures = enriched
    send(failures)
    if (safeMode) return
    const hanging = new Set<string>()
    for (const row of enriched) {
      const name = owner(row)
      if (row.stage !== 'hang' || !name || row.shipped || !isThirdPartyPackageName(name)) continue
      const key = `${name}\0${row.entryId ?? ''}`
      hanging.add(key)
      const version = await versions.get(name)
      if (seq !== revision) return
      if (!version || version !== row.pluginVersion || (row.owner?.version && version !== row.owner.version)) continue
      const attempt = `${key}\0${version}`
      if (hangs.has(attempt)) continue
      hangs.add(attempt)
      await tryPluginSkipWrite(() => notePluginHang(dshHome, name, version, dshVersion, row.entryId, row.modifiedBy?.includes(name)))
    }
    // An intermediate HMR removal is not a healthy launch or a successful retry.
    if (!initial) return
    for (const record of await readPluginSkipRecords(dshHome)) {
      if (seq !== revision) return
      const name = record.packageName
      if (!name || record.reason === 'crash' || (record.hangCount ?? 0) >= 2) continue
      const key = `${name}\0${record.entryId ?? ''}`
      if (!hanging.has(key) && !skipped.has(key) && !skipped.has(name)) {
        await tryPluginSkipWrite(() => clearPluginHang(dshHome, name, record.entryId))
      }
    }
  }

  return {
    identify, prepare, publish,
    get failures() { return failures },
    get skippedPackages(): ReadonlySet<string> { return skipped },
    invalidate() { revision++ },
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
    async retry(name: string, version: string, entryId?: string) {
      if (safeMode || !isThirdPartyPackageName(name) || !(await listInstalledProfilePlugins(dshHome, profile)).includes(name)
        || await versionOf(name) !== version || !failures.some(row => !row.shipped && owner(row) === name && row.entryId === entryId
          && row.pluginVersion === version && row.stage !== 'restart-required' && row.message !== 'skipped for this launch')) return 'stale'
      if (!await tryPluginSkipWrite(() => rememberRetriedPlugin(dshHome, name, version, dshVersion, entryId))) return 'failed'
      if (pending?.packageName === name) pending = undefined
      return 'saved'
    }
  }
}
