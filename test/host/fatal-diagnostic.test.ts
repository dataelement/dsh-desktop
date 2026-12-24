import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { boot, StartupError } from '@deepseek-ai/dsh-app-boot'
import { collectPluginStartupFailures, formatFatalDiagnostic, inactiveEntryFailures, MAX_FATAL_DIAGNOSTIC_BYTES } from '../../src/host/fatal-diagnostic'
import { redactHostOutput } from '../../src/main/shell/backend/host-process'

function failure() {
  const cause = Object.assign(new Error('original resolution failed'), { code: 'ERR_MODULE_NOT_FOUND', config: { secret: 'never-export-config' } })
  const error = new StartupError('required plugin failed', [{ id: 'consumer', module: './consumer.mjs', required: true, fiberState: undefined,
    outcome: { kind: 'failed', error: cause, phase: 'import' } }])
  error.startup = { configurationPath: '/temporary/profile/cordis.yml', messages: [{ ts: 1, type: 'warn', name: 'plugin', args: ['private-logger-argument'] }] }
  error.composition = {
    plugins: [
      { id: 'healthy', module: 'healthy-package', version: '1.0.0', state: 'active', source: '/profile/base.yml', missing: [] },
      { id: 'consumer', module: './consumer.mjs', version: 'unknown', state: 'pending', source: '/profile/base.yml', missing: ['agents'] }
    ],
    services: [{ consumer: 'consumer', service: 'agents', providers: [{ entry: 'provider', state: 'failed', visibility: 'other-scope' }] }],
    omittedPlugins: 2, omittedServices: 3
  }
  return { cause, error }
}

it('selects composition, service providers, source index and entry phase without config or logger args', () => {
  const { error, cause } = failure()
  const originalCause = error.cause
  const output = formatFatalDiagnostic(new Error('outer', { cause: error }))
  expect(output).toContain('original resolution failed')
  expect(output).toContain('ERR_MODULE_NOT_FOUND')
  expect(output).toContain('Configuration file: /temporary/profile/cordis.yml')
  expect(output).toContain('"phase":"import"')
  expect(output).toContain('"consumer":"consumer","service":"agents","providers":[{"entry":"provider","state":"failed","visibility":"other-scope"}]')
  expect(output).toContain('"index":0,"source":"/profile/base.yml"')
  expect(output).toContain('Omitted plugin rows: 2; omitted missing-service observations: 3.')
  expect(output.indexOf('"id":"consumer","module":"./consumer.mjs","version"')).toBeLessThan(output.indexOf('"id":"healthy","module":"healthy-package","version"'))
  expect(output).not.toContain('never-export-config')
  expect(output).not.toContain('private-logger-argument')
  expect(error.cause).toBe(originalCause)
  expect(cause.config.secret).toBe('never-export-config')
})

it('retains primitive and aggregate causes, terminates cycles and uses the existing redaction entrypoint', () => {
  const aggregate = new AggregateError([new Error('member', { cause: 'primitive root' })], 'aggregate')
  aggregate.errors.push(aggregate)
  aggregate.cause = new Error('https://localhost/?token=private-query-token')
  const text = redactHostOutput(formatFatalDiagnostic(aggregate))
  expect(text).toContain('primitive root')
  expect(text).toContain('member')
  expect(text).toContain('aggregate')
  expect(text).not.toContain('private-query-token')
})

it('reserves independent budgets so long stacks and plugin inventories cannot hide services or sources', () => {
  const { error } = failure()
  error.message = '😀'.repeat(70000)
  error.stack = '😀'.repeat(70000)
  const composition = error.composition
  if (composition === undefined) throw new Error('fixture composition missing')
  error.composition = { ...composition, plugins: Array.from({ length: 256 }, (_, index) => ({
    id: 'plugin-' + index, module: '😀'.repeat(1000), version: '1.0.0', state: 'failed', source: '/profile/base.yml', missing: []
  })) }
  const text = formatFatalDiagnostic(error)
  expect(text).toContain('original resolution failed')
  expect(text).toContain('"service":"agents"')
  expect(text).toContain('"source":"/profile/base.yml"')
  expect(text).toContain('rows omitted by section budget')
  expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(MAX_FATAL_DIAGNOSTIC_BYTES)
  expect(text).not.toMatch(/[\uD800-\uDFFF]/u)
})

