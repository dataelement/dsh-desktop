import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, readlink, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import { registryLayout, resolveEnabledGenerations } from './registry.mjs'
import { readDisabledPlugins } from '../plugin-state.mjs'

/**
 * Make the enabled generations visible to Harness without teaching Harness
 * about generations.
 *
 * `dsh-app-boot` resolves every `dsh.profile.bundles` entry by walking
 * `node_modules` from the profile directory, and it does this in `loadProfile`
 * — before any plugin code, before the loader's import fallback. So the
 * registry cannot be the only state yet: the profile's `package.json` and its
 * `node_modules/<plugin>` still have to look the way Harness expects.
 *
 * This projects the registry onto that shape:
 *
 *   - `node_modules/<pluginName>` becomes a link into the generation, so
 *     `resolveBundleDir` finds the package and reads its `dsh.bundle`, and the
 *     plugin's own code runs from a realpath whose parent walk reaches
 *     `$DSH_HOME/profiles/node_modules` for its peers.
 *
 *   - Generation-owned entries in `dsh.profile.bundles` match the enabled
 *     generations. Other bundle selections, including installation-provided
 *     optional bundles, stay owned by the Profile's plugin manager.
 *
 * Generation plugins appear in `dependencies` at their installed version so
 * dsh-market can present them as ordinary installed releases. A root override
 * records the immutable local source, but Desktop's pnpm runner temporarily
 * removes both generated fields before every Profile package operation. pnpm
 * therefore never owns the projected node_modules path.
 *
 * The projection is derived, never authored. Losing it costs a reprojection,
 * not a repair.
 */

/** Packages the desktop shell owns as profile bundles; never projected or pruned. */
const IN_BOX_BUNDLES = new Set(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])

/** Substring that marks a symlink target as one this projector wrote. */
const GENERATION_LINK_MARKER = join('profiles', '.generations', 'live')

/** Error code for a live switch refused because pnpm still owns a real directory there. */
export const REAL_DIRECTORY_IN_PLACE = 'EDSH_REAL_PLUGIN_DIRECTORY'

/** Versioned marker for the manifest fields owned by this derived projection. */
const PROJECTION_VERSION = 1
/** Windows denies rename onto a file another handle still has open. */
const TRANSIENT_REPLACE_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
/**
 * Backoff before each retry. A scanner or Harness read usually drops the
 * destination within a second; the last attempt still throws if it does not.
 */
const REPLACE_RETRY_DELAYS_MS = [40, 120, 300, 700]

function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

/**
 * Replace an existing file without deleting it first.
 *
 * POSIX `rename` is atomic. On Windows the same call returns EPERM, EACCES,
 * or EBUSY while the destination is open, which is what generation removal
 * hits when it republishes `package.json` under a running host. Retry the
 * same temporary file. Unlinking the destination before the new bytes land
 * would drop the previous manifest if the lock never clears.
 */
async function replaceExistingFile(temporary, destination) {
  let lastError
  for (let attempt = 0; attempt <= REPLACE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      await rename(temporary, destination)
      return
    } catch (error) {
      lastError = error
      if (!TRANSIENT_REPLACE_CODES.has(error?.code)) throw error
      const wait = REPLACE_RETRY_DELAYS_MS[attempt]
      if (wait === undefined) break
      await delay(wait)
    }
  }
  throw lastError
}

function profileDir(dshHome, profile = 'web') {
  return join(dshHome, 'profiles', profile)
}

function isInsideDirectory(parent, candidate) {
  const nested = relative(parent, candidate)
  return nested === '' || (!nested.startsWith('..') && !isAbsolute(nested))
}

