import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { computerUseEnabled, setComputerUseEnabled, writeComputerUseEnabled } from '../src/main/profile/computer-use-switch'

const patch = [
  '- id: keep-me',
  '  config: { enabled: true, note: stay }',
  '- id: ui-cua',
  "  name: '@deepseek-ai/dsh-cua'",
  '  config: { enabled: true, note: stay }',
  ''
].join('\n')

it('changes only the Computer Use enabled flag', () => {
  expect(computerUseEnabled(patch)).toBe(true)
  const turnedOff = setComputerUseEnabled(patch, false)
  expect(turnedOff).toEqual({
    text: patch.replace("name: '@deepseek-ai/dsh-cua'\n  config: { enabled: true", "name: '@deepseek-ai/dsh-cua'\n  config: { enabled: false"),
    changed: true
  })
  if (!('text' in turnedOff)) throw new Error('expected a patch')
  expect(computerUseEnabled(turnedOff.text)).toBe(false)
  expect(setComputerUseEnabled(turnedOff.text, false)).toEqual({ text: turnedOff.text, changed: false })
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
