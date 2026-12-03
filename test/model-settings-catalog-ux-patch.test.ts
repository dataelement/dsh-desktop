import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { projectRoot } from './patch-path'

const clientPath = path.join(projectRoot, 'node_modules/@deepseek-ai/dsh-client-ui-settings-models/lib/client.js')

interface Candidate {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
  inputModalities?: string[]
  reasoningEfforts?: Record<string, string>
  reasoningCompat?: Record<string, boolean>
}
interface ModelDraft {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
  input?: string[]
}

// Exercise the installed bundle's adoption boundary, rather than a Desktop helper.
async function loadAdopt(): Promise<(candidate: Candidate) => ModelDraft> {
  const client = await readFile(clientPath, 'utf8')
  const start = client.indexOf('function adopt(')
  const end = client.indexOf('function ModelListEditor(', start)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  return Function(client.slice(start, end) + ';return adopt')() as (candidate: Candidate) => ModelDraft
}

describe('native catalog model adoption', () => {
  it('preserves the model identity and capacities and copies input declarations', async () => {
    const adopt = await loadAdopt()
    const candidate = { id: 'model', name: 'Model', contextWindow: 128000, maxTokens: 8000, inputModalities: ['text', 'image'] }
    const draft = adopt(candidate)
    expect(draft).toEqual({ id: 'model', name: 'Model', contextWindow: 128000, maxTokens: 8000, input: ['text', 'image'] })
    draft.input?.push('other')
    expect(candidate.inputModalities).toEqual(['text', 'image'])
  })

  it('leaves optional configuration absent and does not import backend reasoning metadata', async () => {
    const adopt = await loadAdopt()
    expect(adopt({ id: 'model' })).toEqual({ id: 'model' })
    expect(adopt({ id: 'model', reasoningEfforts: { high: 'high' }, reasoningCompat: { supportsReasoningEffort: true } })).toEqual({ id: 'model' })
  })
})