async function validateEnabledGenerationTarget(pluginName, generation) {
  const generationDirectory = resolve(generation.directory)
  const target = resolve(generation.directory, 'node_modules', pluginName)
  if (!isInsideDirectory(generationDirectory, target)) {
    throw new Error(`Enabled generation package path escapes its generation: ${pluginName}`)
  }

  let targetInfo
  try {
    targetInfo = await lstat(target)
  } catch (error) {
    throw new Error(
      `Enabled generation package root is missing or unreadable for ${pluginName}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error }
    )
  }
  if (targetInfo.isSymbolicLink() || !targetInfo.isDirectory()) {
    throw new Error(`Enabled generation package root is not a real directory for ${pluginName}`)
  }
  const canonicalTarget = await realpath(target)
  const canonicalGeneration = await realpath(generationDirectory)
  if (!isInsideDirectory(canonicalGeneration, canonicalTarget)) {
    throw new Error(`Enabled generation package root resolves outside its generation: ${pluginName}`)
  }

  const manifestPath = join(target, 'package.json')
  let manifestInfo
  try {
    manifestInfo = await lstat(manifestPath)
  } catch (error) {
    throw new Error(
      `Enabled generation package manifest is missing or unreadable for ${pluginName}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error }
    )
  }
  if (manifestInfo.isSymbolicLink() || !manifestInfo.isFile()) {
    throw new Error(`Enabled generation package manifest is not a real file for ${pluginName}`)
  }
  const canonicalManifest = await realpath(manifestPath)
  if (!isInsideDirectory(canonicalTarget, canonicalManifest)) {
    throw new Error(`Enabled generation package manifest resolves outside its package: ${pluginName}`)
  }
  // AppData may be redirected by an MSIX host. A junction containing the
  // virtual path can be readable via readlink while file opens through it
  // fail with ENOENT. Store the physical target, which every consumer can open.
  return canonicalTarget
}

/** Whether an installed package declares its own `dsh.bundle` patch layer. */
async function declaresBundle(packageDir) {
  const path = join(packageDir, 'package.json')
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw new Error(
      `Profile dependency manifest could not be read at ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error }
    )
  }
  try {
    const manifest = JSON.parse(text)
    return typeof manifest.dsh?.bundle?.patch === 'string'
  } catch (error) {
    throw new Error(
      `Profile dependency manifest is invalid JSON at ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error }
    )
  }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function assertProfileManifest(manifest, path) {
  if (!isRecord(manifest)) throw new Error(`Profile manifest root is invalid at ${path}.`)
  if (
    manifest.dependencies !== undefined &&
    (
      !isRecord(manifest.dependencies) ||
      !Object.values(manifest.dependencies).every((spec) => typeof spec === 'string')
    )
  ) {
    throw new Error(`Profile manifest dependencies are invalid at ${path}.`)
  }
  if (manifest.dsh !== undefined && !isRecord(manifest.dsh)) {
    throw new Error(`Profile manifest dsh configuration is invalid at ${path}.`)
  }
  if (manifest.dsh?.profile !== undefined && !isRecord(manifest.dsh.profile)) {
    throw new Error(`Profile manifest dsh.profile configuration is invalid at ${path}.`)
  }
  if (
    manifest.dsh?.profile?.bundles !== undefined &&
    (
      !Array.isArray(manifest.dsh.profile.bundles) ||
      !manifest.dsh.profile.bundles.every((name) => typeof name === 'string')
    )
  ) {
    throw new Error(`Profile manifest bundle list is invalid at ${path}.`)
  }
  return manifest
}

async function readProfileManifest(dir) {
  const path = join(dir, 'package.json')
  let current
  try {
    current = await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return {
        current: undefined,
        manifest: { name: 'dsh-profile-web', private: true }
      }
    }
    throw new Error(
      `Profile manifest could not be read at ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error }
    )
  }

  let parsed
  try {
    parsed = JSON.parse(current)
  } catch (error) {
    throw new Error(
      `Profile manifest is invalid JSON at ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error }
    )
  }
  return { current, manifest: assertProfileManifest(parsed, path) }
}

/**
 * A directory link that works on Windows without Developer Mode. `junction`
 * targets must be absolute; they behave as symlinks for module resolution.
 */
