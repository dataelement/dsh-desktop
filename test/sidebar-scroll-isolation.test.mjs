// @vitest-environment jsdom
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { expect, it } from 'vitest'

const sidebar = await readFile('node_modules/@deepseek-ai/dsh-client-ui-sidebar/lib/client.js', 'utf8')
const workspace = await readFile('node_modules/@deepseek-ai/dsh-client-ui-workspace/lib/client.js', 'utf8')

function createScrollHandoff(source) {
  const start = source.indexOf('function createScrollHandoff()')
  // alpha.3 registers CSS factories after the module instead of an inline css constant.
  const end = source.indexOf('var SidebarRoot_module_css_default=', start)
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  return vm.runInNewContext(`${source.slice(start, end)}\ncreateScrollHandoff()`)
}

function trackScroll(element, { scrollHeight, clientHeight, scrollTop }) {
  let top = scrollTop
  const limit = Math.max(0, scrollHeight - clientHeight)
  Object.defineProperty(element, 'scrollHeight', { configurable: true, get: () => scrollHeight })
  Object.defineProperty(element, 'clientHeight', { configurable: true, get: () => clientHeight })
  Object.defineProperty(element, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: value => { top = Math.max(0, Math.min(value, limit)) }
  })
}

function mountedLists({ viewportTop, sessionTop }) {
  const viewport = document.createElement('div')
  const panel = document.createElement('button')
  const sessions = document.createElement('div')
  const row = document.createElement('button')
  viewport.append(panel, sessions)
  sessions.append(row)
  document.body.append(viewport)
  trackScroll(viewport, { scrollHeight: 800, clientHeight: 400, scrollTop: viewportTop })
  trackScroll(sessions, { scrollHeight: 600, clientHeight: 200, scrollTop: sessionTop })
  const listened = []
  const original = viewport.addEventListener.bind(viewport)
  viewport.addEventListener = (type, ...args) => {
    listened.push(type)
    return original(type, ...args)
  }
  const handoff = createScrollHandoff(sidebar)
  handoff.bindViewportRef(viewport)
  handoff.useSectionScroller().bindScrollerRef(sessions)
  return { viewport, panel, sessions, row, listened, handoff }
}

function wheel(target, deltaY) {
  target.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
}

it('leaves the session list where it is when the workbench list is wheeled past its end', () => {
  const { viewport, panel, sessions, listened } = mountedLists({ viewportTop: 400, sessionTop: 80 })
  wheel(panel, 120)
  wheel(panel, -50)
  expect(viewport.scrollTop).toBe(400)
  expect(sessions.scrollTop).toBe(80)
  expect(listened).not.toContain('wheel')
})

it('leaves the workbench list where it is when the session list is wheeled in either direction', () => {
  const { viewport, sessions, row } = mountedLists({ viewportTop: 120, sessionTop: 40 })
  wheel(row, 90)
  wheel(row, -30)
  expect(viewport.scrollTop).toBe(120)
  expect(sessions.scrollTop).toBe(40)
})

it('keeps the section scroller hook and survives an unmount without a wheel listener', () => {
  const handoff = createScrollHandoff(sidebar)
  const first = handoff.useSectionScroller()
  expect(handoff.useSectionScroller()).toBe(first)
  expect(typeof first.bindScrollerRef).toBe('function')
  expect(() => { first.bindScrollerRef(null); handoff.bindViewportRef(null) }).not.toThrow()
})

it('gives the workbench list and the session list separate bounded scrollports', () => {
  const scrollArea = sidebar.match(/"scrollArea":`([^`]+)`/)[1]
  const scrollRule = sidebar.match(new RegExp(String.raw`\.${scrollArea}\{([^}]+)\}`))[1]
  expect(scrollRule).toContain('overflow:hidden')
  expect(scrollRule).not.toContain('overflow:hidden auto')
  expect(scrollRule).toContain('grid-template-rows:8px max-content max-content 2px minmax(0,1fr)')
  expect(scrollRule).not.toContain('1.4fr')
  const panelList = sidebar.match(/"panelList":`([^`]+)`/)[1]
  const quickSwitcher = sidebar.match(/"quickSwitcher":`([^`]+)`/)[1]
  const regionArea = sidebar.match(/"regionArea":`([^`]+)`/)[1]
  expect(sidebar).toContain(`.hHd-Xa_root:not(.hHd-Xa_collapsed) .${scrollArea}>:not(.${quickSwitcher}):not(.${regionArea}){grid-area:3/2;max-height:50cqh;min-height:0;min-width:0;overflow:auto;overscroll-behavior:contain}`)
  expect(sidebar).toContain(`.${panelList}{flex-direction:column;flex:none;grid-area:3/2;`)
  expect(sidebar).not.toContain('addEventListener(`wheel`')
  expect(sidebar).not.toContain('scrollClamped')

  const listArea = workspace.match(/"listArea":`([^`]+)`/)[1]
  const listRules = [...workspace.matchAll(new RegExp(String.raw`\.${listArea}\{([^}]+)\}`, 'g'))].map(match => match[1])
  const scrolling = listRules.find(rule => rule.includes('overflow:hidden auto'))
  expect(scrolling).toContain('overscroll-behavior:contain')
  expect(workspace).toContain('.bhn1Oq_root:not(.bhn1Oq_rail){flex:1;min-height:0;max-height:none}')
  expect(workspace).not.toContain('max-height:100cqh')
  expect(workspace).not.toContain('scrollable:bottom')
  expect(workspace).not.toContain('overflow-y:hidden')
})
