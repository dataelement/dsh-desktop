import { COMPUTER_USE_SWITCH } from './profile/computer-use-identity'
import type { ProfileCompatibilityIssue } from './profile/profile-compatibility'
import type { PluginHealthReport, PluginHealthStatus } from './recovery/plugin-market-check'

export type SafeModeLocale = 'en' | 'zh'

export interface SafeModeIssueViewModel extends ProfileCompatibilityIssue {
  kindLabel: string
  severityLabel: string
  actionLabel: string
  versionLabel?: string
}

export interface SafeModeIssueGroupViewModel {
  id: string
  name: string
  kindLabel: string
  severityLabel: string
  actionLabel: string
  countLabel: string
  detailLabel: string
  issueIds: string[]
  issues: SafeModeIssueViewModel[]
}

export interface SafeModePluginViewModel {
  name: string
  displayName?: string
  statusLabel?: string
  statusTone?: 'warning' | 'danger' | 'success'
  actionLabel: string
  incompatible: boolean
  suspected: boolean
  /** Already switched off in the normal profile; offered for re-enabling, not selection. */
  disabled: boolean
  enableButtonLabel?: string
  healthStatus?: PluginHealthStatus
  healthLabel?: string
  installedVersion?: string
  latestVersion?: string
  upgradeReady?: boolean
  upgradeVersion?: string
  upgradeButtonLabel?: string
}

export interface SafeModeBackupViewModel {
  removalId: string
  pluginName: string
  backupDirectory: string
  disabledAtLabel: string
  generationLabel?: string
  cleanupReady: boolean
  restoreReady: boolean
  statusLabel: string
  openLabel: string
  restoreLabel: string
  deleteLabel: string
  deleteConfirm: string
}

export interface SafeModeProfileReport {
  name: string
  status: string
  detail?: string
  repairable?: boolean
}

export interface SafeModeProfileMaintenance {
  reports: readonly SafeModeProfileReport[]
  canInspect: boolean
  canRepair: boolean
}

export interface SafeModeViewModel {
  profileMaintenance?: SafeModeProfileMaintenance
  locale: SafeModeLocale
  brand: string
  badge: string
  heading: string
  summary: string
  plugins: string[]
  pluginItems: SafeModePluginViewModel[]
  issueGroups: SafeModeIssueGroupViewModel[]
  backupItems: SafeModeBackupViewModel[]
  backupHeading: string
  backupSummary: string
  recoveryLocked: boolean
  recoveryOpenLabel: string
  emptyMessage: string
  selectionHint: string
  safetyNote: string
  applyLabel: string
  applyBusyLabel: string
  selectAllLabel: string
  agentLabel: string
  agentBusyLabel: string
  restartLabel: string
  restartBusyLabel: string
  restartConfirm?: string
  quitLabel: string
  notice?: string
  /** A short first line for long diagnostics; notice keeps the full text. */
  noticeSummary?: string
  noticeTone?: 'success' | 'error'
  upgradeAllLabel?: string
  upgradeAllBusyLabel?: string
  upgradeReadyCount: number
  enableBusyLabel: string
}

/** Distinct blocking findings, counted by the group a user resolves them in. */
export function safeModeBlockingGroupCount(issues: readonly ProfileCompatibilityIssue[]): number {
  return new Set(
    issues
      .filter((issue) => issue.severity === 'blocking')
      .map((issue) => issue.groupId ?? `${issue.resolution}:${issue.target}`)
  ).size
}

/**
 * The question asked before leaving Safe Mode with blocking findings left;
 * shared by the manager's restart button and the sidebar's exit button.
 */
export function safeModeExitConfirmation(blockingGroups: number, locale: SafeModeLocale): string | undefined {
  if (blockingGroups <= 0) return undefined
  return locale === 'zh'
    ? `仍有 ${blockingGroups} 组阻断问题。退出后会重新启用第三方插件，可能再次启动失败。仍然退出安全模式吗？`
    : `${blockingGroups} blocking group${blockingGroups === 1 ? '' : 's'} remain. Third-party plugins will be enabled again and startup may fail. Exit Safe Mode anyway?`
}

export function shouldStartInSafeMode(argv: readonly string[]): boolean {
  return argv.includes('--safe-mode')
}

/** Arguments for a new process that starts in Safe Mode and keeps the current launch flags. */
export function relaunchArguments(argv: readonly string[]): string[] {
  return [...argv.slice(1).filter(arg => arg !== '--safe-mode'), '--safe-mode']
}

