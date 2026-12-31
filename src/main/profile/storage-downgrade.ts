import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { writeTextAtomically } from './persona-prefix-migration'
import { STORAGE_BACKUP_SUFFIX, storedStorageVersion } from './storage-upgrade-backup'

/** First desktop release whose Harness writes workspace storage version 3. */
export const STORAGE_V3_DESKTOP_VERSION = '0.18.0'
export const STORAGE_DOWNGRADE_SUFFIX = '.pre-downgrade'
export const STORAGE_DOWNGRADE_UNAVAILABLE = 'storage-downgrade-unavailable'

const PROFILE_PATCH_BACKUP_SUFFIX = '.pre-0.4.1-backup'
/** 0.17 does not set DSH_DESKTOP_PROFILE, so it still reads profiles/web. */
const LEGACY_PROFILE_PATCH = ['profiles', 'web', 'cordis.patch.yml'] as const
const DOWNGRADE_FILES = [
  ['storages', 'workspace.json'],
  ['storages', 'schedule.json'],
  LEGACY_PROFILE_PATCH
] as const
const PENDING_MARKER = ['storages', '.pre-downgrade-pending.json'] as const
const LEGACY_STORAGE_VERSION = 2
const TOOL_CUA = '@deepseek-ai/dsh-tool-cua'

export interface StorageDowngradeInspection {
  readonly compatible: boolean
  readonly reason?: string
}

interface JsonRecord {
  [key: string]: unknown
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function digest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function pendingMarker(dshHome: string): string {
  return join(dshHome, ...PENDING_MARKER)
}

function downgradePaths(dshHome: string): string[] {
  return DOWNGRADE_FILES.map(parts => join(dshHome, ...parts))
}

function relativeDowngradePath(dshHome: string, path: string): string {
  return relative(dshHome, path)
}

function versionCore(value: string): number[] {
  return value.trim().split('-')[0]?.split('.').map(part => {
    const parsed = Number.parseInt(part, 10)
    return Number.isFinite(parsed) ? parsed : 0
  }) ?? []
}

export function targetNeedsLegacyStorage(targetVersion: string): boolean {
  const left = versionCore(targetVersion)
  const right = versionCore(STORAGE_V3_DESKTOP_VERSION)
  for (let index = 0; index < 3; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0)
    if (diff !== 0) return diff < 0
  }
  return false
}

async function readOptional(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path)
  } catch (error) {
    if (isNotFound(error)) return undefined
    throw error
  }
}

function workspacePathFromEnvironment(environments: unknown, environmentId: unknown): string | undefined {
  if (typeof environmentId !== 'string' || !isRecord(environments)) return undefined
  const environment = environments[environmentId]
  if (!isRecord(environment) || !Array.isArray(environment.resources)) return undefined
  const first = environment.resources[0]
  if (!isRecord(first) || typeof first.path !== 'string' || first.path.length === 0) return undefined
  return first.path
}

export function downgradeWorkspaceDocument(value: unknown): JsonRecord {
  if (!isRecord(value) || !isRecord(value.unit) || !isRecord(value.tables) || !isRecord(value.tables.workspaces)) {
    throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
  }
  const workspaces: JsonRecord = {}
  for (const [workspaceId, record] of Object.entries(value.tables.workspaces)) {
    if (!isRecord(record) || typeof record.title !== 'string' || !Array.isArray(record.sessionIds)
      || typeof record.createdAt !== 'string' || typeof record.updatedAt !== 'string') {
      throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
    }
    const path = typeof record.path === 'string' && record.path.length > 0
      ? record.path
      : workspacePathFromEnvironment(value.tables.environments, record.defaultEnvironmentId)
    if (path === undefined) throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
    workspaces[workspaceId] = {
      path,
      title: record.title,
      sessionIds: record.sessionIds,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt
    }
  }
  return {
    unit: { name: 'workspace', version: LEGACY_STORAGE_VERSION },
    global: value.global ?? null,
    tables: { workspaces }
  }
}

function workspacePaths(value: unknown): Map<string, string> {
  const paths = new Map<string, string>()
  if (!isRecord(value) || !isRecord(value.tables) || !isRecord(value.tables.workspaces)) return paths
  for (const [workspaceId, record] of Object.entries(value.tables.workspaces)) {
    if (!isRecord(record)) continue
    const path = typeof record.path === 'string' && record.path.length > 0
      ? record.path
      : workspacePathFromEnvironment(value.tables.environments, record.defaultEnvironmentId)
    if (path !== undefined) paths.set(workspaceId, path)
  }
  return paths
}

