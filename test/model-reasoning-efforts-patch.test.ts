import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { patchPath, projectRoot } from './patch-path'
import { modelControls, settingsModelsClient } from './helpers/model-controls'

// alpha.3 replaces the desktop comma-separated field with native level selects
// and wire-value inputs. Exercise those controls rather than retired helpers.
describe('native settings model reasoning efforts', () => {
  it('adds distinct levels with identity wire values using the native add action', async () => {
    const ui = await modelControls({ reasoningEfforts: { low: 'low' } })
    ui.click('modelReasoningAdd')
    expect(ui.model().reasoningEfforts).toEqual({ low: 'low', medium: 'medium' })
    ui.change('modelReasoningLevel 2', 'high')
    expect(ui.model().reasoningEfforts).toEqual({ low: 'low', high: 'high' })
    const choices = ui.nodes().filter(node => node.type === 'option').map(node => node.props.value)
    expect(choices.filter(value => value === 'low')).toHaveLength(1)
    expect(ui.validate()).toBeUndefined()
  })

  it('reads canonical mappings in order, including null off and custom aliases', async () => {
    const ui = await modelControls({ reasoningEfforts: { high: 'default', off: null, max: 'ultra' } })
    expect(ui.nodes().filter(node => node.type === 'select').map(node => node.props.value)).toEqual(['high', 'off', 'max'])
    expect(ui.find('high modelReasoningValue').props.value).toBe('default')
    expect(ui.find('off modelReasoningValue').props.disabled).toBe(true)
    expect(ui.find('max modelReasoningValue').props.value).toBe('ultra')
    expect(ui.validate()).toBeUndefined()
  })

  it.each([false, undefined])('treats %s as undeclared and enables supported initial levels', async reasoningEfforts => {
    const ui = await modelControls({ reasoningEfforts }, { levels: ['low', 'high', 'max'] })
    expect(ui.find('modelReasoning 1').props.checked).toBe(false)
    expect(ui.nodes().filter(node => node.type === 'select')).toHaveLength(0)
    ui.change('modelReasoning 1', true)
    expect(ui.model().reasoningEfforts).toEqual({ low: 'low', high: 'high' })
  })

  it('uses canonical state while preserving legacy and unrelated model data', async () => {
    const legacy = { defaultEffort: 'high', efforts: [{ id: 'legacy' }] }
    const initial = { id: 'custom', name: 'Custom', contextWindow: 64000, input: ['text', 'image'], compat: { thinkingFormat: 'manual' }, reasoning: legacy, reasoningEfforts: { high: 'alias' } }
    const ui = await modelControls(initial)
    ui.change('high modelReasoningValue', 'custom-wire')
    expect(ui.model()).toEqual({ ...initial, reasoningEfforts: { high: 'custom-wire' } })
    expect(ui.model().reasoning).toBe(legacy)
    const legacyOnly = await modelControls({ reasoning: legacy })
    expect(legacyOnly.find('modelReasoning 1').props.checked).toBe(false)
    legacyOnly.change('modelReasoning 1', true)
    expect(legacyOnly.model().reasoning).toBe(legacy)
    expect(legacyOnly.model().reasoningEfforts).toEqual({ off: null, low: 'low', medium: 'medium', high: 'high' })
  })

  it('preserves aliases and row order when changing a level or adding another', async () => {
    const ui = await modelControls({ reasoningEfforts: { off: null, high: 'default', max: 'ultra' } })
    ui.change('modelReasoningLevel 2', 'xhigh')
    expect(ui.model().reasoningEfforts).toEqual({ off: null, xhigh: 'default', max: 'ultra' })
    ui.click('modelReasoningAdd')
    expect(ui.model().reasoningEfforts).toEqual({ off: null, xhigh: 'default', max: 'ultra', minimal: 'minimal' })
  })

  it('removes the canonical declaration when disabled without changing other fields', async () => {
    const ui = await modelControls({ id: 'custom', reasoningEfforts: { high: 'wire' }, contextWindow: 128000 })
    ui.change('modelReasoning 1', false)
    expect(ui.model()).toEqual({ id: 'custom', contextWindow: 128000 })
    expect(ui.find('modelReasoning 1').props.checked).toBe(false)
    expect(ui.validate()).toBeUndefined()
  })

  it('keeps raw wire drafts while typing, trims on write and restores the default for blanks', async () => {
    const ui = await modelControls({ reasoningEfforts: { high: 'alias' } })
    ui.change('high modelReasoningValue', ' custom, wire ')
    expect(ui.find('high modelReasoningValue').props.value).toBe(' custom, wire ')
    expect(ui.model().reasoningEfforts).toEqual({ high: 'custom, wire' })
    ui.blur('high modelReasoningValue')
    expect(ui.find('high modelReasoningValue').props.value).toBe('custom, wire')
    ui.change('high modelReasoningValue', '   ')
    expect(ui.model().reasoningEfforts).toEqual({ high: 'high' })
    ui.blur('high modelReasoningValue')
    expect(ui.find('high modelReasoningValue').props.value).toBe('high')
  })

  it('requires a non-off level and reports invalid wire values without silently dropping rows', async () => {
    const ui = await modelControls({ reasoningEfforts: { high: 'wire', off: null } })
    ui.click('modelReasoningRemove high')
    expect(ui.model().reasoningEfforts).toEqual({ off: null })
    expect(ui.validate()).toEqual({ index: 0, key: 'modelReasoningNeedsLevel' })
    expect(ui.nodes().some(node => node.props.children === 'modelReasoningNeedsLevel')).toBe(true)
    const invalid = await modelControls({ reasoningEfforts: { high: null } })
    expect(invalid.find('high modelReasoningValue').props['aria-invalid']).toBe(true)
    expect(invalid.validate()).toEqual({ index: 0, key: 'modelReasoningValueRequired' })
    invalid.blur('high modelReasoningValue')
    expect(invalid.model().reasoningEfforts).toEqual({ high: 'high' })
  })

  it('honors protocol-only levels and disables wire editing while retaining unsupported data for repair', async () => {
    const ui = await modelControls({ reasoningEfforts: { high: 'alias', max: 'max' } }, { levels: ['low', 'high'], levelsOnly: true })
    expect(ui.find('high modelReasoningValue').props.disabled).toBe(true)
    expect(ui.validate()).toEqual({ index: 0, key: 'modelReasoningLevelsOnly' })
    ui.change('modelReasoningLevel 1', 'low')
    ui.click('modelReasoningRemove max')
    expect(ui.model().reasoningEfforts).toEqual({ low: 'low' })
    expect(ui.validate()).toBeUndefined()
  })

  it('keeps native localized help and the canonical adapter contract without retired patch helpers', async () => {
    const ui = await modelControls({})
    expect(ui.native.en.modelReasoning).toBeTruthy()
    expect(ui.native.zh.modelReasoning).toBeTruthy()
    expect(ui.native.en.modelReasoningHelpText).toContain('reasoning_effort')
    expect(ui.native.zh.modelReasoningHelpText).toContain('reasoning_effort')
    const [catalog, config, patch, client] = await Promise.all([
      readFile(path.join(projectRoot, 'node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/types/catalog.d.ts'), 'utf8'),
      readFile(path.join(projectRoot, 'node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/types/config.d.ts'), 'utf8'),
      readFile(patchPath('@deepseek-ai/dsh-client-ui-settings-models'), 'utf8'),
      readFile(settingsModelsClient, 'utf8')
    ])
    expect(catalog).toMatch(/reasoningEfforts\?:\s*false\s*\|\s*PiAiReasoningEfforts/)
    expect(config).toMatch(/PiAiReasoningEfforts[\s\S]*from '\.\/catalog\.ts'/)
    expect(patch).not.toContain('candidate.reasoningEfforts === false ? false')
    expect(client).not.toContain('ModelReasoningEffortsField')
    expect(client).not.toContain('modelReasoningDefault')
  })
})
