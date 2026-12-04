import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import {
  HIDE_CONSOLE_BOOTSTRAP_ENV,
  hideConsoleCmdAssignment,
  hideConsoleImportArguments
} from 'dsh-desktop-market-installer/windows-hide-console'

/** Windows stores PATH under whichever casing the registry used. */
export function resolveEnvironmentPath(
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): string {
  if (platform !== 'win32') return environment.PATH ?? ''
  const direct = environment.Path ?? environment.PATH
  if (direct !== undefined) return direct
  for (const [name, value] of Object.entries(environment)) {
    if (/^path$/iu.test(name) && value !== undefined) return value
  }
  return ''
}

const PROFILE = 'web'
const TERMINATION_GRACE_MS = 500
const OPERATION_TIMEOUT_MS = 15 * 60 * 1000
/**
 * The ceiling on a repair, not its budget. What actually ends a stalled repair
 * is {@link IDLE_TIMEOUT_MS}; this only stops a run that keeps producing
 * progress forever.
 *
 * It used to be five minutes of wall clock, which on Windows was less than a
 * healthy install takes: `clone` is a reflink, NTFS has none, so every package
 * is copied out of the store file by file with a virus scanner in the path.
 * The kill then landed mid-rename and left exactly the damaged directories
 * that trigger the next repair — each launch clearing more than the last.
 */
const REPAIR_CAP_MS = 30 * 60 * 1000
/** How long a run may show no sign of progress before it is considered stalled. */
const IDLE_TIMEOUT_MS = 2 * 60 * 1000
/** How often progress is sampled from the filesystem. */
const PROGRESS_POLL_MS = 5 * 1000
/**
 * Depth of the progress walk, counted from `node_modules`: the virtual store, an
 * entry inside it, that entry’s `node_modules`, the package, and one level of
 * the package’s own contents — far enough that a copy in progress is visible.
 */
const PROGRESS_SCAN_DEPTH = 5
/** Directories one walk may visit, so sampling stays cheap on a large profile. */
const PROGRESS_SCAN_LIMIT = 1024
const MAX_OUTPUT_BYTES = 32 * 1024

export interface ProfilePluginCommandOptions {
  dshHome: string
  profile?: string
  dshEntryPath: string
  nodeExecutablePath: string
  pnpmEntryPath: string
  /**
   * The packaged lock-recovery runner. The shims below share a directory with
   * the ones the Harness-side installer writes, so leaving this out would
   * replace a runner-routed pnpm with a plain one and silently drop the
   * recovery until Harness next rewrote them.
   */
  pnpmRunnerPath?: string
  /**
   * Windows console-hide bootstrap. The `.cmd` shim restores it after package
   * commands scrub `DSH_*`, and the dsh CLI is started with `--import` so its
   * own `pnpm.cmd` child does not open a console.
   */
  hideConsoleBootstrapPath?: string
  environment?: NodeJS.ProcessEnv
}

/** What a package command needs besides the dsh entry: the runtime, pnpm and shims. */
export type PackageCommandRuntime = Omit<ProfilePluginCommandOptions, 'dshEntryPath'> & { dshEntryPath?: string }

export interface ProfilePluginCommandResult {
  ok: boolean
  detail?: string
  /** Descendants may still be writing; callers must not roll back their files. */
  mayStillBeRunning?: boolean
}

