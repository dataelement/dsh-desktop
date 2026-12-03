import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { assignProfilePatchConfig } from '../../src/main/profile/profile-patch-config'
import {
  appendMissingThemePreference,
  inheritMissingDesktopTheme,
  savedDesktopThemePreference,
  themePreferenceFromProfilePatch
} from '../../src/main/shell/desktop-theme-preference'

const themeRow = (preference: string) =>
  `- id: ui-theme\n  name: "@deepseek-ai/dsh-client-ui-theme"\n  config:\n    preference: ${preference}\n`

const modelRow = '- id: agent-default-model\n  name: "@deepseek-ai/dsh-agent-default-model"\n  config:\n    model: bisheng:260\n'

async function profileHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'dsh-theme-'))
  await mkdir(join(home, 'profiles', 'desktop'), { recursive: true })
  await mkdir(join(home, 'profiles', 'web'), { recursive: true })
  return home
}

describe('saved desktop appearance', () => {
  it('reads dark, light, and system, and does not treat a missing value as light', () => {
    expect(themePreferenceFromProfilePatch(themeRow('dark'))).toBe('dark')
    expect(themePreferenceFromProfilePatch(themeRow('light'))).toBe('light')
    expect(themePreferenceFromProfilePatch(themeRow('system'))).toBe('system')
    expect(themePreferenceFromProfilePatch(modelRow)).toBeUndefined()
    expect(themePreferenceFromProfilePatch(`${themeRow('dark')}${themeRow('system')}`)).toBe('system')
    expect(themePreferenceFromProfilePatch('- id: ui-theme\n  config:\n    preference: 1\n')).toBeUndefined()
    expect(themePreferenceFromProfilePatch('not: sequence\n')).toBeUndefined()
  })

  it('uses the old web profile when desktop has no explicit appearance', async () => {
    const home = await profileHome()
    await writeFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), themeRow('dark'))
    await writeFile(join(home, 'profiles', 'desktop', 'cordis.patch.yml'), modelRow)
    expect(await savedDesktopThemePreference(home, 'desktop')).toBe('dark')
    await writeFile(join(home, 'profiles', 'desktop', 'cordis.patch.yml'), `${modelRow}${themeRow('light')}`)
    expect(await savedDesktopThemePreference(home, 'desktop')).toBe('light')
    await mkdir(join(home, 'profiles', 'desktop-safe-mode'), { recursive: true })
    await writeFile(join(home, 'profiles', 'desktop-safe-mode', 'cordis.patch.yml'), modelRow)
    expect(await savedDesktopThemePreference(home, 'desktop-safe-mode')).toBe('light')
  })

  it('adds only a missing ui-theme row and leaves an explicit choice and other rows alone', async () => {
    const home = await profileHome()
    const desktopPath = join(home, 'profiles', 'desktop', 'cordis.patch.yml')
    const original = `${modelRow}- id: expr\n  config:\n    value: !!js |\n      1 + 1\n`
    await writeFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), themeRow('dark'))
    await writeFile(desktopPath, original)
    expect(await inheritMissingDesktopTheme(home)).toBe('inherited')
    const merged = await readFile(desktopPath, 'utf8')
    expect(merged.startsWith(original)).toBe(true)
    expect(merged).toContain('preference: dark')
    expect(merged.match(/id: ui-theme/g)).toHaveLength(1)
    expect(merged).toContain('!!js')
    expect(merged).toContain('model: bisheng:260')

    await writeFile(desktopPath, `${modelRow}${themeRow('light')}`)
    expect(await inheritMissingDesktopTheme(home)).toBe('unchanged')
    expect(await readFile(desktopPath, 'utf8')).toBe(`${modelRow}${themeRow('light')}`)
    expect(appendMissingThemePreference(`${modelRow}${themeRow('system')}`, 'dark')).toBeUndefined()
  })

  it('does not create a desktop profile just to store web appearance', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-theme-missing-'))
    await mkdir(join(home, 'profiles', 'web'), { recursive: true })
    await writeFile(join(home, 'profiles', 'web', 'cordis.patch.yml'), themeRow('dark'))
    expect(await inheritMissingDesktopTheme(home)).toBe('unchanged')
    expect(await savedDesktopThemePreference(home, 'desktop')).toBe('dark')
  })
})

describe('profile patch config rows', () => {
  it('updates the existing row when a package name becomes a file URL', () => {
    const original = `${modelRow}${themeRow('dark')}`
    const fileName = 'file:///tmp/dsh-client-ui-theme/lib/index.js'
    const once = assignProfilePatchConfig(original, 'ui-theme', fileName, { preference: 'dark' })
    const twice = assignProfilePatchConfig(once, 'ui-theme', fileName, { preference: 'light' })
    const rows = parse(twice) as Array<{ id?: string, name?: string, config?: { preference?: string, model?: string } }>
    const theme = rows.filter(row => row.id === 'ui-theme')
    expect(theme).toHaveLength(1)
    expect(theme[0]?.name).toBe(fileName)
    expect(theme[0]?.config?.preference).toBe('light')
    expect(rows.find(row => row.id === 'agent-default-model')?.config?.model).toBe('bisheng:260')
  })

  it('does not turn an insert directive into the saved config row', () => {
    const original = '- id: ui-theme\n  name: "@deepseek-ai/dsh-client-ui-theme"\n  insert:\n    - name: "@deepseek-ai/dsh-client-ui-theme"\n'
    const next = assignProfilePatchConfig(original, 'ui-theme', '@deepseek-ai/dsh-client-ui-theme', { preference: 'dark' })
    const rows = parse(next) as Array<{ id?: string, insert?: unknown, config?: { preference?: string } }>
    expect(rows.filter(row => row.id === 'ui-theme')).toHaveLength(2)
    expect(rows.some(row => row.insert !== undefined && row.config === undefined)).toBe(true)
    expect(rows.some(row => row.config?.preference === 'dark' && row.insert === undefined)).toBe(true)
  })
})
