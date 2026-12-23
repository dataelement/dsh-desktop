import { existsSync } from 'node:fs'
import { lstat, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parse } from 'yaml'
import { removeTree } from '../profile/remove-tree'
import { COMPUTER_USE_SWITCH, readComputerUseEnabled } from '../profile/computer-use-switch'
import { bundleEntryIds, prunePatchLayer } from '../profile/patch-layer'

/**
 * Directories under the profile's node_modules that no longer belong to any
 * package: pnpm's `<pkg>_tmp_<pid>_<n>` staging left by an interrupted run,
 * and the `<pkg>.dsh-old-<ts>` copies the packaged pnpm runner moves aside
 * when Windows refuses to replace a directory still held open. Both are only
 * safely removable before Harness starts, which is when this sweep runs.
 */
export function isDisposableModuleDirectory(name: string): boolean {
  return name.includes('_tmp_') || name.includes('.dsh-old-')
}

const PROFILE_DIRECTORY_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/** Profile directory under `profiles/`. The default stays `web` for the shipping shell. */
export function profileDirectoryName(profile = 'web'): string {
  if (!PROFILE_DIRECTORY_NAME.test(profile)) throw new Error('Invalid profile name')
  return profile
}

export function profilePackageJsonPath(dshHome: string, profile = 'web'): string {
  return join(dshHome, 'profiles', profileDirectoryName(profile), 'package.json')
}

export function profileCordisPatchPath(dshHome: string, profile = 'web'): string {
  return join(dshHome, 'profiles', profileDirectoryName(profile), 'cordis.patch.yml')
}

interface ProfileManifest {
  name?: string
  private?: boolean
  dependencies?: Record<string, string>
  dsh?: {
    profile?: {
      bundles?: string[]
    }
  }
}

interface BundleManifest {
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  dsh?: {
    bundle?: {
      patch?: string
    }
  }
}

interface ProfileLockfile {
  importers?: Record<
    string,
    {
      dependencies?: Record<string, unknown>
      devDependencies?: Record<string, unknown>
      optionalDependencies?: Record<string, unknown>
    }
  >
}

export type ProfilePluginRemovalRunner = (pluginName: string) => Promise<boolean>

const CORE_BUNDLES = new Set(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])
const PACKAGE_NAME_PATTERN = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i

function yamlPackageNamePattern(packageName: string): RegExp {
  const escaped = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(
    `^\\s*name:\\s*(?:["']${escaped}["']|${escaped})(?:\\s*(?:#.*)?)?$`,
    'm'
  )
}

export function isThirdPartyPackageName(packageName: string): boolean {
  return (
    PACKAGE_NAME_PATTERN.test(packageName) &&
    !packageName.startsWith('@deepseek-ai/') &&
    !CORE_BUNDLES.has(packageName)
  )
}

// Shipped Computer Use is optional. Its profile switch is independent of market installation.
export const COMPUTER_USE_BUNDLE = '@deepseek-ai/dsh-cua-bundle'

function configuredProfilePlugins(manifest: ProfileManifest): string[] {
  const dependencies = manifest.dependencies ?? {}
  const bundles = new Set(manifest.dsh?.profile?.bundles ?? [])
  const plugins: string[] = []

  for (const dep of Object.keys(dependencies)) {
    if (bundles.has(dep) && isThirdPartyPackageName(dep)) {
      plugins.push(dep)
    }
  }

  return plugins
}

/**
 * A generation uninstall can be interrupted after its dependency was removed
 * but before projection removes its bundle and node_modules link. Only expose
 * that residue to Safe Mode when the link resolves to the generation registry
 * and its metadata names the same plugin. A bundle entry by itself is not
 * enough: it may be a user-maintained profile customization.
 */
