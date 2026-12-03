import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// Print a version for a locally built package: the package version plus a build
// stamp and the commit it was built from, so a later `apt install ./dist/…deb`
// upgrades an earlier local build instead of answering "already the newest
// version", and the artifact can be traced back to an exact tree.
//
// Only `package:linux:x64:local` uses this. The release workflow sets the
// version from its tag, so released packages keep the plain tag version.
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { version } = JSON.parse(await readFile(path.join(projectRoot, 'package.json'), 'utf8'))
const git = (...args) => execFileSync('git', args, { cwd: projectRoot, encoding: 'utf8' }).trim()

const now = new Date()
const pad = value => String(value).padStart(2, '0')
const stamp = [
  now.getFullYear(),
  pad(now.getMonth() + 1),
  pad(now.getDate()),
  pad(now.getHours()),
  pad(now.getMinutes())
].join('')

console.log(`${version}+local.${stamp}.${git('rev-parse', '--short=7', 'HEAD')}`)