/** Arguments for leaving Safe Mode. The current launch flags stay; `--safe-mode` does not. */
export function normalRelaunchArguments(argv: readonly string[]): string[] {
  return argv.slice(1).filter(arg => arg !== '--safe-mode')
}

function summarizeLongNotice(notice: string | undefined, locale: SafeModeLocale): string | undefined {
  if (notice === undefined || notice.length <= 220) return undefined
  const sentencePattern = locale === 'zh' ? /^(.+?[。！？])/s : /^(.+?[.!?])(?=\s|$)/s
  const firstSentence = notice.match(sentencePattern)?.[1]?.trim()
  if (firstSentence && firstSentence.length <= 160) return firstSentence
  return locale === 'zh' ? '有更多详细信息可查看。' : 'More details are available.'
}

export function buildSafeModeViewModel(options: {
  locale: SafeModeLocale
  productName?: string
  plugins: readonly string[]
  profileMaintenance?: SafeModeProfileMaintenance
  disabledPlugins?: readonly string[]
  suspectedPlugins?: readonly string[]
  issues?: readonly ProfileCompatibilityIssue[]
  healthReports?: readonly PluginHealthReport[]
  /** The market check is still running; its result arrives as a page update. */
  healthPending?: boolean
  backups?: readonly {
    removalId: string
    pluginName: string
    backupDirectory: string
    disabledAt: string
    bootVerifiedAt?: string
    restoreStartedAt?: string
    restoreFailure?: string
    restoredAt?: string
    generationIds?: readonly string[]
    status?: 'backup-pending' | 'disabled' | 'cleanup-pending' | 'removed'
    integrity?: 'verified' | 'legacy-unverified' | 'incomplete'
    integrityDetail?: string
    canRestore?: boolean
  }[]
  recoveryLocked?: boolean
  backupRestoreLocked?: boolean
  allowedRestoreId?: string
  notice?: string
  noticeTone?: 'success' | 'error'
}): SafeModeViewModel {
  const issues = (options.issues ?? []).map((issue): SafeModeIssueViewModel => {
    const zh = options.locale === 'zh'
    const kindLabel = issue.kind === 'unverified-module-reference'
      ? zh ? '兼容性待确认' : 'Compatibility unverified'
      : zh
      ? issue.kind === 'core-version-mismatch'
        ? '核心版本冲突'
        : issue.kind === 'missing-client-module'
          ? '插件版本不兼容'
          : 'Workspace 依赖污染'
      : issue.kind === 'core-version-mismatch'
        ? 'Core version conflict'
        : issue.kind === 'missing-client-module'
          ? 'Incompatible plugin'
          : 'Workspace dependency conflict'
    const actionLabel = issue.resolution === 'inspect-only'
      ? zh ? '仅提示；运行正常时无需处理' : 'Informational; no action needed if working'
      : zh
      ? issue.resolution === 'disable-plugin'
        ? '暂停插件（保留数据）'
        : issue.resolution === 'quarantine-workspace'
          ? '隔离 Workspace（可恢复）'
          : '重建冲突依赖'
      : issue.resolution === 'disable-plugin'
        ? 'Disable plugin (keep data)'
        : issue.resolution === 'quarantine-workspace'
          ? 'Quarantine workspace (recoverable)'
          : 'Rebuild conflicting dependencies'
    const versionLabel = issue.installedVersion
      ? zh
        ? `当前 ${issue.installedVersion}${issue.expectedVersion ? ` · 需要 ${issue.expectedVersion}` : ''}`
        : `Installed ${issue.installedVersion}${issue.expectedVersion ? ` · expected ${issue.expectedVersion}` : ''}`
      : undefined
    return {
      ...issue,
      kindLabel,
      severityLabel: zh ? (issue.severity === 'blocking' ? '阻断' : '警告') : issue.severity,
      actionLabel,
      versionLabel
    }
  })
  const pluginIssues = issues.filter((issue) => issue.resolution === 'disable-plugin')
  const incompatiblePlugins = new Set(pluginIssues.map((issue) => issue.target))
  const suspectedPlugins = new Set(options.suspectedPlugins ?? [])
  const disabledPlugins = new Set(options.disabledPlugins ?? [])
  const plugins = [...new Set([
    ...options.plugins,
    ...incompatiblePlugins,
    ...suspectedPlugins
  ])].sort((left, right) => Number(suspectedPlugins.has(right)) - Number(suspectedPlugins.has(left)))
  const healthReportByPlugin = new Map(
    (options.healthReports ?? []).map((report) => [report.packageName, report])
  )
  const pluginItems = plugins.map((name): SafeModePluginViewModel => {
    const incompatible = incompatiblePlugins.has(name)
    const suspected = suspectedPlugins.has(name)
    const disabled = disabledPlugins.has(name)
    const report = healthReportByPlugin.get(name)
    const labels = [
      ...(disabled ? [options.locale === 'zh' ? '已停用' : 'disabled'] : []),
      ...(suspected
        ? [options.locale === 'zh' ? '本次启动日志推断' : 'inferred from this startup log']
        : []),
      ...(incompatible
        ? [options.locale === 'zh' ? '版本不兼容' : 'version incompatible']
        : [])
    ]
    if (report?.healthLabel) {
      labels.push(report.healthLabel)
    } else if (options.healthPending && !disabled) {
      labels.push(options.locale === 'zh' ? '正在检查更新…' : 'checking for updates…')
    }
    const statusTone = incompatible
      ? 'danger'
      : suspected
        ? 'warning'
        : report?.upgradeReady
          ? 'success'
          : undefined
    const upgradeButtonLabel = report?.upgradeReady && report.upgradeVersion
      ? options.locale === 'zh'
        ? `升级至 v${report.upgradeVersion}`
        : `Upgrade to v${report.upgradeVersion}`
      : undefined

    return {
      name,
      ...(name === COMPUTER_USE_SWITCH ? { displayName: options.locale === 'zh' ? '自动电脑操作' : 'Computer Use' } : {}),
      statusLabel: labels.length > 0
        ? options.locale === 'zh'
          ? `（${labels.join('，')}）`
          : `(${labels.join(', ')})`
        : undefined,
      statusTone,
      actionLabel: disabled
        ? options.locale === 'zh' ? '已停用，退出安全模式后也不会加载' : 'Stays off after you exit Safe Mode'
        : options.locale === 'zh' ? '停用插件（不删除）' : 'Disable plugin (nothing is deleted)',
      incompatible,
      suspected,
      disabled,
      ...(disabled ? { enableButtonLabel: options.locale === 'zh' ? '重新启用' : 'Re-enable' } : {}),
      ...(report?.healthStatus !== undefined ? { healthStatus: report.healthStatus } : {}),
      ...(report?.healthLabel !== undefined ? { healthLabel: report.healthLabel } : {}),
      ...(report?.installedVersion !== undefined ? { installedVersion: report.installedVersion } : {}),
      ...(report?.latestVersion !== undefined ? { latestVersion: report.latestVersion } : {}),
      ...(report?.upgradeReady !== undefined ? { upgradeReady: report.upgradeReady } : {}),
      ...(report?.upgradeVersion !== undefined ? { upgradeVersion: report.upgradeVersion } : {}),
      ...(upgradeButtonLabel !== undefined ? { upgradeButtonLabel } : {})
    }
  })
  const upgradeReadyCount = pluginItems.filter((item) => item.upgradeReady).length
  const groups = new Map<string, SafeModeIssueViewModel[]>()
  for (const issue of issues.filter((issue) => issue.resolution !== 'disable-plugin')) {
    const id = issue.groupId ?? `${issue.resolution}:${issue.target}`
    const grouped = groups.get(id) ?? []
    grouped.push(issue)
    groups.set(id, grouped)
  }
  const issueGroups = [...groups.entries()].map(([id, grouped]): SafeModeIssueGroupViewModel => {
    const first = grouped[0]!
    const zh = options.locale === 'zh'
    const groupKind = first.groupKind ?? (
      first.resolution === 'disable-plugin'
        ? 'plugin'
        : first.resolution === 'quarantine-workspace'
          ? 'workspace'
          : 'profile'
    )
    const name = groupKind === 'profile'
      ? 'Profile'
      : first.groupName ?? first.packageName
    const actionLabel = [...new Set(grouped.map((issue) => issue.actionLabel))].join(zh ? '；' : '; ')
    return {
      id,
      name,
      kindLabel: zh
        ? groupKind === 'plugin' ? '根插件' : groupKind === 'workspace' ? 'Workspace' : 'Profile'
        : groupKind === 'plugin' ? 'Root plugin' : groupKind === 'workspace' ? 'Workspace' : 'Profile',
      severityLabel: grouped.some((issue) => issue.severity === 'blocking')
        ? zh ? '阻断' : 'blocking'
        : zh ? '警告' : 'warning',
      actionLabel,
      countLabel: zh ? `包含 ${grouped.length} 项检测结果` : `${grouped.length} finding${grouped.length === 1 ? '' : 's'}`,
      detailLabel: zh ? `查看 ${grouped.length} 项详情` : `View ${grouped.length} detail${grouped.length === 1 ? '' : 's'}`,
      issueIds: grouped.filter((issue) => issue.resolution !== 'inspect-only').map((issue) => issue.id),
      issues: grouped
    }
  })
  const blockingGroups = safeModeBlockingGroupCount(issues)
  const backupItems = (options.backups ?? []).map((backup): SafeModeBackupViewModel => {
    const zh = options.locale === 'zh'
    const cleanupReady = backup.bootVerifiedAt !== undefined && backup.restoreStartedAt === undefined
    const generationCount = backup.generationIds?.length ?? 0
    const incomplete = backup.integrity === 'incomplete'
    const restoreLocked = options.backupRestoreLocked ?? options.recoveryLocked
    const restoreReady = backup.canRestore === true && (
      restoreLocked !== true || options.allowedRestoreId === backup.removalId
    )
    const statusLabel = incomplete
      ? zh
        ? `备份校验失败：${backup.integrityDetail ?? '内容不完整'}。已禁止自动恢复。`
        : `Backup verification failed: ${backup.integrityDetail ?? 'content is incomplete'}. Automatic restore is blocked.`
      : backup.restoreStartedAt !== undefined
        ? zh
          ? `上次恢复未完成，正常 Profile 已锁定。请重试恢复；备份仍保留。${backup.restoreFailure ? ` ${backup.restoreFailure}` : ''}`
          : `The previous restore is incomplete and the normal Profile is locked. Retry restore; the backup is still kept.${backup.restoreFailure ? ` ${backup.restoreFailure}` : ''}`
      : backup.integrity === 'legacy-unverified'
        ? zh
          ? '这是旧版保留的备份，没有内容校验清单；恢复前请先检查目录。'
          : 'This backup was kept by an older version and has no checksum inventory; inspect it before restoring.'
      : backup.status !== undefined && backup.status !== 'removed'
        ? zh
          ? `卸载尚未完成（${backup.status}）；恢复材料继续保留。`
          : `Removal is incomplete (${backup.status}); recovery material is still kept.`
        : backup.restoredAt !== undefined
          ? zh
            ? `已于 ${backup.restoredAt} 恢复；备份仍会保留，直到你明确删除。`
            : `Restored ${backup.restoredAt}; the backup remains until you explicitly delete it.`
          : cleanupReady
            ? zh ? '已通过正常启动验证；仍会保留，直到你确认删除' : 'Boot verified; kept until you confirm deletion'
            : zh ? '尚未通过正常启动验证，禁止删除' : 'Not boot verified; deletion is blocked'
    return {
      removalId: backup.removalId,
      pluginName: backup.pluginName,
      backupDirectory: backup.backupDirectory,
      disabledAtLabel: zh ? `卸载于 ${backup.disabledAt}` : `Removed ${backup.disabledAt}`,
      ...(generationCount === 0
        ? {}
        : {
            generationLabel: zh
              ? `包含 ${generationCount} 个 generation 备份`
              : `${generationCount} generation backup${generationCount === 1 ? '' : 's'}`
          }),
      cleanupReady: cleanupReady &&
        (backup.status ?? 'removed') === 'removed' &&
        options.recoveryLocked !== true,
      restoreReady,
      statusLabel,
      openLabel: zh ? '打开备份' : 'Open backup',
      restoreLabel: zh ? '恢复插件…' : 'Restore plugin…',
      deleteLabel: zh ? '永久删除…' : 'Delete permanently…',
      deleteConfirm: zh
        ? `永久删除 ${backup.pluginName} 的这份恢复备份？此操作不可撤销。`
        : `Permanently delete this recovery backup for ${backup.pluginName}? This cannot be undone.`
    }
  })

  if (options.locale === 'zh') {
    return {
      locale: 'zh',
      profileMaintenance: options.profileMaintenance,
      brand: options.productName ?? 'DSH Desktop',
      badge: '安全模式',
      heading: '',
      summary: '当前处于安全模式，尚未恢复正常启动。可能由插件导致，可在此停用后重启验证；插件和数据都会保留。',
      plugins,
      pluginItems,
      issueGroups,
      backupItems,
      backupHeading: '插件恢复备份',
      backupSummary: options.recoveryLocked
        ? options.allowedRestoreId !== undefined
          ? '正常 Profile 已锁定；只允许重试对应的插件备份恢复。备份不能删除。'
          : '恢复事务尚未完成。恢复材料已锁定，只允许查看，不能修复、卸载或删除，也不能恢复。'
        : '备份不会按启动次数自动删除。你可以打开目录检查；只有正常模式稳定启动后，才允许逐份永久清理。',
      recoveryLocked: options.recoveryLocked === true,
      recoveryOpenLabel: '打开恢复材料目录',
      emptyMessage: '当前 Profile 中没有第三方插件。',
      selectionHint: '选择要停用的插件',
      safetyNote: '停用不会删除任何内容：插件、工作区、会话和模型配置都会保留，可在这里或插件市场中重新启用。',
      applyLabel: '停用所选插件',
      applyBusyLabel: '正在停用…',
      selectAllLabel: '全选',
      agentLabel: '关闭',
      agentBusyLabel: '正在关闭…',
      restartLabel: '重启并验证',
      restartBusyLabel: '正在重启…',
      restartConfirm: safeModeExitConfirmation(blockingGroups, 'zh'),
      quitLabel: `退出 ${options.productName ?? 'DSH Desktop'}`,
      notice: options.notice,
      noticeSummary: summarizeLongNotice(options.notice, 'zh'),
      noticeTone: options.noticeTone,
      upgradeAllLabel: upgradeReadyCount > 0
        ? `一键升级 ${upgradeReadyCount} 个有更新的插件`
        : undefined,
      upgradeAllBusyLabel: '正在批量升级…',
      upgradeReadyCount,
      enableBusyLabel: '正在启用…'
    }
  }

  return {
    locale: 'en',
    profileMaintenance: options.profileMaintenance,
    brand: options.productName ?? 'DSH Desktop',
    badge: 'Safe Mode',
    heading: '',
    summary: 'You are in Safe Mode; normal startup has not recovered. A plugin may be responsible. Disable it here, then restart to verify; plugin files and data are kept.',
    plugins,
    pluginItems,
    issueGroups,
    backupItems,
    backupHeading: 'Plugin recovery backups',
    backupSummary: options.recoveryLocked
      ? options.allowedRestoreId !== undefined
        ? 'The normal Profile is locked; only the matching plugin-backup restore retry is allowed. Backups cannot be deleted.'
        : 'A recovery transaction is incomplete. Recovery material is inspection-only; repair, removal, restore, and deletion are blocked.'
      : 'Backups are never deleted by launch count. Inspect them first; permanent per-backup cleanup is enabled only after a stable normal boot.',
    recoveryLocked: options.recoveryLocked === true,
    recoveryOpenLabel: 'Open recovery material folder',
    emptyMessage: 'There are no third-party plugins in this profile.',
    selectionHint: 'Select plugins to disable',
    safetyNote: 'Disabling deletes nothing: plugins, workspaces, sessions, and model settings are kept, and you can re-enable them here or in the plugin market.',
    applyLabel: 'Disable selected plugins',
    applyBusyLabel: 'Disabling…',
    selectAllLabel: 'Select all',
    agentLabel: 'Close',
    agentBusyLabel: 'Closing…',
    restartLabel: 'Restart and verify',
    restartBusyLabel: 'Restarting…',
    restartConfirm: safeModeExitConfirmation(blockingGroups, 'en'),
    quitLabel: `Quit ${options.productName ?? 'DSH Desktop'}`,
    notice: options.notice,
    noticeSummary: summarizeLongNotice(options.notice, 'en'),
    noticeTone: options.noticeTone,
    upgradeAllLabel: upgradeReadyCount > 0
      ? `Upgrade ${upgradeReadyCount} plugin${upgradeReadyCount === 1 ? '' : 's'} with updates`
      : undefined,
    upgradeAllBusyLabel: 'Upgrading plugins…',
    upgradeReadyCount,
    enableBusyLabel: 'Enabling…'
  }
}