export async function isStaleGenerationBundle(
  dshHome: string,
  packageName: string,
  profile = 'web'
): Promise<boolean> {
  const packagePath = join(dirname(profilePackageJsonPath(dshHome, profile)), 'node_modules', packageName)
  const generationsDirectory = resolve(dshHome, 'profiles', '.generations', 'live')

  try {
    if (!(await lstat(packagePath)).isSymbolicLink()) return false
    const resolvedPackagePath = await realpath(packagePath)
    const insideGenerations = relative(generationsDirectory, resolvedPackagePath)
    if (
      insideGenerations === '' ||
      insideGenerations === '..' ||
      insideGenerations.startsWith(`..${sep}`) ||
      isAbsolute(insideGenerations)
    ) return false

    const segments = insideGenerations.split(sep)
    const packageSegments = packageName.split('/')
    if (
      segments.length !== packageSegments.length + 2 ||
      segments[1] !== 'node_modules' ||
      !packageSegments.every((segment, index) => segments[index + 2] === segment)
    ) return false

    const generation = JSON.parse(
      await readFile(join(generationsDirectory, segments[0]!, 'generation.json'), 'utf8')
    ) as { pluginName?: unknown }
    return generation.pluginName === packageName
  } catch {
    return false
  }
}

/**
 * User-installed bundle packages that Safe Mode can manage without starting
 * Harness. Normally a package must occur in both dependencies and bundles to
 * avoid exposing transitive packages. The exception is a proven generation
 * residue: its dependency is gone, while an active profile link still points
 * into the generation registry. Including it lets Safe Mode finish an
 * interrupted uninstall without treating arbitrary bundle entries as plugins.
 * The switchable scope also lists the built-in Computer Use switch while it
 * is on, including the default-on case, and a retired bundle a profile still
 * selects before migration.
 */
export async function listInstalledProfilePlugins(dshHome: string, profile = 'web', scope: 'market' | 'switchable' = 'market'): Promise<string[]> {
  try {
    const manifest = JSON.parse(
      await readFile(profilePackageJsonPath(dshHome, profile), 'utf8')
    ) as ProfileManifest
    const dependencies = manifest.dependencies ?? {}
    const configuredPlugins = configuredProfilePlugins(manifest)
    if (scope === 'switchable' && manifest.dsh?.profile?.bundles?.includes(COMPUTER_USE_BUNDLE)) {
      configuredPlugins.push(COMPUTER_USE_BUNDLE)
    }
    if (scope === 'switchable' && await readComputerUseEnabled(dshHome, profile)) {
      configuredPlugins.push(COMPUTER_USE_SWITCH)
    }
    const residualCandidates = (manifest.dsh?.profile?.bundles ?? []).filter(
      (bundle) => isThirdPartyPackageName(bundle) && !(bundle in dependencies)
    )
    const residualPlugins = await Promise.all(
      residualCandidates.map(async (bundle) =>
        await isStaleGenerationBundle(dshHome, bundle, profile) ? bundle : undefined
      )
    )
    const plugins = [...new Set([
      ...configuredPlugins,
      ...residualPlugins.filter((plugin): plugin is string => plugin !== undefined)
    ])]
    const modulesDirectory = join(dirname(profilePackageJsonPath(dshHome, profile)), 'node_modules')
    const entries = await Promise.all(
      plugins.map(async (name, index) => {
        try {
          const info = await lstat(join(modulesDirectory, name))
          // Profiles do not persist an installedAt field. The root package
          // entry is created or replaced by pnpm during installation/update,
          // making its newest filesystem timestamp the closest generic signal
          // available for presenting recently installed plugins first.
          return { name, index, installedAt: Math.max(info.birthtimeMs, info.mtimeMs) }
        } catch {
          return { name, index, installedAt: undefined }
        }
      })
    )
    entries.sort((left, right) => {
      if (left.installedAt === undefined && right.installedAt === undefined) {
        return left.index - right.index
      }
      if (left.installedAt === undefined) return 1
      if (right.installedAt === undefined) return -1
      return right.installedAt - left.installedAt || left.index - right.index
    })
    return entries.map(({ name }) => name)
  } catch {
    return []
  }
}

async function readBundlePatch(directory: string, manifest: BundleManifest): Promise<string> {
  const patch = manifest.dsh?.bundle?.patch
  if (typeof patch !== 'string' || !patch) return ''
  try {
    return await readFile(resolve(directory, patch), 'utf8')
  } catch {
    // A missing patch must not erase other evidence from the manifest.
    return ''
  }
}

