import { realpath } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PLUGIN_ISOLATION_BEGIN,
  PLUGIN_ISOLATION_END,
  PLUGIN_RUNTIME_OWNER_PREFIX,
  parsePluginRuntimeOwner,
  type PluginStartupFailure
} from '../../shared/plugin-startup-failure'
import { COMPUTER_USE_PACKAGE_NAMES, COMPUTER_USE_SWITCH, computerUseFailureNamed } from '../profile/computer-use-identity'
import {
  bundleRecoveryHints,
  isThirdPartyPackageName,
  profilePackageJsonPath
} from '../recovery/plugin-recovery'
import { startupRecoveryTargets } from './startup-recovery'

// A V8 frame ends its location with `:line:column`. Reading up to that suffix
// keeps spaces and parentheses, as in `Application Support` or `Program Files (x86)`.
const FRAME_LOCATION = /[\s(]((?:file:\/\/|[\\/]|[A-Za-z]:[\\/]).*?):\d+(?::\d+)?(?=[),]|\s*$)/u
const REQUIRED_CLIENT_MODULES: ReadonlySet<string> = new Set([
  '@deepseek-ai/dsh-client-modules',
  '@deepseek-ai/dsh-api-session-controller',
  '@deepseek-ai/dsh-client-ui-renderer',
  '@deepseek-ai/dsh-client-ui-layout',
  '@deepseek-ai/dsh-client-ui-session',
  '@deepseek-ai/dsh-client-ui-session-status',
  '@deepseek-ai/dsh-client-ui-chat',
  '@deepseek-ai/dsh-client-ui-sidebar'
])

/** Accept the legacy text form and the current structured browser report. */
export function readWebBootFailure(payload: unknown): { message: string; failures: PluginStartupFailure[] } | undefined {
  const report = typeof payload === 'string' ? { message: payload } : payload
  if (!report || typeof report !== 'object' || Array.isArray(report) || !('message' in report)) return undefined
  const { message } = report
  if (typeof message !== 'string' || !message || message.length > 20_000) return undefined
  const entries = typeof payload === 'string'
    ? [...message.matchAll(/@deepseek-ai\/[A-Za-z0-9._-]+|[A-Za-z0-9._-]+\/client/gu)].map(match => match[0])
    : 'entries' in report && Array.isArray(report.entries)
      ? report.entries.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : []
  return {
    message,
    failures: [...new Set(entries)].map(entryId => ({
      stage: 'apply', entryId, packageName: entryId, message, chain: [], required: REQUIRED_CLIENT_MODULES.has(entryId)
    }))
  }
}

export interface PluginFailureIdentifyOptions {
  message?: string
  diagnostic?: string
  installed?: readonly string[]
  pluginFailures?: readonly PluginStartupFailure[]
  dshHome?: string
  profile?: string
}

export interface PluginIdentifyResult {
  plugins: string[]
  certain: boolean
}

function unique(names: readonly string[]): string[] {
  return [...new Set(names.filter(name => name.length > 0))]
}

function installedThirdParty(name: string | undefined, installed: ReadonlySet<string>): name is string {
  return name !== undefined && installed.has(name) && isThirdPartyPackageName(name)
}

function ownersFromFailures(
  failures: readonly PluginStartupFailure[],
  installed: ReadonlySet<string>
): string[] {
  return unique(failures.flatMap(failure => {
    const owner = failure.owner?.packageName
    return installedThirdParty(owner, installed) ? [owner] : []
  }))
}

/** The recovery page may act on every target at once. Never turn competing
 * guesses into a batch disable, even when each guess is individually plausible. */
function hint(names: readonly string[] = []): PluginIdentifyResult {
  const plugins = unique(names)
  return { plugins: plugins.length === 1 ? plugins : [], certain: false }
}

/** The file a stack frame points at, for both raw paths and file URLs. */
function framePath(line: string): string | undefined {
  const location = FRAME_LOCATION.exec(line)?.[1]
  if (location === undefined || !location.startsWith('file://')) return location
  try {
    return fileURLToPath(location)
  } catch {
    // A truncated or foreign-platform URL cannot name an installed plugin; its text can still name a core package.
    return location
  }
}

async function realPath(path: string): Promise<string | undefined> {
  try {
    return await realpath(path)
  } catch {
    return undefined
  }
}

function isInside(root: string, path: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
}

interface StackFrame {
  plugins: string[]
  verified: boolean
}

