import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { finished } from 'node:stream/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const asar = require('@electron/asar')
const { createRuntimeManifest, writeRuntimeManifest, verifyRuntimeManifest, parseManifest, runtimePath } = require('../scripts/release/runtime-manifest.cjs')
const { runtimeRequirements, forbiddenFiles } = require('../scripts/release/runtime-requirements.cjs')
const { buildPackageGraph, verifyPackageGraph } = require('../scripts/release/runtime-package-graph.cjs')
const { finalRuntimeManifest } = require('../scripts/release/final-runtime-manifest.cjs')
let root, source, resources, archive
const target = { platform: process.platform, arch: process.arch }
const exec = promisify(execFile)
const policy = { release: '1.0.0', packageVersions: { 'app.asar/node_modules/plugin': '1.0.0' },
  requiredPackages: { plugin: '1.0.0' }, files: [{ path: 'app.asar/entry.js' },
    { path: 'app.asar/node_modules/plugin/helper', unpacked: true, executable: true }] }
async function put(file, body) { await mkdir(dirname(file), { recursive: true }); await writeFile(file, body) }
async function closedArchive(input, output, options) {
  // This locked ASAR writer resolves with out.end(), before its buffered bytes finish writing.
  const stream = await asar.createPackageWithOptions(input, output, options)
  await finished(stream)
}
async function pack() { asar.uncache(archive); await closedArchive(source, archive, { unpack: '**/helper' }) }
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-runtime-manifest-'))
  source = join(root, 'source'); resources = join(root, 'resources'); archive = join(resources, 'app.asar')
  await mkdir(resources)
  await put(join(source, 'entry.js'), 'export const entry = true')
  await put(join(source, 'package.json'), JSON.stringify({ name: 'desktop', version: '1.0.0' }))
  await put(join(source, 'node_modules/plugin/package.json'), JSON.stringify({ name: 'plugin', version: '1.0.0' }))
  await put(join(source, 'node_modules/plugin/helper'), 'native helper fixture')
  await chmod(join(source, 'node_modules/plugin/helper'), 0o755)
  await pack()
})
afterEach(async () => { asar.uncache(archive); await unlink(archive); await rm(root, { recursive: true, force: true }) })

it('records final ASAR bytes, physical unpacked bytes, versions, paths and modes deterministically', async () => {
  const first = writeRuntimeManifest(resources, policy, target)
  expect(first).toEqual(createRuntimeManifest(resources, policy, target))
  expect(first.packages).toEqual([{ name: 'plugin', version: '1.0.0', path: 'app.asar/node_modules/plugin' }])
  expect(first.files.find(file => file.path.endsWith('/helper') && file.storage === 'unpacked')).toMatchObject({ size: 21, executable: process.platform !== 'win32' })
  expect(verifyRuntimeManifest(resources, policy, target)).toEqual(first)
  expect(first.files.some(file => file.path.includes(root))).toBe(false)
})
it('inventories Windows ASAR listing separators with identical portable paths and bytes', () => {
  const expected = createRuntimeManifest(resources, policy, target)
  const listing = asar.listPackage(archive)
  const list = vi.spyOn(asar, 'listPackage').mockImplementation(() => listing.map(entry => entry.replaceAll('/', '\\')))
  try {
    const actual = writeRuntimeManifest(resources, policy, target)
    expect(actual).toEqual(expected)
    expect(actual.files.every(file => !file.path.includes('\\'))).toBe(true)
    expect(verifyRuntimeManifest(resources, policy, target)).toEqual(expected)
  } finally {
    list.mockRestore()
  }
})

it.each(['\\..\\outside', '\\node_modules\\..\\outside', '\\\\server\\share', 'C:\\outside'])(
  'rejects an unsafe ASAR listing path after separator conversion: %s', entry => {
    const list = vi.spyOn(asar, 'listPackage').mockReturnValue([entry])
    try {
      expect(() => createRuntimeManifest(resources, policy, target)).toThrow('Invalid runtime relative path')
    } finally {
      list.mockRestore()
    }
  }
)

