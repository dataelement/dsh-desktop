import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { enableDesktopTrialProfile } from '@deepseek-ai/dsh-app-boot'
import { Context } from '@deepseek-ai/cordis'
import { Loader } from '@deepseek-ai/cordis-plugin-loader'
import { PluginManager } from '@deepseek-ai/dsh-plugin-manager'
import { TYPERT } from '@deepseek-ai/dsh-plugin-manager/typert'
import remote from '@deepseek-ai/dsh-plugin-manager/remote'

const roots = []
const cleanup = []
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

const manifest = { name: 'fixture-old-peers', version: '1.0.0',
  peerDependencies: { '@deepseek-ai/dsh': '0.1.7-rc.1' },
  dsh: { bundle: { patch: 'cordis.patch.yml' } } }

it.each(['desktop', 'ordinary', 'update'])('applies the %s install policy to old peers', async mode => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-version-install-'))
  roots.push(dir)
  if (mode !== 'ordinary') cleanup.push(enableDesktopTrialProfile(dir))
  await writeFile(join(dir, 'package.json'), '{}')
  // Replace only the package-manager executable; exercise the real pre/post
  // install checks, manifest transaction and output events without registry I/O.
  const fakePnpm = join(dir, 'pnpm.mjs')
  await writeFile(fakePnpm, `
    import {mkdirSync, writeFileSync} from 'node:fs';
    const manifest = ${JSON.stringify(manifest)};
    if (process.argv.includes('view')) { console.log(JSON.stringify(manifest)); }
    else {
      mkdirSync('node_modules/fixture-old-peers', {recursive:true});
      writeFileSync('node_modules/fixture-old-peers/package.json', JSON.stringify(manifest));
      writeFileSync('node_modules/fixture-old-peers/cordis.patch.yml', '[]');
      writeFileSync('package.json', JSON.stringify({dependencies:{'fixture-old-peers':'1.0.0'}}));
    }
  `)
  const events = []
  const manager = {
    profile: { dir, name: 'web', installAnchor: resolve('node_modules/@deepseek-ai/dsh/package.json'),
      packageManager: { command: process.execPath, args: [fakePnpm] } },
    abort: new AbortController(), outputBytes: 100000, idleTimeoutMs: 10000,
    inspectTimeoutMs: 10000, packageOperations: new Set(),
    ownerContext: { emit: (_event, payload) => events.push(payload) }
  }
  const expected = mode === 'update' ? { name: manifest.name, version: manifest.version } : undefined
  const result = await PluginManager.prototype.runPnpm.call(manager, ['add', 'fixture-old-peers@1.0.0'], undefined, undefined, expected)
  if (mode !== 'desktop') {
    expect(result.exitCode).toBe(1)
    expect(result.incompatible).toHaveLength(1)
    expect(result.output).toContain('nothing was installed')
    expect(await readFile(join(dir, 'package.json'), 'utf8')).toBe('{}')
    await expect(readFile(join(dir, 'node_modules', manifest.name, 'package.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    return
  }
  expect(result.exitCode).toBe(0)
  expect(result.incompatible ?? []).toEqual([])
  expect(events.some(event => event.text.includes('Compatibility is unverified'))).toBe(true)
  expect(JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')).dependencies['fixture-old-peers']).toBe('1.0.0')
  expect(JSON.parse(await readFile(join(dir, 'node_modules/fixture-old-peers/package.json'), 'utf8'))).toEqual(manifest)
})

it('only a marked Desktop profile re-enables installed mismatches and keeps rows, diagnostics and Remote warnings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-version-inventory-'))
  roots.push(dir)
  const pkg = join(dir, 'node_modules', manifest.name)
  await mkdir(pkg, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { [manifest.name]: manifest.version }, dsh: { profile: { bundles: [] } } }))
  await writeFile(join(pkg, 'package.json'), JSON.stringify(manifest))
  await writeFile(join(pkg, 'cordis.patch.yml'), '- insert:\n    - id: old-test\n      name: fixture-old-peers\n')
  const ctx = new Context()
  const loader = ctx.plugin(Loader)
  await loader
  cleanup.push(() => loader.dispose())
  ctx.provide('profileContext', { dir, name: 'desktop', startedBundles: [], installAnchor: resolve('node_modules/@deepseek-ai/dsh/package.json') })
  const fiber = ctx.plugin(PluginManager)
  await fiber
  cleanup.push(() => fiber.dispose())
  const manager = ctx.pluginManager
  const list = () => manager.listBundles({ names: [manifest.name] })
  expect((await list())[0].error.code).toBe('incompatible-version')
  await expect(manager.selectBundle(manifest.name, true)).rejects.toBeDefined()
  const revoke = enableDesktopTrialProfile(dir)
  cleanup.push(revoke)
  await manager.selectBundle(manifest.name, true)
  const values = await list()
  const [row] = values
  expect(row.error).toBeUndefined()
  expect(row).toMatchObject({ enabled: true, installed: true, compatibilityWarning: expect.stringContaining(manifest.name),
    rows: [expect.objectContaining({ rowId: 'old-test' })] })
  const method = TYPERT.invocations.find(invocation => invocation.method === 'listBundles')
  for (const result of [method.result, remote.spec.methods['pluginManager/listBundles'].result]) {
    expect((await result.create().parseAsync(values))[0].compatibilityWarning).toBe(row.compatibilityWarning)
  }
  await writeFile(join(pkg, 'cordis.patch.yml'), 'invalid: [')
  expect((await list())[0]).toMatchObject({ compatibilityWarning: row.compatibilityWarning, error: expect.any(Object) })
  revoke()
  expect((await list())[0].error.code).toBe('incompatible-version')
})
