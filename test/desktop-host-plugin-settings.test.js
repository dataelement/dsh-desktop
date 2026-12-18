import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

describe('Desktop plugin market settings', () => {
  it.each([false, true])('omits the built-in image card and preserves the market entry with market composed: %s', async marketComposed => {
    const registrations = []
    let client
    const source = readFileSync(new URL('../packages/dsh-desktop-market-installer/client.js', import.meta.url), 'utf8')
    runInNewContext(source, {
      window: { __ModuleLoader__: { load(entry) { client = entry.factory(createRequire(import.meta.url)) } } },
      __DSH_BOOT__: { entries: marketComposed ? [{ id: 'dshmarket' }] : [] },
      document: { querySelector: () => ({}) }
    })
    client.apply({
      remote: {
        pluginManager: { listBundles: async () => ({ ok: true, value: [] }) },
        $on: () => () => {}
      },
      on: () => () => {},
      effect(callback) { callback() },
      locale: { register() {}, bind: () => key => key },
      slots: {
        inject(_name, callback) { callback() },
        register(options) { registrations.push(options) }
      }
    })
    expect(registrations.some(entry => entry.id === 'desktop-host-plugins')).toBe(false)
    expect(registrations).toEqual(marketComposed
      ? [
          expect.objectContaining({ name: 'plugins.tab', id: 'desktop-market-management' }),
          expect.objectContaining({ name: 'settings.section', id: 'desktop-market-settings' })
        ]
      : [expect.objectContaining({ name: 'settings.section', id: 'market' })])

  })
})
