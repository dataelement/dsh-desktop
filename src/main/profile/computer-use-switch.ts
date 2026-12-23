import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isAlias, isMap, isScalar, isSeq, parseDocument, type Document, type YAMLMap } from 'yaml'
import { profileCordisPatchPath } from '../recovery/plugin-recovery'
import { COMPUTER_USE_SWITCH } from './computer-use-identity'
import { appendPatchEntry } from './patch-layer'

export { COMPUTER_USE_SWITCH }

const SWITCH_ROW = 'ui-cua'

function switchRow(enabled: boolean): string {
  return [
    `- id: ${SWITCH_ROW}`,
    `  name: '${COMPUTER_USE_SWITCH}'`,
    '  config:',
    `    enabled: ${String(enabled)}`,
    ''
  ].join('\n')
}

/**
 * The `ui-cua` config that takes effect in one patch file. The loader replaces
 * `config` as a whole, so the last row that has one decides every key.
 */
function effectiveSwitchConfig(document: Document) {
  if (!isSeq(document.contents)) return undefined
  const resolve = (node: unknown) => isAlias(node) ? node.resolve(document) : node
  const scalar = (node: unknown) => {
    const resolved = resolve(node)
    return isScalar(resolved) ? resolved.value : undefined
  }
  for (let i = document.contents.items.length - 1; i >= 0; i--) {
    const raw = document.contents.items[i]
    const row = resolve(raw)
    if (!isMap(row) || row.has('insert') || !row.has('config')) continue
    const id = row.get('id', true)
    const name = row.get('name', true)
    if (scalar(id) !== SWITCH_ROW || (name !== undefined && scalar(name) !== COMPUTER_USE_SWITCH)) continue
    const original = row.get('config', true)
    const config = resolve(original)
    const flag = isMap(config) ? config.get('enabled', true) : undefined
    const value = scalar(flag)
    // Resolve aliases for display only. Editing a source anchor could change another plugin.
    const shared = [raw, id, name, original, flag].some(node => isAlias(node) || ((isMap(node) || isScalar(node)) && node.anchor))
    return {
      config,
      shared,
      enabled: typeof value === 'boolean' ? value : undefined,
      valid: isMap(config) && (flag === undefined || typeof value === 'boolean')
    }
  }
  return undefined
}

/**
 * Explicit `ui-cua.config.enabled` in one patch file.
 * `undefined` means no explicit boolean; an empty config still replaces a lower layer.
 */
export function computerUseSwitchValue(patchText: string): boolean | undefined {
  const document = parseDocument(patchText)
  if (document.errors.length > 0 || !isSeq(document.contents)) return undefined
  return effectiveSwitchConfig(document)?.enabled
}

/**
 * True when a single patch file leaves Computer Use on.
 * Linux keeps the built-in switch disabled. Elsewhere a missing value is on.
 */
export function computerUseEnabled(patchText: string, platform = process.platform): boolean {
  if (platform === 'linux') return false
  return computerUseSwitchValue(patchText) !== false
}

/**
 * Set only `ui-cua.config.enabled`. Other keys on that row and every other row
 * stay byte-for-byte: an existing value is flipped, a config without one gains
 * the key, and the official row is appended when the file has neither. The
 * result is read back, so an unusual layout is refused instead of written.
 */
export function setComputerUseEnabled(
  patchText: string,
  enabled: boolean
): { text: string; changed: boolean } | { error: string } {
  const document = parseDocument(patchText)
  if (document.errors.length > 0) return { error: 'cordis.patch.yml is not valid YAML' }
  if (document.contents !== null && !isSeq(document.contents)) {
    return { error: 'cordis.patch.yml is not an entry list' }
  }
  const current = effectiveSwitchConfig(document)
  if (current?.shared) return { error: 'ui-cua uses a YAML alias or anchor. Check the shared configuration in cordis.patch.yml. No files were changed.' }
  if (current && !current.valid) return { error: 'Cannot verify ui-cua.config in cordis.patch.yml. No files were changed.' }
  if ((current?.enabled ?? true) === enabled) return { text: patchText, changed: false }
  const edited = (isMap(current?.config) ? editSwitchConfig(patchText, current.config, enabled) : undefined)
    ?? appendPatchEntry(patchText, switchRow(enabled))
  if ('error' in edited) return { error: `cordis.patch.yml was left unchanged: ${edited.error}` }
  if (computerUseSwitchValue(edited.text) !== enabled) {
    return { error: 'cordis.patch.yml was left unchanged: the ui-cua row cannot be edited safely' }
  }
  return { text: edited.text, changed: true }
}

