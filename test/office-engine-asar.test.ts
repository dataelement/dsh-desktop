import { execFile, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readdir, mkdtemp, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const electron = require('electron') as string
const asar = require('@electron/asar') as {
  createPackageWithOptions(source: string, destination: string, options: { unpack: string }): Promise<void>
}
const { packOfficeWasm } = require('../scripts/release/pack-office-wasm.cjs') as {
  packOfficeWasm(project: string, resources: string): Promise<void>
}
const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(async root => {
    // Electron fs treats .asar as a directory during recursive rm.
    await unlink(join(root, 'app.asar'))
    await rm(root, { recursive: true, force: true })
  }))
})

// Exercise the installed kit's unchanged selection functions, not a duplicate
// resolver or mocked fs. Extract this self-contained bundled region to avoid
// packing unrelated converter dependencies and multi-hundred-MB WASM payloads.
async function selectionFixture(bundle: 'index.js' | 'cli.js', native: 'absent' | 'incomplete' | 'invalid-manifest' | 'broken-executable' | 'responding-executable') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-office-asar-')))
  roots.push(root)
  const app = join(root, 'app')
  const archive = join(root, 'app.asar')
  const kit = join(app, 'node_modules', '@deepseek-ai', 'libreoffice-kit')
  const installed = await readFile(join(require.resolve('@deepseek-ai/libreoffice-kit/package.json'), '..', 'lib', bundle), 'utf8')
  const start = installed.indexOf('const require = createRequire(import.meta.url);')
  const end = installed.indexOf('//#endregion', start)
  expect(start).toBeGreaterThan(0)
  expect(end).toBeGreaterThan(start)
  await mkdir(join(kit, 'lib'), { recursive: true })
  await writeFile(join(kit, 'package.json'), JSON.stringify({ type: 'module' }))
  await writeFile(join(kit, 'lib', 'selection.mjs'), [
    "import { execFile } from 'node:child_process'",
    "import { tmpdir } from 'node:os'",
    "const nativeEnvironment = () => process.env",
    "import { createRequire } from 'node:module'",
    "import { lstatSync, statSync } from 'node:fs'",
    "import { readFile, stat } from 'node:fs/promises'",
    "import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'",
    installed.slice(start, end),
    'export { resolveEngine }',
  ].join('\n'))
  const wasm = join(app, 'node_modules', '@deepseek-ai', 'libreoffice-kit-wasm')
  await mkdir(wasm, { recursive: true })
  await writeFile(join(wasm, 'package.json'), JSON.stringify({ name: '@deepseek-ai/libreoffice-kit-wasm', version: '0.2.4' }))
  const windows = native === 'broken-executable' || native === 'responding-executable'
  const files: Record<string, string> = {}
  const source = windows ? join(root, 'source') : app
  const assets = join(source, 'node_modules', '@deepseek-ai', 'libreoffice-kit-wasm', 'assets')
  await mkdir(assets, { recursive: true })
  for (const name of ['dsoffice.cjs', 'dsoffice.wasm', 'dsoffice.data', 'dsoffice.data.js.metadata']) {
    files['assets/' + name] = createHash('sha256').update(name).digest('hex')
    await writeFile(join(assets, name), name)
  }
  await writeFile(join(wasm, 'prebuilds.json'), JSON.stringify({
    schemaVersion: 1, version: '0.2.4', status: 'built', platform: 'wasm', files,
    engine: {
      kind: 'wasm', loader: 'assets/dsoffice.cjs', wasm: 'assets/dsoffice.wasm', data: 'assets/dsoffice.data',
      metadata: 'assets/dsoffice.data.js.metadata', programDirectory: 'program'
    },
  }))
  if (windows) {
    await mkdir(join(app, 'build'))
    await copyFile('build/office-wasm-cache.cjs', join(app, 'build/office-wasm-cache.cjs'))
    const name = '@deepseek-ai/libreoffice-kit-win32-x64'
    const directory = join(app, 'node_modules', name)
    await mkdir(join(directory, 'program'), { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version: '0.2.4' }))
    await writeFile(join(directory, 'prebuilds.json'), JSON.stringify({
      schemaVersion: 1, version: '0.2.4', status: 'built', platform: 'win32-x64',
      engine: { kind: 'native', executable: 'dsoffice.exe', programDirectory: 'program' },
    }))
    await writeFile(join(directory, 'program', 'fixture'), '')
    const executable = native === 'broken-executable' ? 'invalid executable'
      : `#!/bin/sh\necho '{"ok":false,"code":"failed","error":"Exactly one document input is required"}'\nexit 1\n`
    await writeFile(join(directory, 'dsoffice.exe'), executable, { mode: 0o755 })
  } else if (native !== 'absent') {
    const directory = join(app, 'node_modules', '@deepseek-ai', 'libreoffice-kit-linux-x64-glibc')
    await mkdir(directory, { recursive: true })
    // ASAR preserves the damaged package even when its manifest was lost.
    await writeFile(join(directory, 'leftover'), 'installed but damaged')
    if (native === 'invalid-manifest') {
      await writeFile(join(directory, 'package.json'), JSON.stringify({ name: '@deepseek-ai/libreoffice-kit-linux-x64-glibc', version: '0.1.1' }))
      await writeFile(join(directory, 'prebuilds.json'), '{}')
    }
  }
  await asar.createPackageWithOptions(app, archive, { unpack: '**/libreoffice-kit-*/**' })
  if (windows) {
    await packOfficeWasm(source, root)
    expect(await readdir(join(root, 'office-wasm'))).toEqual([
      'dsoffice.cjs.zst', 'dsoffice.data.js.metadata.zst', 'dsoffice.data.zst', 'dsoffice.wasm.zst'
    ])
  }
  return archive
}

