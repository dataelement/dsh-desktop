import { execFileSync, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { PluginManager } from '@deepseek-ai/dsh-plugin-manager'
import { createGenerationPackageBackend } from '../packages/dsh-desktop-market-installer/generations/package-backend.mjs'
import { generationBuildApprovals } from '../packages/dsh-desktop-market-installer/generations/installer.mjs'
import { registryLayout } from '../packages/dsh-desktop-market-installer/generations/registry.mjs'

const roots = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })

it('retries a real generation install through PluginManager with its exact pending script approval', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'dsh-manager-script-')))
  roots.push(home)
  const profile = 'desktop'
  const dir = join(home, 'profiles', profile)
  const source = join(home, 'fixture')
  const archive = join(home, 'fixture.tgz')
  const witness = join(home, 'lifecycle-witness')
  const name = 'dsh-workbench-script-acceptance'
  const pnpm = resolve('node_modules/pnpm/bin/pnpm.cjs')
  expect(execFileSync(process.execPath, [pnpm, '--version'], { encoding: 'utf8' }).trim()).toBe('10.34.5')
  await mkdir(source, { recursive: true })
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'dsh-profile-desktop', private: true, dependencies: {}, dsh: { profile: { bundles: [] } } }))
  await writeFile(join(source, 'package.json'), JSON.stringify({
    name, version: '1.0.0', scripts: { postinstall: 'node postinstall.cjs' },
    dsh: { bundle: { patch: 'cordis.patch.yml' } }
  }))
  await writeFile(join(source, 'cordis.patch.yml'), '[]\n')
  await writeFile(join(source, 'postinstall.cjs'), "require('node:fs').appendFileSync(process.env.DSH_SCRIPT_WITNESS, 'ran\\n')")
  const pack = () => execFileSync(process.execPath, [pnpm, 'pack', '--out', archive], { cwd: source, encoding: 'utf8' })
  pack()
  const stages = []
  const backend = createGenerationPackageBackend({
    dshHome: home, profile, nodeExecutablePath: process.execPath, pnpmEntryPath: pnpm,
    environment: { ...process.env, DSH_SCRIPT_WITNESS: witness },
    spawnProcess: (executable, args, options) => {
      stages.push({ cwd: options.cwd, yaml: readFileSync(join(options.cwd, 'pnpm-workspace.yaml'), 'utf8') })
      return spawn(executable, args, options)
    }
  })
  const installBackend = vi.fn(request => backend.install(request))
  const observedBackend = { ...backend, install: installBackend }
  const manager = Object.assign(Object.create(PluginManager.prototype), {
    profile: { dir, name: profile, installAnchor: resolve('node_modules/@deepseek-ai/dsh/package.json') },
    ownerContext: { get: service => service === 'profileBundlePackageBackend' ? observedBackend : service === 'hmr' ? {} : undefined, emit: vi.fn(), parallel: vi.fn(async () => {}), logger: { warn: vi.fn() } },
    abort: new AbortController(), installs: new Map(), installedFrom: new Map(), packageOperations: new Set(), metas: new Map(),
    managementBundles: new Set(), ownerEntryId: 'include:manager',
    configure: async operation => operation(),
    publishAndReload: vi.fn(async () => ({ warnings: [] })),
    runPnpm: () => { throw new Error('Unexpected manager pnpm fallback') }
  })
  const first = await manager.installBundle(archive, { enabled: true, requestId: 'first' })
  expect(first.application, JSON.stringify(first)).toBe('failed')
  expect(first.pendingBuilds).toHaveLength(1)
  const key = first.pendingBuilds[0]
  expect(key).toMatch(/^dsh-workbench-script-acceptance@file:source\/[a-f0-9]{64}\.tgz$/u)
  await expect(readFile(witness)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(generationBuildApprovals(await readFile(join(dir, 'pnpm-workspace.yaml'), 'utf8'))).toEqual([])
  // A retry without the explicit approval repeats the exact same ignored key.
  const unapprovedRetry = await manager.installBundle(archive, { enabled: true, requestId: 'without-approval' })
  expect(unapprovedRetry.application).toBe('failed')
  expect(unapprovedRetry.pendingBuilds).toEqual([key])
  expect(unapprovedRetry.packageResult.output).not.toContain('forwarded 1 approved')
  await expect(readFile(witness)).rejects.toMatchObject({ code: 'ENOENT' })
  const retry = await manager.installBundle(archive, { enabled: true, requestId: 'retry', approvedBuilds: first.pendingBuilds })
  expect(retry.application, JSON.stringify(retry)).toBe('applied')
  expect(retry.approvedBuilds).toEqual([key])
  expect(await readFile(witness, 'utf8')).toBe('ran\n')
  expect(generationBuildApprovals(await readFile(join(dir, 'pnpm-workspace.yaml'), 'utf8'))).toEqual([key])
  expect(retry.packageResult.output).toContain('forwarded 1 approved')
  expect(stages).toHaveLength(3)
  expect(generationBuildApprovals(stages[0].yaml)).toEqual([])
  expect(generationBuildApprovals(stages[1].yaml)).toEqual([])
  expect(generationBuildApprovals(stages[2].yaml)).toEqual([key])
  expect(stages.every(stage => dirname(stage.cwd) === registryLayout(home).staging)).toBe(true)
  expect(installBackend).toHaveBeenCalledTimes(3)

  await rm(witness)
  const otherArchive = join(home, 'other-origin.tgz')
  await writeFile(otherArchive, await readFile(archive))
  const installArchive = spec => backend.install({ kind: 'tarball', spec })
  const ignoredKey = result => {
    const { exitCode, output } = result.packageResult
    expect(exitCode, output).toBe(1)
    const identity = output.match(/dsh-workbench-script-acceptance@file:source\/[a-f0-9]{64}\.tgz/u)?.[0]
    expect(identity, output).toBeDefined()
    expect(identity).not.toBe(key)
    return identity
  }
  const otherKey = ignoredKey(await installArchive(otherArchive))
  await expect(readFile(witness)).rejects.toMatchObject({ code: 'ENOENT' })
  await writeFile(join(source, 'changed.txt'), 'different bytes')
  pack()
  const changedKey = ignoredKey(await installArchive(archive))
  expect(changedKey).not.toBe(otherKey)
  await expect(readFile(witness)).rejects.toMatchObject({ code: 'ENOENT' })
  await writeFile(join(dir, 'pnpm-workspace.yaml'), 'allowBuilds:\n  ' + JSON.stringify(changedKey) + ': false\n')
  const refused = await installArchive(archive)
  expect(refused.packageResult.exitCode, refused.packageResult.output).toBe(0)
  refused.commit()
  await expect(readFile(witness)).rejects.toMatchObject({ code: 'ENOENT' })
}, 30000)
