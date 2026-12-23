import { desktopResourceUrl, resolveDesktopResourceName } from '../desktop-protocol'
import { checkBlockingPluginUpdates } from '../plugin-recovery-market'
import { buildPluginRecoveryViewModel, type PluginRecoveryLocale, type PluginRecoveryViewModel } from '../plugin-recovery-view'
import { evaluatePluginMarketCompatibility } from '../recovery/plugin-market-check'
import { readRepairJournal, recordRepairAttempt, repairAttemptsForVersion } from '../recovery/repair-job'
import { COMPUTER_USE_SWITCH, computerUseFailureNamed } from '../profile/computer-use-identity'
import { COMPUTER_USE_BUNDLE } from '../recovery/plugin-recovery'
import { extractPluginFailureReferences } from '../recovery/harness-log'
import { buildRepairPlan, type RepairAttempt, type RepairPlan } from '../repair-policy'
import { installedPluginVersion } from './plugin-maintenance'
import type { PluginStartupFailure } from '../../shared/plugin-startup-failure'

const RECOVERY_PAGE = 'plugin-recovery.html'
const PACKAGE_BOUNDARY = '[^A-Za-z0-9._@/-]'

export type StartupRecoveryAction = 'auto-process' | 'quit' | 'show-log' | 'rollback' | 'agent' | 'skip-third-party' | 'safe-mode'

/**
 * Select the built-in Computer Use switch when a loader or prepare failure
 * names one of its packages, together with installed third-party packages
 * named by the same failure.
 * An explicit loader reference in the short message or Host diagnostic wins
 * over bare name matching. When one exists but none of those packages are
 * installed, other names in the text are not added. Whole-token matching stays
 * on the short message, and only when the text has no explicit reference.
 */
export function startupRecoveryTargets(
  message: string,
  installed: readonly string[],
  diagnostic = '',
  pluginFailures: readonly PluginStartupFailure[] = []
): string[] {
  // A profile that still names the retired bundle fails before migration can
  // turn the switch on. Keep that exact prepare error on the old package.
  if (message === `dsh: failed to prepare profile bundle ${COMPUTER_USE_BUNDLE}`) {
    return installed.includes(COMPUTER_USE_BUNDLE) ? [COMPUTER_USE_BUNDLE] : []
  }
  const owned = [...new Set(pluginFailures.flatMap(failure => {
    const owner = failure.owner?.packageName
    return owner !== undefined && installed.includes(owner) ? [owner] : []
  }))]
  if (owned.length > 0) return owned
  const marketPlugins = installed.filter(name => name !== COMPUTER_USE_BUNDLE && name !== COMPUTER_USE_SWITCH)
  const explicit = explicitRecoveryReferences(message, diagnostic)
  const market = explicit.length > 0
    ? [...new Set(explicit.filter(name => marketPlugins.includes(name)))]
    : marketPlugins.filter(name => mentionsPackage(message, name))
  return computerUseFailureNamed(message, diagnostic) && installed.includes(COMPUTER_USE_SWITCH)
    ? [COMPUTER_USE_SWITCH, ...market]
    : market
}

/** Adapt bare Host text to the log extractor, which only reads `[stderr] ` lines. */
function explicitRecoveryReferences(message: string, diagnostic: string): string[] {
  const text = [message, diagnostic].filter(part => part.length > 0).join('\n')
  if (text.length === 0) return []
  const lines = text.split(/\r?\n/).map(line => line.startsWith('[stderr] ') ? line : `[stderr] ${line}`)
  return extractPluginFailureReferences(lines)
}

export function isStartupRecoveryPageUrl(rawUrl: string): boolean {
  return resolveDesktopResourceName(rawUrl) === RECOVERY_PAGE
}

/** The existing page navigates here when the recovery bridge is absent. */
export function readStartupRecoveryNavigation(rawUrl: string): StartupRecoveryAction | undefined {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return undefined
  }
  if (url.protocol !== 'dsh-recovery:') return undefined
  if (url.hostname === 'auto-process' || url.hostname === 'quit' || url.hostname === 'show-log'
    || url.hostname === 'rollback' || url.hostname === 'agent' || url.hostname === 'skip-third-party'
    || url.hostname === 'safe-mode') return url.hostname
  return undefined
}

export function startupRecoveryPageUrl(model: PluginRecoveryViewModel, seq: string, theme: string): string {
  return desktopResourceUrl(RECOVERY_PAGE, {
    state: JSON.stringify(model),
    theme,
    seq
  })
}

