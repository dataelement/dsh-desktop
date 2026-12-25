import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { beforeAll, expect, it } from 'vitest'
import { DesktopHostProcess } from '../../src/main/shell/backend/host-process'
import { writeDesktopProductPatch } from '../../src/main/shell/product-patch'
import { createPluginRecoveryController } from '../../src/main/shell/plugin-recovery-controller'
import { readPluginSkipRecords } from '../../src/main/shell/plugin-skip-record'
import { SAFE_MODE_PROFILE } from '../../src/shared/safe-mode-profile'
import { ensureHostBundle, hostBundle } from './host-bundle-helper'
import { COMPUTER_USE_OFF_PATCH } from './pin-computer-use-off'

beforeAll(ensureHostBundle, 180_000)

const product = ['dsh-desktop-client-ui', 'dsh-desktop-office', 'dsh-ppt-composer', 'dsh-desktop-workbenches', 'dsh-desktop-market-installer']

// Fault only the child process. Keep the real overlay, package identities,
// profile resolution and startup audit intact, including in Safe Mode.
async function launch(broken: string[], safe = false, extra?: string) {
  const home = await mkdtemp(join(tmpdir(), 'desktop-contributions-'))
  const profile = safe ? SAFE_MODE_PROFILE : 'desktop'
  const directory = join(home, 'profiles', profile)
  const entry = join(home, 'inject.mjs')
  try {
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({
      name: 'dsh-profile-desktop', private: true,
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } }
    }))
    await writeFile(join(directory, 'cordis.yml'), '[]\n')
    await writeFile(join(directory, 'cordis.patch.yml'), COMPUTER_USE_OFF_PATCH)
    const patch = await writeDesktopProductPatch(home, safe ? 'safe' : 'desktop', extra ? { dshDesktopHostPlugins: [extra] } : undefined)
    await writeFile(entry, `
      import { registerHooks } from 'node:module'
      import { pathToFileURL } from 'node:url'
      const broken = ${JSON.stringify(broken)}
      registerHooks({
        resolve(id, ctx, next) {
          if (broken.includes(id)) throw new Error('test import: ' + id)
          return next(id, ctx)
        },
        load(url, ctx, next) {
          if (broken.some(name => url.endsWith('/' + name))) throw new Error('test import: ' + url)
          return next(url, ctx)
        }
      })
      process.argv[1] = ${JSON.stringify(hostBundle)}
      await import(pathToFileURL(process.argv[1]).href)
    `)
    const host = new DesktopHostProcess({
      node: createRequire(import.meta.url)('electron') as string, entry, runtimeDir: resolve(import.meta.dirname, '../..'),
      projectDir: directory, dshHome: home, profile,
      environment: { DSH_DESKTOP_PATCH_FILE: patch, DSH_DESKTOP_SAFE_MODE: safe ? '1' : '0' }
    })
    try {
      return await host.start()
    } finally {
      await host.stop()
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

it('isolates optional Desktop contributions without treating them as third-party packages', async () => {
  const ready = await launch(product)
  for (const name of product) {
    expect(ready.pluginFailures).toContainEqual(expect.objectContaining({
      entryId: name, shipped: true, stage: 'import', owner: expect.objectContaining({ packageName: name })
    }))
  }
  expect(ready.enabledPlugins).toContain('include:session-controller')
}, 45_000)

it('can still enter Safe Mode when its Desktop client UI contribution cannot import', async () => {
  const ready = await launch(['dsh-desktop-client-ui'], true)
  expect(ready.pluginFailures).toContainEqual(expect.objectContaining({ entryId: 'dsh-desktop-client-ui', shipped: true }))
}, 45_000)

it('does not extend optional status to other product overlay entries', async () => {
  await expect(launch([], false, 'unknown-overlay-addon')).rejects.toThrow(/unknown-overlay-addon \(required\)/u)
}, 45_000)

it('isolates a Computer Use runtime group import without losing the web-app bundle', async () => {
  const ready = await launch(['@deepseek-ai/dsh-cua/lib/runtime-group.js'])
  expect(ready.pluginFailures).toContainEqual(expect.objectContaining({
    entryId: 'cua-runtime', shipped: true, stage: 'import', owner: expect.objectContaining({ packageName: '@deepseek-ai/dsh-cua' })
  }))
  expect(ready.enabledPlugins).toContain('include:session-controller')
}, 45_000)

it('clears late activation and skips a repeatedly stuck hand-written row until retry', async () => {
  const home = await mkdtemp(join(tmpdir(), 'desktop-hand-row-'))
  const directory = join(home, 'profiles', 'desktop')
  const plugin = join(directory, 'node_modules', 'hand-plugin')
  const signal = join(home, 'hand-plugin.ready')
  const controller = createPluginRecoveryController(home, false, '4')
  try {
    await mkdir(plugin, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({
      name: 'dsh-profile-desktop', private: true, dependencies: { 'hand-plugin': '1.0.0' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } }
    }))
    await writeFile(join(directory, 'cordis.yml'), '[]\n')
    await writeFile(join(directory, 'cordis.patch.yml'), [COMPUTER_USE_OFF_PATCH.trimEnd(),
      '- insert:',
      '    - id: hand-plugin-row',
      '      name: hand-plugin',
      ''
    ].join('\n'))
    await writeFile(join(plugin, 'package.json'), JSON.stringify({
      name: 'hand-plugin', version: '1.0.0', type: 'module', exports: './index.mjs'
    }))
    await writeFile(join(plugin, 'index.mjs'), [
      "import { access } from 'node:fs/promises'",
      "while (true) { try { await access(process.env.HAND_PLUGIN_SIGNAL); break } catch { await new Promise(resolve => setTimeout(resolve, 10)) } }",
      'export function apply() {}', ''
    ].join('\n'))
    const patch = await writeDesktopProductPatch(home)
    let resolveRecovered: (() => void) | undefined
    const recovered = new Promise<void>(resolve => { resolveRecovered = resolve })
    let lastRows: readonly { entryId?: string }[] = []
    type Launch = 'hang' | 'skip-once' | 'normal'
    const createHost = async (launch: Launch) => new DesktopHostProcess({
      node: createRequire(import.meta.url)('electron') as string,
      entry: hostBundle,
      runtimeDir: resolve(import.meta.dirname, '../..'),
      projectDir: directory,
      dshHome: home,
      profile: 'desktop',
      environment: {
        DSH_DESKTOP_PATCH_FILE: patch,
        DSH_DESKTOP_SKIP_PLUGINS: await controller.prepare(launch === 'skip-once'),
        // The budget is shared by all plugins, including HMR during Windows startup.
        // Shorten it only for launches that deliberately leave the import pending.
        ...(launch === 'hang' ? { DSH_OPTIONAL_STARTUP_MS: '1500' } : {}),
        HAND_PLUGIN_SIGNAL: signal
      },
      onPluginStatus: (rows, active) => {
        void controller.publish(rows, active, () => {}).then(() => {
          if (active.some(row => row.entryId === 'hand-plugin-row')) {
            lastRows = rows
            resolveRecovered?.()
          }
        })
      }
    })
    const run = async (launch: Launch) => {
      const child = await createHost(launch)
      try {
        const ready = await child.start()
        await controller.publish(ready.pluginFailures ?? [], ready.pluginActivations ?? [], () => {})
        return ready
      } finally {
        await child.stop()
      }
    }
    const host = await createHost('hang')
    try {
      const ready = await host.start()
      await controller.publish(ready.pluginFailures ?? [], ready.pluginActivations ?? [], () => {})
      expect(ready.pluginFailures).toEqual(expect.arrayContaining([expect.objectContaining({ entryId: 'hand-plugin-row', stage: 'hang' })]))
      await controller.enterWorkspace()
      expect(await readPluginSkipRecords(home)).toEqual([expect.objectContaining({ packageName: 'hand-plugin', entryId: 'hand-plugin-row', hangCount: 1 })])
      await writeFile(signal, '')
      await Promise.race([recovered, new Promise((_, reject) => setTimeout(() => reject(new Error('late activation not reported')), 3_000))])
      expect(await readPluginSkipRecords(home)).toEqual([])
      expect(lastRows.some(row => row.entryId === 'hand-plugin-row')).toBe(false)
    } finally {
      await host.stop()
    }
    await rm(signal)
    const row = { packageName: 'hand-plugin', entryId: 'hand-plugin-row' }
    expect((await run('skip-once')).pluginFailures).toContainEqual(expect.objectContaining({ ...row, stage: 'skipped', message: 'skipped for this launch' }))
    expect(await readPluginSkipRecords(home)).toEqual([])
    for (let i = 0; i < 2; i++) {
      await run('hang')
      expect(controller.failures).toContainEqual(expect.objectContaining({ ...row, stage: 'hang', isolationOnly: true }))
    }
    const skipped = await run('normal')
    expect(skipped.pluginFailures).toContainEqual(expect.objectContaining({ ...row, stage: 'skipped', isolationOnly: true }))
    expect(skipped.pluginFailures?.some(item => item.entryId === row.entryId && item.stage === 'hang')).toBe(false)
    expect(await controller.retry(row.packageName, '1.0.0', row.entryId, async () => true)).toBe('saved')
    await writeFile(signal, '')
    expect((await run('normal')).pluginActivations).toContainEqual({ ...row, pluginVersion: '1.0.0' })
    expect(await readPluginSkipRecords(home)).toEqual([])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}, 90_000)
