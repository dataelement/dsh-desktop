import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isMap, isSeq, parseDocument, type YAMLMap } from 'yaml'

export type ThemePreference = 'light' | 'dark' | 'system'

const THEME_ID = 'ui-theme'
const THEME_PACKAGE = '@deepseek-ai/dsh-client-ui-theme'

const themeEntry = (preference: ThemePreference): string =>
  `- id: ${THEME_ID}\n  name: "${THEME_PACKAGE}"\n  config:\n    preference: ${preference}\n`

function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system'
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

function textField(map: YAMLMap, key: string): string | undefined {
  const value = map.get(key)
  return typeof value === 'string' ? value : undefined
}

async function optionalText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (isMissingFile(error)) return undefined
    throw error
  }
}

/** Last explicit ui-theme preference. A missing or unrecognized value is not light. */
export function themePreferenceFromProfilePatch(patchText: string): ThemePreference | undefined {
  const document = parseDocument(patchText, { logLevel: 'silent' })
  if (document.errors.length > 0 || !isSeq(document.contents)) return undefined
  let preference: ThemePreference | undefined
  for (const item of document.contents.items) {
    if (!isMap(item)) continue
    const id = textField(item, 'id')
    const name = textField(item, 'name')
    if (id !== THEME_ID && name !== THEME_PACKAGE) continue
    const config = item.get('config')
    const value = isMap(config) ? textField(config, 'preference') : undefined
    preference = isThemePreference(value) ? value : undefined
  }
  return preference
}

function hasThemeRow(patchText: string): boolean {
  const document = parseDocument(patchText, { logLevel: 'silent' })
  if (document.errors.length > 0 || !isSeq(document.contents)) return false
  return document.contents.items.some(item => {
    if (!isMap(item)) return false
    return textField(item, 'id') === THEME_ID || textField(item, 'name') === THEME_PACKAGE
  })
}

/** Append one ui-theme row without rewriting the rest of the patch. */
export function appendMissingThemePreference(patchText: string, preference: ThemePreference): string | undefined {
  const document = parseDocument(patchText, { logLevel: 'silent' })
  if (patchText.trim() !== '' && (document.errors.length > 0 || !isSeq(document.contents))) return undefined
  if (hasThemeRow(patchText)) return undefined
  const entry = themeEntry(preference)
  if (patchText.trim() === '' || patchText.trim() === '[]') return entry
  if (!isSeq(document.contents) || document.contents.flow) return undefined
  const base = patchText.endsWith('\n') ? patchText : `${patchText}\n`
  return `${base}${entry}`
}

async function profileTheme(home: string, profile: string): Promise<ThemePreference | undefined> {
  const text = await optionalText(join(home, 'profiles', profile, 'cordis.patch.yml'))
  return text === undefined ? undefined : themePreferenceFromProfilePatch(text)
}

/** Read the current profile, then desktop, then the old web profile. */
export async function savedDesktopThemePreference(home: string, profile: string): Promise<ThemePreference | undefined> {
  const direct = await profileTheme(home, profile)
  if (direct) return direct
  if (profile !== 'desktop' && profile !== 'web') {
    const desktop = await profileTheme(home, 'desktop')
    if (desktop) return desktop
  }
  if (profile !== 'web') return profileTheme(home, 'web')
  return undefined
}

/** Copy web's explicit appearance into desktop only when desktop has no ui-theme row. */
export async function inheritMissingDesktopTheme(home: string): Promise<'inherited' | 'unchanged'> {
  const desktopDir = join(home, 'profiles', 'desktop')
  try {
    await stat(desktopDir)
  } catch (error) {
    if (isMissingFile(error)) return 'unchanged'
    throw error
  }
  const webPreference = await profileTheme(home, 'web')
  if (!webPreference) return 'unchanged'
  const desktopPath = join(desktopDir, 'cordis.patch.yml')
  const desktopText = await optionalText(desktopPath) ?? ''
  const next = appendMissingThemePreference(desktopText, webPreference)
  if (next === undefined) return 'unchanged'
  const temporary = `${desktopPath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, next, 'utf8')
    await rename(temporary, desktopPath)
  } finally {
    await rm(temporary, { force: true })
  }
  return 'inherited'
}
