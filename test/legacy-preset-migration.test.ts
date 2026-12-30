import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyEntryPatches, parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import {
  disableMigratedLegacyPreset,
  migrateLegacyAgentPresets,
  rewriteSessionModePresets
} from '../src/main/profile/legacy-preset-migration'
import { extractDuplicateAgentPresetId } from '../src/main/recovery/harness-log'

const homes: string[] = []
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})

it('converts legacy presets into the web Profile while retaining originals and first backups', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-legacy-preset-'))
  homes.push(home)
  const source = join(home, '.agent-presets', 'custom')
  const profile = join(home, 'profiles', 'web')
  await mkdir(source, { recursive: true })
  await mkdir(profile, { recursive: true })
  const composition = '- id: persona\n  name: "@deepseek-ai/dsh-persona"\n  disabled: !!js process.platform === "win32"\n'
  await writeFile(join(source, 'agent.cordis.yml'), composition)
  await writeFile(join(source, 'preset.yml'), 'name: Custom mode\norder: 9\n')
  await writeFile(join(profile, 'cordis.patch.yml'), '- id: untouched\n  disabled: true\n')
  const notes: string[] = []
  await migrateLegacyAgentPresets(home, (line) => notes.push(line))
  const patch = await readFile(join(profile, 'cordis.patch.yml'), 'utf8')
  expect(patch).toContain('- id: untouched')
  expect(patch).toContain('id: preset-custom')
  expect(patch).toContain('id: custom')
  expect(patch).toContain('disabled: !!js process.platform === "win32"')
  expect(await readFile(join(home, '.agent-presets.pre-0.1.7-backup', 'custom', 'agent.cordis.yml'), 'utf8')).toBe(composition)
  expect(await readFile(`${join(profile, 'cordis.patch.yml')}.pre-0.1.7-backup`, 'utf8')).toBe('- id: untouched\n  disabled: true\n')
  await migrateLegacyAgentPresets(home, (line) => notes.push(line))
  expect(await readFile(join(profile, 'cordis.patch.yml'), 'utf8')).toBe(patch)
  expect(notes).toHaveLength(1)

  const edited = patch.replace('Custom mode', 'Edited in the new Profile')
  await writeFile(join(profile, 'cordis.patch.yml'), edited)
  await migrateLegacyAgentPresets(home, (line) => notes.push(line))
  expect(await readFile(join(profile, 'cordis.patch.yml'), 'utf8')).toBe(edited)
  const imported = join(home, '.agent-presets', 'imported')
  await mkdir(imported)
  await writeFile(join(imported, 'agent.cordis.yml'), composition)
  await migrateLegacyAgentPresets(home, (line) => notes.push(line))
  const extended = await readFile(join(profile, 'cordis.patch.yml'), 'utf8')
  expect(extended).toContain('Edited in the new Profile')
  expect(extended).toContain('id: preset-imported')
  expect(notes).toHaveLength(2)
})

it('updates a shipped preset row and leaves an invalid legacy preset out of the generated patch', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-legacy-preset-'))
  homes.push(home)
  for (const id of ['standard', 'broken']) await mkdir(join(home, '.agent-presets', id), { recursive: true })
  await writeFile(join(home, '.agent-presets', 'standard', 'agent.cordis.yml'), '- id: persona\n  name: "@deepseek-ai/dsh-persona"\n')
  await writeFile(join(home, '.agent-presets', 'broken', 'agent.cordis.yml'), 'not a plugin list\n')
  const notes: string[] = []
  await migrateLegacyAgentPresets(home, (line) => notes.push(line))
  const patch = await readFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
  expect(patch).toContain('- id: preset-standard\n  config:')
  expect(patch).not.toContain('id: preset-broken')
  expect(notes.some((line) => line.includes('broken could not be converted'))).toBe(true)

  const shippedText = await readFile(join(import.meta.dirname, '../node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml'), 'utf8')
  const shipped = parseEntryYaml(shippedText) as Array<Record<string, unknown>>
  const migrated = parseEntryYaml(patch) as Array<Record<string, unknown>>
  const warnings: string[] = []
  const entries = applyEntryPatches(applyEntryPatches([], shipped, (warning) => warnings.push(warning)).data, migrated, (warning) => warnings.push(warning)).data
  const standard = entries.find((entry) => entry.id === 'preset-standard') as { config?: { id?: string; availability?: string; plugins?: Array<{ id: string }> } } | undefined
  expect(warnings).toEqual([])
  expect(standard?.config?.id).toBe('standard')
  expect(standard?.config?.availability).toBe('legacy')
  expect(standard?.config?.plugins?.map((entry) => entry.id)).toEqual(['persona', 'tool-registry-native', 'tool-cua'])
})

