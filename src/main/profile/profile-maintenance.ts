import { lstat, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isManagedRegistrySpec } from './profile-dependency-spec'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { discoverProfiles, type ProfileDescriptor } from './profile-discovery'
import { repairProfileCorePackages, type ProfileCoreFinding } from './profile-core-repair'
import { PROFILE_REPAIR_PENDING_FILENAME, PROFILE_USE_FILENAME } from '../../shared/profile-use'

export interface ProfileInspection extends ProfileDescriptor {
  status: 'ready' | 'needs-repair' | 'busy' | 'skipped' | 'invalid' | 'error'
  detail?: string
  conflicts: ProfileCoreFinding[]
  missingDependencies: string[]
}
export interface ProfileMaintenanceOptions {
  dshHome: string
  bundledNodeModulesPath: string
  note: (line: string) => void
  activeProfiles?: readonly string[]
}
export interface ProfileMaintenanceResult {
  name: string
  status: 'cleaned' | 'repaired' | 'skipped' | 'failed'
  removed: string[]
  detail?: string
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function code(error: unknown): unknown { return object(error) ? error.code : undefined }
function detail(error: unknown): string { return error instanceof Error ? error.message : String(error) }
async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true } catch (error) {
    if (code(error) === 'ENOENT') return false
    throw error
  }
}
function live(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch (error) { return code(error) !== 'ESRCH' }
}
async function busyReason(directory: string, leaseOwned = false): Promise<string | undefined> {
  // Legacy runtime evidence is retained, never removed merely due to age.
  if (await exists(join(directory, 'lock'))) return 'legacy-runtime-lock-present'
  if (await exists(join(directory, PROFILE_REPAIR_PENDING_FILENAME))) return 'previous-installer-completion-unknown'
  for (const name of leaseOwned ? ['package.json.lock'] : [PROFILE_USE_FILENAME + '.lock', 'package.json.lock']) {
    const path = join(directory, name)
    if (!await exists(path)) continue
    const text = await readFile(path, 'utf8')
    const pid = /^([1-9][0-9]*)\n?$/u.test(text) ? Number(text.trim()) : undefined
    if (pid === undefined || !Number.isSafeInteger(pid) || live(pid)) return 'profile-in-use: ' + name
  }
  return undefined
}
async function selectedNormal(options: ProfileMaintenanceOptions, name: string): Promise<ProfileDescriptor> {
  const profile = (await discoverProfiles(options.dshHome)).find(item => item.name === name)
  if (profile?.kind !== 'normal') throw new Error('Profile is not an owned normal Profile: ' + name)
  return profile
}
/** Same exclusion as the Host lifetime lease; do not hold package.json.lock across a CLI that acquires it. */
async function exclusively<T>(options: ProfileMaintenanceOptions, name: string, run: (profile: ProfileDescriptor) => Promise<T>): Promise<T> {
  const profile = await selectedNormal(options, name)
  if (options.activeProfiles?.includes(name)) throw new Error('Profile is active: ' + name)
  const reason = await busyReason(profile.directory)
  if (reason !== undefined) throw new Error(reason)
  return withFileLock(join(profile.directory, PROFILE_USE_FILENAME), async () => {
    const fresh = await selectedNormal(options, name)
    const busy = await busyReason(fresh.directory, true)
    if (busy !== undefined) throw new Error(busy)
    return run(fresh)
  }, { waitMs: 100 })
}
/** Protect generation initialization/projection too, including a first-launch Profile without a manifest. */
export async function prepareProfileWithLease<T>(options: ProfileMaintenanceOptions, name: string, run: () => Promise<T>): Promise<T> {
  if (!name || name.startsWith('.') || name.includes('/') || name.includes('\\') || name.includes('\0') || name === 'node_modules') throw new Error('Invalid Profile preparation target')
  const directory = join(options.dshHome, 'profiles', name)
  if (await exists(join(directory, 'package.json'))) return exclusively(options, name, async () => run())
  if (await exists(directory)) {
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Profile preparation target is not owned')
  }
  const reason = await busyReason(directory)
  if (reason !== undefined || options.activeProfiles?.includes(name)) throw new Error(reason ?? 'Profile is active: ' + name)
  await mkdir(directory, { recursive: true })
  const owned = await lstat(directory)
  if (!owned.isDirectory() || owned.isSymbolicLink()) throw new Error('Profile preparation target is not owned')
  return withFileLock(join(directory, PROFILE_USE_FILENAME), async () => {
    const fresh = await lstat(directory)
    if (!fresh.isDirectory() || fresh.isSymbolicLink()) throw new Error('Profile preparation target is not owned')
    const busy = await busyReason(directory, true)
    if (busy !== undefined) throw new Error(busy)
    if (await exists(join(directory, 'package.json'))) await selectedNormal(options, name)
    return run()
  }, { waitMs: 100 })
}