it('does not normalize missing entries or packages into a new descriptor', async () => {
  await unlink(join(source, 'entry.js')); await pack()
  expect(() => writeRuntimeManifest(resources, policy, target)).toThrow('Missing required runtime file')
  await put(join(source, 'entry.js'), 'entry'); await unlink(join(source, 'node_modules/plugin/package.json')); await pack()
  expect(() => writeRuntimeManifest(resources, policy, target)).toThrow('Missing or mixed runtime package')
})
it('preserves explicitly declared npm alias paths and actual package identities', async () => {
  await put(join(source, 'node_modules/alias/package.json'), JSON.stringify({ name: 'actual', version: '1.0.0' })); await pack()
  expect(() => createRuntimeManifest(resources, policy, target)).toThrow('Invalid runtime package')
  const aliases = { ...policy, packageAliases: { 'app.asar/node_modules/alias': 'actual' } }
  const manifest = writeRuntimeManifest(resources, aliases, target)
  expect(manifest.packages).toContainEqual({ name: 'actual', version: '1.0.0', path: 'app.asar/node_modules/alias' })
})
it('requires locked transitive production packages independently of the generated inventory', () => {
  const required = { ...policy, requiredPackagePaths: { 'app.asar/node_modules/missing-transitive': '1.0.0' } }
  expect(() => createRuntimeManifest(resources, required, target)).toThrow('Missing or mixed locked production package')
})
it('accepts legal version rehoisting but rejects wrong parent resolution with both locked versions present', async () => {
  const entries = {
    'app.asar/node_modules/plugin': { name: 'plugin', version: '1.0.0' },
    'app.asar/node_modules/a': { name: 'a', version: '1.0.0', dependencies: { token: '1.0.0' } },
    'app.asar/node_modules/b': { name: 'b', version: '1.0.0', dependencies: { token: '2.0.0' } },
    'app.asar/node_modules/token': { name: 'token', version: '1.0.0' },
    'app.asar/node_modules/b/node_modules/token': { name: 'token', version: '2.0.0' }
  }
  const packageGraph = buildPackageGraph(entries, entries)
  const graphPolicy = { ...policy, packageGraph }
  for (const [relative, metadata] of Object.entries({
    'node_modules/a': entries['app.asar/node_modules/a'],
    'node_modules/b': entries['app.asar/node_modules/b'],
    'node_modules/token': { name: 'token', version: '2.0.0' },
    'node_modules/a/node_modules/token': { name: 'token', version: '1.0.0' }
  })) await put(join(source, relative, 'package.json'), JSON.stringify(metadata))
  await pack()
  expect(writeRuntimeManifest(resources, graphPolicy, target).packages.filter(pkg => pkg.name === 'token')).toHaveLength(2)
  await rm(join(source, 'node_modules/a/node_modules/token'), { recursive: true })
  await put(join(source, 'node_modules/b/node_modules/token/package.json'), JSON.stringify({ name: 'token', version: '1.0.0' }))
  await pack()
  expect(() => createRuntimeManifest(resources, graphPolicy, target)).toThrow('parent: app.asar/node_modules/a (a@1.0.0); token: expected token@1.0.0, got token@2.0.0')
})
it('rejects an unrecorded version even when all required locked identities remain present', () => {
  const entries = { 'app.asar/node_modules/token': { name: 'token', version: '1.0.0' } }
  const packageGraph = buildPackageGraph(entries, entries)
  expect(() => verifyPackageGraph([
    { path: 'app.asar/node_modules/token', name: 'token', version: '1.0.0' },
    { path: 'app.asar/node_modules/other/node_modules/token', name: 'token', version: '9.0.0' }
  ], packageGraph)).toThrow('version is not locked: token@9.0.0')
})
it('rejects missing locked production versions independently of installed paths', () => {
  const entries = { 'app.asar/node_modules/token': { name: 'token', version: '1.0.0' } }
  expect(() => verifyPackageGraph([], buildPackageGraph(entries, entries))).toThrow('Missing locked production package identity: token@1.0.0')
})
it('does not ship or require a private PPT compiler', async () => {
  const requirements = runtimeRequirements(process.cwd(), target.platform, target.arch)
  expect(requirements.requiredPackagePaths['app.asar/node_modules/dsh-ppt/node_modules/typescript']).toBeUndefined()
  expect(requirements.packageGraph.profiles['dsh-ppt@0.1.1-rc.2'].flat().some(edge => edge.request === 'typescript')).toBe(false)
  expect(requirements.packageGraph.required).not.toContain('typescript@6.0.3')
  const rootMetadata = JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8'))
  const projection = rootMetadata.build.files.find(file => typeof file === 'object' && file.to === 'node_modules/dsh-ppt/node_modules/typescript')
  expect(projection).toBeUndefined()
  expect(rootMetadata.build.files).toContain('!node_modules/typescript/**')
})
it('projects a local private dependency and rejects a different locked version', async () => {
  const lock = require('../package-lock.json')
  const fixture = structuredClone(lock)
  fixture.packages['node_modules/local'] = { link: true, resolved: 'packages/local' }
  fixture.packages['packages/local/node_modules/token'] = { version: '2.0.0' }
  fixture.packages['node_modules/token'] = { version: '1.0.0', dev: true }
  await put(join(root, 'package-lock.json'), JSON.stringify(fixture))
  await put(join(root, 'packages/local/package.json'), JSON.stringify({ name: 'local', version: '1', dependencies: { token: '2' } }))
  for (const name of ['package.json', 'scripts/office-runtime/lock.json', ...Object.values(lock.packages).filter(pkg => pkg.link).map(pkg => pkg.resolved + '/package.json')]) {
    await put(join(root, name), await readFile(name))
  }
  await mkdir(join(root, 'node_modules/pnpm/dist/node_modules'), { recursive: true })
  const { requiredPackagePaths, packageGraph } = runtimeRequirements(root, 'linux', 'x64')
  const parent = 'app.asar/node_modules/local'
  expect(requiredPackagePaths[parent + '/node_modules/token']).toBe('2.0.0')
  expect(packageGraph.profiles['local@1'][0]).toContainEqual({ request: 'token', name: 'token', version: '2.0.0' })
  const installed = [{ path: parent, name: 'local', version: '1' }, { path: parent + '/node_modules/token', name: 'token', version: '1.0.0' }]
  expect(() => verifyPackageGraph(installed, { profiles: packageGraph.profiles, required: ['local@1'] })).toThrow('expected token@2.0.0')
})
it.each([
  ['source-map', 'node_modules/plugin/foo.js.map', false],
  ['source-map', 'extra/style.css.map', true],
  ['ppt-private-compiler', 'node_modules/dsh-ppt/node_modules/typescript/lib/tsc.js', false],
  ['mac-wasm', 'node_modules/plugin/node_modules/@deepseek-ai/libreoffice-kit-wasm/prebuilds.json', false],
  ['raw-wasm', 'extra/dsoffice.wasm', true]
])('blocks %s before writing the descriptor: %s', async (rule, file, external) => {
  await put(join(external ? resources : source, file), 'leak')
  await pack()
  for (const stage of ['assembled', 'signed']) {
    expect(() => createRuntimeManifest(resources, { ...policy, forbiddenFiles: forbiddenFiles('darwin') }, { ...target, stage }))
      .toThrow(` [${rule}]: ${external ? '' : 'app.asar/'}${file} (4 bytes)`)
  }
})
it('retains unrelated map data but rejects unpacked debug maps', async () => {
  const gated = { ...policy, forbiddenFiles: forbiddenFiles(target.platform) }
  await put(join(resources, 'world.map'), 'geography')
  createRuntimeManifest(resources, gated, target)
  await put(join(resources, 'bundle.map'), JSON.stringify({ version: 3, sources: [], mappings: '' }))
  expect(() => createRuntimeManifest(resources, gated, target)).toThrow('source-map]: bundle.map')
  await unlink(join(resources, 'bundle.map'))
  await put(join(source, 'plugin.mjs.map'), 'leak')
  asar.uncache(archive)
  await closedArchive(source, archive, { unpack: '**/{helper,*.map}' })
  expect(() => createRuntimeManifest(resources, gated, target)).toThrow('source-map')
})
it('rejects mixed package versions before generating a baseline', async () => {
  await put(join(source, 'node_modules/plugin/package.json'), JSON.stringify({ name: 'plugin', version: '2.0.0' })); await pack()
  expect(() => writeRuntimeManifest(resources, policy, target)).toThrow('version mismatch')
})
it.skipIf(process.platform === 'win32')('requires the actual unpacked executable bit, even when the ASAR header has it', async () => {
  await chmod(join(resources, 'app.asar.unpacked/node_modules/plugin/helper'), 0o644)
  expect(() => writeRuntimeManifest(resources, policy, target)).toThrow('lacks executable')
})
it('requires native payloads on disk and refuses missing or additional unpacked files', async () => {
  await unlink(join(resources, 'app.asar.unpacked/node_modules/plugin/helper'))
  expect(() => createRuntimeManifest(resources, policy, target)).toThrow()
  await pack(); await put(join(resources, 'app.asar.unpacked/extra.node'), 'extra')
  expect(() => createRuntimeManifest(resources, policy, target)).toThrow('Untracked unpacked')
})
it('refuses a required native payload packed inline', async () => {
  await rm(join(resources, 'app.asar.unpacked'), { recursive: true }); asar.uncache(archive)
  await closedArchive(source, archive, {})
  expect(() => createRuntimeManifest(resources, policy, target)).toThrow('not unpacked')
})
it('detects same-size physical byte tampering and added resources', async () => {
  const descriptor = writeRuntimeManifest(resources, policy, target)
  await put(join(resources, 'app.asar.unpacked/node_modules/plugin/helper'), 'native helper fixturE')
  expect(() => verifyRuntimeManifest(resources, policy, target, descriptor)).toThrow('differ from descriptor')
  await pack(); await put(join(resources, 'extra.js'), 'extra')
  expect(() => verifyRuntimeManifest(resources, policy, target, descriptor)).toThrow('differ from descriptor')
})
it.skipIf(process.platform === 'win32')('rejects filesystem and ASAR symlinks', async () => {
  await symlink(join(source, 'entry.js'), join(resources, 'extra'))
  expect(() => createRuntimeManifest(resources, policy, target)).toThrow('symlink')
  await unlink(join(resources, 'extra'))
  await symlink('entry.js', join(source, 'link')); await pack()
  expect(() => createRuntimeManifest(resources, policy, target)).toThrow('ASAR symlink')
})
it.skipIf(process.platform === 'win32')('rejects a directory symlink above an unpacked regular file', async () => {
  const physical = join(resources, 'app.asar.unpacked/node_modules/plugin')
  await rm(physical, { recursive: true }); await symlink(join(source, 'node_modules/plugin'), physical)
  expect(() => createRuntimeManifest(resources, policy, target)).toThrow('symlink')
})
it.each(['../outside', '/absolute', 'C:/windows', 'a\\b', 'a//b', './entry', 'a/../b', 'a\0b'])('rejects portable path traversal: %j', name => {
  expect(() => runtimePath(root, name)).toThrow('Invalid runtime relative path')
})
it.each([...(process.platform === 'darwin' ? [['darwin', 'arm64'], ['darwin', 'x64']] : []), ['linux', 'x64'], ['win32', 'x64']])('constructs an explicit locked native policy for %s-%s', (platform, arch) => {
  const requirements = runtimeRequirements(process.cwd(), platform, arch)
  const wasm = '@deepseek-ai/libreoffice-kit-wasm'
  expect(requirements.requiredPackages[wasm]).toBe(platform === 'darwin' ? undefined : '0.2.4')
  expect(requirements.requiredPackagePaths['app.asar/node_modules/' + wasm]).toBe(requirements.requiredPackages[wasm])
  expect(requirements.packageGraph.required.includes(wasm + '@0.2.4')).toBe(platform !== 'darwin')
  expect(requirements.files.some(file => file.unpacked)).toBe(true)
  expect(requirements.files.some(file => file.path.endsWith('/koffi.node'))).toBe(true)
  if (platform === 'linux') {
    expect(requirements.files.some(file => file.path.endsWith('/landlock-run') && file.executable)).toBe(true)
    expect(requirements.files.some(file => file.path.endsWith('/dsoffice.wasm'))).toBe(true)
  }
  if (platform === 'win32') {
    for (const asset of ['dsoffice.cjs', 'dsoffice.wasm', 'dsoffice.data', 'dsoffice.data.js.metadata']) {
      expect(requirements.files).toContainEqual({ path: 'office-wasm/' + asset + '.zst' })
    }
    expect(Object.keys(requirements.requiredPackages).some(name => name.includes('node-addon-system-win32'))).toBe(false)
    const { officialWindowsPayloadFiles, runtimeWindowsPayloadFiles } = require('../scripts/cua-windows/official-payload.cjs')
    expect(officialWindowsPayloadFiles).toContain('CuaProtocol.pdb')
    expect(runtimeWindowsPayloadFiles).toEqual(officialWindowsPayloadFiles.filter(name => name !== 'CuaProtocol.pdb'))
    expect(requirements.files.some(file => file.path.endsWith('/CuaProtocol.pdb'))).toBe(false)
    for (const name of runtimeWindowsPayloadFiles) {
      expect(requirements.files).toContainEqual({
        path: 'app.asar/node_modules/@deepseek-ai/dsh-cua-windows/native/bin/win-x64/' + name,
        unpacked: true, executable: name.endsWith('.exe')
      })
    }
  }
})
it.each(['win32', 'linux'])('blocks missing assembled WASM payloads on %s', async platform => {
  const product = runtimeRequirements(process.cwd(), platform, 'x64')
  const assets = ['dsoffice.cjs', 'dsoffice.wasm', 'dsoffice.data', 'dsoffice.data.js.metadata']
  const unpacked = name => ({ path: 'app.asar/node_modules/@deepseek-ai/libreoffice-kit-wasm/' + name, unpacked: true, executable: false })
  const files = [unpacked('prebuilds.json')]
  if (platform === 'win32') {
    files.push({ path: 'app.asar/build/office-wasm-cache.cjs' })
    for (const name of assets) files.push({ path: 'office-wasm/' + name + '.zst' })
  } else {
    for (const name of assets) files.push(unpacked('assets/' + name))
  }
  for (const file of files) expect(product.files).toContainEqual(file)
  const requirements = { ...policy, files, forbiddenFiles: product.forbiddenFiles }
  const options = { platform, arch: 'x64' }
  const location = file => file.path.startsWith('app.asar/') ? join(source, file.path.slice(9)) : join(resources, file.path)
  for (const file of files) await put(location(file), 'fixture')
  const rebuild = async () => {
    asar.uncache(archive)
    await rm(join(resources, 'app.asar.unpacked'), { recursive: true, force: true })
    await closedArchive(source, archive, { unpackDir: 'node_modules' })
  }
  await rebuild()
  createRuntimeManifest(resources, requirements, options)
  for (const file of files) {
    await unlink(location(file))
    await rebuild()
    expect(() => writeRuntimeManifest(resources, requirements, options)).toThrow(`Missing required runtime file: ${file.path}`)
    await put(location(file), 'fixture')
  }
})
it('validates schema, duplicates, hashes and targets before comparing bytes', () => {
  const descriptor = createRuntimeManifest(resources, policy, target)
  expect(() => parseManifest({ ...descriptor, schemaVersion: 2 })).toThrow('Invalid runtime descriptor')
  expect(() => parseManifest({ ...descriptor, files: [...descriptor.files, descriptor.files[0]] })).toThrow('Duplicate')
  expect(() => parseManifest({ ...descriptor, files: [{ ...descriptor.files[0], sha256: 7 }] })).toThrow('Invalid runtime file')
  expect(() => verifyRuntimeManifest(resources, policy, { platform: 'linux', arch: 'x64' }, descriptor)).toThrow('target or stage')
})
it.skipIf(process.platform === 'win32')('allows only named internal Python aliases and records their target and executable state', async () => {
  await put(join(resources, 'python/bin/python3.12'), 'python fixture')
  await chmod(join(resources, 'python/bin/python3.12'), 0o755)
  await symlink('python3.12', join(resources, 'python/bin/python3'))
  const approved = { ...policy, allowedLinks: { 'python/bin/python3': 'python3.12' }, files: [...policy.files, { path: 'python/bin/python3', executable: true }] }
  const manifest = writeRuntimeManifest(resources, approved, target)
  expect(manifest.files.find(file => file.path === 'python/bin/python3')).toMatchObject({ storage: 'symlink', linkTarget: 'python3.12', executable: true })
  await unlink(join(resources, 'python/bin/python3'))
  await symlink(join(source, 'entry.js'), join(resources, 'python/bin/python3'))
  expect(() => createRuntimeManifest(resources, approved, target)).toThrow('symlink')
})
it('records codesign slots for a non-Mach-O bundle only after signing', async () => {
  const signature = 'app.asar.unpacked/node_modules/plugin/LibreOfficeDev.app/Contents/_CodeSignature'
  for (const [name, body] of Object.entries({
    CodeDirectory: 'directory', 'CodeDirectory-1': 'directory-sha1', CodeRequirements: 'requirements',
    'CodeRequirements-1': 'requirements-alt', CodeSignature: 'signature', CodeResources: 'resources'
  })) await put(join(resources, signature, name), body)
  expect(() => createRuntimeManifest(resources, policy, target)).toThrow('Untracked unpacked')
  const signedTarget = { ...target, stage: 'signed' }
  const signed = createRuntimeManifest(resources, policy, signedTarget)
  for (const name of ['CodeDirectory', 'CodeDirectory-1', 'CodeRequirements', 'CodeRequirements-1', 'CodeSignature', 'CodeResources']) {
    expect(signed.files).toContainEqual(expect.objectContaining({ path: `${signature}/${name}`, storage: 'resource' }))
  }
  await put(join(resources, signature, 'CodeRequirements-01'), 'nope')
  expect(() => createRuntimeManifest(resources, policy, signedTarget)).toThrow('Untracked unpacked')
})
it.skipIf(process.platform === 'win32')('records changed signed native bytes in a new external inventory and detects later tampering', async () => {
  const assembled = writeRuntimeManifest(resources, policy, target)
  await put(join(resources, 'app.asar.unpacked/node_modules/plugin/helper'), 'signed native helper with larger bytes')
  const signedTarget = { ...target, stage: 'signed' }
  const signed = createRuntimeManifest(resources, policy, signedTarget)
  expect(signed.files).not.toEqual(assembled.files)
  expect(signed.files.some(file => file.path === 'desktop-runtime.json')).toBe(true)
  expect(verifyRuntimeManifest(resources, policy, signedTarget, signed)).toEqual(signed)
  await chmod(join(resources, 'app.asar.unpacked/node_modules/plugin/helper'), 0o644)
  expect(() => verifyRuntimeManifest(resources, policy, signedTarget, signed)).toThrow('executable')
})
it('inventories a controlled ASAR containing a real shipped ripgrep executable', async () => {
  const name = '@vscode/ripgrep-' + process.platform + '-' + process.arch
  const packagePath = require.resolve(name + '/package.json')
  const metadata = JSON.parse(await readFile(packagePath, 'utf8'))
  const binary = process.platform === 'win32' ? 'rg.exe' : 'rg'
  await put(join(source, 'node_modules', name, 'package.json'), JSON.stringify(metadata))
  const destination = join(source, 'node_modules', name, 'bin', binary)
  await mkdir(dirname(destination), { recursive: true }); await copyFile(join(dirname(packagePath), 'bin', binary), destination)
  await chmod(destination, 0o755)
  asar.uncache(archive); await closedArchive(source, archive, { unpack: '**/{helper,rg,rg.exe}' })
  const descriptor = writeRuntimeManifest(resources, policy, target)
  const native = descriptor.files.find(file => file.path === 'app.asar/node_modules/' + name + '/bin/' + binary)
  expect(native.storage).toBe('unpacked'); expect(native.size).toBeGreaterThan(100_000)
  const result = await exec(join(resources, 'app.asar.unpacked/node_modules', name, 'bin', binary), ['--version'])
  expect(result.stdout).toContain('ripgrep')
  expect(descriptor.packages.some(pkg => pkg.name === name && pkg.version === metadata.version)).toBe(true)
})
it('runs the product policy and final external create/verify without changing Resources', async () => {
  const requirements = runtimeRequirements(process.cwd(), target.platform, target.arch)
  await rm(source, { recursive: true }); await rm(join(resources, 'app.asar.unpacked'), { recursive: true })
  await put(join(source, 'package.json'), JSON.stringify({ name: 'desktop', version: requirements.release }))
  for (const [name, version] of Object.entries(requirements.requiredPackages)) {
    await put(join(source, 'node_modules', name, 'package.json'), JSON.stringify({ name, version }))
  }
  for (const [name, version] of Object.entries(requirements.requiredPackagePaths)) {
    const packageName = name.match(/node_modules\/((?:@[^/]+\/)?[^/]+)$/u)[1]
    await put(join(source, name.slice('app.asar/'.length), 'package.json'), JSON.stringify({ name: packageName, version }))
  }
  for (const file of requirements.files) {
    const destination = file.path.startsWith('app.asar/') ? join(source, file.path.slice('app.asar/'.length)) : join(resources, file.path)
    await put(destination, file.sha256 ? await readFile(join(process.cwd(), file.path.slice('app.asar/'.length))) : 'fixture payload')
    if (file.executable) await chmod(destination, 0o755)
  }
  asar.uncache(archive); await closedArchive(source, archive, { unpackDir: 'node_modules' })
  writeRuntimeManifest(resources, requirements, target)
  const embedded = await readFile(join(resources, 'desktop-runtime.json'))
  const output = join(root, 'final.json')
  expect(finalRuntimeManifest('create', resources, output, target.platform, target.arch).stage).toBe('signed')
  expect(finalRuntimeManifest('verify', resources, output, target.platform, target.arch).requirementsSha256).toMatch(/^[a-f0-9]{64}$/u)
  expect(await readFile(join(resources, 'desktop-runtime.json'))).toEqual(embedded)
  const result = await exec(process.execPath, [join(process.cwd(), 'scripts/release/final-runtime-manifest.cjs'), 'verify', resources, output, target.platform, target.arch], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  expect(result.stdout).toContain('Final runtime inventory verified')
  expect(() => finalRuntimeManifest('create', resources, join(resources, 'bad.json'), target.platform, target.arch)).toThrow('outside')
})