it('inserts a converted creator preset instead of overriding the removed built-in row', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-legacy-preset-'))
  homes.push(home)
  await mkdir(join(home, '.agent-presets', 'cordis'), { recursive: true })
  await writeFile(join(home, '.agent-presets', 'cordis', 'agent.cordis.yml'), '- id: persona\n  name: "@deepseek-ai/dsh-persona"\n')
  await migrateLegacyAgentPresets(home, () => {})
  const patch = await readFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
  expect(patch).toContain('- insert:\n    - id: preset-cordis')
  expect(patch).not.toMatch(/^- id: preset-cordis$/mu)
  expect(patch).toContain('tool-registry-ptc')
  expect(patch).toContain('tool-cua')
})

it('appends a legacy preset to a fresh Profile patch with comments and an empty flow list', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-legacy-preset-'))
  homes.push(home)
  const source = join(home, '.agent-presets', 'custom')
  const profile = join(home, 'profiles', 'web')
  await mkdir(source, { recursive: true })
  await mkdir(profile, { recursive: true })
  await writeFile(join(source, 'agent.cordis.yml'), '- id: persona\n  name: "@deepseek-ai/dsh-persona"\n')
  const patchPath = join(profile, 'cordis.patch.yml')
  await writeFile(patchPath, '# Existing Profile comment\n[]\n')

  await migrateLegacyAgentPresets(home, () => {})
  const patch = await readFile(patchPath, 'utf8')
  expect(patch).toContain('# Existing Profile comment')
  expect(patch).toContain('id: preset-custom')
  expect(patch).not.toMatch(/^\[\]$/mu)
  expect(parseEntryYaml(patch)).toBeInstanceOf(Array)
  await migrateLegacyAgentPresets(home, () => {})
  expect(await readFile(patchPath, 'utf8')).toBe(patch)
})

describe('disableMigratedLegacyPreset', () => {
  const homes: string[] = []
  afterEach(async () => {
    await Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })))
    homes.length = 0
  })

  async function patchHome(patch: string): Promise<string> {
    const home = await mkdtemp(join(tmpdir(), 'dsh-preset-disable-'))
    homes.push(home)
    await mkdir(join(home, 'profiles', 'web'), { recursive: true })
    await writeFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), patch)
    return home
  }

  it('disables only the named migrated preset row and stays idempotent', async () => {
    const home = await patchHome(`# dsh-desktop legacy presets begin
- insert:
    - id: preset-aitoearn
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: aitoearn
        plugins:
          - aitoearn-plugin
- insert:
    - id: preset-other
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: other
        plugins:
          - other-plugin
# dsh-desktop legacy presets end
`)
    const changedFirst = await disableMigratedLegacyPreset(home, 'aitoearn', () => {})
    expect(changedFirst).toBe(true)
    const first = await readFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    expect(first).toContain('    - id: preset-aitoearn\n      disabled: true')
    expect(first).not.toContain('preset-other\n      disabled')

    const changedSecond = await disableMigratedLegacyPreset(home, 'aitoearn', () => {})
    expect(changedSecond).toBe(false)
    const second = await readFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    expect(second.match(/disabled: true/g)).toHaveLength(1)
  })

  it('disables a built-in-style preset row at its own field indent', async () => {
    const home = await patchHome(`# dsh-desktop legacy presets begin
- id: preset-standard
  config:
    id: standard
    plugins:
      - standard-plugin
# dsh-desktop legacy presets end
`)
    expect(await disableMigratedLegacyPreset(home, 'standard', () => {})).toBe(true)
    const text = await readFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    expect(text).toContain('- id: preset-standard\n  disabled: true')
  })

  it('leaves rows outside the migration block alone', async () => {
    const home = await patchHome(`- id: preset-aitoearn
  config:
    id: aitoearn
# dsh-desktop legacy presets begin
- insert:
    - id: preset-real
      name: '@deepseek-ai/dsh-agent-preset'
# dsh-desktop legacy presets end
`)
    expect(await disableMigratedLegacyPreset(home, 'aitoearn', () => {})).toBe(false)
  })
})