function selectionCommand(archive: string, platform = 'linux') {
  const script = [
    "import { lstatSync } from 'node:fs'",
    'import { registerOfficeEngineResolution } from ' + JSON.stringify(pathToFileURL(join(process.cwd(), 'build/office-engine-resolution.mjs')).href),
    'import { resolveEngine } from ' + JSON.stringify(pathToFileURL(join(archive, 'node_modules/@deepseek-ai/libreoffice-kit/lib/selection.mjs')).href),
    'registerOfficeEngineResolution(' + JSON.stringify(join(archive, 'node_modules/@deepseek-ai/dsh/lib/bin.js')) + ')',
    'console.log("missing-stat", lstatSync(' + JSON.stringify(join(archive, 'missing')) + ', { throwIfNoEntry: false }) === null ? "null" : "other")',
    'try { const engine = await resolveEngine(undefined, undefined, { platform: ' + JSON.stringify(platform) + ', arch: "x64", report: () => ({header: {glibcVersionRuntime: "2.31"}}) }); console.log(engine.backend, engine.root) } catch (error) { console.error(error); process.exitCode = 1 }',
  ].join('\n')
  return {
    args: ['--input-type=module', '-e', script],
    env: { LOCALAPPDATA: join(dirname(archive), 'local'), PATH: process.env.PATH, ELECTRON_RUN_AS_NODE: '1' },
  }
}

function select(archive: string, platform = 'linux') {
  const { args, env } = selectionCommand(archive, platform)
  return spawnSync(electron, args, { encoding: 'utf8', timeout: 30_000, env })
}

describe.each(['index.js', 'cli.js'] as const)('LibreOfficeKit %s selection through a real Electron ASAR', bundle => {
  it('falls back to physical WASM resources for an absent native package', async () => {
    const archive = await selectionFixture(bundle, 'absent')
    const result = select(archive)
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('missing-stat null')
    expect(result.stdout).toContain('wasm ' + join(archive + '.unpacked', 'node_modules/@deepseek-ai/libreoffice-kit-wasm'))
  })

  it.skipIf(process.platform === 'win32')('keeps native when the helper answers the empty request', async () => {
    const archive = await selectionFixture(bundle, 'responding-executable')
    const result = select(archive, 'win32')
    await expect(realpath(join(dirname(archive), 'local'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('native ')
  })

  it('restores Windows WASM on demand and reuses verified assets after restart', async () => {
    const archive = await selectionFixture(bundle, 'broken-executable')
    const result = select(archive, 'win32')
    expect(result.stderr).toContain('Windows helper startup probe failed')
    expect(result.stderr).toContain('"signal":null')
    expect(result.stderr).toContain('"killed":false')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('wasm ')
    const cache = result.stdout.trim().split('wasm ').at(-1) ?? ''
    expect(cache.startsWith(join(dirname(archive), 'local', 'dsh-desktop', 'office-wasm', '0.2.4-'))).toBe(true)
    const loader = join(cache, 'assets', 'dsoffice.cjs')
    expect(await readFile(loader, 'utf8')).toBe('dsoffice.cjs')
    await unlink(join(dirname(archive), 'office-wasm', 'dsoffice.wasm.zst'))
    await writeFile(loader, 'corrupt')
    expect(select(archive, 'win32').status).toBe(0)
    expect(await readFile(loader, 'utf8')).toBe('dsoffice.cjs')
  })

  it('rejects damaged compressed bytes and retries without publishing partial files', async () => {
    const archive = await selectionFixture(bundle, 'broken-executable')
    const source = join(dirname(archive), 'office-wasm', 'dsoffice.cjs.zst')
    const original = await readFile(source)
    await copyFile(join(dirname(source), 'dsoffice.data.zst'), source)
    const failed = select(archive, 'win32')
    expect(failed.status).toBe(1)
    expect(failed.stderr).toContain('Office WASM checksum mismatch')
    const base = join(dirname(archive), 'local', 'dsh-desktop', 'office-wasm')
    const [revision] = await readdir(base)
    expect(await readdir(join(base, revision ?? '', 'assets'))).toEqual([])
    await writeFile(source, original)
    expect(select(archive, 'win32').status).toBe(0)
  })

  it('fails closed for an installed native directory missing its manifest', async () => {
    const result = select(await selectionFixture(bundle, 'incomplete'))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Installed LibreOfficeKit package is incomplete: @deepseek-ai/libreoffice-kit-linux-x64-glibc')
    expect(result.stderr).toContain('MODULE_NOT_FOUND')
    expect(result.stdout).not.toContain('wasm ')
  })

  it('fails closed for an installed native package with an invalid manifest', async () => {
    const result = select(await selectionFixture(bundle, 'invalid-manifest'))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('incompatible or incomplete manifest')
    expect(result.stdout).not.toContain('wasm ')
  })
})

it('shares one verified cache across simultaneous Electron processes', async () => {
  const archive = await selectionFixture('index.js', 'broken-executable')
  const { args, env } = selectionCommand(archive, 'win32')
  const run = () => promisify(execFile)(electron, args, { env, timeout: 30_000 })
  const [first, second] = await Promise.all([run(), run()])
  expect(first.stdout).toContain('wasm ')
  expect(second.stdout).toBe(first.stdout)
  const cache = first.stdout.trim().split('wasm ').at(-1) ?? ''
  expect(await readdir(join(cache, 'assets'))).toHaveLength(4)
})
