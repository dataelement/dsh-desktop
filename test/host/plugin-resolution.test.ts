import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { DesktopHostFatalError, DesktopHostProcess } from '../../src/main/shell/backend/host-process'
import { DESKTOP_SAFE_PRODUCT_PATCH, writeDesktopProductPatch } from '../../src/main/shell/product-patch'
import { ensureHostBundle, hostBundle } from './host-bundle-helper'
import { repairProfileCorePackages } from '../../src/main/profile/profile-core-repair'
import { COMPUTER_USE_OFF_PATCH } from './pin-computer-use-off'

const require = createRequire(import.meta.url)
const electron = require('electron') as string
const root = resolve(import.meta.dirname, '../..')
const temporary: string[] = []

beforeAll(async () => {
  await ensureHostBundle()
}, 180_000)

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('loads the installation bundles on the new host', async () => {
  const home = await temporaryHome()
  const result = await boot(home, {})
  expect(result.ok, result.diagnostic.slice(0, 500)).toBe(true)
  expect(result.diagnostic.includes('@deepseek-ai/dsh-client-modules')).toBe(true)
  const native = ['include:cua-macos', 'include:cua-windows', 'include:frame-forwarding', 'include:app-cast', 'include:cua-animations']
  for (const id of native) expect(result.enabledPlugins, id).not.toContain(id)
  if (process.platform === 'linux') expect(result.enabledPlugins).not.toContain('include:ui-cua')
  else expect(result.enabledPlugins).toContain('include:ui-cua')
}, 120_000)

it('loads native Computer Use plugins when the profile does not write the switch', async ({ onTestFinished }) => {
  const home = await temporaryHome()
  const profile = join(home, 'profiles', 'desktop')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } }
  }))
  await writeFile(join(profile, 'cordis.yml'), '[]\n')
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
  const host = new DesktopHostProcess({
    node: electron,
    entry: hostBundle,
    runtimeDir: root,
    projectDir: profile,
    dshHome: home,
    profile: 'desktop',
    environment: { DSH_DESKTOP_PATCH_FILE: await writeDesktopProductPatch(home) },
    primaryRuntime: join(home, 'unused-runtime')
  })
  let started = false
  let reader: ChildProcessWithoutNullStreams
  try {
    const ready = await host.start()
    started = true
    // Start after Host boot: the previous global PID diff would kill this unrelated log reader.
    reader = spawn(process.execPath, ['-e', 'process.stdin.resume()', 'dsh-cua-native.log'], { windowsHide: true })
    await once(reader, 'spawn')
    onTestFinished(async () => {
      if (reader.exitCode !== null || reader.signalCode !== null) return
      const closed = once(reader, 'close')
      reader.stdin.end()
      await closed
    })
    const ids = ready.enabledPlugins ?? []
    if (process.platform === 'linux') {
      expect(ids).not.toContain('include:ui-cua')
      for (const id of ['include:cua-macos', 'include:cua-windows', 'include:frame-forwarding', 'include:app-cast', 'include:cua-animations']) {
        expect(ids, id).not.toContain(id)
      }
    } else {
      expect(ids).toContain('include:ui-cua')
      expect(ids).toContain('include:frame-forwarding')
      expect(ids).toContain('include:app-cast')
      expect(ids).toContain('include:cua-animations')
      if (process.platform === 'darwin') expect(ids).toContain('include:cua-macos')
      if (process.platform === 'win32') expect(ids).toContain('include:cua-windows')
    }
  } catch (error) {
    const diagnostic = error instanceof DesktopHostFatalError
      ? `${error.message}\n${error.diagnostic ?? ''}`
      : error instanceof Error ? error.message : String(error)
    throw new Error(diagnostic)
  } finally {
    await host.stop(started)
  }
  expect(reader.exitCode).toBeNull()
  expect(reader.signalCode).toBeNull()
}, 120_000)

