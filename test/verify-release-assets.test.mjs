import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { stringify } from 'yaml'
import { describe, expect, it } from 'vitest'
import { verifyReleaseAssets } from '../scripts/verify/verify-release-assets.mjs'

const minimumBytes = { dmg: 1, zip: 1, exe: 1, blockmap: 1, yml: 1 }

async function digest(content) {
  return createHash('sha512').update(content).digest('base64')
}

async function writeFixture(root, name, content) {
  await writeFile(path.join(root, name), content)
  return { url: name, size: content.length, sha512: await digest(content) }
}

async function createFixture(root) {
  const armZip = await writeFixture(root, 'dsh-desktop-mac-arm64.zip', Buffer.from('PK-arm'))
  const x64Zip = await writeFixture(root, 'dsh-desktop-mac-x64.zip', Buffer.from('PK-x64'))
  const windows = await writeFixture(root, 'dsh-desktop-windows-x64-setup.exe', Buffer.from('MZ-win'))
  for (const [suffix, platform, arch] of [['mac-arm64', 'darwin', 'arm64'], ['mac-x64', 'darwin', 'x64'], ['windows-x64', 'win32', 'x64']]) {
    await writeFile(path.join(root, 'dsh-desktop-' + suffix + '.runtime.json'), JSON.stringify({
      schemaVersion: 1, release: '1.2.3', stage: 'signed', platform, arch,
      requirementsSha256: 'a'.repeat(64), files: [], packages: [], requiredPayloads: []
    }))
  }
  await Promise.all([
    writeFile(path.join(root, 'dsh-desktop-mac-arm64.dmg'), Buffer.concat([Buffer.alloc(512), Buffer.from('koly')])),
    writeFile(path.join(root, 'dsh-desktop-mac-x64.dmg'), Buffer.concat([Buffer.alloc(512), Buffer.from('koly')])),
    writeFile(path.join(root, 'dsh-desktop-mac-arm64.zip.blockmap'), 'blockmap'),
    writeFile(path.join(root, 'dsh-desktop-mac-x64.zip.blockmap'), 'blockmap'),
    writeFile(path.join(root, 'dsh-desktop-windows-x64-setup.exe.blockmap'), 'blockmap'),
    writeFile(path.join(root, 'latest-mac.yml'), stringify({ version: '1.2.3', files: [armZip, x64Zip] })),
    writeFile(path.join(root, 'latest.yml'), stringify({ version: '1.2.3', files: [windows] }))
  ])
}

describe('release asset verification', () => {
  it('accepts complete assets whose update metadata matches', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'dsh-release-assets-'))
    try {
      await createFixture(root)
      await expect(verifyReleaseAssets(root, '1.2.3', { minimumBytes })).resolves.toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('requires signed sidecars for the correct version and target without changing installer checksums', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'dsh-release-assets-'))
    try {
      await createFixture(root)
      const sidecar = path.join(root, 'dsh-desktop-windows-x64.runtime.json')
      const original = JSON.parse(await readFile(sidecar, 'utf8'))
      const feed = await readFile(path.join(root, 'latest.yml'), 'utf8')
      for (const mutation of [{ stage: 'assembled' }, { platform: 'darwin' }, { arch: 'arm64' }, { release: '1.2.4' }, { files: null }]) {
        await writeFile(sidecar, JSON.stringify({ ...original, ...mutation }))
        await expect(verifyReleaseAssets(root, '1.2.3', { minimumBytes })).rejects.toThrow()
      }
      await rm(sidecar)
      await expect(verifyReleaseAssets(root, '1.2.3', { minimumBytes })).rejects.toThrow('Missing required release asset')
      await writeFile(sidecar, JSON.stringify(original))
      await expect(verifyReleaseAssets(root, '1.2.3', { minimumBytes })).resolves.toBeUndefined()
      expect(await readFile(path.join(root, 'latest.yml'), 'utf8')).toBe(feed)
      await writeFile(path.join(root, 'qualification-diagnostic.json'), '{}')
      await expect(verifyReleaseAssets(root, '1.2.3', { minimumBytes })).rejects.toThrow('Unexpected release asset')
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  it('rejects an unexpectedly small Windows installer before publication', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'dsh-release-assets-'))
    try {
      await createFixture(root)
      await expect(verifyReleaseAssets(root, '1.2.3')).rejects.toThrow('unexpectedly small')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects a missing release asset', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'dsh-release-assets-'))
    try {
      await createFixture(root)
      await rm(path.join(root, 'dsh-desktop-mac-x64.dmg'))
      await expect(
        verifyReleaseAssets(root, '1.2.3', { minimumBytes })
      ).rejects.toThrow('Missing required release asset: dsh-desktop-mac-x64.dmg')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects an installer whose file signature is invalid', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'dsh-release-assets-'))
    try {
      await createFixture(root)
      await writeFile(path.join(root, 'dsh-desktop-windows-x64-setup.exe'), 'not-an-exe')
      await expect(
        verifyReleaseAssets(root, '1.2.3', { minimumBytes })
      ).rejects.toThrow('is not a PE executable')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects update metadata whose digest or size does not match the package', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'dsh-release-assets-'))
    try {
      await createFixture(root)
      await writeFile(
        path.join(root, 'latest.yml'),
        stringify({
          version: '1.2.3',
          files: [
            {
              url: 'dsh-desktop-windows-x64-setup.exe',
              size: 6,
              sha512: 'wrong-digest'
            }
          ]
        })
      )
      await expect(
        verifyReleaseAssets(root, '1.2.3', { minimumBytes })
      ).rejects.toThrow('latest.yml checksum or size does not match')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