async function missingDependencies(directory: string): Promise<string[]> {
  const root: unknown = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
  if (!object(root) || (root.dependencies !== undefined && !object(root.dependencies))) throw new Error('Invalid Profile dependencies')
  const missing: string[] = []
  for (const name of Object.keys(root.dependencies ?? {})) {
    if (!/^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(name)) throw new Error('Invalid Profile dependency name')
    const path = join(directory, 'node_modules', name, 'package.json')
    try {
      const pkg: unknown = JSON.parse(await readFile(path, 'utf8'))
      const spec = object(root.dependencies) ? root.dependencies[name] : undefined
      if (!object(pkg) || typeof pkg.name !== 'string' || typeof pkg.version !== 'string'
        || (typeof spec === 'string' && !spec.startsWith('npm:') && pkg.name !== name)
        || (name.startsWith('@deepseek-ai/') && typeof spec === 'string' && /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+].+)?$/u.test(spec) && pkg.version !== spec)) missing.push(name)
    } catch (error) {
      if (error instanceof SyntaxError || code(error) === 'ENOENT') missing.push(name)
      else throw error
    }
  }
  return missing
}

/** Read-only plans; no install, cleanup, lockfile or configuration writes. */
export async function inspectProfiles(options: ProfileMaintenanceOptions): Promise<ProfileInspection[]> {
  const reports: ProfileInspection[] = []
  for (const profile of await discoverProfiles(options.dshHome)) {
    const report: ProfileInspection = { ...profile, status: 'ready', conflicts: [], missingDependencies: [] }
    if (profile.kind !== 'normal') {
      report.status = profile.kind === 'invalid' ? 'invalid' : 'skipped'
      report.detail = profile.reason ?? profile.kind
    } else {
      try {
        const busy = options.activeProfiles?.includes(profile.name) ? 'active-in-this-application' : await busyReason(profile.directory)
        if (busy !== undefined) { report.status = 'busy'; report.detail = busy } else {
          const messages: string[] = []
          await repairProfileCorePackages({
            ...options, profile: profile.name, inspectOnly: true,
            note: line => { messages.push(line) }, onFinding: finding => { report.conflicts.push(finding) }
          })
          report.missingDependencies = await missingDependencies(profile.directory)
          report.status = report.conflicts.length || report.missingDependencies.length ? 'needs-repair' : 'ready'
          report.detail = messages.length ? messages.join('\n') : undefined
        }
      } catch (error) { report.status = 'error'; report.detail = detail(error) }
    }
    reports.push(report)
  }
  return reports
}

/** Startup traverses all ordinary Profiles; each failure is isolated and reported. Never runs an installer. */
export async function cleanProfiles(options: ProfileMaintenanceOptions): Promise<ProfileMaintenanceResult[]> {
  const results: ProfileMaintenanceResult[] = []
  for (const profile of await discoverProfiles(options.dshHome)) {
    if (profile.kind !== 'normal') { results.push({ name: profile.name, status: 'skipped', removed: [], detail: profile.reason ?? profile.kind }); continue }
    try {
      const removed = await exclusively(options, profile.name, async () => repairProfileCorePackages({ ...options, profile: profile.name }))
      results.push({ name: profile.name, status: 'cleaned', removed })
    } catch (error) {
      options.note('[desktop] Profile ' + profile.name + ' cleanup deferred: ' + detail(error))
      results.push({ name: profile.name, status: 'skipped', removed: [], detail: detail(error) })
    }
  }
  return results
}

