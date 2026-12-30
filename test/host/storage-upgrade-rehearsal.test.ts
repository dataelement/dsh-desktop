import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { backupStorageBeforeUpgrade, STORAGE_BACKUP_SUFFIX } from '../../src/main/profile/storage-upgrade-backup'
import { DesktopHostProcess } from '../../src/main/shell/backend/host-process'
import { writeDesktopProductPatch } from '../../src/main/shell/product-patch'
import { ensureHostBundle, hostBundle } from './host-bundle-helper'
import { pinComputerUseOff } from './pin-computer-use-off'

const require = createRequire(import.meta.url)
const electron = require('electron') as string
const root = resolve(import.meta.dirname, '../..')
const temporary: string[] = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

function storedVersion(value: unknown): number | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as { unit?: { version?: unknown } }
  return typeof record.unit?.version === 'number' ? record.unit.version : undefined
}

it('upgrades copied version 2 workspace and schedule files without losing titles, order, membership, archive, or tasks', async () => {
  await ensureHostBundle()
  const home = await mkdtemp(join(tmpdir(), 'dsh-storage-upgrade-'))
  temporary.push(home)
  const firstDir = join(home, 'projects', 'alpha')
  const secondDir = join(home, 'projects', 'beta')
  await mkdir(firstDir, { recursive: true })
  await mkdir(secondDir, { recursive: true })
  const firstPath = await realpath(firstDir)
  const secondPath = await realpath(secondDir)
  const profile = join(home, 'profiles', 'desktop')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } }
  }))
  await writeFile(join(profile, 'cordis.yml'), '[]\n')
  await pinComputerUseOff(home)

  const workspaceV2 = {
    unit: { name: 'workspace', version: 2 },
    global: {
      initialized: true,
      workspaceIds: ['ws-beta', 'ws-alpha'],
      archivedSessionIds: ['session-archived'],
      pinnedSessionIds: ['session-pinned']
    },
    tables: {
      workspaces: {
        'ws-alpha': {
          path: firstPath,
          title: 'Alpha project',
          sessionIds: ['session-keep', 'session-archived'],
          createdAt: '2026-10-21T00:00:00.000Z',
          updatedAt: '2026-10-21T00:00:00.000Z'
        },
        'ws-beta': {
          path: secondPath,
          title: 'Beta project',
          sessionIds: ['session-pinned'],
          createdAt: '2026-10-22T00:00:00.000Z',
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
        'morning-check': {
          record: {
            id: 'morning-check',
            kind: 'at',
            title: 'Morning check',
            prompt: 'Review the overnight logs.',
            scheduledAt: '2099-01-01T01:00:00.000Z'
          },
          sessionId: 'session-keep',
          status: 'active',
          createdAt: '2026-10-21T00:00:00.000Z',
          updatedAt: '2026-10-21T00:00:00.000Z'
        }
      }
    }
  }
  await mkdir(join(home, 'storages'), { recursive: true })
  const workspaceFile = join(home, 'storages', 'workspace.json')
  const scheduleFile = join(home, 'storages', 'schedule.json')
  const workspaceBytes = JSON.stringify(workspaceV2)
  const scheduleBytes = JSON.stringify(scheduleV2)
  await writeFile(workspaceFile, workspaceBytes)
  await writeFile(scheduleFile, scheduleBytes)

  const notes: string[] = []
  expect(await backupStorageBeforeUpgrade(home, line => notes.push(line))).toEqual({
    backedUp: ['workspace.json', 'schedule.json'],
    kept: []
  })
  expect(await readFile(`${workspaceFile}${STORAGE_BACKUP_SUFFIX}`, 'utf8')).toBe(workspaceBytes)
  expect(await readFile(`${scheduleFile}${STORAGE_BACKUP_SUFFIX}`, 'utf8')).toBe(scheduleBytes)

  const startHost = async () => {
    const host = new DesktopHostProcess({
      node: electron,
      entry: hostBundle,
      runtimeDir: root,
      projectDir: profile,
      dshHome: home,
      profile: 'desktop',
      environment: { DSH_DESKTOP_PATCH_FILE: await writeDesktopProductPatch(home) },
      primaryRuntime: join(home, 'unused-runtime')
    })
    await host.start()
    return host
  }

  const first = await startHost()
  try {
    const workspace = JSON.parse(await readFile(workspaceFile, 'utf8')) as {
      unit?: { version?: number }
      global?: { workspaceIds?: string[]; archivedSessionIds?: string[]; pinnedSessionIds?: string[] }
      tables?: {
        workspaces?: Record<string, { title?: string; sessionIds?: string[]; defaultEnvironmentId?: string }>
        environments?: Record<string, { resources?: { path?: string }[] }>
      }
    }
    expect(storedVersion(workspace)).toBe(3)
    expect(workspace.global?.workspaceIds).toEqual(['ws-beta', 'ws-alpha'])
    expect(workspace.global?.archivedSessionIds).toEqual(['session-archived'])
    expect(workspace.global?.pinnedSessionIds).toEqual(['session-pinned'])
    expect(workspace.tables?.workspaces?.['ws-alpha']?.title).toBe('Alpha project')
    expect(workspace.tables?.workspaces?.['ws-beta']?.title).toBe('Beta project')
    expect(workspace.tables?.workspaces?.['ws-alpha']?.sessionIds).toEqual(['session-keep', 'session-archived'])
    expect(workspace.tables?.workspaces?.['ws-beta']?.sessionIds).toEqual(['session-pinned'])
    const alphaEnv = workspace.tables?.workspaces?.['ws-alpha']?.defaultEnvironmentId
    const betaEnv = workspace.tables?.workspaces?.['ws-beta']?.defaultEnvironmentId
    expect(alphaEnv).toBeTruthy()
    expect(betaEnv).toBeTruthy()
    expect(workspace.tables?.environments?.[alphaEnv ?? '']?.resources?.[0]?.path).toBe(firstPath)
    expect(workspace.tables?.environments?.[betaEnv ?? '']?.resources?.[0]?.path).toBe(secondPath)

    const schedule = JSON.parse(await readFile(scheduleFile, 'utf8')) as {
      tables?: { tasks?: Record<string, { record?: { title?: string; prompt?: string }; sessionId?: string; target?: { sessionId?: string } }> }
    }
    const task = schedule.tables?.tasks?.['morning-check']
    expect(task?.record?.title).toBe('Morning check')
    expect(task?.record?.prompt).toBe('Review the overnight logs.')
    expect(task?.sessionId ?? task?.target?.sessionId).toBe('session-keep')
  } finally {
    await first.stop()
  }

  expect(await backupStorageBeforeUpgrade(home, line => notes.push(line))).toEqual({
    backedUp: [],
    kept: ['schedule.json']
  })
  expect(await readFile(`${workspaceFile}${STORAGE_BACKUP_SUFFIX}`, 'utf8')).toBe(workspaceBytes)
  expect(await readFile(`${scheduleFile}${STORAGE_BACKUP_SUFFIX}`, 'utf8')).toBe(scheduleBytes)

  const second = await startHost()
  try {
    const workspace = JSON.parse(await readFile(workspaceFile, 'utf8')) as {
      tables?: { workspaces?: Record<string, { title?: string }> }
    }
    expect(workspace.tables?.workspaces?.['ws-alpha']?.title).toBe('Alpha project')
    expect(await readFile(`${workspaceFile}${STORAGE_BACKUP_SUFFIX}`, 'utf8')).toBe(workspaceBytes)
  } finally {
    await second.stop()
  }
}, 180_000)
