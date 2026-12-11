import { access } from 'node:fs/promises'
import { constants } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const { officialWindowsPayloadFiles } = require('./official-payload.cjs')

if (process.platform !== 'win32') {
  console.log('Windows CUA payload verification runs on win32 after the optional package is installed.')
  process.exit(0)
}

const root = join(import.meta.dirname, '../..')
const directory = join(root, 'node_modules/@deepseek-ai/dsh-cua-windows/native/bin/win-' + process.arch)
await access(join(directory, 'dsh-cua-windows.exe'), constants.X_OK)
for (const file of officialWindowsPayloadFiles) await access(join(directory, file))
await access(join(root, 'node_modules/@deepseek-ai/dsh-cua-windows/LICENSE'))
console.log('Windows CUA official payload files are present: ' + officialWindowsPayloadFiles.length)
