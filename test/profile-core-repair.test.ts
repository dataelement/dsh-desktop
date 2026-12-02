import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { repairProfileCorePackages } from '../src/main/profile/profile-core-repair'

const fault = vi.hoisted(() => ({ blockedPath: '' }))
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...fs,
    rm: async (path: Parameters<typeof fs.rm>[0], options: Parameters<typeof fs.rm>[1]) => {
      if (path === fault.blockedPath) throw Object.assign(new Error('entry is locked'), { code: 'EPERM' })
      return fs.rm(path, options)
    }
  }
})

const SCHEDULE = '@deepseek-ai/dsh-schedule'
const OLD = '0.2.0-rc.2'
const CURRENT = '0.2.2-rc.5'
const ORIGINAL_LOCK = Buffer.from('lockfileVersion: 9\r\n# preserve original selection\r\n')

async function manifest(directory: string, value: Record<string, unknown>): Promise<void> {
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify(value, null, 2) + '\n')
}

// Never follow fixture links into user-owned package trees.
async function snapshot(directory: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  for (const name of (await readdir(directory)).sort()) {
    const path = join(directory, name)
    const entry = await lstat(path)
    if (entry.isDirectory()) {
      for (const [child, text] of Object.entries(await snapshot(path))) result[name + '/' + child] = text
    } else if (entry.isFile()) {
      result[name] = (await readFile(path)).toString('base64')
    }
  }
  return result
}