/** Edit the switch inside an existing config; `undefined` when only a new row can decide it. */
function editSwitchConfig(patchText: string, config: YAMLMap, enabled: boolean): { text: string } | undefined {
  const splice = (start: number, end: number, value: string): { text: string } =>
    ({ text: patchText.slice(0, start) + value + patchText.slice(end) })
  const current = config.get('enabled', true)
  if (current !== undefined) {
    if (!isScalar(current) || typeof current.value !== 'boolean' || current.range == null) return undefined
    return splice(current.range[0], current.range[1], String(enabled))
  }
  if (config.range == null) return undefined
  if (config.items.length === 0) return splice(config.range[0], config.range[1], `{ enabled: ${String(enabled)} }`)
  const firstKey = config.items[0]?.key
  if (!isScalar(firstKey) || firstKey.range == null) return undefined
  const start = firstKey.range[0]
  const indent = ' '.repeat(start - (patchText.lastIndexOf('\n', start - 1) + 1))
  return splice(start, start, `enabled: ${String(enabled)}${config.flow === true ? ', ' : `\n${indent}`}`)
}

export async function readComputerUseEnabled(
  dshHome: string,
  profile = 'web',
  platform = process.platform
): Promise<boolean> {
  if (platform === 'linux') return false
  const homeValue = await readHomeOverride(dshHome)
  if (homeValue !== undefined) return homeValue
  try {
    return computerUseEnabled(await readFile(profileCordisPatchPath(dshHome, profile), 'utf8'), platform)
  } catch (error) {
    if (isMissing(error)) return true
    throw error
  }
}

export async function writeComputerUseEnabled(
  dshHome: string,
  profile: string,
  enabled: boolean
): Promise<{ ok: true; changed: boolean } | { ok: false; detail: string }> {
  const path = profileCordisPatchPath(dshHome, profile)
  // A Home patch is shared by every Profile. A Profile-only edit cannot
  // override it and must never report a successful but ineffective toggle.
  try {
    const homeValue = await readHomeOverride(dshHome, true)
    if (homeValue !== undefined) {
      if (homeValue === enabled) return { ok: true, changed: false }
      return { ok: false, detail: '$DSH_HOME/cordis.patch.yml overrides ui-cua.config for all profiles. Review the shared setting first. No files were changed.' }
    }
  } catch (error) {
    return { ok: false, detail: message(error) }
  }
  let original: string
  try {
    original = await readFile(path, 'utf8')
  } catch (error: unknown) {
    if (!isMissing(error)) return { ok: false, detail: message(error) }
    original = ''
  }
  const result = setComputerUseEnabled(original, enabled)
  if ('error' in result) return { ok: false, detail: result.error }
  return await persist(path, result)
}

async function persist(
  path: string,
  result: { text: string; changed: boolean }
): Promise<{ ok: true; changed: boolean } | { ok: false; detail: string }> {
  if (!result.changed) return { ok: true, changed: false }
  try {
    await writeAtomically(path, result.text)
  } catch (error: unknown) {
    return { ok: false, detail: message(error) }
  }
  return { ok: true, changed: true }
}

/** rc.4 applies Profile, then Home. The last config replaces the entire map,
 * so even a Home config with only unrelated keys restores the default (on). */
async function readHomeOverride(dshHome: string, forWrite = false): Promise<boolean | undefined> {
  try {
    const document = parseDocument(await readFile(join(dshHome, 'cordis.patch.yml'), 'utf8'))
    if (document.errors.length || (document.contents !== null && !isSeq(document.contents))) {
      if (forWrite) throw new Error('Cannot verify $DSH_HOME/cordis.patch.yml. No files were changed.')
      return undefined
    }
    const current = effectiveSwitchConfig(document)
    if (!current) return undefined
    if (forWrite && (current.shared || !current.valid)) {
      throw new Error('Cannot verify ui-cua.config in $DSH_HOME/cordis.patch.yml. No files were changed.')
    }
    return current.enabled ?? true
  } catch (error: unknown) {
    if (isMissing(error)) return undefined
    throw error
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function writeAtomically(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporary, text, 'utf8')
  await rename(temporary, path)
}
