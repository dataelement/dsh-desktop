import { afterEach, expect, it, vi } from 'vitest'
import { isUserInvocable } from '@deepseek-ai/dsh-skill'
import { SessionSkillCatalog } from '@deepseek-ai/dsh-api-session-controller'
import { registerBusinessSkills } from '../packages/dsh-desktop-office/lib/business-skills.js'
import { registerChatOfficeSkillPolicy } from '../packages/dsh-desktop-office/lib/chat-skill-policy.js'
import { policyRuntime } from './helpers/ppt-policy-agents.mjs'

const cleanups = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })

async function fixture() {
  const runtime = await policyRuntime(cleanups)
  const presets = new Map()
  runtime.root.provide('agentPresets', {
    presetForSession: session => presets.get(session) ?? null,
    composedPreset: () => undefined
  })
  runtime.root.skills.register({
    name: 'office', description: 'Create, read, edit, and validate Word, PowerPoint, and Excel files',
    content: 'Office body', source: 'bundled', invocation: { modelInvocable: true, userInvocable: true }
  })
  runtime.root.skills.register({
    name: 'web-search-notes', description: 'Unrelated skill', content: 'Notes', source: 'local',
    invocation: { modelInvocable: true, userInvocable: true }
  })
  registerBusinessSkills(runtime.root)
  registerChatOfficeSkillPolicy(runtime.root)
  const agent = await runtime.agent('chat-skill-session')
  const list = (sessionId = agent.id, scope = agent) => runtime.root.skills.list({ sessionId, scope, cwd: process.cwd() })
  return { ...runtime, agent, createAgent: id => runtime.agent(id), presets, list }
}

it('hides Office skills from chat catalogs and restores them in agent mode', async () => {
  const f = await fixture()
  f.presets.set(f.agent.session, 'ptc')
  expect((await f.list()).filter(isUserInvocable).map(skill => skill.name).sort()).toEqual(['data-viz-gen', 'gov-doc-writing', 'office', 'web-search-notes'])
  f.presets.set(f.agent.session, 'chat')
  expect((await f.list()).filter(isUserInvocable).map(skill => skill.name)).toEqual(['web-search-notes'])
  expect((await f.root.skills.get('office', { sessionId: f.agent.id, scope: f.agent })).invocation).toEqual({ modelInvocable: false, userInvocable: false })
  f.presets.set(f.agent.session, 'ptc')
  expect((await f.list()).filter(isUserInvocable).map(skill => skill.name)).toContain('office')
})

it('hides Office skills for a cold chat session catalog', async () => {
  const f = await fixture()
  const dispose = () => {}
  const host = {
    scopeFor: async () => ({ key: undefined, [Symbol.asyncDispose]: dispose }),
    ctx: {
      sessionQuery: { observeSession: async () => ({ projections: { values: { workingDirectory: process.cwd(), agentPreset: 'chat' } }, header: {}, [Symbol.dispose]: dispose }) },
      agents: { get: () => undefined },
      workingDirectory: { ensure: async () => process.cwd(), defaultDirectory: process.cwd(), host: () => undefined },
      get: name => name === 'skills' ? f.root.skills : name === 'agentPresets' ? f.root.agentPresets : name === 'sessionQuery' ? host.ctx.sessionQuery : undefined
    }
  }
  f.root.provide('sessionQuery', host.ctx.sessionQuery)
  const value = await SessionSkillCatalog.prototype.list.call(host, { sessionId: 'cold-chat-session' }, new AbortController().signal)
  expect(value.skills.map(skill => skill.name)).toEqual(['web-search-notes'])
})

it('keeps Office skills isolated between concurrent chat and agent sessions', async () => {
  const f = await fixture()
  const other = await f.createAgent('agent-skill-session')
  f.presets.set(f.agent.session, 'chat')
  f.presets.set(other.session, 'ptc')
  expect((await f.list()).filter(isUserInvocable).map(skill => skill.name)).toEqual(['web-search-notes'])
  expect((await f.list(other.id, other)).filter(isUserInvocable).map(skill => skill.name)).toContain('office')
})

it('keeps the skill catalog available when cold session preset lookup fails', async () => {
  const f = await fixture()
  const warn = vi.fn()
  f.root.logger = { warn }
  const dispose = () => {}
  const host = {
    scopeFor: async () => ({ key: undefined, [Symbol.asyncDispose]: dispose }),
    ctx: {
      sessionQuery: {
        observeSession: async () => ({ projections: { values: { workingDirectory: process.cwd(), agentPreset: 'chat' } }, header: {}, [Symbol.dispose]: dispose })
      },
      agents: { get: () => undefined },
      workingDirectory: { ensure: async () => process.cwd(), defaultDirectory: process.cwd(), host: () => undefined },
      get: name => name === 'skills' ? f.root.skills : name === 'agentPresets' ? f.root.agentPresets : name === 'sessionQuery' ? host.ctx.sessionQuery : undefined
    }
  }
  f.root.provide('sessionQuery', {
    observeSession: async () => { throw new Error('observe failed') }
  })
  const value = await SessionSkillCatalog.prototype.list.call(host, { sessionId: 'cold-chat-session' }, new AbortController().signal)
  expect(value.skills.map(skill => skill.name).sort()).toEqual(['data-viz-gen', 'gov-doc-writing', 'office', 'web-search-notes'])
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not read session preset cold-chat-session'))
})

it('reads chat presets through ctx.get on the injected Office skill scope', async () => {
  const runtime = await policyRuntime(cleanups)
  runtime.root.skills.register({
    name: 'office', description: 'Create, read, edit, and validate Word, PowerPoint, and Excel files',
    content: 'Office body', source: 'bundled', invocation: { modelInvocable: true, userInvocable: true }
  })
  runtime.root.skills.register({
    name: 'web-search-notes', description: 'Unrelated skill', content: 'Notes', source: 'local',
    invocation: { modelInvocable: true, userInvocable: true }
  })
  registerBusinessSkills(runtime.root)
  let preset = 'chat'
  await runtime.root.plugin({
    name: 'fixture-agent-presets',
    apply(ctx) {
      ctx.provide('agentPresets', { presetForSession: () => preset, composedPreset: () => preset })
    }
  })
  await runtime.root.plugin({
    name: 'fixture-office-skill-policy',
    inject: ['skills'],
    apply(ctx) {
      registerChatOfficeSkillPolicy(ctx)
    }
  })
  const agent = await runtime.agent('cordis-chat-skill')
  const list = () => runtime.root.skills.list({ sessionId: agent.id, scope: agent, cwd: process.cwd() })
  expect((await list()).filter(isUserInvocable).map(skill => skill.name)).toEqual(['web-search-notes'])
  preset = 'ptc'
  expect((await list()).filter(isUserInvocable).map(skill => skill.name)).toContain('office')
})
