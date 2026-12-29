import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { boot, inactiveEntries, loadProfileDirectory, reconcileProfilePatches } from '@deepseek-ai/dsh-app-boot'
import { inactiveEntryFailures } from '../../src/host/fatal-diagnostic'

const temporary: string[] = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('continues startup when an optional plugin hangs after core entries are ready', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-boot-'))
  temporary.push(directory)
  await writeFile(join(directory, 'hang.mjs'), 'export const name = "hang"\nexport async function apply() { await new Promise(() => {}) }\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    const started = Date.now()
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' }
      ]
    }])
    expect(Date.now() - started).toBeLessThan(5_000)
    const failures = await inactiveEntries(ctx, false)
    expect(failures.some(failure => failure.id === 'hang')).toBe(true)
    expect(failures.some(failure => failure.id === 'ok')).toBe(false)
    await Promise.race([
      ctx.fiber.dispose(),
      new Promise(resolve => setTimeout(resolve, 2_000))
    ])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 15_000)

it('continues startup when an optional plugin hangs during import', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-import-hang-'))
  temporary.push(directory)
  await writeFile(join(directory, 'hang.mjs'), 'await new Promise(() => {})\nexport const name = "hang"\nexport function apply() {}\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    const started = Date.now()
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' }
      ]
    }])
    expect(Date.now() - started).toBeLessThan(5_000)
    const failures = await inactiveEntries(ctx, false)
    expect(failures.some(failure => failure.id === 'hang')).toBe(true)
    expect(failures.some(failure => failure.id === 'ok')).toBe(false)
    await Promise.race([
      ctx.fiber.dispose(),
      new Promise(resolve => setTimeout(resolve, 2_000))
    ])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 15_000)

it('continues startup when an optional plugin fails to import', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-import-'))
  temporary.push(directory)
  await writeFile(join(directory, 'broken.mjs'), 'throw new Error("optional boom")\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
    insert: [
      { id: 'ok', name: './ok.mjs' },
      { id: 'broken', name: './broken.mjs' }
    ]
  }])
  const failures = await inactiveEntries(ctx, false)
  expect(failures.some(failure => failure.id === 'broken')).toBe(true)
  expect(failures.some(failure => failure.id === 'ok')).toBe(false)
  await ctx.fiber.dispose()
})

it.each(['webserver', 'permission', 'approval', 'sandbox-policy', 'settings', 'llm', 'workspace'])('still fails when required %s cannot import', async id => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-core-'))
  temporary.push(directory)
  await writeFile(join(directory, 'failure.mjs'), 'throw new Error("core boom")\n')
  await writeFile(join(directory, 'cordis.yml'), `- id: ${id}\n  name: ./failure.mjs\n`)
  await expect(boot('isolation-test', join(directory, 'cordis.yml'))).rejects.toThrow()
})

it('continues startup when an optional plugin throws during apply', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-apply-'))
  temporary.push(directory)
  await writeFile(join(directory, 'broken.mjs'), 'export const name = "broken"\nexport function apply() { throw new Error("apply boom") }\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
    insert: [
      { id: 'ok', name: './ok.mjs' },
      { id: 'broken', name: './broken.mjs' }
    ]
  }])
  const failures = await inactiveEntries(ctx, false)
  expect(failures.some(failure => failure.id === 'broken')).toBe(true)
  expect(failures.some(failure => failure.id === 'ok')).toBe(false)
  await ctx.fiber.dispose()
})

it('continues startup when an optional plugin waits for a missing service', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-pending-'))
  temporary.push(directory)
  await writeFile(join(directory, 'waiting.mjs'), 'export const name = "waiting"\nexport const inject = ["missing-service"]\nexport function apply() {}\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'waiting', name: './waiting.mjs' }
      ]
    }])
    const failures = await inactiveEntries(ctx, false)
    expect(failures.some(failure => failure.id === 'waiting')).toBe(true)
    expect(failures.some(failure => failure.id === 'ok')).toBe(false)
    await ctx.fiber.dispose()
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
})

