import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { autoRestartPlugin, identifyStartupRecovery, readWebBootFailure, type PluginFailureIdentifyOptions } from '../../src/main/shell/plugin-failure-identify'
import { createPluginRecoveryController } from '../../src/main/shell/plugin-recovery-controller'
import { listInstalledProfilePlugins } from '../../src/main/recovery/plugin-recovery'
import { DesktopHostFatalError } from '../../src/main/shell/backend/host-process'
import { readPluginSkipRecords } from '../../src/main/shell/plugin-skip-record'
import { PLUGIN_ISOLATION_BEGIN, PLUGIN_ISOLATION_END, PLUGIN_RUNTIME_OWNER_PREFIX } from '../../src/shared/plugin-startup-failure'

const temporary: string[] = []
const identifyAutoRestartPlugin = async (options: PluginFailureIdentifyOptions) => autoRestartPlugin(await identifyStartupRecovery(options), options)
const identifyStartupRecoveryPlugins = async (options: PluginFailureIdentifyOptions) => (await identifyStartupRecovery(options)).plugins

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function profileWithPlugin(name: string, patch: string): Promise<{ dshHome: string, pluginDir: string }> {
  const dshHome = await mkdtemp(join(tmpdir(), 'plugin-identify-'))
  temporary.push(dshHome)
  const profileDir = join(dshHome, 'profiles', 'desktop')
  const pluginDir = join(profileDir, 'node_modules', name)
  await mkdir(pluginDir, { recursive: true })
  await writeFile(join(profileDir, 'package.json'), JSON.stringify({
    dependencies: { [name]: '1.0.0' },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', name] } }
  }))
  await writeFile(join(pluginDir, 'package.json'), JSON.stringify({
    name,
    version: '1.0.0',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    dependencies: { '@x/core': '1.0.0' }
  }))
  await writeFile(join(pluginDir, 'cordis.patch.yml'), patch)
  return { dshHome, pluginDir }
}

it('isolates explicit Profile inserts without making dependencies market-managed', async () => {
  const { dshHome, pluginDir } = await profileWithPlugin('demo', '[]')
  const dir = join(pluginDir, '../..')
  const patch = join(dir, 'cordis.patch.yml')
  await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { demo: '1.0.0', library: '1' } }))
  await writeFile(patch, '- insert:\n    - { id: first, name: demo }\n    - { id: second, name: demo }\n    - { id: absent, name: unknown }\n- { id: config, name: library }\n')
  const c = createPluginRecoveryController(dshHome, false, '4')
  const first = { packageName: 'demo', entryId: 'first', isolationOnly: true }
  expect(JSON.parse(await c.prepare(true))).toEqual([{ ...first, thisLaunch: true }, { ...first, entryId: 'second', thisLaunch: true }])
  expect(await listInstalledProfilePlugins(dshHome, 'desktop')).toEqual([])
  expect(await listInstalledProfilePlugins(dshHome, 'desktop', 'switchable')).not.toContain('demo')
  for (let i = 0; i < 2; i++) {
    expect(await c.prepare(false)).toBe('[]')
    await c.publish([{ packageName: 'demo', entryId: 'first', stage: 'hang' }], [], () => {})
  }
  expect(JSON.parse(await c.prepare(false))).toEqual([first])
  await c.publish([{ ...first, stage: 'skipped' }], [], () => {})
  expect(await c.retry('demo', '1.0.0', 'first', async () => {
    await writeFile(patch, '- insert: [{ id: second, name: demo }]')
    return true
  })).toBe('stale')
  expect(await c.prepare(false)).toBe('[]')
  expect(await createPluginRecoveryController(dshHome, true, '4').prepare(true)).toBe('[]')
})