// Match Harness resolveProfileDir without importing its runtime into the main process.
function validateProfileName(profile: string): void {
  if (profile === '' || profile.includes('/') || profile.includes('\\')
    || profile === '.' || profile === '..' || profile === 'node_modules') {
    throw new Error(`Invalid profile name ${JSON.stringify(profile)}`)
  }
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

export function buildProfilePluginRemoveArguments(
  dshEntryPath: string,
  pluginName: string,
  workspaceRoot = false,
  profile = PROFILE
): string[] {
  validateProfileName(profile)
  return [
    dshEntryPath,
    'plugin',
    '--profile',
    profile,
    'remove',
    ...(workspaceRoot ? ['--workspace-root'] : []),
    pluginName
  ]
}

/**
 * Reinstall everything the profile manifest asks for. This runs before Harness
 * starts, which is the only moment the packages it would otherwise hold open
 * can be replaced — so it is also how a profile left damaged by an earlier
 * failure gets its packages back.
 *
 * The lockfile is explicitly allowed to move. This repair runs with CI set,
 * which is pnpm's signal to install with a frozen lockfile, and the profile it
 * has to repair is exactly the one where the lockfile cannot be trusted: a
 * `pnpm add` that fails while linking has already written the new version into
 * pnpm-lock.yaml while package.json still names the old one. Frozen there
 * fails on the divergence — `ERR_PNPM_OUTDATED_LOCKFILE` — which turns the one
 * path out of a damaged profile into another way to stay in it. The manifest
 * is what the profile is meant to be; the lockfile follows it.
 */
export function buildProfileInstallArguments(dshEntryPath: string, profile = PROFILE): string[] {
  validateProfileName(profile)
  return [dshEntryPath, 'plugin', '--profile', profile, 'install', '--no-frozen-lockfile']
}

export function buildPnpmShimCommand(options: PackageCommandRuntime): string[] {
  const runner =
    options.pnpmRunnerPath !== undefined && existsSync(options.pnpmRunnerPath)
      ? [options.pnpmRunnerPath]
      : []
  return [...runner, options.pnpmEntryPath]
}

export async function ensureProfilePnpmShim(options: PackageCommandRuntime): Promise<string> {
  validateProfileName(options.profile ?? PROFILE)
  const directory = join(options.dshHome, '.desktop-bin')
  await mkdir(directory, { recursive: true })
  const command = buildPnpmShimCommand(options)
  if (command.length === 1 && await profileHasGenerationProjection(options.dshHome, options.profile ?? PROFILE)) {
    throw new Error(
      'The generation-aware pnpm runner is unavailable; refusing to mutate the projected Profile.'
    )
  }

  if (process.platform === 'win32') {
    const hideConsoleAssignment = hideConsoleCmdAssignment(options.hideConsoleBootstrapPath)
    await writeFile(
      join(directory, 'pnpm.cmd'),
      `@chcp 65001 >nul\r\n@echo off\r\n@set ELECTRON_RUN_AS_NODE=1\r\n${hideConsoleAssignment}"${options.nodeExecutablePath}" ${command
        .map((part) => `"${part}"`)
        .join(' ')} %*\r\n`,
      'utf8'
    )
    await writeFile(
      join(directory, 'node.cmd'),
      `@chcp 65001 >nul\r\n@echo off\r\n@set ELECTRON_RUN_AS_NODE=1\r\n"${options.nodeExecutablePath}" %*\r\n`,
      'utf8'
    )
  } else {
    const pnpmPath = join(directory, 'pnpm')
    await writeFile(
      pnpmPath,
      `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexec ${shellQuote(options.nodeExecutablePath)} ${command
        .map(shellQuote)
        .join(' ')} "$@"\n`,
      { encoding: 'utf8', mode: 0o755 }
    )
    await chmod(pnpmPath, 0o755)
    const nodePath = join(directory, 'node')
    await writeFile(
      nodePath,
      `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexec ${shellQuote(options.nodeExecutablePath)} "$@"\n`,
      { encoding: 'utf8', mode: 0o755 }
    )
    await chmod(nodePath, 0o755)
  }

  return directory
}

async function profileHasGenerationProjection(dshHome: string, profile: string): Promise<boolean> {
  try {
    const manifest = JSON.parse(
      await readFile(join(dshHome, 'profiles', profile, 'package.json'), 'utf8')
    ) as {
      dsh?: { desktop?: { generationProjection?: { plugins?: unknown } } }
    }
    const plugins = manifest.dsh?.desktop?.generationProjection?.plugins
    return typeof plugins === 'object' && plugins !== null && Object.keys(plugins).length > 0
  } catch {
    return false
  }
}

export function buildProfilePluginCommandEnvironment(
  environment: NodeJS.ProcessEnv,
  shimDirectory: string,
  nodeExecutablePath: string,
  platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
  const result = { ...environment }
  // The runtime is the Electron executable on every platform (the macOS Helper),
  // which runs the dsh CLI and pnpm as Node only in this mode.
  result.ELECTRON_RUN_AS_NODE = '1'

  // The spread above keeps only the casing the OS block actually stores —
  // even for `process.env`, whose case-insensitivity does not survive a
  // copy — so the PATH read must be case-insensitive itself (issue #232).
  const currentPath = resolveEnvironmentPath(result)
  const parts = currentPath.split(delimiter).filter(Boolean)
  const additions = [shimDirectory, dirname(nodeExecutablePath)].filter(
    (directory) => !parts.includes(directory)
  )
  const nextPath = [...additions, currentPath].filter(Boolean).join(delimiter)
  result.PATH = nextPath
  if (platform === 'win32') result.Path = nextPath
  result.DSH_HOME = result.DSH_HOME ?? ''
  result.CI = 'true'
  result.NO_COLOR = '1'
  result.npm_config_side_effects_cache = 'false'
  result.PNPM_CONFIG_SIDE_EFFECTS_CACHE = 'false'
  return result
}

/**
 * Environment for a package command run by the main process: rewrites the
 * `.desktop-bin` shims for the current runtime first — an upgraded install may
 * still hold shims naming a runtime that no longer exists — and puts them on
 * PATH. pnpm adds only its own runtime's directory for lifecycle scripts, and
 * the Electron runtime ships no `node` there, so `node` in a dependency's
 * install script resolves only through this shim.
 */
export async function packageCommandEnvironment(options: PackageCommandRuntime): Promise<NodeJS.ProcessEnv> {
  const shimDirectory = await ensureProfilePnpmShim(options)
  const environment = buildProfilePluginCommandEnvironment(
    options.environment ?? process.env,
    shimDirectory,
    options.nodeExecutablePath
  )
  environment.DSH_HOME = options.dshHome
  if (options.hideConsoleBootstrapPath !== undefined) {
    environment[HIDE_CONSOLE_BOOTSTRAP_ENV] = options.hideConsoleBootstrapPath
  } else {
    delete environment[HIDE_CONSOLE_BOOTSTRAP_ENV]
  }
  return environment
}

/**
 * The line worth reporting from a failed run. dsh's own wrapper ("pnpm failed
 * in profile directory …") is always last and names no cause, so a line that
 * does name one wins — otherwise a failure reads as a dead end.
 */
export function diagnosticLine(output: string): string | undefined {
  const lines = output
    .trim()
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
  const named = lines.filter((line: string) =>
    /EPERM|EBUSY|EACCES|EEXIST|ENOTEMPTY|ENOENT|ERR_PNPM|error:/u.test(line)
  )
  return (named.at(-1) ?? lines.at(-1))?.slice(0, 800)
}

/**
 * A cheap signature of how far an install has got.
 *
 * stdout alone cannot answer this. These runs set CI and NO_COLOR, which
 * suppress pnpm's progress reporter, so a long copy and a hang look identical
 * from the pipe. The profile's `node_modules` is where the work lands, so its
 * shape is the signal.
 *
 * The walk starts at `node_modules`, not at the virtual store. This profile
 * sets `nodeLinker: hoisted`, so packages land directly under `node_modules`
 * and `.pnpm` holds nothing but a lockfile for the profile's whole life —
 * watching it would report a healthy install as motionless from the first
 * sample to the last. Starting a level up covers the hoisted layout and the
 * isolated one alike, since `.pnpm` is simply one of the entries walked.
 *
 * The shape also has to be sampled below the top level. A directory's mtime
 * moves only when its own entries change, so a package being copied file by
 * file — one package at a time, with child-concurrency pinned to 1 — leaves
 * everything above it untouched for as long as the copy takes. Reading that as
 * a stall would kill a healthy install mid-rename, which is how damaged
 * directories get made in the first place.
 *
 * Symlinks are skipped: pnpm's layout is mostly links into the store, they
 * lead back out of the tree, and none of them is where writing happens. The
 * walk is bounded rather than complete — a truncated walk that shifts between
 * samples reads as progress, which errs toward letting a run continue.
 * @returns a value to compare against the previous sample, never an error.
 */
export async function progressSignature(profileDirectory: string): Promise<string> {
  const root = join(profileDirectory, 'node_modules')
  const queue: Array<{ path: string; depth: number }> = [{ path: root, depth: 0 }]
  let directories = 0
  let latest = 0

  while (queue.length > 0 && directories < PROGRESS_SCAN_LIMIT) {
    const { path, depth } = queue.shift() as { path: string; depth: number }
    let entries
    try {
      entries = await readdir(path, { withFileTypes: true })
    } catch {
      continue
    }
    directories += 1

    try {
      const info = await stat(path)
      if (info.mtimeMs > latest) latest = info.mtimeMs
    } catch {
      // Gone between the two calls, which is itself the tree changing.
    }

    if (depth >= PROGRESS_SCAN_DEPTH) continue
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      queue.push({ path: join(path, entry.name), depth: depth + 1 })
    }
  }

  return `${directories}:${latest}`
}

