import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const adapter = readFileSync('node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/index.js', 'utf8')
const llm = readFileSync('node_modules/@deepseek-ai/dsh-llm/lib/index.js', 'utf8')
const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
function helper(source, name) {
  const start = source.indexOf('function ' + name + '(')
  expect(start).toBeGreaterThanOrEqual(0)
  return source.slice(start, source.indexOf('\n}', start) + 2)
}
const parse = new Function('LlmError', helper(adapter, 'capacity') + helper(adapter, 'label') + helper(adapter, 'readListing') + ';return readListing')(Error)

it('discovers endpoint identity and capacity without adopting optional capability metadata', () => {
  const candidate = parse({ data: [{
    id: 'model', name: 'Endpoint model', context_length: 16384, max_output_tokens: 4096,
    architecture: { input_modalities: ['text', 'image'] },
    reasoning: { mandatory: false, supported_efforts: ['none', 'max', 'xhigh'] },
    capabilities: { image_input: { supported: true }, thinking: { supported: false } }
  }] })[0]
  expect(candidate).toEqual({ id: 'model', name: 'Endpoint model', contextWindow: 16384, maxTokens: 4096 })
})

it('retains upstream data and models listing shapes and rejects unsupported replies', () => {
  expect(parse({ data: [null, 1, {}, { id: 'plain' }] })).toEqual([{ id: 'plain', name: 'plain' }])
  expect(parse({ models: { custom: { display_name: 'Custom', limit: { context: 8192, output: 1024 } } } }))
    .toEqual([{ id: 'custom', name: 'Custom', contextWindow: 8192, maxTokens: 1024 }])
  expect(() => parse({ models: [] })).toThrow('model listing')
})

it('keeps detached input modalities in the discovery service without forwarding reasoning metadata', async () => {
  const start = llm.indexOf('async discoverModels(settingsNs, request, signal) {')
  expect(start).toBeGreaterThanOrEqual(0)
  const method = llm.slice(start, llm.indexOf('\n\t\t}', start) + 4)
  const service = new Function('LlmError', 'return ({' + method + '})')(Error)
  const candidate = { id: 'catalog-model', name: 'Catalog model', inputModalities: ['text', 'image'], reasoningEfforts: { high: 'high' }, reasoningCompat: { thinkingFormat: 'openrouter' } }
  service.discoveries = new Map([['pi', async () => [candidate]]])
  const result = await service.discoverModels('pi', { baseURL: 'https://models.example' })
  expect(result).toEqual([{ id: candidate.id, name: candidate.name, inputModalities: ['text', 'image'] }])
  result[0].inputModalities.push('changed')
  expect(candidate.inputModalities).toEqual(['text', 'image'])
})

it('preserves explicit per-model reasoning declarations and installed catalog defaults', () => {
  const invalid = (_provider, message) => { throw new Error(message) }
  const resolve = new Function('THINKING_LEVELS', 'invalid', helper(adapter, 'resolveModelReasoning') + ';return resolveModelReasoning')(levels, invalid)
  expect(resolve('test', { id: 'manual' }, { reasoning: true })).toEqual({ reasoning: true })
  expect(resolve('test', { id: 'manual', reasoningEfforts: false }, { reasoning: true })).toEqual({ reasoning: false })
  expect(resolve('test', { id: 'manual', reasoningEfforts: { off: null, high: 'custom', max: 'max' } })).toEqual({
    reasoning: true,
    thinkingLevelMap: { minimal: null, low: null, medium: null, high: 'custom', xhigh: null, max: 'max' }
  })
  expect(() => resolve('test', { id: 'manual', reasoningEfforts: {} })).toThrow('empty reasoningEfforts')
})

it('sends explicitly configured off, max and xhigh through installed pi-ai without discovery adoption', async () => {
  const { streamSimple: anthropicStream } = await import('@earendil-works/pi-ai/api/anthropic-messages')
  const { streamSimple: openaiStream } = await import('@earendil-works/pi-ai/api/openai-completions')
  const resolve = new Function('THINKING_LEVELS', helper(adapter, 'resolveModelReasoning') + ';return resolveModelReasoning')(levels)
  const profileOptions = new Function(helper(adapter, 'profileOptions') + ';return profileOptions')()
  for (const [api, stream, reasoningEfforts, compat] of [
    ['anthropic-messages', anthropicStream, { off: null, max: 'max', xhigh: 'xhigh' }, { forceAdaptiveThinking: true }],
    ['openai-completions', openaiStream, { off: 'none', max: 'max', xhigh: 'xhigh' }, { thinkingFormat: 'openrouter' }]
  ]) {
    const row = { id: 'manual-model', input: ['text', 'image'], reasoningEfforts, compat }
    const model = { id: row.id, name: row.id, provider: 'test', api, baseUrl: 'https://models.example', input: row.input, maxTokens: 4096, contextWindow: 16384, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, ...resolve('test', row, undefined), compat: row.compat }
    for (const level of ['off', 'max', 'xhigh']) {
      let payload
      const events = stream(model, { messages: [{ role: 'user', content: 'Hi', timestamp: 1 }] }, { ...profileOptions({}, level, 'fixture-key'), onPayload(value) { payload = value; throw new Error('stop before network') } })
      await events.result()
      expect(payload).toBeDefined()
      if (api === 'anthropic-messages') {
        expect(payload.thinking.type).toBe(level === 'off' ? 'disabled' : 'adaptive')
        expect(payload.output_config?.effort).toBe(level === 'off' ? undefined : level)
      } else expect(payload.reasoning.effort).toBe(level === 'off' ? 'none' : level)
    }
  }
})
