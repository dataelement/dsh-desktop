import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { composeEntries, initProfile, loadOverlayPatches, readProfilePatches } from '@deepseek-ai/dsh-app-boot'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  computerUseEnabled,
  readComputerUseEnabled,
  setComputerUseEnabled,
  writeComputerUseEnabled
} from '../src/main/profile/computer-use-switch'
import { disableProfilePlugin, enableProfilePlugin } from '../src/main/profile/plugin-disable'
import { COMPUTER_USE_SWITCH } from '../src/main/profile/computer-use-identity'

const patch = [
  '- id: keep-me',
  '  config: { enabled: true, note: stay }',
  '- id: ui-cua',
  "  name: '@deepseek-ai/dsh-cua'",
  '  config: { enabled: true, note: stay }',
  ''
].join('\n')

it('treats a missing Computer Use value as on outside Linux', () => {
  expect(computerUseEnabled('[]\n', 'darwin')).toBe(true)
  expect(computerUseEnabled('[]\n', 'linux')).toBe(false)
  expect(computerUseEnabled(patch, 'darwin')).toBe(true)
})

it('changes only the Computer Use enabled flag', () => {
  expect(computerUseEnabled(patch, 'win32')).toBe(true)
  const turnedOff = setComputerUseEnabled(patch, false)
  expect(turnedOff).toEqual({
    text: patch.replace("name: '@deepseek-ai/dsh-cua'\n  config: { enabled: true", "name: '@deepseek-ai/dsh-cua'\n  config: { enabled: false"),
    changed: true
  })
  if (!('text' in turnedOff)) throw new Error('expected a patch')
  expect(computerUseEnabled(turnedOff.text, 'win32')).toBe(false)
  expect(setComputerUseEnabled(turnedOff.text, false)).toEqual({ text: turnedOff.text, changed: false })
})

it.each([
  ['map alias wins', '- id: ui-cua\n  config: &on { enabled: true }\n- id: ui-cua\n  config: { enabled: false }\n- id: ui-cua\n  config: *on\n', true],
  ['boolean alias', '- id: ui-cua\n  config: { enabled: &off false }\n- id: ui-cua\n  config: { enabled: *off }\n', false],
  ['row alias', '- &off { id: ui-cua, config: { enabled: false } }\n- id: ui-cua\n  config: { enabled: true }\n- *off\n', false],
  ['shared anchor', '- id: ui-cua\n  config: &config { enabled: false }\n- id: other\n  config: *config\n', false],
  ['empty config alias', '- id: ui-cua\n  config: &defaults {}\n- id: ui-cua\n  config: *defaults\n', true]
] as const)('matches Harness and refuses unsafe Profile writes (%s)', async (_label, text, expected) => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-cua-alias-'))
  const directory = join(home, 'profiles', 'desktop')
  const path = join(directory, 'cordis.patch.yml')
  await mkdir(directory, { recursive: true })
  await writeFile(path, text)
  const entries = composeEntries([[{ insert: [{ id: 'ui-cua', name: COMPUTER_USE_SWITCH }, { id: 'other', name: 'other' }] }], loadOverlayPatches('dsh', path)])
  const config = entries.find(row => row.id === 'ui-cua')?.config as { enabled?: boolean }
  expect(config.enabled ?? true).toBe(expected)
  expect(await readComputerUseEnabled(home, 'desktop', 'darwin')).toBe(expected)
  for (const enabled of [false, true]) {
    expect(setComputerUseEnabled(text, enabled)).toMatchObject({ error: expect.stringContaining('YAML') })
    expect(await writeComputerUseEnabled(home, 'desktop', enabled)).toMatchObject({ ok: false, detail: expect.stringContaining('YAML') })
  }
  expect(await readFile(path, 'utf8')).toBe(text)
})

it('does not reject an unrelated alias while editing a plain ui-cua config', () => {
  const text = '- id: other\n  config: &saved {}\n- id: unrelated\n  config: *saved\n- id: ui-cua\n  config: { enabled: true }\n'
  expect(setComputerUseEnabled(text, false)).toEqual({ changed: true, text: text.replace('enabled: true', 'enabled: false') })
})

it('writes the switch atomically and leaves the rest of the profile patch', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-cua-switch-'))
  const directory = join(home, 'profiles', 'desktop')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'cordis.patch.yml'), patch)
  const result = await writeComputerUseEnabled(home, 'desktop', false)
  expect(result).toEqual({ ok: true, changed: true })
  expect(await readFile(join(directory, 'cordis.patch.yml'), 'utf8')).toContain('note: stay')
  expect(await readFile(join(directory, 'cordis.patch.yml'), 'utf8')).toContain('enabled: false')
})

