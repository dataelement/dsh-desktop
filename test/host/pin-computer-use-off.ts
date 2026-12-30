import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Keep Host tests from starting native Computer Use helpers. */
export const COMPUTER_USE_OFF_PATCH = [
  '- id: ui-cua',
  "  name: '@deepseek-ai/dsh-cua'",
  '  config:',
  '    enabled: false',
  ''
].join('\n')

export async function pinComputerUseOff(home: string, profile = 'desktop'): Promise<void> {
  const directory = join(home, 'profiles', profile)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'cordis.patch.yml'), COMPUTER_USE_OFF_PATCH)
}
