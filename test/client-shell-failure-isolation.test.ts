import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'
import type { ClientModuleSystem } from '@deepseek-ai/dsh-client-modules/client'
import { describe, expect, it, vi } from 'vitest'
import { projectRoot } from './patch-path'

interface ShellContext {
  get(name: string): unknown
  reflect: { provide(name: string, value: unknown): void }
  fiber: { dispose(): Promise<void> }
  loader: {
    create(options: { name: string }): Promise<string>
    entries(): Iterable<{ options: { name: string }; fiber?: { state: number } }>
  }
}

interface ShellRuntime {
  Context: new () => ShellContext
  boot(options: { ctx: ShellContext; modules: ClientModuleSystem; manifest: ClientModuleSystem['manifest']; deadline?: number }): Promise<void>
  mount(ctx: ShellContext, container: object): Promise<void>
  audit(ctx: ShellContext, modules: ClientModuleSystem): void | Promise<void>
}

interface Registration {
  id: string
  factory: () => unknown
}

interface ClientApi {
  createClientModuleSystem(
    target: { mode: string; pendingQueue: Registration[]; load?: (registration: Registration) => void },
    bootstrap: { id: string; exports: unknown },
    options: { boot: unknown; staticModules: Iterable<readonly [string, unknown]>; loadBundle?: (url: string) => Promise<void> }
  ): ClientModuleSystem
}

async function loadShellRuntime(mounted?: () => void): Promise<ShellRuntime> {
  const assets = join(projectRoot, 'node_modules/@deepseek-ai/dsh-web-frontend/dist/assets')
  const candidates = (await readdir(assets)).filter((name) => /^index-.*[.]js$/.test(name))
  expect(candidates).toHaveLength(1)
  const [candidate] = candidates
  if (!candidate) throw new Error('locked web shell asset missing')
  const source = await readFile(join(assets, candidate), 'utf8')
  const file = ts.createSourceFile('web.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  // Resolve references by binding; minified locals can shadow unrelated
  // top-level definitions after an upstream bundle rebuild.
  const host = ts.createCompilerHost({ allowJs: true, noLib: true })
  host.getSourceFile = (name) => name === 'web.js' ? file : undefined
  const program = ts.createProgram(['web.js'], { allowJs: true, noLib: true }, host)
  const checker = program.getTypeChecker()
  const definitions = new Map<string, { name: string; node: ts.Node; text: string }>()
  const units: Array<{ name: string; node: ts.Node; text: string }> = []
  for (const statement of file.statements) {
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
      const unit = { name: statement.name.text, node: statement, text: statement.getText(file) }
      definitions.set(unit.name, unit)
      units.push(unit)
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue
        const unit = { name: declaration.name.text, node: declaration, text: `var ${declaration.getText(file)};` }
        definitions.set(unit.name, unit)
        units.push(unit)
      }
    }
    if (ts.isExpressionStatement(statement)) {
      units.push({ name: `effect:${statement.pos}`, node: statement, text: statement.getText(file) })
    }
  }
  const references = (node: ts.Node): Set<string> => {
    const result = new Set<string>()
    const visit = (child: ts.Node): void => {
      if (ts.isIdentifier(child)) {
        const definition = definitions.get(child.text)
        const symbol = checker.getSymbolAtLocation(child)
        if (definition && symbol?.declarations?.some((declaration) => declaration === definition.node)) result.add(child.text)
      }
      ts.forEachChild(child, visit)
    }
    visit(node)
    return result
  }
  const selected = new Set<string>()
  const select = (name: string): void => {
    if (selected.has(name)) return
    const definition = definitions.get(name)
    if (!definition) throw new Error(`locked web shell definition missing: ${name}`)
    selected.add(name)
    for (const dependency of references(definition.node)) select(dependency)
  }
  // Names are minified and change with the web shell asset. Pick the boot,
  // audit, mount and Cordis context by the behavior the shell still exposes.
  const context = [...definitions.values()].find((unit) => unit.text.includes('Symbol.for("cordis.is")'))
  const boot = [...definitions.values()].find((unit) => unit.text.includes('entries.start') && unit.text.includes('onEntryState'))
  const audit = [...definitions.values()].find((unit) => unit.text.includes('did not activate') && unit.text.includes('required'))
  const mount = [...definitions.values()].find((unit) => unit.text.includes('uiRenderer.mount'))
  if (!context || !boot || !audit || !mount) throw new Error('web shell boot surface missing')
  for (const name of [context.name, boot.name, audit.name, mount.name]) select(name)
  let changed = true
  while (changed) {
    changed = false
    for (const unit of units) {
      if (!unit.name.startsWith('effect:') || selected.has(unit.name)) continue
      const dependencies = references(unit.node)
      if (![...dependencies].some((name) => selected.has(name))) continue
      selected.add(unit.name)
      for (const name of dependencies) select(name)
      changed = true
    }
  }
  const selectedSource = units.filter((unit) => selected.has(unit.name)).map((unit) => unit.text).join(String.fromCharCode(10))
  // The bundled Loader now uses import.meta.url for native import diagnostics.
  // Supply the actual asset URL in this script VM; module loading still goes
  // through the real client-module system installed by boot below.
  const executableFile = ts.createSourceFile('shell.js', selectedSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const transformed = ts.transform(executableFile, [(context) => {
    const visit: ts.Visitor = (node) => ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword
      ? ts.factory.createObjectLiteralExpression([ts.factory.createPropertyAssignment('url', ts.factory.createStringLiteral(pathToFileURL(join(assets, candidate)).href))])
      : ts.visitEachChild(node, visit, context)
    return (root) => ts.visitNode(root, visit, ts.isSourceFile) ?? root
  }])
  const executable = ts.createPrinter().printFile(transformed.transformed[0] ?? executableFile)
  transformed.dispose()
  return vm.runInNewContext(`${executable};({ Context: ${context.name}, boot: ${boot.name}, audit: ${audit.name}, mount: ${mount.name} })`, {
    ...(mounted ? { window: { dshDesktopBoot: { mounted } } } : {}),
    console: { ...console, error: vi.fn() }, Date, setTimeout, clearTimeout, structuredClone
  }) as ShellRuntime
}