async function pluginRoots(
  dshHome: string,
  profile: string,
  installed: readonly string[]
): Promise<Array<{ plugin: string, directory: string, unresolved: string }>> {
  const profileDirectory = dirname(profilePackageJsonPath(dshHome, profile))
  const roots = await Promise.all(installed.filter(isThirdPartyPackageName).map(async plugin => {
    const unresolved = join(profileDirectory, 'node_modules', plugin)
    const directory = await realPath(unresolved)
    return directory === undefined ? undefined : { plugin, directory, unresolved }
  }))
  return roots.filter((root): root is { plugin: string, directory: string, unresolved: string } => root !== undefined)
}

async function matchFrame(
  candidate: string,
  roots: ReadonlyArray<{ plugin: string, directory: string, unresolved: string }>
): Promise<StackFrame> {
  // A deleted file can still supply a hint, but only an existing physical path
  // under one installed root can authorize a skip. Links can point outside it.
  const resolved = await realPath(candidate)
  const plugins = roots.filter(root => resolved === undefined
    ? isInside(root.unresolved, candidate) || isInside(root.directory, candidate)
    : isInside(root.directory, resolved)
  ).map(root => root.plugin)
  return { plugins, verified: resolved !== undefined && plugins.length === 1 }
}

async function stackFrames(
  dshHome: string,
  profile: string,
  text: string,
  installed: readonly string[]
): Promise<StackFrame[]> {
  if (!/^\s*at\s/mu.test(text)) return []
  const roots = await pluginRoots(dshHome, profile, installed)
  const frames: StackFrame[] = []
  for (const line of text.split(/\r?\n/u)) {
    if (!/^\s*at\s/u.test(line)) continue
    const candidate = framePath(line)
    // A lower plugin frame can be the caller of an unrelated failing listener.
    frames.push(candidate === undefined ? { plugins: [], verified: false } : await matchFrame(candidate, roots))
  }
  return frames
}

function stripIsolationReports(text: string): string {
  const begin = PLUGIN_ISOLATION_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const end = PLUGIN_ISOLATION_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const paired = text.replace(new RegExp(`${begin}[\\s\\S]*?${end}`, 'gu'), '')
  if (paired.includes(PLUGIN_ISOLATION_BEGIN) || !paired.includes(PLUGIN_ISOLATION_END)) return paired
  return paired.slice(paired.lastIndexOf(PLUGIN_ISOLATION_END) + PLUGIN_ISOLATION_END.length)
}

function crashHeadline(message: string): string {
  const match = /^(dsh desktop host (?:exited with \d+|stopped))(?::\s*|\s*$)/u.exec(message)
  return match?.[1] ?? message
}

function crashRelevantText(text: string): string {
  const stripped = stripIsolationReports(text)
  const owner = stripped.lastIndexOf(PLUGIN_RUNTIME_OWNER_PREFIX)
  // A fatal report can follow other plugins' warning stacks in stderr. Keep
  // the owner hint but never promote an earlier warning stack to crash evidence.
  const fatal = [...stripped.matchAll(/: fatal (?:load failure|uncaught exception):/gu)].at(-1)
  if (fatal !== undefined && fatal.index > owner) {
    const hint = owner < 0 ? '' : stripped.slice(owner, fatal.index).split('\n', 1)[0]
    return `${hint}\n${stripped.slice(fatal.index)}`
  }
  return owner >= 0 ? stripped.slice(owner) : stripped
}

function crashDecision(
  runtimeOwner: string | undefined,
  frames: readonly StackFrame[],
  installed: ReadonlySet<string>
): PluginIdentifyResult | undefined {
  const runtime = installedThirdParty(runtimeOwner, installed) ? runtimeOwner : undefined
  const stack = unique(frames.flatMap(frame => frame.plugins))
  // ALS records the triggering context, not necessarily the listener that threw.
  if (stack.length > 0) {
    const certain = frames[0]?.verified === true && stack.length === 1 &&
      (runtimeOwner === undefined || runtimeOwner === stack[0])
    return certain ? { plugins: stack, certain } : hint(stack)
  }
  if (runtime !== undefined) return { plugins: [runtime], certain: false }
  if (runtimeOwner !== undefined || frames.length > 0) return { plugins: [], certain: false }
  return undefined
}

