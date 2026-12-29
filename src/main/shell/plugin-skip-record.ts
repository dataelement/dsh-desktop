import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { PluginActivation } from '../../shared/plugin-startup-failure'
import { profilePackageJsonPath } from '../recovery/plugin-recovery'

export interface PluginSkipRecord {
  packageName?: string
  pluginVersion?: string
  dshVersion?: string
  entryId?: string
  reason?: 'crash' | 'hang' | 'retry'
  hangCount?: number
  thisLaunch?: boolean
}

const FILE_NAME = 'desktop-plugin-skips.json'

// The single Desktop main process owns the file. Queue the read as well as
// the replace, including startup pruning, and never poison later operations.
let pending = Promise.resolve()
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const task = pending.then(operation)
  pending = task.then(() => undefined, () => undefined)
  return task
}

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

async function replaceRecords(path: string, records: readonly unknown[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  // POSIX rename could otherwise overwrite an explicitly read-only file.
  try {
    await access(path, constants.W_OK)
  } catch (error) {
    if (!missing(error)) throw error
  }
  const temp = `${path}.${randomUUID()}.tmp`
  const file = await open(temp, 'wx', 0o600)
  try {
    try {
      await file.writeFile(JSON.stringify(records, undefined, 2) + '\n')
    } finally {
      await file.close()
    }
    await rename(temp, path)
  } catch (error) {
    await unlink(temp).catch((cleanup: unknown) => { if (!missing(cleanup)) console.error(cleanup) })
    throw error
  }
}

interface SkipFile {
  records: PluginSkipRecord[]
  opaque: unknown[]
}

async function loadRecords(path: string): Promise<SkipFile> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (missing(error)) return { records: [], opaque: [] }
    throw error
  }
  // Do not log raw JSON or replace a partially damaged file with a subset.
  const corrupt = new Error(`Invalid plugin recovery records; preserving ${path}`)
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw corrupt }
  if (!Array.isArray(parsed)) throw corrupt
  // Newer releases can add reason values. Keep unknown rows out of the
  // runtime and all name-based mutations, but round-trip them on every write.
  const records: PluginSkipRecord[] = []
  const opaque: unknown[] = []
  for (const item of parsed) {
    const record = readRecord(item)
    if (record === undefined) opaque.push(item)
    else records.push(record)
  }
  if (opaque.length) console.warn(`Desktop: preserving ${opaque.length} unrecognized plugin skip record(s)`)
  return { records, opaque }
}

// Only read-only snapshots may degrade to empty. Updates must fail closed.
async function snapshot(path: string): Promise<SkipFile> {
  try { return await loadRecords(path) } catch (error) {
    console.error(error)
    return { records: [], opaque: [] }
  }
}

function readRecord(value: unknown): PluginSkipRecord | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  if (typeof row.packageName !== 'string' || row.packageName.length === 0) return undefined
  for (const field of ['pluginVersion', 'dshVersion']) {
    if (typeof row[field] !== 'string' || row[field].length === 0) return undefined
  }
  if ('entryId' in row && (typeof row.entryId !== 'string' || !row.entryId)) return undefined
  if (row.reason !== 'crash' && row.reason !== 'hang' && row.reason !== 'retry') return undefined
  if ('hangCount' in row && (typeof row.hangCount !== 'number' || !Number.isSafeInteger(row.hangCount) || row.hangCount < 0)) return undefined
  if ('thisLaunch' in row && typeof row.thisLaunch !== 'boolean') return undefined
  // Keep unknown fields from newer versions across unrelated mutations.
  return row as PluginSkipRecord
}

export function readPluginSkipRecords(dshHome: string): Promise<PluginSkipRecord[]> {
  return serial(async () => (await snapshot(join(dshHome, FILE_NAME))).records)
}

function updateSkips(dshHome: string, update: (records: PluginSkipRecord[]) => PluginSkipRecord[]): Promise<void> {
  return serial(async () => {
    const path = join(dshHome, FILE_NAME)
    const { records, opaque } = await loadRecords(path)
    const next = update(records)
    if (next.length === records.length && next.every((record, i) => record === records[i])) return
    await replaceRecords(path, [...next, ...opaque])
  })
}