type Failure = 'import' | 'apply' | 'pending' | 'invalid' | 'script' | 'factory' | 'activation'

async function fixture(failure: Failure, optional = true, requiredConsumer = false, brokenId = 'broken-plugin', desktop = false, pageScripts = false) {
  const mounted = vi.fn()
  const shell = await loadShellRuntime(desktop ? mounted : undefined)
  const source = await readFile(join(projectRoot, 'node_modules/@deepseek-ai/dsh-client-modules/lib/client.js'), 'utf8')
  let api: ClientApi | undefined
  const scripts: Array<{ src: string; dispatchEvent(event: Event): boolean }> = []
  const document = {
    currentScript: undefined as typeof scripts[number] | undefined,
    createElement: () => Object.assign(new EventTarget(), { remove() {} }),
    head: { append: (element: typeof scripts[number]) => scripts.push(element) }
  }
  vm.runInNewContext(source, {
    document,
    window: { __ModuleLoader__: { load({ factory }: { factory: () => ClientApi }) { api = factory() } } },
    console: { ...console, error: vi.fn() }, Date, setTimeout, clearTimeout, structuredClone
  })
  if (!api) throw new Error('client module bootstrap did not register')
  const mount = vi.fn(() => () => {})
  let release = (): void => {}
  const promise = new Promise<void>(resolve => { release = resolve })
  const stalled = { promise, resolve: release }
  const lateApply = vi.fn()
  const registrations: Registration[] = [
    { id: 'dsh-desktop-workbenches', factory: () => ({ apply() {} }) },
    {
      id: brokenId,
      factory: () => {
        if (failure === 'import') throw new Error('incompatible third-party API')
        if (failure === 'invalid') return {}
        if (failure === 'factory') return stalled.promise.then(() => ({ apply: lateApply }))
        return {
          inject: failure === 'pending' ? ['missingWorkbenchAPI'] : [],
          apply() {
            if (failure === 'apply') throw new Error('workbench activation failed')
            if (failure === 'activation') return stalled.promise
          }
        }
      }
    },
    { id: 'healthy-market', factory: () => ({ apply(ctx: ShellContext) { ctx.reflect.provide('marketActive', true) } }) },
    { id: 'renderer', factory: () => ({ apply(ctx: ShellContext) { ctx.reflect.provide('uiRenderer', { mount }) } }) }
  ]
  if (requiredConsumer) registrations.push({
    id: 'required-consumer',
    factory: () => ({ inject: ['missingConsumerAPI'], apply() {} })
  })
  const entries = registrations.map(({ id }) => ({
    id, url: `/??${id}/client.js&rev=1`, rev: '1',
    inject: id === brokenId && optional ? ['dsh-desktop-workbenches'] : []
  }))
  const target = { mode: 'queue', pendingQueue: registrations.filter(row => failure !== 'script' || row.id !== brokenId), load: undefined as ((row: Registration) => void) | undefined }
  const loadBundle = vi.fn((_url: string) => stalled.promise)
  const graph = (rows = entries) => ({ rev: '1', entries: rows, batches: [{ phase: 'application', url: '/??all/client.js&rev=1', rev: '1', entries: rows.map(({ id }) => id) }] })
  const modules = api.createClientModuleSystem(target, { id: '@deepseek-ai/dsh-client-modules', exports: api }, {
    boot: graph(),
    staticModules: [], ...(pageScripts ? {} : { loadBundle })
  })
  const ctx = new shell.Context()
  const bootAndMount = async (budget = 15000): Promise<void> => {
    await shell.boot({ ctx, modules, manifest: modules.manifest, deadline: Date.now() + budget })
    await shell.mount(ctx, {})
  }
  return { shell, modules, ctx, mount, bootAndMount, target, mounted, stalled, loadBundle, lateApply, graph, entries, document, scripts }
}

