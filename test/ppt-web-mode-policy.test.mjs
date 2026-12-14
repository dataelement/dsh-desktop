import { afterEach, expect, it, vi } from 'vitest'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import { policyRuntime } from './helpers/ppt-policy-agents.mjs'
import { installWebModePolicy } from '../packages/ppt-runtime/core/lib/web-mode-policy.js'

const cleanups = []
afterEach(async () => { for (const dispose of cleanups.splice(0).reverse()) await dispose() })
async function fixture({ office = true } = {}) {
  const runtime = await policyRuntime(cleanups), { root } = runtime
  let body = 'original office body', cwd = '/tmp/ppt-web-policy'
  if (office) root.skills.registerProvider(() => ({
    name: 'office',
    async list() { return [{ name: 'office', description: 'Ordinary PPT', provider: 'office', source: 'bundled', rank: 100, locator: 'pptx', invocation: { modelInvocable: true, userInvocable: true } }] },
    async get() { return { name: 'office', description: 'Ordinary PPT', content: body, source: 'bundled', provider: 'office', invocation: { modelInvocable: true, userInvocable: true } } }
  }))
  const active = new Set()
  const ensure = vi.fn(async () => cwd)
  const stop = installWebModePolicy({ effect: root.effect.bind(root), on: root.on.bind(root), workingDirectory: { ensure, host: () => undefined } }, { state: async id => ({ presentationMode: active.has(id) ? 'ppt' : undefined }) })
  cleanups.push(stop)
  return { ...runtime, active, stop, ensure,
    body: value => { body = value }, cwd: value => { cwd = value },
    get: agent => root.skills.get('office', { scope: agent, cwd }),
    step: (agent, signal) => root.systemPrompt.assemble(assembleContextFor(agent, signal))
  }
}
it('applies policy before prompt tool collection and restores only the Agent leaving PPT mode', async () => {
  const f = await fixture(), a = await f.agent(), b = await f.agent()
  const observed = new Map()
  f.root.on('system-prompt/prepare', async ({ agent }) => { observed.set(agent.id, (await f.get(agent)).invocation) })
  const seen = []
  f.root.systemPrompt.tools(({ agent }) => { seen.push(observed.get(agent.id)); return { schemas: [] } })
  f.active.add(a.id)
  await f.step(a)
  expect(seen.at(-1)).toEqual({ modelInvocable: true, userInvocable: true })
  expect((await f.get(b)).invocation.modelInvocable).toBe(true)
  f.active.delete(a.id)
  await f.step(a)
  expect(seen.at(-1).modelInvocable).toBe(true)
})
it('refreshes source bodies and workspaces on each preparation and unregisters on plugin teardown', async () => {
  const f = await fixture(), a = await f.agent()
  f.active.add(a.id)
  await f.step(a)
  expect((await f.get(a)).content).toContain('original office body')
  f.body('updated office body'); f.cwd('/tmp/ppt-web-policy-next')
  await f.step(a)
  expect((await f.get(a)).content).toContain('updated office body')
  expect(f.ensure).toHaveBeenCalledTimes(2)
  f.stop()
  expect((await f.get(a)).invocation.modelInvocable).toBe(true)
})
it('permits a Profile with no ordinary Office skill', async () => {
  const f = await fixture({ office: false }), a = await f.agent()
  f.active.add(a.id)
  await expect(f.step(a)).resolves.toBeDefined()
  expect(await f.get(a)).toBeUndefined()
})
it('rejects cancellation before tool resolution and retries on the next preparation', async () => {
  const f = await fixture(), a = await f.agent(), collect = vi.fn(() => ({ schemas: [] }))
  f.root.systemPrompt.tools(collect)
  f.active.add(a.id)
  const abort = new AbortController(); abort.abort(new Error('cancel refresh'))
  await expect(f.step(a, abort.signal)).rejects.toThrow('cancel refresh')
  expect(collect).not.toHaveBeenCalled()
  await f.step(a)
  expect((await f.get(a)).invocation.modelInvocable).toBe(true)
  expect(collect).toHaveBeenCalledOnce()
})
it('rejects mismatched assembly identities and ignores agentless assemblies', async () => {
  const f = await fixture(), a = await f.agent(), b = await f.agent()
  await expect(f.root.systemPrompt.assemble({ agent: a, scope: b })).rejects.toThrow('matching Agent')
  await expect(f.root.systemPrompt.assemble()).resolves.toBeDefined()
  expect(f.ensure).not.toHaveBeenCalled()
})

it('routes the real alpha Office skill without disabling Word/Excel or its scoped document tools', async () => {
  const runtime = await policyRuntime(cleanups), { root } = runtime
  await root.plugin(await import('@deepseek-ai/dsh-skill-office'), {})
  root.provide('workingDirectory', { ensure: async () => process.cwd(), host: () => undefined, environment: () => undefined })
  root.provide('fs', {})
  await root.plugin(await import('@deepseek-ai/dsh-tool-skill'), {})
  await root.plugin(await import('@deepseek-ai/dsh-tool-document'), {})
  const ppt = await runtime.agent(), word = await runtime.agent(), excel = await runtime.agent()
  const source = await root.skills.get('office', { scope: ppt })
  const active = new Set([ppt.id])
  cleanups.push(installWebModePolicy(root, { state: async id => ({ presentationMode: active.has(id) ? 'ppt' : undefined }) }))
  await root.systemPrompt.assemble(assembleContextFor(ppt))
  const routed = await root.skills.get('office', { scope: ppt })
  expect(routed.content).toContain(source.content)
  expect(routed.content).toContain('PPTD template workflow')
  expect(routed.content).toContain('Word/Excel')
  expect(routed.invocation).toEqual(source.invocation)
  expect(routed.resourceBase).toEqual(source.resourceBase)
  for (const agent of [ppt, word, excel]) {
    const visible = (await root.skills.list({ scope: agent })).find(skill => skill.name === 'office')
    expect(visible.invocation.modelInvocable).toBe(true)
    if (agent !== ppt) expect((await root.skills.get('office', { scope: agent })).content).toBe(source.content)
    const loaded = await root.tools.execute({ agent, signal: new AbortController().signal, calls: [{ type: 'tool-call', id: 'office-' + agent.id, name: 'skill', arguments: JSON.stringify({ name: 'office' }) }] })
    expect(loaded.results[0].result.isError).toBeFalsy()
    for (const name of ['document_render', 'document_convert', 'document_recalculate']) expect(root.tools.get(name, agent)?.name).toBe(name)
    if (agent === ppt) expect(root.tools.get('document_render', word)).toBeUndefined()
  }
  active.clear()
  await root.systemPrompt.assemble(assembleContextFor(ppt))
  expect((await root.skills.get('office', { scope: ppt })).content).toBe(source.content)
  expect(root.tools.get('document_render', ppt)?.name).toBe('document_render')
})
