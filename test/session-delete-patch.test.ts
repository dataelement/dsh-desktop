import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import '@deepseek-ai/dsh-session-persistence'
import { WorkspaceRegistry } from '@deepseek-ai/dsh-workspace'
import { describe, expect, it } from 'vitest'
import { patchPath } from './patch-path'

const projectRoot = path.resolve(import.meta.dirname, '..')

const patchedPackages = [
  {
    name: 'dsh-session-persistence-jsonl',
    file: 'lib/index.js',
    markers: ['SessionPersistenceCorruptionError', 'corrupt session log "${path}": requested id "${expectedId}" does not match header id "${meta.id}"']
  },
  {
    name: 'dsh-workspace',
    file: 'lib/index.js',
    markers: ['forgetSession(sessionId)', 'archivedSessionIds: state.archivedSessionIds.filter', 'this.headers.delete(sessionId)']
  },
  {
    name: 'dsh-api-session-controller',
    file: 'lib/index.js',
    markers: ['disposeOwned(sessionId)', 'persistence.reserveDeletion(request.sessionId)', 'workspaceRegistry.forgetSession(request.sessionId)']
  },
  {
    name: 'dsh-api-session-controller',
    file: 'lib/client.js',
    markers: ['SessionDeleteError', 'this.remote.session.delete({ sessionId })', 'uiWorkspace, which releases its main view before calling this method']
  },
  {
    name: 'dsh-api-session-controller',
    file: 'lib/typert.host.js',
    markers: ["id: '@deepseek-ai/dsh-api-session-controller#session/delete'", "method: 'delete'"]
  },
  {
    name: 'dsh-client-ui-workspace',
    file: 'lib/client.js',
    markers: ['async deleteSession(sessionId)', 'this.clearMain()', 'const retention=this.sessions.retainInfo(sessionId)', 'timer=setTimeout(finish,250)', 'await this.sessions.delete(sessionId)']
  }
] as const

