import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from 'yaml'
import { writeTextAtomically } from './persona-prefix-migration'

const DEEPSEEK_ID = 'llm-deepseek'
const DEEPSEEK_PACKAGE = '@deepseek-ai/dsh-llm-deepseek-api-key'
const PI_AI_ID = 'llm-pi-ai'
const PI_AI_PACKAGE = '@deepseek-ai/dsh-llm-pi-ai'
const SETTINGS_FILE = 'settings.yaml'
const IMPORTED_FILE = 'settings.yaml.imported'
const SETTINGS_BACKUP = 'settings.yaml.pre-model-list-backup'
const MARKER_FILE = '.dsh-model-list-migrated.json'
const CREDENTIAL_REF = /^[A-Za-z_][A-Za-z0-9_]*$/
const MODALITIES = new Set(['text', 'image'])

export type ModelListRestoreStatus = 'restored' | 'unchanged' | 'skipped'

interface CatalogModel {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
  inputModalities?: string[]
}

interface ProviderProfile {
  route: string
  displayName?: string
  baseURL?: string
  api?: string
  apiKeyEnv?: string
  models?: CatalogModel[]
}

/** Absent means the section was not in the file. Blocked means it cannot be written safely. */
type SectionState<T> = { kind: 'absent' } | { kind: 'blocked' } | { kind: 'ready'; value: T; partial: boolean }

interface LegacyModels {
  deepseek: SectionState<CatalogModel[]>
  providers: SectionState<ProviderProfile[]>
}

type ApplyState = 'absent' | 'blocked' | 'present' | 'changed'

/**
 * Copy model lists from a pre-0.2.3 settings document into the desktop profile.
 * A finished pass is not repeated, so a model deleted in the new version stays deleted.
 * Credentials, image limits, retry fields, and the web profile are left untouched.
 */
export async function restoreLegacyModelLists(
  dshHome: string,
  note: (line: string) => void = () => undefined
): Promise<ModelListRestoreStatus> {
  const markerPath = join(dshHome, 'profiles', MARKER_FILE)
  if (await fileExists(markerPath)) return 'unchanged'
  const settingsPath = join(dshHome, SETTINGS_FILE)
  const settingsText = await optionalText(settingsPath)
  const sourceText = settingsText ?? await optionalText(join(dshHome, IMPORTED_FILE))
  if (sourceText === undefined) return 'unchanged'
  const legacy = readLegacyModels(sourceText)
  if (legacy === undefined) {
    note('[model-list] legacy settings were not a document this migration can read')
    return 'skipped'
  }
  if (legacy.deepseek.kind === 'absent' && legacy.providers.kind === 'absent') return 'unchanged'
  const patchPath = join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml')
  const originalPatch = await optionalText(patchPath) ?? ''
  const applied = applyLegacyModels(originalPatch, legacy)
  if (applied === undefined) {
    note('[model-list] desktop profile patch was not a plugin list')
    return 'skipped'
  }
  const consumed = applied.deepseek === 'changed' || applied.deepseek === 'present'
    || applied.providers === 'changed' || applied.providers === 'present'
  if (!consumed) return 'skipped'
  if (applied.text !== originalPatch) {
    await mkdir(dirname(patchPath), { recursive: true })
    await writeTextAtomically(patchPath, applied.text)
  }
  if (settingsText !== undefined) await stripConsumedSettings(settingsPath, settingsText, applied, legacy)
  await mkdir(dirname(markerPath), { recursive: true })
  await writeTextAtomically(markerPath, '{"version":1}\n')
  if (applied.deepseek === 'changed') note('[model-list] restored llm-deepseek')
  if (applied.providers === 'changed') note('[model-list] restored llm-pi-ai')
  return applied.text === originalPatch ? 'unchanged' : 'restored'
}

function readLegacyModels(text: string): LegacyModels | undefined {
  const document = parseDocument(text, { logLevel: 'silent' })
  if (document.errors.length > 0 || !isMap(document.contents)) return undefined
  return {
    deepseek: readDeepSeek(document.contents),
    providers: readProviders(document.contents)
  }
}

function readDeepSeek(root: YAMLMap): SectionState<CatalogModel[]> {
  if (!root.has(DEEPSEEK_ID)) return { kind: 'absent' }
  const section = asData(root.get(DEEPSEEK_ID))
  if (!isRecord(section) || !Object.hasOwn(section, 'models')) return { kind: 'absent' }
  const models = sanitizeModels(section.models)
  return models === undefined ? { kind: 'blocked' } : { kind: 'ready', value: models, partial: false }
}

