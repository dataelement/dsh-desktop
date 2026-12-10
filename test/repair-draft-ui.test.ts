// @vitest-environment jsdom
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { resolve } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

async function load(bridge: unknown) {
  const registrations = new Map<string, (props: unknown) => unknown>()
  const effects: Array<() => unknown> = []
  const cells: Array<{ value?: unknown; current?: unknown } | undefined> = []
  let cursor = 0
  document.head.replaceChildren()
  const dom = { window }
  let definition: { factory: (require: (name: string) => unknown) => { apply: (ctx: unknown) => void } } | undefined
  vm.runInNewContext(await readFile(resolve('packages/dsh-desktop-client-ui/client.js'), 'utf8'), {
    window: { dshDesktop: bridge, __ModuleLoader__: { load: (value: typeof definition) => { definition = value } } },
    document: dom.window.document, console
  })
  const plugin = definition!.factory(name => name === 'react' ? {
    createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }),
    useEffect: (effect: () => unknown) => { effects.push(effect) },
    useState: (initial: unknown) => {
      const index = cursor++
      const cell = cells[index] ?? { value: initial }
      cells[index] = cell
      return [cell.value, (next: unknown) => {
        cell.value = typeof next === 'function' ? (next as (value: unknown) => unknown)(cell.value) : next
      }]
    },
    useRef: (current: unknown) => {
      const index = cursor++
      const cell = cells[index] ?? { current }
      cells[index] = cell
      return cell
    }
  } : { Tooltip: 'Tooltip' })
  plugin.apply({
    theme: { overrideTokens: () => () => undefined },
    slots: {
      inject: (_name: string, callback: () => unknown) => {
        const result = callback()
        if (result && typeof result === 'object' && Symbol.iterator in result) Array.from(result as Iterable<unknown>)
      },
      register: (config: { id?: string }, component: (props: unknown) => unknown) => { if (config.id) registrations.set(config.id, component) }
    },
    locale: { register: () => undefined, bind: () => (key: string) => key }, effect: (callback: () => unknown) => callback()
  })
  return { registrations, effects, dom, resetHooks: () => { cursor = 0 } }
}

