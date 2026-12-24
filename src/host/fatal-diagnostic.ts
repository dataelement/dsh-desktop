import { StartupError } from './upstream-api'
import { readPluginStartupFailure, type PluginStartupFailure } from '../shared/plugin-startup-failure'

export const MAX_FATAL_DIAGNOSTIC_BYTES = 64 * 1024

function clip(text: string, byteLimit: number): string {
  if (Buffer.byteLength(text, 'utf8') <= byteLimit) return text
  const notice = '\n… (truncated)'
  const contentLimit = byteLimit - Buffer.byteLength(notice, 'utf8')
  let size = 0
  let end = 0
  // Iterate code points so neither an astral character nor its UTF-8 encoding is split.
  for (const character of text) {
    const nextSize = size + Buffer.byteLength(character, 'utf8')
    if (nextSize > contentLimit) break
    size = nextSize
    end += character.length
  }
  return text.slice(0, end) + notice
}

function scalar(value: unknown): string | number | boolean | null | undefined {
  if (typeof value === 'string') return clip(value, 512)
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'boolean' || value === null) return value
  return undefined
}

/** Selected fields retain Node resolution evidence without inspecting config or custom properties. */
function errorRow(value: unknown, relation: string): object {
  if (!(value instanceof Error)) {
    if (typeof value !== 'object' || value === null) return { relation, value: scalar(value) ?? String(value) }
    const row: Record<string, unknown> = { relation, type: 'non-Error cause' }
    for (const key of ['name', 'message', 'code', 'path', 'syscall']) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor !== undefined && 'value' in descriptor) row[key] = scalar(descriptor.value)
    }
    return row
  }
  const row: Record<string, unknown> = {
    relation, name: clip(value.name, 128), message: clip(value.message, 1024), stack: clip(value.stack ?? '', 1024)
  }
  for (const key of ['code', 'path', 'syscall']) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor !== undefined && 'value' in descriptor) row[key] = scalar(descriptor.value)
  }
  return row
}

function section(title: string, rows: readonly string[], budget: number): string {
  const output = [title]
  let size = Buffer.byteLength(title, 'utf8')
  let omitted = 0
  for (const row of rows) {
    const rowBytes = Buffer.byteLength(row, 'utf8')
    if (size + rowBytes + 100 > budget) { omitted++; continue }
    output.push(row)
    size += rowBytes + 1
  }
  if (omitted > 0) output.push('… (' + omitted + ' rows omitted by section budget)')
  return output.join('\n')
}

/**
 * Format immutable startup evidence within a 64 KiB UTF-8 budget. Configuration values, service instances and logger
 * arguments are excluded. The existing parent-side redactHostOutput/redactFatalText remains the
 * final redaction entrypoint before persistence, upload or display.
 */
