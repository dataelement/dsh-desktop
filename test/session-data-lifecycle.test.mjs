import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId, SessionSeq, buildSessionHeader } from '@deepseek-ai/dsh-session'
import * as sessionModule from '@deepseek-ai/dsh-session'
import SessionStore, { Session } from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import '@deepseek-ai/dsh-session-persistence'

const cleanups = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function harness() {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-session-data-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  const persistence = await ctx.plugin(JsonlSessionPersistence, { root, compression: 'zstd' })
  cleanups.push(() => persistence.dispose())
  const dataService = await ctx.plugin(PersistedSessionDataService)
  cleanups.push(() => dataService.dispose())
  return ctx
}

async function publish(ctx, data, mode) {
  await data.flush()
  const session = ctx.sessions.prepare(data, { mode })
  const leave = ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  return { session, async close() { leave(); await data.close() } }
}

const turn = { type: 'turn/start', seq: SessionSeq(0), time: 1, data: { turn: 1 } }

it('keeps omitted and empty seeds empty, and replays a non-empty seed in order', async () => {
  const ctx = await harness()
  const omitted = await ctx.sessionData.create(buildSessionHeader(SessionId('omitted')))
  const empty = await ctx.sessionData.create(buildSessionHeader(SessionId('empty')), { seed: [] })
  const seeded = await ctx.sessionData.create(buildSessionHeader(SessionId('seeded'), { cwd: '/work' }), { seed: [turn] })
  expect(omitted.snapshotEvents()).toEqual([])
  expect(empty.snapshotEvents()).toEqual([])
  expect(seeded.snapshotEvents().map(event => event.type)).toEqual(['turn/start'])
  const created = ctx.sessions.prepare(seeded, { mode: 'create' })
  expect(created.data.snapshotEvents().map(event => event.type)).toEqual(['turn/start', 'session/end-seed'])
  expect(created.data.snapshotEvents().map(event => Number(event.seq))).toEqual([0, 1])
  expect(seeded.header.cwd).toBe('/work')
})

it('publishes a created session, restores an empty log, and forks at an explicit boundary', async () => {
  const ctx = await harness()
  const parentId = SessionId('parent')
  const created = await ctx.sessionData.create(buildSessionHeader(parentId, { cwd: '/work' }), { seed: [turn] })
  const published = await publish(ctx, created, 'create')
  expect(ctx.sessions.get(parentId)).toBe(published.session)
  await published.close()
  expect(ctx.sessions.get(parentId)).toBeUndefined()

  const emptyId = SessionId('empty-restore')
  const empty = await ctx.sessionData.create(buildSessionHeader(emptyId))
  await empty.handle.flush()
  await empty.close()
  const restored = await ctx.sessionData.open(emptyId, { mode: 'write' })
  const restoredSession = ctx.sessions.prepare(restored, { mode: 'restore' })
  expect(restoredSession.data.snapshotEvents().map(event => event.type)).toEqual(['session/end-seed'])
  await restored.close()

  const parent = await ctx.sessionData.open(parentId, { mode: 'write' })
  const child = await parent.fork(SessionId('child'), { at: SessionSeq(0), meta: { parentSession: parentId } })
  expect(child.header.isSeeded).toBe(true)
  expect(child.header.cwd).toBe('/work')
  expect(child.header.parentSession).toBe(parentId)
  expect(Number(child.inheritedEventCount)).toBe(1)
  expect(child.snapshotEvents()[0]).toMatchObject({ type: 'turn/start', seq: SessionSeq(0) })
  expect(child.snapshotEvents().map(event => event.seq)).toEqual(child.snapshotEvents().map((_, index) => SessionSeq(index)))
  await child.close()
  await parent.close()
})

it('does not expose the removed Session factories', () => {
  expect(sessionModule.Session).toBeUndefined()
  expect(Session.create).toBeUndefined()
  expect(Session.fromRestore).toBeUndefined()
  expect(typeof Session.fromData).toBe('function')
})