it('bounds every section and the whole diagnostic by UTF-8 bytes for large Chinese and astral input', () => {
  const longText = '中文诊断😀'.repeat(1000)
  const error = new StartupError(longText, Array.from({ length: 256 }, (_, index) => ({
    id: '条目' + index + longText, module: longText, required: true, fiberState: undefined,
    outcome: { kind: 'pending' as const, missing: [longText] }
  })))
  error.stack = longText.repeat(10)
  error.cause = new Error('原始错误原因')
  error.startup = { configurationPath: longText, messages: [] }
  error.composition = {
    plugins: Array.from({ length: 256 }, (_, index) => ({
      id: '插件' + index + longText, module: longText, version: longText,
      state: 'pending', source: '来源' + index + longText, missing: [longText]
    })),
    services: Array.from({ length: 256 }, () => ({
      consumer: longText, service: longText,
      providers: [{ entry: longText, state: longText, visibility: 'other-scope' }]
    })),
    omittedPlugins: 1, omittedServices: 2
  }
  const text = formatFatalDiagnostic(error)
  expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(MAX_FATAL_DIAGNOSTIC_BYTES)
  expect(text).not.toMatch(/[\uD800-\uDFFF]/u)
  expect(text).not.toContain('�')
  expect(text).toContain('原始错误原因')
  expect(text).toContain('rows omitted by section budget')
  expect(text).toContain('truncated')
  const sections = text.split(/(?=^--- )/mu).filter(Boolean)
  expect(sections).toHaveLength(5)
  for (const [index, budget] of [8, 8, 16, 8, 20].entries()) {
    expect(Buffer.byteLength(sections[index] ?? '', 'utf8')).toBeLessThanOrEqual(budget * 1024)
  }
})

