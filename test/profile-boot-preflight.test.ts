import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { enableDesktopTrialProfile, loadProfileDirectory } from '@deepseek-ai/dsh-app-boot'
import { inspectProfileBootInputs } from '../src/main/profile/profile-boot-preflight'
import { setHostPluginEnabled } from '../src/main/profile/host-plugin-state'
import { projectRoot } from './patch-path'

const homes: string[] = []
afterEach(async () => { await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true }))) })

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-boot-preflight-'))
  homes.push(home)
  const profile = join(home, 'profiles', 'web')
  const bundle = join(profile, 'node_modules', 'test-startup-bundle')
  await mkdir(bundle, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: ['test-startup-bundle'] } } }))
  await writeFile(join(bundle, 'package.json'), JSON.stringify({ name: 'test-startup-bundle', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  await writeFile(join(bundle, 'cordis.patch.yml'), '[]\n')
  const entry = join(home, 'app', 'lib', 'bin.js')
  return { home, profile, bundle, check: () => inspectProfileBootInputs(home, entry) }
}

describe('normal Profile boot preflight', () => {
  it('preserves upstream platform skips while still rejecting malformed platform declarations', async () => {
    const { profile, bundle } = await fixture()
    const manifestPath = join(bundle, 'package.json')
    const manifest = { name: 'test-startup-bundle', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml', platforms: [process.platform === 'win32' ? 'darwin' : 'win32'] } } }
    await writeFile(manifestPath, JSON.stringify(manifest))
    const loaded = loadProfileDirectory('test', profile, join(profile, 'missing-app', 'package.json'))
    expect(loaded.layers).toEqual([])
    expect(loaded.skippedBundles).toEqual([{ packageName: 'test-startup-bundle', reason: expect.stringContaining('Host platforms') }])
    expect(JSON.parse(await readFile(manifestPath, 'utf8'))).toEqual(manifest)
    manifest.dsh.bundle.platforms = []
    await writeFile(manifestPath, JSON.stringify(manifest))
    const malformed = loadProfileDirectory('test', profile, join(profile, 'missing-app', 'package.json'))
    expect(malformed.layers).toEqual([])
    expect(malformed.skippedBundles).toEqual([{ packageName: 'test-startup-bundle', reason: expect.any(String) }])
  })

  it('allows stale version declarations without granting exemptions or changing manifests', async () => {
    const { profile, bundle, check } = await fixture()
    const manifestPath = join(bundle, 'package.json')
    const manifest = JSON.stringify({ name: 'test-startup-bundle', version: '1.0.0',
      peerDependencies: { '@deepseek-ai/dsh': '0.1.7-rc.1' },
      dsh: { bundle: { patch: 'cordis.patch.yml' } } })
    const before = await readFile(join(profile, 'package.json'), 'utf8')
    await writeFile(manifestPath, manifest)
    expect(await check()).toBeUndefined()
    const load = () => loadProfileDirectory('test', profile, join(profile, 'missing-app', 'package.json'))
    expect(load().skippedBundles[0]?.reason).toContain('incompatible with dsh')
    const release = enableDesktopTrialProfile(profile)
    try {
      expect(load().layers.map(layer => layer.packageName)).toEqual(['test-startup-bundle'])
      const other = await fixture()
      await writeFile(join(other.bundle, 'package.json'), manifest)
      expect(loadProfileDirectory('test', other.profile, join(other.home, 'app', 'package.json')).layers).toEqual([])
    } finally {
      release()
    }
    expect(load().layers).toEqual([])
    expect(await readFile(manifestPath, 'utf8')).toBe(manifest)
    expect(await readFile(join(profile, 'package.json'), 'utf8')).toBe(before)
    await writeFile(manifestPath, manifest.replace('"0.1.7-rc.1"', '123'))
    expect(await check()).toBeUndefined()
    expect(loadProfileDirectory('test', profile, join(profile, 'missing-app', 'package.json')).skippedBundles)
      .toEqual([{ packageName: 'test-startup-bundle', reason: expect.stringContaining('must be a string') }])
  })

  it('accepts readable layers without evaluating config or modifying user files', async () => {
    const { profile, check } = await fixture()
    const patch = '- id: test\n  config:\n    value: !!js (() => { throw new Error("must not execute") })()\n'
    await writeFile(join(profile, 'cordis.patch.yml'), patch)
    expect(await check()).toBeUndefined()
    expect(await readFile(join(profile, 'cordis.patch.yml'), 'utf8')).toBe(patch)
  })

  it.each(['bundle', 'patch', 'manifest', 'profile-yaml', 'home-yaml'] as const)('reports broken %s inputs before starting Harness', async broken => {
    const { home, profile, bundle, check } = await fixture()
    if (broken === 'bundle') await rm(bundle, { recursive: true })
    if (broken === 'patch') await rm(join(bundle, 'cordis.patch.yml'))
    if (broken === 'manifest') await writeFile(join(profile, 'package.json'), '{broken')
    if (broken === 'profile-yaml') await writeFile(join(profile, 'cordis.patch.yml'), '[broken')
    if (broken === 'home-yaml') await writeFile(join(home, 'cordis.patch.yml'), '[broken')
    const problem = await check()
    if (broken === 'bundle' || broken === 'patch') {
      expect(problem).toBeUndefined()
      expect(loadProfileDirectory('test', profile, join(profile, 'missing-app', 'package.json')).skippedBundles)
        .toEqual([{ packageName: 'test-startup-bundle', reason: expect.any(String) }])
    } else {
      expect(problem?.message).toEqual(expect.any(String))
      expect(problem?.packageName).toBeUndefined()
    }
  })

  it('allows Harness to initialize an absent Profile', async () => {
    const { profile, check } = await fixture()
    await rm(profile, { recursive: true })
    expect(await check()).toBeUndefined()
  })

  it('skips a disabled incompatible or missing bundle before startup checks', async () => {
    const { profile, bundle, check } = await fixture()
    await writeFile(join(bundle, 'package.json'), '{broken')
    expect(await check()).toBeUndefined()
    expect(loadProfileDirectory('dsh-desktop', profile, join(profile, 'missing-app', 'package.json')).skippedBundles)
      .toEqual([{ packageName: 'test-startup-bundle', reason: expect.any(String) }])
    await mkdir(join(profile, '.dsh-market'))
    const statePath = join(profile, '.dsh-market', 'state.json')
    await writeFile(statePath, JSON.stringify({ disabled: ['test-startup-bundle'] }))
    expect(await check()).toBeUndefined()
    expect(loadProfileDirectory('dsh-desktop', profile, join(profile, 'missing-app', 'package.json')).layers).toEqual([])
    await rm(bundle, { recursive: true })
    expect(await check()).toBeUndefined()
    await writeFile(statePath, JSON.stringify({ disabled: [] }))
    expect(await check()).toBeUndefined()
    expect(loadProfileDirectory('dsh-desktop', profile, join(profile, 'missing-app', 'package.json')).skippedBundles)
      .toEqual([{ packageName: 'test-startup-bundle', reason: expect.any(String) }])
  })

  it.each(['dsh-image-generation', 'test-startup-bundle'])('preserves %s market bundles and rejects only actual host duplicates', async (name) => {
    const { home, profile } = await fixture()
    const manifestPath = join(profile, 'package.json')
    const manifest = JSON.stringify({
      dependencies: { [name]: '0.1.1' },
      dsh: { profile: { bundles: [name] } }
    })
    await writeFile(manifestPath, manifest)
    if (name !== 'test-startup-bundle') {
      const marketBundle = join(profile, 'node_modules', name)
      await mkdir(marketBundle)
      await writeFile(join(marketBundle, 'package.json'), JSON.stringify({ name, dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
      await writeFile(join(marketBundle, 'cordis.patch.yml'), '- insert:\n    - id: market-image\n      name: dsh-image-generation\n')
    }
    const entry = join(home, 'app', 'lib', 'bin.js')
    const hostPatch = name === 'test-startup-bundle'
      ? join(home, 'host.patch.yml')
      : join(projectRoot, 'build', 'dsh-desktop.patch.yml')
    if (name === 'test-startup-bundle') {
      await writeFile(hostPatch, '- insert:\n    - id: host-test\n      name: test-startup-bundle\n')
    } else {
      expect(await inspectProfileBootInputs(home, entry, hostPatch)).toBeUndefined()
      expect(await readFile(hostPatch, 'utf8')).not.toContain(name)
      expect(await readFile(manifestPath, 'utf8')).toBe(manifest)
      return
    }
    expect(await inspectProfileBootInputs(home, entry, hostPatch)).toEqual({
      message: expect.stringContaining('enabled in both'),
      packageName: name
    })
    expect(await readFile(manifestPath, 'utf8')).toBe(manifest)
    await setHostPluginEnabled(home, name, false)
    expect(await inspectProfileBootInputs(home, entry, hostPatch)).toBeUndefined()
    await setHostPluginEnabled(home, name, true)
    await mkdir(join(profile, '.dsh-market'))
    await writeFile(join(profile, '.dsh-market', 'state.json'), JSON.stringify({ disabled: [name] }))
    expect(await inspectProfileBootInputs(home, entry, hostPatch)).toBeUndefined()
    expect(await readFile(manifestPath, 'utf8')).toBe(manifest)
  })
})
