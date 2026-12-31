import { constants } from 'node:fs'
import { cp, copyFile, lstat, mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isSeq, parse, parseDocument } from 'yaml'
import { writeTextAtomically } from './persona-prefix-migration'

const PRESET_ID = /^[a-z0-9][a-z0-9-]*$/
const START = '# dsh-desktop legacy presets begin'
const END = '# dsh-desktop legacy presets end'
const BUILT_IN_PRESETS = new Set(['standard', 'ptc', 'minimal', 'chat'])
const PRESET_AVAILABILITY: Record<string, 'legacy' | 'hidden'> = {
  standard: 'legacy',
  minimal: 'hidden'
}
const SESSION_MODE_BACKUP = '.pre-0.4.1-backup'
const PROFILE_NAMES = ['web', 'desktop'] as const

function yamlString(value: string): string {
  return JSON.stringify(value)
}

function completeComposition(id: string, composition: string): string {
  const additions: string[] = []
  const hasRegistry = composition.includes('@deepseek-ai/dsh-tool-registry-ptc') ||
    composition.includes('@deepseek-ai/dsh-tool-registry-native')
  if (!hasRegistry) {
    additions.push(id === 'ptc' || id === 'cordis'
      ? '- id: tool-registry-ptc\n  name: \'@deepseek-ai/dsh-tool-registry-ptc\''
      : '- id: tool-registry-native\n  name: \'@deepseek-ai/dsh-tool-registry-native\'')
  }
  if ((id === 'standard' || id === 'ptc' || id === 'cordis') && !composition.includes('@deepseek-ai/dsh-tool-cua')) {
    additions.push('- id: tool-cua\n  name: \'@deepseek-ai/dsh-tool-cua\'')
  }
  return additions.length === 0 ? composition : `${composition.trimEnd()}\n${additions.join('\n')}\n`
}

/** Preserve the original composition text, including Cordis !!js expressions. */
function presetPatch(id: string, composition: string, metadata: unknown): string {
  const data = typeof metadata === 'object' && metadata !== null ? metadata as Record<string, unknown> : {}
  const fields = [`        id: ${id}`]
  for (const key of ['name', 'description'] as const) {
    if (typeof data[key] === 'string') fields.push(`        ${key}: ${yamlString(data[key])}`)
  }
  if (typeof data.order === 'number' && Number.isFinite(data.order)) fields.push(`        order: ${data.order}`)
  if (typeof data.availability === 'string') fields.push(`        availability: ${data.availability}`)
  else if (PRESET_AVAILABILITY[id]) fields.push(`        availability: ${PRESET_AVAILABILITY[id]}`)
  const rows = completeComposition(id, composition).trimEnd().split(/\r?\n/u).map((line) => line.length ? `          ${line}` : '').join('\n')
  const header = BUILT_IN_PRESETS.has(id)
    ? `- id: preset-${id}\n  config:`
    : `- insert:\n    - id: preset-${id}\n      name: '@deepseek-ai/dsh-agent-preset'\n      config:`
  const indent = BUILT_IN_PRESETS.has(id) ? '' : '  '
  return `${header}\n${fields.map((line) => indent + line).join('\n')}\n${indent}        plugins:\n${rows.split('\n').map((line) => indent + line).join('\n')}\n`
}

