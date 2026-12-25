import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, expect, test } from 'vitest'

const execute = promisify(execFile)
const appBootUrl = import.meta.resolve('@deepseek-ai/dsh-app-boot')
const temporary = []
const bundleName = 'installation-source-bundle'
const pluginName = 'installation-source-plugin'

afterEach(async () => {
  for (const root of temporary.splice(0)) await rm(root, { recursive: true, force: true })
})

async function write(path, value) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value))
}

async function plugin(directory, marker) {
  await write(join(directory, 'package.json'), {
    name: pluginName, version: '1.0.0', type: 'module',
    exports: {
      '.': { import: './import.js', require: './require.cjs' },
      './worker': { import: './worker.js', require: './worker.cjs' },
      './package.json': './package.json',
      './locale/*': './locale/*'
    }
  })
  await write(join(directory, 'import.js'), `export const marker = ${JSON.stringify(marker + '-import')}\n`)
  await write(join(directory, 'require.cjs'), `exports.marker = ${JSON.stringify(marker + '-require')}\n`)
  await write(join(directory, 'worker.js'), `export const marker = ${JSON.stringify(marker + '-worker')}\n`)
  await write(join(directory, 'worker.cjs'), `exports.marker = ${JSON.stringify(marker + '-worker-require')}\n`)
  await write(join(directory, 'locale', 'en.json'), { meta: { title: marker + ' title' } })
}

async function fixture(patches) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-installation-bundle-sources-')))
  temporary.push(root)
  const installation = join(root, 'installation')
  const profile = join(root, 'profiles', 'desktop')
  const anchor = join(installation, 'package.json')
  const bundle = join(installation, 'node_modules', bundleName)
  const profilePlugin = join(profile, 'node_modules', pluginName)
  await write(anchor, { name: 'source-test-app', version: '1.0.0', dependencies: { [bundleName]: '1.0.0' } })
  await write(join(bundle, 'package.json'), {
    name: bundleName, version: '1.0.0', type: 'module',
    dependencies: { [pluginName]: '1.0.0' },
    dsh: { bundle: { patch: './cordis.patch.yml' } }
  })
  await write(join(bundle, 'cordis.patch.yml'), patches)
  await write(join(profile, 'package.json'), {
    name: 'source-test-profile', version: '1.0.0',
    dsh: { profile: { bundles: [bundleName] } }
  })
  await write(join(profile, 'cordis.patch.yml'), [])
  await plugin(join(installation, 'node_modules', pluginName), 'installation')
  await plugin(profilePlugin, 'profile')
  return { root, installation, profile, anchor, bundle, profilePlugin }
}

// A separate Node loader exercises conditional exports and metadata without Vitest's module transforms.
async function run(fixture, body) {
  const script = `
    import { composeEntries, loadProfileDirectory, profilePluginName, readPluginMeta, resolvePluginResource } from ${JSON.stringify(appBootUrl)}
    import { pathToFileURL } from 'node:url'
    const fixture = JSON.parse(process.argv[1])
    ${body}
  `
  const result = await execute(process.execPath, [
    '--expose-internals', '--input-type=module', '-e', script, JSON.stringify(fixture)
  ], { timeout: 20_000, maxBuffer: 128 * 1024 })
  return JSON.parse(result.stdout)
}

test('installation bundle rows retain their source through nested groups, subpaths and metadata', async () => {
  const patches = [{ insert: [
    { id: 'root', name: pluginName },
    { id: 'group', name: 'cordis:group', group: true, config: [
      { id: 'worker', name: pluginName + '/worker' }
    ] }
  ] }]
  const f = await fixture(patches)
  const before = await readFile(join(f.bundle, 'cordis.patch.yml'), 'utf8')
  const profileBefore = await readFile(join(f.profilePlugin, 'package.json'), 'utf8')
  const result = await run(f, `
    const profile = loadProfileDirectory('test', fixture.profile, fixture.anchor)
    const [root, group] = profile.layers[0].patches[0].insert
    const worker = group.config[0]
    const metadata = readPluginMeta(root.name, pathToFileURL(fixture.profile + '/').href)
    console.log(JSON.stringify({
      root, worker, groupName: group.name, metadata,
      rootMarker: (await import(root.name)).marker,
      workerMarker: (await import(worker.name)).marker
    }))
  `)
  expect(result.root.id).toBe('root')
  expect(result.root.name).toBe(pathToFileURL(join(f.installation, 'node_modules', pluginName, 'import.js')).href)
  expect(result.worker.id).toBe('worker')
  expect(result.worker.name).toBe(pathToFileURL(join(f.installation, 'node_modules', pluginName, 'worker.js')).href)
  expect(result.groupName).toBe('cordis:group')
  expect(result.rootMarker).toBe('installation-import')
  expect(result.workerMarker).toBe('installation-worker')
  expect(result.metadata.title).toEqual({ en: 'installation title' })
  expect(result.metadata.error).toBeUndefined()
  expect(await readFile(join(f.bundle, 'cordis.patch.yml'), 'utf8')).toBe(before)
  expect(await readFile(join(f.profilePlugin, 'package.json'), 'utf8')).toBe(profileBefore)
})