async function settleWithin(task: Promise<void>, ms: number) {
  const done = vi.fn()
  const result = task.then(() => done('ok'), (error: unknown) => done(String(error)))
  await vi.advanceTimersByTimeAsync(ms)
  expect(done).toHaveBeenCalledOnce()
  await result
  return done.mock.calls[0]?.[0]
}

describe('real web shell workbench failure isolation', () => {
  it('drops a late active entry from page failures without syncing the whole graph or clearing an unrelated failure', async () => {
    const test = await fixture('pending', true, true)
    const update = vi.fn()
    const dispose = test.modules.entries.state.subscribe(update)
    try {
      await test.bootAndMount()
      const failures = () => test.modules.entries.state.getSnapshot().failures.map(row => row.id)
      expect(failures()).toEqual(['broken-plugin', 'required-consumer'])
      update.mockClear()
      test.ctx.reflect.provide('missingWorkbenchAPI', true)
      await vi.waitFor(() => expect(failures()).toEqual(['required-consumer']))
      expect(update).toHaveBeenCalled()
      test.ctx.reflect.provide('missingConsumerAPI', true)
      await vi.waitFor(() => expect(failures()).toEqual([]))
      expect(test.ctx.get('marketActive')).toBe(true)
    } finally {
      dispose()
      await test.ctx.fiber.dispose()
    }
  })

  it('rejects a late script at registration instead of labeling its factory with the new revision', async () => {
    vi.useFakeTimers()
    const test = await fixture('script', true, false, 'broken-plugin', true, true)
    try {
      const { modules, scripts, target, document, lateApply } = test
      expect(await settleWithin(test.bootAndMount(100), 101)).toBe('ok')
      const replacement = modules.entries.reload('broken-plugin', '2')
      await vi.advanceTimersByTimeAsync(1)
      expect(scripts.map(script => script.src)).toEqual(['/??all/client.js&rev=1', '/??broken-plugin/client.js&rev=2'])
      const fixed = vi.fn()
      for (const [index, script] of scripts.entries()) {
        document.currentScript = script
        target.load?.({ id: 'broken-plugin', factory: () => ({ apply: index === 0 ? lateApply : fixed }) })
        document.currentScript = undefined
        script.dispatchEvent(new Event('load'))
      }
      expect(await settleWithin(replacement, 500)).toBe('ok')
      expect(lateApply).not.toHaveBeenCalled()
      expect(fixed).toHaveBeenCalledOnce()
      expect(modules.entries.state.getSnapshot()).toEqual({ syncing: false, failures: [] })
    } finally {
      vi.useRealTimers()
      await test.ctx.fiber.dispose()
    }
  })

  it('refuses an ambiguous custom transport until its old request settles', async () => {
    vi.useFakeTimers()
    const test = await fixture('script')
    try {
      const { modules, loadBundle, target, lateApply, stalled } = test
      expect(await settleWithin(test.bootAndMount(100), 101)).toBe('ok')
      const fixed = vi.fn()
      loadBundle.mockImplementation(async () => { target.load?.({ id: 'broken-plugin', factory: () => ({ apply: fixed }) }) })
      expect(await settleWithin(modules.entries.reload('broken-plugin', '2'), 50)).toContain('unverified load')
      target.load?.({ id: 'broken-plugin', factory: () => ({ apply: lateApply }) })
      stalled.resolve()
      await vi.advanceTimersByTimeAsync(5)
      expect(await settleWithin(modules.entries.retry(), 100)).toBe('ok')
      expect(lateApply).not.toHaveBeenCalled()
      expect(fixed).toHaveBeenCalledOnce()
    } finally {
      test.stalled.resolve()
      vi.useRealTimers()
      await test.ctx.fiber.dispose()
    }
  })

  it('starts independent graph additions before another module consumes the live change budget', async () => {
    vi.useFakeTimers()
    const test = await fixture('activation')
    try {
      const { modules, entries, graph, loadBundle, target, stalled } = test
      expect(await settleWithin(test.bootAndMount(100), 101)).toBe('ok')
      const healthy = vi.fn()
      loadBundle.mockImplementation(async (url: string) => {
        if (url.includes('bad-new')) return stalled.promise
        target.load?.({ id: 'good-new', factory: () => ({ apply: healthy }) })
      })
      const added = ['bad-new', 'good-new'].map(id => ({ id, url: `/??${id}/client.js&rev=1`, rev: '1', inject: [] }))
      const sync = modules.entries.sync(graph([...entries, ...added]))
      await vi.advanceTimersByTimeAsync(50)
      expect(healthy).toHaveBeenCalledOnce()
      expect(await settleWithin(sync, 15050)).toBe('ok')
      expect(modules.entries.state.getSnapshot().failures.map(f => f.id)).toEqual(['bad-new', 'broken-plugin'])
    } finally {
      test.stalled.resolve()
      vi.useRealTimers()
      await test.ctx.fiber.dispose()
    }
  })

  it.each(['remove', 'reload', 'retry'])('does not await a timed-out activation during %s or block the next sync', async action => {
    vi.useFakeTimers()
    const test = await fixture('activation')
    try {
      const { modules, entries, graph, target, loadBundle } = test
      expect(await settleWithin(test.bootAndMount(100), 101)).toBe('ok')
      const fixed = vi.fn()
      loadBundle.mockImplementation(async () => { target.load?.({ id: 'broken-plugin', factory: () => ({ apply: fixed }) }) })
      const remaining = graph(entries.filter(row => row.id !== 'broken-plugin'))
      const change = action === 'remove' ? modules.entries.sync(remaining) : action === 'retry'
        ? modules.entries.retry() : modules.entries.reload('broken-plugin', '2')
      expect(await settleWithin(change, 500)).toBe('ok')
      expect(fixed).toHaveBeenCalledTimes(action === 'remove' ? 0 : 1)
      expect(await settleWithin(modules.entries.sync(remaining), 500)).toBe('ok')
      test.stalled.resolve()
      await vi.advanceTimersByTimeAsync(10)
      expect(modules.entries.state.getSnapshot()).toEqual({ syncing: false, failures: [] })
      expect([...test.ctx.loader.entries()].some(entry => entry.options.name === 'broken-plugin')).toBe(false)
    } finally {
      test.stalled.resolve()
      vi.useRealTimers()
      await test.ctx.fiber.dispose()
    }
  })

  it.each(['factory', 'activation', 'cleanup'])('bounds %s during live replacement and ignores late results after recovery', async failure => {
    vi.useFakeTimers()
    const test = await fixture('import')
    try {
      const { modules, target, loadBundle, stalled, lateApply } = test
      await test.bootAndMount()
      const fixed = vi.fn()
      loadBundle.mockImplementationOnce(async () => {
        target.load?.({ id: 'broken-plugin', factory: () => failure === 'factory' ? stalled.promise.then(() => ({ apply: lateApply })) : {
          apply(ctx: { effect: (setup: () => () => Promise<void>) => void }) {
            if (failure === 'activation') return stalled.promise
            ctx.effect(() => () => stalled.promise)
          }
        } })
      }).mockImplementation(async () => { target.load?.({ id: 'broken-plugin', factory: () => ({ apply: fixed }) }) })
      expect(await settleWithin(modules.entries.retry(), 15050)).toBe('ok')
      if (failure !== 'cleanup') expect(modules.entries.state.getSnapshot().failures[0]?.id).toBe('broken-plugin')
      expect(await settleWithin(modules.entries.reload('broken-plugin', '2'), 15050)).toBe('ok')
      expect(fixed).toHaveBeenCalledOnce()
      stalled.resolve()
      await vi.advanceTimersByTimeAsync(50)
      expect(lateApply).not.toHaveBeenCalled()
      expect(modules.entries.state.getSnapshot()).toEqual({ syncing: false, failures: [] })
      expect(test.ctx.get('marketActive')).toBe(true)
    } finally {
      test.stalled.resolve()
      vi.useRealTimers()
      await test.ctx.fiber.dispose()
    }
  })
  it.each(['import', 'apply', 'pending', 'invalid'] as const)('mounts healthy UI after an optional workbench %s failure', async (failure) => {
    const test = await fixture(failure)
    try {
      await test.bootAndMount()
      expect(test.ctx.get('marketActive')).toBe(true)
      expect(test.mount).toHaveBeenCalledOnce()
      expect(test.modules.entries.state.getSnapshot().failures).toEqual([
        expect.objectContaining({ id: 'broken-plugin', message: expect.any(String) })
      ])
      expect([...test.ctx.loader.entries()].find((entry) => entry.options.name === 'broken-plugin')).toBeDefined()
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it.each(['import', 'apply', 'pending', 'invalid', 'script', 'activation', 'factory'] as const)('keeps a required %s failure fatal', async (failure) => {
    const id = '@deepseek-ai/dsh-client-ui-layout'
    const test = await fixture(failure, false, false, id, true)
    try {
      await expect(test.bootAndMount(100)).rejects.toMatchObject({ entries: [id] })
      expect(test.mount).not.toHaveBeenCalled()
      expect(test.mounted).not.toHaveBeenCalled()
    } finally {
      test.stalled.resolve()
      await test.ctx.fiber.dispose()
    }
  })

  it.each(['script', 'factory', 'activation'] as const)('bounds optional %s and only notifies Desktop after mounting', async failure => {
    const test = await fixture(failure, true, false, 'broken-plugin', true)
    try {
      await test.bootAndMount(100)
      expect(test.mount).toHaveBeenCalledOnce()
      expect(test.mounted).toHaveBeenCalledOnce()
      expect(test.mount).toHaveBeenCalledBefore(test.mounted)
      expect(test.modules.entries.state.getSnapshot().failures.map(item => item.id)).toEqual(['broken-plugin'])
      if (failure === 'script') {
        expect(test.loadBundle).toHaveBeenCalled()
        test.target.load?.({ id: 'broken-plugin', factory: () => ({ apply: test.lateApply }) })
      }
      test.stalled.resolve()
      await new Promise(resolve => setTimeout(resolve, 15))
      expect(test.lateApply).not.toHaveBeenCalled()
    } finally {
      test.stalled.resolve()
      await test.ctx.fiber.dispose()
    }
  })

  it('isolates a non-core consumer waiting for an optional plugin service', async () => {
    const test = await fixture('import', true, true)
    try {
      await test.bootAndMount()
      expect(test.mount).toHaveBeenCalledOnce()
      expect(test.modules.entries.state.getSnapshot().failures.map(item => item.id)).toEqual(
        expect.arrayContaining(['broken-plugin', 'required-consumer'])
      )
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it('does not exempt entries outside the manifest or swallow factory conflicts', async () => {
    const test = await fixture('import')
    try {
      await test.bootAndMount()
      const factory = (value: number) => () => ({ value })
      const first = factory(1)
      const second = factory(2)
      expect(first.toString()).toBe(second.toString())
      if (!test.target.load) throw new Error('live registration facade missing')
      test.target.load({ id: 'conflicting-plugin', factory: first })
      expect(() => test.target.load?.({ id: 'conflicting-plugin', factory: second })).toThrow('duplicate factory registration')
      await test.ctx.loader.create({ name: 'unknown-required-plugin' })
      await expect(test.shell.audit(test.ctx, test.modules)).rejects.toThrow('unknown-required-plugin')
    } finally {
      await test.ctx.fiber.dispose()
    }
  })
})
