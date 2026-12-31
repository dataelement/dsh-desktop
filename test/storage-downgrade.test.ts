import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  discardStaleStorageDowngradeSnapshots,
  inspectStorageDowngrade,
  prepareStorageDowngrade,
  recoverInterruptedStorageDowngrade,
  STORAGE_DOWNGRADE_SUFFIX,
  STORAGE_DOWNGRADE_UNAVAILABLE,
  undoStorageDowngrade
} from '../src/main/profile/storage-downgrade'
import { STORAGE_BACKUP_SUFFIX } from '../src/main/profile/storage-upgrade-backup'

const homes: string[] = []
afterEach(async () => {
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

async function home(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-storage-downgrade-'))
  homes.push(dir)
  await mkdir(join(dir, 'storages'), { recursive: true })
  return dir
}

const workspaceV2 = {
  unit: { name: 'workspace', version: 2 },
  global: { initialized: true, workspaceIds: ['w1'], archivedSessionIds: [], pinnedSessionIds: [] },
  tables: {
    workspaces: {
      w1: {
        path: '/tmp/project',
        title: 'Project',
        sessionIds: ['s1'],
        createdAt: '2026-10-21T00:00:00.000Z',
        updatedAt: '2026-10-21T00:00:00.000Z'
      }
    }
  }
}

const workspaceV3 = {
  unit: { name: 'workspace', version: 3 },
  global: { initialized: true, workspaceIds: ['w1'], archivedSessionIds: [], pinnedSessionIds: [] },
  tables: {
    workspaces: {
      w1: {
        title: 'Project',
        defaultEnvironmentId: 'e1',
        sessionIds: ['s1'],
        createdAt: '2026-10-21T00:00:00.000Z',
        updatedAt: '2026-10-22T00:00:00.000Z'
      }
    },
    environments: {
      e1: {
        resources: [{ kind: 'dir', path: '/tmp/project' }, { kind: 'dir', path: '/tmp/extra' }],
        createdAt: '2026-10-21T00:00:00.000Z',
        updatedAt: '2026-10-22T00:00:00.000Z'
      }
    }
  }
}

const scheduleV2 = {
  unit: { name: 'schedule', version: 2 },
  global: null,
  tables: {
    tasks: {
      morning: {
        record: { id: 'morning', kind: 'at', title: 'Morning', prompt: 'Check logs', scheduledAt: '2099-01-01T01:00:00.000Z' },
        sessionId: 's1',
        status: 'active',
        createdAt: '2026-10-21T00:00:00.000Z',
        updatedAt: '2026-10-21T00:00:00.000Z'
      }
    }
  }
}

const scheduleV3 = {
  unit: { name: 'schedule', version: 3 },
  global: null,
  tables: {
    tasks: {
      morning: {
        record: { id: 'morning', kind: 'at', title: 'Morning', prompt: 'Check logs', scheduledAt: '2099-01-01T01:00:00.000Z' },
        target: {
          kind: 'new',
          create: { destination: { kind: 'workspace', workspaceId: 'w1' }, agentPreset: 'ptc' }
        },
        involvedSessionIds: [],
        status: 'active',
        createdAt: '2026-10-21T00:00:00.000Z',
        updatedAt: '2026-10-22T00:00:00.000Z'
      }
    }
  }
}

describe('storage downgrade for in-app rollback', () => {
  it('restores pre-upgrade backups and can undo after a failed install', async () => {
    const dir = await home()
    const workspace = join(dir, 'storages', 'workspace.json')
    const schedule = join(dir, 'storages', 'schedule.json')
    await writeFile(workspace, JSON.stringify(workspaceV3))
    await writeFile(schedule, JSON.stringify(scheduleV3))
    await writeFile(`${workspace}${STORAGE_BACKUP_SUFFIX}`, JSON.stringify(workspaceV2))
    await writeFile(`${schedule}${STORAGE_BACKUP_SUFFIX}`, JSON.stringify(scheduleV2))

    expect(await inspectStorageDowngrade(dir, '0.17.0')).toEqual({ compatible: true })
    await prepareStorageDowngrade(dir, '0.17.0')
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toEqual(workspaceV2)
    expect(JSON.parse(await readFile(schedule, 'utf8'))).toEqual(scheduleV2)
    expect(JSON.parse(await readFile(`${workspace}${STORAGE_DOWNGRADE_SUFFIX}`, 'utf8'))).toEqual(workspaceV3)
    expect((await readdir(join(dir, 'storages'))).filter(name => name.endsWith('.tmp'))).toEqual([])

    await undoStorageDowngrade(dir)
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toEqual(workspaceV3)
    expect(JSON.parse(await readFile(schedule, 'utf8'))).toEqual(scheduleV3)
    await expect(readFile(`${workspace}${STORAGE_DOWNGRADE_SUFFIX}`)).rejects.toThrow()
    await expect(readFile(join(dir, 'storages', '.pre-downgrade-pending.json'))).rejects.toThrow()
  })

  it('rewrites version 3 files when no usable backup exists', async () => {
    const dir = await home()
    const workspace = join(dir, 'storages', 'workspace.json')
    const schedule = join(dir, 'storages', 'schedule.json')
    await writeFile(workspace, JSON.stringify(workspaceV3))
    await writeFile(schedule, JSON.stringify(scheduleV3))

    await prepareStorageDowngrade(dir, '0.17.0')
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toEqual({
      unit: { name: 'workspace', version: 2 },
      global: workspaceV3.global,
      tables: {
        workspaces: {
          w1: {
            path: '/tmp/project',
            title: 'Project',
            sessionIds: ['s1'],
            createdAt: '2026-10-21T00:00:00.000Z',
            updatedAt: '2026-10-22T00:00:00.000Z'
          }
        }
      }
    })
    expect(JSON.parse(await readFile(schedule, 'utf8'))).toMatchObject({
      unit: { name: 'schedule', version: 2 },
      tables: {
        tasks: {
          morning: {
            target: { kind: 'new', create: { cwd: '/tmp/project', agentPreset: 'ptc' } }
          }
        }
      }
    })
  })

  it('leaves storage untouched when the target still reads version 3', async () => {
    const dir = await home()
    const workspace = join(dir, 'storages', 'workspace.json')
    await writeFile(workspace, JSON.stringify(workspaceV3))
    expect(await inspectStorageDowngrade(dir, '0.18.0')).toEqual({ compatible: true })
    await prepareStorageDowngrade(dir, '0.18.1')
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toEqual(workspaceV3)
  })

  it('restores the web profile patch that 0.17 reads and leaves the desktop patch alone', async () => {
    const dir = await home()
    const webPatch = join(dir, 'profiles', 'web', 'cordis.patch.yml')
    const desktopPatch = join(dir, 'profiles', 'desktop', 'cordis.patch.yml')
    await mkdir(join(dir, 'profiles', 'web'), { recursive: true })
    await mkdir(join(dir, 'profiles', 'desktop'), { recursive: true })
    await writeFile(webPatch, "- id: tool-cua\n  name: '@deepseek-ai/dsh-tool-cua'\n")
    await writeFile(desktopPatch, "- id: llm\n  name: models-kept\n")
    await writeFile(`${desktopPatch}.pre-0.4.1-backup`, '[]\n')
    expect(await inspectStorageDowngrade(dir, '0.17.0')).toEqual({
      compatible: false,
      reason: STORAGE_DOWNGRADE_UNAVAILABLE
    })

    await writeFile(`${webPatch}.pre-0.4.1-backup`, '[]\n')
    expect(await inspectStorageDowngrade(dir, '0.17.0')).toEqual({ compatible: true })
    await prepareStorageDowngrade(dir, '0.17.0')
    expect(await readFile(webPatch, 'utf8')).toBe('[]\n')
    expect(await readFile(desktopPatch, 'utf8')).toBe("- id: llm\n  name: models-kept\n")
    await undoStorageDowngrade(dir)
    expect(await readFile(webPatch, 'utf8')).toContain('dsh-tool-cua')
    expect(await readFile(desktopPatch, 'utf8')).toBe("- id: llm\n  name: models-kept\n")
  })

  it('replaces a leftover downgrade snapshot with the current files', async () => {
    const dir = await home()
    const workspace = join(dir, 'storages', 'workspace.json')
    await writeFile(workspace, JSON.stringify(workspaceV3))
    await writeFile(`${workspace}${STORAGE_DOWNGRADE_SUFFIX}`, JSON.stringify({ stale: true }))
    await prepareStorageDowngrade(dir, '0.17.0')
    expect(JSON.parse(await readFile(`${workspace}${STORAGE_DOWNGRADE_SUFFIX}`, 'utf8'))).toEqual(workspaceV3)
    await undoStorageDowngrade(dir)
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toEqual(workspaceV3)
  })

  it('restores copies when prepare was interrupted before it finished', async () => {
    const dir = await home()
    const workspace = join(dir, 'storages', 'workspace.json')
    await writeFile(workspace, JSON.stringify(workspaceV2))
    await writeFile(`${workspace}${STORAGE_DOWNGRADE_SUFFIX}`, JSON.stringify(workspaceV3))
    await writeFile(join(dir, 'storages', '.pre-downgrade-pending.json'), '{"version":1,"state":"preparing","files":{}}\n')
    await recoverInterruptedStorageDowngrade(dir)
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toEqual(workspaceV3)
  })

  it('restores an interrupted downgrade when the prepared files are unchanged', async () => {
    const dir = await home()
    const workspace = join(dir, 'storages', 'workspace.json')
    await writeFile(workspace, JSON.stringify(workspaceV3))
    await prepareStorageDowngrade(dir, '0.17.0')
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toMatchObject({ unit: { version: 2 } })
    await recoverInterruptedStorageDowngrade(dir)
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toEqual(workspaceV3)
    expect(JSON.parse(await readFile(`${workspace}${STORAGE_DOWNGRADE_SUFFIX}`, 'utf8'))).toEqual(workspaceV3)
  })

  it('keeps files the previous version already rewrote after a finished downgrade', async () => {
    const dir = await home()
    const workspace = join(dir, 'storages', 'workspace.json')
    await writeFile(workspace, JSON.stringify(workspaceV3))
    await prepareStorageDowngrade(dir, '0.17.0')
    const reused = {
      ...workspaceV2,
      tables: {
        workspaces: {
          w1: { ...workspaceV2.tables.workspaces.w1, title: 'Used on 0.17' }
        }
      }
    }
    await writeFile(workspace, JSON.stringify(reused))
    await recoverInterruptedStorageDowngrade(dir)
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toEqual(reused)
    expect(JSON.parse(await readFile(`${workspace}${STORAGE_DOWNGRADE_SUFFIX}`, 'utf8'))).toEqual(workspaceV3)
  })

  it('discards leftover downgrade snapshots after this version starts successfully', async () => {
    const dir = await home()
    const workspace = join(dir, 'storages', 'workspace.json')
    await writeFile(workspace, JSON.stringify(workspaceV2))
    await writeFile(`${workspace}${STORAGE_DOWNGRADE_SUFFIX}`, JSON.stringify(workspaceV3))
    await writeFile(join(dir, 'storages', '.pre-downgrade-pending.json'), '{"version":1,"state":"prepared","files":{}}\n')
    await discardStaleStorageDowngradeSnapshots(dir)
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toEqual(workspaceV2)
    await expect(readFile(`${workspace}${STORAGE_DOWNGRADE_SUFFIX}`)).rejects.toThrow()
    await expect(readFile(join(dir, 'storages', '.pre-downgrade-pending.json'))).rejects.toThrow()
  })

  it('refuses a version 2 workspace that 0.17 cannot read', async () => {
    const dir = await home()
    await writeFile(join(dir, 'storages', 'workspace.json'), JSON.stringify({
      unit: { name: 'workspace', version: 2 },
      global: workspaceV2.global,
      tables: { workspaces: { w1: { title: 'Project', sessionIds: ['s1'], createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z' } } }
    }))
    expect(await inspectStorageDowngrade(dir, '0.17.0')).toEqual({
      compatible: false,
      reason: STORAGE_DOWNGRADE_UNAVAILABLE
    })
  })

  it('rewrites version 3 files when the version 2 backup is not readable by 0.17', async () => {
    const dir = await home()
    const workspace = join(dir, 'storages', 'workspace.json')
    const schedule = join(dir, 'storages', 'schedule.json')
    await writeFile(workspace, JSON.stringify(workspaceV3))
    await writeFile(schedule, JSON.stringify(scheduleV3))
    await writeFile(`${workspace}${STORAGE_BACKUP_SUFFIX}`, JSON.stringify({
      unit: { name: 'workspace', version: 2 },
      global: workspaceV2.global,
      tables: { workspaces: { w1: { title: 'Project' } } }
    }))
    await writeFile(`${schedule}${STORAGE_BACKUP_SUFFIX}`, JSON.stringify({
      ...scheduleV2,
      tables: {
        tasks: {
          morning: {
            ...scheduleV2.tables.tasks.morning,
            target: { kind: 'new', create: { destination: { kind: 'workspace', workspaceId: 'w1' } } }
          }
        }
      }
    }))
    expect(await inspectStorageDowngrade(dir, '0.17.0')).toEqual({ compatible: true })
    await prepareStorageDowngrade(dir, '0.17.0')
    expect(JSON.parse(await readFile(workspace, 'utf8'))).toMatchObject({
      unit: { version: 2 },
      tables: { workspaces: { w1: { path: '/tmp/project', title: 'Project' } } }
    })
    expect(JSON.parse(await readFile(schedule, 'utf8'))).toMatchObject({
      unit: { version: 2 },
      tables: { tasks: { morning: { target: { create: { cwd: '/tmp/project' } } } } }
    })
  })

  it('refuses a version 3 workspace that has no main directory', async () => {
    const dir = await home()
    await writeFile(join(dir, 'storages', 'workspace.json'), JSON.stringify({
      ...workspaceV3,
      tables: {
        workspaces: workspaceV3.tables.workspaces,
        environments: { e1: { resources: [], createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z' } }
      }
    }))
    expect(await inspectStorageDowngrade(dir, '0.17.0')).toEqual({
      compatible: false,
      reason: STORAGE_DOWNGRADE_UNAVAILABLE
    })
  })
})