function downgradeScheduleTarget(target: unknown, paths: Map<string, string>): unknown {
  if (!isRecord(target) || !isRecord(target.create) || !isRecord(target.create.destination)) return target
  const destination = target.create.destination
  const create: JsonRecord = {}
  if (typeof target.create.agentPreset === 'string') create.agentPreset = target.create.agentPreset
  if (destination.kind === 'directory' && typeof destination.cwd === 'string') create.cwd = destination.cwd
  else if (destination.kind === 'workspace' && typeof destination.workspaceId === 'string') {
    const path = paths.get(destination.workspaceId)
    if (path === undefined) throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
    create.cwd = path
  } else if (destination.kind !== 'default') {
    throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
  }
  return { ...target, create }
}

export function downgradeScheduleDocument(value: unknown, workspaces: unknown): JsonRecord {
  if (!isRecord(value) || !isRecord(value.unit) || !isRecord(value.tables) || !isRecord(value.tables.tasks)) {
    throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
  }
  const paths = workspacePaths(workspaces)
  const tasks: JsonRecord = {}
  for (const [taskId, task] of Object.entries(value.tables.tasks)) {
    if (!isRecord(task)) throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
    tasks[taskId] = { ...task, target: downgradeScheduleTarget(task.target, paths) }
  }
  return {
    unit: { name: 'schedule', version: LEGACY_STORAGE_VERSION },
    global: value.global ?? null,
    tables: { tasks }
  }
}

function legacyWorkspaceReadable(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.tables) || !isRecord(value.tables.workspaces) || !isRecord(value.global)) {
    return false
  }
  const version = storedStorageVersion(value)
  if (version === undefined || version > LEGACY_STORAGE_VERSION) return false
  if (typeof value.global.initialized !== 'boolean' || !Array.isArray(value.global.workspaceIds)) return false
  for (const record of Object.values(value.tables.workspaces)) {
    if (!isRecord(record) || typeof record.path !== 'string' || typeof record.title !== 'string'
      || !Array.isArray(record.sessionIds) || typeof record.createdAt !== 'string' || typeof record.updatedAt !== 'string') {
      return false
    }
    if (record.sessionIds.some(sessionId => typeof sessionId !== 'string')) return false
  }
  return true
}

function legacyScheduleCreateReadable(create: unknown): boolean {
  if (create === undefined) return true
  if (!isRecord(create) || 'destination' in create) return false
  for (const key of Object.keys(create)) {
    if (key !== 'cwd' && key !== 'agentPreset') return false
  }
  if (create.cwd !== undefined && (typeof create.cwd !== 'string' || create.cwd.length === 0)) return false
  if (create.agentPreset !== undefined && (typeof create.agentPreset !== 'string' || create.agentPreset.length === 0)) {
    return false
  }
  return true
}

function legacyScheduleReadable(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.tables) || !isRecord(value.tables.tasks)) return false
  const version = storedStorageVersion(value)
  if (version === undefined || version > LEGACY_STORAGE_VERSION) return false
  for (const task of Object.values(value.tables.tasks)) {
    if (!isRecord(task)) return false
    if (task.target === undefined) continue
    if (!isRecord(task.target)) return false
    if (task.target.kind === 'session') continue
    if (task.target.kind !== 'new' && task.target.kind !== 'new_once') return false
    if (!legacyScheduleCreateReadable(task.target.create)) return false
  }
  return true
}

async function readStorageValue(path: string): Promise<unknown | undefined> {
  const bytes = await readOptional(path)
  if (bytes === undefined) return undefined
  return JSON.parse(bytes.toString('utf8')) as unknown
}

async function backupReadable(path: string, readable: (value: unknown) => boolean): Promise<boolean> {
  try {
    const value = await readStorageValue(`${path}${STORAGE_BACKUP_SUFFIX}`)
    return value !== undefined && readable(value)
  } catch {
    return false
  }
}

async function inspectStorageFile(
  path: string,
  readable: (value: unknown) => boolean
): Promise<'missing' | 'ready' | 'legacy-invalid' | 'needs-downgrade'> {
  let value: unknown
  try {
    value = await readStorageValue(path)
  } catch {
    return 'legacy-invalid'
  }
  if (value === undefined) return 'missing'
  const version = storedStorageVersion(value)
  if (version !== undefined && version <= LEGACY_STORAGE_VERSION) {
    return readable(value) ? 'ready' : 'legacy-invalid'
  }
  if (await backupReadable(path, readable)) return 'ready'
  return 'needs-downgrade'
}

function legacyProfilePatch(dshHome: string): string {
  return join(dshHome, ...LEGACY_PROFILE_PATCH)
}

async function inspectProfilePatches(dshHome: string): Promise<boolean> {
  const patch = legacyProfilePatch(dshHome)
  const current = await readOptional(patch)
  if (current === undefined) return true
  const backup = await readOptional(`${patch}${PROFILE_PATCH_BACKUP_SUFFIX}`)
  const text = (backup ?? current).toString('utf8')
  return !text.includes(TOOL_CUA)
}

