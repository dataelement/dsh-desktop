import { describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, symlink, writeFile, mkdir, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanWindowsMetadata } from '../scripts/release/clean-windows-metadata.mjs'

describe('cleanWindowsMetadata', () => {
  it('removes Finder metadata recursively and leaves package files intact', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-windows-metadata-'))
    try {
      await mkdir(join(root, 'resources', 'app.asar.unpacked'), { recursive: true })
      await writeFile(join(root, '.DS_Store'), 'finder')
      await writeFile(join(root, 'resources', 'app.asar.unpacked', '.DS_Store'), 'finder')
      await writeFile(join(root, 'resources', 'app.asar.unpacked', 'keep.dll'), 'binary')

      const removed = await cleanWindowsMetadata(root)

      expect(removed).toHaveLength(2)
      await expect(access(join(root, '.DS_Store'))).rejects.toThrow()
      await expect(access(join(root, 'resources', 'app.asar.unpacked', '.DS_Store'))).rejects.toThrow()
      await expect(readFile(join(root, 'resources', 'app.asar.unpacked', 'keep.dll'), 'utf8')).resolves.toBe('binary')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('refuses linked paths instead of traversing outside the package', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-windows-metadata-link-'))
    const outside = await mkdtemp(join(tmpdir(), 'dsh-windows-metadata-outside-'))
    try {
      await symlink(outside, join(root, 'linked'))
      await expect(cleanWindowsMetadata(root)).rejects.toThrow('Linked path')
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })
})
