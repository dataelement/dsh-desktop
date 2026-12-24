import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse, stringify } from 'yaml'
import {
  isDisposableModuleDirectory,
  isThirdPartyPackageName,
  listInstalledProfilePlugins,
  profilePackageJsonPath,
  pruneMissingProfileBundles,
  pruneUnresolvableProfileBundles,
  uninstallPluginFromProfile
} from '../src/main/recovery/plugin-recovery'
import { identifyStartupRecovery } from '../src/main/shell/plugin-failure-identify'
import type { PluginStartupFailure } from '../src/shared/plugin-startup-failure'

describe('plugin-recovery', () => {
  const testDir = join(__dirname, '.temp-plugin-recovery-test')

  async function simulateDshPluginRemove(pluginName: string): Promise<boolean> {
    const profileDirectory = join(testDir, 'profiles', 'web')
    const manifestPath = join(profileDirectory, 'package.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    delete manifest.dependencies?.[pluginName]
    if (manifest.dsh?.profile?.bundles) {
      manifest.dsh.profile.bundles = manifest.dsh.profile.bundles.filter(
        (bundle: string) => bundle !== pluginName
      )
    }
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

    const lockfilePath = join(profileDirectory, 'pnpm-lock.yaml')
    const lockfile = parse(await readFile(lockfilePath, 'utf8'))
    delete lockfile.importers?.['.']?.dependencies?.[pluginName]
    await writeFile(lockfilePath, stringify(lockfile))
    await rm(join(profileDirectory, 'node_modules', pluginName), {
      recursive: true,
      force: true
    })
    return true
  }

  beforeEach(async () => {
    await mkdir(join(testDir, 'profiles', 'web'), { recursive: true })
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it('lists only configured third-party root bundles for Safe Mode', async () => {
    await writeFile(
      profilePackageJsonPath(testDir),
      JSON.stringify({
        dependencies: {
          '@deepseek-ai/dsh-base': '0.1.0',
          dshmarket: '1.9.0',
          'dsh-image-generation': '1.0.0',
          'plugin-a': '1.0.0',
          '@example/plugin-b': '2.0.0',
          'transitive-only': '3.0.0'
        },
        dsh: {
          profile: {
            bundles: [
              '@deepseek-ai/dsh-base',
              'dshmarket',
              'dsh-image-generation',
              'plugin-a',
              '@example/plugin-b'
            ]
          }
        }
      })
    )

    await expect(listInstalledProfilePlugins(testDir)).resolves.toEqual([
      'dshmarket',
      'dsh-image-generation',
      'plugin-a',
      '@example/plugin-b'
    ])
  })

  it('returns an empty Safe Mode list when the profile is unavailable', async () => {
    await expect(listInstalledProfilePlugins(join(testDir, 'missing'))).resolves.toEqual([])
  })

  it('lists a generation-linked bundle left behind by an interrupted uninstall', async () => {
    await writeFile(
      profilePackageJsonPath(testDir),
      JSON.stringify({
        dependencies: { '@deepseek-ai/dsh-base': '0.1.0' },
        dsh: {
          profile: {
            bundles: ['@deepseek-ai/dsh-base', '@example/stale-generation', 'plain-bundle-entry']
          }
        }
      })
    )
    const generationDirectory = join(
      testDir,
      'profiles',
      '.generations',
      'live',
      'example+stale-generation+1.0.0'
    )
    const generationPackage = join(
      generationDirectory,
      'node_modules',
      '@example',
      'stale-generation'
    )
    await mkdir(generationPackage, { recursive: true })
    await writeFile(
      join(generationDirectory, 'generation.json'),
      JSON.stringify({ pluginName: '@example/stale-generation' })
    )
    await writeFile(
      join(generationPackage, 'package.json'),
      JSON.stringify({ name: '@example/stale-generation' })
    )
    const profilePackage = join(
      testDir,
      'profiles',
      'web',
      'node_modules',
      '@example',
      'stale-generation'
    )
    await mkdir(join(profilePackage, '..'), { recursive: true })
    await symlink(
      generationPackage,
      profilePackage,
      process.platform === 'win32' ? 'junction' : 'dir'
    )

    await expect(listInstalledProfilePlugins(testDir)).resolves.toEqual([
      '@example/stale-generation'
    ])
  })

  it('lists the most recently installed profile plugin first', async () => {
    await writeFile(
      profilePackageJsonPath(testDir),
      JSON.stringify({
        dependencies: {
          'plugin-old': '1.0.0',
          'plugin-new': '2.0.0',
          'plugin-without-directory': '3.0.0'
        },
        dsh: {
          profile: {
            bundles: ['plugin-old', 'plugin-new', 'plugin-without-directory']
          }
        }
      })
    )
    const modulesDirectory = join(testDir, 'profiles', 'web', 'node_modules')
    const oldDirectory = join(modulesDirectory, 'plugin-old')
    const newDirectory = join(modulesDirectory, 'plugin-new')
    await mkdir(oldDirectory, { recursive: true })
    await mkdir(newDirectory, { recursive: true })
    const now = Date.now()
    await utimes(oldDirectory, new Date(now), new Date(now))
    await utimes(newDirectory, new Date(now + 60_000), new Date(now + 60_000))

    await expect(listInstalledProfilePlugins(testDir)).resolves.toEqual([
      'plugin-new',
      'plugin-old',
      'plugin-without-directory'
    ])
  })

  it('uninstalls specific offending plugin from package.json dependencies and bundles', async () => {
    const pkgPath = profilePackageJsonPath(testDir)
    const originalPkg = {
      name: 'dsh-profile-web',
      dependencies: {
        'dsh-better-sidebar': '^0.13.1',
        '@linxin666/dsh-web-ui-all': '^0.2.2',
        dshmarket: '1.9.0'
      },
      dsh: {
        profile: {
          bundles: [
            '@deepseek-ai/dsh-base',
            '@deepseek-ai/dsh-web-app',
            'dshmarket',
            'dsh-better-sidebar',
            '@linxin666/dsh-web-ui-all'
          ]
        }
      }
    }
    await writeFile(pkgPath, JSON.stringify(originalPkg, null, 2))
    await mkdir(join(testDir, 'profiles', 'web', 'node_modules', 'dsh-better-sidebar'), {
      recursive: true
    })
    await writeFile(
      join(testDir, 'profiles', 'web', 'pnpm-lock.yaml'),
      stringify({
        lockfileVersion: '9.0',
        importers: {
          '.': {
            dependencies: {
              'dsh-better-sidebar': { specifier: '^0.13.1', version: '0.13.1' },
              '@linxin666/dsh-web-ui-all': { specifier: '^0.2.2', version: '0.2.2' },
              dshmarket: { specifier: '1.9.0', version: '1.9.0' }
            }
          }
        }
      })
    )

    const success = await uninstallPluginFromProfile(
      testDir,
      'dsh-better-sidebar',
      simulateDshPluginRemove
    )
    expect(success).toBe(true)

    const updatedPkg = JSON.parse(await readFile(pkgPath, 'utf8'))
    expect(updatedPkg.dependencies).toEqual({
      '@linxin666/dsh-web-ui-all': '^0.2.2',
      dshmarket: '1.9.0'
    })
    expect(updatedPkg.dsh.profile.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      'dshmarket',
      '@linxin666/dsh-web-ui-all'
    ])
    const updatedLockfile = parse(
      await readFile(join(testDir, 'profiles', 'web', 'pnpm-lock.yaml'), 'utf8')
    )
    expect(updatedLockfile.importers['.'].dependencies).toEqual({
      '@linxin666/dsh-web-ui-all': { specifier: '^0.2.2', version: '0.2.2' },
      dshmarket: { specifier: '1.9.0', version: '1.9.0' }
    })
  })

  it('returns false when package.json does not exist', async () => {
    const success = await uninstallPluginFromProfile(join(testDir, 'nonexistent'), 'some-plugin')
    expect(success).toBe(false)
  })

  it('returns false when plugin is not in package.json', async () => {
    const pkgPath = profilePackageJsonPath(testDir)
    await writeFile(
      pkgPath,
      JSON.stringify({
        dependencies: {
          dshmarket: '1.9.0'
        },
        dsh: {
          profile: {
            bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dshmarket']
          }
        }
      })
    )

    const success = await uninstallPluginFromProfile(testDir, 'non-existent-plugin')
    expect(success).toBe(false)
  })

  it('does not report success when the lockfile still imports the removed plugin', async () => {
    const profileDirectory = join(testDir, 'profiles', 'web')
    const pkgPath = profilePackageJsonPath(testDir)
    await writeFile(
      pkgPath,
      JSON.stringify({
        dependencies: { 'stale-lock-plugin': '^1.0.0' },
        dsh: { profile: { bundles: ['stale-lock-plugin'] } }
      })
    )
    await writeFile(
      join(profileDirectory, 'pnpm-lock.yaml'),
      stringify({
        lockfileVersion: '9.0',
        importers: {
          '.': {
            dependencies: {
              'stale-lock-plugin': { specifier: '^1.0.0', version: '1.0.0' }
            }
          }
        }
      })
    )

    const success = await uninstallPluginFromProfile(
      testDir,
      'stale-lock-plugin',
      async (pluginName) => {
        const manifest = JSON.parse(await readFile(pkgPath, 'utf8'))
        delete manifest.dependencies[pluginName]
        manifest.dsh.profile.bundles = []
        await writeFile(pkgPath, JSON.stringify(manifest))
        return true
      }
    )

    expect(success).toBe(false)
  })

  it('never treats Harness core packages as uninstallable third-party packages', async () => {
    const pkgPath = profilePackageJsonPath(testDir)
    const manifest = {
      dependencies: {
        '@deepseek-ai/dsh-client-ui-directory-picker-native': '^0.1.0-rc.7',
        dshmarket: '1.15.0'
      },
      dsh: {
        profile: {
          bundles: [
            '@deepseek-ai/dsh-base',
            '@deepseek-ai/dsh-web-app',
            '@deepseek-ai/dsh-client-ui-directory-picker-native',
            'dshmarket'
          ]
        }
      }
    }
    await writeFile(pkgPath, JSON.stringify(manifest))

    expect(isThirdPartyPackageName('@deepseek-ai/dsh-client-ui-directory-picker-native')).toBe(false)
    expect(isThirdPartyPackageName('dshmarket')).toBe(true)
    expect(isThirdPartyPackageName('@linxin666/dsh-web-ui-all')).toBe(true)
    await expect(
      uninstallPluginFromProfile(testDir, '@deepseek-ai/dsh-client-ui-directory-picker-native')
    ).resolves.toBe(false)
    expect(JSON.parse(await readFile(pkgPath, 'utf8'))).toEqual(manifest)
  })

  // Use the production evidence path; source text or a slot literal alone is
  // no longer sufficient evidence for recommending a plugin be disabled.
  async function recovered(pluginFailures: PluginStartupFailure[]) {
    return identifyStartupRecovery({
      dshHome: testDir, profile: 'web', installed: await listInstalledProfilePlugins(testDir), pluginFailures
    })
  }

  async function select(names: string[]) {
    await writeFile(profilePackageJsonPath(testDir), JSON.stringify({
      dependencies: Object.fromEntries(names.map(name => [name, '1.0.0'])),
      dsh: { profile: { bundles: names } }
    }))
  }

  async function declare(name: string, patch: string, dependencies = {}) {
    const directory = join(testDir, 'profiles', 'web', 'node_modules', name)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({
      name, dependencies, dsh: { bundle: { patch: './cordis.patch.yml' } }
    }))
    await writeFile(join(directory, 'cordis.patch.yml'), patch)
    return directory
  }

  it('uses an inserted entry id only as a hint, not an id-only override', async () => {
    const name = '@deepseek-harness-tui/dsh-tui'
    await select([name, 'dshmarket'])
    await declare(name, '- id: storage\n  disabled: false\n')
    await expect(recovered([{ entryId: 'storage' }])).resolves.toEqual({ plugins: [], certain: false })
    await declare(name, '- insert:\n    - id: storage\n      name: storage-provider\n')
    await expect(recovered([{ entryId: 'storage' }])).resolves.toEqual({ plugins: [name], certain: false })
  })

  it('does not select the last of several bundles claiming the same loader id', async () => {
    const names = ['plugin-a', 'plugin-b']
    await select(names)
    for (const name of names) await declare(name, '- insert:\n    - id: shared-slot\n      name: shared-package\n')
    for (const evidence of [{ entryId: 'shared-slot' }, { packageName: 'shared-package' }]) {
      await expect(recovered([evidence])).resolves.toEqual({ plugins: [], certain: false })
    }
    await select(['plugin-a'])
    await expect(recovered([{ entryId: 'shared-slot' }])).resolves.toEqual({ plugins: ['plugin-a'], certain: false })
  })

  it('does not offer or remove a package that is not an active profile bundle', async () => {
    await writeFile(profilePackageJsonPath(testDir), JSON.stringify({
      dependencies: { 'partial-plugin': '^1.0.0' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } }
    }))
    await expect(recovered([{ owner: { packageName: 'partial-plugin' } }])).resolves.toEqual({ plugins: [], certain: false })
    await expect(uninstallPluginFromProfile(testDir, 'partial-plugin', async () => true)).resolves.toBe(false)
  })

  it('treats a scoped sub-module dependency as possible, not confirmed ownership', async () => {
    const root = '@linxin666/dsh-web-ui-all'
    const packageName = '@linxin666/dsh-client-ui-web-ui-settings'
    await select([root, '@openviking/dsh-memory-plugin', 'dshmarket'])
    await declare(root, '[]', { [packageName]: '0.2.2' })
    await expect(recovered([{ packageName }])).resolves.toEqual({ plugins: [root], certain: false })
  })

  it('requires explicit owner evidence to name multiple installed plugins together', async () => {
    const names = ['plugin-alpha', 'plugin-beta']
    await select([...names, 'plugin-gamma'])
    await expect(recovered(names.map(packageName => ({ packageName })))).resolves.toEqual({ plugins: [], certain: false })
    await expect(recovered(names.map(packageName => ({ owner: { packageName } })))).resolves.toEqual({ plugins: names, certain: true })
  })

  it.each([1, 2])('does not guess from source text of %i plugin(s) referring to a UI slot', async count => {
    const names = ['dsh-full-remote', 'other'].slice(0, count)
    await select(names)
    for (const name of names) {
      const directory = await declare(name, '[]')
      await writeFile(join(directory, 'client.js'), 'ctx.slot("conversation.hero.workspace.directoryFlow", component);')
    }
    await expect(recovered([{ message: 'slot conflict: conversation.hero.workspace.directoryFlow' }]))
      .resolves.toEqual({ plugins: [], certain: false })
  })

  it('does not offer every third-party package for an unrecognized failed module', async () => {
    await select(['plugin-a', 'plugin-b', 'dshmarket'])
    await expect(recovered([{ packageName: '@deepseek-ai/dsh-client-ui-directory-picker-native', required: false }]))
      .resolves.toEqual({ plugins: [], certain: false })
  })

  it('does not blame a third-party declaration for a required core failure', async () => {
    await select(['dsh-full-remote'])
    const packageName = '@deepseek-ai/dsh-client-ui-directory-picker-browse'
    await declare('dsh-full-remote', `- id: ui-directory-picker-browse\n  name: '${packageName}'\n`)
    await expect(recovered([{ packageName, required: true }])).resolves.toEqual({ plugins: [], certain: false })
    await expect(recovered([{ packageName, required: false }])).resolves.toEqual({ plugins: ['dsh-full-remote'], certain: false })
  })

  it('uses the remaining installed remote bundle after deselection, not stale files', async () => {
    const names = ['dsh-full-remote', '@xgone/dsh-remote']
    await select(names)
    const packageName = '@deepseek-ai/dsh-client-ui-directory-picker-browse'
    const failure = { packageName, required: false }
    for (const name of names) await declare(name, `- insert:\n    - id: picker\n      name: '${packageName}'\n`)
    await expect(recovered([failure])).resolves.toEqual({ plugins: [], certain: false })
    await select(['@xgone/dsh-remote'])
    await expect(recovered([failure])).resolves.toEqual({ plugins: ['@xgone/dsh-remote'], certain: false })
  })

  it('prunes missing third-party bundles and broken dependencies while preserving core and installed packages', async () => {
    const pkgPath = profilePackageJsonPath(testDir)
    const existingPluginDir = join(testDir, 'profiles', 'web', 'node_modules', 'dsh-existing-plugin')
    await mkdir(existingPluginDir, { recursive: true })
    await writeFile(join(existingPluginDir, 'package.json'), JSON.stringify({ name: 'dsh-existing-plugin' }))

    const lockfilePath = join(testDir, 'profiles', 'web', 'pnpm-lock.yaml')
    await writeFile(lockfilePath, 'lockfile-content')

    await writeFile(
      pkgPath,
      JSON.stringify({
        dependencies: {
          'dsh-existing-plugin': '^1.0.0',
          'dsh-full-remote': '^1.0.0'
        },
        dsh: {
          profile: {
            bundles: [
              '@deepseek-ai/dsh-base',
              '@deepseek-ai/dsh-web-app',
              'dshmarket',
              'dsh-existing-plugin',
              'dsh-full-remote'
            ]
          }
        }
      })
    )

    const modified = await pruneMissingProfileBundles(testDir)
    expect(modified).toBe(true)

    const updated = JSON.parse(await readFile(pkgPath, 'utf8'))
    expect(updated.dependencies).toEqual({
      'dsh-existing-plugin': '^1.0.0'
    })
    expect(updated.dsh.profile.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      'dsh-existing-plugin'
    ])
  })

  it('leaves clean profile manifests unmodified when pruning missing bundles', async () => {
    const market = join(testDir, 'profiles', 'web', 'node_modules', 'dshmarket')
    await mkdir(market, { recursive: true })
    await writeFile(join(market, 'package.json'), JSON.stringify({ name: 'dshmarket', version: '1.16.0' }))
    const pkgPath = profilePackageJsonPath(testDir)
    await writeFile(
      pkgPath,
      JSON.stringify({
        dependencies: {
          dshmarket: '1.16.0'
        },
        dsh: {
          profile: {
            bundles: [
              '@deepseek-ai/dsh-base',
              '@deepseek-ai/dsh-web-app',
              'dshmarket'
            ]
          }
        }
      })
    )

    const modified = await pruneMissingProfileBundles(testDir)
    expect(modified).toBe(false)
  })

  it('names the pruned bundles so the boot preflight retry can report them', async () => {
    const pkgPath = profilePackageJsonPath(testDir)
    await writeFile(
      pkgPath,
      JSON.stringify({
        dependencies: { dshmarket: '1.16.0', 'dsh-uninstalled': '^1.0.0' },
        dsh: {
          profile: {
            bundles: ['@deepseek-ai/dsh-base', 'dshmarket', 'dsh-uninstalled']
          }
        }
      })
    )

    expect(await pruneUnresolvableProfileBundles(testDir)).toEqual(['dshmarket', 'dsh-uninstalled'])
    const updated = JSON.parse(await readFile(pkgPath, 'utf8'))
    // Core bundles and host packages are never candidates, installed or not.
    expect(updated.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base'])
    expect(await pruneUnresolvableProfileBundles(testDir)).toEqual([])
  })

  it('sweeps pnpm staging and sidelined package directories before launch', () => {
    // Windows refuses to replace a directory something still holds open, so
    // the packaged pnpm runner moves the blocked package aside and lets pnpm
    // install over the freed name. Nothing holds either leftover before
    // Harness starts, which is when this sweep runs.
    expect(isDisposableModuleDirectory('argparse_tmp_19856_4')).toBe(true)
    expect(isDisposableModuleDirectory('argparse.dsh-old-1787317710932')).toBe(true)
    expect(isDisposableModuleDirectory('argparse')).toBe(false)
    expect(isDisposableModuleDirectory('js-yaml')).toBe(false)
  })
})