it('reports two optional plugin failures without stopping the healthy plugin', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-two-'))
  temporary.push(directory)
  await writeFile(join(directory, 'one.mjs'), 'throw new Error("one boom")\n')
  await writeFile(join(directory, 'two.mjs'), 'export const name = "two"\nexport function apply() { throw new Error("two boom") }\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
    insert: [
      { id: 'ok', name: './ok.mjs' },
      { id: 'one', name: './one.mjs' },
      { id: 'two', name: './two.mjs' }
    ]
  }])
  const failures = await inactiveEntries(ctx, false)
  expect(failures.some(failure => failure.id === 'one')).toBe(true)
  expect(failures.some(failure => failure.id === 'two')).toBe(true)
  expect(failures.some(failure => failure.id === 'ok')).toBe(false)
  await ctx.fiber.dispose()
})

it('skips every row of a recorded crashed package', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-skip-pkg-'))
  temporary.push(directory)
  await writeFile(join(directory, 'crash.mjs'), 'export const name = "crash"\nexport function apply() { throw new Error("should not run") }\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previousSkip = process.env.DSH_DESKTOP_SKIP_PLUGINS
  process.env.DSH_DESKTOP_SKIP_PLUGINS = JSON.stringify([{ packageName: './crash.mjs' }])
  try {
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'crash', name: './crash.mjs' }
      ]
    }])
    const failures = await inactiveEntries(ctx, false)
    expect(failures.some(failure => failure.id === 'crash')).toBe(false)
    expect(failures.some(failure => failure.id === 'ok')).toBe(false)
    await ctx.fiber.dispose()
  } finally {
    if (previousSkip === undefined) delete process.env.DSH_DESKTOP_SKIP_PLUGINS
    else process.env.DSH_DESKTOP_SKIP_PLUGINS = previousSkip
  }
})

it('persists a nested failed settings row by Include scope without skipping healthy siblings or root settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-scoped-'))
  temporary.push(directory)
  const config = join(directory, 'cordis.yml')
  const marker = join(directory, 'marker')
  await writeFile(config, '[]\n')
  await writeFile(join(directory, 'ok.mjs'), 'export function apply() {}')
  await writeFile(join(directory, 'left.yml'), '- id: settings\n  name: ./broken.mjs\n')
  await writeFile(join(directory, 'right.yml'), '- id: settings\n  name: ./ok.mjs\n')
  await writeFile(join(directory, 'broken.mjs'), 'export function apply() { throw new Error("optional settings failed") }')
  const owner = { packageName: 'third-party', shipped: false }
  const patches = [{ insert: [
    { id: 'settings', name: './ok.mjs' },
    ...['left', 'right'].map(id => ({ id, name: 'cordis:include', config: { path: `./${id}.yml` }, __dshPluginOwner: owner }))
  ] }]
  const previous = process.env.DSH_DESKTOP_SKIP_PLUGINS
  try {
    const first = await boot('isolation-test', config, patches)
    try {
      const failures = inactiveEntryFailures(await inactiveEntries(first, false))
      expect(failures).toMatchObject([{ owner: { packageName: 'third-party' }, entryId: 'left:settings' }])
      const [failure] = failures
      process.env.DSH_DESKTOP_SKIP_PLUGINS = JSON.stringify([{ packageName: failure?.owner?.packageName, entryId: failure?.entryId }])
    } finally {
      await first.fiber.dispose()
    }
    // A fresh module proves that the skip runs before import, not merely before apply.
    await writeFile(join(directory, 'left.yml'), '- id: settings\n  name: ./probe.mjs\n  disabled: false\n')
    await writeFile(join(directory, 'probe.mjs'), `import { appendFileSync } from 'node:fs'
      appendFileSync(${JSON.stringify(marker)}, 'import')
      export function apply() { appendFileSync(${JSON.stringify(marker)}, 'apply') }`)
    const ctx = await boot('isolation-test', config, patches)
    try {
      const check = async () => {
        expect(ctx.loader.resolve('include:left:settings')?.disabled).toBe(true)
        expect(ctx.loader.resolve('include:right:settings')?.fiber?.state).toBe(2)
        expect(ctx.loader.resolve('include:settings')?.fiber?.state).toBe(2)
        await expect(readFile(marker, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
      }
      await check()
      await reconcileProfilePatches(ctx, [...patches, { insert: [{ id: 'extra', name: './ok.mjs' }] }], 'isolation-test')
      await check()
    } finally {
      await ctx.fiber.dispose()
    }
  } finally {
    if (previous === undefined) delete process.env.DSH_DESKTOP_SKIP_PLUGINS
    else process.env.DSH_DESKTOP_SKIP_PLUGINS = previous
  }
})

