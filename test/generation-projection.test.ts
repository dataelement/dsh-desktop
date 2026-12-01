import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { projectGenerations, publishGenerationManifest, publishInstalledGeneration } from '../packages/dsh-desktop-market-installer/generations/projection'
import { suspendGenerationProjectionForPnpm } from '../packages/dsh-desktop-market-installer/pnpm-runner.mjs'
import {
  ensureRegistryDirectories,
  readDesired,
  registryLayout,
  writeDesired,
  writeGenerationMeta
} from '../packages/dsh-desktop-market-installer/generations/registry'

const generationMetaReadFault: {
  matches?: (path: string) => boolean
  renameDestination?: string
  renameFailures?: number
  persistRenameFault?: boolean
  symlinkDestination?: string
} = vi.hoisted(() => ({}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const actualReadFile = actual.readFile as (...args: any[]) => Promise<any>
  return {
    ...actual,
    symlink: async (...args: Parameters<typeof actual.symlink>) => {
      const destination = generationMetaReadFault.symlinkDestination
      if (destination && (String(args[1]) === destination || String(args[1]).startsWith(destination + '.dsh-next-'))) {
        generationMetaReadFault.symlinkDestination = undefined
        throw Object.assign(new Error('EPERM: simulated projection publication failure'), { code: 'EPERM' })
      }
      return actual.symlink(...args)
    },
    rename: async (...args: Parameters<typeof actual.rename>) => {
      const fault = generationMetaReadFault
      if (fault.renameDestination && String(args[1]) === fault.renameDestination) {
        if (fault.persistRenameFault) {
          throw Object.assign(new Error('EPERM: simulated projection publication failure'), { code: 'EPERM' })
        }
        const remaining = fault.renameFailures ?? 1
        if (remaining > 0) {
          fault.renameFailures = remaining - 1
          if (fault.renameFailures === 0) fault.renameDestination = undefined
          throw Object.assign(new Error('EPERM: simulated projection publication failure'), { code: 'EPERM' })
        }
      }
      return actual.rename(...args)
    },
    readFile: async (path: Parameters<typeof actual.readFile>[0], ...args: any[]) => {
      if (
        generationMetaReadFault.matches &&
        typeof path === 'string' &&
        generationMetaReadFault.matches(path)
      ) {
        throw Object.assign(new Error('EPERM: generation.json is temporarily locked'), {
          code: 'EPERM'
        })
      }
      return actualReadFile(path, ...args)
    }
  }
})