it.each([
  [false, 'config: { enabled: true }', true],
  [true, 'config: { enabled: false }', false],
  [false, 'config: { blockPreview: true }', true],
  [false, 'config: {}', true],
  [false, 'disabled: false', false]
] as const)('matches Host composition for Profile %s followed by Home %s', async (local, overlay, expected) => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-cua-layers-'))
  const dir = join(home, 'profiles', 'desktop')
  const patchPath = join(dir, 'cordis.patch.yml')
  const installAnchor = join(dir, 'package.json')
  initProfile(dir, [])
  expect(await readComputerUseEnabled(home, 'desktop', 'darwin')).toBe(true)
  const original = `- id: ui-cua\n  config: { enabled: ${local} }\n`
  const shared = `- id: ui-cua\n  ${overlay}\n`
  const homePath = join(home, 'cordis.patch.yml')
  await writeFile(patchPath, original)
  await writeFile(homePath, shared)
  const runtimeValue = () => {
    const patches = readProfilePatches('dsh', { dir, home, patchPath, name: 'desktop', cwd: dir, installAnchor,
      startedBundles: [], overlayPaths: [], telemetryDisabledEnv: undefined })
    const entries = composeEntries([[{ insert: [{ id: 'ui-cua', name: COMPUTER_USE_SWITCH }] }], patches])
    const config = entries.find(row => row.id === 'ui-cua')?.config as { enabled?: boolean } | undefined
    return config?.enabled ?? true
  }
  expect(runtimeValue()).toBe(expected)
  expect(await readComputerUseEnabled(home, 'desktop', 'darwin')).toBe(runtimeValue())
  expect(await readComputerUseEnabled(home, 'desktop', 'win32')).toBe(runtimeValue())
  expect(await readComputerUseEnabled(home, 'desktop', 'linux')).toBe(false)
  expect(await writeComputerUseEnabled(home, 'desktop', expected)).toEqual({ ok: true, changed: false })
  const result = expected ? await disableProfilePlugin(home, COMPUTER_USE_SWITCH, 'desktop')
    : await enableProfilePlugin(home, COMPUTER_USE_SWITCH, 'desktop')
  if (overlay.startsWith('config:')) {
    expect(result).toMatchObject({ ok: false, detail: expect.stringContaining('$DSH_HOME/cordis.patch.yml') })
    expect(await readFile(patchPath, 'utf8')).toBe(original)
    expect(runtimeValue()).toBe(expected)
  } else {
    expect(result.ok).toBe(true)
    expect(runtimeValue()).toBe(!expected)
  }
  expect(await readFile(homePath, 'utf8')).toBe(shared)
})