export async function inspectStorageDowngrade(dshHome: string, targetVersion: string): Promise<StorageDowngradeInspection> {
  if (!targetNeedsLegacyStorage(targetVersion)) return { compatible: true }
  const workspace = join(dshHome, 'storages', 'workspace.json')
  const schedule = join(dshHome, 'storages', 'schedule.json')
  try {
    const workspaceState = await inspectStorageFile(workspace, legacyWorkspaceReadable)
    if (workspaceState === 'legacy-invalid') return { compatible: false, reason: STORAGE_DOWNGRADE_UNAVAILABLE }
    if (workspaceState === 'needs-downgrade') {
      const current = await readOptional(workspace)
      if (current === undefined) return { compatible: false, reason: STORAGE_DOWNGRADE_UNAVAILABLE }
      downgradeWorkspaceDocument(JSON.parse(current.toString('utf8')) as unknown)
    }
    const scheduleState = await inspectStorageFile(schedule, legacyScheduleReadable)
    if (scheduleState === 'legacy-invalid') return { compatible: false, reason: STORAGE_DOWNGRADE_UNAVAILABLE }
    if (scheduleState === 'needs-downgrade') {
      const current = await readOptional(schedule)
      const workspaceBytes = await readOptional(workspace)
      if (current === undefined || workspaceBytes === undefined) {
        return { compatible: false, reason: STORAGE_DOWNGRADE_UNAVAILABLE }
      }
      const workspaceValue = JSON.parse(workspaceBytes.toString('utf8')) as unknown
      downgradeScheduleDocument(
        JSON.parse(current.toString('utf8')) as unknown,
        storedStorageVersion(workspaceValue) === 3 ? workspaceValue : downgradeWorkspaceDocument(workspaceValue)
      )
    }
    if (!await inspectProfilePatches(dshHome)) {
      return { compatible: false, reason: STORAGE_DOWNGRADE_UNAVAILABLE }
    }
    return { compatible: true }
  } catch {
    return { compatible: false, reason: STORAGE_DOWNGRADE_UNAVAILABLE }
  }
}

