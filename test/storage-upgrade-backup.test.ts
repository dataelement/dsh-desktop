import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { backupStorageBeforeUpgrade, STORAGE_BACKUP_SUFFIX } from '../src/main/profile/storage-upgrade-backup'

const homes: string[] = []
afterEach(async () => {
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

async function home(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-storage-backup-'))
  homes.push(dir)
  await mkdir(join(dir, 'storages'), { recursive: true })
  return dir
}

const version2 = JSON.stringify({
  unit: { name: 'workspace', version: 2 },
  global: { initialized: true, workspaceIds: ['w1'] },
  tables: { workspaces: { w1: { path: '/tmp/project', title: 'Project' } } }
})
const version3 = JSON.stringify({
  unit: { name: 'workspace', version: 3 },
  global: { initialized: true, workspaceIds: ['w1'] },
  tables: { workspaces: { w1: { title: 'Project' } }, environments: {} }
})

describe('backupStorageBeforeUpgrade', () => {
  it('copies version 2 workspace and schedule files once and never replaces that copy', async () => {
    const dir = await home()
    await writeFile(join(dir, 'storages', 'workspace.json'), version2)
    await writeFile(join(dir, 'storages', 'schedule.json'), JSON.stringify({ version: 2, tasks: [] }))
    const notes: string[] = []
    expect(await backupStorageBeforeUpgrade(dir, line => notes.push(line))).toEqual({
      backedUp: ['workspace.json', 'schedule.json'],
      kept: []
    })
    const backup = join(dir, 'storages', `workspace.json${STORAGE_BACKUP_SUFFIX}`)
    expect(await readFile(backup, 'utf8')).toBe(version2)

    await writeFile(join(dir, 'storages', 'workspace.json'), version2.replace('w1', 'w2'))
    expect(await backupStorageBeforeUpgrade(dir, line => notes.push(line))).toEqual({
      backedUp: [],
      kept: ['workspace.json', 'schedule.json']
    })
    expect(await readFile(backup, 'utf8')).toBe(version2)
    expect(notes).toHaveLength(2)
  })

  it('skips files already upgraded and copies damaged files unchanged', async () => {
    const dir = await home()
    await writeFile(join(dir, 'storages', 'workspace.json'), version3)
    await writeFile(join(dir, 'storages', 'schedule.json'), '{damaged')
    expect(await backupStorageBeforeUpgrade(dir, () => {})).toEqual({ backedUp: ['schedule.json'], kept: [] })
    await expect(readFile(join(dir, 'storages', `workspace.json${STORAGE_BACKUP_SUFFIX}`))).rejects.toThrow()
    expect(await readFile(join(dir, 'storages', `schedule.json${STORAGE_BACKUP_SUFFIX}`), 'utf8')).toBe('{damaged')
  })

  it('does nothing for a home without storage files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-storage-backup-'))
    homes.push(dir)
    expect(await backupStorageBeforeUpgrade(dir, () => {})).toEqual({ backedUp: [], kept: [] })
  })

  it('stops startup when the backup cannot be written', async () => {
    const dir = await home()
    await writeFile(join(dir, 'storages', 'workspace.json'), version2)
    // A directory at the backup path makes the exclusive copy fail.
    await mkdir(join(dir, 'storages', `workspace.json${STORAGE_BACKUP_SUFFIX}`))
    await expect(backupStorageBeforeUpgrade(dir, () => {})).rejects.toThrow('无法备份')
    expect(await readFile(join(dir, 'storages', 'workspace.json'), 'utf8')).toBe(version2)
  })
})