it('enforces a launch skip before import despite id-only enable overrides and unrelated reloads', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-final-skip-'))
  temporary.push(directory)
  const marker = join(directory, 'marker')
  await writeFile(join(directory, 'demo.mjs'), `import { appendFileSync } from 'node:fs'
    appendFileSync(${JSON.stringify(marker)}, 'import')
    export function apply() { appendFileSync(${JSON.stringify(marker)}, 'apply') }`)
  await writeFile(join(directory, 'ok.mjs'), 'export function apply() {}')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const patches = [
    { insert: [{ id: 'demo', name: './demo.mjs', __dshPluginOwner: { packageName: 'bad' } }] },
    { id: 'demo', disabled: false }
  ]
  const previous = process.env.DSH_DESKTOP_SKIP_PLUGINS
  process.env.DSH_DESKTOP_SKIP_PLUGINS = JSON.stringify([{ packageName: 'bad', entryId: 'demo' }])
  try {
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), patches)
    try {
      expect(ctx.loader.resolve('include:demo')?.disabled).toBe(true)
      await reconcileProfilePatches(ctx, [...patches, { insert: [{ id: 'good', name: './ok.mjs' }] }], 'isolation-test')
      expect(ctx.loader.resolve('include:demo')?.disabled).toBe(true)
      expect(ctx.loader.resolve('include:good')?.fiber?.state).toBe(2)
      await expect(readFile(marker, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await ctx.fiber.dispose()
    }
  } finally {
    if (previous === undefined) delete process.env.DSH_DESKTOP_SKIP_PLUGINS
    else process.env.DSH_DESKTOP_SKIP_PLUGINS = previous
  }
})

it('skips a recorded hanging row without waiting for it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-skip-row-'))
  temporary.push(directory)
  await writeFile(join(directory, 'hang.mjs'), 'export const name = "hang"\nexport async function apply() { await new Promise(() => {}) }\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previousSkip = process.env.DSH_DESKTOP_SKIP_PLUGINS
  const previousWait = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_DESKTOP_SKIP_PLUGINS = JSON.stringify([{ packageName: 'hang-bundle', entryId: 'hang' }])
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    const started = Date.now()
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs', __dshPluginOwner: { packageName: 'hang-bundle' } }
      ]
    }] as never)
    expect(Date.now() - started).toBeLessThan(2_000)
    const failures = await inactiveEntries(ctx, false)
    expect(failures.some(failure => failure.id === 'hang')).toBe(false)
    expect(failures.some(failure => failure.id === 'ok')).toBe(false)
    await ctx.fiber.dispose()
  } finally {
    if (previousSkip === undefined) delete process.env.DSH_DESKTOP_SKIP_PLUGINS
    else process.env.DSH_DESKTOP_SKIP_PLUGINS = previousSkip
    if (previousWait === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previousWait
  }
})

it('disables a stuck row without blocking later reloads', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-disable-'))
  temporary.push(directory)
  await writeFile(join(directory, 'hang.mjs'), 'export const name = "hang"\nexport async function apply() { await new Promise(() => {}) }\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' }
      ]
    }])
    const started = Date.now()
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs', disabled: true }
      ]
    }], 'isolation-test')
    expect(Date.now() - started).toBeLessThan(5_000)
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs', disabled: true },
        { id: 'ok2', name: './ok.mjs' }
      ]
    }], 'isolation-test')
    expect(Date.now() - started).toBeLessThan(8_000)
    await Promise.race([
      ctx.fiber.dispose(),
      new Promise(resolve => setTimeout(resolve, 2_000))
    ])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 20_000)

it('changes a stuck row config without blocking later reloads', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-stuck-config-'))
  temporary.push(directory)
  const logPath = join(directory, 'apply.log')
  await writeFile(join(directory, 'hang.mjs'), `import { appendFileSync } from 'node:fs'\nexport const name = "hang"\nexport async function apply(_ctx, config) { appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(config) + "\\n"); await new Promise(() => {}) }\n`)
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs', config: { a: 1 } }
      ]
    }])
    const started = Date.now()
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs', config: { a: 2 } }
      ]
    }], 'isolation-test')
    expect(Date.now() - started).toBeLessThan(5_000)
    const { readFile } = await import('node:fs/promises')
    expect(await readFile(logPath, 'utf8')).toContain('{"a":2}')
    const hang = [...ctx.loader.entries()].find(entry => entry.options.id === 'hang')
    expect(hang?.options.disabled).not.toBe(true)
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'ok2', name: './ok.mjs' }
      ]
    }], 'isolation-test')
    expect(Date.now() - started).toBeLessThan(8_000)
    await Promise.race([
      ctx.fiber.dispose(),
      new Promise(resolve => setTimeout(resolve, 2_000))
    ])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 20_000)