async function keepCurrentCopy(path: string): Promise<void> {
  const current = await readOptional(path)
  if (current === undefined) return
  await mkdir(dirname(path), { recursive: true })
  const snapshot = `${path}${STORAGE_DOWNGRADE_SUFFIX}`
  const existing = await lstat(snapshot).catch((error: unknown) => {
    if (isNotFound(error)) return undefined
    throw error
  })
  if (existing && !existing.isFile()) throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
  const temporary = `${snapshot}.${process.pid}.${Date.now()}.tmp`
  try {
    await writeFile(temporary, current)
    const written = await readFile(temporary)
    if (!written.equals(current)) throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
    await rename(temporary, snapshot)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
  const verified = await readFile(snapshot)
  if (!verified.equals(current)) throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
}

async function restoreBackup(path: string, readable: (value: unknown) => boolean): Promise<boolean> {
  const backup = `${path}${STORAGE_BACKUP_SUFFIX}`
  const bytes = await readOptional(backup)
  if (bytes === undefined) return false
  let value: unknown
  try {
    value = JSON.parse(bytes.toString('utf8')) as unknown
  } catch {
    return false
  }
  if (!readable(value)) return false
  await keepCurrentCopy(path)
  await writeTextAtomically(path, bytes.toString('utf8'))
  return true
}

async function writeDowngraded(path: string, value: JsonRecord): Promise<void> {
  await keepCurrentCopy(path)
  await writeTextAtomically(path, `${JSON.stringify(value)}\n`)
}

async function prepareStorageFile(
  path: string,
  readable: (value: unknown) => boolean,
  downgrade: (value: unknown) => JsonRecord
): Promise<void> {
  const bytes = await readOptional(path)
  if (bytes === undefined) return
  const value = JSON.parse(bytes.toString('utf8')) as unknown
  const version = storedStorageVersion(value)
  if (version !== undefined && version <= LEGACY_STORAGE_VERSION) {
    if (!readable(value)) throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
    return
  }
  if (await restoreBackup(path, readable)) return
  await writeDowngraded(path, downgrade(value))
}

async function restoreProfilePatch(path: string): Promise<void> {
  const backup = await readOptional(`${path}${PROFILE_PATCH_BACKUP_SUFFIX}`)
  if (backup === undefined) return
  await keepCurrentCopy(path)
  await writeTextAtomically(path, backup.toString('utf8'))
}

export async function prepareStorageDowngrade(dshHome: string, targetVersion: string): Promise<void> {
  const inspection = await inspectStorageDowngrade(dshHome, targetVersion)
  if (!inspection.compatible) throw new Error(inspection.reason ?? STORAGE_DOWNGRADE_UNAVAILABLE)
  if (!targetNeedsLegacyStorage(targetVersion)) return
  const workspace = join(dshHome, 'storages', 'workspace.json')
  const schedule = join(dshHome, 'storages', 'schedule.json')
  const workspaceBefore = await readOptional(workspace)
  try {
    await writePendingMarker(dshHome, 'preparing')
    await prepareStorageFile(workspace, legacyWorkspaceReadable, downgradeWorkspaceDocument)
    await prepareStorageFile(schedule, legacyScheduleReadable, value => downgradeScheduleDocument(
      value,
      workspaceBefore === undefined ? undefined : JSON.parse(workspaceBefore.toString('utf8')) as unknown
    ))
    await restoreProfilePatch(legacyProfilePatch(dshHome))
    await writePendingMarker(dshHome, 'prepared')
  } catch (error) {
    await undoStorageDowngrade(dshHome)
    throw error
  }
}

async function writePendingMarker(dshHome: string, state: 'preparing' | 'prepared'): Promise<void> {
  const files: Record<string, string> = {}
  if (state === 'prepared') {
    for (const path of downgradePaths(dshHome)) {
      const snapshot = await readOptional(`${path}${STORAGE_DOWNGRADE_SUFFIX}`)
      if (snapshot === undefined) continue
      const current = await readOptional(path)
      if (current === undefined) throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
      files[relativeDowngradePath(dshHome, path)] = digest(current)
    }
  }
  await mkdir(join(dshHome, 'storages'), { recursive: true })
  await writeTextAtomically(pendingMarker(dshHome), `${JSON.stringify({ version: 1, state, files })}\n`)
}

interface PendingDowngrade {
  readonly state: 'preparing' | 'prepared'
  readonly files: Record<string, string>
}

function pendingDowngrade(value: unknown): PendingDowngrade | undefined {
  if (!isRecord(value) || value.version !== 1) return undefined
  if (value.state !== 'preparing' && value.state !== 'prepared') return undefined
  if (!isRecord(value.files)) return undefined
  const files: Record<string, string> = {}
  for (const [name, hash] of Object.entries(value.files)) {
    if (typeof hash !== 'string' || hash.length === 0) return undefined
    files[name] = hash
  }
  return { state: value.state, files }
}

/**
 * A crash after prepare leaves version 2 files and version 3 copies. Restore
 * those copies when prepare did not finish, or when the prepared bytes are
 * still unchanged. If the old version already rewrote a file, keep the current
 * bytes.
 */
export async function recoverInterruptedStorageDowngrade(dshHome: string): Promise<void> {
  const markerBytes = await readOptional(pendingMarker(dshHome))
  if (markerBytes === undefined) return
  let pending: PendingDowngrade | undefined
  try {
    pending = pendingDowngrade(JSON.parse(markerBytes.toString('utf8')) as unknown)
  } catch {
    pending = undefined
  }
  if (pending === undefined) throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
  for (const path of downgradePaths(dshHome)) {
    const snapshot = await readOptional(`${path}${STORAGE_DOWNGRADE_SUFFIX}`)
    if (pending.state === 'preparing') {
      if (snapshot === undefined) continue
      await writeTextAtomically(path, snapshot.toString('utf8'))
      continue
    }
    const expected = pending.files[relativeDowngradePath(dshHome, path)]
    if (expected === undefined) continue
    const current = await readOptional(path)
    if (current !== undefined && digest(current) !== expected) continue
    if (snapshot === undefined) throw new Error(STORAGE_DOWNGRADE_UNAVAILABLE)
    await writeTextAtomically(path, snapshot.toString('utf8'))
  }
}

async function restoreSnapshot(path: string): Promise<void> {
  const snapshot = `${path}${STORAGE_DOWNGRADE_SUFFIX}`
  const bytes = await readOptional(snapshot)
  if (bytes === undefined) return
  await writeTextAtomically(path, bytes.toString('utf8'))
  await rm(snapshot, { force: true })
}

export async function undoStorageDowngrade(dshHome: string): Promise<void> {
  await restoreSnapshot(join(dshHome, 'storages', 'workspace.json'))
  await restoreSnapshot(join(dshHome, 'storages', 'schedule.json'))
  await restoreSnapshot(legacyProfilePatch(dshHome))
  await rm(pendingMarker(dshHome), { force: true })
}

async function discardSnapshot(path: string): Promise<void> {
  await rm(`${path}${STORAGE_DOWNGRADE_SUFFIX}`, { force: true })
}

/** Drop leftover copies after this version has started successfully. */
export async function discardStaleStorageDowngradeSnapshots(dshHome: string): Promise<void> {
  await discardSnapshot(join(dshHome, 'storages', 'workspace.json'))
  await discardSnapshot(join(dshHome, 'storages', 'schedule.json'))
  await discardSnapshot(legacyProfilePatch(dshHome))
  await discardSnapshot(join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml'))
  await rm(pendingMarker(dshHome), { force: true })
}
