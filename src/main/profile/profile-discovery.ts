import { lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { SAFE_MODE_PROFILE } from '../../shared/safe-mode-profile'

export interface ProfileDescriptor {
  name: string
  directory: string
  kind: 'normal' | 'safe-mode' | 'linked' | 'invalid'
  reason?: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorCode(error: unknown): string | undefined {
  return isObject(error) && typeof error.code === 'string' ? error.code : undefined
}

function isProfileManifest(value: unknown): boolean {
  if (!isObject(value) || !isObject(value.dsh) || !isObject(value.dsh.profile)) return false
  const bundles: unknown = value.dsh.profile.bundles
  return Array.isArray(bundles) && bundles.every((bundle: unknown) => typeof bundle === 'string')
}

function isCandidateName(name: string): boolean {
  // Hidden entries are Desktop bookkeeping, not profiles to maintain at startup.
  return name !== '' && !name.startsWith('.') && name !== 'node_modules'
    && !name.includes('/') && !name.includes('\\')
}

/** Discover direct profile entries without traversing linked profile trees. */
export async function discoverProfiles(dshHome: string): Promise<ProfileDescriptor[]> {
  const profilesDirectory = join(dshHome, 'profiles')
  let names: string[]
  try {
    names = await readdir(profilesDirectory)
  } catch (error: unknown) {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  }

  const profiles: ProfileDescriptor[] = []
  for (const name of names.filter(isCandidateName).sort()) {
    const directory = join(profilesDirectory, name)
    const entry = await lstat(directory)
    if (entry.isSymbolicLink()) {
      profiles.push({ name, directory, kind: 'linked' })
      continue
    }
    if (!entry.isDirectory()) continue

    const manifestPath = join(directory, 'package.json')
    let manifestEntry
    try {
      manifestEntry = await lstat(manifestPath)
    } catch (error: unknown) {
      if (errorCode(error) === 'ENOENT') continue
      profiles.push({ name, directory, kind: 'invalid', reason: 'Cannot inspect package.json (' + (errorCode(error) ?? 'unknown error') + ')' })
      continue
    }
    if (!manifestEntry.isFile()) {
      profiles.push({ name, directory, kind: 'invalid', reason: 'package.json must be a regular file' })
      continue
    }

    let manifest: unknown
    try {
      manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    } catch (error: unknown) {
      const reason = error instanceof SyntaxError
        ? 'package.json is not valid JSON'
        : 'Cannot read package.json (' + (errorCode(error) ?? 'unknown error') + ')'
      profiles.push({ name, directory, kind: 'invalid', reason })
      continue
    }
    if (!isProfileManifest(manifest)) {
      profiles.push({ name, directory, kind: 'invalid', reason: 'package.json must contain a dsh.profile.bundles array of strings' })
      continue
    }
    profiles.push({ name, directory, kind: name === SAFE_MODE_PROFILE ? 'safe-mode' : 'normal' })
  }
  return profiles
}