/** A reference is a hint, not ownership. Check the union of package and row
 * evidence in one pass; a second candidate is enough to reject attribution. */
export async function bundleRecoveryHints(
  profileDirectory: string,
  plugins: readonly string[],
  packageNames: readonly string[],
  entryIds: readonly string[]
): Promise<string[]> {
  const names = [...new Set(packageNames.filter(name => PACKAGE_NAME_PATTERN.test(name)))]
  const ids = new Set(entryIds)
  if (!names.length && !ids.size) return []
  const matches: string[] = []
  for (const plugin of new Set(plugins)) {
    if (!isThirdPartyPackageName(plugin)) continue
    const directory = join(profileDirectory, 'node_modules', plugin)
    try {
      const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')) as BundleManifest
      let matched = names.some(name => Object.hasOwn(manifest.dependencies ?? {}, name) || Object.hasOwn(manifest.optionalDependencies ?? {}, name))
      if (!matched) {
        const patch = await readBundlePatch(directory, manifest)
        matched = (ids.size > 0 && bundleEntryIds(patch).some(id => ids.has(id))) ||
          names.some(name => yamlPackageNamePattern(name).test(patch))
      }
      if (matched) matches.push(plugin)
      if (matches.length > 1) break
    } catch {
      // An unreadable bundle supplies no evidence.
    }
  }
  return matches
}

/**
 * Loader entry ids the installed plugin declares. Read before removal — the
 * bundle patch that names them goes away with the package.
 */
export async function pluginDeclaredEntryIds(
  profileDirectory: string,
  pluginName: string
): Promise<string[]> {
  const packageDirectory = join(profileDirectory, 'node_modules', pluginName)
  try {
    const manifest = JSON.parse(
      await readFile(join(packageDirectory, 'package.json'), 'utf8')
    ) as BundleManifest
    return bundleEntryIds(await readBundlePatch(packageDirectory, manifest))
  } catch {
    return []
  }
}

/**
 * Drop the user patch-layer rows aimed at a plugin that is being removed.
 * @returns a description of each row dropped, empty when the layer said
 * nothing about this plugin.
 */
export async function prunePluginPatchLayer(
  dshHome: string,
  pluginName: string,
  entryIds: readonly string[]
): Promise<string[]> {
  const patchPath = profileCordisPatchPath(dshHome)
  try {
    const text = await readFile(patchPath, 'utf8')
    const pruned = prunePatchLayer(text, pluginName, entryIds)
    if (pruned.removed.length === 0) return []
    await writeFile(patchPath, pruned.text, 'utf8')
    return pruned.removed
  } catch {
    return []
  }
}

export async function uninstallPluginFromProfile(
  dshHome: string,
  pluginName: string,
  removePlugin?: ProfilePluginRemovalRunner
): Promise<boolean> {
  if (!isThirdPartyPackageName(pluginName) || !removePlugin) return false

  const manifestPath = profilePackageJsonPath(dshHome)
  const lockfilePath = join(dirname(manifestPath), 'pnpm-lock.yaml')
  const pluginDirectory = join(dirname(manifestPath), 'node_modules', pluginName)

  try {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as ProfileManifest
    const configured =
      Object.hasOwn(manifest.dependencies ?? {}, pluginName) &&
      (manifest.dsh?.profile?.bundles ?? []).includes(pluginName)
    if (!configured) return false

    const lockfileExisted = existsSync(lockfilePath)
    const entryIds = await pluginDeclaredEntryIds(dirname(manifestPath), pluginName)
    if (!(await removePlugin(pluginName))) return false

    const updatedManifest = JSON.parse(await readFile(manifestPath, 'utf8')) as ProfileManifest
    if (
      Object.hasOwn(updatedManifest.dependencies ?? {}, pluginName) ||
      (updatedManifest.dsh?.profile?.bundles ?? []).includes(pluginName) ||
      existsSync(pluginDirectory)
    ) {
      return false
    }

    if (lockfileExisted) {
      const lockfile = parse(await readFile(lockfilePath, 'utf8')) as ProfileLockfile
      const importer = lockfile.importers?.['.']
      if (
        Object.hasOwn(importer?.dependencies ?? {}, pluginName) ||
        Object.hasOwn(importer?.devDependencies ?? {}, pluginName) ||
        Object.hasOwn(importer?.optionalDependencies ?? {}, pluginName)
      ) {
        return false
      }
    }

    await prunePluginPatchLayer(dshHome, pluginName, entryIds)

    return true
  } catch {
    return false
  }
}

