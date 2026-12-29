import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { PlatformPackager } = require('app-builder-lib')
const { Arch } = require('builder-util')
const { verifyOfficeWasmInput } = require('../scripts/release/verify-office-wasm-input.cjs')
const beforePack = require('../scripts/release/before-pack.cjs')
const name = '@deepseek-ai/libreoffice-kit-wasm'
const version = '0.2.4'
const engine = {
  kind: 'wasm', programDirectory: '/instdir/program', loader: 'assets/dsoffice.cjs', wasm: 'assets/dsoffice.wasm',
  data: 'assets/dsoffice.data', metadata: 'assets/dsoffice.data.js.metadata'
}
const entries = [engine.loader, engine.wasm, engine.data, engine.metadata]
const requiredAssets = ['dsoffice.cjs', 'dsoffice.wasm', 'dsoffice.data', 'dsoffice.data.js.metadata']

it('keeps the four-file fallback contract explicit', async () => {
  const { assets } = require('../build/office-wasm-cache.cjs')
  expect([...assets]).toEqual(requiredAssets)
})

let root, directory, manifest
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'office-input-'))
  directory = join(root, 'node_modules', name)
  await mkdir(join(directory, 'assets'), { recursive: true })
  await writeFile(join(root, 'package.json'), JSON.stringify({ optionalDependencies: { [name]: version } }))
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version }))
  manifest = { schemaVersion: 1, version, platform: 'wasm', status: 'built', engine, files: {} }
  for (const entry of entries) {
    await writeFile(join(directory, entry), entry)
    manifest.files[entry] = createHash('sha256').update(entry).digest('hex')
  }
  await writeFile(join(directory, 'prebuilds.json'), JSON.stringify(manifest))
})
afterEach(() => rm(root, { recursive: true, force: true }))

it.each(['win32', 'linux'])('requires the optional package on %s before build and direct packaging', async platform => {
  await verifyOfficeWasmInput(root, platform, 'x64')
  await unlink(join(directory, 'package.json'))
  const context = { packager: { projectDir: root }, electronPlatformName: platform, arch: Arch.x64 }
  const diagnostic = `${platform}-x64 at ${join(directory, 'package.json')}`
  await expect(verifyOfficeWasmInput(root, platform, 'x64')).rejects.toThrow(diagnostic)
  await expect(beforePack(context)).rejects.toThrow(diagnostic)
  await verifyOfficeWasmInput(root, 'darwin', 'arm64')
})

it.each(entries)('rejects corrupt and missing %s with target and path', async entry => {
  const file = join(directory, entry)
  await writeFile(file, 'damaged')
  await expect(verifyOfficeWasmInput(root, 'win32', 'x64')).rejects.toThrow(`win32-x64 at ${file}: SHA-256 mismatch`)
  await unlink(file)
  await expect(verifyOfficeWasmInput(root, 'linux', 'x64')).rejects.toThrow(`linux-x64 at ${file}: ENOENT`)
})

it('checks the installed version against the root pin, not just the manifest', async () => {
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version: '0.2.3' }))
  await expect(verifyOfficeWasmInput(root, 'linux', 'x64')).rejects.toThrow(`${name}@${version}`)
})

it.each([{ version: '0.2.3' }, { status: 'missing' }, { files: {} }, { engine: { ...engine, loader: engine.data } }])(
  'rejects invalid prebuilds metadata %j', async change => {
    const file = join(directory, 'prebuilds.json')
    await writeFile(file, JSON.stringify({ ...manifest, ...change }))
    await expect(verifyOfficeWasmInput(root, 'win32', 'x64')).rejects.toThrow(`win32-x64 at ${file}`)
  }
)

it('keeps the check on shared build and builder entries but outside prepackaged signing', async () => {
  const { scripts, build } = require('../package.json')
  expect(scripts.build.startsWith('node scripts/release/verify-office-wasm-input.cjs && ')).toBe(true)
  expect(require('../' + build.beforePack)).toBe(beforePack)
  // Exercise only the pinned builder's early return; never start a packaging job.
  await unlink(join(directory, 'package.json'))
  const packager = {
    packagerOptions: { prepackaged: join(root, 'win-unpacked') }, projectDir: root,
    info: { cancellationToken: { cancelled: false }, emitBeforePack: beforePack }
  }
  const options = { platformName: 'win32', arch: Arch.x64 }
  await PlatformPackager.prototype.doPack.call(packager, options)
  delete packager.packagerOptions.prepackaged
  await expect(PlatformPackager.prototype.doPack.call(packager, options)).rejects.toThrow('Office WASM input win32-x64')
})
