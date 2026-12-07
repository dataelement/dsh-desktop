import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { discoverProfiles } from '../src/main/profile/profile-discovery'
import { SAFE_MODE_PROFILE } from '../src/shared/safe-mode-profile'

const VALID_MANIFEST = { dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } } }

describe('profile discovery', () => {
  let root: string
  let dshHome: string
  let profiles: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-profile-discovery-'))
    dshHome = join(root, 'home')
    profiles = join(dshHome, 'profiles')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function manifest(name: string, value: unknown = VALID_MANIFEST): Promise<string> {
    const directory = join(profiles, name)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify(value))
    return directory
  }

  it('returns no profiles when the home or profiles directory is missing', async () => {
    expect(await discoverProfiles(dshHome)).toEqual([])
    await mkdir(dshHome)
    expect(await discoverProfiles(dshHome)).toEqual([])
  })

  it('sorts direct profiles deterministically and preserves upstream legal enterprise names', async () => {
    for (const name of ['web', 'enterprise_Company_ID', 'desktop', 'Enterprise_CUSTOM', 'z-team']) {
      await manifest(name)
    }
    await manifest('empty-bundles', { dsh: { profile: { bundles: [] } } })
    expect(await discoverProfiles(dshHome)).toEqual(
      ['Enterprise_CUSTOM', 'desktop', 'empty-bundles', 'enterprise_Company_ID', 'web', 'z-team']
        .map(name => ({ name, directory: join(profiles, name), kind: 'normal' }))
    )
  })

  it('excludes shared dependencies, hidden bookkeeping, ordinary files and nested profiles', async () => {
    for (const name of ['node_modules', '.generations', '.tmp', '.desktop-rename-partial']) await manifest(name)
    await mkdir(join(profiles, 'ordinary'), { recursive: true })
    await manifest('ordinary/nested')
    await writeFile(join(profiles, 'file'), '{}')
    if (process.platform !== 'win32') await manifest('bad\\name')
    expect(await discoverProfiles(dshHome)).toEqual([])
  })

  it('classifies only the authoritative safe mode name specially', async () => {
    for (const name of [SAFE_MODE_PROFILE, 'safe-mode', 'desktop-safe-mode-copy']) await manifest(name)
    const result = await discoverProfiles(dshHome)
    expect(result.find(profile => profile.name === SAFE_MODE_PROFILE)?.kind).toBe('safe-mode')
    expect(result.filter(profile => profile.kind === 'normal').map(profile => profile.name))
      .toEqual(['desktop-safe-mode-copy', 'safe-mode'])
  })

  it.each([
    null, [], 'profile', 1, {}, { dsh: [] }, { dsh: { profile: [] } },
    { dsh: { profile: {} } }, { dsh: { profile: { bundles: 'bundle' } } },
    { dsh: { profile: { bundles: ['valid', null] } } }
  ])('reports malformed manifest structure as invalid: %j', async value => {
    await manifest('broken', value)
    expect(await discoverProfiles(dshHome)).toEqual([{
      name: 'broken', directory: join(profiles, 'broken'), kind: 'invalid',
      reason: 'package.json must contain a dsh.profile.bundles array of strings'
    }])
  })

  it('reports malformed JSON without losing valid siblings and rereads changed manifests', async () => {
    const directory = await manifest('broken')
    await manifest('valid')
    await writeFile(join(directory, 'package.json'), '{ invalid sensitive data')
    expect(await discoverProfiles(dshHome)).toEqual([
      { name: 'broken', directory, kind: 'invalid', reason: 'package.json is not valid JSON' },
      { name: 'valid', directory: join(profiles, 'valid'), kind: 'normal' }
    ])
    await manifest('broken')
    expect((await discoverProfiles(dshHome)).every(profile => profile.kind === 'normal')).toBe(true)
  })

  it('reports links and junctions without following even missing or malformed targets', async () => {
    const external = join(root, 'external')
    await mkdir(external)
    await writeFile(join(external, 'package.json'), 'external must not be read')
    await mkdir(profiles, { recursive: true })
    const type = process.platform === 'win32' ? 'junction' : 'dir'
    await symlink(external, join(profiles, 'linked'), type)
    await symlink(join(root, 'missing'), join(profiles, 'dangling'), type)
    expect(await discoverProfiles(dshHome)).toEqual(['dangling', 'linked'].map(name => ({
      name, directory: join(profiles, name), kind: 'linked'
    })))
    expect(await readFile(join(external, 'package.json'), 'utf8')).toBe('external must not be read')
  })

  it('requires a regular manifest and does not read linked manifests', async () => {
    const externalManifest = join(root, 'external.json')
    await writeFile(externalManifest, JSON.stringify(VALID_MANIFEST))
    await mkdir(join(profiles, 'linked-manifest'), { recursive: true })
    await symlink(externalManifest, join(profiles, 'linked-manifest', 'package.json'), 'file')
    await mkdir(join(profiles, 'directory-manifest', 'package.json'), { recursive: true })
    expect(await discoverProfiles(dshHome)).toEqual(['directory-manifest', 'linked-manifest'].map(name => ({
      name, directory: join(profiles, name), kind: 'invalid', reason: 'package.json must be a regular file'
    })))
  })

  it('preserves errors when the profiles root is not a directory', async () => {
    await mkdir(dshHome)
    await writeFile(profiles, 'not a directory')
    await expect(discoverProfiles(dshHome)).rejects.toMatchObject({ code: 'ENOTDIR' })
  })
})
