import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import * as tar from 'tar'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { source, sha256, safeRelative, extractSource } from '../scripts/cua-windows/source.mjs'
import { existingPayload, installPayload, verifyPayload } from '../scripts/cua-windows/payload.mjs'
import { installedTarget, buildNative, publishFromSource } from '../scripts/cua-windows/prepare.mjs'

let root, published, target, license
async function put(path, body = 'fixture') { await mkdir(dirname(path), { recursive: true }); await writeFile(path, body) }
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-cua-build-test-'))
  published = join(root, 'published'); target = join(root, 'target'); license = join(root, 'LICENSE')
  await put(license, 'MIT license fixture')
  for (const name of ['dsh-cua-windows.exe', 'dsh-cua-windows.dll', 'dsh-cua-windows.deps.json',
    'dsh-cua-windows.runtimeconfig.json', 'coreclr.dll', 'hostfxr.dll', 'hostpolicy.dll', 'locale/satellite.dll']) {
    await put(join(published, name), 'fixture bytes: ' + name)
  }
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

it('projects all publish files and license atomically with a source/toolchain receipt, and reuses verified output', async () => {
  const receipt = await installPayload(published, target, license)
  expect(receipt).toMatchObject({ sourceCommit: source.sourceCommit, npmVersion: source.npmVersion,
    sdkVersion: source.sdkVersion, archiveSha256: source.archiveSha256, architecture: 'x64' })
  expect(receipt.files['locale/satellite.dll']).toBe(sha256('fixture bytes: locale/satellite.dll'))
  expect(await readFile(join(target, 'LICENSE.deepseek.txt'), 'utf8')).toBe('MIT license fixture')
  await rm(published, { recursive: true })
  expect(await installPayload(published, target, license)).toEqual(receipt)
  expect(await verifyPayload(target)).toEqual(receipt)
})

it.each(['tamper', 'extra', 'missing', 'identity'])('refuses an existing %s payload without overwriting it', async mode => {
  await installPayload(published, target, license)
  if (mode === 'tamper') await put(join(target, 'coreclr.dll'), 'changed')
  if (mode === 'extra') await put(join(target, 'extra.dll'))
  if (mode === 'missing') await rm(join(target, 'coreclr.dll'))
  if (mode === 'identity') {
    const file = join(target, 'desktop-cua-build.json')
    const receipt = JSON.parse(await readFile(file, 'utf8')); receipt.npmVersion = 'old'
    await put(file, JSON.stringify(receipt))
  }
  await expect(installPayload(published, target, license)).rejects.toThrow(/hash inventory|Missing self-contained|identity mismatch/u)
})

it('does not expose a complete target or leave staging when publish output is incomplete', async () => {
  await rm(join(published, 'coreclr.dll'))
  await expect(installPayload(published, target, license)).rejects.toThrow('Missing self-contained')
  expect(await existingPayload(target)).toBeNull()
  expect((await readdir(root)).some(name => name.includes('.staging-'))).toBe(false)
})

it.each(['../escape', '/absolute', 'C:/drive', 'folder\\escape', 'x/../y', 'x//y', 'NUL', 'file:stream', 'trailing.'])('rejects unsafe native names: %s', name => {
  expect(() => safeRelative(name)).toThrow('Unsafe')
})