it('migrates a profile that still selects the retired Computer Use bundle', async () => {
  const home = await temporaryHome()
  const result = await boot(home, { bundles: ['@deepseek-ai/dsh-cua-bundle'] })
  expect(result.ok, result.diagnostic).toBe(true)
  const manifest = JSON.parse(await readFile(join(home, 'profiles', 'desktop', 'package.json'), 'utf8')) as {
    dsh?: { profile?: { bundles?: string[] } }
  }
  expect(manifest.dsh?.profile?.bundles ?? []).not.toContain('@deepseek-ai/dsh-cua-bundle')
  const patch = await readFile(join(home, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8')
  expect(patch).toContain("id: ui-cua")
  expect(patch).toContain('enabled: true')
}, 120_000)

it('keeps the installation schedule when a profile contains an incompatible same-name package', async () => {
  const home = await temporaryHome()
  const directory = join(home, 'profiles', 'desktop', 'node_modules', '@deepseek-ai', 'dsh-schedule')
  await mkdir(directory, { recursive: true })
  const manifest = JSON.stringify({
    name: '@deepseek-ai/dsh-schedule', version: '0.2.0-rc.2', type: 'module',
    exports: { '.': './index.js', './package.json': './package.json' }
  })
  await writeFile(join(directory, 'package.json'), manifest)
  await writeFile(join(directory, 'index.js'), [
    "export const name = 'schedule'",
    "export const inject = ['agents']",
    'export function apply(ctx) { for (const agent of ctx.agents.roots()) void agent }'
  ].join('\n'))
  const result = await boot(home, {})
  expect(result.ok, result.diagnostic).toBe(true)
  expect(await readFile(join(directory, 'package.json'), 'utf8')).toBe(manifest)
}, 120_000)

it('removes only the stale schedule entry before the real Host starts without reinstalling', async () => {
  const home = await temporaryHome()
  const schedule = '@deepseek-ai/dsh-schedule'
  const directory = join(home, 'profiles', 'desktop', 'node_modules', schedule)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name: schedule, version: '0.2.0-rc.2', type: 'module', main: 'index.js' }))
  await writeFile(join(directory, 'index.js'), "export function apply(ctx) { return ctx.agents.roots() }\n")
  const result = await boot(home, { prepare: async profile => {
    await writeFile(join(profile, 'pnpm-lock.yaml'), '# previous selection\n')
    await repairProfileCorePackages({
      dshHome: home, profile: 'desktop', bundledNodeModulesPath: join(root, 'node_modules'), note: () => {}
    })
  } })
  expect(result.ok, result.diagnostic).toBe(true)
  await expect(readFile(join(directory, 'package.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(home, 'profiles', 'desktop', 'pnpm-lock.yaml'), 'utf8')).toBe('# previous selection\n')
}, 120_000)

it('loads a market plugin and its own dependency from the profile', async () => {
  const home = await temporaryHome()
  const marker = join(home, 'marker.txt')
  await installPlugin(join(home, 'profiles', 'node_modules', 'resolution-sample'), pluginEntry("import { marker } from 'sample-ordinary'"))
  await installOrdinary(join(home, 'profiles', 'node_modules', 'resolution-sample'), 'ordinary-loaded')
  const result = await boot(home, { marker, plugin: 'resolution-sample' })
  expect(result.ok, result.diagnostic).toBe(true)
  expect(await readFile(marker, 'utf8')).toBe('ordinary-loaded\n')
}, 120_000)

it('loads a symlinked plugin from its physical directory', async () => {
  const home = await temporaryHome()
  const marker = join(home, 'marker.txt')
  const source = join(home, 'linked-source')
  await installPlugin(source, pluginEntry("import { marker } from 'sample-ordinary'"))
  await installOrdinary(source, 'linked-ordinary')
  await mkdir(join(home, 'profiles', 'node_modules'), { recursive: true })
  await symlink(source, join(home, 'profiles', 'node_modules', 'resolution-sample'))
  const result = await boot(home, { marker, plugin: 'resolution-sample' })
  expect(result.ok, result.diagnostic).toBe(true)
  expect(await readFile(marker, 'utf8')).toBe('linked-ordinary\n')
}, 120_000)

it('keeps a missing host peer distinct from a missing plugin', async () => {
  const home = await temporaryHome()
  await installPlugin(join(home, 'profiles', 'node_modules', 'resolution-sample'), pluginEntry("import '@deepseek-ai/missing-host-peer'"))
  const peer = await boot(home, { plugin: 'resolution-sample' })
  expect(peer.ok, peer.diagnostic).toBe(true)
  expect(peer.diagnostic).toContain('@deepseek-ai/missing-host-peer')
  expect(peer.diagnostic).toContain('resolution-sample')
  expect(peer.pluginFailures?.some(item => item.packageName === 'resolution-sample' || item.owner?.packageName === 'resolution-sample'), JSON.stringify(peer.pluginFailures)).toBe(true)
  expect(peer.diagnostic).not.toContain('host fallback from')

  const absentHome = await temporaryHome()
  const absent = await boot(absentHome, { plugin: 'resolution-absent' })
  expect(absent.ok, absent.diagnostic).toBe(true)
  expect(absent.diagnostic).toContain('resolution-absent')
  expect(absent.diagnostic).not.toContain('@deepseek-ai/missing-host-peer')
  expect(absent.diagnostic).not.toContain('sample-ordinary-missing')
}, 120_000)

it('carries bundle owner metadata when a profile bundle fails to import', async () => {
  const home = await temporaryHome()
  const directory = join(home, 'profiles', 'node_modules', 'resolution-sample')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({
    name: 'resolution-sample',
    version: '1.0.0',
    type: 'module',
    dsh: { bundle: { patch: './cordis.patch.yml' } }
  }))
  await writeFile(join(directory, 'cordis.patch.yml'), '- insert:\n    - id: resolution-sample\n      name: resolution-sample\n')
  await writeFile(join(directory, 'index.js'), "import '@deepseek-ai/missing-host-peer'\nexport function apply() {}\n")
  const result = await boot(home, { bundles: ['resolution-sample'] })
  expect(result.ok, result.diagnostic).toBe(true)
  expect(result.pluginFailures?.some(item => item.owner?.packageName === 'resolution-sample'), JSON.stringify(result.pluginFailures)).toBe(true)
}, 120_000)

it('does not silently isolate an unknown handwritten row as an installed plugin', async () => {
  const home = await temporaryHome()
  const result = await boot(home, { prepare: async profile => {
    await writeFile(join(profile, 'cordis.patch.yml'), `${COMPUTER_USE_OFF_PATCH}\n- insert:\n    - id: unknown-plugin\n      name: handwritten-missing\n`)
  } })
  expect(result.ok, result.diagnostic).toBe(false)
  expect(result.diagnostic).toContain('handwritten-missing')
}, 120_000)

it('opts the normal Desktop child into trying installed plugins with stale bundle and entry requirements', async () => {
  const home = await temporaryHome()
  const directory = join(home, 'profiles', 'node_modules', 'resolution-sample')
  const marker = join(home, 'trial-marker')
  await installPlugin(directory, pluginEntry("const marker = 'tried'"))
  await writeFile(join(directory, 'package.json'), JSON.stringify({
    name: 'resolution-sample', version: '1.0.0', type: 'module', exports: { '.': './index.js' },
    peerDependencies: { '@deepseek-ai/dsh': '0.1.7-rc.1' }, dsh: { bundle: { patch: './cordis.patch.yml' } }
  }))
  await writeFile(join(directory, 'cordis.patch.yml'), '- insert:\n    - id: stale-trial\n      name: resolution-sample\n')
  const result = await boot(home, { bundles: ['resolution-sample'], marker })
  expect(result.ok, result.diagnostic).toBe(true)
  expect(await readFile(marker, 'utf8')).toBe('tried\n')
  expect(result.enabledPlugins).toContain('include:stale-trial')
}, 120_000)

it('does not load a package listed in the desktop skip record', async () => {
  const home = await temporaryHome()
  const marker = join(home, 'skip-marker')
  await installPlugin(join(home, 'profiles', 'node_modules', 'resolution-sample'), pluginEntry("import { marker } from 'sample-ordinary'"))
  await installOrdinary(join(home, 'profiles', 'node_modules', 'resolution-sample'), 'should-not-load')
  const result = await boot(home, {
    marker,
    plugin: 'resolution-sample',
    skipPlugins: JSON.stringify([{ packageName: 'resolution-sample' }])
  })
  expect(result.ok, result.diagnostic).toBe(true)
  await expect(readFile(marker, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  expect(result.enabledPlugins ?? []).not.toContain('resolution-sample')
}, 120_000)

it('names a missing ordinary dependency instead of the plugin package', async () => {
  const home = await temporaryHome()
  await installPlugin(join(home, 'profiles', 'node_modules', 'resolution-sample'), pluginEntry("import 'sample-ordinary-missing'"))
  const result = await boot(home, { plugin: 'resolution-sample' })
  expect(result.ok, result.diagnostic).toBe(true)
  expect(result.diagnostic).toContain('sample-ordinary-missing')
  expect(result.diagnostic).toContain('resolution-sample')
  expect(result.pluginFailures?.some(item => item.packageName === 'resolution-sample' || item.owner?.packageName === 'resolution-sample'), JSON.stringify(result.pluginFailures)).toBe(true)
  expect(result.diagnostic).not.toContain('@deepseek-ai/missing-host-peer')
  expect(result.diagnostic).not.toContain('host fallback from')
}, 120_000)

function pluginEntry(importLine: string): string {
  return [
    importLine,
    "import { appendFileSync } from 'node:fs'",
    'const target = process.env.DSH_RESOLUTION_MARKER',
    "if (typeof target === 'string' && target.length > 0 && typeof marker === 'string') appendFileSync(target, marker + '\\n')",
    "export const name = 'resolution-sample'",
    'export const inject = []',
    'export function apply() {}',
    ''
  ].join('\n')
}

async function temporaryHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'dsh-resolution-'))
  temporary.push(home)
  return home
}