describe('repair draft admission', () => {
  it('styles desktop utility buttons without changing other footer contributions', async () => {
    const { dom } = await load({ openRepairAgent: vi.fn(), openMobilePairing: vi.fn() })
    try {
      const { document } = dom.window
      document.body.innerHTML = '<div data-slot="settings.launcher.action"><button id="other">Long plugin action</button><div data-dsh-desktop-utilities data-wide="false"><button id="repair">Repair</button></div></div>'
      const button = document.querySelector('#repair')!
      const group = document.querySelector('[data-dsh-desktop-utilities]')!
      const style = dom.window.getComputedStyle(button)
      expect(style.display).toBe('inline-flex')
      expect(style.width).toBe('32px')
      expect(style.height).toBe('32px')
      expect(style.borderTopWidth).toBe('0px')
      expect(style.borderRadius).toBe('8px')
      expect(dom.window.getComputedStyle(group).gap).toBe('4px')
      expect(dom.window.getComputedStyle(group).flexDirection).toBe('column')
      expect(dom.window.getComputedStyle(document.querySelector('#other')!).width).not.toBe('32px')
    } finally {
      dom.window.document.body.replaceChildren()
    }
  })
  it.each([['empty', '', [], true], ['existing text', 'my question', [], false], ['attachment', '', ['file'], false]] as const)(
    'prefills only an untouched empty composer (%s)', async (_name, text, attachments, shouldInsert) => {
      const bridge = { getRepairDraft: vi.fn(async () => ({ text: 'Please diagnose this issue.', token: 't' })), acknowledgeRepairDraft: vi.fn(async () => ({ ok: true })) }
      const { registrations, effects } = await load(bridge)
      const span = { start: 0, end: 0, draftRev: 0 }
      const actions = { captureInsertion: vi.fn(() => span), insertText: vi.fn(() => true), persistDraft: vi.fn(), submit: vi.fn() }
      registrations.get('desktop-repair-draft')!({ session: { sessionId: 's' }, input: { draft: text, attachmentIds: attachments, phase: 'plain' }, inputActions: actions })
      effects[0]!()
      await vi.waitFor(() => expect(bridge.acknowledgeRepairDraft).toHaveBeenCalledWith('s', 't'))
      expect(actions.insertText).toHaveBeenCalledTimes(shouldInsert ? 1 : 0)
      if (shouldInsert) expect(actions.insertText).toHaveBeenCalledWith('Please diagnose this issue.', span)
      expect(actions.submit).not.toHaveBeenCalled()
    }
  )
  it('rejects a draft whose editor revision changed while IPC was pending', async () => {
    const bridge = { getRepairDraft: vi.fn(async () => ({ text: 'repair', token: 't' })), acknowledgeRepairDraft: vi.fn(async () => ({ ok: true })) }
    const { registrations, effects } = await load(bridge)
    const actions = { captureInsertion: () => ({ draftRev: 0 }), insertText: vi.fn(() => false), persistDraft: vi.fn(), submit: vi.fn() }
    registrations.get('desktop-repair-draft')!({ session: { sessionId: 's' }, input: { draft: '', attachmentIds: [], phase: 'plain' }, inputActions: actions })
    effects[0]!()
    await vi.waitFor(() => expect(bridge.acknowledgeRepairDraft).toHaveBeenCalled())
    expect(actions.insertText).toHaveBeenCalledOnce()
    expect(actions.persistDraft).not.toHaveBeenCalled()
    expect(actions.submit).not.toHaveBeenCalled()
  })
  it('renders an accessible wrench beside the phone and routes the two actions separately', async () => {
    const bridge = { openRepairAgent: vi.fn(async () => ({ ok: true })), openMobilePairing: vi.fn(async () => undefined) }
    const { registrations } = await load(bridge)
    const view = registrations.get('desktop-utilities')!({ t: (key: string) => key, wide: true }) as {
      children: Array<{ type: string; props: Record<string, unknown>; children: Array<{ type: string; props: Record<string, unknown>; children: unknown[] }> }>
    }
    const actions = view.children[0]
    expect(actions?.props['data-dsh-desktop-utility-actions']).toBe(true)
    const [tooltip, phone] = actions?.children ?? []
    const repair = tooltip?.children[0] as typeof phone
    expect(tooltip?.type).toBe('Tooltip')
    expect(tooltip?.props).toMatchObject({ label: 'description', side: 'top', align: 'end', portal: true, maxWidth: 280, delayMs: 0, focusDelayMs: 0 })
    expect(repair?.props['data-dsh-repair-entry']).toBe(true)
    expect(phone?.props['data-dsh-mobile-entry']).toBe(true)
    expect(repair?.props['aria-label']).toBe('open')
    expect(repair?.props['aria-description']).toBe('description')
    expect(repair?.props.title).toBeUndefined()
    expect(repair?.children[0]).toMatchObject({ type: 'svg', props: { width: 18, height: 18, viewBox: '0 0 24 24' } })
    expect(phone?.children[0]).toMatchObject({ type: 'svg', props: { width: 18, height: 18, viewBox: '0 0 24 24' } })
    expect(repair?.children).not.toContain('open')
    ;(repair?.props.onClick as () => void)()
    await vi.waitFor(() => expect(bridge.openRepairAgent).toHaveBeenCalledOnce())
    ;(phone?.props.onClick as () => void)()
    await vi.waitFor(() => expect(bridge.openMobilePairing).toHaveBeenCalledOnce())
  })
  it('places a mobile pairing failure on its own row under the utility buttons', async () => {
    const message = '手机连接端口仍被占用。请关闭另一个桌面端后再试。'
    const bridge = {
      openRepairAgent: vi.fn(async () => ({ ok: true })),
      openMobilePairing: vi.fn(async () => ({ ok: false, error: message }))
    }
    const { registrations, resetHooks, dom } = await load(bridge)
    interface UtilityNode { props: Record<string, unknown>; children?: UtilityNode[] }
    const render = () => {
      resetHooks()
      return registrations.get('desktop-utilities')!({ t: (key: string) => key, wide: true }) as { children: UtilityNode[] }
    }
    const first = render()
    const phone = first.children[0]?.children?.[1]
    ;(phone?.props.onClick as () => void)()
    await vi.waitFor(() => expect(bridge.openMobilePairing).toHaveBeenCalledOnce())
    await vi.waitFor(() => {
      const pending = render()
      expect(pending.children.some(child => child?.props['data-dsh-utility-error'] === true)).toBe(true)
    })
    const failed = render()
    const actions = failed.children[0]
    const alert = failed.children[1]
    expect(actions?.props['data-dsh-desktop-utility-actions']).toBe(true)
    expect(actions?.children?.some(child => child.props['data-dsh-utility-error'] === true)).toBe(false)
    expect(actions?.children?.[0]?.children?.[0]?.props['data-dsh-repair-entry']).toBe(true)
    expect(actions?.children?.[1]?.props['data-dsh-mobile-entry']).toBe(true)
    expect(alert?.props['data-dsh-utility-error']).toBe(true)
    expect(alert?.props.role).toBe('alert')
    expect(alert?.children).toEqual([message])
    expect(actions?.children?.[1]?.props.title).toBe('phone')
    const css = document.getElementById('dsh-desktop-preset-toolbar-style')?.textContent ?? ''
    expect(css).not.toContain('data-dsh-sidebar-settings')
    expect(css).not.toContain('display:contents')
    document.body.innerHTML = '<div data-dsh-desktop-utilities data-wide="true" data-has-error="true"><div data-dsh-desktop-utility-actions></div><span id="error" data-dsh-utility-error>端口仍被占用</span></div>'
    const utilities = document.querySelector('[data-dsh-desktop-utilities]')!
    expect(dom.window.getComputedStyle(utilities).flexDirection).toBe('column')
    expect(dom.window.getComputedStyle(utilities).display).not.toBe('contents')
    expect(dom.window.getComputedStyle(document.querySelector('#error')!).maxWidth).toBe('11rem')
    document.body.replaceChildren()
  })
  it('keeps a collapsed phone failure on the phone button and shows the sentence again when expanded', async () => {
    const message = '手机桥没有启动。'
    const bridge = {
      openRepairAgent: vi.fn(async () => ({ ok: true })),
      openMobilePairing: vi.fn(async () => ({ ok: false, error: message })),
      getMobileStatus: vi.fn(async () => ({ connected: true }))
    }
    const { registrations, effects, resetHooks } = await load(bridge)
    interface UtilityNode { props: Record<string, unknown>; children?: UtilityNode[] }
    const render = (wide: boolean) => {
      resetHooks()
      return registrations.get('desktop-utilities')!({ t: (key: string) => key, wide }) as { children: UtilityNode[] }
    }
    const before = effects.length
    render(false)
    effects[before]!()
    await vi.waitFor(() => {
      const view = render(false)
      expect(view.children[0]?.children?.[1]?.props['data-dsh-mobile-entry']).toBe(true)
    })
    const collapsed = render(false)
    const repair = collapsed.children[0]?.children?.[0]
    const phone = collapsed.children[0]?.children?.[1]
    expect(phone?.props['data-dsh-mobile-entry']).toBe(true)
    ;(phone?.props.onClick as () => void)()
    await vi.waitFor(() => {
      const hinted = render(false)
      expect(hinted.children[0]?.children?.[1]?.props.title).toBe(message)
    })
    const hinted = render(false)
    expect(hinted.children.some(child => child?.props?.['data-dsh-utility-error'] === true)).toBe(false)
    expect(hinted.children[0]?.children?.[0]?.props.label).toBe('description')
    expect(repair?.props.label).toBe('description')
    const expanded = render(true)
    const alert = expanded.children[1]
    expect(alert?.props['data-dsh-utility-error']).toBe(true)
    expect(alert?.children).toEqual([message])
    expect(expanded.children[0]?.children?.[1]?.props.title).toBe('phoneManage')
  })
  it('does not move a hidden phone failure onto the repair button', async () => {
    const message = '手机桥没有启动。'
    const bridge = {
      openRepairAgent: vi.fn(async () => ({ ok: true })),
      openMobilePairing: vi.fn(async () => ({ ok: false, error: message }))
    }
    const { registrations, resetHooks } = await load(bridge)
    interface UtilityNode { props: Record<string, unknown>; children?: UtilityNode[] }
    const render = (wide: boolean) => {
      resetHooks()
      return registrations.get('desktop-utilities')!({ t: (key: string) => key, wide }) as { children: UtilityNode[] }
    }
    const phone = render(true).children[0]?.children?.[1]
    ;(phone?.props.onClick as () => void)()
    await vi.waitFor(() => {
      const expanded = render(true)
      expect(expanded.children[1]?.children).toEqual([message])
    })
    const collapsed = render(false)
    expect(collapsed.children[0]?.children?.some(child => child?.props?.['data-dsh-mobile-entry'] === true)).toBe(false)
    expect(collapsed.children.some(child => child?.props?.['data-dsh-utility-error'] === true)).toBe(false)
    expect(collapsed.children[0]?.children?.[0]?.props.label).toBe('description')
    const expanded = render(true)
    expect(expanded.children[1]?.children).toEqual([message])
  })
  it('does not persist a rejected revision or apply a draft after unmount', async () => {
    let finish: (value: { text: string; token: string }) => void = () => undefined
    const bridge = { getRepairDraft: () => new Promise(resolve => { finish = resolve }), acknowledgeRepairDraft: vi.fn() }
    const { registrations, effects } = await load(bridge)
    const actions = { captureInsertion: () => ({ draftRev: 0 }), insertText: vi.fn(() => false), persistDraft: vi.fn() }
    registrations.get('desktop-repair-draft')!({ session: { sessionId: 's' }, input: { draft: '', attachmentIds: [], phase: 'plain' }, inputActions: actions })
    const dispose = effects[0]!() as () => void
    dispose()
    finish({ text: 'repair', token: 't' })
    await Promise.resolve()
    expect(actions.insertText).not.toHaveBeenCalled()
    expect(bridge.acknowledgeRepairDraft).not.toHaveBeenCalled()
  })
})
