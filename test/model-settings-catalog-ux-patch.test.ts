import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { patchPath, projectRoot } from './patch-path'

const settingsModelsClient = path.join(projectRoot, 'node_modules', '@deepseek-ai', 'dsh-client-ui-settings-models', 'lib', 'client.js')

interface ModelRow {
  id?: string
  name?: string
}

async function loadSearch(): Promise<(models: ModelRow[], query: string) => Array<{ model: ModelRow; index: number }>> {
  const client = await readFile(settingsModelsClient, 'utf8')
  const source = client.match(/function searchableModelEntries\(models, query\) \{[\s\S]*?\n\t\t\}/)?.[0]
  expect(source).toBeDefined()
  return Function(`${source}; return searchableModelEntries`)() as (models: ModelRow[], query: string) => Array<{ model: ModelRow; index: number }>
}

describe('settings model catalog search', () => {
  const models: ModelRow[] = [
    { id: 'qwen3.8-max', name: 'Qwen Max' },
    { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
    { id: 'openai/gpt-5.6-luna', name: 'Luna' }
  ]

  it('matches model ids and display names while preserving source indexes', async () => {
    const search = await loadSearch()
    expect(search(models, 'MAX')).toEqual([{ model: models[0]!, index: 0 }])
    expect(search(models, 'deepseek-v4')).toEqual([{ model: models[1]!, index: 1 }])
    expect(search(models, 'luna')).toEqual([{ model: models[2]!, index: 2 }])
    expect(search(models, 'missing')).toEqual([])
    expect(search([{}, { id: 'other' }], 'missing')).toEqual([])
  })

  it('keeps every row and index when the query is blank', async () => {
    const search = await loadSearch()
    expect(search(models, '  ')).toEqual(models.map((model, index) => ({ model, index })))
  })

  it('uses source row state and visible animation keys in both editors', async () => {
    const client = await readFile(settingsModelsClient, 'utf8')
    expect(client.match(/jsx\)\(ModelCatalogSearch/g)).toHaveLength(2)
    expect(client.match(/visibleModels\.map\(\(\{index\}\)=>\{const \{model,key,expanded,order,marked\}=rowState\.rows\[index\]/g)).toHaveLength(2)
    expect(client.match(/rowKeys:visibleModels\.map\(\(\{index\}\)=>String\(rowState\.rows\[index\]\.key\)\)/g)).toHaveLength(2)
    expect(client).toContain('modelSearch: "Search models"')
    expect(client).toContain('modelSearch: "搜索模型"')
    expect(client).toContain('modelSearchEmpty: "没有找到匹配的模型。"')
  })

  it('retires old controls and footer overrides in favor of alpha.3 native components', async () => {
    const client = await readFile(settingsModelsClient, 'utf8')
    expect(client).toContain('function ModelInputTypes(')
    expect(client).toContain('function ModelReasoningEfforts(')
    expect(client).toContain('editorFooterSticky')
    expect(client).not.toContain('ModelImageInputToggle')
    expect(client).not.toContain('ModelReasoningEffortsField')
    expect(client).not.toContain('dshProviderEditorStickyFooter')
    expect(client).not.toContain('dshProviderEditorExpanded')
  })

  it('captures only retained search and discovery metadata customization in the patch', async () => {
    const patch = await readFile(patchPath('@deepseek-ai/dsh-client-ui-settings-models'), 'utf8')
    expect(patch).toContain('function searchableModelEntries(models, query)')
    expect(patch).toContain('ModelCatalogSearch')
    expect(patch).toContain('candidate.reasoningEfforts === false ? false')
    expect(patch).toContain('compat: { ...candidate.reasoningCompat }')
    expect(patch).not.toContain('dshProviderEditorStickyFooter')
    expect(patch).not.toContain('ModelImageInputToggle')
    expect(patch).not.toContain('ModelReasoningEffortsField')
  })
})