async function installPlugin(directory: string, entry: string): Promise<void> {
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({
    name: 'resolution-sample',
    version: '1.0.0',
    private: true,
    type: 'module',
    exports: { '.': './index.js' }
  }))
  await writeFile(join(directory, 'index.js'), entry)
}

async function installOrdinary(pluginDirectory: string, marker: string): Promise<void> {
  const directory = join(pluginDirectory, 'node_modules', 'sample-ordinary')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({
    name: 'sample-ordinary',
    version: '1.0.0',
    type: 'module',
    exports: { '.': './index.js' }
  }))
  await writeFile(join(directory, 'index.js'), `export const marker = ${JSON.stringify(marker)}\n`)
}

async function boot(home: string, input: { marker?: string, plugin?: string, bundles?: string[], skipPlugins?: string, prepare?: (profile: string) => Promise<void> }): Promise<{ ok: boolean, diagnostic: string, enabledPlugins?: readonly string[], pluginFailures?: readonly { message?: string, packageName?: string, owner?: { packageName?: string } }[] }> {
  await ensureHostBundle()
  const profile = join(home, 'profiles', 'desktop')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    private: true,
    dependencies: input.plugin === undefined ? {} : { [input.plugin]: '1.0.0' },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...(input.bundles ?? [])] } }
  }))
  await writeFile(join(profile, 'cordis.yml'), '[]\n')
  await writeFile(join(profile, 'cordis.patch.yml'), input.bundles?.includes('@deepseek-ai/dsh-cua-bundle') ? '[]\n' : COMPUTER_USE_OFF_PATCH)
  const patch = join(home, 'resolution.patch.yml')
  const pluginRow = input.plugin === undefined ? '' : `- insert:\n    - id: ${input.plugin}\n      name: ${input.plugin}\n`
  await writeFile(patch, `${DESKTOP_SAFE_PRODUCT_PATCH}${pluginRow}`)
  await input.prepare?.(profile)
  const host = new DesktopHostProcess({
    node: electron,
    entry: hostBundle,
    runtimeDir: root,
    projectDir: profile,
    dshHome: home,
    profile: 'desktop',
    environment: {
      DSH_DESKTOP_PATCH_FILE: patch,
      ...(input.marker === undefined ? {} : { DSH_RESOLUTION_MARKER: input.marker }),
      ...(input.skipPlugins === undefined ? {} : { DSH_DESKTOP_SKIP_PLUGINS: input.skipPlugins })
    },
    primaryRuntime: join(home, 'unused-runtime')
  })
  let started = false
  try {
    const ready = await host.start()
    started = true
    return {
      ok: true,
      diagnostic: JSON.stringify({ injections: ready.injections, pluginFailures: ready.pluginFailures ?? [] }),
      enabledPlugins: ready.enabledPlugins,
      pluginFailures: ready.pluginFailures
    }
  } catch (error) {
    const diagnostic = error instanceof DesktopHostFatalError
      ? `${error.message}\n${error.diagnostic ?? ''}`
      : error instanceof Error ? error.message : String(error)
    return { ok: false, diagnostic }
  } finally {
    // Let this Host dispose its own plugins. Negative boot cases cannot acknowledge shutdown.
    await host.stop(started)
  }
}
