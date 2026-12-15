import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { profileCordisPatchPath } from '../recovery/plugin-recovery'
import { COMPUTER_USE_SWITCH } from './computer-use-identity'

export { COMPUTER_USE_SWITCH }

const SWITCH_ROW = 'ui-cua'

/**
 * True only when a `ui-cua` row explicitly enables the switch.
 * A missing file, a missing row, or `enabled: false` all stay off.
 */
export function computerUseEnabled(patchText: string): boolean {
  const document = parseDocument(patchText)
  if (document.errors.length > 0 || !isSeq(document.contents)) return false
  for (const item of document.contents.items) {
    if (!isUiCua(item)) continue
    const config = item.get('config', true)
    if (!isMap(config)) continue
    if (config.get('enabled') === true) return true
  }
  return false
}

/**
 * Flip only `ui-cua.config.enabled`. Other keys on that row and every other
 * row stay byte-for-byte. Turning the switch off does not create a row.
 */
export function setComputerUseEnabled(
  patchText: string,
  enabled: boolean
): { text: string; changed: boolean } | { error: string } {
  const document = parseDocument(patchText)
  if (document.errors.length > 0) return { error: 'cordis.patch.yml is not valid YAML' }
  if (document.contents === null) return enabled ? { error: 'cordis.patch.yml has no ui-cua row' } : { text: patchText, changed: false }
  if (!isSeq(document.contents)) return { error: 'cordis.patch.yml is not an entry list' }
  const replacements: Array<{ start: number; end: number; value: string }> = []
  for (const item of document.contents.items) {
    if (!isUiCua(item)) continue
    const config = item.get('config', true)
    if (!isMap(config)) continue
    const current = config.get('enabled', true)
    if (!isScalar(current) || typeof current.value !== 'boolean' || current.value === enabled) continue
    const range = current.range
    if (range == null) return { error: 'ui-cua enabled value has no source range' }
    replacements.push({ start: range[0], end: range[1], value: enabled ? 'true' : 'false' })
  }
  if (replacements.length === 0) {
    return enabled ? { error: 'cordis.patch.yml has no ui-cua enabled value to turn on' } : { text: patchText, changed: false }
  }
  let next = patchText
  for (const replacement of replacements.sort((left, right) => right.start - left.start)) {
    next = next.slice(0, replacement.start) + replacement.value + next.slice(replacement.end)
  }
  return { text: next, changed: next !== patchText }
}

export async function readComputerUseEnabled(dshHome: string, profile = 'web'): Promise<boolean> {
  try {
    return computerUseEnabled(await readFile(profileCordisPatchPath(dshHome, profile), 'utf8'))
  } catch (error: unknown) {
    if (isMissing(error)) return false
    throw error
  }
}

export async function writeComputerUseEnabled(
  dshHome: string,
  profile: string,
  enabled: boolean
): Promise<{ ok: true; changed: boolean } | { ok: false; detail: string }> {
  const path = profileCordisPatchPath(dshHome, profile)
  let original: string
  try {
    original = await readFile(path, 'utf8')
  } catch (error: unknown) {
    if (!isMissing(error)) return { ok: false, detail: message(error) }
    return enabled ? { ok: false, detail: 'cordis.patch.yml has no ui-cua row' } : { ok: true, changed: false }
  }
  const result = setComputerUseEnabled(original, enabled)
  if ('error' in result) return { ok: false, detail: result.error }
  if (!result.changed) return { ok: true, changed: false }
  try {
    await writeAtomically(path, result.text)
  } catch (error: unknown) {
    return { ok: false, detail: message(error) }
  }
  return { ok: true, changed: true }
}

function isUiCua(item: unknown): item is { get: (key: string, keepNode?: boolean) => unknown } {
  if (!isMap(item)) return false
  if (item.get('id') !== SWITCH_ROW) return false
  const name = item.get('name')
  return name === undefined || name === COMPUTER_USE_SWITCH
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
