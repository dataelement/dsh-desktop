import { readFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { projectRoot } from './patch-path'

const workspacePath = path.join(projectRoot, 'node_modules/@deepseek-ai/dsh-client-ui-workspace/lib/client.js')

// Execute installed declarations, keeping all state transitions in the shipped implementation.
function declaration(source: string, name: string): string {
  const tree = ts.createSourceFile('client.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  let result: string | undefined
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) result = node.getText(tree)
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) result = 'var ' + node.getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  if (result === undefined) throw new Error('Missing installed declaration: ' + name)
  return result
}
interface ReadingRecord { sessionId: string; completedTurn: number; readTurn: number; manualUnread: boolean; failed: boolean }
interface ReadingModel {
  state: { getSnapshot(): { ready: boolean; items: Record<string, ReadingRecord> } }
  replace(items: ReadingRecord[]): void
  accept(item: ReadingRecord): void
  mark(id: string, unread: boolean): Promise<void>
  acknowledge(id: string, throughTurn: number, clearManual: boolean): Promise<void>
  disconnected(): void
}
async function model() {
  const source = await readFile(path.join(projectRoot, 'node_modules/@deepseek-ai/dsh-client-ui-session-status/lib/client.js'), 'utf8')
  const Model = vm.runInNewContext(declaration(source, 'SessionReadModel') + ';SessionReadModel', {
    _deepseek_ai_dsh_client_store: { createSnapshotStore(initial: unknown) { let value = initial; return { getSnapshot: () => value, set: (next: unknown) => { value = next } } } }
  }) as new (remote: { mark: ReturnType<typeof vi.fn> }) => ReadingModel
  const mark = vi.fn(async (_id: string, _action: { type: string; throughTurn?: number }): Promise<{ ok: boolean; error?: Error }> => ({ ok: true }))
  return { reading: new Model({ mark }), mark }
}
const record: ReadingRecord = { sessionId: 'one', completedTurn: 4, readTurn: 1, manualUnread: false, failed: false }

describe('native Host-confirmed workspace unread state', () => {
  it('marks through the known completion without optimistic local state, then accepts the Host record', async () => {
    const { reading, mark } = await model()
    reading.replace([record])
    await reading.mark('one', true)
    await reading.mark('one', false)
    expect(mark.mock.calls).toEqual([['one', { type: 'unread' }], ['one', { type: 'read', throughTurn: 4 }]])
    expect(reading.state.getSnapshot().items.one).toEqual(record)
    reading.accept({ ...record, readTurn: 4 })
    expect(reading.state.getSnapshot().items.one?.readTurn).toBe(4)
    const workspace = await readFile(workspacePath, 'utf8')
    expect(workspace).not.toContain('unreadSessionIds')
    expect(workspace).not.toContain('this.view.markSessionRead')
  })

  it('acknowledges visible content and fails closed during reconnect or a Host refusal', async () => {
    const { reading, mark } = await model()
    await expect(reading.mark('one', true)).rejects.toThrow('Reading state is unavailable')
    reading.replace([record])
    await reading.acknowledge('one', 4, false)
    await reading.acknowledge('one', 4, true)
    expect(mark.mock.calls).toEqual([['one', { type: 'acknowledge', throughTurn: 4 }], ['one', { type: 'read', throughTurn: 4 }]])
    mark.mockResolvedValueOnce({ ok: false, error: new Error('Host refused') })
    await expect(reading.mark('one', true)).rejects.toThrow('Host refused')
    reading.disconnected()
    expect(reading.state.getSnapshot()).toEqual({ ready: false, items: { one: record } })
    await expect(reading.mark('one', true)).rejects.toThrow('Reading state is unavailable')
    expect(mark).toHaveBeenCalledTimes(3)
  })

  it('shares the native read-state context action and status dot across both workspace list modes', async () => {
    const source = await readFile(workspacePath, 'utf8')
    const registrations = new Map<string, { resolve: (target: { sessionId: string }) => Array<{ label: string; disabled: boolean; run: () => void }> }>()
    let unread = true, ready = true, allowed = true, archived = false
    const markSession = vi.fn()
    const status = { getSnapshot: () => new Map([['one', { completionUnread: unread }]]), readingReady: { getSnapshot: () => ready } }
    const register = vm.runInNewContext(declaration(source, 'registerSessionMenus') + ';registerSessionMenus')
    register({ locale: { bind: () => (key: string) => key }, effect: (effect: () => void) => effect(),
      contextMenus: { register: (entry: { id: string; resolve: (target: { sessionId: string }) => [] }) => registrations.set(entry.id, entry) },
      workspaces: { list: { getSnapshot: () => ({ archivedSessionIds: archived ? ['one'] : [], pinnedSessionIds: [] }) } },
      remoteAccess: { source: () => ({ getSnapshot: () => allowed }) }, uiSession: { sessionStatus: status }
    }, { markSession })
    const action = () => registrations.get('session.read-state')?.resolve({ sessionId: 'one' })
    expect(action()?.[0]?.label).toBe('menu.markRead')
    action()?.[0]?.run()
    expect(markSession).toHaveBeenLastCalledWith('one', false)
    unread = false
    expect(action()?.[0]?.label).toBe('menu.markUnread')
    action()?.[0]?.run()
    expect(markSession).toHaveBeenLastCalledWith('one', true)
    ready = false
    expect(action()?.[0]?.disabled).toBe(true)
    allowed = false
    expect(action()).toEqual([])
    allowed = true; archived = true
    expect(action()).toEqual([])
    const statuses = vm.runInNewContext(declaration(source, 'sessionStatuses') + ';sessionStatuses')
    expect(statuses({ completed: true, failed: false, running: false, runningSubagentCount: 0 }, (key: string) => key)).toEqual([{ state: 'done', label: 'status.unread' }])
    expect(statuses({ completed: false, failed: false, running: false, runningSubagentCount: 0 }, (key: string) => key)).toEqual([{ state: 'idle', label: 'status.idle' }])
    expect(source).toContain('ctx.uiSession.sessionStatus.mark(sessionId,unread)')
  })
})