/** The existing recovery page. One round is either the untried upgrade or a disable. */
export function startupRecoveryViewModel(options: {
  message: string
  plugins: readonly string[]
  launchDirectory: string
  locale: PluginRecoveryLocale
  productName?: string
  notice?: string
  logs?: readonly string[]
  plan?: RepairPlan
  canSkipThirdParty?: boolean
  canEnterSafeMode?: boolean
}): PluginRecoveryViewModel {
  const model = buildPluginRecoveryViewModel({
    snapshot: {
      phase: 'failed',
      message: options.message,
      launchDirectory: options.launchDirectory,
      logs: [...(options.logs ?? [options.message])]
    },
    plugins: options.plugins,
    removedPlugins: [],
    locale: options.locale,
    productName: options.productName,
    ...(options.notice === undefined ? {} : { notice: options.notice }),
    ...(options.plan === undefined ? {} : { repairPlan: options.plan })
  })
  const zh = options.locale === 'zh'
  const safeModeLabel = zh ? '进入安全模式' : 'Enter Safe Mode'
  const primaryAction = model.canRepair ? 'auto-process' : options.canSkipThirdParty ? 'skip-third-party' : options.canEnterSafeMode ? 'safe-mode' : 'quit'
  const showSafeMode = options.canEnterSafeMode === true && primaryAction !== 'safe-mode'
  const shell = {
    ...model,
    safeModeLabel,
    showSafeMode,
    safeModeOnly: primaryAction === 'safe-mode',
    // Version rollback is available only from the app's update card.
    rollbackVisible: false,
    rollbackUnavailableReason: undefined
  }
  if (primaryAction === 'auto-process') return {
    ...shell, primaryAction,
    summary: zh ? '别着急，我们已找到可尝试的修复方案。展开查看后，同意方案可点击“一键修复”。' : 'Review the repair plan below, then choose Repair now to apply it.'
  }
  if (primaryAction === 'skip-third-party') return {
    ...shell, primaryAction,
    primaryLabel: zh ? '本次不加载第三方插件启动' : 'Start without third-party plugins this time',
    primaryBusyLabel: zh ? '正在重新启动…' : 'Restarting…',
    summary: zh ? '可以暂时跳过第三方插件，检查应用能否正常启动。' : 'Try starting the app without third-party plugins to check whether it opens normally.',
    safetyNote: zh ? '仅本次启动跳过第三方插件，不更改插件设置或数据。' : 'This skips third-party plugins for one launch only. Plugin settings and data are preserved.'
  }
  return {
    ...shell, primaryAction,
    primaryLabel: primaryAction === 'safe-mode' ? safeModeLabel : model.quitLabel,
    primaryBusyLabel: primaryAction === 'safe-mode' ? (zh ? '正在进入安全模式…' : 'Entering Safe Mode…') : model.quitLabel,
    summary: zh ? '暂时无法自动修复。请查看报错详情和日志。' : 'Automatic repair is unavailable. Check the error details and log.'
  }
}

/**
 * Choose this round from the market and the repair journal.
 * An upgrade version already recorded for this app version is not offered again.
 */
export async function loadStartupRecoveryPlan(options: {
  dshHome: string
  profile: string
  plugins: readonly string[]
  appVersion: string
  runtimeVersion: string
  locale: PluginRecoveryLocale
  fetchFn?: typeof fetch
}): Promise<RepairPlan> {
  let attempts: RepairAttempt[] = []
  try {
    attempts = repairAttemptsForVersion(await readRepairJournal(options.dshHome), options.appVersion)
  } catch (error) {
    console.error(error)
  }
  const checks = await checkBlockingPluginUpdates({
    plugins: options.plugins.filter(name => name !== COMPUTER_USE_BUNDLE && name !== COMPUTER_USE_SWITCH),
    attemptedUpgrades: attemptedUpgradeVersions(attempts),
    locale: options.locale,
    check: async plugin => evaluatePluginMarketCompatibility({
      packageName: plugin,
      installedVersion: await installedPluginVersion(options.dshHome, options.profile, plugin),
      currentRuntimeVersion: options.runtimeVersion,
      hasLocalIssue: true,
      locale: options.locale,
      timeoutMs: 2_500,
      ...(options.fetchFn === undefined ? {} : { fetchFn: options.fetchFn })
    })
  })
  return buildRepairPlan({
    plugins: options.plugins,
    upgrades: checks.flatMap(check => check.upgradeCandidate ? [check.upgradeCandidate] : []),
    attempts
  })
}

/** Persist the round before its side effect, then update the same record with the result. */
export function recordStartupRepairRound(
  dshHome: string,
  appVersion: string,
  plan: RepairPlan,
  status: 'pending' | 'restart' | 'failed'
): Promise<void> {
  if (plan.action !== 'upgrade' && plan.action !== 'disable') return Promise.resolve()
  const versions = Object.fromEntries(plan.upgrades.map(candidate => [candidate.packageName, candidate.targetVersion]))
  return recordRepairAttempt(dshHome, {
    key: JSON.stringify([appVersion, plan.action, [...plan.plugins].sort(), versions]),
    action: plan.action,
    appVersion,
    plugins: [...plan.plugins],
    versions,
    status
  }).then(() => undefined)
}

function attemptedUpgradeVersions(attempts: readonly RepairAttempt[]): Map<string, string> {
  const versions = new Map<string, string>()
  for (const attempt of attempts) {
    if (attempt.action !== 'upgrade' || attempt.status === 'verified' || attempt.versions === undefined) continue
    for (const [name, version] of Object.entries(attempt.versions)) {
      if (version !== '') versions.set(name, version)
    }
  }
  return versions
}

function mentionsPackage(message: string, name: string): boolean {
  if (name.length === 0) return false
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|${PACKAGE_BOUNDARY})${escaped}(?=$|${PACKAGE_BOUNDARY})`).test(message)
}
