import { lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as atomicWrite from '@deepseek-ai/dsh-atomic-write'
import { cleanProfiles, inspectProfiles, prepareProfileWithLease, repairProfilesIncrementally } from '../src/main/profile/profile-maintenance'
import { PROFILE_REPAIR_PENDING_FILENAME, PROFILE_USE_FILENAME } from '../src/shared/profile-use'
import { SAFE_MODE_PROFILE } from '../src/shared/safe-mode-profile'

vi.mock('@deepseek-ai/dsh-atomic-write', { spy: true })

const CORE = '@deepseek-ai/dsh-schedule'
const OLD = '0.2.0-rc.2'
const CURRENT = '0.2.2-rc.5'
const ORIGINAL_LOCK = 'lockfileVersion: 9\r\n# retain incremental selections\r\n'

async function manifest(directory: string, value: unknown): Promise<void> {
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify(value, null, 2) + '\n')
}

// Include empty directories and link identities without following user-owned targets.
async function snapshot(directory: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  for (const name of (await readdir(directory)).sort()) {
    const path = join(directory, name)
    const entry = await lstat(path)
    if (entry.isSymbolicLink()) result[name] = 'link:' + await readlink(path)
    else if (entry.isDirectory()) {
      result[name + '/'] = 'directory'
      for (const [child, value] of Object.entries(await snapshot(path))) result[name + '/' + child] = value
    } else result[name] = (await readFile(path)).toString('base64')
  }
  return result
}