/**
 * Prune unresolvable bundle declarations and report what was removed.
 *
 * The boot preflight fails closed on a bundle it cannot resolve, and the Safe
 * Mode plugin controls cannot clear that on their own: disabling writes a patch
 * row, while the failure comes from `dsh.profile.bundles`. This removes the
 * declaration for third-party packages that are not on disk — core bundles and
 * `@deepseek-ai/*` are never touched — so a launch is retried once before the
 * user is sent to Safe Mode. Package files, user patch layers and plugin data
 * are left alone; `pnpm-lock.yaml` is dropped so the next install re-resolves.
 *
 * @returns the bundle names whose declaration was removed, empty when none was.
 */
export async function pruneUnresolvableProfileBundles(dshHome: string): Promise<string[]> {
  const manifestPath = profilePackageJsonPath(dshHome)
  const readBundles = async (): Promise<string[]> => {
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as ProfileManifest
      return manifest.dsh?.profile?.bundles ?? []
    } catch {
      return []
    }
  }
  const before = await readBundles()
  if (!(await pruneMissingProfileBundles(dshHome))) return []
  const after = new Set(await readBundles())
  return before.filter((name) => !after.has(name))
}

/**
 * Automatically inspects the web profile manifest before launch.
 * If any third-party bundle listed in `dsh.profile.bundles` is missing from `node_modules`,
 * prunes it from `bundles` and `dependencies` to prevent Harness from failing with
 * "cannot resolve profile bundle".
 */
export async function pruneMissingProfileBundles(dshHome: string): Promise<boolean> {
  const manifestPath = profilePackageJsonPath(dshHome)
  if (!existsSync(manifestPath)) return false

  const profileDirectory = dirname(manifestPath)
  const nodeModulesPath = join(profileDirectory, 'node_modules')

  if (existsSync(nodeModulesPath)) {
    try {
      const entries = await readdir(nodeModulesPath, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isDirectory() && isDisposableModuleDirectory(entry.name)) {
          await removeTree(join(nodeModulesPath, entry.name)).catch(() => undefined)
        }
      }
    } catch {
      // ignore
    }
  }

  try {
    const raw = await readFile(manifestPath, 'utf8')
    const manifest = JSON.parse(raw) as ProfileManifest
    let modified = false

    if (manifest.dsh?.profile?.bundles) {
      const origBundles = manifest.dsh.profile.bundles
      const prunedBundles = origBundles.filter((bundle) => {
        if (!isThirdPartyPackageName(bundle)) return true
        const bundleDir = join(nodeModulesPath, bundle)
        const exists = existsSync(bundleDir)
        if (!exists) {
          modified = true
        }
        return exists
      })

      if (modified) {
        manifest.dsh.profile.bundles = prunedBundles
      }
    }

    if (manifest.dependencies) {
      for (const dep of Object.keys(manifest.dependencies)) {
        if (!isThirdPartyPackageName(dep)) continue
        const depDir = join(nodeModulesPath, dep)
        if (!existsSync(depDir)) {
          delete manifest.dependencies[dep]
          modified = true
        }
      }
    }

    if (modified) {
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
      const lockfilePath = join(profileDirectory, 'pnpm-lock.yaml')
      if (existsSync(lockfilePath)) {
        await rm(lockfilePath, { force: true }).catch(() => undefined)
      }
    }

    return modified
  } catch {
    return false
  }
}