async function killProcessTree(child: ReturnType<typeof spawn>): Promise<void> {
  const pid = child.pid
  if (!pid) return
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
        windowsHide: true,
        stdio: 'ignore'
      })
      const timer = setTimeout(() => {
        killer.kill('SIGKILL')
        killer.unref()
        resolve()
      }, TERMINATION_GRACE_MS * 2)
      const finish = (): void => {
        clearTimeout(timer)
        resolve()
      }
      killer.once('error', finish)
      killer.once('exit', finish)
    })
    return
  }
  const signalTree = (signal: NodeJS.Signals): void => {
    try {
      // The group can outlive its leader, so do not gate this on child.exitCode.
      process.kill(-pid, signal)
    } catch {
      // A group already gone needs no cleanup; fall back for a live leader.
      if (child.exitCode === null && child.signalCode === null) child.kill(signal)
    }
  }
  signalTree('SIGTERM')
  await new Promise<void>((resolve) => setTimeout(resolve, TERMINATION_GRACE_MS))
  signalTree('SIGKILL')
}

export async function removeProfilePluginWithDsh(
  options: ProfilePluginCommandOptions,
  pluginName: string,
  workspaceRoot = false
): Promise<ProfilePluginCommandResult> {
  return runProfileCommand(
    options,
    buildProfilePluginRemoveArguments(options.dshEntryPath, pluginName, workspaceRoot, options.profile),
    'Plugin removal',
    OPERATION_TIMEOUT_MS
  )
}