/** Publish old directory presets into the 0.1.7 profile without touching their source. */
export async function migrateLegacyAgentPresets(dshHome: string, note: (line: string) => void): Promise<void> {
  const sourceRoot = join(dshHome, '.agent-presets')
  let entries
  try {
    entries = await readdir(sourceRoot, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  const sections: Array<{ id: string; patch: string }> = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !PRESET_ID.test(entry.name)) continue
    try {
      const composition = await readFile(join(sourceRoot, entry.name, 'agent.cordis.yml'), 'utf8')
      const document = parseDocument(composition.replace(/^\uFEFF/u, ''))
      if (document.errors.length || !isSeq(document.contents)) throw new Error('agent.cordis.yml must contain a YAML plugin list')
      const metadata = await readFile(join(sourceRoot, entry.name, 'preset.yml'), 'utf8')
        .then((text) => parse(text) as unknown)
        .catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
          throw error
        })
      sections.push({ id: entry.name, patch: presetPatch(entry.name, composition, metadata) })
    } catch (error) {
      note(`[desktop] legacy preset ${entry.name} could not be converted: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (sections.length === 0) return

  const backupRoot = join(dshHome, '.agent-presets.pre-0.1.7-backup')
  const backupExists = await stat(backupRoot).then(() => true).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  })
  if (!backupExists) {
    const staging = `${backupRoot}.${process.pid}.${Date.now()}.tmp`
    try {
      await cp(sourceRoot, staging, { recursive: true, errorOnExist: true, force: false, dereference: false })
      await rename(staging, backupRoot)
    } catch (error) {
      await rm(staging, { recursive: true, force: true })
      throw error
    }
  }

  for (const profile of PROFILE_NAMES) {
    if (profile === 'desktop') {
      const exists = await stat(join(dshHome, 'profiles', 'desktop')).then(() => true).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
        throw error
      })
      if (!exists) continue
    }
    await publishLegacyPresets(dshHome, profile, sections, note)
  }
}

async function publishLegacyPresets(
  dshHome: string,
  profile: string,
  sections: Array<{ id: string; patch: string }>,
  note: (line: string) => void
): Promise<void> {
  const profilePatch = join(dshHome, 'profiles', profile, 'cordis.patch.yml')
  await mkdir(join(dshHome, 'profiles', profile), { recursive: true })
  const previous = await readFile(profilePatch, 'utf8').catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  })
  // A fresh Profile may contain comments followed by `[]`. Appending block
  // entries after that flow sequence creates a second YAML root document.
  const previousDocument = parseDocument(previous)
  const emptyFlowList = previousDocument.errors.length === 0 && isSeq(previousDocument.contents) &&
    previousDocument.contents.items.length === 0 && previousDocument.contents.flow
  const emptyListRange = emptyFlowList ? previousDocument.contents?.range : undefined
  const base = emptyListRange && previous.slice(emptyListRange[0], emptyListRange[1]).trim() === '[]'
    ? previous.slice(0, emptyListRange[0]) + previous.slice(emptyListRange[1])
    : previous
  const start = base.indexOf(START)
  const end = base.indexOf(END)
  if ((start === -1) !== (end === -1) || (start !== -1 && end < start)) {
    throw new Error(`legacy preset section in the ${profile} Profile patch is incomplete`)
  }
  // A converted row belongs to the new Profile from now on. Preserve edits
  // made through the new editor; only append legacy IDs not yet present.
  const existingIds = new Set(
    [...base.matchAll(/^(?:- id:|    - id:) preset-([a-z0-9-]+)\s*$/gmu)].map((match) => match[1])
  )
  const pending = sections.filter(({ id }) => !existingIds.has(id))
  if (pending.length === 0) return
  const generated = start === -1 ? '' : base.slice(start + START.length, end).trim()
  const withoutGenerated = start === -1 ? base : base.slice(0, start) + base.slice(end + END.length).replace(/^\r?\n/u, '')
  const generatedRows = [generated, ...pending.map(({ patch }) => patch.trimEnd())].filter(Boolean).join('\n\n')
  const next = `${withoutGenerated.trimEnd()}\n\n${START}\n${generatedRows}\n${END}\n`
  if (next === previous) return

  if (previous) {
    try {
      await copyFile(profilePatch, `${profilePatch}.pre-0.1.7-backup`, constants.COPYFILE_EXCL)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  const document = parseDocument(next)
  if (document.errors.length || !isSeq(document.contents)) throw new Error('converted preset patch is not a YAML patch list')
  await writeTextAtomically(profilePatch, next)
  note(`[desktop] converted ${pending.length} legacy agent presets for the ${profile} Profile; originals and backup retained`)
}

/**
 * Disable the migrated row of one preset whose id a plugin already registers at
 * runtime. The registry rejects a duplicate id, so startup aborts while both the
 * row and the registration exist (#814). The row is kept — `existingIds` then
 * still sees it as migrated and never rewrites it — but a disabled row takes no
 * part in mounting or the startup audit, so the plugin's own registration is the
 * single live preset on the next launch.
 */

export async function disableMigratedLegacyPreset(
  dshHome: string,
  presetId: string,
  note: (line: string) => void
): Promise<boolean> {
  if (!PRESET_ID.test(presetId)) return false
  const profilePatch = join(dshHome, 'profiles', 'web', 'cordis.patch.yml')
  const previous = await readFile(profilePatch, 'utf8').catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  })
  const lines = previous.split('\n')
  // Block boundaries by line, not index-of-string: the preset id can appear in
  // rows outside the migrated block, and only the migrated rows are ours to edit.
  let blockStart = -1
  let blockEnd = -1
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] as string
    if (line.includes(START)) blockStart = index
    else if (line.includes(END)) blockEnd = index
  }
  if (blockStart === -1 || blockEnd === -1 || blockEnd < blockStart) return false

  const wanted = `preset-${presetId}`
  for (let index = blockStart; index <= blockEnd; index++) {
    const match = /^(\s*)- id: (\S+)\s*$/.exec(lines[index] as string)
    if (!match || match[2] !== wanted) continue
    const fieldIndent = `${match[1]}  `
    // The entry's own fields run until the next row at the entry indent.
    for (let scan = index + 1; scan <= blockEnd; scan++) {
      const later = lines[scan] as string
      if (later && !later.startsWith(fieldIndent) && later.trimStart().startsWith('- ')) break
      if (later.startsWith(`${fieldIndent}disabled:`)) return false
    }
    lines.splice(index + 1, 0, `${fieldIndent}disabled: true`)
    await writeTextAtomically(profilePatch, lines.join('\n'))
    note(`[desktop] disabled the migrated legacy preset row for "${presetId}"; a plugin registers it at runtime (#814)`)
    return true
  }
  return false
}

function topLevelBlocks(text: string): Array<{ start: number; end: number; lines: string[] }> {
  const lines = text.split('\n')
  const starts: number[] = []
  for (let index = 0; index < lines.length; index++) {
    if (/^- /.test(lines[index] as string)) starts.push(index)
  }
  return starts.map((start, offset) => {
    const end = starts[offset + 1] ?? lines.length
    return { start, end, lines: lines.slice(start, end) }
  })
}

function blockId(block: string[]): string | undefined {
  const first = block[0] ?? ''
  const direct = /^- id: (\S+)\s*$/.exec(first)
  if (direct) return direct[1]
  if (first.trim() !== '- insert:') return undefined
  for (const line of block.slice(1)) {
    const nested = /^    - id: (\S+)\s*$/.exec(line)
    if (nested) return nested[1]
  }
  return undefined
}

function convertCordisOverride(block: string[]): string[] | undefined {
  if ((block[0] ?? '').trim() !== '- id: preset-cordis') return undefined
  const converted = ['- insert:', '    - id: preset-cordis', "      name: '@deepseek-ai/dsh-agent-preset'"]
  for (const line of block.slice(1)) {
    converted.push(line.length === 0 ? '' : `    ${line}`)
  }
  return converted
}

function ensureAvailability(block: string[], presetId: 'standard' | 'minimal'): string[] {
  const availability = PRESET_AVAILABILITY[presetId]
  if (!availability) return block
  if (block.some((line) => /^\s*availability:/.test(line))) return block
  const next = [...block]
  const idLine = next.findIndex((line) => new RegExp(`^\\s*id: ${presetId}\\s*$`).test(line))
  if (idLine === -1) return block
  const indent = /^(\s*)id:/.exec(next[idLine] as string)?.[1] ?? '        '
  next.splice(idLine + 1, 0, `${indent}availability: ${availability}`)
  return next
}

function ensureCompositionTools(block: string[], presetId: string): string[] {
  const pluginsAt = block.findIndex((line) => /^\s*plugins:\s*$/.test(line))
  if (pluginsAt === -1) return block
  const pluginIndent = /^(\s*)plugins:/.exec(block[pluginsAt] as string)?.[1] ?? '        '
  const rowIndent = `${pluginIndent}  `
  const composition = block.slice(pluginsAt + 1).join('\n')
  const completed = completeComposition(presetId, composition)
  if (completed === composition) return block
  const extra = completed.slice(composition.trimEnd().length).trimEnd()
  if (!extra) return block
  const added = extra.split('\n').map((line) => line.length === 0 ? '' : `${rowIndent}${line}`)
  return [...block.slice(0, pluginsAt + 1), ...block.slice(pluginsAt + 1, block.length), ...added]
}

function rewritePatchText(text: string): string {
  const lines = text.split('\n')
  const blocks = topLevelBlocks(text)
  if (blocks.length === 0) return text
  const prefix = lines.slice(0, blocks[0]?.start ?? 0)
  const rewritten: string[] = [...prefix]
  for (const block of blocks) {
    let next = block.lines
    const cordis = convertCordisOverride(next)
    if (cordis) next = cordis
    const id = blockId(next)?.replace(/^preset-/, '')
    if (id === 'standard' || id === 'minimal') next = ensureAvailability(next, id)
    if (id) next = ensureCompositionTools(next, id)
    rewritten.push(...next)
  }
  const result = rewritten.join('\n')
  return result.endsWith('\n') || text.endsWith('\n') ? (result.endsWith('\n') ? result : `${result}\n`) : result
}

/**
 * Harness 0.4 removed the built-in creator preset. Overrides of `preset-cordis`
 * are skipped, so rewrite them into standalone inserts and keep the saved
 * composition. Whole-row standard/minimal overrides also regain availability
 * and the tools the new runtime expects, without enabling a tool the user
 * already disabled.
 */
export async function rewriteSessionModePresets(dshHome: string, note: (line: string) => void): Promise<void> {
  for (const profile of PROFILE_NAMES) {
    const profilePatch = join(dshHome, 'profiles', profile, 'cordis.patch.yml')
    let previous: string
    try {
      previous = await readFile(profilePatch, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    const next = rewritePatchText(previous)
    if (next === previous) continue
    const document = parseDocument(next)
    if (document.errors.length || !isSeq(document.contents)) {
      throw new Error(`rewritten ${profile} preset patch is not a YAML patch list`)
    }
    const backup = `${profilePatch}${SESSION_MODE_BACKUP}`
    const existing = await lstat(backup).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    })
    if (existing && !existing.isFile()) {
      throw new Error(`rewritten ${profile} preset backup path is not a regular file`)
    }
    if (!existing) {
      await copyFile(profilePatch, backup, constants.COPYFILE_EXCL)
    }
    await writeTextAtomically(profilePatch, next)
    note(`[desktop] rewrote retired creator preset overrides in the ${profile} Profile`)
  }
}