describe('rewriteSessionModePresets', () => {
  it('rewrites saved creator overrides in web and desktop and stays idempotent', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-preset-rewrite-'))
    homes.push(home)
    const original = `- id: preset-cordis
  config:
    id: cordis
    plugins:
      - id: persona
        name: "@deepseek-ai/dsh-persona"
        disabled: !!js process.platform === "win32"
- id: preset-standard
  config:
    id: standard
    plugins:
      - id: persona
        name: "@deepseek-ai/dsh-persona"
`
    for (const profile of ['web', 'desktop']) {
      await mkdir(join(home, 'profiles', profile), { recursive: true })
      await writeFile(join(home, 'profiles', profile, 'cordis.patch.yml'), original)
    }
    const notes: string[] = []
    await rewriteSessionModePresets(home, (line) => notes.push(line))
    for (const profile of ['web', 'desktop']) {
      const patch = await readFile(join(home, 'profiles', profile, 'cordis.patch.yml'), 'utf8')
      expect(patch).toContain('- insert:\n    - id: preset-cordis')
      expect(patch).toContain('disabled: !!js process.platform === "win32"')
      expect(patch).toContain('availability: legacy')
      expect(patch).toContain('tool-cua')
      expect(await readFile(join(home, 'profiles', profile, 'cordis.patch.yml.pre-0.4.1-backup'), 'utf8')).toBe(original)
    }
    const rewritten = await readFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    await rewriteSessionModePresets(home, (line) => notes.push(line))
    expect(await readFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')).toBe(rewritten)
    expect(notes).toHaveLength(2)
  })

  it('keeps a user-written availability and leaves the original file when rewrite cannot publish', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-preset-rewrite-'))
    homes.push(home)
    await mkdir(join(home, 'profiles', 'web'), { recursive: true })
    const original = `- id: preset-minimal
  config:
    id: minimal
    availability: legacy
    plugins:
      - id: tool-fs
        name: "@deepseek-ai/dsh-tool-fs"
        config:
          write: false
`
    const patchPath = join(home, 'profiles', 'web', 'cordis.patch.yml')
    await writeFile(patchPath, original)
    await rewriteSessionModePresets(home, () => {})
    const rewritten = await readFile(patchPath, 'utf8')
    expect(rewritten).toContain('availability: legacy')
    expect(rewritten).not.toContain('availability: hidden')
    expect(rewritten).toContain('write: false')
  })

  it('leaves the original patch when the rewrite backup cannot be created', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-preset-rewrite-'))
    homes.push(home)
    await mkdir(join(home, 'profiles', 'web'), { recursive: true })
    const original = `- id: preset-cordis
  config:
    id: cordis
    plugins:
      - id: persona
        name: "@deepseek-ai/dsh-persona"
`
    const patchPath = join(home, 'profiles', 'web', 'cordis.patch.yml')
    await writeFile(patchPath, original)
    await mkdir(`${patchPath}.pre-0.4.1-backup`)
    await expect(rewriteSessionModePresets(home, () => {})).rejects.toThrow()
    expect(await readFile(patchPath, 'utf8')).toBe(original)
  })
})

describe('extractDuplicateAgentPresetId', () => {
  it('reads the duplicate preset id from the latest stderr attempt logs', () => {
    const logs = [
      '[stderr] older attempt: noise',
      '[2026-10-27T00:00:00.000Z] attempt marker',
      '[stderr] error agent-preset: Error: Duplicate agent preset: aitoearn'
    ]
    expect(extractDuplicateAgentPresetId(logs)).toBe('aitoearn')
    expect(extractDuplicateAgentPresetId(['[stderr] unrelated'])).toBeUndefined()
  })
})
