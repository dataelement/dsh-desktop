// @vitest-environment jsdom
// 0.3.0-rc.4 lacks an assistant-only prose + copy extension. Retire these
// patches together when the upstream renderer supports both operations.
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import React from 'react'
import * as jsx from 'react/jsx-runtime'
import * as dom from 'react-dom'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect } from 'vitest'

function load(name, modules = {}) {
  const chunks = {}
  const window = { addEventListener() {}, __ModuleLoader__: { load({ chunk, factory }) {
    chunks[chunk ?? 'main'] = factory(id => chunks[id.slice(2)] ?? modules[id] ?? {
      react: React, 'react/jsx-runtime': jsx, 'react-dom': dom,
      '@deepseek-ai/dsh-client-store': {}, '@tanstack/react-virtual': {}
    }[id])
  } } }
  const source = readFileSync(new URL('../node_modules/@deepseek-ai/dsh-client-ui-' + name + '/lib/client.js', import.meta.url), 'utf8')
  // The package exports the plugin, not its internal view components.
  vm.runInNewContext(name === 'chat'
    ? source.replace('exports.apply=apply;', 'exports.AssistantNodeView=AssistantNodeView;exports.TurnTailNodeView=TurnTailNodeView;')
    : source, { window, document, URL, TextDecoder, TextEncoder, setTimeout, clearTimeout })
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

it('dispatches from assistant prose and copied actions with the same block positions and identity', () => {
  const chat = load('chat', { '@deepseek-ai/dsh-client-ui-primitives/client': primitives })
  const message = { turn: 2, step: 1, status: 'settled', blocks: [{ kind: 'reasoning', text: 'hidden' },
    { kind: 'text', text: 'abc' }], finalNode: { messageId: 'm', seq: 9 } }
  const calls = []
  const renderSlot = (name, props, options) => {
    if (!name.startsWith('conversation.chat.markdown.')) return null
    calls.push([name, props])
    const element = props.render({ 1: [token(0)] })
    if (name.endsWith('.copy')) return element.props.text
    return options.fallback && element
  }
  const location = { kind: 'turn', turn: { turn: 2, status: 'closed' } }
  const body = renderToStaticMarkup(React.createElement(chat.AssistantNodeView, {
    node: { data: message, location }, useContextMenu: () => ({}), groupPart: 'response',
    useTurnData: () => undefined, usePresentation: () => true, renderSlot, t: key => key
  }))
  expect(body).toContain('<button>X</button>')
  const tail = renderToStaticMarkup(React.createElement(chat.TurnTailNodeView, {
    node: { data: { closing: message, turn: 2 }, location }, useChat: () => false,
    usePerformanceUsage: () => false, useAccess: () => false, renderSlot
  }))
  expect(tail).toContain('>X</div>')
  expect(calls.map(([name]) => name)).toEqual(['conversation.chat.markdown.inline', 'conversation.chat.markdown.copy'])
  for (const [, owner] of calls) expect(owner).toMatchObject({ messageId: 'm', turn: 2, step: 1,
    streaming: false, textBlocks: [{ blockIndex: 1, text: 'abc' }] })
})
