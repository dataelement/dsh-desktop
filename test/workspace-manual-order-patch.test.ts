import { readFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { projectRoot } from './patch-path'

const workspacePath = path.join(projectRoot, 'node_modules/@deepseek-ai/dsh-client-ui-workspace/lib/client.js')

function declaration(source: string, name: string): string {
  const tree = ts.createSourceFile('client.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  let result: string | undefined
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) result = node.getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  if (result === undefined) throw new Error('Missing installed declaration: ' + name)
  return result
}

function persistEffect(source: string): string {
  const tree = ts.createSourceFile('client.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  let result: string | undefined
  const visit = (node: ts.Node): void => {
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      const text = node.getText(tree)
      if (text.includes('ids.some') && text.includes('syncSessionOrders') && text.includes('changed[key]')) result = text
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  if (result === undefined) throw new Error('Missing installed persist effect')
  return result
}

type Summaries = Record<string, { updatedAt: number }>

type ViewDraft = {
  orderBy: 'manual' | 'updated'
  sessionOrderByAccount: Record<string, string[]>
}

type OrderSource = {
  members: Record<string, string[]>
  summaries: Summaries
  rowState: { pinnedSessionIds?: string[]; archivedSessionIds?: string[] }
}

type ViewActions = {
  syncSessionOrders: (draft: ViewDraft, orders: Record<string, readonly string[]>) => void
  placeForkOrder: (
    draft: ViewDraft,
    childId: string,
    sourceId: string,
    accountKeys: string[],
    source: OrderSource,
  ) => void
}

async function readWorkspace(): Promise<string> {
  return readFile(workspacePath, 'utf8')
}

async function loadReconcile(): Promise<(
  memberIds: string[],
  savedOrder: string[] | undefined,
  summaries: Summaries,
  rowState?: { pinnedSessionIds?: string[]; archivedSessionIds?: string[] },
) => string[]> {
  const source = await readWorkspace()
  return vm.runInNewContext(
    declaration(source, 'orderByRecency') + declaration(source, 'reconcileManualOrder') + ';reconcileManualOrder',
  ) as (
    memberIds: string[],
    savedOrder: string[] | undefined,
    summaries: Summaries,
    rowState?: { pinnedSessionIds?: string[]; archivedSessionIds?: string[] },
  ) => string[]
}

async function loadViewActions(): Promise<ViewActions> {
  const source = await readWorkspace()
  const store = vm.runInNewContext(
    declaration(source, 'orderByRecency')
      + declaration(source, 'reconcileManualOrder')
      + declaration(source, 'copySessionOrders')
      + declaration(source, 'createWorkspaceViewStore')
      + ';createWorkspaceViewStore()',
    { _deepseek_ai_dsh_client_store: { defineStore: (definition: { actions: ViewActions }) => definition } },
  ) as { actions: ViewActions }
  return store.actions
}

async function runPersist(input: {
  phase?: string
  workspaceReady?: boolean
  orderBy?: 'manual' | 'updated'
  activeSessionOrders: Record<string, readonly string[]>
  sessionOrderByAccount: Record<string, readonly string[]>
}): Promise<Record<string, readonly string[]> | undefined> {
  const source = await readWorkspace()
  let written: Record<string, readonly string[]> | undefined
  const persist = vm.runInNewContext('(' + persistEffect(source) + ')', {
    list: { phase: input.phase ?? 'ready' },
    workspaceReady: input.workspaceReady ?? true,
    workspacePhase: 'ready',
    orderBy: input.orderBy ?? 'manual',
    activeSessionOrders: input.activeSessionOrders,
    sessionOrderByAccount: input.sessionOrderByAccount,
    actions: {
      syncSessionOrders: (changed: Record<string, readonly string[]>) => {
        written = changed
      },
    },
  }) as () => void
  persist()
  return written
}

describe('manual workspace order for newly arrived sessions', () => {
  it('places an unsaved session ahead of the dragged order, matching a desktop new session', async () => {
    const reconcileManualOrder = await loadReconcile()
    const summaries = {
      oldA: { updatedAt: 10 },
      oldB: { updatedAt: 20 },
      arrived: { updatedAt: 30 },
    }
    expect(reconcileManualOrder(['oldA', 'oldB', 'arrived'], ['oldA', 'oldB'], summaries)).toEqual([
      'arrived',
      'oldA',
      'oldB',
    ])
  })

  it('keeps pinned sessions ahead of a newly arrived session and archived sessions last', async () => {
    const reconcileManualOrder = await loadReconcile()
    const summaries = {
      pinned: { updatedAt: 1 },
      oldA: { updatedAt: 10 },
      arrived: { updatedAt: 30 },
      archivedNew: { updatedAt: 40 },
    }
    expect(reconcileManualOrder(
      ['pinned', 'oldA', 'arrived', 'archivedNew'],
      ['oldA'],
      summaries,
      { pinnedSessionIds: ['pinned'], archivedSessionIds: ['archivedNew'] },
    )).toEqual(['pinned', 'arrived', 'oldA', 'archivedNew'])
  })

  it('sorts several unsaved sessions by recency before the saved order', async () => {
    const reconcileManualOrder = await loadReconcile()
    const summaries = {
      oldA: { updatedAt: 10 },
      olderNew: { updatedAt: 20 },
      newerNew: { updatedAt: 30 },
    }
    expect(reconcileManualOrder(['oldA', 'olderNew', 'newerNew'], ['oldA'], summaries)).toEqual([
      'newerNew',
      'olderNew',
      'oldA',
    ])
  })

  it('writes the displayed order when a newly arrived session is missing from the saved order', async () => {
    const displayed = ['arrived', 'oldA', 'oldB']
    await expect(runPersist({
      activeSessionOrders: { workspace: displayed },
      sessionOrderByAccount: { workspace: ['oldA', 'oldB'] },
    })).resolves.toEqual({ workspace: displayed })
  })

  it('does not rewrite the saved order when every displayed session is already saved', async () => {
    await expect(runPersist({
      activeSessionOrders: { workspace: ['oldA', 'oldB'] },
      sessionOrderByAccount: { workspace: ['oldA', 'oldB'] },
    })).resolves.toBeUndefined()
  })

  it('places a fork above its source after supplementation already saved it at the front', async () => {
    const reconcileManualOrder = await loadReconcile()
    const actions = await loadViewActions()
    const summaries = {
      oldA: { updatedAt: 10 },
      oldB: { updatedAt: 20 },
      child: { updatedAt: 30 },
    }
    const members = ['oldA', 'oldB', 'child']
    const displayed = reconcileManualOrder(members, ['oldA', 'oldB'], summaries)
    expect(displayed).toEqual(['child', 'oldA', 'oldB'])

    const draft: ViewDraft = {
      orderBy: 'manual',
      sessionOrderByAccount: { workspace: ['oldA', 'oldB'] },
    }
    const written = await runPersist({
      activeSessionOrders: { workspace: displayed },
      sessionOrderByAccount: draft.sessionOrderByAccount,
    })
    expect(written).toEqual({ workspace: displayed })
    actions.syncSessionOrders(draft, written ?? {})
    expect(draft.sessionOrderByAccount.workspace).toEqual(['child', 'oldA', 'oldB'])

    actions.placeForkOrder(draft, 'child', 'oldB', ['workspace'], {
      members: { workspace: members },
      summaries,
      rowState: {},
    })
    expect(draft.sessionOrderByAccount.workspace).toEqual(['oldA', 'child', 'oldB'])
  })

  it('keeps unsaved members when placing a fork whose saved order is partial', async () => {
    const actions = await loadViewActions()
    const summaries = {
      oldA: { updatedAt: 10 },
      oldB: { updatedAt: 20 },
      missing: { updatedAt: 25 },
      child: { updatedAt: 30 },
    }
    const draft: ViewDraft = {
      orderBy: 'manual',
      sessionOrderByAccount: { workspace: ['child', 'oldB'] },
    }
    actions.placeForkOrder(draft, 'child', 'oldB', ['workspace'], {
      members: { workspace: ['oldA', 'oldB', 'missing', 'child'] },
      summaries,
      rowState: {},
    })
    expect(draft.sessionOrderByAccount.workspace).toEqual(['missing', 'oldA', 'child', 'oldB'])
  })
})
