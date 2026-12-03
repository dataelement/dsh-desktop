import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { projectRoot } from './patch-path'

interface Model { id: string; reasoningEfforts?: Record<string, string | null>; contextWindow?: number }
interface Helpers {
  withEfforts: (model: Model, entries?: Array<[string, string | null]>) => Model
  validateReasoningEfforts: (models: Model[], only?: string[]) => { index: number; key: string } | undefined
}
async function loadHelpers(): Promise<Helpers> {
  const client = await readFile(path.join(projectRoot, 'node_modules/@deepseek-ai/dsh-client-ui-settings-models/lib/client.js'), 'utf8')
  const start = client.indexOf('const INITIAL_LEVELS=')
  const end = client.indexOf('function ModelReasoningEfforts(', start)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  return Function('modelDrafts', client.slice(start, end) + ';return { withEfforts, validateReasoningEfforts }')((models: Model[]) => models) as Helpers
}

describe('native reasoning declarations', () => {
  it('preserves wire aliases and off while changing or removing the declaration', async () => {
    const { withEfforts } = await loadHelpers()
    const model = { id: 'model', contextWindow: 128000, reasoningEfforts: { high: 'default' } }
    expect(withEfforts(model, [['off', null], ['high', 'ultra']])).toEqual({ id: 'model', contextWindow: 128000, reasoningEfforts: { off: null, high: 'ultra' } })
    expect(withEfforts(model)).toEqual({ id: 'model', contextWindow: 128000 })
    expect(model.reasoningEfforts).toEqual({ high: 'default' })
  })

  it('requires a non-off level and a valid API wire value', async () => {
    const { validateReasoningEfforts: validate } = await loadHelpers()
    expect(validate([{ id: 'model' }])).toBeUndefined()
    expect(validate([{ id: 'model', reasoningEfforts: { off: null, high: 'ultra' } }])).toBeUndefined()
    expect(validate([{ id: 'model', reasoningEfforts: { off: null } }])).toEqual({ index: 0, key: 'modelReasoningNeedsLevel' })
    expect(validate([{ id: 'model', reasoningEfforts: { high: '' } }])).toEqual({ index: 0, key: 'modelReasoningValueRequired' })
    expect(validate([{ id: 'model' }, { id: 'other', reasoningEfforts: { high: null } }])).toEqual({ index: 1, key: 'modelReasoningValueRequired' })
  })

  it('restricts protocols that require native level names and identity wire values', async () => {
    const { validateReasoningEfforts: validate } = await loadHelpers()
    expect(validate([{ id: 'model', reasoningEfforts: { high: 'high' } }], ['low', 'high'])).toBeUndefined()
    expect(validate([{ id: 'model', reasoningEfforts: { high: 'ultra' } }], ['low', 'high'])).toEqual({ index: 0, key: 'modelReasoningLevelsOnly' })
    expect(validate([{ id: 'model', reasoningEfforts: { max: 'max' } }], ['low', 'high'])).toEqual({ index: 0, key: 'modelReasoningLevelsOnly' })
  })
})