export function formatFatalDiagnostic(error: unknown): string {
  const errors: string[] = []
  const entries: string[] = []
  const services: string[] = []
  const plugins: string[] = []
  const sources: string[] = []
  const seen = new Set<unknown>()
  const queue: { value: unknown; relation: string }[] = [{ value: error, relation: 'original' }]
  let visited = 0
  while (queue.length > 0 && visited < 128) {
    const item = queue.shift()
    if (item === undefined) break
    const { value, relation } = item
    if (seen.has(value)) continue
    seen.add(value)
    visited++
    errors.push(JSON.stringify(errorRow(value, relation)))
    if (value instanceof StartupError) {
      if (value.startup !== undefined) sources.push('Configuration file: ' + clip(value.startup.configurationPath, 2048))
      for (const entry of value.entries) {
        const outcome = entry.outcome
        const failure = readLoaderFailure((entry as { failure?: unknown }).failure)
        entries.push(JSON.stringify({
          id: clip(entry.id, 512), module: clip(entry.module, 1024), required: entry.required,
          fiberState: entry.fiberState, outcome: outcome.kind,
          ...(outcome.kind === 'pending' ? { missing: outcome.missing.map(name => clip(name, 256)) }
            : { phase: outcome.phase }),
          ...(failure?.owner?.packageName === undefined ? {} : { owner: clip(failure.owner.packageName, 256) }),
          ...(failure?.stage === undefined ? {} : { stage: clip(failure.stage, 64) })
        }))
        if (outcome.kind === 'failed') queue.push({ value: outcome.error, relation: 'entry ' + clip(entry.id, 256) })
      }
      const composition = value.composition
      if (composition === undefined) sources.push('Startup composition diagnostic unavailable.')
      else {
        sources.push('Omitted plugin rows: ' + composition.omittedPlugins
          + '; omitted missing-service observations: ' + composition.omittedServices + '.')
        sources.push('Providers are observed registrations; an empty list means unknown. Source identifies the Loader tree, not the overriding patch.')
        const sourceIndexes = new Map<string, number>()
        for (const plugin of composition.plugins) {
          if (!sourceIndexes.has(plugin.source)) {
            const index = sourceIndexes.size
            sourceIndexes.set(plugin.source, index)
            sources.push(JSON.stringify({ index, source: clip(plugin.source, 2048) }))
          }
        }
        for (const service of composition.services) services.push(JSON.stringify({
          consumer: clip(service.consumer, 512), service: clip(service.service, 512),
          providers: service.providers.map(provider => ({
            entry: clip(provider.entry, 512), state: clip(provider.state, 128), visibility: provider.visibility
          }))
        }))
        const ordered = [...composition.plugins].sort((a, b) => Number(a.state === 'active') - Number(b.state === 'active'))
        for (const plugin of ordered) plugins.push(JSON.stringify({
          id: clip(plugin.id, 512), module: clip(plugin.module, 1024), version: clip(plugin.version, 128),
          state: plugin.state, missing: plugin.missing.map(name => clip(name, 256)), sourceIndex: sourceIndexes.get(plugin.source)
        }))
      }
    }
    if (value instanceof Error) {
      if (value.cause !== undefined) queue.push({ value: value.cause, relation: relation + '.cause' })
      if (value instanceof AggregateError) value.errors.forEach((member, index) => {
        queue.push({ value: member, relation: relation + '.errors[' + index + ']' })
      })
    }
  }
  if (queue.length > 0) errors.push('… (error traversal limited to 128 values)')
  return clip([
    section('--- original error and causes ---', errors, 8 * 1024),
    section('--- startup entries ---', entries, 8 * 1024),
    section('--- startup composition: missing services ---', services, 16 * 1024),
    section('--- plugin sources (sourceIndex) ---', sources, 8 * 1024),
    section('--- plugins (inactive first) ---', plugins, 20 * 1024)
  ].join('\n'), MAX_FATAL_DIAGNOSTIC_BYTES)
}

function failureKey(failure: PluginStartupFailure): string {
  return [failure.stage, failure.packageName, failure.entryId, failure.owner?.packageName, failure.message].join('\0')
}

function readLoaderFailure(value: unknown): PluginStartupFailure | undefined {
  if (value !== null && typeof value === 'object' && 'dshPluginFailure' in value) {
    return readPluginStartupFailure((value as { dshPluginFailure?: unknown }).dshPluginFailure)
  }
  return readPluginStartupFailure(value)
}

function pushFailure(failures: PluginStartupFailure[], seen: Set<string>, value: unknown): void {
  const failure = readLoaderFailure(value)
  if (failure === undefined) return
  const key = failureKey(failure)
  if (seen.has(key)) return
  seen.add(key)
  failures.push(failure)
}

/**
 * Collect loader ownership for the parent process. Config, stacks and service
 * instances stay out; a missing or malformed record is skipped rather than
 * replacing the original error.
 */
export function collectPluginStartupFailures(error: unknown): PluginStartupFailure[] {
  const failures: PluginStartupFailure[] = []
  const keys = new Set<string>()
  const seen = new Set<unknown>()
  const queue: unknown[] = [error]
  let visited = 0
  while (queue.length > 0 && visited < 128) {
    const value = queue.shift()
    if (value === undefined || seen.has(value)) continue
    seen.add(value)
    visited++
    pushFailure(failures, keys, value)
    if (value instanceof StartupError) {
      for (const entry of value.entries) {
        const recorded = readLoaderFailure((entry as { failure?: unknown }).failure)
        if (recorded !== undefined) {
          pushFailure(failures, keys, {
            ...recorded,
            required: entry.required === true,
            ...(Array.isArray((entry as { options?: { __dshPluginModifiedBy?: unknown } }).options?.__dshPluginModifiedBy)
              ? { modifiedBy: ((entry as { options?: { __dshPluginModifiedBy?: unknown } }).options?.__dshPluginModifiedBy as unknown[]).filter((name): name is string => typeof name === 'string') }
              : recorded.modifiedBy === undefined ? {} : { modifiedBy: recorded.modifiedBy })
          })
        } else {
          pushFailure(failures, keys, (entry as { failure?: unknown }).failure)
        }
        if (entry.outcome.kind === 'failed') queue.push(entry.outcome.error)
      }
    }
    if (value instanceof Error) {
      if (value.cause !== undefined) queue.push(value.cause)
      if (value instanceof AggregateError) queue.push(...value.errors)
    }
  }
  return failures
}