describe('uninstall clears what the patch layer said about the plugin', () => {
  const testDir = join(__dirname, '.temp-uninstall-patch-layer')
  const profile = join(testDir, 'profiles', 'web')

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it('drops the plugin’s rows and keeps the user’s own', async () => {
    // The residue this closes: rows aimed at a plugin outlive its uninstall and
    // keep routing services at a provider that no longer composes, which reads
    // as a slow start rather than a fault.
    await mkdir(join(profile, 'node_modules', 'dsh-doudizhu'), { recursive: true })
    await writeFile(
      join(profile, 'node_modules', 'dsh-doudizhu', 'package.json'),
      JSON.stringify({ name: 'dsh-doudizhu', dsh: { bundle: { patch: './cordis.patch.yml' } } })
    )
    await writeFile(
      join(profile, 'node_modules', 'dsh-doudizhu', 'cordis.patch.yml'),
      '- insert:\n    - id: doudizhu\n      name: dsh-doudizhu\n'
    )
    await writeFile(
      join(profile, 'package.json'),
      JSON.stringify({
        dependencies: { 'dsh-doudizhu': '^1.0.0' },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'dsh-doudizhu'] } }
      })
    )
    await writeFile(
      join(profile, 'cordis.patch.yml'),
      [
        '- id: doudizhu',
        '  config:',
        '    backend: sqlite',
        '- id: theme',
        '  config:',
        '    accent: violet',
        ''
      ].join('\n')
    )

    const success = await uninstallPluginFromProfile(testDir, 'dsh-doudizhu', async () => {
      const manifest = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'))
      delete manifest.dependencies['dsh-doudizhu']
      manifest.dsh.profile.bundles = ['@deepseek-ai/dsh-base']
      await writeFile(join(profile, 'package.json'), JSON.stringify(manifest))
      await rm(join(profile, 'node_modules', 'dsh-doudizhu'), { recursive: true, force: true })
      return true
    })

    expect(success).toBe(true)
    const layer = await readFile(join(profile, 'cordis.patch.yml'), 'utf8')
    expect(layer).not.toContain('doudizhu')
    expect(layer).not.toContain('sqlite')
    expect(layer).toContain('accent: violet')
  })
})