it.each([
  ['import', 'throw new Error("fixture-import-failure")'],
  ['initialize', 'export function apply() { throw new Error("fixture-initialize-failure", { cause: new Error("fixture-inner-cause") }) }']
])('retains real %s failure after app-boot disposal', async (phase, source) => {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-fatal-diagnostic-'))
  try {
    await writeFile(join(directory, 'failure.mjs'), source + '\n')
    const configuration = join(directory, 'cordis.yml')
    await writeFile(configuration, '- id: agent-loop\n  name: ./failure.mjs\n')
    const error: unknown = await boot('desktop-test', configuration).then(async context => {
      await context.fiber.dispose()
      throw new Error('expected startup to fail')
    }, (cause: unknown) => cause)
    expect(error).toBeInstanceOf(StartupError)
    const text = formatFatalDiagnostic(error)
    expect(text).toContain('fixture-' + phase + '-failure')
    expect(text).toContain('./failure.mjs')
    expect(text).toContain('"source":')
    if (phase === 'initialize') expect(text).toContain('fixture-inner-cause')
    const failures = collectPluginStartupFailures(error)
    expect(failures.length).toBeGreaterThan(0)
    expect(JSON.stringify(failures)).not.toContain('config')
    expect(failures[0]?.message).toContain('fixture-' + phase + '-failure')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('collects owner metadata without plugin config', () => {
  const error = new Error('failed to apply loader entry sidebar (inner-pkg): boom')
  Object.assign(error, {
    dshPluginFailure: {
      stage: 'apply',
      entryId: 'sidebar',
      packageName: 'inner-pkg',
      owner: { packageName: 'my-bundle', version: '1.0.0', packageDir: '/tmp/my-bundle' },
      chain: [{ entryId: 'sidebar', packageName: 'inner-pkg' }],
      message: 'boom',
      config: { secret: 'never-export-config' }
    }
  })
  expect(collectPluginStartupFailures(error)).toEqual([{
    stage: 'apply',
    entryId: 'sidebar',
    packageName: 'inner-pkg',
    owner: { packageName: 'my-bundle', version: '1.0.0', packageDir: '/tmp/my-bundle' },
    chain: [{ entryId: 'sidebar', packageName: 'inner-pkg' }],
    message: 'boom'
  }])
})

it('does not treat a plain Error as a plugin failure record', () => {
  expect(collectPluginStartupFailures(new Error("Cannot find package 'missing'"))).toEqual([])
})

it('calls the loader failure recorder with the entry as this', () => {
  const entry = {
    options: { id: 'sidebar', name: 'inner-pkg', __dshPluginOwner: { packageName: 'my-bundle' } },
    _failure(this: { options: { id: string, name: string, __dshPluginOwner: { packageName: string } } }, stage: string, cause: unknown) {
      return {
        dshPluginFailure: {
          stage,
          entryId: this.options.id,
          packageName: this.options.name,
          owner: this.options.__dshPluginOwner,
          chain: [{ entryId: this.options.id, packageName: this.options.name }],
          message: cause instanceof Error ? cause.message : String(cause)
        }
      }
    }
  }
  expect(inactiveEntryFailures([{
    id: 'sidebar',
    name: 'inner-pkg',
    entry,
    outcome: { kind: 'failed', error: new Error('boom') }
  }])).toEqual([{
    stage: 'import',
    entryId: 'sidebar',
    packageName: 'inner-pkg',
    owner: { packageName: 'my-bundle' },
    chain: [{ entryId: 'sidebar', packageName: 'inner-pkg' }],
    message: 'boom'
  }])
})

it('reports a stuck row that later fails as an apply failure', () => {
  const entry = {
    __dshStuck: true,
    fiber: { state: 3 },
    options: { id: 'sidebar', name: 'inner-pkg', __dshPluginOwner: { packageName: 'my-bundle' } },
    _failure(this: { options: { id: string, name: string, __dshPluginOwner: { packageName: string } } }, stage: string, cause: unknown) {
      return {
        dshPluginFailure: {
          stage,
          entryId: this.options.id,
          packageName: this.options.name,
          owner: this.options.__dshPluginOwner,
          chain: [],
          message: cause instanceof Error ? cause.message : String(cause)
        }
      }
    }
  }
  expect(inactiveEntryFailures([{
    id: 'sidebar',
    name: 'inner-pkg',
    entry,
    outcome: { kind: 'failed', error: new Error('late apply boom') }
  }])[0]?.stage).toBe('apply')
})

it('does not publish a platform-unsupported bundle as a startup failure', async () => {
  const { skippedBundleFailures } = await import('../../src/host/fatal-diagnostic')
  expect(skippedBundleFailures([{ packageName: '@deepseek-ai/dsh-cua', shipped: true, reason: 'missing patch' }]))
    .toMatchObject([{ shipped: true, stage: 'prepare', packageName: '@deepseek-ai/dsh-cua' }])
  expect(skippedBundleFailures([
    { packageName: 'win-only', reason: 'UnsupportedBundlePlatformError: Bundle supports Host platforms win32; the DSH Host is running darwin' }
  ])).toEqual([])
})

it('publishes skipped launch plugins so the notice can offer retry', async () => {
  const { skippedLaunchFailures } = await import('../../src/host/fatal-diagnostic')
  expect(skippedLaunchFailures(JSON.stringify([
    { packageName: 'my-bundle', entryId: 'sidebar' },
    { packageName: 'crashed-bundle' },
    { packageName: 'once-bundle', thisLaunch: true }
  ]))).toEqual([
    {
      stage: 'skipped',
      packageName: 'my-bundle',
      owner: { packageName: 'my-bundle' },
      chain: [],
      message: 'skipped until retry',
      entryId: 'sidebar'
    },
    {
      stage: 'skipped',
      packageName: 'crashed-bundle',
      owner: { packageName: 'crashed-bundle' },
      chain: [],
      message: 'skipped until retry'
    },
    {
      stage: 'skipped',
      packageName: 'once-bundle',
      owner: { packageName: 'once-bundle' },
      chain: [],
      message: 'skipped for this launch'
    }
  ])
})

it('keeps required and modifiedBy on collected startup failures', () => {
  const error = new StartupError('core entry webserver was replaced', [{
    id: 'webserver',
    module: '@deepseek-ai/dsh-host-webserver',
    required: true,
    fiberState: undefined,
    outcome: { kind: 'failed', error: new Error('core boom') },
    failure: {
      dshPluginFailure: {
        stage: 'apply',
        entryId: 'webserver',
        packageName: '@deepseek-ai/dsh-host-webserver',
        owner: { packageName: '@deepseek-ai/dsh-base' },
        chain: [],
        message: 'core boom'
      }
    },
    options: { __dshPluginModifiedBy: ['my-bundle'] }
  } as never])
  expect(collectPluginStartupFailures(error)).toEqual([expect.objectContaining({
    stage: 'apply',
    entryId: 'webserver',
    required: true,
    modifiedBy: ['my-bundle']
  })])
})
