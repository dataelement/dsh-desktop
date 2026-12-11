/** Version-sensitive installation path selection for Profile maintenance. */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

export function installedDshEntryPath(runtimeDirectory: string): string {
  const require = createRequire(join(runtimeDirectory, 'package.json'))
  return join(dirname(require.resolve('@deepseek-ai/dsh/package.json')), 'lib', 'bin.js')
}
