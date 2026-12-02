import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { hasPatch, patchPath, projectRoot } from './patch-path'
import { modelControls } from './helpers/model-controls'

const settingsModelsClient = path.join(
  projectRoot,
  'node_modules',
  '@deepseek-ai',
  'dsh-client-ui-settings-models',
  'lib',
  'client.js'
)

/**
 * Harness took the select-all toggle upstream in 0.1.0-rc.8, so the desktop
 * patch no longer carries it. Assert against the composed package instead: the
 * behavior still has to be there, and the patch still has to stay out of it.
 */
describe('DSH Desktop available-model picker', () => {
  it('ships one state-driven select-all toggle', async () => {
    const client = await readFile(settingsModelsClient, 'utf8')

    expect(client).toContain('const allVisibleCandidatesPicked=')
    expect(client).toContain('visibleCandidates.every(candidate=>isPicked(candidate.id))')
    expect(client).toContain(
      'children:t(allVisibleCandidatesPicked?`fetchDeselectAll`:`fetchSelectAll`)'
    )
    expect(client).toContain('const toggleVisibleCandidates=')
  })

  it('includes English and Chinese copy for both toggle states', async () => {
    const client = await readFile(settingsModelsClient, 'utf8')

    expect(client).toContain('fetchSelectAll:`Select all`')
    expect(client).toContain('fetchDeselectAll:`Deselect all`')
    expect(client).toContain('fetchSelectAll:`全选`')
    expect(client).toContain('fetchDeselectAll:`取消全选`')
  })

  it('leaves the toggle to Harness rather than re-patching it', async () => {
    expect(hasPatch('@deepseek-ai/dsh-client-ui-settings-models')).toBe(true)
    const patch = await readFile(
      patchPath('@deepseek-ai/dsh-client-ui-settings-models'),
      'utf8'
    )

    expect(patch).not.toContain('const allCandidatesPicked =')
    expect(patch).not.toContain('fetchSelectAll: "Select all"')
  })
})

describe('DSH Desktop native model image-input declarations', () => {
  it.each(['inputModalities', 'input'])('toggles %s through the native checkbox while preserving other capabilities', async field => {
    const initial = { id: 'vision', [field]: ['text', 'image'], contextWindow: 128000, reasoningEfforts: { high: 'wire' }, imagePixelBudget: 1000, imageTargetBytes: 4000, imageMaxBytes: 8000 }
    const ui = await modelControls(initial)
    expect(ui.image(field)?.props.checked).toBe(true)
    ui.image(field)?.props.onChange?.(false)
    expect(ui.model()[field]).toEqual(['text'])
    expect(ui.model().contextWindow).toBe(128000)
    expect(ui.model().reasoningEfforts).toEqual({ high: 'wire' })
    expect(ui.model().imageMaxBytes).toBe(8000)
    if (field === 'inputModalities') {
      expect(ui.model()).not.toHaveProperty('imagePixelBudget')
      expect(ui.model()).not.toHaveProperty('imageTargetBytes')
    } else {
      expect(ui.model().imagePixelBudget).toBe(1000)
      expect(ui.model().imageTargetBytes).toBe(4000)
    }
    ui.image(field)?.props.onChange?.(true)
    expect(ui.model()[field]).toEqual(['text', 'image'])
    expect(initial[field]).toEqual(['text', 'image'])
  })

  it('uses declared fallback modalities, honors disabled state, and ships localized native labels', async () => {
    const ui = await modelControls({ id: 'unknown' })
    expect(ui.image('input')?.props.checked).toBe(false)
    expect(ui.image('input', ['text', 'image'])?.props.checked).toBe(true)
    expect(ui.image('input', ['image'])?.props.disabled).toBe(true)
    const disabled = await modelControls({ input: ['text', 'image'] }, { disabled: true })
    expect(disabled.image('input')?.props.disabled).toBe(true)
    expect(ui.native.en.modelInputTypes).toBe('Input types')
    expect(ui.native.en.modelInputImage).toBe('Image')
    expect(ui.native.zh.modelInputTypes).toBe('输入类型')
    expect(ui.native.zh.modelInputImage).toBe('图片')
  })

  it('keeps both adapters wired to the shared native control and retires the custom toggle', async () => {
    const client = await readFile(settingsModelsClient, 'utf8')
    expect(client).toContain('function ModelInputTypes(')
    expect(client).toContain('inputField:`inputModalities`')
    expect(client).toContain('inputField:`input`')
    expect(client).toContain('jsx)(ModelInputTypes,')
    expect(client).not.toContain('ModelImageInputToggle')
    expect(client).not.toContain('dshModelModalityToggleCompact')
  })
})
