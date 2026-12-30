// @vitest-environment jsdom
// 0.3.0-rc.4 lacks an assistant-only prose + copy extension. Retire these
// patches together when the upstream renderer supports both operations.
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import * as jsx from 'react/jsx-runtime'
import * as dom from 'react-dom'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect, vi } from 'vitest'

function load(name, modules = {}, writeText) {
  const chunks = {}
  const window = { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, __ModuleLoader__: { load({ chunk, factory }) {
    chunks[chunk ?? 'main'] = factory(id => chunks[id.slice(2)] ?? modules[id] ?? {
      react: React, 'react/jsx-runtime': jsx, 'react-dom': dom,
      '@deepseek-ai/dsh-client-store': {}, '@tanstack/react-virtual': {}
    }[id])
  } } }
  const source = readFileSync(new URL('../node_modules/@deepseek-ai/dsh-client-ui-' + name + '/lib/client.js', import.meta.url), 'utf8')
  // The package exports the plugin, not its internal view components.
  vm.runInNewContext(name === 'chat'
    ? source.replace('exports.apply=apply;', 'exports.registerChatNodeRenderers=registerChatNodeRenderers;')
    : source, { window, document, navigator: { clipboard: { writeText } }, queueMicrotask, URL, TextDecoder, TextEncoder, setTimeout, clearTimeout })
  return chunks.main
}

const primitives = load('primitives')
const token = start => ({ start, end: start + 3, content: React.createElement('button', {}, 'X'), copyText: 'X' })
const markup = (text, inlineRanges, streaming = false) => renderToStaticMarkup(
  React.createElement(primitives.MarkdownText, { text, labels: {}, inlineRanges, streaming }))

describe('assistant Markdown inline extension', () => {
  it('does not change plain text without a contribution', () => {
    expect(markup('abc')).toContain('<p>abc</p>')
    expect(primitives.markdownInlineCopy('abc')).toBe('abc')
  })

  it('validates offsets and excludes code and link children for both display and copy', () => {
    const text = 'abc def `abc` [abc](https://example.org)'
    const ranges = [token(-1), token(0), token(1), token(4), token(9), token(15), token(100)]
    expect(markup(text, ranges).match(/<button>X<\/button>/g)).toHaveLength(2)
    expect(primitives.markdownInlineCopy(text, ranges)).toBe('X X `abc` [abc](https://example.org)')
  })

  it.each(['&#91;a] ', '&lbrack;a] ', '\\[a] ', '&#x1f4da; \\* &#91;a] '])('maps the authored span after %s', prefix => {
    const text = prefix + '[a] [a]'
    const ranges = [token(prefix.length), token(prefix.length + 4)]
    for (const streaming of [false, true]) {
      expect(markup(text, ranges, streaming)).toContain('[a] <button>X</button> <button>X</button>')
    }
    expect(primitives.markdownInlineCopy(text, ranges)).toBe(prefix + 'X X')
  })

  it.each(['- item\n    body abc', '1. item\r\n    - list\r\n      body abc', '> quote\n> body abc'])('maps continuation text in %s', text => {
    const ranges = [token(text.indexOf('abc'))]
    for (const streaming of [false, true]) {
      expect(markup(text, ranges, streaming)).toContain('body <button>X</button>')
    }
    expect(primitives.markdownInlineCopy(text, ranges)).toBe(text.replace('abc', 'X'))
  })

  it('applies absolute offsets in the first and last streaming blocks', () => {
    const text = 'abc\n\nline 2\n\nline 3\n\nabc'
    expect(markup(text, [token(0), token(text.length - 3)], true).match(/<button>X<\/button>/g)).toHaveLength(2)
  })
})

const h = React.createElement

async function withRoot(run) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  try {
    await run(host, element => act(async () => root.render(element)))
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
}

it('keeps the selected duplicate through emphasis reparsing and frozen streaming blocks', async () => {
  await withRoot(async (host, render) => {
    const start = '**A &amp; *\\* abc abc'
    const ranges = [token(start.lastIndexOf('abc'))]
    const labels = {}
    const frame = (text, streaming = true, inlineRanges = ranges) =>
      render(h(primitives.MarkdownText, { text, labels, inlineRanges, streaming }))
    await frame(start)
    expect(host.textContent).toContain('abc X')
    expect(host.querySelector('strong em')).toBeNull()
    const closed = start + '***'
    await frame(closed)
    expect(host.querySelector('strong em')?.textContent).toBe('* abc X')
    expect(host.querySelector('strong')?.textContent).toBe('A & * abc X')
    const body = closed + '\n\n- list\n    abc\n\n> quote\n> abc'
    await frame(body)
    expect(host.querySelectorAll('button')).toHaveLength(1)
    const all = [...ranges, token(body.indexOf('abc', closed.length)), token(body.lastIndexOf('abc'))]
    for (const streaming of [true, false]) {
      await frame(body, streaming, all)
      expect(host.querySelectorAll('button')).toHaveLength(3)
      expect(host.querySelector('strong em')?.textContent).toBe('* abc X')
      expect(host.querySelector('li button')?.textContent).toBe('X')
      expect(host.querySelector('blockquote button')?.textContent).toBe('X')
    }
    expect(primitives.markdownInlineCopy(body, all)).toBe('**A &amp; *\\* abc X***\n\n- list\n    X\n\n> quote\n> X')
  })
})