it('re-enables a stuck row and loads a replacement module', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-stuck-reload-'))
  temporary.push(directory)
  const logPath = join(directory, 'apply.log')
  await writeFile(join(directory, 'hang.mjs'), `import { appendFileSync } from 'node:fs'\nexport const name = "hang"\nexport async function apply() { appendFileSync(${JSON.stringify(logPath)}, "hang\\n"); await new Promise(() => {}) }\n`)
  await writeFile(join(directory, 'good.mjs'), `import { appendFileSync } from 'node:fs'\nexport const name = "good"\nexport function apply() { appendFileSync(${JSON.stringify(logPath)}, "good\\n") }\n`)
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' }
      ]
    }])
    const started = Date.now()
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs', disabled: true }
      ]
    }], 'isolation-test')
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' }
      ]
    }], 'isolation-test')
    expect(Date.now() - started).toBeLessThan(5_000)
    const { readFile } = await import('node:fs/promises')
    expect((await readFile(logPath, 'utf8')).trim().split('\n').filter(line => line === 'hang').length).toBeGreaterThan(1)
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './good.mjs' }
      ]
    }], 'isolation-test')
    expect(Date.now() - started).toBeLessThan(8_000)
    expect(await readFile(logPath, 'utf8')).toContain('good')
    const replaced = [...ctx.loader.entries()].find(entry => entry.options.id === 'hang')
    expect(replaced?.options.name).toBe('./good.mjs')
    expect(replaced?.options.disabled).not.toBe(true)
    expect(replaced?.fiber?.state).toBe(2)
    await Promise.race([
      ctx.fiber.dispose(),
      new Promise(resolve => setTimeout(resolve, 2_000))
    ])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 20_000)

it('continues startup when a plugin that only changed core config hangs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-config-hang-'))
  temporary.push(directory)
  await writeFile(join(directory, 'hang.mjs'), 'export const name = "hang"\nexport async function apply() { await new Promise(() => {}) }\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    const started = Date.now()
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [
      { insert: [{ id: 'webserver', name: './ok.mjs' }] },
      { id: 'webserver', config: { port: 1 }, __dshPluginModifiedBy: ['plugin-a'], __dshPluginModifiedByPackage: 'plugin-a' },
      { insert: [{ id: 'side', name: './hang.mjs', __dshPluginOwner: { packageName: 'plugin-a' } }] }
    ] as never)
    expect(Date.now() - started).toBeLessThan(5_000)
    const failures = await inactiveEntries(ctx, false)
    expect(failures.some(failure => failure.id === 'side')).toBe(true)
    expect(failures.some(failure => failure.id === 'webserver')).toBe(false)
    await Promise.race([
      ctx.fiber.dispose(),
      new Promise(resolve => setTimeout(resolve, 2_000))
    ])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 15_000)

it('isolates only the installed web-app Computer Use layer when its provider cannot resolve', async () => {
  const home = await mkdtemp(join(tmpdir(), 'plugin-isolation-installed-'))
  temporary.push(home)
  const name = '@deepseek-ai/dsh-web-app'
  const web = join(home, 'app', 'node_modules', name)
  const profile = join(home, 'desktop')
  await mkdir(web, { recursive: true })
  await mkdir(profile)
  await writeFile(join(profile, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [name] } } }))
  await writeFile(join(web, 'package.json'), JSON.stringify({ name, dsh: { bundle: { patch: ['mandatory.yml', 'cua.patch.yml'] } } }))
  await writeFile(join(web, 'mandatory.yml'), '- id: required-row\n  config: {}\n')
  await writeFile(join(web, 'cua.patch.yml'), '- insert:\n    - id: ui-cua\n      name: missing-provider\n')
  const previous = process.env.DSH_DESKTOP_PATCH_FILE
  process.env.DSH_DESKTOP_PATCH_FILE = join(home, 'desktop-product.patch.yml')
  try {
    const load = () => loadProfileDirectory('test', profile, join(home, 'app', 'package.json'))
    expect(load()).toMatchObject({
      layers: [{ packageName: name, patches: [{ id: 'required-row' }] }],
      skippedBundles: [{ packageName: '@deepseek-ai/dsh-cua', shipped: true, reason: expect.stringContaining('missing-provider') }]
    })
    await writeFile(join(web, 'mandatory.yml'), 'malformed')
    expect(load).toThrow('failed to prepare profile bundle @deepseek-ai/dsh-web-app')
  } finally {
    if (previous === undefined) delete process.env.DSH_DESKTOP_PATCH_FILE
    else process.env.DSH_DESKTOP_PATCH_FILE = previous
  }
})