function readPatchedEntry(entry: unknown): {
  stuck: boolean
  record?: (stage: string, cause: unknown) => unknown
} {
  if (typeof entry !== 'object' || entry === null) return { stuck: false }
  // Loader 补丁在 Entry 上挂了卡住标记和失败记录，官方类型尚未声明这些字段。
  const patched = entry as { __dshStuck?: unknown; _failure?: unknown }
  const method = patched._failure
  return {
    stuck: patched.__dshStuck === true,
    // `_failure` 依赖 Entry 作为 this，取出后再调用会丢掉 options、归属和加载链。
    record: typeof method === 'function'
      ? (stage, cause) => (method as (this: unknown, stage: string, cause: unknown) => unknown).call(entry, stage, cause)
      : undefined
  }
}

export function inactiveEntryFailures(
  failures: readonly {
    id?: string
    name?: string
    outcome?: { kind?: string; error?: unknown; missing?: readonly string[]; phase?: string }
    entry?: unknown
  }[]
): PluginStartupFailure[] {
  return failures.flatMap(failure => {
    const patched = readPatchedEntry(failure.entry)
    const stuck = patched.stuck
    const fiber = typeof failure.entry === 'object' && failure.entry !== null
      ? (failure.entry as { fiber?: { state?: unknown } }).fiber
      : undefined
    const failed = failure.outcome?.kind === 'failed' && fiber?.state === 3
    const stage = stuck && !failed
      ? 'hang'
      : failure.outcome?.kind === 'pending'
        ? 'activate'
        : fiber === undefined || failure.outcome?.phase === 'failed to import' || failure.outcome?.phase === 'import'
          ? 'import'
          : 'apply'
    const cause = failure.outcome?.kind === 'failed'
      ? failure.outcome.error
      : new Error(`pending (waiting for services: ${(failure.outcome?.missing ?? []).join(', ') || 'unknown'})`)
    let recorded: unknown
    try {
      recorded = patched.record?.(stage, cause)
    } catch {
      // Loader failure records must not replace the original import or activation error.
      recorded = undefined
    }
    const collected = collectPluginStartupFailures(recorded)
    if (collected.length > 0) return collected
    const code = cause instanceof Error ? (cause as NodeJS.ErrnoException).code : undefined
    const message = cause instanceof Error ? cause.message : String(cause)
    return collectPluginStartupFailures({
      dshPluginFailure: {
        stage,
        entryId: failure.id,
        packageName: failure.name,
        chain: [],
        message: typeof code === 'string' ? `${code}: ${message}` : message
      }
    })
  })
}

export function skippedBundleFailures(
  skipped: readonly { packageName?: string; reason?: string; shipped?: boolean }[]
): PluginStartupFailure[] {
  return skipped.flatMap(item => {
    if (typeof item.packageName !== 'string' || item.packageName.length === 0) return []
    const reason = typeof item.reason === 'string' ? item.reason : 'skipped profile bundle'
    if (reason.includes('supports Host platforms') || reason.includes('UnsupportedBundlePlatformError')) return []
    return [{
      stage: 'prepare',
      packageName: item.packageName,
      ...(item.shipped === true ? { shipped: true } : {}),
      chain: [],
      message: reason,
      owner: { packageName: item.packageName }
    }]
  })
}

export function skippedLaunchFailures(
  encoded: string | undefined
): PluginStartupFailure[] {
  if (encoded === undefined || encoded.length === 0) return []
  try {
    const parsed: unknown = JSON.parse(encoded)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap(item => {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) return []
      const row = item as { packageName?: unknown; entryId?: unknown; thisLaunch?: unknown; isolationOnly?: unknown }
      if (typeof row.packageName !== 'string' || row.packageName.length === 0) return []
      return [{
        stage: 'skipped',
        packageName: row.packageName,
        owner: { packageName: row.packageName },
        chain: [],
        message: row.thisLaunch === true ? 'skipped for this launch' : 'skipped until retry',
        ...(row.isolationOnly === true ? { isolationOnly: true } : {}),
        ...(typeof row.entryId === 'string' && row.entryId.length > 0 ? { entryId: row.entryId } : {})
      }]
    })
  } catch {
    return []
  }
}
