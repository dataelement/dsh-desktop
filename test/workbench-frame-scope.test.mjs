import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'
import * as jsxRuntime from 'react/jsx-runtime'
import { describe, expect, it } from 'vitest'

const packageFile = name => new URL('../node_modules/@deepseek-ai/' + name + '/lib/client.js', import.meta.url)
const parse = text => ts.createSourceFile('client.js', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
function find(source, predicate) {
  let result
  const visit = node => { if (predicate(node)) result = node; ts.forEachChild(node, visit) }
  visit(source)
  if (!result) throw new Error('Installed declaration not found')
  return result.getText(source)
}
async function scopeFixture() {
  const text = await readFile(packageFile('dsh-client-ui-conversation'), 'utf8')
  const source = parse(text)
  const registration = find(source, node => ts.isCallExpression(node)
    && node.expression.getText(source) === 'slots.register'
    && node.arguments[1]?.getText(source) === 'ConversationPanel')
  let options
  vm.runInNewContext(registration, { slots: { register: value => { options = value } }, shellInjected: () => ({}), ConversationPanel() {} })
  const panelCode = find(source, node => ts.isFunctionDeclaration(node) && node.name?.text === 'ConversationPanel')
  const Panel = vm.runInNewContext(panelCode + ';ConversationPanel')
  let slotsApi
  vm.runInNewContext(await readFile(packageFile('dsh-client-ui-slots'), 'utf8'), { queueMicrotask,
    window: { __ModuleLoader__: { load: ({ factory }) => { slotsApi = factory(() => { throw new Error('Unexpected slot dependency') }) } } }
  })
  const core = new slotsApi.SlotCore()
  core.register({ name: 'root', children: { main: { kind: 'keyed', scope: 'root' } } }, () => null)
  const dispose = core.register(options, Panel)
  const entry = core.entries('main')[0]
  const rendererSource = parse(await readFile(packageFile('dsh-client-ui-renderer'), 'utf8'))
  const bindingCode = find(rendererSource, node => ts.isFunctionDeclaration(node) && node.name?.text === 'boundRenderSlot')
  const SlotOutlet = () => null
  const boundRenderSlot = vm.runInNewContext(bindingCode + ';boundRenderSlot', {
    renderSlotCache: new WeakMap(), _deepseek_ai_dsh_client_ui_slots_client: slotsApi,
    react_jsx_runtime: jsxRuntime, SlotOutlet
  })
  return { core, options, Panel, entry, dispose, slotsApi, boundRenderSlot }
}

describe('workbench frame actual entry authorization', () => {
  it.each([false, true])('authorizes the root main caller and keeps one Conversation with frame=%s', async enabled => {
    const { core, options, Panel, entry, boundRenderSlot } = await scopeFixture()
    expect(options.children['desktop.workbench.frame']).toEqual({ kind: 'single', scope: 'root' })
    expect(options.children['main.conversation'].scope).toBe('session-maybe')
    const renderSlot = boundRenderSlot(core, entry)
    const frame = Panel({ renderSlot })
    expect(frame.props.slotKey).toBe('desktop.workbench.frame')
    expect(frame.props.ownerProps.conversation.props.slotKey).toBe('main.conversation')
    expect(frame.props.opts.fallback).toBe(frame.props.ownerProps.conversation)
    const Frame = ({ conversation }) => ({ type: 'workbench-frame', conversation })
    const disposeFrame = enabled ? core.register({ name: 'desktop.workbench.frame' }, Frame) : () => {}
    const contribution = core.entriesOfSlot('desktop.workbench.frame')[0]
    const rendered = contribution ? contribution.component(frame.props.ownerProps) : frame.props.opts.fallback
    expect(enabled ? rendered.conversation : rendered).toBe(frame.props.ownerProps.conversation)
    disposeFrame()
    expect(core.entriesOfSlot('desktop.workbench.frame')).toHaveLength(0)
    expect(Panel({ renderSlot }).props.opts.fallback.props.slotKey).toBe('main.conversation')
  })

  it('rejects sibling declarations and disposed main bindings through the shipped renderer guard', async () => {
    const { core, options, Panel, entry, dispose, slotsApi, boundRenderSlot } = await scopeFixture()
    const binding = boundRenderSlot(core, entry)
    expect(() => binding('undeclared.frame', {})).toThrow(slotsApi.SlotOwnershipError)
    const siblingChildren = { ...options.children }
    delete siblingChildren['desktop.workbench.frame']
    // Reproduce the old bug: declaration exists globally, but this caller did not declare it.
    const sibling = { ...entry, children: siblingChildren }
    expect(() => Panel({ renderSlot: boundRenderSlot({ isLive: () => true }, sibling) })).toThrow(/not declared by this entry/)
    dispose()
    expect(() => Panel({ renderSlot: binding })).toThrow(slotsApi.StaleAuthorizationError)
  })
})