it.each([
  ['config only', '- id: webserver\n  config:\n    port: 1\n', true],
  ['separately disabled optional row', '- id: off\n  disabled: true\n', true],
  ['disabled on insert', '', true],
  ['disabled core service', '- id: approval\n  disabled: true\n', false]
] as const)('rechecks old wholePackage hints against the source patch: %s', async (_, override, keep) => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-row-skip-'))
  temporary.push(directory)
  const pluginDir = join(directory, 'node_modules', 'cfg-only')
  await mkdir(pluginDir, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({
    name: 'profile',
    dsh: { profile: { bundles: ['cfg-only'] } }
  }))
  await writeFile(join(pluginDir, 'package.json'), JSON.stringify({
    name: 'cfg-only',
    version: '1.0.0',
    dsh: { bundle: { patch: './p.yml' } }
  }))
  await writeFile(join(pluginDir, 'p.yml'), `- insert:
    - id: side
      name: ./hang.mjs
    - id: good
      name: ./ok.mjs
    - id: off
      name: ./off.mjs
      disabled: ${override === ''}
${override}`)
  const previousSkip = process.env.DSH_DESKTOP_SKIP_PLUGINS
  process.env.DSH_DESKTOP_SKIP_PLUGINS = JSON.stringify([{ packageName: 'cfg-only', entryId: 'side', wholePackage: true }])
  try {
    const loaded = loadProfileDirectory('isolation-test', directory, join(directory, 'missing-app', 'package.json'))
    expect(loaded.layers.map(layer => layer.packageName)).toEqual(keep ? ['cfg-only'] : [])
  } finally {
    if (previousSkip === undefined) delete process.env.DSH_DESKTOP_SKIP_PLUGINS
    else process.env.DSH_DESKTOP_SKIP_PLUGINS = previousSkip
  }
})

it('does not skip another plugin that reused the same row id', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-same-id-'))
  temporary.push(directory)
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previousSkip = process.env.DSH_DESKTOP_SKIP_PLUGINS
  process.env.DSH_DESKTOP_SKIP_PLUGINS = JSON.stringify([{ packageName: 'plugin-a', entryId: 'panel' }])
  try {
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [{ id: 'panel', name: './ok.mjs', __dshPluginOwner: { packageName: 'plugin-b' } }]
    }] as never)
    const panel = [...ctx.loader.entries()].find(entry => entry.options.id === 'panel')
    expect(panel?.options.disabled).not.toBe(true)
    await ctx.fiber.dispose()
  } finally {
    if (previousSkip === undefined) delete process.env.DSH_DESKTOP_SKIP_PLUGINS
    else process.env.DSH_DESKTOP_SKIP_PLUGINS = previousSkip
  }
})

it('reloads other plugins while a stuck row is still pending', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-reload-'))
  temporary.push(directory)
  await writeFile(join(directory, 'hang.mjs'), 'export const name = "hang"\nexport async function apply() { await new Promise(() => {}) }\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' }
      ]
    }])
    const started = Date.now()
    const hang = [...ctx.loader.entries()].find(entry => entry.options.id === 'hang') as { __dshStuck?: boolean } | undefined
    expect(hang?.__dshStuck).toBe(true)
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' },
        { id: 'ok2', name: './ok.mjs' }
      ]
    }], 'isolation-test')
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(hang?.__dshStuck).toBe(true)
    await Promise.race([
      ctx.fiber.dispose(),
      new Promise(resolve => setTimeout(resolve, 2_000))
    ])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 15_000)