test('applies saved model settings by package name while retaining the installation module', async () => {
  const f = await fixture([{ insert: [{ id: 'llm-pi-ai', name: pluginName + '/worker' }] }])
  const config = { providers: { local: { models: [{ id: 'saved-model' }] } } }
  const patch = [{ id: 'llm-pi-ai', name: pluginName + '/worker', config }]
  await write(join(f.profile, 'cordis.patch.yml'), patch)
  const result = await run(f, `
    const profile = loadProfileDirectory('test', fixture.profile, fixture.anchor)
    const layers = profile.layers.map(layer => layer.patches)
    const warnings = []
    const [entry] = composeEntries([...layers, profile.patches,
      [{ id: 'llm-pi-ai', name: '${pluginName}', config: {} }]
    ], line => warnings.push(line))
    console.log(JSON.stringify({ config: entry.config, persistedName: profilePluginName(entry),
      module: (await import(entry.name)).marker, warnings }))
  `)
  expect(result.config).toEqual(config)
  expect(result.persistedName).toBe(pluginName + '/worker')
  expect(result.module).toBe('installation-worker')
  expect(result.warnings).toHaveLength(1)
  expect(result.warnings[0]).toContain('name mismatch')
  expect(JSON.parse(await readFile(join(f.profile, 'cordis.patch.yml'), 'utf8'))).toEqual(patch)
})

test('saving settings writes a portable package name and reloads the saved config', async () => {
  const f = await fixture([{ insert: [{ id: 'models', name: pluginName }] }])
  await write(join(f.profile, 'cordis.yml'), [])
  await write(join(f.installation, 'node_modules', pluginName, 'import.js'), 'export function apply() {}')
  const result = await run(f, `
    import { boot, readProfilePatches } from ${JSON.stringify(appBootUrl)}
    import ConfigEditor from '@deepseek-ai/dsh-config-editor'
    import { readFile } from 'node:fs/promises'
    import { parse } from 'yaml'
    const profile = { dir: fixture.profile, installAnchor: fixture.anchor, home: fixture.root,
      patchPath: fixture.profile + '/cordis.patch.yml', overlayPaths: [] }
    const start = () => boot('test', fixture.profile + '/cordis.yml', readProfilePatches('test', profile),
      ctx => { ctx.provide('profileContext', profile) }, pathToFileURL(fixture.profile + '/').href)
    const ctx = await start()
    try {
      await ctx.plugin(ConfigEditor)
      const entry = ctx.configEditor.entries().find(entry => entry.options.id === 'models')
      await ctx.configEditor.edit(entry, () => ({ model: 'first' }))
      await ctx.configEditor.edit(entry, () => ({ model: 'second' }))
    } finally { await ctx.fiber.dispose() }
    const restarted = await start()
    try {
      const row = [...restarted.loader.entries()].find(entry => entry.options.id === 'models')
      console.log(JSON.stringify({ saved: parse(await readFile(profile.patchPath, 'utf8')), loaded: row.options.config }))
    } finally { await restarted.fiber.dispose() }
  `)
  expect(result.saved).toEqual([{ id: 'models', name: pluginName, config: { model: 'second' } }])
  expect(result.loaded).toEqual({ model: 'second' })
})

test('profile-owned bundles and explicit profile overrides retain bare module names', async () => {
  const f = await fixture([{ insert: [{ id: 'root', name: pluginName }] }])
  const thirdPartyName = 'profile-source-bundle'
  const thirdParty = join(f.profile, 'node_modules', thirdPartyName)
  await write(join(thirdParty, 'package.json'), {
    name: thirdPartyName, version: '1.0.0',
    dsh: { bundle: { patch: './cordis.patch.yml' } }
  })
  await write(join(thirdParty, 'cordis.patch.yml'), [{ insert: [{ id: 'ordinary', name: pluginName }] }])
  await write(join(f.profile, 'package.json'), {
    name: 'source-test-profile', version: '1.0.0',
    dsh: { profile: { bundles: [bundleName, thirdPartyName] } }
  })
  await write(join(f.profile, 'cordis.patch.yml'), [{ id: 'root', name: pluginName }])
  const result = await run(f, `
    const profile = loadProfileDirectory('test', fixture.profile, fixture.anchor)
    console.log(JSON.stringify({
      installed: profile.layers[0].patches[0].insert[0].name,
      ordinary: profile.layers[1].patches[0].insert[0].name,
      override: profile.patches[0].name,
      selected: (await import(pathToFileURL(resolvePluginResource(profile.patches[0].name, pathToFileURL(fixture.profile + '/package.json').href)).href)).marker
    }))
  `)
  expect(result.installed.startsWith('file:')).toBe(true)
  expect(result.ordinary).toBe(pluginName)
  expect(result.override).toBe(pluginName)
  expect(result.selected).toBe('profile-import')
})

test('missing installation bundle module preserves the original resolution error as its cause', async () => {
  const missing = 'installation-source-missing'
  const f = await fixture([{ insert: [{ id: 'missing', name: missing }] }])
  const result = await run(f, `
    try {
      loadProfileDirectory('test', fixture.profile, fixture.anchor)
      throw new Error('Expected missing installation source to fail')
    } catch (error) {
      const chain = []
      for (let cause = error; cause; cause = cause.cause) {
        chain.push({ message: cause.message, code: cause.code })
      }
      console.log(JSON.stringify({ chain, diagnostic: error.dshPluginFailure }))
    }
  `)
  expect(result.chain).toHaveLength(3)
  expect(result.chain[0].message).toContain(bundleName)
  expect(result.chain[1].message).toContain(missing)
  expect(result.chain[1].message).toContain(join(f.bundle, 'package.json'))
  expect(result.chain[2].code).toBe('ERR_MODULE_NOT_FOUND')
  expect(result.chain[2].message).toContain(missing)
  expect(result.diagnostic).toMatchObject({ stage: 'prepare', packageName: bundleName, owner: { shipped: true } })
})