it('records each hang once per Host and accepts retry only for the currently visible version and row', async () => {
  const { dshHome } = await profileWithPlugin('demo', '[]\n')
  const controller = createPluginRecoveryController(dshHome, false, '4')
  const row = { stage: 'hang', packageName: 'demo', entryId: 'left:a' }
  const send = () => {}
  for (let i = 0; i < 2; ++i) {
    expect(await controller.prepare(false)).toBe('[]')
    await controller.publish([row], [], send)
    await controller.publish([row], [], send)
    expect(await readPluginSkipRecords(dshHome)).toMatchObject([{ hangCount: i + 1 }])
  }
  expect(JSON.parse(await controller.prepare(false))).toEqual([{ packageName: 'demo', entryId: 'left:a' }])
  expect(controller.skippedPackages.has('demo')).toBe(false)
  await controller.publish([{ ...row, stage: 'skipped' }], [], send)
  expect(await controller.retry('demo', '1.0.0', 'right:a')).toBe('stale')
  expect(await controller.retry('demo', '2.0.0', row.entryId)).toBe('stale')
  const before = await readPluginSkipRecords(dshHome)
  expect(await controller.retry('demo', '1.0.0', row.entryId, async () => false)).toBe('cancelled')
  expect(await readPluginSkipRecords(dshHome)).toEqual(before)
  expect(await controller.retry('demo', '1.0.0', row.entryId, async () => {
    await controller.publish([], [], send)
    return true
  })).toBe('stale')
  expect(await readPluginSkipRecords(dshHome)).toEqual(before)
  await controller.publish([{ ...row, stage: 'skipped' }], [], send)
  expect(await controller.retry('demo', '1.0.0', row.entryId, async () => true)).toBe('saved')
  expect(await controller.prepare(false)).toBe('[]')
  await controller.publish([], [{ ...row, pluginVersion: '1.0.0' }], send)
  expect(await readPluginSkipRecords(dshHome)).toEqual([])
})

it('discards late status snapshots and never writes a normal Profile skip from Safe Mode', async () => {
  const { dshHome } = await profileWithPlugin('demo', '[]\n')
  const normal = createPluginRecoveryController(dshHome, false, '4')
  const safe = createPluginRecoveryController(dshHome, true, '4')
  const failure = [{ stage: 'hang', packageName: 'demo' }]
  const late = normal.publish(failure, [], () => { throw new Error('late send') })
  normal.invalidate()
  await late
  expect(normal.failures).toEqual([])
  expect(await safe.prepare(true)).toBe('[]')
  await safe.publish(failure, [], () => {})
  expect(await safe.retry('demo', '1.0.0')).toBe('stale')
  expect(await readPluginSkipRecords(dshHome)).toEqual([])
})

it('keeps a timeout after a late failure, disable or unrelated success; only the exact activation clears it', async () => {
  const { dshHome } = await profileWithPlugin('demo', '[]\n')
  const c = createPluginRecoveryController(dshHome, false, '4')
  const row = { packageName: 'demo', pluginVersion: '1.0.0', entryId: 'left' }
  const send = () => {}
  await c.prepare(false)
  await c.publish([{ ...row, stage: 'hang' }], [], send)
  await c.publish([{ ...row, stage: 'apply' }], [], send)
  await c.publish([], [], send)
  await c.publish([], [{ ...row, entryId: 'right' }, { ...row, pluginVersion: '2' }], send)
  expect(await readPluginSkipRecords(dshHome)).toMatchObject([{ hangCount: 1 }])
  await c.prepare(false)
  await c.publish([{ ...row, stage: 'hang' }], [], send)
  expect(await readPluginSkipRecords(dshHome)).toMatchObject([{ hangCount: 2 }])
  await Promise.all([c.publish([], [row], send), c.publish([], [], send)])
  expect(await c.prepare(false)).toBe('[]')
  expect(await readPluginSkipRecords(dshHome)).toEqual([])
})

it('a confirmed uninstall clears the next launch, not the immutable skip in this Host', async () => {
  const { dshHome } = await profileWithPlugin('demo', '[]\n')
  const c = createPluginRecoveryController(dshHome, false, '4')
  for (let i = 0; i < 2; ++i) {
    await c.prepare(false)
    await c.publish([{ packageName: 'demo', stage: 'hang' }], [], () => {})
  }
  expect(await c.prepare(false)).not.toBe('[]')
  await c.uninstalled('demo')
  expect(c.skippedPackages.has('demo')).toBe(true)
  await c.publish([{ packageName: 'demo', stage: 'skipped' }], [], () => {})
  expect(c.failures).toMatchObject([{ stage: 'restart-required' }])
  expect(await c.retry('demo', '1.0.0')).toBe('stale')
  expect(await c.prepare(false)).toBe('[]')
})

