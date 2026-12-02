// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import React from 'react'
import * as ReactDOM from 'react-dom'
import * as jsx from 'react/jsx-runtime'
import * as zod from 'zod'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
function createSnapshotStore(snapshot) {
  const listeners = new Set()
  return {
    getSnapshot: () => snapshot,
    set(next) {
      snapshot = next
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}
const dependencies = {
  '@deepseek-ai/cordis': { Service: class {} },
  '@deepseek-ai/dsh-client-store': { createSnapshotStore },
  '@deepseek-ai/dsh-client-ui-primitives/client': {},
  '@deepseek-ai/dsh-client-ui-slots/client': {},
  react: React,
  'react-dom': ReactDOM,
  'react/jsx-runtime': jsx,
  zod
}

// Exercise the exact desktop client bundles without starting a session or instantiating the plugin services.
function loadRuntime(packageName, internals) {
  const packageDir = dirname(require.resolve(packageName + '/package.json'))
  const source = readFileSync(join(packageDir, 'lib/client.js'), 'utf8')
  const browserModule = source.replace(/exports\.apply\s*=\s*apply;/, 'exports.native = { ' + internals.join(', ') + ' }; exports.apply = apply;')
  if (browserModule === source) throw new Error('Could not locate the DSH client module factory return for ' + packageName)
  let api
  const loader = { load: ({ factory }) => { api = factory(name => dependencies[name]) } }
  vi.stubGlobal('__ModuleLoader__', loader)
  try {
    new Function(browserModule)()
  } finally {
    vi.unstubAllGlobals()
  }
  return api.native
}

let composer, InputTriggerController, input, root
const rangeRect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect')
beforeAll(() => {
  if (!rangeRect) Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() })
  composer = loadRuntime('@deepseek-ai/dsh-client-ui-conversation', ['SessionInputShell', 'selectSpan', '$composerLayout'])
  const triggers = loadRuntime('@deepseek-ai/dsh-client-ui-input-trigger', ['InputTriggerController'])
  InputTriggerController = triggers.InputTriggerController
})
afterAll(() => {
  if (!rangeRect) delete Range.prototype.getBoundingClientRect
})

afterEach(() => {
  input?.dispose()
  root?.remove()
  input = undefined
  root = undefined
})

function mount(sources = []) {
  const trigger = new InputTriggerController({
    actx: {},
    sessionId: 'composer-test',
    roster: {
      all: () => sources,
      sources: name => sources.filter(source => source.trigger === name)
    }
  })
  input = new composer.SessionInputShell({ inputTriggers: () => trigger })
  root = document.createElement('div')
  root.setAttribute('contenteditable', 'true')
  document.body.append(root)
  input.editor.setRootElement(root)
  root.focus()
  return input
}

function placeCaret(offset) {
  input.editor.update(() => {
    composer.selectSpan(composer.$composerLayout(), { start: offset, end: offset })
  }, { discrete: true })
}

function backspace() {
  root.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Backspace', code: 'Backspace', keyCode: 8, bubbles: true, cancelable: true
  }))
  input.editor.read(() => {})
}

const reference = { source: 'fixture-reference', ref: 'one', label: 'One', clipboardText: '@One' }
const optedIn = { name: reference.source, trigger: '@', selectReferenceBeforeDelete: true }
const selected = () => root.querySelector('[data-selected]')
const chip = () => root.querySelector('[data-composer-chip]')

function insertReference() {
  input.setDraft('draft')
  const draftRev = input.state.getSnapshot().draftRev
  expect(input.insertReference(reference, { start: 0, end: 0, draftRev })).toBe(true)
}

describe('composer reference deletion patch', () => {
  it('selects an opted-in reference on the first adjacent Backspace and removes it on the second', () => {
    mount([optedIn])
    insertReference()
    placeCaret(1)
    const before = input.state.getSnapshot()

    backspace()
    expect(selected()).toBe(chip())
    expect(selected()).not.toBeNull()
    expect(root.hasAttribute('data-composer-chip-selected')).toBe(true)
    expect(input.state.getSnapshot()).toBe(before)

    backspace()
    expect(chip()).toBeNull()
    expect(root.hasAttribute('data-composer-chip-selected')).toBe(false)
    expect(input.state.getSnapshot().draft).toBe(' draft')
  })

  it.each([
    { description: 'an absent source', sources: [] },
    { description: 'a registered source without opt-in', sources: [{ name: reference.source, trigger: '@' }] }
  ])('keeps immediate deletion for $description', ({ sources }) => {
    mount(sources)
    insertReference()
    placeCaret(1)

    backspace()
    expect(chip()).toBeNull()
    expect(selected()).toBeNull()
    expect(input.state.getSnapshot().draft).toBe(' draft')
  })

  it('starts selection only upon reaching a restored reference', () => {
    mount([optedIn])
    input.setDraft({
      text: '@One draft',
      references: [{ ...reference, offset: 0, length: reference.clipboardText.length }]
    })
    placeCaret(2)

    backspace()
    expect(chip()).not.toBeNull()
    expect(selected()).toBeNull()
    placeCaret(1)

    backspace()
    expect(selected()).not.toBeNull()
    expect(input.state.getSnapshot().draft).toBe('@One draft')

    backspace()
    expect(chip()).toBeNull()
    expect(input.state.getSnapshot().draft).toBe(' draft')
  })

  it('clears the highlight when the caret moves away', () => {
    mount([optedIn])
    insertReference()
    placeCaret(1)
    backspace()
    expect(selected()).not.toBeNull()

    placeCaret(3)
    expect(selected()).toBeNull()
    placeCaret(1)
    backspace()
    expect(chip()).not.toBeNull()
    expect(selected()).not.toBeNull()
  })

  it('retains two-stage deletion for the original command chip', () => {
    mount()
    input.setDraft('draft')
    const result = input.beginCommand({ name: 'goal', token: '/goal ', submit: async () => ({ kind: 'success' }) }, {
      start: 0, end: 0, draftRev: input.state.getSnapshot().draftRev
    })
    expect(result).toBe(true)
    placeCaret(1)

    backspace()
    expect(selected()?.getAttribute('data-composer-command')).toBe('goal')
    backspace()
    expect(root.querySelector('[data-composer-command]')).toBeNull()
  })
})
