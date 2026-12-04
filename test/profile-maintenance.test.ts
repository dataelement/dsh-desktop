import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prepareProfileWithLease } from '../src/main/profile/profile-maintenance'
import { PROFILE_REPAIR_PENDING_FILENAME, PROFILE_USE_FILENAME } from '../src/shared/profile-use'

let home: string
let desktop: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'desktop-lease-'))
  desktop = join(home, 'profiles', 'desktop')
  await mkdir(desktop, { recursive: true })
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

it.each([PROFILE_REPAIR_PENDING_FILENAME, PROFILE_USE_FILENAME + '.lock'])('refuses preparation with %s', async marker => {
  await writeFile(join(desktop, marker), String(process.pid))
  const run = vi.fn()
  await expect(prepareProfileWithLease(home, 'desktop', run)).rejects.toThrow()
  expect(run).not.toHaveBeenCalled()
})

it('holds the desktop lease during projection and releases it afterwards', async () => {
  const lock = join(desktop, PROFILE_USE_FILENAME + '.lock')
  await prepareProfileWithLease(home, 'desktop', async () => {
    expect(await readFile(lock, 'utf8')).toBe(String(process.pid) + '\n')
  })
  await expect(readFile(lock)).rejects.toMatchObject({ code: 'ENOENT' })
})
