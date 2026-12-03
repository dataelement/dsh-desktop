import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { patchPath } from './patch-path'

async function chineseCopy(): Promise<Record<string, string>> {
  const client = await readFile('node_modules/@deepseek-ai/dsh-client-ui-settings-models/lib/client.js', 'utf8')
  const start = client.indexOf('const zh=')
  const end = client.indexOf(';const ja=', start)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  return Function(client.slice(start, end) + ';return zh')() as Record<string, string>
}

describe('model provider product copy', () => {
  it('retains the provider entry points and onboarding title in Chinese', async () => {
    const copy = await chineseCopy()
    expect(copy.addCatalog).toBe('第三方模型提供商')
    expect(copy.addCustom).toBe('自定义模型 API')
    expect(copy.onboardingTitle).toBe('接入模型提供方')
    expect(copy.fetchSelectAll).toBe('全选')
    expect(copy.fetchDeselectAll).toBe('取消全选')
  })

  it('keeps the package patch limited to one product-copy substitution', async () => {
    const patch = await readFile(patchPath('@deepseek-ai/dsh-client-ui-settings-models'), 'utf8')
    const removed = patch.split('\n').filter(line => line.startsWith('-') && !line.startsWith('---')).map(line => line.slice(1))
    const added = patch.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).map(line => line.slice(1))
    expect(removed).toHaveLength(1)
    expect(added).toEqual(removed.map(line => line.replace('onboardingTitle:`添加一个 API Key 开始使用`', 'onboardingTitle:`接入模型提供方`')))
  })
})
