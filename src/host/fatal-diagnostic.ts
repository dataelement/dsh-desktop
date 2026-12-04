import { StartupError } from './upstream-api'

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
        entries.push(JSON.stringify({
          id: clip(entry.id, 512), module: clip(entry.module, 1024), required: entry.required,
          fiberState: entry.fiberState, outcome: outcome.kind,
          ...(outcome.kind === 'pending' ? { missing: outcome.missing.map(name => clip(name, 256)) }
            : { phase: outcome.phase })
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