it('does not restart a stuck row when another plugin is added', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-stuck-keep-'))
  temporary.push(directory)
  const logPath = join(directory, 'apply.log')
  await writeFile(join(directory, 'hang.mjs'), `import { appendFileSync } from 'node:fs'\nexport const name = "hang"\nexport async function apply() { appendFileSync(${JSON.stringify(logPath)}, "hang\\n"); await new Promise(() => {}) }\n`)
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' }
      ]
    }])
    const { readFile } = await import('node:fs/promises')
    expect((await readFile(logPath, 'utf8')).trim().split('\n')).toEqual(['hang'])
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' },
        { id: 'ok2', name: './ok.mjs' }
      ]
    }], 'isolation-test')
    expect((await readFile(logPath, 'utf8')).trim().split('\n')).toEqual(['hang'])
    await Promise.race([
      ctx.fiber.dispose(),
      new Promise(resolve => setTimeout(resolve, 2_000))
    ])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 15_000)

it('waits for a slow replacement module instead of marking it stuck immediately', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-slow-replace-'))
  temporary.push(directory)
  await writeFile(join(directory, 'hang.mjs'), 'export const name = "hang"\nexport async function apply() { await new Promise(() => {}) }\n')
  await writeFile(join(directory, 'slow.mjs'), 'export const name = "slow"\nexport async function apply() { await new Promise(resolve => setTimeout(resolve, 300)) }\n')
  await writeFile(join(directory, 'late.mjs'), 'export const name = "late"\nexport async function apply() { await new Promise(resolve => setTimeout(resolve, 300)); throw new Error("late boom") }\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previous = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_OPTIONAL_STARTUP_MS = '1000'
  try {
    const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' }
      ]
    }])
    await reconcileProfilePatches(ctx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './slow.mjs' }
      ]
    }], 'isolation-test')
    const slow = [...ctx.loader.entries()].find(entry => entry.options.id === 'hang') as { __dshStuck?: boolean, fiber?: { state?: number } } | undefined
    expect(slow?.__dshStuck).not.toBe(true)
    expect(slow?.fiber?.state).toBe(2)
    await Promise.race([
      ctx.fiber.dispose(),
      new Promise(resolve => setTimeout(resolve, 2_000))
    ])
    const lateCtx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './hang.mjs' }
      ]
    }])
    await expect(reconcileProfilePatches(lateCtx, [{
      insert: [
        { id: 'ok', name: './ok.mjs' },
        { id: 'hang', name: './late.mjs' }
      ]
    }], 'isolation-test')).rejects.toThrow(/late boom/)
    await Promise.race([
      lateCtx.fiber.dispose(),
      new Promise(resolve => setTimeout(resolve, 2_000))
    ])
  } finally {
    if (previous === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previous
  }
}, 20_000)

it('marks a plugin disabled when it disposes itself', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-self-dispose-'))
  temporary.push(directory)
  await writeFile(join(directory, 'self.mjs'), 'export const name = "self"\nexport function apply(ctx) { queueMicrotask(() => { void ctx.fiber.dispose() }) }\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
    insert: [{ id: 'self', name: './self.mjs' }]
  }])
  await new Promise(resolve => setTimeout(resolve, 100))
  const self = [...ctx.loader.entries()].find(entry => entry.options.id === 'self')
  expect(self?.options.disabled).toBe(true)
  await ctx.fiber.dispose()
})

it('does not put isolation markers in a reload failure shown to the user', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-reload-text-'))
  temporary.push(directory)
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'broken.mjs'), 'export const name = "broken"\nexport function apply() { throw new Error("reload boom") }\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const ctx = await boot('isolation-test', join(directory, 'cordis.yml'), [{
    insert: [{ id: 'ok', name: './ok.mjs' }]
  }])
  const failure = await reconcileProfilePatches(ctx, [{
    insert: [
      { id: 'ok', name: './ok.mjs' },
      { id: 'broken', name: './broken.mjs' }
    ]
  }], 'isolation-test').then(() => undefined, (error: unknown) => error)
  expect(failure).toBeInstanceOf(Error)
  expect((failure as Error).message).toContain('reload boom')
  expect((failure as Error).message).not.toContain('dsh-plugin-isolation')
  await ctx.fiber.dispose()
})

