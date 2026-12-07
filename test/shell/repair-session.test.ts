import { describe, expect, it } from 'vitest'
import { RepairDrafts } from '../../src/main/repair-drafts'
import { applyRepairNavigation, sidebarRepairPrompt, REPAIR_NAVIGATION_KEY, REPAIR_SESSION_KEY } from '../../src/main/shell/repair-session'

describe('repair session navigation', () => {
  it('replaces an earlier navigation intent when repair is requested again', () => {
    const values = new Map<string, string>([[REPAIR_NAVIGATION_KEY, '{stale']])
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) }
    }
    const drafts = new RepairDrafts()
    for (const sessionId of ['repair-1', 'repair-2']) {
      applyRepairNavigation({ storage, drafts, sessionId, prompt: 'Diagnose only', rememberReturn: false })
      expect(JSON.parse(values.get(REPAIR_NAVIGATION_KEY) ?? 'null')).toEqual({ sessionId, createdAt: expect.any(Number) })
      expect(JSON.parse(values.get(REPAIR_SESSION_KEY) ?? 'null')).toEqual({ sessionId })
      expect(drafts.get(sessionId).text).toBe('Diagnose only')
    }
  })

  it('remembers the previous session and leaves an unsent draft', () => {
    const storage = new Map<string, string>([[REPAIR_SESSION_KEY, JSON.stringify({ sessionId: 'work-session' })]])
    const drafts = new RepairDrafts()
    applyRepairNavigation({
      storage: {
        getItem: key => storage.get(key) ?? null,
        setItem: (key, value) => { storage.set(key, value) },
        removeItem: key => { storage.delete(key) }
      },
      drafts,
      sessionId: 'repair-1',
      prompt: sidebarRepairPrompt('zh', ['[desktop-plugin] demo (client): missing export']),
      rememberReturn: true,
      previousSessionId: 'old-repair'
    })
    expect(storage.get(REPAIR_SESSION_KEY)).toBe(JSON.stringify({ sessionId: 'repair-1' }))
    expect(JSON.parse(storage.get(REPAIR_NAVIGATION_KEY) ?? 'null')).toEqual({ sessionId: 'repair-1', createdAt: expect.any(Number) })
    expect(storage.get('dsh.desktop.repair-return-navigation.v1')).toContain('work-session')
    const draft = drafts.get('repair-1')
    expect(draft.text).toContain('[desktop-plugin] demo (client): missing export')
    expect(typeof draft.token).toBe('string')
    expect(drafts.acknowledge('repair-1', draft.token ?? '')).toBe(true)
    expect(drafts.get('repair-1').text).toBeUndefined()
  })
})