it('copies via the mounted action with the registered slots, including shadowing and remount', async () => {
  const writeText = vi.fn(async () => {})
  const ui = load('primitives', {}, writeText)
  const chat = load('chat', {
    '@deepseek-ai/dsh-client-ui-primitives/client': ui,
    '@deepseek-ai/dsh-client-store': { createSnapshotStore: () => ({}) }
  })
  const { SlotCore } = load('slots')
  const slots = new SlotCore()
  const nodeSlot = 'conversation.chat.node'
  slots.register({ name: 'root', children: { [nodeSlot]: { kind: 'keyed', scope: 'session' } } }, () => null)
  // Use the shipped declarations, registrations and priority selection. Supply only the session host.
  chat.registerChatNodeRenderers({
    slots: { inject: (name, register) => name === nodeSlot && register(), register: slots.register.bind(slots) },
    effect() {}, inject() {}, locale: { bind: () => key => key }
  })
  const nodeView = key => slots.entriesOfSlot(nodeSlot).find(entry => entry.options.key === key).component
  const renderSlot = (name, props, options) => {
    const entries = slots.entriesOfSlot(name)
    return entries.length ? entries.map(({ component, options }) =>
      h(component, { ...props, key: options.id ?? name })) : options?.fallback ?? null
  }
  const text = '**A &amp; *abc abc***'
  const message = { turn: 2, step: 1, status: 'settled', blocks: [{ kind: 'reasoning', text: 'hidden' },
    { kind: 'text', text }, { kind: 'text', text: ' end' }], finalNode: { messageId: 'm', seq: 9 } }
  const location = { kind: 'turn', turn: { turn: 2, status: 'closed' } }
  const shared = { renderSlot, t: key => key }
  const views = () => h(React.Fragment, null,
    h(nodeView('assistant-step'), { ...shared, node: { data: message, location }, groupPart: 'response',
      useContextMenu: () => ({}), useTurnData: () => undefined, usePresentation: () => true }),
    h(nodeView('turn-tail'), { ...shared, node: { data: { closing: message, turn: 2 }, location },
      useChat: () => false, usePerformanceUsage: () => false, useAccess: () => false }))
  const inline = 'conversation.chat.markdown.inline', copy = 'conversation.chat.markdown.copy'
  const owners = []
  function decorate(props) {
    owners.push(props)
    return props.render({ 1: [token(text.lastIndexOf('abc'))] })
  }
  await withRoot(async (host, render) => {
    const clickCopy = async expected => {
      const buttons = host.querySelectorAll('button[aria-label="copy"]')
      expect(buttons).toHaveLength(1)
      await act(async () => buttons[0].click())
      expect(writeText.mock.calls).toEqual([[expected]])
      expect(host.querySelector('button[aria-label="copied"]')).toBeTruthy()
      writeText.mockClear()
    }
    await render(views())
    await clickCopy(text + ' end')
    await render(null)

    slots.register({ name: 'conversation.chat.assistant-actions', id: 'existing' }, () => h('button', {}, 'Help'))
    slots.register({ name: 'conversation.chat.assistant-actions', id: 'extra' }, () => h('button', {}, 'More'))
    slots.register({ name: 'conversation.chat.turnTail', id: 'existing' }, () => h('span', {}, 'Footer'))
    slots.register({ name: 'conversation.chat.turnTail', id: 'extra' }, () => h('span', { style: { width: '100%' } }, 'Details'))
    for (const name of [inline, copy]) slots.register({ name, priority: 100 }, props => props.render())
    for (let i = 0; i < 2; i++) {
      const dispose = [inline, copy].map(name => slots.register({ name, priority: 0 }, decorate))
      await render(views())
      expect(host.querySelector('strong em')?.textContent).toBe('abc X')
      expect(host.querySelectorAll('[data-turn-tail]')).toHaveLength(1)
      expect(host.querySelector('[data-turn-tail]').textContent).toBe('FooterDetailsHelpMore')
      await clickCopy('**A &amp; *abc X*** end')
      await render(null)
      dispose.forEach(stop => stop())
    }
    expect(owners).toHaveLength(4)
    for (const owner of owners) expect(owner).toMatchObject({ messageId: 'm', turn: 2, step: 1, streaming: false,
      textBlocks: [{ blockIndex: 1, text }, { blockIndex: 2, text: ' end' }] })
    await render(views())
    expect(host.querySelector('strong em')?.textContent).toBe('abc abc')
    await clickCopy(text + ' end')
  })
})