describe('Profile core package repair', () => {
  let root: string
  let dshHome: string
  let desktop: string
  let web: string
  let bundledNodeModulesPath: string
  let originalManifest: Record<string, unknown>
  let originalWeb: Record<string, string>
  const note = vi.fn<(line: string) => void>()
  const options = () => ({ dshHome, bundledNodeModulesPath, profile: 'desktop', note })
  const installed = (name: string) => join(desktop, 'node_modules', name)

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-profile-core-repair-'))
    dshHome = join(root, 'home')
    desktop = join(dshHome, 'profiles', 'desktop')
    web = join(dshHome, 'profiles', 'web')
    bundledNodeModulesPath = join(root, 'bundled', 'node_modules')
    note.mockClear()
    fault.blockedPath = ''
    originalManifest = {
      name: 'desktop-profile', private: true,
      dependencies: { [SCHEDULE]: '^' + OLD, 'ordinary-plugin': '^1.3.0', '@deepseek-ai/not-bundled': '~1.0.0' },
      devDependencies: { '@deepseek-ai/dsh-dev': '*', typescript: '^5.0.0' },
      optionalDependencies: { '@deepseek-ai/dsh-optional': '~' + OLD, optional: '^1.0.0' },
      peerDependencies: { '@deepseek-ai/dsh-peer': 'latest', peer: '^2.0.0' },
      dsh: { profile: { bundles: ['ordinary-plugin'] } },
      custom: { keep: ['user', 'configuration'] }
    }
    await manifest(desktop, originalManifest)
    await writeFile(join(desktop, 'pnpm-lock.yaml'), ORIGINAL_LOCK)
    await writeFile(join(desktop, 'pnpm-workspace.yaml'), "packages:\n  - .\n  - 'packages/*'\n")
    await writeFile(join(desktop, '.npmrc'), 'registry=https://registry.npmjs.org/\n')
    await writeFile(join(desktop, 'cordis.yml'), 'user-setting: preserved\n')
    await mkdir(join(desktop, 'data'), { recursive: true })
    await writeFile(join(desktop, 'data', 'sessions.db'), Buffer.from([0, 255, 13, 10, 128]))
    await manifest(installed(SCHEDULE), { name: SCHEDULE, version: OLD })
    await manifest(installed('ordinary-plugin'), { name: 'ordinary-plugin', version: '1.3.0' })
    await writeFile(join(installed('ordinary-plugin'), 'user-data'), 'ordinary package remains\n')
    await writeFile(join(desktop, 'node_modules', '.original-marker'), 'original tree\n')
    for (const name of [SCHEDULE, '@deepseek-ai/dsh-dev', '@deepseek-ai/dsh-optional', '@deepseek-ai/dsh-peer', '@deepseek-ai/dsh-transitive']) {
      await manifest(join(bundledNodeModulesPath, name), { name, version: CURRENT })
    }
    await manifest(web, { name: 'web-profile', dependencies: { [SCHEDULE]: OLD } })
    await manifest(join(web, 'node_modules', SCHEDULE), { name: SCHEDULE, version: OLD })
    await writeFile(join(web, 'pnpm-lock.yaml'), 'web lock must remain untouched\n')
    originalWeb = await snapshot(web)
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('removes only mismatched bundled top-level official copies, aligns declared pins and preserves all other bytes', async () => {
    const transitive = '@deepseek-ai/dsh-transitive'
    await manifest(installed(transitive), { name: transitive, version: OLD })
    await manifest(installed('@deepseek-ai/not-bundled'), { name: '@deepseek-ai/not-bundled', version: OLD })
    await manifest(join(installed('ordinary-plugin'), 'node_modules', SCHEDULE), { name: SCHEDULE, version: OLD })
    const before = await snapshot(desktop)
    const bundledBefore = await snapshot(bundledNodeModulesPath)

    const removed = await repairProfileCorePackages(options())

    expect(removed.sort()).toEqual([SCHEDULE, transitive].sort())
    expect(existsSync(installed(SCHEDULE))).toBe(false)
    expect(existsSync(installed(transitive))).toBe(false)
    const next = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'))
    expect(next).toEqual({
      ...originalManifest,
      dependencies: { [SCHEDULE]: CURRENT, 'ordinary-plugin': '^1.3.0', '@deepseek-ai/not-bundled': '~1.0.0' }
    })
    const expected = { ...before }
    delete expected['package.json']
    for (const path of Object.keys(expected)) {
      if (path.startsWith('node_modules/' + SCHEDULE + '/') || path.startsWith('node_modules/' + transitive + '/')) delete expected[path]
    }
    const after = await snapshot(desktop)
    delete after['package.json']
    expect(after).toEqual(expected)
    expect(await readFile(join(desktop, 'pnpm-lock.yaml'))).toEqual(ORIGINAL_LOCK)
    expect(await snapshot(web)).toEqual(originalWeb)
    expect(await snapshot(bundledNodeModulesPath)).toEqual(bundledBefore)
    await expect(repairProfileCorePackages(options())).resolves.toEqual([])
  })

  it.each(['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const)('aligns an existing removed candidate registry declaration in %s to the exact bundled version', async field => {
    await manifest(desktop, { name: 'desktop-profile', [field]: { [SCHEDULE]: '^' + OLD } })
    await expect(repairProfileCorePackages(options())).resolves.toEqual([SCHEDULE])
    expect(JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'))).toEqual({
      name: 'desktop-profile', [field]: { [SCHEDULE]: CURRENT }
    })
    expect(await readFile(join(desktop, 'pnpm-lock.yaml'))).toEqual(ORIGINAL_LOCK)
  })

  it.each(['dependencies', 'optionalDependencies'] as const)('keeps a mismatched copy required by another top-level package in %s', async field => {
    await manifest(installed('ordinary-plugin'), { name: 'ordinary-plugin', version: '1.3.0', [field]: { [SCHEDULE]: '^' + OLD } })
    const before = await snapshot(installed(SCHEDULE))
    await expect(repairProfileCorePackages(options())).resolves.toEqual([])
    expect(await snapshot(installed(SCHEDULE))).toEqual(before)
    expect(await readFile(join(desktop, 'pnpm-lock.yaml'))).toEqual(ORIGINAL_LOCK)
  })

  it('checks scoped top-level dependents as well as unscoped packages', async () => {
    await manifest(installed('@vendor/plugin'), { name: '@vendor/plugin', version: '1.0.0', dependencies: { [SCHEDULE]: OLD } })
    await expect(repairProfileCorePackages(options())).resolves.toEqual([])
    expect(existsSync(installed(SCHEDULE))).toBe(true)
  })

  it.each(['peerDependencies', 'devDependencies'] as const)('does not treat another package\'s %s as a required runtime dependency', async field => {
    await manifest(installed('ordinary-plugin'), { name: 'ordinary-plugin', version: '1.3.0', [field]: { [SCHEDULE]: OLD } })
    await expect(repairProfileCorePackages(options())).resolves.toEqual([SCHEDULE])
    expect(existsSync(installed('ordinary-plugin'))).toBe(true)
  })

  it.each(['file:../schedule', 'link:../schedule', 'workspace:*', '../schedule', '/local/schedule', 'git+https://example.invalid/schedule.git', 'https://example.invalid/schedule.tgz'])('skips explicit source %s', async source => {
    await manifest(desktop, { ...originalManifest, dependencies: { [SCHEDULE]: source } })
    const before = await snapshot(installed(SCHEDULE))
    await expect(repairProfileCorePackages(options())).resolves.toEqual([])
    expect(await snapshot(installed(SCHEDULE))).toEqual(before)
    expect(JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8')).dependencies[SCHEDULE]).toBe(source)
    expect(await readFile(join(desktop, 'pnpm-lock.yaml'))).toEqual(ORIGINAL_LOCK)
  })

  it('skips an external package link while still removing an unrelated owned conflict', async () => {
    const external = join(root, 'user-owned-schedule')
    await rename(installed(SCHEDULE), external)
    await symlink(external, installed(SCHEDULE), process.platform === 'win32' ? 'junction' : 'dir')
    const before = await snapshot(external)
    const other = '@deepseek-ai/dsh-transitive'
    await manifest(installed(other), { name: other, version: OLD })
    await expect(repairProfileCorePackages(options())).resolves.toEqual([other])
    expect((await lstat(installed(SCHEDULE))).isSymbolicLink()).toBe(true)
    expect(await snapshot(external)).toEqual(before)
  })

  it('removes an internal pnpm package link without deleting its store contents', async () => {
    const store = join(desktop, 'node_modules', '.pnpm', 'schedule', 'node_modules', SCHEDULE)
    await mkdir(join(store, '..'), { recursive: true })
    await rename(installed(SCHEDULE), store)
    await symlink(store, installed(SCHEDULE), process.platform === 'win32' ? 'junction' : 'dir')
    const before = await snapshot(store)
    await expect(repairProfileCorePackages(options())).resolves.toEqual([SCHEDULE])
    expect(existsSync(installed(SCHEDULE))).toBe(false)
    expect(await snapshot(store)).toEqual(before)
  })

  it('leaves same-version and unbundled packages installed', async () => {
    await manifest(installed(SCHEDULE), { name: SCHEDULE, version: CURRENT })
    await manifest(installed('@deepseek-ai/not-bundled'), { name: '@deepseek-ai/not-bundled', version: OLD })
    const before = await snapshot(join(desktop, 'node_modules'))
    await expect(repairProfileCorePackages(options())).resolves.toEqual([])
    expect(await snapshot(join(desktop, 'node_modules'))).toEqual(before)
  })

  it.each(['node_modules root', 'official scope'] as const)('does nothing for a linked %s', async kind => {
    const linked = kind === 'node_modules root' ? join(desktop, 'node_modules') : join(desktop, 'node_modules', '@deepseek-ai')
    const external = join(root, 'external-tree')
    await rename(linked, external)
    await symlink(external, linked, process.platform === 'win32' ? 'junction' : 'dir')
    const before = await snapshot(desktop)
    const externalBefore = await snapshot(external)
    await expect(repairProfileCorePackages(options())).resolves.toEqual([])
    expect((await lstat(linked)).isSymbolicLink()).toBe(true)
    expect(await snapshot(desktop)).toEqual(before)
    expect(await snapshot(external)).toEqual(externalBefore)
  })

  it('retains candidates when a linked third-party scope makes dependency ownership uncertain', async () => {
    const external = join(root, 'user-owned-vendor-scope')
    await manifest(join(external, 'plugin'), {
      name: '@vendor/plugin', version: '1.0.0', dependencies: { [SCHEDULE]: OLD }
    })
    const linked = installed('@vendor')
    await symlink(external, linked, process.platform === 'win32' ? 'junction' : 'dir')
    const before = await snapshot(desktop)
    const externalBefore = await snapshot(external)

    await expect(repairProfileCorePackages(options())).resolves.toEqual([])

    expect(existsSync(installed(SCHEDULE))).toBe(true)
    expect((await lstat(linked)).isSymbolicLink()).toBe(true)
    expect(await snapshot(desktop)).toEqual(before)
    expect(await snapshot(external)).toEqual(externalBefore)
    expect(note).toHaveBeenCalledWith(expect.stringContaining('ownership'))
  })

  it('defers a locked package removal and permits a later retry without changing lock or user data', async () => {
    const before = await snapshot(installed(SCHEDULE))
    fault.blockedPath = installed(SCHEDULE)
    await expect(repairProfileCorePackages(options())).resolves.toEqual([])
    expect(await snapshot(installed(SCHEDULE))).toEqual(before)
    expect(await readFile(join(desktop, 'pnpm-lock.yaml'))).toEqual(ORIGINAL_LOCK)
    expect(await snapshot(web)).toEqual(originalWeb)
    expect(note).toHaveBeenCalledWith(expect.stringContaining('deferred'))
    fault.blockedPath = ''
    await expect(repairProfileCorePackages(options())).resolves.toEqual([SCHEDULE])
  })

  it.each(['invalid JSON', 'missing manifest', 'invalid dependencies'] as const)('retains candidates when another top-level package has %s', async kind => {
    const path = join(installed('ordinary-plugin'), 'package.json')
    if (kind === 'missing manifest') await rm(path)
    else if (kind === 'invalid JSON') await writeFile(path, '{')
    else await manifest(installed('ordinary-plugin'), { name: 'ordinary-plugin', dependencies: null })
    const before = await snapshot(desktop)
    await expect(repairProfileCorePackages(options())).resolves.toEqual([])
    expect(await snapshot(desktop)).toEqual(before)
  })

  it('does nothing when the Profile is absent', async () => {
    await expect(repairProfileCorePackages({ ...options(), profile: 'missing' })).resolves.toEqual([])
    expect(existsSync(join(dshHome, 'profiles', 'missing'))).toBe(false)
  })
})