describe('plugin failure identification', () => {
  it('uses the actual client core set for both browser report formats and ignores malformed entries', () => {
    const core = '@deepseek-ai/dsh-client-ui-chat'
    const message = `failed: ${core}, demo/client`
    const parsed = readWebBootFailure({ message, entries: [core, null, '', 'demo/client', core] })
    expect(parsed).toEqual(readWebBootFailure(message))
    expect(parsed?.failures).toMatchObject([{ entryId: core, required: true }, { entryId: 'demo/client', required: false }])
    expect(readWebBootFailure({ message: 'x'.repeat(20_001) })).toBeUndefined()
    expect(readWebBootFailure({ message: '' })).toBeUndefined()
  })

  it.each(['dependency', 'entry', 'mixed'])('does not offer batch repair from ambiguous %s hints', async mode => {
    const patch = '- insert:\n    - id: sidebar\n      name: unrelated\n'
    const { dshHome, pluginDir } = await profileWithPlugin('bundle-a', mode === 'entry' ? patch : '[]\n')
    const second = join(pluginDir, '..', 'bundle-b')
    await mkdir(second)
    await writeFile(join(second, 'package.json'), JSON.stringify({
      optionalDependencies: mode === 'dependency' ? { '@x/core': '*' } : {},
      dsh: { bundle: { patch: './cordis.patch.yml' } }
    }))
    await writeFile(join(second, 'cordis.patch.yml'), mode === 'dependency' ? '[]\n' : patch)
    const options = {
      dshHome, profile: 'desktop', installed: ['bundle-a', 'bundle-b'], message: 'failed to import loader entry row (bundle-b)',
      pluginFailures: [{ stage: 'import', packageName: mode === 'entry' ? 'leaf' : '@x/core', entryId: 'sidebar' }]
    }
    await expect(identifyStartupRecovery(options)).resolves.toEqual({ plugins: [], certain: false })
    const owned = { ...options, pluginFailures: options.pluginFailures.map(failure => ({ ...failure, owner: { packageName: 'bundle-a' } })) }
    const result = await identifyStartupRecovery(owned)
    expect(result).toEqual({ plugins: ['bundle-a'], certain: true })
    expect(autoRestartPlugin(result, owned)).toBeUndefined()
  })

  it('uses unique declarations only as hints and prefers the verified throwing frame', async () => {
    const { dshHome, pluginDir } = await profileWithPlugin('bundle-a', '- insert:\n    - id: sidebar\n      name: child\n')
    const options = { dshHome, profile: 'desktop', installed: ['bundle-a', 'bundle-b'] }
    for (const failure of [{ packageName: '@x/core' }, { entryId: 'sidebar' }, { chain: [{ packageName: '@x/core' }] }]) {
      await expect(identifyStartupRecovery({ ...options, pluginFailures: [failure] })).resolves.toEqual({ plugins: ['bundle-a'], certain: false })
    }
    const other = join(pluginDir, '..', 'bundle-b')
    await mkdir(other)
    await writeFile(join(other, 'index.js'), '')
    const diagnostic = `Error: failed\n    at tick (${join(other, 'index.js')}:1:1)`
    const result = await identifyStartupRecovery({ ...options, diagnostic, pluginFailures: [{ entryId: 'sidebar' }] })
    expect(result).toEqual({ plugins: ['bundle-b'], certain: true })
    expect(autoRestartPlugin(result, { ...options, diagnostic, pluginFailures: [{ entryId: 'sidebar' }] })).toBeUndefined()
    await writeFile(join(pluginDir, 'index.js'), '')
    await expect(identifyStartupRecovery({ ...options, diagnostic: `${diagnostic}\n    at call (${join(pluginDir, 'index.js')}:1:1)` }))
      .resolves.toEqual({ plugins: [], certain: false })
  })

  it('uses owner metadata when the failing module is an inner package', async () => {
    const { dshHome } = await profileWithPlugin('my-bundle', '- insert:\n    - id: sidebar\n      name: "@x/core"\n')
    await expect(identifyStartupRecoveryPlugins({
      message: 'failed to import loader entry sidebar (@x/core): boom',
      installed: ['my-bundle'],
      pluginFailures: [{
        stage: 'import',
        packageName: '@x/core',
        entryId: 'sidebar',
        message: 'boom',
        chain: [],
        owner: { packageName: 'my-bundle' }
      }],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual(['my-bundle'])
  })

  it('maps a waiting-service row back to the bundle that declared it', async () => {
    const { dshHome } = await profileWithPlugin('my-bundle', '- insert:\n    - id: sidebar\n      name: my-bundle\n')
    await expect(identifyStartupRecoveryPlugins({
      message: 'pending (waiting for service: missing)',
      installed: ['my-bundle'],
      pluginFailures: [{
        stage: 'activate',
        packageName: 'my-bundle',
        entryId: 'sidebar',
        message: 'pending',
        chain: []
      }],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual(['my-bundle'])
  })

  it('maps a file URL stack frame through the installed plugin directory', async () => {
    const { dshHome, pluginDir } = await profileWithPlugin('my-bundle', '[]\n')
    const frame = pathToFileURL(join(pluginDir, 'index.js')).href
    await expect(identifyStartupRecoveryPlugins({
      message: 'host exited',
      diagnostic: `Error: boom\n    at ${frame}:1:1`,
      installed: ['my-bundle'],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual(['my-bundle'])
  })

  it('treats an async triggering owner without a listener stack as a hint only', async () => {
    const { dshHome } = await profileWithPlugin('plugin-a', '[]\n')
    const options = {
      message: 'fatal load failure',
      diagnostic: `${PLUGIN_RUNTIME_OWNER_PREFIX}${JSON.stringify({ packageName: 'plugin-a' })}\nError: ENOENT\n    at async open (node:internal/fs/promises:641:25)`,
      installed: ['plugin-a', 'plugin-b'], dshHome, profile: 'desktop'
    }
    await expect(identifyStartupRecovery(options)).resolves.toEqual({ plugins: ['plugin-a'], certain: false })
    await expect(identifyAutoRestartPlugin(options)).resolves.toBeUndefined()
  })

  it('only restarts on a single verified throwing plugin without conflicting evidence', async () => {
    const { dshHome, pluginDir } = await profileWithPlugin('plugin-a', '[]\n')
    const root = join(dshHome, 'profiles', 'desktop', 'node_modules')
    await mkdir(join(root, 'plugin-b'))
    const file = join(pluginDir, 'index.js')
    const other = join(root, 'plugin-b', 'index.js')
    const options = { dshHome, profile: 'desktop', installed: ['plugin-a', 'plugin-b'] }
    const message = 'failed to import loader entry a (plugin-a): boom'
    const stack = `Error: boom\n    at tick (${pathToFileURL(file).href}:1:1)`
    const owner = (packageName: string) => `${PLUGIN_RUNTIME_OWNER_PREFIX}${JSON.stringify({ packageName })}\n`
    await expect(identifyAutoRestartPlugin({ ...options, message })).resolves.toBeUndefined()
    await expect(identifyAutoRestartPlugin({ ...options, diagnostic: stack })).resolves.toBeUndefined()
    await writeFile(file, '')
    await writeFile(other, '')
    await expect(identifyAutoRestartPlugin({ ...options, message: 'dsh desktop host exited with 1', diagnostic: stack })).resolves.toBeUndefined()
    await expect(identifyAutoRestartPlugin({ ...options, message: 'dsh desktop host exited with 1', diagnostic: `dsh: fatal uncaught exception: ${stack}` })).resolves.toBe('plugin-a')
    for (const diagnostic of [stack, owner('plugin-a') + stack, `${owner('plugin-a')}dsh: fatal load failure: ${stack}`]) {
      await expect(identifyAutoRestartPlugin({ ...options, diagnostic })).resolves.toBe('plugin-a')
    }
    for (const diagnostic of [
      owner('plugin-b') + stack,
      `${owner('plugin-b')}dsh: fatal uncaught exception: ${stack}`,
      `Error: boom\n    at open (node:fs:1:1)\n    at tick (${file}:1:1)`,
      owner('@deepseek-ai/dsh-base') + stack,
      `${stack}\n    at call (${pathToFileURL(other).href}:1:1)`,
      `${stack}\ndsh: fatal load failure: Error: ENOENT\n    at open (node:fs:1:1)`
    ]) {
      await expect(identifyAutoRestartPlugin({ ...options, diagnostic })).resolves.toBeUndefined()
    }
    await expect(identifyAutoRestartPlugin({ ...options, diagnostic: stack,
      pluginFailures: [{ stage: 'hang', owner: { packageName: 'plugin-a' }, chain: [] }]
    })).resolves.toBeUndefined()
  })

  it.each(['permission', 'approval', 'sandbox-policy', 'settings', 'llm', 'workspace', 'agent-loop'])(
    'does not attribute required %s failure to an optional plugin', async entryId => {
      await expect(identifyStartupRecovery({
        installed: ['plugin-b'],
        pluginFailures: [
          { stage: 'apply', entryId, required: true, chain: [] },
          { stage: 'apply', entryId: 'b', owner: { packageName: 'plugin-b' }, required: false, chain: [] }
        ]
      })).resolves.toEqual({ plugins: [], certain: false })
    }
  )

  it('honours the Host optional flag even on a row with a familiar id', async () => {
    await expect(identifyStartupRecovery({
      installed: ['plugin-b'],
      pluginFailures: [
        { stage: 'import', entryId: 'agent-loop', required: true },
        { stage: 'apply', entryId: 'settings', owner: { packageName: 'plugin-b' }, required: false }
      ]
    })).resolves.toEqual({ plugins: [], certain: false })
  })

  it('does not prefer a plugin when an older Host omits ownership and required on a competing failure', async () => {
    await expect(identifyStartupRecovery({
      installed: ['plugin-b'],
      pluginFailures: [{ entryId: 'other' }, { owner: { packageName: 'plugin-b' } }]
    })).resolves.toEqual({ plugins: [], certain: false })
  })

  it('offers an enabled Computer Use switch on direct Host evidence, never on frames alone or for an unrelated core failure', async () => {
    const { dshHome } = await profileWithPlugin('demo', '[]\n')
    const controller = createPluginRecoveryController(dshHome, false, '4')
    const cua = '@deepseek-ai/dsh-cua'
    const stack = '    at tick (/node_modules/@deepseek-ai/dsh-cua-macos/index.js:10:12)'
    const message = 'failed to import loader entry cua-macos (@deepseek-ai/dsh-cua-macos): boom'
    const row = { stage: 'import', packageName: '@deepseek-ai/dsh-cua-windows', owner: { packageName: '@deepseek-ai/dsh-web-app' } }
    const plugins = process.platform === 'linux' ? [] : [cua]
    for (const failure of [
      new DesktopHostFatalError(message, stack),
      new DesktopHostFatalError('startup failed', message + '\n' + stack),
      new DesktopHostFatalError('startup failed', stack, [{ stage: 'import', shipped: true,
        packageName: 'file:///app/runtime-group.js', owner: { packageName: cua } }]),
      new DesktopHostFatalError('startup failed', stack, [{ ...row, required: true }]),
      new DesktopHostFatalError('startup failed', stack, [{ ...row, required: false }])
    ]) {
      expect(await controller.identify(failure)).toMatchObject({ plugins, restart: undefined })
    }
    for (const failure of [
      new DesktopHostFatalError('unrelated failure', stack),
      new DesktopHostFatalError('unrelated failure', `${PLUGIN_ISOLATION_BEGIN}${message}${PLUGIN_ISOLATION_END}\n${stack}`),
      new DesktopHostFatalError('startup failed', stack, [{ ...row, required: false }, { entryId: 'permission', required: true }])
    ]) expect((await controller.identify(failure)).plugins).toEqual([])
    await writeFile(join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml'), '- id: ui-cua\n  config: { enabled: false }\n')
    expect((await controller.identify(new DesktopHostFatalError(message, stack, [row]))).plugins).toEqual([])
  })

  it('does not blame an unrelated optional plugin when a core entry failed', async () => {
    await expect(identifyStartupRecoveryPlugins({
      message: 'webserver failed',
      installed: ['plugin-b'],
      pluginFailures: [{
        stage: 'apply',
        entryId: 'webserver',
        packageName: '@deepseek-ai/dsh-host-webserver',
        owner: { packageName: '@deepseek-ai/dsh-base' },
        message: 'EADDRINUSE',
        chain: [],
        required: true
      }, {
        stage: 'apply',
        entryId: 'b',
        packageName: 'plugin-b',
        owner: { packageName: 'plugin-b' },
        message: 'b boom',
        chain: []
      }]
    })).resolves.toEqual([])
  })

  it('does not blame a previously isolated plugin for a core web boot failure', async () => {
    await expect(identifyStartupRecoveryPlugins({
      message: 'web boot: @deepseek-ai/dsh-client-ui-layout failed',
      installed: ['plugin-b'],
      pluginFailures: [{
        stage: 'apply',
        entryId: '@deepseek-ai/dsh-client-ui-layout',
        packageName: '@deepseek-ai/dsh-client-ui-layout',
        message: 'layout failed',
        chain: [],
        required: true
      }, {
        stage: 'apply',
        entryId: 'b',
        packageName: 'plugin-b',
        owner: { packageName: 'plugin-b' },
        message: 'b boom',
        chain: []
      }]
    })).resolves.toEqual([])
  })

  it('keeps a crash certain when the plugin stack also contains a cordis frame', async () => {
    const { dshHome, pluginDir } = await profileWithPlugin('plugin-a', '[]\n')
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    const frame = pathToFileURL(join(pluginDir, 'index.js')).href
    await writeFile(join(pluginDir, 'index.js'), '')
    await expect(identifyStartupRecovery({
      message: 'host exited',
      diagnostic: `${PLUGIN_RUNTIME_OWNER_PREFIX}${JSON.stringify({ packageName: 'plugin-a' })}\nError: boom\n    at apply (${frame}:1:1)\n    at Fiber.execute (file:///Applications/DSH.app/Contents/Resources/app/node_modules/@deepseek-ai/cordis/lib/index.js:385:24)`,
      installed: ['plugin-a'],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual({ plugins: ['plugin-a'], certain: true })
  })

  it('does not blame an earlier isolated plugin for a later crash', async () => {
    const { dshHome } = await profileWithPlugin('plugin-a', '[]\n')
    const otherDir = join(dshHome, 'profiles', 'desktop', 'node_modules', 'plugin-b')
    await mkdir(otherDir, { recursive: true })
    await writeFile(join(otherDir, 'package.json'), JSON.stringify({ name: 'plugin-b', version: '1.0.0' }))
    await writeFile(join(otherDir, 'index.js'), '')
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    const earlier = pathToFileURL(join(otherDir, 'index.js')).href
    await expect(identifyStartupRecovery({
      message: 'host exited',
      diagnostic: `warning: 1 entry did not activate\nb: Error: b boom\n    at apply (${earlier}:1:1)\n${PLUGIN_RUNTIME_OWNER_PREFIX}${JSON.stringify({ packageName: 'plugin-a' })}\nError: ECONNREFUSED\n    at TCPConnectWrap.afterConnect (node:net:1:1)`,
      installed: ['plugin-a', 'plugin-b'],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual({ plugins: ['plugin-a'], certain: false })
  })

  it('names the hanging plugin when a core entry is waiting for it', async () => {
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    await expect(identifyStartupRecovery({
      message: 'startup failed',
      installed: ['plugin-a'],
      pluginFailures: [{
        stage: 'activate',
        entryId: 'webserver',
        packageName: '@deepseek-ai/w',
        message: 'pending (waiting for services: x)',
        chain: [],
        required: true
      }, {
        stage: 'hang',
        entryId: 'a',
        packageName: 'plugin-a',
        owner: { packageName: 'plugin-a' },
        message: 'pending',
        chain: [],
        required: false
      }]
    })).resolves.toEqual({ plugins: ['plugin-a'], certain: false })
  })

  it('does not blame an earlier isolated plugin when a later crash has no owner', async () => {
    const { dshHome } = await profileWithPlugin('plugin-a', '[]\n')
    const otherDir = join(dshHome, 'profiles', 'desktop', 'node_modules', 'plugin-b')
    await mkdir(otherDir, { recursive: true })
    await writeFile(join(otherDir, 'package.json'), JSON.stringify({ name: 'plugin-b', version: '1.0.0' }))
    await writeFile(join(otherDir, 'index.js'), '')
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    const earlier = pathToFileURL(join(otherDir, 'index.js')).href
    const isolated = `${PLUGIN_ISOLATION_BEGIN}\nwarning: 1 entry did not activate\nb: Error: b boom\n    at apply (${earlier}:1:1)\n${PLUGIN_ISOLATION_END}`
    await expect(identifyStartupRecovery({
      message: 'host exited',
      diagnostic: `${isolated}\nTypeError: core broke\n    at emit (node:events:1:1)`,
      installed: ['plugin-a', 'plugin-b'],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual({ plugins: [], certain: false })
    await expect(identifyStartupRecovery({
      message: 'host exited',
      diagnostic: isolated,
      installed: ['plugin-a', 'plugin-b'],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual({ plugins: [], certain: false })
  })

  it('still names a later crash after an isolated plugin warning', async () => {
    const { dshHome, pluginDir } = await profileWithPlugin('plugin-a', '[]\n')
    const otherDir = join(dshHome, 'profiles', 'desktop', 'node_modules', 'plugin-b')
    await mkdir(otherDir, { recursive: true })
    await writeFile(join(otherDir, 'package.json'), JSON.stringify({ name: 'plugin-b', version: '1.0.0' }))
    await writeFile(join(otherDir, 'index.js'), '')
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    const earlier = pathToFileURL(join(otherDir, 'index.js')).href
    const later = pathToFileURL(join(pluginDir, 'index.js')).href
    await writeFile(join(pluginDir, 'index.js'), '')
    await expect(identifyStartupRecovery({
      message: 'host exited',
      diagnostic: `${PLUGIN_ISOLATION_BEGIN}\nwarning: 1 entry did not activate\nb (plugin-b): Error: first line\nsecond line without colon\n    at apply (${earlier}:1:1)\n${PLUGIN_ISOLATION_END}\nTypeError: a broke\n    at tick (${later}:1:1)`,
      installed: ['plugin-a', 'plugin-b'],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual({ plugins: ['plugin-a'], certain: true })
  })

  it('does not treat a plugin name in ordinary log noise as the crash cause', async () => {
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    await expect(identifyStartupRecovery({
      message: 'host exited',
      diagnostic: 'info loaded plugin-a ok\nFATAL out of memory',
      installed: ['plugin-a']
    })).resolves.toEqual({ plugins: [], certain: false })
    await expect(identifyStartupRecovery({
      message: 'dsh desktop host exited with 1: info loaded plugin-a ok\nFATAL out of memory',
      installed: ['plugin-a']
    })).resolves.toEqual({ plugins: [], certain: false })
  })

  it('does not blame an isolated plugin when the isolation begin marker was truncated', async () => {
    const { dshHome } = await profileWithPlugin('plugin-a', '[]\n')
    const otherDir = join(dshHome, 'profiles', 'desktop', 'node_modules', 'plugin-b')
    await mkdir(otherDir, { recursive: true })
    await writeFile(join(otherDir, 'package.json'), JSON.stringify({ name: 'plugin-b', version: '1.0.0' }))
    await writeFile(join(otherDir, 'index.js'), '')
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    const earlier = pathToFileURL(join(otherDir, 'index.js')).href
    await expect(identifyStartupRecovery({
      message: 'dsh desktop host exited with 1: warning leftover\nb (plugin-b): Error: b boom\n    at apply (' + earlier + ':1:1)\n' + PLUGIN_ISOLATION_END + '\nTypeError: core\n    at emit (node:events:1:1)',
      installed: ['plugin-a', 'plugin-b'],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual({ plugins: [], certain: false })
  })

  it('keeps the retired computer-use bundle when prepare fails and a diagnostic is present', async () => {
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    await expect(identifyStartupRecovery({
      message: 'dsh: failed to prepare profile bundle @deepseek-ai/dsh-cua-bundle',
      diagnostic: 'some log',
      installed: ['@deepseek-ai/dsh-cua-bundle', 'plugin-a']
    })).resolves.toEqual({ plugins: ['@deepseek-ai/dsh-cua-bundle'], certain: false })
  })

  it('lists a plugin as a possible cause when core code throws above it and there is no owner', async () => {
    const { dshHome, pluginDir } = await profileWithPlugin('plugin-a', '[]\n')
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    const frame = pathToFileURL(join(pluginDir, 'index.js')).href
    await writeFile(join(pluginDir, 'index.js'), '')
    await expect(identifyStartupRecovery({
      message: 'host exited',
      diagnostic: `TypeError: x\n    at write (file:///Applications/DSH.app/Contents/Resources/app/node_modules/@deepseek-ai/dsh-session/lib/index.js:9:1)\n    at tick (${frame}:1:1)`,
      installed: ['plugin-a'],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual({ plugins: ['plugin-a'], certain: false })
  })

  it.each([
    ['raw path', 'C:\\DSH\\resources\\app\\node_modules\\@deepseek-ai\\dsh-session\\lib\\index.js'],
    ['raw path with spaces', 'C:\\Program Files\\DSH Desktop\\resources\\app\\node_modules\\@deepseek-ai\\dsh-session\\lib\\index.js'],
    ['raw path with parentheses', 'C:\\Program Files (x86)\\DSH Desktop\\resources\\app\\node_modules\\@deepseek-ai\\dsh-session\\lib\\index.js'],
    ['file URL', 'file:///C:/Program%20Files/DSH%20Desktop/resources/app/node_modules/@deepseek-ai/dsh-session/lib/index.js']
  ])('lists a plugin only as a possible cause below a Windows core frame (%s)', async (_label, coreFrame) => {
    const { dshHome, pluginDir } = await profileWithPlugin('plugin-a', '[]\n')
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    const frame = pathToFileURL(join(pluginDir, 'index.js')).href
    await writeFile(join(pluginDir, 'index.js'), '')
    const diagnostic = `${PLUGIN_RUNTIME_OWNER_PREFIX}${JSON.stringify({ packageName: 'plugin-a' })}\nTypeError: x\n    at write (${coreFrame}:9:1)\n    at apply (${frame}:1:1)`
    const expected = { plugins: ['plugin-a'], certain: false }
    await expect(identifyStartupRecovery({
      message: 'host exited', diagnostic, installed: ['plugin-a'], dshHome, profile: 'desktop'
    })).resolves.toEqual(expected)
    await expect(identifyStartupRecovery({
      message: 'host exited', diagnostic, installed: ['plugin-a']
    })).resolves.toEqual(expected)
  })

  it.each(['Application Support', 'Program Files (x86)', 'plain'])('names the plugin that threw when the data directory is under "%s"', async parent => {
    const root = await mkdtemp(join(tmpdir(), 'plugin-identify-'))
    temporary.push(root)
    const dshHome = join(root, parent, 'harness')
    const pluginDir = join(dshHome, 'profiles', 'desktop', 'node_modules', 'plugin-a')
    await mkdir(pluginDir, { recursive: true })
    await writeFile(join(pluginDir, 'package.json'), JSON.stringify({ name: 'plugin-a', version: '1.0.0' }))
    const file = join(pluginDir, 'index.js')
    await writeFile(file, '')
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    // plugin-b owns the async context, but the code that threw belongs to plugin-a.
    const owner = `${PLUGIN_RUNTIME_OWNER_PREFIX}${JSON.stringify({ packageName: 'plugin-b' })}`
    for (const frame of [
      `at tick (${file}:1:1)`,
      `at ${file}:1:1`,
      `at async ${file}:1:1`,
      `at Object.tick [as run] (${file}:1:1)`,
      `at eval (eval at tick (${file}:1:1), <anonymous>:1:1)`,
      `at tick (${pathToFileURL(file).href}:1:1)`,
      `at async ${pathToFileURL(file).href}?v=2:1:1`
    ]) {
      await expect(identifyStartupRecovery({
        message: 'host exited',
        diagnostic: `${owner}\nTypeError: x\n    ${frame}`,
        installed: ['plugin-a', 'plugin-b'],
        dshHome,
        profile: 'desktop'
      }), frame).resolves.toEqual({ plugins: ['plugin-a'], certain: false })
    }
  })

  it('lists a plugin only as a possible cause when core code throws above the plugin frame', async () => {
    const { dshHome, pluginDir } = await profileWithPlugin('plugin-a', '[]\n')
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    const frame = pathToFileURL(join(pluginDir, 'index.js')).href
    await writeFile(join(pluginDir, 'index.js'), '')
    await expect(identifyStartupRecovery({
      message: 'host exited',
      diagnostic: `${PLUGIN_RUNTIME_OWNER_PREFIX}${JSON.stringify({ packageName: 'plugin-a' })}\nTypeError: x\n    at write (file:///Applications/DSH.app/Contents/Resources/app/node_modules/@deepseek-ai/dsh-session/lib/index.js:9:1)\n    at apply (${frame}:1:1)`,
      installed: ['plugin-a'],
      dshHome,
      profile: 'desktop'
    })).resolves.toEqual({ plugins: ['plugin-a'], certain: false })
  })

  it('does not blame a hanging plugin when a core entry failed for its own reason', async () => {
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    await expect(identifyStartupRecovery({
      message: 'startup failed',
      installed: ['plugin-a'],
      pluginFailures: [{
        stage: 'apply',
        entryId: 'webserver',
        packageName: '@deepseek-ai/w',
        message: 'EADDRINUSE',
        chain: [],
        required: true
      }, {
        stage: 'hang',
        entryId: 'a',
        packageName: 'plugin-a',
        owner: { packageName: 'plugin-a' },
        message: 'hang',
        chain: [],
        required: false
      }]
    })).resolves.toEqual({ plugins: [], certain: false })
  })

  it('lists a third-party plugin only as a possible cause when the stack points at core code', async () => {
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    await expect(identifyStartupRecovery({
      message: 'exit',
      diagnostic: `${PLUGIN_RUNTIME_OWNER_PREFIX}${JSON.stringify({ packageName: 'plugin-b' })}\nError: x\n    at file:///Applications/DSH.app/node_modules/@deepseek-ai/dsh-session/lib/index.js:1:1`,
      installed: ['plugin-b']
    })).resolves.toEqual({ plugins: ['plugin-b'], certain: false })
  })

  it('lists the plugin that modified a failed core entry as a possible cause', async () => {
    const { identifyStartupRecovery } = await import('../../src/main/shell/plugin-failure-identify')
    await expect(identifyStartupRecovery({
      message: 'webserver failed',
      installed: ['my-bundle'],
      pluginFailures: [{
        stage: 'apply',
        entryId: 'webserver',
        packageName: '@deepseek-ai/dsh-host-webserver',
        owner: { packageName: '@deepseek-ai/dsh-base' },
        message: 'EADDRINUSE',
        chain: [],
        required: true,
        modifiedBy: ['my-bundle']
      }]
    })).resolves.toEqual({ plugins: ['my-bundle'], certain: false })
  })

  it('does not blame a third-party plugin when the owner is a core package', async () => {
    await expect(identifyStartupRecoveryPlugins({
      message: 'failed to apply loader entry webserver (@deepseek-ai/dsh-host-webserver): boom',
      installed: ['my-bundle'],
      pluginFailures: [{
        stage: 'apply',
        packageName: '@deepseek-ai/dsh-host-webserver',
        message: 'boom',
        chain: [],
        owner: { packageName: '@deepseek-ai/dsh-base' }
      }]
    })).resolves.toEqual([])
  })
})
