import { readFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const projectRoot = path.resolve(import.meta.dirname, '..')

interface Registration {
  config: {
    name: string
    id?: string
    order?: number
    inject?: () => Record<string, unknown>
  }
  component: (props: Record<string, unknown>) => unknown
}

describe('DSH Desktop client slot occupants', () => {
  it('registers one occupant per brand seat and keeps the official name mark-free', async () => {
    const source = await readFile(
      path.join(projectRoot, 'packages', 'dsh-desktop-client-ui', 'client.js'),
      'utf8'
    )
    expect(source).not.toMatch(/Bisheng|enterprise\.work|dshEnterprise|desktop\.chatWork|remote\.skills|SharedCollection|WorkResource/)
    let definition: {
      factory: (require: (id: string) => unknown) => {
        apply: (ctx: unknown) => void
        inject: string[]
      }
    } | undefined
    const appended: Array<{ textContent?: string }> = []
    const removeStyle = vi.fn()
    let disposeStyle: (() => void) | undefined
    const document = {
      getElementById: vi.fn(() => null),
      createElement: vi.fn(() => ({ id: '', dataset: {}, textContent: '', remove: removeStyle })),
      head: { appendChild: (node: { textContent?: string }) => appended.push(node) }
    }
    const sandboxWindow = {
      dshDesktop: {
        getRepairDraft: vi.fn(),
        openRepairAgent: vi.fn(),
        openInFinder: vi.fn(async () => undefined)
      },
      confirm: vi.fn(() => true),
      alert: vi.fn(),
      __ModuleLoader__: {
        load: (value: typeof definition) => {
          definition = value
        }
      }
    }
    vm.runInNewContext(source, {
      document,
      navigator: { language: 'en-US' },
      window: sandboxWindow
    })

    expect(definition).toBeDefined()
    const createElement = (
      type: unknown,
      props: Record<string, unknown> | null,
      ...children: unknown[]
    ): { type: unknown; props: Record<string, unknown> } => ({
      type,
      props: { ...props, children }
    })
    const BrandWordmark = vi.fn()
    const plugin = definition!.factory((id) => {
      if (id === 'react') {
        return {
          createElement,
          useEffect: (effect: () => void | (() => void)) => effect(),
          useState: (initial: unknown) => [initial, vi.fn()]
        }
      }
      if (id === '@deepseek-ai/dsh-client-ui-primitives/client') {
        return { BrandWordmark }
      }
      throw new Error(`Unexpected client dependency: ${id}`)
    })

    const registrations: Registration[] = []
    const slots = {
      inject: (_name: string, callback: () => unknown): unknown => {
        const result = callback()
        if (result && typeof result === 'object' && Symbol.iterator in result) {
          for (const _entry of result as Iterable<unknown>) void _entry
        }
        return result
      },
      register: (
        config: Registration['config'],
        component: Registration['component']
      ): (() => void) => {
        registrations.push({ config, component })
        return () => undefined
      }
    }
    const overrideTokens = vi.fn(() => () => undefined)
    const deleteSession = vi.fn(async () => undefined)
    plugin.apply({
      slots,
      theme: { overrideTokens },
      locale: { register: () => () => undefined, bind: () => (key: string) => key },
      effect: (setup: () => (() => void) | undefined) => { disposeStyle = setup() },
      get: (name: string) => {
        if (name === 'uiWorkspace') return { deleteSession }
        if (name === 'sessions') return {
          list: { getSnapshot: () => ({ byId: { one: { cwd: 'D:\\工作区\\项目' } } }) }
        }
        return undefined
      }
    })
    expect(overrideTokens).toHaveBeenCalledWith('dsh-desktop-client-ui', expect.objectContaining({
      '--dsw-alias-bg-base': { light: 'var(--dsw-static-neutral-bluish-00)', dark: 'var(--dsw-static-neutral-bluish-900)' }
    }))

    expect(plugin.inject).toEqual(['locale', 'slots', 'sessions', 'uiWorkspace', 'configForms', 'sidebarRight', 'sidebarRightTabs', 'theme'])
    expect(registrations.map(({ config }) => config.name)).toEqual([
      'conversation.input.dock',
      'settings.launcher',
      'settings.sidebar.footer',
      'sidebar.brand.mark',
      'sidebar.brand.name',
      'conversation.hero.brand.mark',
      'sidebar.workspaces.session.menu.item',
      'sidebar.workspaces.session.menu.item'
    ])
    expect(source).not.toContain('desktop-unread-session')
    const sessionMenus = registrations.filter(({ config }) => config.name === 'sidebar.workspaces.session.menu.item')
    expect(sessionMenus.map(({ config }) => config.id)).toEqual([
      'desktop-delete-session',
      'desktop-open-session-folder'
    ])
    const useMenuOpenState = () => [false, vi.fn()] as const
    const deletion = sessionMenus[0]
    const folder = sessionMenus[1]
    if (!deletion || !folder) throw new Error('Expected the delete and open-folder session menus')
    const deletionNode = deletion.component({
      ...deletion.config.inject?.(),
      sessionId: 'one',
      displayTitle: '标题',
      useMenuOpenState
    }) as { props: { onSelect: () => void } }
    deletionNode.props.onSelect()
    expect(sandboxWindow.confirm).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(deleteSession).toHaveBeenCalledWith('one'))
    const folderNode = folder.component({
      ...folder.config.inject?.(),
      sessionId: 'one',
      useMenuOpenState
    }) as { props: { onSelect: () => void } }
    folderNode.props.onSelect()
    await vi.waitFor(() => expect(sandboxWindow.dshDesktop.openInFinder).toHaveBeenCalledWith('D:\\工作区\\项目'))
    const enterprise = registrations.find(({ config }) => config.name === 'settings.sidebar.footer')
    expect(enterprise?.config.id).toBe('desktop-enterprise-entry')
    const entry = enterprise!.component({ t: () => '团队部署与支持' }) as { type: unknown; props: Record<string, unknown> }
    expect(entry.type).toBe('a')
    expect(entry.props.href).toBe('https://dshdesktop.com/zh/enterprise/?utm_source=dsh_desktop&utm_medium=app&utm_content=settings')
    expect(entry.props.target).toBe('_blank')
    expect(entry.props.rel).toBe('noopener noreferrer')
    expect(entry.props.children).toContain('团队部署与支持')
    // Desktop toolbar styles have an owned lifetime; branding stays in currentColor.
    expect(appended).toHaveLength(1)
    expect(appended[0]?.textContent).toContain("[data-dsh-preset-search]")
    expect(appended[0]?.textContent).toContain("[data-dsh-market-nav-icon] span[class*=\"navIcon\"]")
    expect(appended[0]?.textContent).toContain("[data-dsh-better-sidebar-settings-nav] span[class*=\"navIcon\"]")
    const tooltipCss = appended[0]?.textContent ?? ''
    expect(tooltipCss).toContain('body:not([data-ds-dark-theme])')
    expect(tooltipCss).toContain('--dsw-alias-tooltip-bg: var(--dsw-static-neutral-bluish-00)')
    expect(tooltipCss).toContain('--dsw-alias-tooltip-label: var(--dsw-alias-label-primary)')
    expect(tooltipCss).toContain('--dsw-alias-tooltip-key-bg: color-mix(in srgb, var(--dsw-alias-tooltip-bg), black 8%)')
    expect(tooltipCss).toContain('[role="tooltip"][data-side]')
    expect(tooltipCss).toContain('border: 1px solid var(--dsw-alias-border-l2)')
    expect(tooltipCss).not.toContain('body[data-ds-dark-theme]')
    disposeStyle?.()
    expect(removeStyle).toHaveBeenCalledOnce()

    const sidebarName = registrations.find(
      ({ config }) => config.name === 'sidebar.brand.name'
    )!.component({}) as { type: unknown; props: Record<string, unknown> }
    expect(sidebarName.type).toBe(BrandWordmark)
    expect(sidebarName.props.includeMark).toBe(false)

    const sidebarMark = registrations.find(
      ({ config }) => config.name === 'sidebar.brand.mark'
    )!.component({ size: 24 }) as { type: unknown; props: Record<string, unknown> }
    const renderMark = sidebarMark.type as (props: Record<string, unknown>) => { type: unknown; props: Record<string, unknown> }
    const sidebarSvg = renderMark(sidebarMark.props)
    expect(sidebarSvg.type).toBe('svg')
    expect(sidebarSvg.props.height).toBe(17)
    const [markPath] = sidebarSvg.props.children as Array<{ type: unknown; props: Record<string, unknown> }>
    if (!markPath) throw new Error('Expected the sidebar brand SVG path')
    expect(markPath.type).toBe('path')
    expect(markPath.props.fill).toBe('currentColor')

    const heroMark = registrations.find(
      ({ config }) => config.name === 'conversation.hero.brand.mark'
    )!.component({ size: 34, className: 'hero-mark' }) as { type: unknown; props: Record<string, unknown> }
    expect(heroMark.type).toBe(sidebarMark.type)
    for (const size of [24, 34, 48]) {
      const heroSvg = renderMark({ ...heroMark.props, size })
      expect(heroSvg.type).toBe('svg')
      expect(heroSvg.props).toMatchObject({ width: size, height: size, className: 'hero-mark', viewBox: sidebarSvg.props.viewBox })
      expect(heroSvg.props.children).toEqual(sidebarSvg.props.children)
    }
  })
})
