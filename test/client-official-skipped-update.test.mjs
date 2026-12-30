// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import vm from 'node:vm'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import * as jsx from 'react/jsx-runtime'
import { expect, it, vi } from 'vitest'
import { PluginManager } from '@deepseek-ai/dsh-plugin-manager'
import { enableDesktopTrialProfile } from '@deepseek-ai/dsh-app-boot'
import { createGenerationPackageBackend } from '../packages/dsh-desktop-market-installer/generations/package-backend.mjs'
import { readDesired } from '../packages/dsh-desktop-market-installer/generations/registry.mjs'

// Exercise the locked official detail view, confirmation dialog and controller.
// Only the presentation primitives, remote transport and snapshot container are local.
async function loadPage() {
  const raw = await readFile('node_modules/@deepseek-ai/dsh-client-ui-plugin-manager/lib/client.js', 'utf8')
  const primitives = new Proxy({
    Button: ({ onClick, children, disabled }) => React.createElement('button', { onClick, disabled }, children),
    Modal: ({ children, footer }) => React.createElement('div', {}, children, footer)
  }, { get: (obj, id) => obj[id] || (() => null) })
  const dependencies = {
    react: React, 'react/jsx-runtime': jsx,
    '@deepseek-ai/dsh-client-ui-primitives/client': primitives,
    '@deepseek-ai/dsh-client-ui-slots/client': {},
    '@deepseek-ai/dsh-client-store': { createSnapshotStore(value) {
      return { getSnapshot: () => value, set(next) { value = typeof next === 'function' ? next(value) : next } }
    } }
  }
  let ui
  const load = reg => { ui = reg.factory(id => dependencies[id]) }
  vm.runInNewContext(raw.replace('return module.exports', 'return {PackageDetail,PluginManagerController,UpdateDialog}'), {
    window: { __ModuleLoader__: { load } }, console, document, crypto: webcrypto, setTimeout, clearTimeout, URL
  })
  return ui
}

const name = 'demo-plugin'
async function writeBundle(dir, version) {
  const target = join(dir, 'node_modules', name)
  await mkdir(target, { recursive: true })
  await writeFile(join(target, 'package.json'), JSON.stringify({ name, version, dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  await writeFile(join(target, 'cordis.patch.yml'), '- insert:\n  - id: demo\n    name: demo-plugin\n')
  await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { [name]: version } }))
}

// Real manager and generation publication, with deterministic offline registry and pnpm responses.
async function managerFor(home, dir) {
  await writeBundle(dir, '1.0.0')
  const backend = createGenerationPackageBackend({
    dshHome: home, nodeExecutablePath: process.execPath, pnpmEntryPath: 'unused',
    fetchImpl: async () => Response.json({ dist: { integrity: 'sha512-reviewed' } }),
    runInstall: async staging => {
      await writeBundle(staging, '2.0.0')
      await writeFile(join(staging, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
      return { code: 0, output: 'installed\n' }
    }
  })
  const hmr = { runExclusive: operation => operation(), reconcileProfile: vi.fn() }
  const registry = 'https://registry.example.invalid/'
  const manager = Object.assign(Object.create(PluginManager.prototype), {
    ctx: { loader: { entries: () => [] }, get: () => undefined },
    profile: { dir, name: 'desktop', startedBundles: [], installAnchor: resolve('node_modules/@deepseek-ai/dsh/package.json') },
    ownerContext: { get: id => ({ profileBundlePackageBackend: backend, hmr })[id], emit: vi.fn(), parallel: vi.fn(async () => {}) },
    abort: new AbortController(), installs: new Map(), installedFrom: new Map(), packageOperations: new Set(),
    managementBundles: new Set(), ownerEntryId: 'include:manager', lockWaitMs: 1000, metas: new Map(),
    versionListLimit: 20, versionLookupConcurrency: 3,
    registries: async () => ({ resolved: null, registry, fallbackRegistries: [] }),
    askRegistries: async spec => ({ answer: spec === name ? { versions: ['1.0.0', '2.0.0'] } : { dsh: { bundle: {} } }, registry, attempts: [] })
  })
  await manager.selectBundle(name, true)
  return manager
}

it.each([undefined, 'nested:panel'])('updates a launch-skipped bundle through the official package details UI (entry: %s)', async entryId => {
  const home = await mkdtemp(join(tmpdir(), 'desktop-update-'))
  const dir = join(home, 'profiles', 'desktop')
  const revoke = enableDesktopTrialProfile(dir)
  vi.stubEnv('DSH_DESKTOP_SKIP_PLUGINS', JSON.stringify([{ packageName: name, entryId }]))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const mount = document.createElement('div')
  const root = createRoot(mount)
  try {
    const manager = await managerFor(home, dir)
    const pkg = manager.listing(new Set([name]))[0]
    expect(pkg).toMatchObject({ name, enabled: true, installed: true, update: 'registry' })
    const ui = await loadPage()
    const remote = key => async (...args) => ({ ok: true, value: await manager[key](...args) })
    const ctrl = new ui.PluginManagerController({ configForms: { describe() {} },
      remote: { pluginManager: { listVersions: remote('listVersions'), updateBundle: remote('updateBundle') } } })
    ctrl.load = async () => {} // No second inventory after settlement.
    const actions = ctrl.inject({}, {}, String)
    await ctrl.checkVersions(name)
    const versions = ctrl.getSnapshot().versions[name]
    const t = (key, params) => key + (params?.version || '')
    const noop = () => null
    await act(async () => root.render(React.createElement(ui.PackageDetail, {
      pkg, t, versions, resolveText: String, renderSlot: noop, sections: [], rowBusy: noop, renderFactory: noop,
      document: { name: pkg.name, version: pkg.version, fromNpm: false, language: 'en', details: {}, t, load: noop, retry: noop, image: noop },
      onEnsureVersions: noop, onUpdateVersion: version => actions.openUpdate(pkg.name, version)
    })))
    const click = label => act(async () => [...mount.querySelectorAll('button')].find(el => el.textContent === label).click())
    await click('versionsUpdateLabel2.0.0')
    const update = ctrl.getSnapshot().update
    expect(update.phase).toBe('confirm')
    let pending
    await act(async () => root.render(React.createElement(ui.UpdateDialog, { update, t, title: name, onRun: () => { pending = ctrl.runUpdate() } })))
    await click('update')
    await pending
    expect(ctrl.getSnapshot().update.result).toMatchObject({ step: 'install', result: { application: 'restart-required', version: '2.0.0' } })
    expect(await readDesired(home)).toHaveLength(1)
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    revoke()
    await rm(home, { recursive: true, force: true })
  }
})