export async function activePluginSkips(
  dshHome: string,
  versions: ReadonlyMap<string, string>,
  dshVersion: string,
  profile?: string
): Promise<PluginSkipRecord[]> {
  return serial(async () => {
    const path = join(dshHome, FILE_NAME)
    const { records, opaque } = await snapshot(path)
    // The switchable list omits disabled bundles and versions can be temporarily
    // unavailable. Absence from that list is not proof of an uninstall.
    let dependencies: Set<string> | undefined
    if (profile !== undefined && records.some(r => r.packageName && !versions.has(r.packageName))) {
      try {
        const manifest: unknown = JSON.parse(await readFile(profilePackageJsonPath(dshHome, profile), 'utf8'))
        if (manifest && typeof manifest === 'object' && !Array.isArray(manifest)) {
          const deps = 'dependencies' in manifest ? manifest.dependencies : {}
          if (deps && typeof deps === 'object' && !Array.isArray(deps)) dependencies = new Set(Object.keys(deps))
        }
      } catch (error) {
        // Preserve the records until a valid Profile snapshot is available.
        console.error('Could not verify plugin removal; keeping skip records', error instanceof Error ? error.name : 'unknown')
      }
    }
    const kept = records.filter(record => {
      if (!record.packageName || !record.pluginVersion || record.dshVersion !== dshVersion) return false
      const version = versions.get(record.packageName)
      if (version !== undefined) return version === record.pluginVersion
      return profile !== undefined && (dependencies === undefined || dependencies.has(record.packageName))
    })
    if (kept.length !== records.length) {
      // Outdated records can stay on disk; startup still uses the in-memory skip list.
      await tryPluginSkipWrite(() => replaceRecords(path, [...kept, ...opaque]))
    }
    return kept.filter(record => record.packageName !== undefined && versions.has(record.packageName) &&
      (record.reason === 'crash' || (record.reason === 'hang' && (record.hangCount ?? 0) >= 2)))
  })
}

export function skipEnvironment(records: readonly PluginSkipRecord[], manual?: ReadonlyMap<string, ReadonlySet<string>>): string {
  // Ignore legacy wholePackage hints. Only App Boot knows whether the current
  // bundle actually disables a required entry and needs a wider skip.
  return JSON.stringify(records.map(record => ({
    packageName: record.packageName,
    ...(record.packageName && record.entryId && manual?.get(record.packageName)?.has(record.entryId) ? { isolationOnly: true } : {}),
    ...(record.entryId === undefined || record.reason === 'crash' ? {} : { entryId: record.entryId }),
    ...(record.thisLaunch === true ? { thisLaunch: true } : {})
  })))
}

export async function tryPluginSkipWrite(write: () => Promise<unknown>): Promise<boolean> {
  try {
    await write()
    return true
  } catch (error) {
    // Skip records are advisory. A full disk or unwritable home must not fail startup.
    console.error(error)
    return false
  }
}

export async function rememberPluginSkip(
  dshHome: string,
  next: PluginSkipRecord
): Promise<void> {
  if (next.packageName === undefined) return
  await updateSkips(dshHome, records => records.filter(record =>
    record.packageName !== next.packageName || record.entryId !== next.entryId
  ).concat(next))
}

export async function notePluginHang(
  dshHome: string,
  packageName: string,
  pluginVersion: string,
  dshVersion: string,
  entryId?: string
): Promise<PluginSkipRecord> {
  const next: PluginSkipRecord = {
    packageName,
    pluginVersion,
    dshVersion,
    reason: 'hang',
    ...(entryId === undefined ? {} : { entryId })
  }
  await updateSkips(dshHome, records => {
    const matches = (record: PluginSkipRecord) => record.packageName === packageName && record.entryId === entryId
    const existing = records.find(matches)
    const sameVersion = existing?.pluginVersion === pluginVersion && existing.dshVersion === dshVersion
    const previous = sameVersion && existing.reason === 'hang' ? existing.hangCount ?? 0 : 0
    next.hangCount = sameVersion && existing.reason === 'retry' ? 2 : previous + 1
    return records.filter(record => !matches(record)).concat(next)
  })
  return next
}

// Absence from a failure snapshot can mean disabled, removed or rolling back.
// Only an ACTIVE instance in this exact version clears a timeout or retry.
export function clearActivatedSkips(dshHome: string, dshVersion: string, active: readonly PluginActivation[]): Promise<void> {
  return updateSkips(dshHome, records => records.filter(record =>
    record.reason === 'crash' || record.dshVersion !== dshVersion || !active.some(row =>
      row.packageName === record.packageName && row.pluginVersion === record.pluginVersion &&
      (record.entryId === row.entryId || (record.reason === 'retry' && record.entryId === undefined))
    )
  ))
}

export function forgetUninstalledPlugin(dshHome: string, name: string): Promise<void> {
  return updateSkips(dshHome, records => records.filter(record => record.packageName !== name))
}

// Replacing a skip and recording its retry must be a single write. The old
// name-only retry file is deliberately ignored: its version and row are unknown.
export function rememberRetriedPlugin(
  dshHome: string, packageName: string, pluginVersion: string, dshVersion: string, entryId?: string
): Promise<void> {
  return rememberPluginSkip(dshHome, { packageName, pluginVersion, dshVersion, entryId, reason: 'retry' })
}