async function ensureDirLink(linkPath, target) {
  try {
    const stat = await lstat(linkPath)
    if (stat.isSymbolicLink()) {
      const resolved = await readlink(linkPath).catch(() => '')
      const matches = process.platform === 'win32'
        ? windowsJunctionTargets(linkPath, resolved, target)
        : (resolved === target || (await realpath(linkPath).catch(() => '')) === (await realpath(target).catch(() => '')))
      if (matches) return
    }
    await rm(linkPath, { recursive: true, force: true })
  } catch {
    // linkPath does not exist yet
  }
  await mkdir(dirname(linkPath), { recursive: true })
  await symlink(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
}

/**
 * Point `profiles/<profile>/node_modules/<plugin>` at each installed generation
 * and drop links for packages no longer desired. Desired packages replace old
 * pnpm-managed copies transactionally; unrelated entries stay untouched.
 */
export async function projectGenerations(dshHome, profile = 'web') {
  const { dir, manifestState, enabled, targets, linkSpecs } =
    await prepareGenerationProjection(dshHome, profile)
  const modulesDir = join(dir, 'node_modules')
  await mkdir(modulesDir, { recursive: true })

  const linked = []
  const switches = []
  let bundles
  try {
    for (const [pluginName] of enabled) {
      const target = targets.get(pluginName)
      if (target === undefined && manifestState.disabledPlugins.has(pluginName)) continue
      if (target === undefined) throw new Error(`Enabled generation target was not prevalidated: ${pluginName}`)
      const link = join(modulesDir, pluginName)
      linked.push(pluginName)
      let previousIsDirectory = false
      try {
        const info = await lstat(link)
        if (await profileLinkMatches(link, target)) continue
        previousIsDirectory = !info.isSymbolicLink()
        if (previousIsDirectory && !info.isDirectory()) {
          throw new Error(`Cannot project over a non-directory package: ${link}`)
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
      const suffix = randomUUID()
      const change = {
        link, target, previousIsDirectory,
        nextLink: `${link}.dsh-next-${suffix}`,
        oldLink: `${link}.dsh-previous-${suffix}`,
        state: { previousTarget: undefined, movedOld: false, installedNew: false }
      }
      // Record before placement so even a partially failed switch is undone.
      switches.push(change)
      await mkdir(dirname(link), { recursive: true })
      await placeProfilePackageLink({ symlink, rename, unlink, readlink }, {
        platform: process.platform, ...change
      }, change.state)
      if (!(await profileLinkMatches(link, target))) {
        throw new Error(`Plugin link switch did not select ${pluginName}`)
      }
    }
    // All package entries commit together with the manifest. Retain old real
    // directories and links until its atomic publication has succeeded.
    bundles = await syncProfileManifest(dir, enabled, linkSpecs, manifestState)
  } catch (error) {
    const failures = [error]
    for (const change of [...switches].reverse()) {
      try {
        if (change.state.installedNew) await rm(change.link, { force: true })
        if (change.state.movedOld) {
          if (change.state.previousTarget !== undefined) {
            await symlink(change.state.previousTarget, change.link, 'junction')
          } else {
            await rename(change.oldLink, change.link)
          }
        }
      } catch (restoreError) {
        failures.push(new Error(`Previous package retained at ${change.oldLink}`, { cause: restoreError }))
      }
    }
    if (failures.length > 1) throw new AggregateError(failures, 'Generation projection rollback failed')
    throw error
  } finally {
    for (const change of switches) {
      // A failed temporary-link cleanup must not obscure a switch/rollback error.
      await rm(change.nextLink, { force: true }).catch(() => {})
    }
  }
  for (const change of switches) {
    // Publication is committed. A locked backup may remain for later cleanup;
    // its bytes are no longer the active Profile package.
    await rm(change.oldLink, { force: true, recursive: change.previousIsDirectory }).catch(() => {})
  }
  // Pruning before commit would lose disabled links if manifest publication fails.
  const unlinked = await pruneStaleGenerationLinks(modulesDir, enabled, dshHome)
  return { linked, unlinked, bundles }
}

/**
 * Compare junction target spellings, including Windows device prefixes.
 * This is only an identity check; publication must also open the manifest
 * through the link, because a redirected target can name inaccessible bytes.
 */
export function windowsJunctionTargets(linkPath, readLinkResult, expectedPath) {
  const linked = win32.resolve(win32.dirname(linkPath), stripWin32DevicePrefix(readLinkResult))
  return normalizeWindowsPath(linked) === normalizeWindowsPath(expectedPath)
}

function stripWin32DevicePrefix(value) {
  const text = value.replaceAll('/', '\\')
  if (text.startsWith('\\\\?\\UNC\\') || text.startsWith('\\??\\UNC\\')) return `\\\\${text.slice(8)}`
  if (text.startsWith('\\\\?\\') || text.startsWith('\\??\\')) return text.slice(4)
  return text
}

function normalizeWindowsPath(value) {
  const normalized = win32.normalize(stripWin32DevicePrefix(value))
  const root = win32.parse(normalized).root
  const trimmed = normalized.length > root.length && normalized.endsWith('\\')
    ? normalized.slice(0, -1)
    : normalized
  return trimmed.toLowerCase()
}

async function profileLinkMatches(link, target) {
  const canonicalTarget = await realpath(target)
  if (process.platform !== 'win32') return (await realpath(link)) === canonicalTarget
  const info = await lstat(link)
  if (!info.isSymbolicLink()) return (await realpath(link)) === canonicalTarget
  const linked = await readlink(link)
  if (!windowsJunctionTargets(link, linked, canonicalTarget)) return false
  return await readFile(join(link, 'package.json'), 'utf8') ===
    await readFile(join(canonicalTarget, 'package.json'), 'utf8')
}

/**
 * Point `link` at `target`, recording each step `state` must undo.
 *
 * Other platforms stage a symlink and rename it into place. Windows creates
 * the junction at the final path, targeting the prevalidated physical path.
 * Publication also checks that the manifest is readable through that link.
 *
 * @param {{ symlink: Function, rename: Function, unlink: Function, readlink: Function }} fs
 * @param {{ platform: NodeJS.Platform, link: string, target: string, previousIsDirectory: boolean, nextLink: string, oldLink: string }} options
 * @param {{ previousTarget?: string, movedOld: boolean, installedNew: boolean }} state
 */
export async function placeProfilePackageLink(fs, options, state) {
  const { platform, link, target, previousIsDirectory, nextLink, oldLink } = options
  if (platform === 'win32') {
    try {
      if (!previousIsDirectory) {
        try {
          state.previousTarget = await fs.readlink(link)
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error
        }
        try {
          await fs.unlink(link)
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error
        }
        if (state.previousTarget !== undefined) state.movedOld = true
      } else {
        await fs.rename(link, oldLink)
        state.movedOld = true
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await fs.symlink(target, link, 'junction')
    state.installedNew = true
    return
  }
  await fs.symlink(target, nextLink, 'dir')
  try {
    await fs.rename(link, oldLink)
    state.movedOld = true
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  await fs.rename(nextLink, link)
  state.installedNew = true
}

/**
 * Publish one installed plugin through the existing profile path before the
 * market reads it. The caller holds the registry lock and restores desired
 * on failure. Live callers move only links; both generations stay intact.
 * A stopped Harness may also replace a legacy real directory transactionally.
 */
export async function publishInstalledGeneration(dshHome, pluginName, profile = 'web', { allowRealDirectory = false, syncBundles = false } = {}) {
  const { dir, manifestState, enabled, targets, linkSpecs } =
    await prepareGenerationProjection(dshHome, profile)
  const target = targets.get(pluginName)
  if (target === undefined) throw new Error(`No enabled generation for ${pluginName}`)
  const link = join(dir, 'node_modules', pluginName)
  const suffix = randomUUID()
  const nextLink = `${link}.dsh-next-${suffix}`
  const oldLink = `${link}.dsh-previous-${suffix}`
  let previousIsDirectory = false
  const placed = { previousTarget: undefined, movedOld: false, installedNew: false }
  await mkdir(dirname(link), { recursive: true })
  try {
    try {
      const info = await lstat(link)
      previousIsDirectory = !info.isSymbolicLink()
      if (previousIsDirectory && (!allowRealDirectory || !info.isDirectory())) {
        throw Object.assign(new Error(`Cannot switch a non-link plugin directory: ${link}`), {
          code: REAL_DIRECTORY_IN_PLACE
        })
      }
      if (await profileLinkMatches(link, target)) {
        const bundles = await syncProfileManifest(dir, enabled, linkSpecs, manifestState, { syncBundles })
        return { plugins: [pluginName], bundles }
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await placeProfilePackageLink(
      { symlink, rename, unlink, readlink },
      { platform: process.platform, link, target, previousIsDirectory, nextLink, oldLink },
      placed
    )
    // Validate through the public profile path, exactly where the market reads.
    if (!(await profileLinkMatches(link, target))) throw new Error(`Plugin link switch did not select ${pluginName}`)
    const bundles = await syncProfileManifest(dir, enabled, linkSpecs, manifestState, { syncBundles })
    // Old plugin bytes remain in their generation for already-loaded modules.
    await rm(oldLink, { force: true, recursive: previousIsDirectory }).catch(() => {})
    return { plugins: [pluginName], bundles }
  } catch (error) {
    try {
      if (placed.installedNew) await rm(link, { force: true })
      if (placed.movedOld) {
        if (placed.previousTarget !== undefined) await symlink(placed.previousTarget, link, 'junction')
        else await rename(oldLink, link)
      }
    } catch (restoreError) {
      throw new AggregateError([error, restoreError], `Plugin switch failed; previous link retained at ${oldLink}`)
    }
    throw error
  } finally {
    await rm(nextLink, { force: true }).catch(() => {})
  }
}

/** Publish removal metadata without unlinking files still used by Harness. */
export async function publishGenerationManifest(dshHome, profile = 'web', { syncBundles = false } = {}) {
  const { dir, manifestState, enabled, linkSpecs } =
    await prepareGenerationProjection(dshHome, profile)
  const bundles = await syncProfileManifest(dir, enabled, linkSpecs, manifestState, {
    syncBundles
  })
  return { plugins: [...enabled.keys()], bundles }
}

/**
 * Expose only generation links whose Profile path does not exist yet.
 *
 * dsh-market validates a successful add against node_modules before it
 * returns control to the user. A brand-new path has no Windows replacement
 * conflict, so it is safe to create for that validation. An existing path is
 * never touched here: updates keep running from the old generation until the
 * next cold start replaces the link.
 */
export async function exposeMissingGenerationLinks(dshHome, profile = 'web') {
  const { dir, manifestState, enabled, targets } = await prepareGenerationProjection(dshHome, profile)
  const modulesDir = join(dir, 'node_modules')
  const linked = []
  for (const [pluginName] of enabled) {
    const linkPath = join(modulesDir, pluginName)
    const target = targets.get(pluginName)
    if (target === undefined && manifestState.disabledPlugins.has(pluginName)) continue
    if (target === undefined) throw new Error(`Enabled generation target was not prevalidated: ${pluginName}`)
    try {
      const info = await lstat(linkPath)
      if (!info.isSymbolicLink()) continue
      const current = await readlink(linkPath).catch(() => '')
      const currentTarget = current === '' ? '' : resolve(dirname(linkPath), current)
      if (currentTarget === target) continue
      const activeBundles = manifestState.manifest.dsh?.profile?.bundles ?? []
      // A generation link left by a rejected/uninstalled pre-restart add is
      // safe to replace on retry: it is neither composed nor desired. Never
      // use this path for an active bundle or for a link another owner wrote.
      if (activeBundles.includes(pluginName) || !currentTarget.includes(GENERATION_LINK_MARKER)) {
        continue
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await ensureDirLink(linkPath, target)
    linked.push(pluginName)
  }
  return linked
}

async function prepareGenerationProjection(dshHome, profile) {
  const dir = profileDir(dshHome, profile)
  // Validate the authoritative Profile manifest before touching links. A
  // malformed or temporarily unreadable existing file must never be mistaken
  // for an empty Profile and overwritten with a reduced generated manifest.
  const manifestState = await readProfileManifest(dir)
  // Desired packages remain installed even when their activation switch is off.
  const enabled = await resolveEnabledGenerations(dshHome)
  const disabled = new Set(await readDisabledPlugins(dir).catch(() => []))
  manifestState.disabledPlugins = disabled
  const targets = new Map()
  for (const [pluginName, generation] of enabled) {
    try {
      targets.set(pluginName, await validateEnabledGenerationTarget(pluginName, generation))
    } catch (error) {
      if (!disabled.has(pluginName)) throw error
      // Keep the installed inventory/previous link for a disabled broken package,
      // so Plugin Manager can diagnose or remove it without blocking startup.
    }
  }
  const linkSpecs = new Map()
  for (const [pluginName, generation] of enabled) {
    const target = targets.get(pluginName) ?? resolve(generation.directory, 'node_modules', pluginName)
    // This path belongs only to pnpm's root override. The market reads the
    // ordinary dependency version written below and never sees it.
    linkSpecs.set(pluginName, `link:${relative(dir, target).split('\\').join('/')}`)
  }
  return { dir, manifestState, enabled, targets, linkSpecs }
}

/**
 * Remove links this projector wrote for plugins that are no longer installed. A
 * link is ours if it is a symlink whose target sits under the generations
 * tree; a real directory or a pnpm link elsewhere is never touched.
 */
async function pruneStaleGenerationLinks(modulesDir, enabled, dshHome) {
  const live = registryLayout(dshHome).generations
  const roots = [live, registryLayout(await realpath(dshHome)).generations]
  try { roots.push(await realpath(live)) } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const removed = []

  const scan = async (base, prefix) => {
    let entries
    try {
      entries = await readdir(base, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    for (const entry of entries) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = join(base, entry.name)
      if (entry.name.startsWith('@') && !prefix) {
        if (entry.isDirectory()) await scan(full, entry.name)
        continue
      }
      if (!entry.isSymbolicLink()) continue
      const target = resolve(base, await readlink(full))
      const owned = roots.some(root => {
        const [id] = relative(root, target).split(sep)
        return id && id !== '..' && !isAbsolute(id) && relative(join(root, id, 'node_modules', name), target) === ''
      })
      if (owned && !enabled.has(name)) {
        await unlink(full)
        removed.push(name)
      }
    }
  }

  await scan(modulesDir, '')
  return removed
}

/**
 * Rewrite the app-boot bundle list, the market-facing dependency versions,
 * and pnpm's private generation overrides. A small marker records the fields
 * Desktop owns so a disabled generation can be removed after a crash without
 * guessing whether an ordinary version dependency belongs to the user.
 */
async function syncProfileManifest(
  dir,
  enabled,
  linkSpecs,
  manifestState,
  { syncBundles = true } = {}
) {
  const manifestPath = join(dir, 'package.json')
  const { current, manifest, disabledPlugins = new Set() } = manifestState

  const previousProjection = manifest.dsh?.desktop?.generationProjection
  const previousPlugins = previousProjection?.version === PROJECTION_VERSION &&
      typeof previousProjection.plugins === 'object' && previousProjection.plugins !== null
    ? previousProjection.plugins
    : {}
  const managedBundles = new Set(Object.keys(previousPlugins))

  // Real profile dependencies carry through unchanged. Previous generation
  // entries are removed using the explicit ownership marker, then enabled
  // generations are written back at their actual installed versions.
  const currentDeps = manifest.dependencies ?? {}
  const dependencies = { ...currentDeps }
  for (const name of Object.keys(previousPlugins)) {
    delete dependencies[name]
  }
  // Migrate the pre-version-projection shape even when it predates the marker.
  for (const [name, spec] of Object.entries(dependencies)) {
    if (typeof spec === 'string' && spec.includes('.generations/live/')) {
      managedBundles.add(name)
      delete dependencies[name]
    }
  }

  const currentOverrides = manifest.pnpm?.overrides ?? {}
  const overrides = { ...currentOverrides }
  for (const [name, state] of Object.entries(previousPlugins)) {
    if (state?.previousOverride?.present && typeof state.previousOverride.value === 'string') {
      overrides[name] = state.previousOverride.value
    } else {
      delete overrides[name]
    }
  }
  // Clean up an old managed override even if the marker was lost.
  for (const [name, spec] of Object.entries(overrides)) {
    if (typeof spec === 'string' && spec.includes('.generations/live/')) {
      managedBundles.add(name)
      delete overrides[name]
    }
  }

  const projectedPlugins = {}
  for (const [name, generation] of enabled) {
    const previous = previousPlugins[name]
    const currentOverride = currentOverrides[name]
    const previousOverride = previous?.previousOverride ?? (
      typeof currentOverride === 'string' && !currentOverride.includes('.generations/live/')
        ? { present: true, value: currentOverride }
        : { present: false }
    )
    dependencies[name] = generation.version
    overrides[name] = linkSpecs.get(name)
    projectedPlugins[name] = {
      generationId: generation.id,
      visibleVersion: generation.version,
      previousOverride
    }
  }

  // Only generation-owned selections are derived here. Host-provided optional
  // bundles have no Profile dependency and must keep the user's selection.
  // Heal bundle-declaring Profile dependencies as before; missing declarations
  // otherwise make the consistency check request a restart on every launch.
  // Drop retired selections even during metadata-only publication, before their
  // ownership markers disappear and a later projection treats them as user-owned.
  let bundles = (manifest.dsh?.profile?.bundles ?? []).filter((name) =>
    IN_BOX_BUNDLES.has(name) || !managedBundles.has(name) || enabled.has(name)
  )
  if (syncBundles) {
    const declaredBundles = [...new Set(bundles.filter((name) =>
      IN_BOX_BUNDLES.has(name) || (!managedBundles.has(name) && !enabled.has(name))
    ))]
    for (const name of Object.keys(dependencies)) {
      if (declaredBundles.includes(name) || enabled.has(name) || disabledPlugins.has(name)) continue
      if (await declaresBundle(join(dir, 'node_modules', name))) declaredBundles.push(name)
    }
    const pluginNames = [...enabled.keys()].sort()
    bundles = [...declaredBundles, ...pluginNames]
  }

  bundles = bundles.filter(name => !disabledPlugins.has(name))

  const desktop = {
    ...(manifest.dsh?.desktop ?? {})
  }
  if (Object.keys(projectedPlugins).length > 0) {
    desktop.generationProjection = {
      version: PROJECTION_VERSION,
      plugins: projectedPlugins
    }
  } else {
    delete desktop.generationProjection
  }
  const pnpm = {
    ...(manifest.pnpm ?? {})
  }
  if (Object.keys(overrides).length > 0) pnpm.overrides = overrides
  else delete pnpm.overrides
  const dsh = {
    ...manifest.dsh,
    profile: {
      ...(manifest.dsh?.profile ?? {}),
      bundles
    }
  }
  if (Object.keys(desktop).length > 0) dsh.desktop = desktop
  else delete dsh.desktop
  const next = {
    ...manifest,
    dependencies,
    dsh
  }
  if (Object.keys(pnpm).length > 0) next.pnpm = pnpm
  else delete next.pnpm

  const body = `${JSON.stringify(next, undefined, 2)}\n`
  // Only touch the file when it actually changes. The projection runs every
  // launch; rewriting an identical manifest churns its mtime and breaks the
  // `.install-complete` fingerprint for no reason.
  if (current !== body) {
    const temporary = `${manifestPath}.${process.pid}.${Date.now()}.tmp`
    try {
      await writeFile(temporary, body, 'utf8')
      await replaceExistingFile(temporary, manifestPath)
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined)
    }
  }

  return bundles
}
