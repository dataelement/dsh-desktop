import { lstat, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import { isManagedRegistrySpec } from './profile-dependency-spec'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const
const LOCAL = /^(?:file:|link:|workspace:|portal:|patch:|git|https?:|\.\.?\/|\/)/iu
interface Manifest {
  name?: string
  version?: string
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
}
export interface ProfileCoreFinding {
  packageName: string
  installedVersion: string
  bundledVersion: string
  action: 'remove' | 'retain'
  reason: string
}
export interface ProfileCoreRepairOptions {
  dshHome: string
  bundledNodeModulesPath: string
  profile: string
  note: (line: string) => void
  /** Inspection shares eligibility rules but performs no writes or locking. */
  inspectOnly?: boolean
  onFinding?: (finding: ProfileCoreFinding) => void
}
async function entry(path: string) {
  try { return await lstat(path) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}
async function manifest(directory: string): Promise<Manifest | undefined> {
  try {
    const value: unknown = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    const record = value as Record<string, unknown>
    for (const field of FIELDS) {
      const deps = record[field]
      if (deps !== undefined && (typeof deps !== 'object' || deps === null || Array.isArray(deps)
        || Object.values(deps).some(spec => typeof spec !== 'string'))) return undefined
    }
    return value as Manifest
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}
async function packageDirectories(modules: string): Promise<string[] | undefined> {
  const paths: string[] = []
  for (const child of await readdir(modules, { withFileTypes: true })) {
    if (child.name.startsWith('.')) continue
    const path = join(modules, child.name)
    if (child.name.startsWith('@') && child.isSymbolicLink()) return undefined
    if (child.name.startsWith('@') && child.isDirectory() && !child.isSymbolicLink()) {
      for (const scoped of await readdir(path)) paths.push(join(path, scoped))
    } else if (!child.name.startsWith('@')) paths.push(path)
  }
  return paths
}

/** Remove only obsolete official entrypoints with Host stopped; never install or rebuild a tree. */
export async function repairProfileCorePackages(options: ProfileCoreRepairOptions): Promise<string[]> {
  const { dshHome, profile, bundledNodeModulesPath, note } = options
  if (!profile || profile.startsWith('.') || profile.includes('/') || profile.includes('\\') || profile.includes('\0') || profile === 'node_modules') throw new Error('Invalid Profile cleanup target')
  const profileDir = join(dshHome, 'profiles', profile)
  const modules = join(profileDir, 'node_modules')
  const scope = join(modules, '@deepseek-ai')
  for (const path of [profileDir, modules, scope]) {
    const info = await entry(path)
    if (!info?.isDirectory() || info.isSymbolicLink()) return []
  }
  const manifestPath = join(profileDir, 'package.json')
  const info = await entry(manifestPath)
  if (!info?.isFile() || info.isSymbolicLink()) return []
  const execute = async (): Promise<string[]> => {
    const root = await manifest(profileDir)
    if (root === undefined) return []
    const owners = new Map<string, string[]>()
    const directories = await packageDirectories(modules)
    if (directories === undefined) {
      note('[desktop] official entry cleanup skipped: linked package scope has unknown dependency ownership')
      return []
    }
    for (const directory of directories) {
      const pkg = await manifest(directory)
      if (pkg === undefined) {
        // Ownership is uncertain; retaining stale entries is safer than breaking a damaged plugin.
        note('[desktop] official entry cleanup skipped: unreadable package metadata at ' + directory)
        return []
      }
      for (const name of [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})]) {
        const list = owners.get(name) ?? []
        list.push(directory)
        owners.set(name, list)
      }
    }
    const removed: string[] = []
    for (const leaf of await readdir(scope)) {
      if (!/^[a-z0-9][a-z0-9._-]*$/iu.test(leaf)) continue
      const name = '@deepseek-ai/' + leaf
      const source = join(scope, leaf)
      const installed = await manifest(source)
      const bundled = await manifest(join(bundledNodeModulesPath, name))
      if (installed?.name !== name || bundled?.name !== name || !installed.version || !bundled.version || installed.version === bundled.version) continue
      const finding = (action: 'remove' | 'retain', reason: string): void => options.onFinding?.({
        packageName: name, installedVersion: installed.version ?? '', bundledVersion: bundled.version ?? '', action, reason
      })
      if (FIELDS.some(field => {
        const spec = root[field]?.[name]
        return spec !== undefined && (LOCAL.test(spec) || !isManagedRegistrySpec(spec))
      })) {
        finding('retain', 'explicit-local-source')
        note('[desktop] retained explicit local official package: ' + name)
        continue
      }
      if ((owners.get(name) ?? []).some(owner => owner !== source)) {
        finding('retain', 'required-by-profile-package')
        note('[desktop] retained official package required by another Profile package: ' + name)
        continue
      }
      const sourceEntry = await entry(source)
      if (sourceEntry === undefined) continue
      if (sourceEntry.isSymbolicLink()) {
        const nested = relative(await realpath(modules), await realpath(source))
        if (!nested || nested.startsWith('..') || isAbsolute(nested)) {
          finding('retain', 'external-link')
          note('[desktop] retained external official package link: ' + name)
          continue
        }
      } else if (!sourceEntry.isDirectory()) continue
      finding('remove', 'stale-bundled-entry')
      if (options.inspectOnly) { removed.push(name); continue }
      const next: Record<string, unknown> = JSON.parse(await readFile(manifestPath, 'utf8'))
      let changed = false
      for (const field of FIELDS) {
        if (root[field]?.[name] === undefined) continue
        const deps = next[field] as Record<string, string>
        deps[name] = bundled.version
        changed = true
      }
      try {
        if (changed) await writeFileAtomic(manifestPath, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 })
        // The exact top-level package path is validated above; symlink targets are never removed.
        await rm(source, { recursive: !sourceEntry.isSymbolicLink(), force: true })
        removed.push(name)
        note('[desktop] removed stale official entry ' + name + '@' + installed.version + '; bundled ' + bundled.version)
      } catch (error) {
        // A locked Windows entry can be retried; installation-owned bundle resolution still permits startup.
        note('[desktop] stale official entry cleanup deferred for ' + name + ': ' + String(error))
      }
    }
    return removed
  }
  return options.inspectOnly ? execute() : withFileLock(manifestPath, execute, { waitMs: 100 })
}
