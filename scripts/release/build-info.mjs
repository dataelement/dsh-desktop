import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// Record what a local package build contains, next to the artifacts it produced.
// Traceability needs the exact commit and build version, and the artifact hashes
// let a later install be matched against this record.
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const version = process.argv[2]
if (!version) {
  console.error('Usage: node scripts/release/build-info.mjs <artifact-version>')
  process.exit(2)
}

const git = (...args) => execFileSync('git', args, { cwd: projectRoot, encoding: 'utf8' }).trim()
const { version: baseVersion, devDependencies } = JSON.parse(await readFile(path.join(projectRoot, 'package.json'), 'utf8'))
const dist = path.join(projectRoot, 'dist')
const artifacts = []
for (const name of (await readdir(dist)).sort()) {
  // Keep earlier builds in dist/ from leaking into this build's record.
  if (!/\.(deb|AppImage)$/.test(name) || !name.includes(version)) continue
  const file = path.join(dist, name)
  const bytes = await readFile(file)
  artifacts.push({
    file: name,
    size: (await stat(file)).size,
    sha256: createHash('sha256').update(bytes).digest('hex')
  })
}

const info = {
  product: 'DSH Desktop (Linux x64)',
  version,
  baseVersion,
  gitBranch: git('rev-parse', '--abbrev-ref', 'HEAD'),
  gitCommit: git('rev-parse', 'HEAD'),
  gitDescribe: git('describe', '--tags', '--always', '--dirty'),
  builtAt: new Date().toISOString(),
  runtime: {
    node: process.version,
    electron: devDependencies.electron
  },
  artifacts
}

const output = path.join(dist, 'build-info.json')
await writeFile(output, `${JSON.stringify(info, null, 2)}\n`)
console.log(output)
