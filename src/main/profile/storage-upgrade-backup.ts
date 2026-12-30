import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Harness 0.4 rewrites these storage files to version 3 on first start, and
 * 0.3 refuses a version 3 file. Keeping the pre-upgrade bytes lets a user who
 * reinstalls the previous release restore them by hand.
 */
const UPGRADED_STORES = [
  { file: 'workspace.json', readableVersion: 2 },
  { file: 'schedule.json', readableVersion: 2 }
] as const

export const STORAGE_BACKUP_SUFFIX = '.pre-0.4.1-backup'

export interface StorageBackupResult {
  /** Files copied by this call. */
  readonly backedUp: readonly string[]
  /** Files whose backup already existed from an earlier launch. */
  readonly kept: readonly string[]
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

function storedVersion(value: unknown): number | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as { version?: unknown; unit?: unknown }
  if (typeof record.version === 'number') return record.version
  if (record.unit !== null && typeof record.unit === 'object' && !Array.isArray(record.unit)) {
    const version = (record.unit as { version?: unknown }).version
    if (typeof version === 'number') return version
  }
  return undefined
}

/**
 * Only a file already written in the new format is skipped. A damaged or
 * unversioned file is copied as-is and left to upstream recovery, which keeps
 * the previous bytes available either way. Harness 0.4 stores the stamp on
 * `unit.version`; older fixtures may still put `version` at the top level.
 */
function needsBackup(bytes: Buffer, readableVersion: number): boolean {
  let value: unknown
  try {
    value = JSON.parse(bytes.toString('utf8'))
  } catch {
    return true
  }
  const version = storedVersion(value)
  return version === undefined || version <= readableVersion
}

/**
 * Copy each storage file the previous release can still read before the Host
 * upgrades it. An existing backup is never replaced, so a second launch after
 * the upgrade cannot overwrite the only readable copy. A failed copy throws:
 * starting anyway would upgrade data that no longer has a way back.
 */
export async function backupStorageBeforeUpgrade(dshHome: string, note: (line: string) => void): Promise<StorageBackupResult> {
  const storages = join(dshHome, 'storages')
  const backedUp: string[] = []
  const kept: string[] = []
  for (const { file, readableVersion } of UPGRADED_STORES) {
    const source = join(storages, file)
    let bytes: Buffer
    try {
      bytes = await readFile(source)
    } catch (error) {
      if (isNotFound(error)) continue
      throw new Error(`无法读取 ${source}，已停止启动以免升级后无法回退：${error instanceof Error ? error.message : String(error)}`)
    }
    if (!needsBackup(bytes, readableVersion)) continue
    const backup = `${source}${STORAGE_BACKUP_SUFFIX}`
    await mkdir(storages, { recursive: true })
    const existing = await lstat(backup).catch((error: unknown) => {
      if (isNotFound(error)) return undefined
      throw error
    })
    if (existing) {
      if (!existing.isFile()) {
        throw new Error(`无法备份 ${source}，已停止启动以免升级后无法回退：备份路径不是普通文件`)
      }
      kept.push(file)
      continue
    }
    try {
      await copyFile(source, backup, constants.COPYFILE_EXCL)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        kept.push(file)
        continue
      }
      await rm(backup, { force: true }).catch(() => undefined)
      throw new Error(`无法备份 ${source}，已停止启动以免升级后无法回退：${error instanceof Error ? error.message : String(error)}`)
    }
    backedUp.push(file)
    note(`[desktop] backed up storages/${file} before the Harness 0.4 storage upgrade`)
  }
  return { backedUp, kept }
}