describe('permanent session deletion dependency patches', () => {
  it.each(patchedPackages)('$name patch is reproducible and installed', async ({ name, file, markers }) => {
    const [patch, installed] = await Promise.all([
      readFile(patchPath(`@deepseek-ai/${name}`), 'utf8'),
      readFile(path.join(projectRoot, 'node_modules', '@deepseek-ai', name, file), 'utf8')
    ])

    for (const marker of markers) {
      expect(patch).toContain(marker)
      expect(installed).toContain(marker)
    }
  })

  it('forgets a deleted session against the 0.4.1 header index', async () => {
    const sessionId = SessionId('session-forget-041')
    const registry = Object.create(WorkspaceRegistry.prototype) as {
      headers: Map<string, { id: string }>
      entities: Map<string, unknown>
      enqueueOperation: (operation: () => Promise<void>) => Promise<void>
      requireTable: () => Map<string, unknown>
      requireState: () => { archivedSessionIds: Array<typeof sessionId>; pinnedSessionIds: Array<typeof sessionId> }
      setState: (state: { archivedSessionIds: Array<typeof sessionId>; pinnedSessionIds: Array<typeof sessionId> }) => Promise<void>
      forgetSession: (id: string) => Promise<void>
    }
    registry.headers = new Map([[sessionId, { id: sessionId }]])
    registry.entities = new Map()
    registry.enqueueOperation = (operation) => operation()
    registry.requireTable = () => new Map()
    let state = { archivedSessionIds: [sessionId], pinnedSessionIds: [sessionId] }
    registry.requireState = () => state
    registry.setState = async (next) => {
      state = next
    }

    // 0.4.1 keeps only the header index. The old forgetSession still deleted
    // sessionPaths/invalidSessionPaths and threw before persistence removal.
    await expect(registry.forgetSession(sessionId)).resolves.toBeUndefined()
    expect(registry.headers.has(sessionId)).toBe(false)
    expect(state).toEqual({ archivedSessionIds: [], pinnedSessionIds: [] })
  })

  it('keeps the 0.4.1 session inbox snapshot on the patched client', async () => {
    const [patch, installed] = await Promise.all([
      readFile(patchPath('@deepseek-ai/dsh-api-session-controller'), 'utf8'),
      readFile(
        path.join(projectRoot, 'node_modules', '@deepseek-ai', 'dsh-api-session-controller', 'lib', 'client.js'),
        'utf8'
      )
    ])

    // 0.4.1 InputBar reads snapshot.inbox.hasUnsettled. Replaying an older
    // pendingSubmissions snapshot leaves inbox undefined and the composer slot
    // crashes empty.
    expect(installed).toContain('inbox:this.inboxDisplay')
    expect(installed).toContain('hasUnsettled')
    expect(installed).not.toContain('pendingSubmissions:this.acceptedSubmissions')
    expect(patch).not.toContain('pendingSubmissions:this.acceptedSubmissions')
  })

  it('migrates unavailable persisted presets to standard mode', async () => {
    const source = await readFile(
      path.join(projectRoot, 'node_modules', '@deepseek-ai', 'dsh-api-session-controller', 'lib', 'index.js'),
      'utf8'
    )

    expect(source).toContain('error.code !== "agent-preset/not-found"')
    expect(source).toContain('resolved = await presets.resolve("standard")')
    expect(source).toContain('agent.session.append("agent-preset/selected", { agentPreset: composition.agentPreset })')
    expect(source).toContain('migrated session "${sessionId}" from unavailable preset')
  })

  it('uses the same menu slot in flat and grouped session rows', async () => {
    const ui = await readFile(
      path.join(projectRoot, 'node_modules', '@deepseek-ai', 'dsh-client-ui-workspace', 'lib', 'client.js'),
      'utf8'
    )
    expect(ui).toMatch(/renderSlot\(["`]sidebar\.workspaces\.session\.menu\.item["`],\s*target\.value,\s*\{\s*hookContext\s*\}\)/)
    expect(ui).toMatch(/groupBy\s*===\s*[`"']flat[`"']/)
  })

  it('states the destructive retention boundary in both locales', async () => {
    const ui = await readFile(
      path.join(projectRoot, 'packages', 'dsh-desktop-client-ui', 'client.js'),
      'utf8'
    )

    expect(ui).toContain('工作区文件会保留。此操作无法撤销。')
    expect(ui).toContain('Workspace files are kept. This can’t be undone.')
  })

  it('removes one materialized JSONL log without touching another session', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'dsh-desktop-session-delete-'))
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    const fiber = await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
    const persistence = ctx.sessionPersistence as typeof ctx.sessionPersistence & {
      reserveDeletion(id: ReturnType<typeof SessionId>): Promise<{ delete(): Promise<void>; release(): Promise<void> }>
    }
    const remove = async (id: ReturnType<typeof SessionId>): Promise<boolean> => {
      if (await persistence.stat(id) === undefined) return false
      const reservation = await persistence.reserveDeletion(id)
      try {
        await reservation.delete()
        return true
      } finally {
        await reservation.release()
      }
    }
    const removed = SessionId('desktop-delete-removed')
    const kept = SessionId('desktop-delete-kept')
    const event = [{ type: 'turn/start', seq: SessionSeq(0), time: 1, data: { turn: 1 } }] as const

    // 0.1.5 replaced the append/load seam with per-session handles: `create`
    // hands back the single write handle, and `flush` is the durability
    // barrier that materializes the artifact deletion has to find.
    const seed = async (id: ReturnType<typeof SessionId>, createdAt: number): Promise<void> => {
      const handle = await persistence.create({ version: SESSION_FORMAT_VERSION, id, createdAt, isSeeded: false })
      try {
        await handle.append(event)
        await handle.flush()
      } finally {
        await handle.close()
      }
    }

    try {
      await seed(removed, 1)
      await seed(kept, 2)

      expect(await remove(removed)).toBe(true)
      expect((await persistence.list()).map((snapshot) => snapshot.header.id)).toEqual([kept])
      expect(await persistence.stat(removed)).toBeUndefined()
      expect((await persistence.stat(kept))?.header.id).toBe(kept)
      // A second delete of the same id is a no-op, not a failure.
      expect(await remove(removed)).toBe(false)
      expect(await remove(SessionId('desktop-delete-missing'))).toBe(false)
    } finally {
      await fiber.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })
})