function readProviders(root: YAMLMap): SectionState<ProviderProfile[]> {
  if (!root.has(PI_AI_ID)) return { kind: 'absent' }
  const section = asData(root.get(PI_AI_ID))
  if (!isRecord(section) || !Object.hasOwn(section, 'providers')) return { kind: 'absent' }
  const providers = section.providers
  const raw: ProviderProfile[] = []
  let partial = false
  const accept = (profile: ProviderProfile | undefined): void => {
    if (profile === undefined) partial = true
    else raw.push(profile)
  }
  if (Array.isArray(providers)) {
    for (const item of providers) accept(providerFromEntry(item))
  } else if (isRecord(providers)) {
    for (const [route, profile] of Object.entries(providers)) accept(providerFromProfile(route, profile))
  } else {
    return { kind: 'blocked' }
  }
  const ready: ProviderProfile[] = []
  const seen = new Set<string>()
  for (const profile of raw) {
    if (seen.has(profile.route)) {
      partial = true
      continue
    }
    seen.add(profile.route)
    ready.push(profile)
  }
  if (ready.length === 0 && partial) return { kind: 'blocked' }
  return { kind: 'ready', value: ready, partial }
}

function providerFromEntry(value: unknown): ProviderProfile | undefined {
  if (!isRecord(value) || typeof value.provider !== 'string') return undefined
  return providerFromProfile(value.provider, value)
}

function providerFromProfile(route: string, value: unknown): ProviderProfile | undefined {
  if (route.length === 0 || !isRecord(value)) return undefined
  if (Object.hasOwn(value, 'baseURL') && (typeof value.baseURL !== 'string' || value.baseURL.length === 0)) {
    return undefined
  }
  const models = Object.hasOwn(value, 'models') ? sanitizeModels(value.models) : undefined
  if (Object.hasOwn(value, 'models') && models === undefined) return undefined
  const profile: ProviderProfile = { route }
  const displayName = optionalTextField(value.displayName)
  const api = optionalTextField(value.api)
  const apiKeyEnv = typeof value.apiKeyEnv === 'string' && CREDENTIAL_REF.test(value.apiKeyEnv) ? value.apiKeyEnv : undefined
  if (displayName !== undefined) profile.displayName = displayName
  if (typeof value.baseURL === 'string') profile.baseURL = value.baseURL
  if (api !== undefined) profile.api = api
  if (apiKeyEnv !== undefined) profile.apiKeyEnv = apiKeyEnv
  if (models !== undefined) profile.models = models
  return profile
}

/** A non-array or a non-empty list with no usable id blocks the section. An omitted list stays omitted. */
function sanitizeModels(value: unknown): CatalogModel[] | undefined {
  if (!Array.isArray(value)) return undefined
  const models: CatalogModel[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const model = sanitizeModel(item)
    if (model === undefined || seen.has(model.id)) continue
    seen.add(model.id)
    models.push(model)
  }
  if (models.length === 0 && value.length > 0) return undefined
  return models
}

function sanitizeModel(value: unknown): CatalogModel | undefined {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.length === 0) return undefined
  const model: CatalogModel = { id: value.id }
  const name = optionalTextField(value.name)
  const contextWindow = positiveInteger(value.contextWindow)
  const maxTokens = positiveInteger(value.maxTokens)
  const inputModalities = modalities(value.inputModalities)
  if (name !== undefined) model.name = name
  if (contextWindow !== undefined) model.contextWindow = contextWindow
  if (maxTokens !== undefined) model.maxTokens = maxTokens
  if (inputModalities !== undefined) model.inputModalities = inputModalities
  return model
}

function applyLegacyModels(text: string, legacy: LegacyModels): { text: string; deepseek: ApplyState; providers: ApplyState } | undefined {
  const document = parseDocument(text, { logLevel: 'silent' })
  if (text.trim() !== '' && (document.errors.length > 0 || (!isSeq(document.contents) && document.contents !== null))) {
    return undefined
  }
  if (document.contents === null || !isSeq(document.contents)) {
    const blank = parseDocument('[]\n')
    if (!isSeq(blank.contents)) return undefined
    document.contents = blank.contents
  }
  if (!isSeq(document.contents)) return undefined
  if (document.contents.items.length === 0) document.contents.flow = false
  const deepseek = applyDeepSeek(document, legacy.deepseek)
  const providers = applyProviders(document, legacy.providers)
  const changed = deepseek === 'changed' || providers === 'changed'
  return { text: changed ? document.toString() : text, deepseek, providers }
}