/**
 * Restore the profile's packages with Harness stopped.
 *
 * This sits between the user and their window, so it still has to give up
 * rather than leave a launch looking hung — but it gives up on silence, not on
 * the clock. A repair that is still writing packages is the opposite of a hung
 * one, and killing it was how a damaged profile got more damaged.
 * @param timeoutMs - the ceiling, reached only by a run that never stops
 * making progress.
 */
export async function installProfileDependenciesWithDsh(
  options: ProfilePluginCommandOptions,
  timeoutMs = REPAIR_CAP_MS
): Promise<ProfilePluginCommandResult> {
  return runProfileCommand(options, buildProfileInstallArguments(options.dshEntryPath, options.profile), 'Profile repair', timeoutMs)
}

async function runProfileCommand(
  options: ProfilePluginCommandOptions,
  commandArguments: string[],
  label: string,
  timeoutMs: number,
  idleTimeoutMs: number = IDLE_TIMEOUT_MS
): Promise<ProfilePluginCommandResult> {
  const requiredPaths = [
    options.dshEntryPath,
    options.nodeExecutablePath,
    options.pnpmEntryPath
  ]
  if (requiredPaths.some((path) => !existsSync(path))) {
    return { ok: false, detail: 'The bundled DSH, Node.js, or pnpm runtime was not found.' }
  }

  const profile = options.profile ?? PROFILE
  validateProfileName(profile)
  const profileDirectory = join(options.dshHome, 'profiles', profile)
  if (!existsSync(profileDirectory)) {
    return { ok: false, detail: `The ${profile} profile directory was not found.` }
  }

  try {
    const environment = await packageCommandEnvironment(options)

    const child = spawn(
      options.nodeExecutablePath,
      [...hideConsoleImportArguments(environment), ...commandArguments],
      {
        cwd: profileDirectory,
        env: environment,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32'
      }
    )
    // Observe completion before the first await below. A successful no-op
    // package command can exit while the initial filesystem signature is
    // being sampled; attaching the listener afterwards loses the one-shot
    // event and leaves Safe Mode waiting forever even though pnpm is gone.
    const completion = new Promise<
      | { exit: { code: number | null; signal: NodeJS.Signals | null } }
      | { error: Error }
    >((resolve) => {
      child.once('error', (error) => resolve({ error }))
      child.once('exit', (code, signal) => resolve({ exit: { code, signal } }))
    })

    let output = ''
    const append = (chunk: Buffer | string): void => {
      output = `${output}${chunk.toString()}`.slice(-MAX_OUTPUT_BYTES)
    }
    child.stdout?.on('data', append)
    child.stderr?.on('data', append)

    const started = Date.now()
    let lastProgress = started
    let signature = await progressSignature(profileDirectory)
    let expiry: 'idle' | 'cap' | undefined
    let expire: () => void = () => {}
    const expired = new Promise<{ timeout: true }>((resolve) => {
      expire = () => resolve({ timeout: true })
    })
    let finished = false

    const noteProgress = (): void => {
      lastProgress = Date.now()
    }
    child.stdout?.on('data', noteProgress)
    child.stderr?.on('data', noteProgress)

    const monitor = setInterval(() => {
      void (async () => {
        if (finished || expiry !== undefined) return
        const current = await progressSignature(profileDirectory)
        if (finished || expiry !== undefined) return
        if (current !== signature) {
          signature = current
          noteProgress()
        }
        const now = Date.now()
        if (now - started >= timeoutMs) expiry = 'cap'
        else if (now - lastProgress >= idleTimeoutMs) expiry = 'idle'
        else return
        expire()
      })()
    }, Math.max(1, Math.min(PROGRESS_POLL_MS, timeoutMs)))

    try {
      const outcome = await Promise.race([completion, expired])
      finished = true
      if ('timeout' in outcome || expiry !== undefined) {
        await killProcessTree(child)
        child.stdout?.destroy()
        child.stderr?.destroy()
        child.unref()
      }
      if ('error' in outcome) throw outcome.error
      if (expiry !== undefined) {
        return {
          ok: false,
          mayStillBeRunning: true,
          detail:
            expiry === 'idle'
              ? `${label} stalled: no progress for ${Math.round(idleTimeoutMs / 1000)}s.`
              : `${label} timed out after ${Math.round(timeoutMs / 60_000)} minutes.`
        }
      }
      if (!('exit' in outcome)) return { ok: false, mayStillBeRunning: true }
      const { exit } = outcome
      if (exit.signal !== null) {
        await killProcessTree(child)
        child.stdout?.destroy()
        child.stderr?.destroy()
      }
      if (exit.code !== 0) {
        const detail = diagnosticLine(output)
        return {
          ok: false,
          ...(exit.signal !== null ? { mayStillBeRunning: true } : {}),
          detail:
            detail ||
            `${label} exited with ${exit.signal ? `signal ${exit.signal}` : `code ${exit.code}`}.`
        }
      }
      return { ok: true }
    } finally {
      finished = true
      clearInterval(monitor)
    }
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error)
    }
  }
}