export interface ProfileIncrementalRepairOptions extends ProfileMaintenanceOptions {
  selection: readonly string[] | 'all'
  /** Explicit repair only. Existing tree and lockfile remain for incremental pnpm install. */
  install: (profile: string) => Promise<{ ok: boolean; detail?: string; mayStillBeRunning?: boolean }>
  project: (profile: string) => Promise<void>
}
async function alignDeclaredCore(directory: string, bundled: string): Promise<void> {
  const path = join(directory, 'package.json')
  await withFileLock(path, async () => {
    const root: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!object(root)) throw new Error('Invalid Profile manifest')
    let changed = false
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      const deps = root[field]
      if (deps === undefined) continue
      if (!object(deps)) throw new Error('Invalid Profile dependency field')
      for (const [name, spec] of Object.entries(deps)) {
        if (!/^@deepseek-ai\/[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(name) || typeof spec !== 'string') continue
        // Only registry semver selections are owned here; aliases, tags and local paths remain explicit.
        if (!isManagedRegistrySpec(spec)) continue
        if (!await exists(join(bundled, name, 'package.json'))) continue
        const pkg: unknown = JSON.parse(await readFile(join(bundled, name, 'package.json'), 'utf8'))
        if (object(pkg) && typeof pkg.version === 'string' && spec !== pkg.version) { deps[name] = pkg.version; changed = true }
      }
    }
    if (changed) await writeFileAtomic(path, JSON.stringify(root, null, 2) + '\n', { mode: 0o600 })
  }, { waitMs: 100 })
}
/** Selected or all Profiles, serialized; no tree deletion and no automatic whole-tree retry. */
export async function repairProfilesIncrementally(options: ProfileIncrementalRepairOptions): Promise<ProfileMaintenanceResult[]> {
  const discovered = await discoverProfiles(options.dshHome)
  const names = options.selection === 'all' ? discovered.filter(profile => profile.kind === 'normal').map(profile => profile.name) : [...new Set(options.selection)]
  const results: ProfileMaintenanceResult[] = []
  let interrupted = false
  for (const name of names) {
    if (interrupted) { results.push({ name, status: 'skipped', removed: [], detail: 'Batch stopped because previous installer completion is unknown' }); continue }
    try {
      const removed = await exclusively(options, name, async profile => {
        const treePath = join(profile.directory, 'node_modules')
        if (await exists(treePath)) {
          const tree = await lstat(treePath)
          if (!tree.isDirectory() || tree.isSymbolicLink()) throw new Error('Refusing incremental install through an unowned node_modules root')
        }
        await alignDeclaredCore(profile.directory, options.bundledNodeModulesPath)
        // Persist intent before spawning: a parent crash must not let a new Host race detached pnpm.
        const pendingPath = join(profile.directory, PROFILE_REPAIR_PENDING_FILENAME)
        await writeFileAtomic(pendingPath, JSON.stringify({ at: new Date().toISOString(), detail: 'Incremental install in progress' }) + '\n', { mode: 0o600 })
        let result: Awaited<ReturnType<typeof options.install>>
        try { result = await options.install(name) } catch (error) { interrupted = true; throw error }
        if (!result.mayStillBeRunning) await rm(pendingPath)
        if (result.mayStillBeRunning) {
          interrupted = true
          await writeFileAtomic(join(profile.directory, PROFILE_REPAIR_PENDING_FILENAME), JSON.stringify({ at: new Date().toISOString(), detail: result.detail ?? 'Installer completion unknown' }) + '\n', { mode: 0o600 })
        }
        if (!result.ok || result.mayStillBeRunning) throw new Error(result.detail ?? 'Incremental installer did not complete')
        await options.project(name)
        const missing = await missingDependencies(profile.directory)
        if (missing.length) throw new Error('Required dependencies remain missing: ' + missing.join(', '))
        const removed = await repairProfileCorePackages({ ...options, profile: name })
        const afterCleanup = await missingDependencies(profile.directory)
        if (afterCleanup.length) throw new Error('Dependencies missing after conflict cleanup: ' + afterCleanup.join(', '))
        return removed
      })
      results.push({ name, status: 'repaired', removed })
    } catch (error) {
      options.note('[desktop] Profile ' + name + ' repair failed: ' + detail(error))
      const message = detail(error)
      const unavailable = /Profile is active:|profile-in-use:|legacy-runtime-lock-present|previous-installer-completion-unknown/u.test(message)
      results.push({ name, status: unavailable ? 'skipped' : 'failed', removed: [], detail: message })
    }
  }
  return results
}