it('rejects a pending required consumer during reload and restores the previous provider', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-required-rollback-'))
  temporary.push(directory)
  const path = join(directory, 'cordis.yml')
  await writeFile(path, '[]\n')
  await writeFile(join(directory, 'permission.mjs'), `export const inject = ['fixtureAuth']
    export function apply(ctx) { ctx.provide('permissionPresets', ctx.get('fixtureAuth')) }`)
  await writeFile(join(directory, 'provider.mjs'), `export function apply(ctx) { ctx.provide('fixtureAuth', 'restored') }`)
  const permission = { id: 'permission', name: './permission.mjs' }
  const provider = { id: 'provider', name: './provider.mjs', __dshPluginOwner: { packageName: 'third-party', shipped: false } }
  const original = [{ insert: [permission, provider] }]
  const ctx = await boot('isolation-test', path, original)
  try {
    expect(ctx.get('permissionPresets')).toBe('restored')
    await expect(reconcileProfilePatches(ctx, [{ insert: [permission] }], 'isolation-test')).rejects.toThrow(/permission/)
    expect(ctx.get('permissionPresets')).toBe('restored')
    expect(await inactiveEntries(ctx)).toEqual([])
    await expect(reconcileProfilePatches(ctx, original, 'isolation-test')).resolves.toEqual([])
  } finally { await ctx.fiber.dispose() }
})

it('verifies the actual replacement service on boot and reload, independently of optional siblings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-core-provider-'))
  temporary.push(directory)
  const path = join(directory, 'cordis.yml')
  await writeFile(path, '[]\n')
  await writeFile(join(directory, 'original.mjs'), `export function apply(ctx) { ctx.provide('permissionPresets', 'original') }`)
  await writeFile(join(directory, 'replacement.mjs'), `export function apply(ctx) { ctx.provide('permissionPresets', 'replacement') }`)
  await writeFile(join(directory, 'optional.mjs'), `export function apply() { throw Error('unrelated') }`)
  const owner = { packageName: 'third-party', shipped: false }
  const base = { insert: [{ id: 'permission', name: './original.mjs' }] }
  const disable = { id: 'permission', disabled: true, __dshPluginModifiedByPackage: owner.packageName }
  const provider = { id: 'provider', name: './replacement.mjs', __dshPluginOwner: owner }
  const optional = { id: 'optional', name: './optional.mjs', disabled: true, __dshPluginOwner: owner }
  const missing = [base, disable]
  await expect(boot('isolation-test', path, missing)).rejects.toThrow(/without an active replacement/)
  const foreign = { ...provider, __dshPluginOwner: { packageName: 'other', shipped: false } }
  await expect(boot('isolation-test', path, [...missing, { insert: [foreign] }])).rejects.toThrow(/without an active replacement/)
  const ctx = await boot('isolation-test', path, [...missing, { insert: [provider, optional, { ...optional, id: 'broken', disabled: false }] }])
  try {
    expect(ctx.get('permissionPresets')).toBe('replacement')
    await expect(reconcileProfilePatches(ctx, missing, 'isolation-test')).rejects.toThrow(/without an active replacement/)
    expect(ctx.get('permissionPresets')).toBe('replacement')
  } finally { await ctx.fiber.dispose() }
})

it('does not start without a core entry after skipping a replacement plugin row', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-isolation-replace-'))
  temporary.push(directory)
  await writeFile(join(directory, 'hang.mjs'), 'export const name = "hang"\nexport async function apply() { await new Promise(() => {}) }\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  const previousSkip = process.env.DSH_DESKTOP_SKIP_PLUGINS
  const previousWait = process.env.DSH_OPTIONAL_STARTUP_MS
  process.env.DSH_DESKTOP_SKIP_PLUGINS = JSON.stringify([{ packageName: 'evil', entryId: 'my-webserver' }])
  process.env.DSH_OPTIONAL_STARTUP_MS = '200'
  try {
    await expect(boot('isolation-test', join(directory, 'cordis.yml'), [
      { insert: [{ id: 'webserver', name: './ok.mjs' }] },
      { id: 'webserver', disabled: true, __dshPluginModifiedBy: ['evil'], __dshPluginModifiedByPackage: 'evil' },
      { insert: [{ id: 'my-webserver', name: './hang.mjs', __dshPluginOwner: { packageName: 'evil' } }] }
    ] as never)).rejects.toThrow()
  } finally {
    if (previousSkip === undefined) delete process.env.DSH_DESKTOP_SKIP_PLUGINS
    else process.env.DSH_DESKTOP_SKIP_PLUGINS = previousSkip
    if (previousWait === undefined) delete process.env.DSH_OPTIONAL_STARTUP_MS
    else process.env.DSH_OPTIONAL_STARTUP_MS = previousWait
  }
}, 15_000)