describe('Profile maintenance', () => {
  let root: string
  let dshHome: string
  let profiles: string
  let bundledNodeModulesPath: string
  const note = vi.fn<(line: string) => void>()
  const directory = (name: string) => join(profiles, name)
  const installed = (name: string, pkg = CORE) => join(directory(name), 'node_modules', pkg)
  const options = () => ({ dshHome, bundledNodeModulesPath, note })

  async function profile(name: string, missing = false): Promise<void> {
    await manifest(directory(name), {
      name: name + '-profile', private: true,
      dsh: { profile: { bundles: ['ordinary-plugin'] } },
      dependencies: { [CORE]: '^' + OLD, 'ordinary-plugin': '^1.0.0', ...(missing ? { 'missing-plugin': '1.0.0' } : {}) },
      custom: { keep: ['user configuration'] }
    })
    await manifest(installed(name), { name: CORE, version: OLD })
    await manifest(installed(name, 'ordinary-plugin'), { name: 'ordinary-plugin', version: '1.0.0' })
    await writeFile(join(directory(name), 'pnpm-lock.yaml'), ORIGINAL_LOCK)
    await writeFile(join(directory(name), 'node_modules', '.keep'), 'existing dependency tree\n')
    await mkdir(join(directory(name), 'data'))
    await writeFile(join(directory(name), 'data', 'sessions.db'), Buffer.from([0, 255, 13, 10]))
    await writeFile(join(directory(name), 'cordis.yml'), 'user-setting: retained\n')
  }

  async function completeInstall(name: string): Promise<{ ok: boolean }> {
    await manifest(installed(name), { name: CORE, version: CURRENT })
    await writeFile(join(directory(name), 'pnpm-lock.yaml'), '# generated for ' + name + '\n')
    return { ok: true }
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-profile-maintenance-'))
    dshHome = join(root, 'home')
    profiles = join(dshHome, 'profiles')
    bundledNodeModulesPath = join(root, 'bundled', 'node_modules')
    await manifest(join(bundledNodeModulesPath, CORE), { name: CORE, version: CURRENT })
    note.mockClear()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  })

  async function mixedProfiles(): Promise<void> {
    for (const name of ['Enterprise_CUSTOM', 'Enterprise Custom', 'custom-team', 'desktop', 'web', SAFE_MODE_PROFILE, 'node_modules', '.generations']) await profile(name)
    await manifest(directory('invalid'), { dsh: { profile: { bundles: 'invalid' } } })
    const external = join(root, 'external')
    await manifest(external, { dsh: { profile: { bundles: [] } } })
    await symlink(external, directory('linked'), process.platform === 'win32' ? 'junction' : 'dir')
    await mkdir(join(dshHome, 'store'))
    await writeFile(join(dshHome, 'store', 'keep'), 'shared package store\n')
  }

  it.each([
    { existing: true, marker: PROFILE_REPAIR_PENDING_FILENAME },
    { existing: false, marker: PROFILE_REPAIR_PENDING_FILENAME },
    { existing: true, marker: PROFILE_USE_FILENAME + '.lock' },
    { existing: false, marker: PROFILE_USE_FILENAME + '.lock' }
  ])('refuses generation preparation with $marker when existing=$existing', async ({ existing, marker }) => {
    if (existing) await profile('desktop')
    else await mkdir(directory('desktop'), { recursive: true })
    await writeFile(join(directory('desktop'), marker), marker === PROFILE_REPAIR_PENDING_FILENAME ? '{}' : String(process.pid) + '\n')
    const before = await snapshot(root)
    const prepare = vi.fn(async () => { await manifest(directory('desktop'), { dsh: { profile: { bundles: [] } } }) })
    await expect(prepareProfileWithLease(options(), 'desktop', prepare)).rejects.toThrow()
    expect(prepare).not.toHaveBeenCalled()
    expect(await snapshot(root)).toEqual(before)
  })

  it.each([false, true])('prepares a profile under its live lease when an owned manifest exists=%s', async existing => {
    if (existing) await profile('desktop')
    else await expect(lstat(directory('desktop'))).rejects.toMatchObject({ code: 'ENOENT' })
    const lease = join(directory('desktop'), PROFILE_USE_FILENAME)
    const prepare = vi.fn(async () => {
      expect(await readFile(lease + '.lock', 'utf8')).toBe(String(process.pid) + '\n')
      let competingPreparation = false
      await expect(atomicWrite.withFileLock(lease, async () => { competingPreparation = true }, { waitMs: 0 })).rejects.toThrow('timed out')
      expect(competingPreparation).toBe(false)
      if (!existing) await manifest(directory('desktop'), { dsh: { profile: { bundles: [] } } })
      await writeFile(join(directory('desktop'), 'generation-projected'), 'prepared')
      return 'prepared:desktop'
    })
    expect(await prepareProfileWithLease(options(), 'desktop', prepare)).toBe('prepared:desktop')
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(JSON.parse(await readFile(join(directory('desktop'), 'package.json'), 'utf8'))).toMatchObject({ dsh: { profile: { bundles: expect.any(Array) } } })
    expect(await readFile(join(directory('desktop'), 'generation-projected'), 'utf8')).toBe('prepared')
    await expect(lstat(lease + '.lock')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('inspects missing dependencies and conflict plans without changing any files or links', async () => {
    await mixedProfiles()
    await profile('missing', true)
    const before = await snapshot(root)
    const lock = vi.mocked(atomicWrite.withFileLock)
    lock.mockClear()
    const reports = await inspectProfiles(options())
    expect(lock).not.toHaveBeenCalled()
    for (const name of ['Enterprise_CUSTOM', 'Enterprise Custom', 'custom-team', 'desktop', 'web']) {
      expect(reports.find(report => report.name === name)).toMatchObject({
        status: 'needs-repair', missingDependencies: [], conflicts: [{
          packageName: CORE, installedVersion: OLD, bundledVersion: CURRENT, action: 'remove', reason: 'stale-bundled-entry'
        }]
      })
    }
    expect(reports.find(report => report.name === 'missing')).toMatchObject({ status: 'needs-repair', missingDependencies: ['missing-plugin'] })
    expect(reports.find(report => report.name === 'invalid')).toMatchObject({ status: 'invalid' })
    expect(reports.find(report => report.name === 'linked')).toMatchObject({ status: 'skipped', kind: 'linked' })
    expect(reports.find(report => report.name === SAFE_MODE_PROFILE)).toMatchObject({ status: 'skipped', kind: 'safe-mode' })
    expect(reports.map(report => report.name)).not.toContain('node_modules')
    expect(reports.map(report => report.name)).not.toContain('.generations')
    expect(await snapshot(root)).toEqual(before)
  })

  it('cleans conflicts from every ordinary profile and preserves safe mode, shared packages, generations and store', async () => {
    await mixedProfiles()
    const protectedNames = [SAFE_MODE_PROFILE, 'node_modules', '.generations', 'invalid', 'linked']
    const protectedBefore = await Promise.all(protectedNames.map(name => snapshot(directory(name))))
    const storeBefore = await snapshot(join(dshHome, 'store'))
    const results = await cleanProfiles(options())
    for (const name of ['Enterprise_CUSTOM', 'Enterprise Custom', 'custom-team', 'desktop', 'web']) {
      expect(results.find(result => result.name === name)).toMatchObject({ status: 'cleaned', removed: [CORE] })
      await expect(lstat(installed(name))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(await readFile(join(directory(name), 'pnpm-lock.yaml'), 'utf8')).toBe(ORIGINAL_LOCK)
      expect(await readFile(join(directory(name), 'node_modules', '.keep'), 'utf8')).toBe('existing dependency tree\n')
      expect(await readFile(join(directory(name), 'data', 'sessions.db'))).toEqual(Buffer.from([0, 255, 13, 10]))
    }
    expect(await Promise.all(protectedNames.map(name => snapshot(directory(name))))).toEqual(protectedBefore)
    expect(await snapshot(join(dshHome, 'store'))).toEqual(storeBefore)
    expect((await lstat(directory('linked'))).isSymbolicLink()).toBe(true)
  })

  it('skips a live Host lease and active profiles while cleaning other profiles', async () => {
    for (const name of ['busy', 'desktop', 'web']) await profile(name)
    await writeFile(join(directory('busy'), PROFILE_USE_FILENAME + '.lock'), String(process.pid) + '\n')
    const busyBefore = await snapshot(directory('busy'))
    const activeBefore = await snapshot(directory('desktop'))
    const settings = { ...options(), activeProfiles: ['desktop'] }
    const reports = await inspectProfiles(settings)
    expect(reports.find(report => report.name === 'busy')?.status).toBe('busy')
    expect(reports.find(report => report.name === 'desktop')?.status).toBe('busy')
    const results = await cleanProfiles(settings)
    expect(results.find(result => result.name === 'busy')?.status).toBe('skipped')
    expect(results.find(result => result.name === 'desktop')?.status).toBe('skipped')
    expect(results.find(result => result.name === 'web')).toMatchObject({ status: 'cleaned', removed: [CORE] })
    expect(await snapshot(directory('busy'))).toEqual(busyBefore)
    expect(await snapshot(directory('desktop'))).toEqual(activeBefore)
  })

  it('isolates a filesystem cleanup failure and continues with the next profile', async () => {
    await profile('a-broken')
    await profile('z-working')
    // Reading a directory as package metadata fails on supported Desktop platforms.
    await rm(join(installed('a-broken'), 'package.json'))
    await mkdir(join(installed('a-broken'), 'package.json'))
    const before = await snapshot(directory('a-broken'))
    const results = await cleanProfiles(options())
    expect(results.find(result => result.name === 'a-broken')).toMatchObject({ status: 'skipped', removed: [], detail: expect.any(String) })
    expect(results.find(result => result.name === 'z-working')).toMatchObject({ status: 'cleaned', removed: [CORE] })
    expect(await snapshot(directory('a-broken'))).toEqual(before)
  })

  it('repairs exact selected profiles sequentially, retains the old tree and lock until install, then projects each profile', async () => {
    for (const name of ['Enterprise_CUSTOM', 'desktop', 'web']) await profile(name)
    const untouched = await snapshot(directory('desktop'))
    const events: string[] = []
    let installing = false
    const results = await repairProfilesIncrementally({
      ...options(), selection: ['web', 'Enterprise_CUSTOM', 'web'],
      install: async name => {
        expect(installing).toBe(false)
        installing = true
        events.push('install:' + name)
        expect(await readFile(join(directory(name), 'pnpm-lock.yaml'), 'utf8')).toBe(ORIGINAL_LOCK)
        expect(JSON.parse(await readFile(join(installed(name), 'package.json'), 'utf8'))).toMatchObject({ version: OLD })
        expect(await readFile(join(directory(name), 'node_modules', '.keep'), 'utf8')).toBe('existing dependency tree\n')
        expect(JSON.parse(await readFile(join(directory(name), 'package.json'), 'utf8'))).toMatchObject({
          dependencies: { [CORE]: CURRENT, 'ordinary-plugin': '^1.0.0' }, custom: { keep: ['user configuration'] }
        })
        const result = await completeInstall(name)
        installing = false
        events.push('installed:' + name)
        return result
      },
      project: async name => {
        expect(installing).toBe(false)
        events.push('project:' + name)
        expect(await readFile(join(directory(name), 'pnpm-lock.yaml'), 'utf8')).toBe('# generated for ' + name + '\n')
      }
    })
    expect(events).toEqual(['install:web', 'installed:web', 'project:web', 'install:Enterprise_CUSTOM', 'installed:Enterprise_CUSTOM', 'project:Enterprise_CUSTOM'])
    expect(results).toEqual(['web', 'Enterprise_CUSTOM'].map(name => ({ name, status: 'repaired', removed: [] })))
    expect(await snapshot(directory('desktop'))).toEqual(untouched)
    for (const name of ['web', 'Enterprise_CUSTOM']) {
      expect(await readFile(join(directory(name), 'node_modules', '.keep'), 'utf8')).toBe('existing dependency tree\n')
      expect(await readFile(join(directory(name), 'pnpm-lock.yaml'), 'utf8')).toBe('# generated for ' + name + '\n')
      await expect(lstat(join(directory(name), PROFILE_USE_FILENAME + '.lock'))).rejects.toMatchObject({ code: 'ENOENT' })
    }
  })

  it('rejects invalid selections as failed results without calling callbacks or modifying profiles', async () => {
    await mixedProfiles()
    const before = await snapshot(root)
    const install = vi.fn(async () => ({ ok: true }))
    const project = vi.fn(async () => {})
    const names = ['../desktop', 'absent', 'invalid', 'linked', SAFE_MODE_PROFILE, 'node_modules', '.generations']
    const results = await repairProfilesIncrementally({ ...options(), selection: names, install, project })
    expect(results.map(result => ({ name: result.name, status: result.status }))).toEqual(names.map(name => ({ name, status: 'failed' })))
    expect(install).not.toHaveBeenCalled()
    expect(project).not.toHaveBeenCalled()
    expect(await snapshot(root)).toEqual(before)
  })

  it('refuses an owned normal profile with a linked dependency root before invoking installation', async () => {
    await profile('desktop')
    const external = join(root, 'external-dependencies')
    await manifest(join(external, CORE), { name: CORE, version: OLD })
    await manifest(join(external, 'ordinary-plugin'), { name: 'ordinary-plugin', version: '1.0.0' })
    await writeFile(join(external, 'keep'), 'outside the profile')
    const modules = join(directory('desktop'), 'node_modules')
    await rm(modules, { recursive: true })
    await symlink(external, modules, process.platform === 'win32' ? 'junction' : 'dir')
    const before = await snapshot(root)
    const install = vi.fn(async () => ({ ok: true }))
    const project = vi.fn(async () => {})
    const results = await repairProfilesIncrementally({ ...options(), selection: ['desktop'], install, project })
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ name: 'desktop', removed: [], detail: expect.any(String) })
    expect(results[0]?.status).not.toBe('repaired')
    expect(install).not.toHaveBeenCalled()
    expect(project).not.toHaveBeenCalled()
    expect((await lstat(modules)).isSymbolicLink()).toBe(true)
    expect(await snapshot(root)).toEqual(before)
  })

  it('excludes busy and active profiles from repair callbacks while repairing another profile', async () => {
    for (const name of ['busy', 'desktop', 'web']) await profile(name)
    await writeFile(join(directory('busy'), PROFILE_USE_FILENAME + '.lock'), String(process.pid) + '\n')
    const before = await snapshot(directory('busy'))
    const activeBefore = await snapshot(directory('desktop'))
    const install = vi.fn(completeInstall)
    const project = vi.fn(async (_name: string) => {})
    const results = await repairProfilesIncrementally({ ...options(), activeProfiles: ['desktop'], selection: 'all', install, project })
    expect(install.mock.calls).toEqual([['web']])
    expect(project.mock.calls).toEqual([['web']])
    expect(results.find(result => result.name === 'web')?.status).toBe('repaired')
    expect(results.filter(result => result.name !== 'web').every(result => result.status !== 'repaired')).toBe(true)
    expect(await snapshot(directory('busy'))).toEqual(before)
    expect(await snapshot(directory('desktop'))).toEqual(activeBefore)
  })

  it('isolates installer failure without deleting the old tree or lock and repairs the next profile', async () => {
    for (const name of ['a-failing', 'z-working']) await profile(name)
    const treeBefore = await snapshot(join(directory('a-failing'), 'node_modules'))
    const project = vi.fn(async (_name: string) => {})
    const install = vi.fn(async (name: string) => {
      expect((await lstat(join(directory(name), PROFILE_REPAIR_PENDING_FILENAME))).isFile()).toBe(true)
      return name === 'a-failing' ? { ok: false, mayStillBeRunning: false, detail: 'registry unavailable' } : completeInstall(name)
    })
    const results = await repairProfilesIncrementally({ ...options(), selection: 'all', install, project })
    expect(results).toEqual([
      { name: 'a-failing', status: 'failed', removed: [], detail: 'registry unavailable' },
      { name: 'z-working', status: 'repaired', removed: [] }
    ])
    expect(install.mock.calls).toEqual([['a-failing'], ['z-working']])
    expect(project.mock.calls).toEqual([['z-working']])
    expect(await snapshot(join(directory('a-failing'), 'node_modules'))).toEqual(treeBefore)
    expect(await readFile(join(directory('a-failing'), 'pnpm-lock.yaml'), 'utf8')).toBe(ORIGINAL_LOCK)
    for (const name of ['a-failing', 'z-working']) {
      await expect(lstat(join(directory(name), PROFILE_REPAIR_PENDING_FILENAME))).rejects.toMatchObject({ code: 'ENOENT' })
    }
  })

  it('retains pre-spawn intent when the installer throws and stops subsequent profiles', async () => {
    for (const name of ['a-unknown', 'z-working']) await profile(name)
    const treeBefore = await snapshot(join(directory('a-unknown'), 'node_modules'))
    const nextBefore = await snapshot(directory('z-working'))
    let intent = ''
    const install = vi.fn(async (name: string): Promise<{ ok: boolean }> => {
      intent = await readFile(join(directory(name), PROFILE_REPAIR_PENDING_FILENAME), 'utf8')
      expect(JSON.parse(intent)).toMatchObject({ at: expect.any(String), detail: expect.any(String) })
      throw new Error('installer connection lost')
    })
    const project = vi.fn(async (_name: string) => {})
    const results = await repairProfilesIncrementally({ ...options(), selection: 'all', install, project })
    expect(results).toEqual([
      { name: 'a-unknown', status: 'failed', removed: [], detail: 'installer connection lost' },
      { name: 'z-working', status: 'skipped', removed: [], detail: expect.any(String) }
    ])
    expect(install.mock.calls).toEqual([['a-unknown']])
    expect(project).not.toHaveBeenCalled()
    expect(await readFile(join(directory('a-unknown'), PROFILE_REPAIR_PENDING_FILENAME), 'utf8')).toBe(intent)
    expect(await snapshot(join(directory('a-unknown'), 'node_modules'))).toEqual(treeBefore)
    expect(await readFile(join(directory('a-unknown'), 'pnpm-lock.yaml'), 'utf8')).toBe(ORIGINAL_LOCK)
    expect(await snapshot(directory('z-working'))).toEqual(nextBefore)
    expect((await inspectProfiles(options())).find(report => report.name === 'a-unknown')?.status).toBe('busy')
  })

  it.each(['npm:replacement-schedule@1.0.0', 'C:\\plugins\\schedule'])('preserves explicit non-registry official pin %s before and after installation', async spec => {
    await profile('desktop')
    const path = join(directory('desktop'), 'package.json')
    const original = JSON.parse(await readFile(path, 'utf8'))
    original.dependencies[CORE] = spec
    await writeFile(path, JSON.stringify(original))
    const results = await repairProfilesIncrementally({
      ...options(), selection: ['desktop'],
      install: async name => {
        expect(JSON.parse(await readFile(path, 'utf8')).dependencies[CORE]).toBe(spec)
        expect((await lstat(join(directory(name), PROFILE_REPAIR_PENDING_FILENAME))).isFile()).toBe(true)
        return completeInstall(name)
      },
      project: async () => {}
    })
    expect(results).toEqual([{ name: 'desktop', status: 'repaired', removed: [] }])
    expect(JSON.parse(await readFile(path, 'utf8')).dependencies[CORE]).toBe(spec)
    await expect(lstat(join(directory('desktop'), PROFILE_REPAIR_PENDING_FILENAME))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('quarantines unknown installer completion, stops the batch and refuses later maintenance of that profile', async () => {
    for (const name of ['a-pending', 'z-working']) await profile(name)
    const originalTree = await snapshot(join(directory('a-pending'), 'node_modules'))
    const nextBefore = await snapshot(directory('z-working'))
    const install = vi.fn(async (_name: string) => ({ ok: false, mayStillBeRunning: true, detail: 'installer exit not confirmed' }))
    const project = vi.fn(async (_name: string) => {})
    const results = await repairProfilesIncrementally({ ...options(), selection: 'all', install, project })
    expect(results).toEqual([
      { name: 'a-pending', status: 'failed', removed: [], detail: expect.stringContaining('installer exit not confirmed') },
      { name: 'z-working', status: 'skipped', removed: [], detail: expect.any(String) }
    ])
    expect(install.mock.calls).toEqual([['a-pending']])
    expect(project).not.toHaveBeenCalled()
    expect((await lstat(join(directory('a-pending'), PROFILE_REPAIR_PENDING_FILENAME))).isFile()).toBe(true)
    expect(await snapshot(join(directory('a-pending'), 'node_modules'))).toEqual(originalTree)
    expect(await readFile(join(directory('a-pending'), 'pnpm-lock.yaml'), 'utf8')).toBe(ORIGINAL_LOCK)
    expect(await snapshot(directory('z-working'))).toEqual(nextBefore)
    const pendingBefore = await snapshot(directory('a-pending'))
    const reports = await inspectProfiles(options())
    expect(reports.find(report => report.name === 'a-pending')).toMatchObject({ status: 'busy' })
    expect(await snapshot(directory('a-pending'))).toEqual(pendingBefore)
    const cleaned = await cleanProfiles(options())
    expect(cleaned.find(result => result.name === 'a-pending')?.status).toBe('skipped')
    expect(await snapshot(directory('a-pending'))).toEqual(pendingBefore)
    install.mockClear()
    const retried = await repairProfilesIncrementally({ ...options(), selection: ['a-pending'], install, project })
    expect(retried[0]?.status).not.toBe('repaired')
    expect(install).not.toHaveBeenCalled()
    expect(await snapshot(directory('a-pending'))).toEqual(pendingBefore)
  })

  it('skips a live package-manager lock without altering it and continues the other profile', async () => {
    await profile('a-busy')
    await profile('z-working')
    await writeFile(join(directory('a-busy'), 'package.json.lock'), String(process.pid) + '\n')
    const before = await snapshot(directory('a-busy'))
    expect((await inspectProfiles(options())).find(report => report.name === 'a-busy')?.status).toBe('busy')
    expect((await cleanProfiles(options())).find(result => result.name === 'a-busy')?.status).toBe('skipped')
    const install = vi.fn(completeInstall)
    await repairProfilesIncrementally({ ...options(), selection: 'all', install, project: async () => {} })
    expect(install.mock.calls).toEqual([['z-working']])
    expect(await snapshot(directory('a-busy'))).toEqual(before)
  })

  it.each(['file:../local', 'link:../local', 'workspace:*', 'portal:../local', 'patch:package@1.0.0#./fix.patch'])('preserves explicit local core source %s during incremental repair', async spec => {
    await profile('desktop')
    const path = join(directory('desktop'), 'package.json')
    const original = JSON.parse(await readFile(path, 'utf8'))
    original.dependencies[CORE] = spec
    await writeFile(path, JSON.stringify(original, null, 2) + '\n')
    const results = await repairProfilesIncrementally({
      ...options(), selection: ['desktop'],
      install: async name => {
        expect(name).toBe('desktop')
        expect(JSON.parse(await readFile(path, 'utf8')).dependencies[CORE]).toBe(spec)
        return { ok: true }
      },
      project: async () => {}
    })
    expect(results).toEqual([{ name: 'desktop', status: 'repaired', removed: [] }])
    expect(JSON.parse(await readFile(path, 'utf8')).dependencies[CORE]).toBe(spec)
    expect(JSON.parse(await readFile(join(installed('desktop'), 'package.json'), 'utf8')).version).toBe(OLD)
  })

  it('fails a successful no-op install that leaves the old official core version installed', async () => {
    await profile('desktop')
    const install = vi.fn(async () => ({ ok: true }))
    const results = await repairProfilesIncrementally({ ...options(), selection: ['desktop'], install, project: async () => {} })
    expect(results).toEqual([{ name: 'desktop', status: 'failed', removed: [], detail: expect.stringContaining(CORE) }])
    expect(install).toHaveBeenCalledTimes(1)
    expect(await readFile(join(directory('desktop'), 'node_modules', '.keep'), 'utf8')).toBe('existing dependency tree\n')
    expect(await readFile(join(directory('desktop'), 'pnpm-lock.yaml'), 'utf8')).toBe(ORIGINAL_LOCK)
  })

  it.each(['{ invalid JSON', '{}', '{"name":"wrong-package","version":"1.0.0"}', '{"name":"ordinary-plugin"}'])('reports invalid installed metadata as missing and fails repair: %s', async metadata => {
    await profile('desktop')
    const path = join(installed('desktop', 'ordinary-plugin'), 'package.json')
    await writeFile(path, metadata)
    const before = await snapshot(root)
    expect((await inspectProfiles(options())).find(report => report.name === 'desktop')).toMatchObject({
      status: 'needs-repair', missingDependencies: ['ordinary-plugin']
    })
    expect(await snapshot(root)).toEqual(before)
    const results = await repairProfilesIncrementally({ ...options(), selection: ['desktop'], install: completeInstall, project: async () => {} })
    expect(results).toEqual([{ name: 'desktop', status: 'failed', removed: [], detail: expect.stringContaining('ordinary-plugin') }])
    expect(await readFile(path, 'utf8')).toBe(metadata)
    expect(await readFile(join(directory('desktop'), 'node_modules', '.keep'), 'utf8')).toBe('existing dependency tree\n')
  })

  it('validates linked package metadata and preserves the external target when its metadata becomes invalid', async () => {
    await profile('desktop')
    const external = join(root, 'local-plugin')
    await manifest(external, { name: 'ordinary-plugin', version: '1.0.0' })
    const link = installed('desktop', 'ordinary-plugin')
    await rm(link, { recursive: true })
    await symlink(external, link, process.platform === 'win32' ? 'junction' : 'dir')
    expect((await inspectProfiles(options())).find(report => report.name === 'desktop')?.missingDependencies).toEqual([])
    await writeFile(join(external, 'package.json'), '{ malformed linked metadata')
    const externalBefore = await snapshot(external)
    expect((await inspectProfiles(options())).find(report => report.name === 'desktop')?.missingDependencies).toEqual(['ordinary-plugin'])
    const results = await repairProfilesIncrementally({ ...options(), selection: ['desktop'], install: completeInstall, project: async () => {} })
    expect(results[0]).toMatchObject({ status: 'failed', detail: expect.stringContaining('ordinary-plugin') })
    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    expect(await snapshot(external)).toEqual(externalBefore)
  })

  it('accepts installed npm alias identity while validating the alias package metadata', async () => {
    await profile('desktop')
    const path = join(directory('desktop'), 'package.json')
    const original = JSON.parse(await readFile(path, 'utf8'))
    original.dependencies['ordinary-plugin'] = 'npm:actual-plugin@1.0.0'
    await writeFile(path, JSON.stringify(original))
    await manifest(installed('desktop', 'ordinary-plugin'), { name: 'actual-plugin', version: '1.0.0' })
    expect((await inspectProfiles(options())).find(report => report.name === 'desktop')?.missingDependencies).toEqual([])
    const results = await repairProfilesIncrementally({ ...options(), selection: ['desktop'], install: completeInstall, project: async () => {} })
    expect(results).toEqual([{ name: 'desktop', status: 'repaired', removed: [] }])
  })

  it('fails postvalidation when install reports success but a required dependency remains missing', async () => {
    await profile('desktop', true)
    const project = vi.fn(async (_name: string) => {})
    const install = vi.fn(completeInstall)
    const results = await repairProfilesIncrementally({ ...options(), selection: ['desktop'], install, project })
    expect(results).toEqual([{ name: 'desktop', status: 'failed', removed: [], detail: expect.stringContaining('missing-plugin') }])
    expect(install.mock.calls).toEqual([['desktop']])
    expect(project.mock.calls).toEqual([['desktop']])
    expect(await readFile(join(directory('desktop'), 'node_modules', '.keep'), 'utf8')).toBe('existing dependency tree\n')
    expect(await readFile(join(directory('desktop'), 'pnpm-lock.yaml'), 'utf8')).toBe('# generated for desktop\n')
  })
})