it('rejects a publish symlink without projecting it', async () => {
  // Directory junctions do not require Windows developer-mode symlink privileges.
  await symlink(root, join(published, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
  await expect(installPayload(published, target, license)).rejects.toThrow('links or special files')
  expect(await existingPayload(target)).toBeNull()
})

async function fixtureArchive(link = false) {
  const checkout = join(root, 'checkout')
  const packageRoot = join(checkout, source.archiveRoot, source.packagePath)
  await put(join(checkout, source.archiveRoot, 'LICENSE'), 'MIT fixture')
  await put(join(packageRoot, 'package.json'), JSON.stringify({ name: source.packageName, version: source.npmVersion, license: 'MIT' }))
  await put(join(packageRoot, 'native/entry/CuaWindows.csproj'))
  await put(join(packageRoot, 'src/native-build.ts'))
  await put(join(checkout, source.archiveRoot, 'unrelated.txt'))
  if (link) await symlink(root, join(packageRoot, 'native/escape'), process.platform === 'win32' ? 'junction' : 'dir')
  const archive = join(root, 'source.tgz')
  await tar.c({ file: archive, cwd: checkout, gzip: true }, [source.archiveRoot])
  return { archive, spec: { ...source, archiveSha256: sha256(await readFile(archive)) } }
}

it('extracts only hash-locked native source, manifest, API and license', async () => {
  const { archive, spec } = await fixtureArchive()
  const destination = join(root, 'extracted')
  const packageRoot = await extractSource(archive, destination, spec)
  expect(await readFile(join(packageRoot, 'native/entry/CuaWindows.csproj'), 'utf8')).toBe('fixture')
  await expect(readFile(join(destination, 'unrelated.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(extractSource(archive, join(root, 'bad-hash'))).rejects.toThrow('SHA256 mismatch')
})

it('rejects source archive links before creating an extraction directory', async () => {
  const { archive, spec } = await fixtureArchive(true)
  const destination = join(root, 'extracted')
  await expect(extractSource(archive, destination, spec)).rejects.toThrow('links or special files')
  await expect(readdir(destination)).rejects.toMatchObject({ code: 'ENOENT' })
})

it.each(['restore', 'run', 'publish'])('stops on a failing dotnet %s without installing a partial helper', async failed => {
  const commands = []
  const run = async args => {
    commands.push(args[0])
    if (args[0] === '--version') return source.sdkVersion
    if (args[0] === failed) throw new Error('fixture dotnet failure: ' + failed)
  }
  await expect(publishFromSource({ input: root, checkout: root, published, target, run })).rejects.toThrow('fixture dotnet failure')
  expect(commands.at(-1)).toBe(failed)
  expect(await existingPayload(target)).toBeNull()
})

it('runs locked restore and protocol tests before publishing the complete directory', async () => {
  const calls = []
  const run = async args => { calls.push(args); return args[0] === '--version' ? source.sdkVersion : '' }
  await publishFromSource({ input: root, checkout: root, published, target, run })
  expect(calls.map(args => args[0])).toEqual(['--version', 'restore', 'run', 'publish'])
  expect(calls[1]).toContain('--locked-mode')
  expect(calls[2]).toContain('--no-restore')
  expect(calls[3]).toEqual(expect.arrayContaining(['--runtime', 'win-x64', '--self-contained', 'true', '--no-restore']))
  expect(JSON.parse(await readFile(join(root, 'global.json'), 'utf8')).sdk).toEqual({ version: source.sdkVersion, rollForward: 'disable', allowPrerelease: false })
  expect((await verifyPayload(target)).files['locale/satellite.dll']).toBeTruthy()
})

async function installedProject() {
  const project = join(root, 'project')
  await put(join(project, 'package-lock.json'), JSON.stringify({ packages: {
    ['node_modules/' + source.packageName]: { version: source.npmVersion },
    'node_modules/@deepseek-ai/dsh': { version: source.npmVersion }
  } }))
  await put(join(project, 'node_modules', source.packageName, 'package.json'), JSON.stringify({ name: source.packageName, version: source.npmVersion }))
  return project
}

it('checks installed and locked package identity before any build or output writes', async () => {
  const project = await installedProject()
  const { target: installed } = await installedTarget(project)
  expect(installed.endsWith(join('native', 'bin', 'win-x64'))).toBe(true)
  await put(join(project, 'node_modules', source.packageName, 'package.json'), JSON.stringify({ name: source.packageName, version: 'wrong' }))
  await expect(installedTarget(project)).rejects.toThrow('match the installed and locked')
})

it('rejects an output ancestor junction/symlink before writing outside the package', async () => {
  const project = await installedProject()
  await symlink(root, join(project, 'node_modules', source.packageName, 'native'), process.platform === 'win32' ? 'junction' : 'dir')
  await expect(installedTarget(project)).rejects.toThrow('real directory')
  await expect(readdir(join(root, 'bin'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('leaves no apparent target or work directory after source verification fails', async () => {
  const project = await installedProject()
  const run = vi.fn()
  await expect(buildNative(project, { archivePath: license, run })).rejects.toThrow('SHA256 mismatch')
  expect(run).not.toHaveBeenCalled()
  expect(await readdir(join(project, '.build/cua-windows'))).toEqual([])
  expect(await existingPayload((await installedTarget(project)).target)).toBeNull()
})
