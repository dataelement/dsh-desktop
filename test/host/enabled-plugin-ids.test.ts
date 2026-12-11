import type { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { enabledPluginIds } from '../../src/host/upstream-api'

function loaderEntry(id: string, name: string, options?: { disabled?: boolean, group?: boolean, baseUrl?: string }) {
  return {
    id,
    disabled: options?.disabled === true,
    options: { name, group: options?.group === true },
    fiber: undefined,
    parent: { tree: { ctx: { baseUrl: options?.baseUrl } } }
  }
}

/** Inventory reads only loader.entries and ctx.get, so the fixture is not a full Cordis context. */
function inventoryContext(
  entries: ReturnType<typeof loaderEntry>[],
  packages?: { metaOf?: (specifier: string, parentURL: string) => { title?: string } }
): Context {
  return {
    loader: { entries: () => entries },
    get(name: string) {
      return name === 'pluginPackages' ? packages : undefined
    }
  } as unknown as Context
}

it('collects enabled ids when every resolved entry asks for display metadata', async () => {
  const seen: string[][] = []
  const ctx = inventoryContext([
    loaderEntry('kept', '@deepseek-ai/dsh-base', { baseUrl: 'file:///profile/' }),
    loaderEntry('abcd1234', '@deepseek-ai/anonymous', { baseUrl: 'file:///profile/' }),
    loaderEntry('off', '@deepseek-ai/off', { disabled: true, baseUrl: 'file:///profile/' }),
    loaderEntry('group', '@deepseek-ai/group', { group: true, baseUrl: 'file:///profile/' })
  ], {
    metaOf(specifier, parentURL) {
      seen.push([specifier, parentURL])
      return { title: specifier }
    }
  })
  expect(await enabledPluginIds(ctx)).toEqual(['@deepseek-ai/anonymous', 'kept'])
  expect(seen).toEqual([
    ['@deepseek-ai/dsh-base', 'file:///profile/'],
    ['@deepseek-ai/anonymous', 'file:///profile/'],
    ['@deepseek-ai/off', 'file:///profile/']
  ])
})

it('still lists enabled ids when pluginPackages has no metaOf', async () => {
  const ctx = inventoryContext([
    loaderEntry('kept', '@deepseek-ai/dsh-base', { baseUrl: 'file:///profile/' })
  ], {})
  expect(await enabledPluginIds(ctx)).toEqual(['kept'])
})