it.each(['- id: ui-cua\n  config: [', '- id: ui-cua\n  config: { enabled: "false" }'])('refuses an unverifiable Home patch without editing either file: %s', async shared => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-cua-unreadable-'))
  const path = join(home, 'cordis.patch.yml')
  await writeFile(path, shared)
  expect(await writeComputerUseEnabled(home, 'desktop', false)).toMatchObject({ ok: false, detail: expect.stringContaining('$DSH_HOME/cordis.patch.yml') })
  expect(await readFile(path, 'utf8')).toBe(shared)
  await expect(readFile(join(home, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})

it('creates the disable row when the profile patch is missing', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-cua-missing-'))
  const result = await writeComputerUseEnabled(home, 'desktop', false)
  expect(result).toEqual({ ok: true, changed: true })
  expect(await readFile(join(home, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8')).toContain('enabled: false')
  expect(await readComputerUseEnabled(home, 'desktop', 'darwin')).toBe(false)
})

it('does not fabricate a profile override when only Home disabled Computer Use', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-cua-home-off-'))
  await writeFile(join(home, 'cordis.patch.yml'), "- id: ui-cua\n  name: '@deepseek-ai/dsh-cua'\n  config:\n    enabled: false\n")
  const result = await writeComputerUseEnabled(home, 'desktop', true)
  expect(result).toMatchObject({ ok: false, detail: expect.stringContaining('$DSH_HOME/cordis.patch.yml') })
  await expect(readFile(join(home, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readComputerUseEnabled(home, 'desktop', 'darwin')).toBe(false)
})

it('keeps the default profile patch loadable by the Host when the switch is turned off and on', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-cua-template-'))
  const directory = join(home, 'profiles', 'desktop')
  initProfile(directory, ['@deepseek-ai/dsh-base'])
  const path = join(directory, 'cordis.patch.yml')
  const header = (await readFile(path, 'utf8')).split('\n').filter(line => line.startsWith('#'))
  expect(header.length).toBeGreaterThan(0)
  for (const enabled of [false, true, false]) {
    const result = enabled
      ? await enableProfilePlugin(home, COMPUTER_USE_SWITCH, 'desktop')
      : await disableProfilePlugin(home, COMPUTER_USE_SWITCH, 'desktop')
    expect(result.ok).toBe(true)
    expect(loadOverlayPatches('dsh', path)).toEqual([{ id: 'ui-cua', name: '@deepseek-ai/dsh-cua', config: { enabled } }])
    expect(await readComputerUseEnabled(home, 'desktop', 'darwin')).toBe(enabled)
  }
  const text = await readFile(path, 'utf8')
  for (const line of header) expect(text).toContain(line)
})

it('leaves the default profile template untouched when Home controls the switch', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-cua-template-home-'))
  const directory = join(home, 'profiles', 'desktop')
  initProfile(directory, ['@deepseek-ai/dsh-base'])
  await writeFile(join(home, 'cordis.patch.yml'), '- id: ui-cua\n  config:\n    enabled: false\n')
  expect(await writeComputerUseEnabled(home, 'desktop', true)).toMatchObject({ ok: false })
  expect(loadOverlayPatches('dsh', join(directory, 'cordis.patch.yml'))).toHaveLength(0)
  expect(await readComputerUseEnabled(home, 'desktop', 'darwin')).toBe(false)
})

// The loader replaces `config` as a whole, so appending a second row would drop the user's other settings.
it.each([
  ['block config', '- id: ui-cua\n  config:\n    blockPreview: true\n', { blockPreview: true }],
  ['block config with CRLF', '- id: ui-cua\r\n  config:\r\n    blockPreview: true\r\n', { blockPreview: true }],
  ['flow config', '- id: ui-cua\n  config: { blockPreview: true }\n', { blockPreview: true }],
  ['empty config', '- id: ui-cua\n  config: {}\n', {}],
  ['flow list', '[{ id: ui-cua, config: { blockPreview: true } }]\n', { blockPreview: true }],
  ['later row wins', '- id: ui-cua\n  config: { enabled: false }\n- id: ui-cua\n  config: { blockPreview: true }\n', { blockPreview: true }]
])('adds the switch to an existing row without dropping its settings (%s)', (_label, text, settings) => {
  const result = setComputerUseEnabled(text, false)
  if (!('text' in result)) throw new Error(result.error)
  const rows = parse(result.text) as Array<{ config?: unknown }>
  expect(rows).toHaveLength((parse(text) as unknown[]).length)
  expect(rows.at(-1)?.config).toEqual({ enabled: false, ...settings })
})

it.each([
  ['comments only', '# note\n'],
  ['comment after the placeholder', '[]\n# note\n'],
  ['spaced placeholder', '[ ]\n'],
  ['placeholder without a newline', '# note\n[]'],
  ['other rows', '- id: a\n  disabled: true'],
  ['row without a config', '- id: ui-cua\n  disabled: false\n'],
  ['document marker', '---\n[]\n'],
  ['flow list', '[{ id: a, disabled: true }]\n'],
  ['multi-line flow list', '[\n  { id: a, disabled: true }\n]\n'],
  ['indented list', '  - id: a\n    disabled: true\n'],
  ['document end marker', '- id: a\n  disabled: true\n...\n'],
  ['invalid YAML', '- id: a\n  b: [\n']
])('either writes a valid list with every row or leaves the file alone (%s)', async (_label, text) => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-cua-shapes-'))
  const path = join(home, 'profiles', 'desktop', 'cordis.patch.yml')
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, text)
  const result = await writeComputerUseEnabled(home, 'desktop', false)
  const after = await readFile(path, 'utf8')
  if (!result.ok) {
    expect(after).toBe(text)
    return
  }
  const before = (parse(text) ?? []) as unknown[]
  expect(loadOverlayPatches('dsh', path)).toEqual([...before, { id: 'ui-cua', name: '@deepseek-ai/dsh-cua', config: { enabled: false } }])
  expect(await readComputerUseEnabled(home, 'desktop', 'darwin')).toBe(false)
})