function identifyFromFailures(
  failures: readonly PluginStartupFailure[],
  installedSet: ReadonlySet<string>
): PluginIdentifyResult | undefined {
  if (failures.length === 0) return undefined
  // The Host owns the required set. Unclassified core packages in legacy
  // diagnostics must not let an unrelated optional failure win attribution.
  const required = failures.filter(row => row.required === true)
  if (!required.length) {
    const unknown = failures.filter(row => row.required === undefined)
    if (failures.length > 1 && unknown.some(row => !row.owner && !row.packageName)) return hint()
    required.push(...unknown.filter(row => [row.packageName, row.owner?.packageName].some(
      name => name !== undefined && !isThirdPartyPackageName(name)
    )))
  }
  const scoped = required.length > 0 ? required : failures
  const owned = ownersFromFailures(scoped, installedSet)
  if (owned.length > 0) return { plugins: owned, certain: true }
  // Anchored installation entries may carry a resolved URL instead of a bare
  // child package name. Trust the audited layer owner, not a pathname match.
  if (installedSet.has(COMPUTER_USE_SWITCH) && scoped.every(row =>
    row.stage !== 'skipped' && row.stage !== 'restart-required' && (
      (row.shipped === true && row.owner?.packageName === COMPUTER_USE_SWITCH) ||
      (row.packageName && COMPUTER_USE_PACKAGE_NAMES.has(row.packageName))
    )
  )) return hint([COMPUTER_USE_SWITCH])
  if (required.length > 0) {
    const modifiers = required.flatMap(failure =>
      (failure.modifiedBy ?? []).filter(name => installedThirdParty(name, installedSet)))
    if (modifiers.length > 0) return hint(modifiers)
    const waiting = required.some(failure =>
      failure.stage === 'activate' || (failure.message ?? '').includes('waiting for')
    )
    if (waiting) {
      return hint(ownersFromFailures(failures.filter(failure => failure.stage === 'hang'), installedSet))
    }
    return { plugins: [], certain: false }
  }
  return undefined
}

/**
 * Identify installed third-party plugins from the most reliable evidence first.
 * `certain` is false when the plugin is only a possible cause.
 */
export async function identifyStartupRecovery(
  options: PluginFailureIdentifyOptions
): Promise<PluginIdentifyResult> {
  const installed = options.installed ?? []
  const installedSet = new Set(installed)
  const failures = options.pluginFailures ?? []
  const diagnostic = options.diagnostic ?? ''
  const message = options.message ?? ''
  const text = [crashHeadline(message), diagnostic].filter(part => part.length > 0).join('\n')
  const crashText = crashRelevantText(text)

  const fromFailures = identifyFromFailures(failures, installedSet)
  if (fromFailures !== undefined) return fromFailures

  // An explicit loader failure can have ordinary Node frames. Match the
  // controlled package in the failure sentence, never a path on the stack.
  if (!failures.length && installedSet.has(COMPUTER_USE_SWITCH) && computerUseFailureNamed(crashText)) {
    return hint(startupRecoveryTargets(crashHeadline(message), installed, crashText))
  }

  const runtime = parsePluginRuntimeOwner(crashText)?.packageName
  if (options.dshHome !== undefined && options.profile !== undefined) {
    const frames = await stackFrames(options.dshHome, options.profile, crashText, installed)
    const decided = crashDecision(runtime, frames, installedSet)
    if (decided !== undefined) return decided
    if (failures.length > 0) {
      const names = failures.flatMap(failure => [failure.packageName, ...(failure.chain ?? []).map(row => row.packageName)])
        .filter((name): name is string => typeof name === 'string')
      const ids = failures.flatMap(failure => failure.entryId === undefined ? [] : [failure.entryId])
      const matches = await bundleRecoveryHints(dirname(profilePackageJsonPath(options.dshHome, options.profile)), installed, names, ids)
      return hint([...matches, ...names.filter(name => installedThirdParty(name, installedSet))])
    }
  } else if (installedThirdParty(runtime, installedSet)) {
    return { plugins: [runtime], certain: false }
  }

  return hint(startupRecoveryTargets(crashHeadline(message), installed, crashText))
}

/** Startup audit findings belong on the repair page; only an unambiguous
 * runtime crash stack may trigger an unattended restart. */
export function autoRestartPlugin(result: PluginIdentifyResult, options: PluginFailureIdentifyOptions): string | undefined {
  if ((options.pluginFailures?.length ?? 0) > 0 || options.dshHome === undefined || options.profile === undefined) return undefined
  // A bare exit carries a bounded tail of stderr, not necessarily the crash.
  // Never act on an earlier warning when an unrelated process exit follows.
  if (/^dsh desktop host (?:exited with |stopped)/u.test(options.message ?? '') &&
      !/: fatal (?:load failure|uncaught exception):/u.test(stripIsolationReports(options.diagnostic ?? ''))) return undefined
  return result.certain && result.plugins.length === 1 ? result.plugins[0] : undefined
}
