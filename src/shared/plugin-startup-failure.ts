/** Versioned wire data from the Harness loader; contains no plugin config. */
export interface PluginStartupFailure {
  stage?: string
  packageName?: string
  entryId?: string
  owner?: { packageName?: string; version?: string; packageDir?: string }
  chain?: Array<{ entryId?: string; packageName?: string; baseUrl?: string }>
  message?: string
  required?: boolean
  modifiedBy?: string[]
  pluginVersion?: string
  shipped?: boolean
  isolationOnly?: boolean
}

/** Positive evidence only; disappearance from a failure snapshot is not activation. */
export interface PluginActivation {
  packageName: string
  pluginVersion: string
  entryId: string
}

export const PLUGIN_FAILURE_PREFIX = '[harness-node] plugin failures: '
export const PLUGIN_RUNTIME_OWNER_PREFIX = '[dsh-plugin-runtime-owner] '
export const PLUGIN_ISOLATION_BEGIN = '[dsh-plugin-isolation-begin]'
export const PLUGIN_ISOLATION_END = '[dsh-plugin-isolation-end]'

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const optionalString = (value: unknown) => value === undefined || typeof value === 'string'

export function readPluginActivations(value: unknown): PluginActivation[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    if (!object(item)) return []
    const { packageName, pluginVersion, entryId } = item
    if (typeof packageName !== 'string' || !packageName || typeof pluginVersion !== 'string' || !pluginVersion
      || typeof entryId !== 'string' || !entryId) return []
    return [{ packageName, pluginVersion, entryId }]
  })
}

function readOwner(value: unknown): PluginStartupFailure['owner'] | undefined {
  if (value === undefined) return undefined
  if (!object(value) || typeof value.packageName !== 'string') return undefined
  return {
    packageName: value.packageName,
    ...(typeof value.version === 'string' ? { version: value.version } : {}),
    ...(typeof value.packageDir === 'string' ? { packageDir: value.packageDir } : {})
  }
}

function readChain(value: unknown): PluginStartupFailure['chain'] | undefined {
  if (!Array.isArray(value)) return undefined
  const chain: NonNullable<PluginStartupFailure['chain']> = []
  for (const row of value) {
    if (!object(row) || typeof row.packageName !== 'string') continue
    chain.push({
      packageName: row.packageName,
      ...(typeof row.entryId === 'string' ? { entryId: row.entryId } : {}),
      ...(typeof row.baseUrl === 'string' ? { baseUrl: row.baseUrl } : {})
    })
  }
  return chain
}

/** Drop unknown keys so plugin config cannot ride along on the wire. */
export function readPluginStartupFailure(value: unknown): PluginStartupFailure | undefined {
  if (!object(value) || value instanceof Error) return undefined
  if (!optionalString(value.stage) || !optionalString(value.packageName) || !optionalString(value.message)
    || !optionalString(value.entryId)) return undefined
  const chain = value.chain === undefined ? undefined : readChain(value.chain)
  const owner = readOwner(value.owner)
  const modifiedBy = Array.isArray(value.modifiedBy)
    ? value.modifiedBy.filter((name): name is string => typeof name === 'string' && name.length > 0)
    : undefined
  const failure: PluginStartupFailure = {
    ...(typeof value.stage === 'string' ? { stage: value.stage } : {}),
    ...(typeof value.packageName === 'string' ? { packageName: value.packageName } : {}),
    ...(typeof value.message === 'string' ? { message: value.message } : {}),
    ...(chain === undefined ? {} : { chain }),
    ...(typeof value.entryId === 'string' ? { entryId: value.entryId } : {}),
    ...(owner === undefined ? {} : { owner }),
    ...(typeof value.required === 'boolean' ? { required: value.required } : {}),
    ...(modifiedBy === undefined || modifiedBy.length === 0 ? {} : { modifiedBy }),
    ...(typeof value.pluginVersion === 'string' ? { pluginVersion: value.pluginVersion } : {}),
    ...(value.isolationOnly === true ? { isolationOnly: true } : {}),
    ...(typeof value.shipped === 'boolean' ? { shipped: value.shipped } : {})
  }
  if (failure.packageName === undefined && failure.entryId === undefined && failure.owner?.packageName === undefined
    && failure.message === undefined) return undefined
  return failure
}

/**
 * IPC lists are independent of the rest of the event. A malformed item is
 * skipped so one bad record cannot hide the others, and a non-list is dropped;
 * neither may turn a valid ready or fatal message into a Host kill.
 */
export function readPluginStartupFailureList(value: unknown): PluginStartupFailure[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.flatMap(item => {
    const failure = readPluginStartupFailure(item)
    return failure === undefined ? [] : [failure]
  })
}

/** Malformed/unknown protocol versions remain ordinary diagnostics. */
export function parsePluginStartupFailures(line: string): PluginStartupFailure[] | undefined {
  if (!line.startsWith(PLUGIN_FAILURE_PREFIX)) return undefined
  try {
    const report: unknown = JSON.parse(line.slice(PLUGIN_FAILURE_PREFIX.length))
    if (!object(report) || report.version !== 1) return undefined
    const failures = readPluginStartupFailureList(report.failures)
    return failures?.length ? failures : undefined
  } catch {
    return undefined
  }
}

export function parsePluginRuntimeOwner(text: string): PluginStartupFailure['owner'] | undefined {
  let owner: PluginStartupFailure['owner'] | undefined
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.startsWith('[stderr] ') ? line.slice(9) : line
    if (!trimmed.startsWith(PLUGIN_RUNTIME_OWNER_PREFIX)) continue
    try {
      owner = readOwner(JSON.parse(trimmed.slice(PLUGIN_RUNTIME_OWNER_PREFIX.length)))
    } catch {
      return owner
    }
  }
  return owner
}