describe('generation projection onto the app-boot contract', () => {
  const execFileAsync = promisify(execFile)
  const pnpmEntry = join(dirname(createRequire(import.meta.url).resolve('pnpm')), 'bin', 'pnpm.cjs')
  const pnpmRunner = fileURLToPath(
    new URL('../packages/dsh-desktop-market-installer/pnpm-runner.mjs', import.meta.url)
  )
  const homes: string[] = []

  async function freshHome(): Promise<string> {
    const home = await mkdtemp(join(tmpdir(), 'dsh-projection-'))
    homes.push(home)
    return home
  }

  async function fakeGeneration(
    home: string,
    id: string,
    pluginName: string,
    version: string
  ): Promise<void> {
    const dir = join(registryLayout(home).generations, id)
    const pkg = join(dir, 'node_modules', pluginName)
    await mkdir(pkg, { recursive: true })
    await writeFile(
      join(pkg, 'package.json'),
      JSON.stringify({ name: pluginName, version, dsh: { bundle: { patch: 'cordis.patch.yml' } } })
    )
    await writeFile(join(pkg, 'cordis.patch.yml'), '[]\n')
    await writeGenerationMeta(dir, { pluginName, version })
  }

  async function initProfile(home: string): Promise<void> {
    const dir = join(home, 'profiles', 'web')
    await mkdir(join(dir, 'node_modules', 'dshmarket'), { recursive: true })
    await writeFile(
      join(dir, 'node_modules', 'dshmarket', 'package.json'),
      JSON.stringify({ name: 'dshmarket', version: '1.35.0', dsh: { bundle: { patch: './cordis.patch.yml' } } })
    )
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-web',
        private: true,
        dependencies: { dshmarket: '^1.35.0' },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dshmarket'] } }
      })
    )
  }

  afterEach(async () => {
    generationMetaReadFault.matches = undefined
    generationMetaReadFault.renameDestination = undefined
    generationMetaReadFault.renameFailures = undefined
    generationMetaReadFault.persistRenameFault = undefined
    generationMetaReadFault.symlinkDestination = undefined
    await Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })))
    homes.length = 0
  })

  it('publishes physical generation targets when the home is accessed through an alias', async () => {
    const root = await freshHome()
    const physical = join(root, 'physical')
    const home = join(root, 'alias')
    await mkdir(physical)
    await symlink(physical, home, process.platform === 'win32' ? 'junction' : 'dir')
    await ensureRegistryDirectories(home)
    await initProfile(home)
    const id = 'context+1.0.0+aaaa'
    await fakeGeneration(home, id, 'dsh-context', '1.0.0')
    await writeDesired(home, [id])
    await publishInstalledGeneration(home, 'dsh-context')
    const link = join(home, 'profiles', 'web', 'node_modules', 'dsh-context')
    const target = await realpath(join(registryLayout(home).generations, id, 'node_modules', 'dsh-context'))
    expect(await readlink(link)).toBe(target)
    expect(JSON.parse(await readFile(join(link, 'package.json'), 'utf8')).name).toBe('dsh-context')
    // Cold-start projection must preserve the same physical target.
    await projectGenerations(home)
    expect(await readlink(link)).toBe(target)
  })

  it('links enabled generations into the profile node_modules and lists them as bundles', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    await fakeGeneration(home, 'sidebar+0.17.1+aaaa', 'dsh-better-sidebar', '0.17.1')
    await fakeGeneration(home, 'pet+1.0.0+bbbb', '@linxin666/dsh-pet', '1.0.0')
    await writeDesired(home, ['sidebar+0.17.1+aaaa', 'pet+1.0.0+bbbb'])

    const result = await projectGenerations(home)

    expect(result.linked.sort()).toEqual(['@linxin666/dsh-pet', 'dsh-better-sidebar'])

    const link = join(home, 'profiles', 'web', 'node_modules', 'dsh-better-sidebar')
    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    const linkedManifest = JSON.parse(
      await readFile(join(link, 'package.json'), 'utf8')
    )
    expect(linkedManifest.dsh.bundle.patch).toBe('cordis.patch.yml')

    const manifest = JSON.parse(
      await readFile(join(home, 'profiles', 'web', 'package.json'), 'utf8')
    )
    // in-box bundles + the bundle-declaring dependency (dshmarket) stay in
    // front, enabled plugins follow
    expect(manifest.dsh.profile.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      'dshmarket',
      '@linxin666/dsh-pet',
      'dsh-better-sidebar'
    ])
    expect(manifest.dependencies['dsh-better-sidebar']).toBe('0.17.1')
    expect(manifest.pnpm.overrides['dsh-better-sidebar']).toMatch(/^link:/u)
    expect(manifest.dsh.desktop.generationProjection.plugins['dsh-better-sidebar']).toMatchObject({
      generationId: 'sidebar+0.17.1+aaaa',
      visibleVersion: '0.17.1'
    })
    expect(manifest.dependencies.dshmarket).toBe('^1.35.0')
  })

  it.each(['cold-start', 'manifest-publication'])('preserves selected host bundles during %s projection', async (mode) => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    const manifestPath = join(home, 'profiles', 'web', 'package.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    const official = '@deepseek-ai/dsh-experimental-voice-input-bundle'
    manifest.dsh.profile.bundles.push(official)
    await writeFile(manifestPath, JSON.stringify(manifest))
    await fakeGeneration(home, 'a+1+x', 'plugin-a', '1.0.0')
    await writeDesired(home, ['a+1+x'])

    for (let launch = 0; launch < 2; launch++) {
      if (mode === 'cold-start') await projectGenerations(home)
      else await publishGenerationManifest(home, 'web', { syncBundles: true })
      const projected = JSON.parse(await readFile(manifestPath, 'utf8'))
      expect(projected.dsh.profile.bundles).toEqual([...manifest.dsh.profile.bundles, 'plugin-a'])
      expect(projected.dependencies).not.toHaveProperty(official)
      expect(projected.dsh.desktop.generationProjection.plugins).not.toHaveProperty(official)
    }

    const disabled = JSON.parse(await readFile(manifestPath, 'utf8'))
    disabled.dsh.profile.bundles = disabled.dsh.profile.bundles.filter((name: string) => name !== official)
    await writeFile(manifestPath, JSON.stringify(disabled))
    await projectGenerations(home)
    expect(JSON.parse(await readFile(manifestPath, 'utf8')).dsh.profile.bundles).not.toContain(official)
  })

  it('loads the selected official bundle in fresh Harness profile-loader processes after projection', async () => {
    const home = await freshHome()
    const profileDir = join(home, 'profiles', 'web')
    const official = '@deepseek-ai/dsh-experimental-voice-input-bundle'
    await mkdir(profileDir, { recursive: true })
    await writeFile(join(profileDir, 'package.json'), JSON.stringify({
      name: 'dsh-profile-web', private: true, dependencies: {},
      dsh: { profile: { bundles: [official] } }
    }))
    const projectionUrl = new URL('../packages/dsh-desktop-market-installer/generations/projection.mjs', import.meta.url).href
    const anchor = createRequire(import.meta.url).resolve('@deepseek-ai/dsh-app-boot')
    const script = [
      'import { projectGenerations } from ' + JSON.stringify(projectionUrl),
      'import { loadProfile } from ' + JSON.stringify(pathToFileURL(anchor).href),
      'await projectGenerations(process.argv[1])',
      'const profile = loadProfile("dsh", "web", process.argv[2], process.argv[1])',
      'console.log(JSON.stringify(profile.layers.map((layer) => layer.packageName)))'
    ].join('\n')
    for (let launch = 0; launch < 2; launch++) {
      const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', script, home, anchor])
      expect(JSON.parse(stdout)).toContain(official)
    }
    const marketDir = join(profileDir, '.dsh-market')
    await mkdir(marketDir, { recursive: true })
    const disabledState = JSON.stringify({ disabled: [official] })
    await writeFile(join(marketDir, 'state.json'), disabledState)
    const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', script, home, anchor])
    expect(JSON.parse(stdout)).not.toContain(official)
    expect(await readFile(join(marketDir, 'state.json'), 'utf8')).toBe(disabledState)
  })

  it.each(['generation-marker', 'legacy-link'])('clears retired %s selections before metadata-only publication loses ownership', async (ownership) => {
    const home = await freshHome()
    await initProfile(home)
    const manifestPath = join(home, 'profiles', 'web', 'package.json')
    const official = '@deepseek-ai/dsh-experimental-voice-input-bundle'
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.dsh.profile.bundles.push(official)
    await writeFile(manifestPath, JSON.stringify(manifest))
    if (ownership === 'generation-marker') {
      await fakeGeneration(home, 'a+1+x', 'plugin-a', '1.0.0')
      await writeDesired(home, ['a+1+x'])
      await projectGenerations(home)
      await writeDesired(home, [])
    } else {
      manifest.dsh.profile.bundles.push('plugin-a')
      manifest.dependencies['plugin-a'] = 'link:../.generations/live/old/node_modules/plugin-a'
      await writeFile(manifestPath, JSON.stringify(manifest))
    }

    await publishGenerationManifest(home)
    await projectGenerations(home)

    const projected = JSON.parse(await readFile(manifestPath, 'utf8'))
    expect(projected.dsh.profile.bundles).toContain(official)
    expect(projected.dsh.profile.bundles).not.toContain('plugin-a')
    expect(projected.dependencies).not.toHaveProperty('plugin-a')
  })

  it('removes legacy generation selections without dropping host selections', async () => {
    const home = await freshHome()
    await initProfile(home)
    const manifestPath = join(home, 'profiles', 'web', 'package.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    const official = '@deepseek-ai/dsh-experimental-voice-input-bundle'
    manifest.dsh.profile.bundles.push(official, 'legacy-plugin', 'override-plugin')
    manifest.dependencies['legacy-plugin'] = 'link:../.generations/live/legacy/node_modules/legacy-plugin'
    manifest.pnpm = { overrides: { 'override-plugin': 'link:../.generations/live/old/node_modules/override-plugin' } }
    await writeFile(manifestPath, JSON.stringify(manifest))

    await projectGenerations(home)

    const projected = JSON.parse(await readFile(manifestPath, 'utf8'))
    expect(projected.dsh.profile.bundles).toEqual([
      '@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dshmarket', official
    ])
    expect(projected.dependencies).not.toHaveProperty('legacy-plugin')
    expect(projected.pnpm?.overrides).toBeUndefined()
  })

  it('drops the link and the bundle entry when a plugin stops being desired', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    await fakeGeneration(home, 'a+1+x', 'plugin-a', '1.0.0')
    await fakeGeneration(home, 'b+2+y', 'plugin-b', '2.0.0')

    await writeDesired(home, ['a+1+x', 'b+2+y'])
    await projectGenerations(home)

    // user removes plugin-b
    await writeDesired(home, ['a+1+x'])
    const result = await projectGenerations(home)

    expect(result.unlinked).toEqual(['plugin-b'])
    expect(existsSync(join(home, "profiles", "web", "node_modules", "plugin-b"))).toBe(false)
    const manifest = JSON.parse(
      await readFile(join(home, 'profiles', 'web', 'package.json'), 'utf8')
    )
    expect(manifest.dsh.profile.bundles).not.toContain('plugin-b')
    expect(manifest.dependencies['plugin-b']).toBeUndefined()
    expect(manifest.pnpm?.overrides?.['plugin-b']).toBeUndefined()
    expect(manifest.dsh.desktop?.generationProjection?.plugins?.['plugin-b']).toBeUndefined()
  })

  it('drops missing desired generation pointers and keeps readable generations projected', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    await fakeGeneration(home, 'keep+1+x', 'plugin-a', '1.0.0')
    await writeDesired(home, ['keep+1+x', 'missing+1+x'])

    await projectGenerations(home)

    expect(await readDesired(home)).toEqual(['keep+1+x'])
    expect(JSON.parse(await readFile(join(home, 'profiles', 'web', 'package.json'), 'utf8')).dsh.profile.bundles)
      .toContain('plugin-a')
  })


  it('keeps installed inventory and the junction when a desired plugin is disabled in state.json', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    await fakeGeneration(home, 'a+1+x', 'plugin-a', '1.0.0')
    await fakeGeneration(home, 'b+2+y', 'plugin-b', '2.0.0')

    await writeDesired(home, ['a+1+x', 'b+2+y'])
    await projectGenerations(home)

    expect(existsSync(join(home, 'profiles', 'web', 'node_modules', 'plugin-b'))).toBe(true)

    const stateFile = join(home, 'profiles', 'web', '.dsh-market', 'state.json')
    await mkdir(dirname(stateFile), { recursive: true })
    await writeFile(stateFile, JSON.stringify({ disabled: ['plugin-b'] }))

    const result = await projectGenerations(home)

    expect(result.unlinked).toEqual([])
    expect(existsSync(join(home, 'profiles', 'web', 'node_modules', 'plugin-b'))).toBe(true)
    const manifest = JSON.parse(
      await readFile(join(home, 'profiles', 'web', 'package.json'), 'utf8')
    )
    expect(manifest.dsh.profile.bundles).not.toContain('plugin-b')
    expect(manifest.dependencies['plugin-b']).toBe('2.0.0')
    expect(manifest.pnpm?.overrides?.['plugin-b']).toMatch(/^link:/u)
    expect(manifest.dsh.desktop.generationProjection.plugins['plugin-b'].visibleVersion).toBe('2.0.0')
    await writeFile(stateFile, JSON.stringify({ disabled: [] }))
    await projectGenerations(home)
    const reenabled = JSON.parse(await readFile(join(home, 'profiles', 'web', 'package.json'), 'utf8'))
    expect(reenabled.dsh.profile.bundles).toContain('plugin-b')
  })

  it.each(['manifest', 'package-root', 'patch'])('retains a disabled package with a broken %s for repair or removal', async broken => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    await fakeGeneration(home, 'broken+1+x', 'plugin-broken', '1.0.0')
    await writeDesired(home, ['broken+1+x'])
    await projectGenerations(home)
    const profile = join(home, 'profiles', 'web')
    const packageRoot = join(registryLayout(home).generations, 'broken+1+x', 'node_modules', 'plugin-broken')
    const publicPath = join(profile, 'node_modules', 'plugin-broken')
    const previousLink = await readlink(publicPath)
    if (broken === 'package-root') await rm(packageRoot, { recursive: true })
    else if (broken === 'manifest') await writeFile(join(packageRoot, 'package.json'), '{invalid')
    else await writeFile(join(packageRoot, 'cordis.patch.yml'), '[invalid')
    const stateFile = join(profile, '.dsh-market', 'state.json')
    await mkdir(dirname(stateFile), { recursive: true })
    await writeFile(stateFile, JSON.stringify({ disabled: ['plugin-broken'] }))

    await projectGenerations(home)
    const manifest = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'))
    expect(manifest.dsh.profile.bundles).not.toContain('plugin-broken')
    expect(manifest.dependencies['plugin-broken']).toBe('1.0.0')
    expect(manifest.dsh.desktop.generationProjection.plugins['plugin-broken'].generationId).toBe('broken+1+x')
    expect(await readlink(publicPath)).toBe(previousLink)

    await fakeGeneration(home, 'broken+1+x', 'plugin-broken', '1.0.0')
    await writeFile(stateFile, JSON.stringify({ disabled: [] }))
    await projectGenerations(home)
    expect(JSON.parse(await readFile(join(profile, 'package.json'), 'utf8')).dsh.profile.bundles).toContain('plugin-broken')
    // Removal must also work while the disabled package remains damaged.
    await writeFile(join(packageRoot, 'package.json'), '{broken again')
    await writeFile(stateFile, JSON.stringify({ disabled: ['plugin-broken'] }))
    await writeDesired(home, [])
    await projectGenerations(home)
    expect(JSON.parse(await readFile(join(profile, 'package.json'), 'utf8')).dependencies['plugin-broken']).toBeUndefined()
    await expect(lstat(publicPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('restores a profile-owned pnpm override after the generation is disabled', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    const manifestPath = join(home, 'profiles', 'web', 'package.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.pnpm = { overrides: { 'plugin-a': '1.0.1', unrelated: '3.0.0' } }
    await writeFile(manifestPath, JSON.stringify(manifest))
    await fakeGeneration(home, 'a+1+x', 'plugin-a', '1.0.0')

    await writeDesired(home, ['a+1+x'])
    await projectGenerations(home)
    let projected = JSON.parse(await readFile(manifestPath, 'utf8'))
    expect(projected.pnpm.overrides['plugin-a']).toMatch(/^link:/u)
    expect(projected.pnpm.overrides.unrelated).toBe('3.0.0')

    await writeDesired(home, [])
    await projectGenerations(home)
    projected = JSON.parse(await readFile(manifestPath, 'utf8'))
    expect(projected.pnpm.overrides['plugin-a']).toBe('1.0.1')
    expect(projected.pnpm.overrides.unrelated).toBe('3.0.0')
  })

  it('keeps projected generations outside pnpm while the manifest exposes a version', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    const dir = join(home, 'profiles', 'web')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: [] } } })
    )
    await fakeGeneration(home, 'a+1+x', 'plugin-a', '1.0.0')
    await writeDesired(home, ['a+1+x'])
    await projectGenerations(home)
    const link = join(dir, 'node_modules', 'plugin-a')
    const targetBefore = await readlink(link)

    const result = await execFileAsync(
      process.execPath,
      [pnpmRunner, pnpmEntry, 'install', '--ignore-scripts', '--no-frozen-lockfile', '--offline'],
      { cwd: dir }
    )

    expect(result.stderr).toContain('excluded 1 generation projection(s) from pnpm')
    expect(result.stderr).toContain('restored 1 generation projection(s) after pnpm')
    const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    expect(manifest.dependencies['plugin-a']).toBe('1.0.0')
    expect(await readlink(link)).toBe(targetBefore)
    const installed = JSON.parse(await readFile(join(link, 'package.json'), 'utf8'))
    expect(installed.version).toBe('1.0.0')
    expect(await readFile(join(dir, 'pnpm-lock.yaml'), 'utf8')).not.toContain('plugin-a')
  })

  it('reconstructs market-facing fields at cold start after an interrupted pnpm run', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    const dir = join(home, 'profiles', 'web')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'dsh-profile-web', dependencies: {}, dsh: { profile: { bundles: [] } } })
    )
    await fakeGeneration(home, 'a+1+x', 'plugin-a', '1.0.0')
    await writeDesired(home, ['a+1+x'])
    await projectGenerations(home)

    const isolation = await suspendGenerationProjectionForPnpm(dir)
    expect(isolation.plugins).toEqual(['plugin-a'])
    const interrupted = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    expect(interrupted.dependencies['plugin-a']).toBeUndefined()
    expect(interrupted.dsh.desktop.generationProjection.plugins).toHaveProperty('plugin-a')

    await projectGenerations(home)
    const repaired = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    expect(repaired.dependencies['plugin-a']).toBe('1.0.0')
    expect(repaired.pnpm.overrides['plugin-a']).toMatch(/^link:/u)
  })

  it('never touches a real pnpm-managed directory in node_modules', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    const realDir = join(home, 'profiles', 'web', 'node_modules', 'dshmarket')
    await mkdir(realDir, { recursive: true })
    await writeFile(join(realDir, 'package.json'), JSON.stringify({ name: 'dshmarket', version: '1.35.0' }))

    await writeDesired(home, [])
    await projectGenerations(home)

    // still a real directory, still readable
    expect((await lstat(realDir)).isDirectory()).toBe(true)
    expect((await lstat(realDir)).isSymbolicLink()).toBe(false)
  })

  it('does not overwrite or project links onto an existing corrupt profile manifest', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await fakeGeneration(home, 'keep+1+x', 'keeper', '1.0.0')
    await writeDesired(home, ['keep+1+x'])
    const profile = join(home, 'profiles', 'web')
    const manifestPath = join(profile, 'package.json')
    const corrupt = '{"name":"dsh-profile-web",broken\n'
    await mkdir(profile, { recursive: true })
    await writeFile(manifestPath, corrupt, 'utf8')

    await expect(projectGenerations(home)).rejects.toThrow(/Profile manifest is invalid JSON/u)
    expect(await readFile(manifestPath, 'utf8')).toBe(corrupt)
    expect(existsSync(join(profile, 'node_modules', 'keeper'))).toBe(false)
  })

  async function projectedProfileForMetadataFailure(kind: string): Promise<{
    home: string
    generationDirectory: string
    manifestPath: string
    manifestBefore: string
    linkPath: string
    linkTarget: string
  }> {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    const id = `${kind}+1+x`
    await fakeGeneration(home, id, `${kind}-plugin`, '1.0.0')
    await writeDesired(home, [id])
    await projectGenerations(home)
    const generationDirectory = join(registryLayout(home).generations, id)
    const manifestPath = join(home, 'profiles', 'web', 'package.json')
    const linkPath = join(home, 'profiles', 'web', 'node_modules', `${kind}-plugin`)
    return {
      home,
      generationDirectory,
      manifestPath,
      manifestBefore: await readFile(manifestPath, 'utf8'),
      linkPath,
      linkTarget: await readlink(linkPath)
    }
  }

  async function expectProjectionFailurePreservesProfile(
    fixture: Awaited<ReturnType<typeof projectedProfileForMetadataFailure>>,
    message: RegExp
  ): Promise<void> {
    await expect(projectGenerations(fixture.home)).rejects.toThrow(message)
    expect(await readFile(fixture.manifestPath, 'utf8')).toBe(fixture.manifestBefore)
    expect((await lstat(fixture.linkPath)).isSymbolicLink()).toBe(true)
    expect(await readlink(fixture.linkPath)).toBe(fixture.linkTarget)
  }

  it.each(['manifest', 'later-link'])('restores every old package and retains stale links after a %s failure', async phase => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    await fakeGeneration(home, 'a+1+x', 'plugin-a', '1.0.0')
    await fakeGeneration(home, 'stale+1+x', 'plugin-stale', '1.0.0')
    await writeDesired(home, ['a+1+x', 'stale+1+x'])
    await projectGenerations(home)
    const profile = join(home, 'profiles', 'web')
    const modules = join(profile, 'node_modules')
    const manifestPath = join(profile, 'package.json')
    const beforeManifest = await readFile(manifestPath, 'utf8')
    const oldLink = await readlink(join(modules, 'plugin-a'))
    const staleLink = await readlink(join(modules, 'plugin-stale'))
    const oldMarket = await readFile(join(modules, 'dshmarket', 'package.json'), 'utf8')
    await fakeGeneration(home, 'market+2+x', 'dshmarket', '2.0.0')
    await fakeGeneration(home, 'a+2+x', 'plugin-a', '2.0.0')
    await fakeGeneration(home, 'new+1+x', 'plugin-new', '1.0.0')
    await writeDesired(home, ['market+2+x', 'a+2+x', 'new+1+x'])
    if (phase === 'manifest') {
      generationMetaReadFault.renameDestination = manifestPath
      generationMetaReadFault.persistRenameFault = true
    } else generationMetaReadFault.symlinkDestination = join(modules, 'plugin-new')

    await expect(projectGenerations(home)).rejects.toThrow('simulated projection publication failure')
    generationMetaReadFault.persistRenameFault = false
    generationMetaReadFault.renameDestination = undefined
    expect(await readFile(manifestPath, 'utf8')).toBe(beforeManifest)
    expect((await lstat(join(modules, 'dshmarket'))).isDirectory()).toBe(true)
    expect(await readFile(join(modules, 'dshmarket', 'package.json'), 'utf8')).toBe(oldMarket)
    expect(await readlink(join(modules, 'plugin-a'))).toBe(oldLink)
    expect(await readlink(join(modules, 'plugin-stale'))).toBe(staleLink)
    await expect(lstat(join(modules, 'plugin-new'))).rejects.toMatchObject({ code: 'ENOENT' })

    // The authoritative pending selection survives failure and can be retried.
    await projectGenerations(home)
    expect((await lstat(join(modules, 'dshmarket'))).isSymbolicLink()).toBe(true)
    expect(JSON.parse(await readFile(join(modules, 'dshmarket', 'package.json'), 'utf8')).version).toBe('2.0.0')
    expect(JSON.parse(await readFile(join(modules, 'plugin-a', 'package.json'), 'utf8')).version).toBe('2.0.0')
    expect((await lstat(join(modules, 'plugin-new'))).isSymbolicLink()).toBe(true)
    await expect(lstat(join(modules, 'plugin-stale'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('publishes the profile manifest after a transient replace lock clears', async () => {
    const home = await freshHome()
    await ensureRegistryDirectories(home)
    await initProfile(home)
    await fakeGeneration(home, 'market+2+x', 'dshmarket', '2.0.0')
    await writeDesired(home, ['market+2+x'])
    const profile = join(home, 'profiles', 'web')
    const manifestPath = join(profile, 'package.json')
    generationMetaReadFault.renameDestination = manifestPath
    generationMetaReadFault.renameFailures = 2

    await projectGenerations(home)

    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    expect(manifest.dependencies.dshmarket).toBe('2.0.0')
    expect(generationMetaReadFault.renameFailures).toBe(0)
    const names = await readdir(profile)
    expect(names.filter(name => name.includes('.tmp'))).toEqual([])
  })

  it('preserves the existing projection when desired generation metadata is temporarily unreadable', async () => {
    const fixture = await projectedProfileForMetadataFailure('locked')
    generationMetaReadFault.matches = (path) =>
      path === join(fixture.generationDirectory, 'generation.json')

    await expectProjectionFailurePreservesProfile(fixture, /Generation metadata could not be read/u)
  })

  it('preserves the existing projection when generation metadata contains invalid JSON', async () => {
    const fixture = await projectedProfileForMetadataFailure('broken')
    await writeFile(join(fixture.generationDirectory, 'generation.json'), '{broken metadata\n', 'utf8')

    await expectProjectionFailurePreservesProfile(fixture, /Generation metadata is invalid JSON/u)
  })

  it('preserves the existing projection when generation metadata contains an unsafe package name', async () => {
    const fixture = await projectedProfileForMetadataFailure('unsafe')
    await writeFile(
      join(fixture.generationDirectory, 'generation.json'),
      JSON.stringify({ pluginName: '../../outside', version: '1.0.0' }),
      'utf8'
    )

    await expectProjectionFailurePreservesProfile(fixture, /safe npm package name/u)
  })

  it('preserves the existing projection when a desired generation loses its package root', async () => {
    const fixture = await projectedProfileForMetadataFailure('missing-root')
    await rm(
      join(fixture.generationDirectory, 'node_modules', 'missing-root-plugin'),
      { recursive: true, force: true }
    )

    await expectProjectionFailurePreservesProfile(
      fixture,
      /Enabled generation package root is missing or unreadable/u
    )
  })
})
