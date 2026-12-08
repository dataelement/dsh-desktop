import { lstat, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { materializePythonLinks } from '../scripts/office-runtime/prepare.mjs'

// Linux is the only payload that needs this: its Python tarball ships ncurses
// terminfo aliases as relative symlinks while the packaged runtime manifest
// records regular files only. See scripts/release/runtime-manifest.cjs.
describe('materializePythonLinks', () => {
  it('replaces in-payload symlinks with copies that keep the target mode', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-python-links-'))
    try {
      await writeFile(join(root, 'python3.12'), '#!/bin/sh\n', { mode: 0o755 })
      await symlink('python3.12', join(root, 'python3'))
      await materializePythonLinks(root)
      const alias = await lstat(join(root, 'python3'))
      expect(alias.isSymbolicLink()).toBe(false)
      expect(alias.mode & 0o111).not.toBe(0)
      expect(await readFile(join(root, 'python3'), 'utf8')).toBe('#!/bin/sh\n')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects a symlink that resolves outside the payload', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-python-links-'))
    const outside = await mkdtemp(join(tmpdir(), 'dsh-python-outside-'))
    try {
      await writeFile(join(outside, 'secret'), 'x')
      await symlink(join(outside, 'secret'), join(root, 'escape'))
      await expect(materializePythonLinks(root)).rejects.toThrow('escapes the payload')
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })
})