function applyDeepSeek(document: ReturnType<typeof parseDocument>, section: SectionState<CatalogModel[]>): ApplyState {
  if (section.kind !== 'ready') return section.kind
  const entry = ensureEntry(document, DEEPSEEK_ID, DEEPSEEK_PACKAGE)
  if (entry === undefined) return 'blocked'
  const config = ensureConfig(document, entry)
  if (config === undefined || config.has('models')) return config === undefined ? 'blocked' : 'present'
  config.set('models', document.createNode(section.value))
  return 'changed'
}

function applyProviders(document: ReturnType<typeof parseDocument>, section: SectionState<ProviderProfile[]>): ApplyState {
  if (section.kind !== 'ready') return section.kind
  if (section.value.length === 0) return 'present'
  const entry = ensureEntry(document, PI_AI_ID, PI_AI_PACKAGE)
  if (entry === undefined) return 'blocked'
  const config = ensureConfig(document, entry)
  if (config === undefined) return 'blocked'
  const existing = config.get('providers', true)
  if (existing !== undefined && !isMap(existing)) return 'blocked'
  // An empty object literal infers a map key of never, so the new dict is asserted at this boundary.
  const providers: YAMLMap = isMap(existing) ? existing : document.createNode({}) as YAMLMap
  let changed = !isMap(existing)
  for (const profile of section.value) {
    if (providers.has(profile.route)) continue
    providers.set(profile.route, document.createNode(providerConfig(profile)))
    changed = true
  }
  if (existing === undefined) config.set('providers', providers)
  return changed ? 'changed' : 'present'
}

function ensureEntry(document: ReturnType<typeof parseDocument>, id: string, name: string): YAMLMap | undefined {
  if (!isSeq(document.contents)) return undefined
  const found = document.contents.items.find(item => isMap(item) && item.get('id') === id)
  if (isMap(found)) return found
  const created = document.createNode({ id, name })
  if (!isMap(created)) return undefined
  document.contents.items.push(created)
  return created
}

function ensureConfig(document: ReturnType<typeof parseDocument>, entry: YAMLMap): YAMLMap | undefined {
  const config = entry.get('config', true)
  if (isMap(config)) return config
  if (config !== undefined) return undefined
  const created = document.createNode({})
  if (!isMap(created)) return undefined
  entry.set('config', created)
  return created
}

function providerConfig(profile: ProviderProfile): Record<string, unknown> {
  return {
    ...(profile.displayName === undefined ? {} : { displayName: profile.displayName }),
    ...(profile.baseURL === undefined ? {} : { baseURL: profile.baseURL }),
    ...(profile.api === undefined ? {} : { api: profile.api }),
    ...(profile.apiKeyEnv === undefined ? {} : { apiKeyEnv: profile.apiKeyEnv }),
    ...(profile.models === undefined ? {} : { models: profile.models })
  }
}

async function stripConsumedSettings(
  path: string,
  original: string,
  applied: { deepseek: ApplyState; providers: ApplyState },
  legacy: LegacyModels
): Promise<void> {
  const keys = [
    ...(applied.deepseek === 'changed' || applied.deepseek === 'present' ? [DEEPSEEK_ID] : []),
    ...((applied.providers === 'changed' || applied.providers === 'present') && legacy.providers.kind === 'ready' && !legacy.providers.partial
      ? [PI_AI_ID]
      : [])
  ]
  if (keys.length === 0) return
  const backup = join(dirname(path), SETTINGS_BACKUP)
  if (!await fileExists(backup)) await copyFile(path, backup)
  const document = parseDocument(original, { logLevel: 'silent' })
  if (!isMap(document.contents)) return
  for (const key of keys) document.contents.delete(key)
  await writeTextAtomically(path, document.toString())
}

function optionalTextField(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function modalities(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  if (!value.every(item => typeof item === 'string' && MODALITIES.has(item))) return undefined
  if (new Set(value).size !== value.length) return undefined
  return [...value]
}

function asData(value: unknown): unknown {
  if (isMap(value)) {
    const record: Record<string, unknown> = {}
    for (const item of value.items) {
      if (!isScalar(item.key) || typeof item.key.value !== 'string') continue
      record[item.key.value] = asData(item.value)
    }
    return record
  }
  if (isSeq(value)) return value.items.map(item => asData(item))
  if (isScalar(value)) return value.value
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function optionalText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}
