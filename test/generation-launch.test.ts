import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { afterEach, describe, expect, it } from 'vitest'
import {
  isProjectedGenerationPlugin,
  prepareGenerationsForLaunch,
  uninstallGenerationPlugin
} from '../src/main/profile/generation-launch'
import {
  ensureRegistryDirectories,
  readDesired,
  registryLayout,
  writeDesired,
  writeGenerationMeta
} from '../packages/dsh-desktop-market-installer/generations/registry'

describe('the launch-process half of the generation model', () => {
  const homes: string[] = []
  const silent = (): void => undefined

  async function freshHome(): Promise<string> {
    const home = await mkdtemp(join(tmpdir(), 'dsh-genlaunch-'))
    homes.push(home)
    await mkdir(join(home, 'profiles', 'web'), { recursive: true })
    await writeFile(
      join(home, 'profiles', 'web', 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-web',
        private: true,
        dependencies: {},
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } }
      })
    )
    return home
  }

  async function fakeGeneration(home: string, id: string, pluginName: string): Promise<void> {
    const dir = join(registryLayout(home).generations, id)
    const pkg = join(dir, 'node_modules', pluginName)
    await mkdir(pkg, { recursive: true })
    await writeFile(
      join(pkg, 'package.json'),
      JSON.stringify({ name: pluginName, version: '1.0.0', dsh: { bundle: { patch: 'p.yml' } } })
    )
    await writeGenerationMeta(dir, { pluginName, version: '1.0.0' })
  }

  afterEach(async () => {
    await Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })))
    homes.length = 0
  })

  it('initializes a missing web profile from the shipped template before projection', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-genlaunch-empty-'))
    homes.push(home)

    await prepareGenerationsForLaunch(home, silent)

    const profileDir = join(home, 'profiles', 'web')
    const manifest = JSON.parse(await readFile(join(profileDir, 'package.json'), 'utf8'))
    const template = PROFILE_TEMPLATES.web
    expect(template).toBeDefined()
    expect(manifest.dsh.profile.bundles).toEqual(template?.bundles)
    expect(await readFile(join(profileDir, 'cordis.patch.yml'), 'utf8')).toContain('[]')
    expect(await readFile(join(profileDir, 'pnpm-workspace.yaml'), 'utf8')).toContain(
      'nodeLinker: hoisted'
    )
  })

  it('initializes a missing desktop profile without creating the web profile or the shared modules directory', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-genlaunch-desktop-'))
    homes.push(home)
    await prepareGenerationsForLaunch(home, silent, 'desktop')
    const manifest = JSON.parse(await readFile(join(home, 'profiles', 'desktop', 'package.json'), 'utf8'))
    expect(manifest.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])
    await expect(lstat(join(home, 'profiles', 'web'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(lstat(join(home, 'profiles', 'node_modules'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('keeps an existing desktop manifest when projecting', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-genlaunch-desktop-'))
    homes.push(home)
    const manifestPath = join(home, 'profiles', 'desktop', 'package.json')
    await mkdir(join(home, 'profiles', 'desktop'), { recursive: true })
    const manifest = JSON.stringify({
      name: 'dsh-profile-desktop',
      private: true,
      dependencies: { 'demo-plugin': '1.0.0' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'demo-plugin'] } }
    })
    await writeFile(manifestPath, manifest)
    await prepareGenerationsForLaunch(home, silent, 'desktop')
    expect(JSON.parse(await readFile(manifestPath, 'utf8')).dependencies).toEqual({ 'demo-plugin': '1.0.0' })
    expect(JSON.parse(await readFile(manifestPath, 'utf8')).dsh.profile.bundles).toContain('demo-plugin')
  })

  it('is a no-op on a profile that has never used a generation', async () => {
    const home = await freshHome()
    await expect(prepareGenerationsForLaunch(home, silent)).resolves.toBeUndefined()
    expect(await readDesired(home)).toEqual([])
  })

  it('sweeps an unreferenced generation and projects the desired one on launch', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await fakeGeneration(home, 'keep+1+x', 'keeper')
    await fakeGeneration(home, 'orphan+2+y', 'orphan')
    await writeDesired(home, ['keep+1+x'])
    await mkdir(join(registryLayout(home).staging, 'leftover'), { recursive: true })

    await prepareGenerationsForLaunch(home, silent)

    // orphan gone, staging cleared, keeper linked
    const { existsSync } = await import('node:fs')
    expect(existsSync(join(registryLayout(home).generations, 'orphan+2+y'))).toBe(false)
    expect(existsSync(join(registryLayout(home).staging, 'leftover'))).toBe(false)
    expect(existsSync(join(home, 'profiles', 'web', 'node_modules', 'keeper'))).toBe(true)
    const manifest = JSON.parse(await readFile(join(home, 'profiles', 'web', 'package.json'), 'utf8'))
    expect(manifest.dsh.profile.bundles).toContain('keeper')
  })

  it('repairs a deleted generation before desktop projection and keeps healthy siblings on restart', async () => {
    const home = await freshHome()
    await fakeGeneration(home, 'keep+1+x', 'keeper')
    await fakeGeneration(home, 'gone+1+y', '@demo/gone')
    await writeDesired(home, ['keep+1+x', 'gone+1+y'])
    await prepareGenerationsForLaunch(home, silent, 'desktop')
    await rm(join(registryLayout(home).generations, 'gone+1+y'), { recursive: true })
    for (let launch = 0; launch < 2; launch++) {
      await prepareGenerationsForLaunch(home, silent, 'desktop')
      const desktop = join(home, 'profiles', 'desktop')
      expect(await readDesired(home)).toEqual(['keep+1+x'])
      const manifest = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'))
      expect(manifest.dsh.profile.bundles).toContain('keeper')
      expect(manifest.dsh.profile.bundles).not.toContain('@demo/gone')
      expect(manifest.dependencies['@demo/gone']).toBeUndefined()
      await expect(lstat(join(desktop, 'node_modules', '@demo/gone'))).rejects.toMatchObject({ code: 'ENOENT' })
    }
  })

  it('preserves desired when a generation exists but its metadata is unreadable', async () => {
    const home = await freshHome()
    await fakeGeneration(home, 'broken+1+x', 'broken')
    await writeDesired(home, ['broken+1+x'])
    await rm(join(registryLayout(home).generations, 'broken+1+x', 'generation.json'))
    await expect(prepareGenerationsForLaunch(home, silent, 'desktop')).rejects.toThrow(/generation/i)
    expect(await readDesired(home)).toEqual(['broken+1+x'])
  })

  it('keeps the previous generation readable when a deferred launch cannot project its replacement', async () => {
    const home = await freshHome()
    const oldId = 'widget+1.0.0+old'
    const nextId = 'widget+2.0.0+next'
    await fakeGeneration(home, oldId, 'widget')
    await writeDesired(home, [oldId])
    await prepareGenerationsForLaunch(home, silent)
    const profile = join(home, 'profiles', 'web')
    const manifestPath = join(profile, 'package.json')
    const before = await readFile(manifestPath, 'utf8')
    const oldPackage = join(registryLayout(home).generations, oldId, 'node_modules', 'widget', 'package.json')
    const oldBytes = await readFile(oldPackage, 'utf8')
    await fakeGeneration(home, nextId, 'widget')
    await writeDesired(home, [nextId])
    const nextPackage = join(registryLayout(home).generations, nextId, 'node_modules', 'widget')
    await rm(nextPackage, { recursive: true })

    await expect(prepareGenerationsForLaunch(home, silent)).rejects.toThrow('generation projection failed')
    expect(await readFile(oldPackage, 'utf8')).toBe(oldBytes)
    expect(await readFile(join(profile, 'node_modules', 'widget', 'package.json'), 'utf8')).toBe(oldBytes)
    expect(await readFile(manifestPath, 'utf8')).toBe(before)
    expect(await readDesired(home)).toEqual([nextId])

    // A later successful projection can finally retire the old generation.
    await fakeGeneration(home, nextId, 'widget')
    await prepareGenerationsForLaunch(home, silent)
    await expect(lstat(join(registryLayout(home).generations, oldId))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(JSON.parse(await readFile(manifestPath, 'utf8')).dsh.desktop.generationProjection.plugins.widget.generationId).toBe(nextId)
  })

  it('knows a generation install from a plain manifest one', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await fakeGeneration(home, 'dshmarket+1.44.0+af88ab682bc0', 'dshmarket')
    await writeDesired(home, ['dshmarket+1.44.0+af88ab682bc0'])

    expect(await isProjectedGenerationPlugin(home, 'dshmarket')).toBe(true)
    expect(await isProjectedGenerationPlugin(home, 'never-installed')).toBe(false)
  })

  it('does not reproject an uninstalled generation on the next launch (#330)', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await fakeGeneration(home, 'widget+1.44.0+af88ab682bc0', 'widget')
    await writeDesired(home, ['widget+1.44.0+af88ab682bc0'])
    await prepareGenerationsForLaunch(home, silent)

    const profile = join(home, 'profiles', 'web')
    const { existsSync } = await import('node:fs')
    expect(existsSync(join(profile, 'node_modules', 'widget'))).toBe(true)

    expect(await uninstallGenerationPlugin(home, 'widget', silent)).toBe(true)
    // The restart that follows the uninstall is what used to bring it back.
    await prepareGenerationsForLaunch(home, silent)

    expect(await readDesired(home)).toEqual([])
    const manifest = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'))
    expect(Object.keys(manifest.dependencies ?? {})).not.toContain('widget')
    expect(manifest.dsh.profile.bundles).not.toContain('widget')
    expect(manifest.pnpm?.overrides ?? {}).not.toHaveProperty('widget')
    expect(existsSync(join(profile, 'node_modules', 'widget'))).toBe(false)
  })

  it('projects dshmarket as an ordinary desired generation', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await fakeGeneration(home, 'dshmarket+1.44.0+af88ab682bc0', 'dshmarket')
    await writeDesired(home, ['dshmarket+1.44.0+af88ab682bc0'])

    await prepareGenerationsForLaunch(home, silent)

    // The market keeps the same generation ownership as other optional plugins.
    const profile = join(home, 'profiles', 'web')
    const { existsSync } = await import('node:fs')
    expect(existsSync(join(profile, 'node_modules', 'dshmarket'))).toBe(true)
    const manifest = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'))
    expect(manifest.pnpm?.overrides?.dshmarket).toMatch(/^link:/u)
    expect(manifest.dsh.profile.bundles).toContain('dshmarket')
  })

  it('reprojects a generation that only a pnpm-level removal touched (#330)', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await fakeGeneration(home, 'widget+1.44.0+af88ab682bc0', 'widget')
    await writeDesired(home, ['widget+1.44.0+af88ab682bc0'])
    await prepareGenerationsForLaunch(home, silent)

    // Exactly what `dsh plugin remove --workspace-root dshmarket` leaves
    // behind: the manifest rows are gone, `desired` is untouched.
    const manifestPath = join(home, 'profiles', 'web', 'package.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    delete manifest.dependencies.widget
    delete manifest.pnpm?.overrides?.widget
    manifest.dsh.profile.bundles = manifest.dsh.profile.bundles.filter(
      (name: string) => name !== 'widget'
    )
    await writeFile(manifestPath, JSON.stringify(manifest))

    await prepareGenerationsForLaunch(home, silent)

    // Back, in full — this is the bug the generation branch exists to avoid.
    const reprojected = JSON.parse(await readFile(manifestPath, 'utf8'))
    expect(await readDesired(home)).toEqual(['widget+1.44.0+af88ab682bc0'])
    expect(reprojected.dsh.profile.bundles).toContain('widget')
  })

  it('does not retain or restore generations from a stale rollback pointer', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await fakeGeneration(home, 'keep+1+x', 'keeper')
    await fakeGeneration(home, 'old+1+y', 'old-plugin')
    await writeDesired(home, ['keep+1+x'])
    await writeFile(
      join(registryLayout(home).root, 'last-known-good.json'),
      `${JSON.stringify(['old+1+y'])}\n`,
      'utf8'
    )

    await prepareGenerationsForLaunch(home, silent)

    const { existsSync } = await import('node:fs')
    expect(await readDesired(home)).toEqual(['keep+1+x'])
    expect(existsSync(join(registryLayout(home).generations, 'old+1+y'))).toBe(false)
    expect(existsSync(join(registryLayout(home).generations, 'keep+1+x'))).toBe(true)
  })
})
