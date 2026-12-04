import { lstat, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { PROFILE_REPAIR_PENDING_FILENAME, PROFILE_USE_FILENAME } from '../../shared/profile-use'

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function code(error: unknown): unknown { return object(error) ? error.code : undefined }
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
/** Protect generation initialization/projection too, including a first-launch Profile without a manifest. */
export async function prepareProfileWithLease<T>(dshHome: string, name: string, run: () => Promise<T>): Promise<T> {
  if (!name || name.startsWith('.') || name.includes('/') || name.includes('\\') || name.includes('\0') || name === 'node_modules') throw new Error('Invalid Profile preparation target')
  const directory = join(dshHome, 'profiles', name)
  if (await exists(directory)) {
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Profile preparation target is not owned')
  }
  const reason = await busyReason(directory)
  if (reason !== undefined) throw new Error(reason)
  await mkdir(directory, { recursive: true })
  const owned = await lstat(directory)
  if (!owned.isDirectory() || owned.isSymbolicLink()) throw new Error('Profile preparation target is not owned')
  return withFileLock(join(directory, PROFILE_USE_FILENAME), async () => {
    const fresh = await lstat(directory)
    if (!fresh.isDirectory() || fresh.isSymbolicLink()) throw new Error('Profile preparation target is not owned')
    const busy = await busyReason(directory, true)
    if (busy !== undefined) throw new Error(busy)
    const manifestPath = join(directory, 'package.json')
    if (await exists(manifestPath)) {
      if (!(await lstat(manifestPath)).isFile()) throw new Error('Profile manifest is not an owned file')
      const manifest: unknown = JSON.parse(await readFile(manifestPath, 'utf8'))
      const profile = object(manifest) && object(manifest.dsh) && manifest.dsh.profile
      if (!object(profile) || !Array.isArray(profile.bundles) || !profile.bundles.every(name => typeof name === 'string')) {
        throw new Error('Invalid Profile bundle list')
      }
    }
    return run()
  }, { waitMs: 100 })
}
