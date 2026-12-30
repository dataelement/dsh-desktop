import { expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import type {} from '@deepseek-ai/dsh-schedule'
import { quitInspectionHost } from '../../src/host/upstream-api'
import { installDesktopQuitInspection, type QuitInspectionHost } from '../../src/host/quit-inspection'

function fixture() {
  const agents = [{ id: 'loaded', status: 'idle', inbox: { nextTurn: [] as unknown[], nextStep: [] as unknown[] } }]
  const records = new Map<string | undefined, { status: string }[]>()
  const activity = vi.fn(async (_id: string): Promise<{ kind: string }[]> => [])
  let dispose = () => {}
  const host: QuitInspectionHost = { loadedAgents: () => agents, jobs: id => records.get(id) ?? [], activity,
    onDispose: callback => { dispose = callback } }
  return { agents, records, activity, host, dispose: () => dispose() }
}

it.each(['running', 'nextTurn', 'nextStep', 'global job', 'owned job', 'stopping job'])('counts %s as active', async kind => {
  const f = fixture()
  const agent = f.agents[0]
  if (agent === undefined) throw new Error('fixture agent missing')
  if (kind === 'running') agent.status = 'running'
  if (kind === 'nextTurn') agent.inbox.nextTurn.push({})
  if (kind === 'nextStep') agent.inbox.nextStep.push({})
  if (kind.endsWith('job')) f.records.set(kind === 'owned job' ? 'loaded' : undefined,
    [{ status: kind === 'stopping job' ? 'stopping' : 'running' }])
  expect(await installDesktopQuitInspection(f.host)()).toEqual({ activeTasks: true, scheduledTasks: false })
})

it('ignores settled jobs and asks activity only for already loaded agents', async () => {
  const f = fixture()
  f.records.set(undefined, [{ status: 'completed' }, { status: 'failed' }, { status: 'killed' }])
  f.activity.mockImplementation(async id => id === 'unloaded' ? [{ kind: 'schedule' }] : [{ kind: 'job' }])
  const inspect = installDesktopQuitInspection(f.host)
  expect(await inspect()).toEqual({ activeTasks: false, scheduledTasks: false })
  expect(f.activity.mock.calls).toEqual([['loaded']])
  f.activity.mockResolvedValue([{ kind: 'schedule' }])
  expect(await inspect()).toEqual({ activeTasks: false, scheduledTasks: true })
})

it('rejects unavailable services and disposal rather than claiming idle', async () => {
  const f = fixture()
  expect(await installDesktopQuitInspection(f.host)()).toEqual({ activeTasks: false, scheduledTasks: false })
  await expect(installDesktopQuitInspection({ ...f.host, loadedAgents: () => undefined })()).rejects.toThrow('agents unavailable')
  await expect(installDesktopQuitInspection({ ...f.host, jobs: () => undefined })()).rejects.toThrow('jobs unavailable')
  const inspect = installDesktopQuitInspection(f.host)
  f.dispose()
  await expect(inspect()).rejects.toThrow('Host is stopping')
})

it('uses real Cordis waterfall composition and context disposal through the upstream adapter', async () => {
  const context = new Context()
  const f = fixture()
  const queried: string[] = []
  context.on('workspace/session-activity', async ({ sessionId }, next) => {
    queried.push(sessionId)
    return [{ kind: 'turn' }, ...await next()]
  })
  context.on('workspace/session-activity', async ({ sessionId }, next) => [
    ...await next(), ...(sessionId === 'loaded' ? [{ kind: 'schedule' as const, items: [{ id: 'armed', label: 'reminder' }] }] : [])
  ])
  const adapter = quitInspectionHost(context)
  const inspect = installDesktopQuitInspection({ ...adapter, loadedAgents: f.host.loadedAgents, jobs: f.host.jobs })
  try {
    expect(await inspect()).toEqual({ activeTasks: false, scheduledTasks: true })
    expect(queried).toEqual(['loaded'])
  } finally {
    await context.fiber.dispose()
  }
  await expect(inspect()).rejects.toThrow('Host is stopping')
})

it('still lists a running attached foreground job so quit inspection can see it', async () => {
  const context = new Context()
  const fiber = context.use(LocalJobRegistry)
  try {
    await fiber
    const jobs = context.jobs as LocalJobRegistry
    const detachController = jobs.attachController('quit-inspection')
    let finish: ((outcome: { status: 'killed' }) => void) | undefined
    const id = jobs.start({
      kind: 'bash',
      label: 'sleep 30',
      attached: true,
      run: () => ({
        cancel() { finish?.({ status: 'killed' }) },
        done: new Promise(resolve => { finish = resolve })
      })
    })
    try {
      const listed = jobs.list()
      expect(listed).toEqual([expect.objectContaining({ id, status: 'running', attached: true })])
      const adapter = quitInspectionHost(context)
      expect(adapter.jobs()).toEqual([expect.objectContaining({ id, status: 'running', attached: true })])
      const inspect = installDesktopQuitInspection({
        loadedAgents: () => [],
        jobs: adapter.jobs,
        activity: async () => [],
        onDispose: adapter.onDispose
      })
      expect(await inspect()).toEqual({ activeTasks: true, scheduledTasks: false })
    } finally {
      jobs.kill(id)
      await jobs.wait(id, 1_000)
      detachController()
    }
  } finally {
    await fiber.dispose()
    await context.fiber.dispose()
  }
})

it('rechecks disposal after awaiting session activity and propagates inspection errors', async () => {
  const f = fixture()
  f.activity.mockImplementation(async () => { f.dispose(); return [] })
  await expect(installDesktopQuitInspection(f.host)()).rejects.toThrow('Host is stopping')
  const next = fixture()
  next.activity.mockRejectedValue(new Error('activity failed'))
  await expect(installDesktopQuitInspection(next.host)()).rejects.toThrow('activity failed')
})
