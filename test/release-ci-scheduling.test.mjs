import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import {
  resolveVitestConfig,
  WINDOWS_COMPLETE_EXCLUDES,
  WINDOWS_SERIAL_SUITES
} from '../vitest.config'

const workflow = parse(readFileSync('.github/workflows/release.yml', 'utf8'))
const { jobs } = workflow

// Exercise the actual expressions rather than duplicating dispatch logic in tests.
function enabled(expression, { event = 'workflow_dispatch', ref = 'refs/heads/test', arch = 'arm64', ...inputs } = {}) {
  return runInNewContext(expression ?? 'true', {
    github: { event_name: event, ref },
    matrix: { arch },
    inputs: { mode: 'development', target: 'all', ...inputs },
    startsWith: (value, prefix) => value.startsWith(prefix),
    always: () => true
  })
}

function step(job, name) {
  const result = jobs[job].steps.find(candidate => candidate.name === name)
  expect(result, `${job}: ${name}`).toBeDefined()
  return result
}

function scheduled(job, name, input) {
  return enabled(jobs[job].if, input) && enabled(step(job, name).if, input)
}

describe('release CI scheduling', () => {
  it.each(['V0.15.0', 'V0.17.0'])('runs Windows PR verification against %s', branch => {
    expect(workflow.on.pull_request.branches).toContain(branch)
    const pr = { event: 'pull_request', ref: 'refs/pull/1/merge' }
    expect(scheduled('windows-x64', 'Typecheck shared code on Windows', pr)).toBe(true)
    expect(scheduled('windows-x64', 'Run complete Windows test suite', pr)).toBe(true)
    expect(scheduled('windows-x64', 'Build Windows release package', pr)).toBe(false)
  })

  it('installs the published Windows CUA payload instead of rebuilding it', () => {
    const steps = jobs['windows-x64'].steps
    expect(steps.some(item => item.name === 'Prepare same-version Windows CUA native payload')).toBe(false)
    expect(steps.some(item => item.uses === 'actions/setup-dotnet@v4')).toBe(false)
    expect(steps.findIndex(item => item.run === 'npm run build')).toBeGreaterThan(steps.findIndex(item => item.run?.startsWith('npm ci')))
  })

  it('records final signed runtime sidecars after signing and before uploading', () => {
    const macSteps = jobs.macos.steps
    const finalIndex = macSteps.findIndex(item => item.name === 'Record final signed macOS runtime bytes')
    expect(finalIndex).toBeGreaterThan(macSteps.findIndex(item => item.name?.startsWith('Verify signed and notarized')))
    const final = macSteps[finalIndex]
    expect(final.run).toContain('DSH Desktop.app/Contents/Resources')
    expect(final.run).toContain('sidecar="dist/dsh-desktop-mac-')
    expect(final.run).toContain('final-runtime-manifest.cjs create')
    expect(final.run).toContain('final-runtime-manifest.cjs verify')
    expect(macSteps[finalIndex + 1].with.path).toContain('.runtime.json')
    const sign = step('sign-windows', 'Sign Windows installer with SafeNet UKey').run
    const create = sign.indexOf('final-runtime-manifest.cjs create')
    const verify = sign.indexOf('final-runtime-manifest.cjs verify')
    expect(create).toBeGreaterThan(sign.indexOf('--prepackaged'))
    expect(verify).toBeGreaterThan(create)
    expect(verify).toBeLessThan(sign.indexOf('rm -rf'))
    expect(sign).toContain('release/win-unpacked/resources')
    expect(sign).toContain('release/dsh-desktop-windows-x64.runtime.json')
    expect(sign).toContain('"$sidecar" win32 x64')
    const upload = jobs['sign-windows'].steps.find(item => item.with?.name === 'windows-x64')
    expect(upload.with.path).toContain('release/dsh-desktop-windows-x64.runtime.json')
    for (const mode of ['signed', 'prerelease']) expect(enabled(final.if, { mode })).toBe(true)
    expect(enabled(final.if, { mode: 'development' })).toBe(false)
  })

  it('cancels superseded pull-request checks while retaining running release builds', () => {
    const expression = workflow.concurrency['cancel-in-progress'].slice(3, -2).trim()
    expect(enabled(expression, { event: 'pull_request' })).toBe(true)
    expect(enabled(expression, { event: 'workflow_dispatch' })).toBe(false)
    expect(enabled(expression, { event: 'push', ref: 'refs/tags/v1.0.0' })).toBe(false)
  })

  it('shows only five fields with safe build defaults', () => {
    const inputs = workflow.on.workflow_dispatch.inputs
    expect(Object.keys(inputs)).toEqual(['mode', 'target', 'version', 'source_run_id', 'checks'])
    expect(inputs.mode.default).toBe('development')
    expect(inputs.target.default).toBe('all')
    expect(inputs.checks.default).toBe('standard')
    expect(inputs.version.required).toBe(false)
    expect(inputs.source_run_id.required).toBe(false)
    const text = readFileSync('.github/workflows/release.yml', 'utf8')
    for (const [, field] of text.matchAll(/inputs\.([a-z_]+)/g)) {
      expect(inputs, `dispatch consumer: ${field}`).toHaveProperty(field)
    }
  })

  it('has no standalone preparation/validation dependency before native builds', () => {
    expect(jobs['prepare-shared-runtime-assets']).toBeUndefined()
    expect(jobs['validate-shared-runtime']).toBeUndefined()
    expect(jobs.macos.needs).toBe('validate-dispatch')
    expect(jobs['windows-x64'].needs).toBe('validate-dispatch')
  })

  it.each([
    [{ target: 'all' }, true, false, true],
    [{ target: 'macos' }, true, false, false],
    [{ target: 'windows' }, false, true, false],
    [{ event: 'pull_request' }, false, true, false],
    [{ event: 'push', ref: 'refs/tags/v1.0.0' }, true, false, true]
  ])('runs shared checks exactly once for %j', (input, macFull, winFull, winFocused) => {
    expect(scheduled('macos', 'Run shared tests on macOS', input)).toBe(macFull)
    expect(scheduled('windows-x64', 'Run complete Windows test suite', input)).toBe(winFull)
    expect(scheduled('windows-x64', 'Run focused Windows regressions', input)).toBe(winFocused)
    expect(scheduled('macos', 'Typecheck shared code on macOS', input)).toBe(macFull)
    expect(scheduled('windows-x64', 'Typecheck shared code on Windows', input)).toBe(winFull)
    expect(Number(macFull) + Number(winFull)).toBe(1)
    expect(scheduled('macos', 'Run shared tests on macOS', { ...input, arch: 'x64' })).toBe(false)
  })

  it('allows explicitly repeating the full suite on Windows when diagnosing all-platform builds', () => {
    const input = { target: 'all', checks: 'extended' }
    expect(scheduled('macos', 'Run shared tests on macOS', input)).toBe(true)
    expect(scheduled('windows-x64', 'Run complete Windows test suite', input)).toBe(true)
    expect(scheduled('windows-x64', 'Run focused Windows regressions', input)).toBe(false)
  })

  it('shares only generated assets across platforms and lets input fingerprints invalidate stale outputs', () => {
    const mac = step('macos', 'Cache generated Office and PPT assets')
    const windows = step('windows-x64', 'Cache generated Office and PPT assets')
    expect(mac.with).toEqual(windows.with)
    expect(mac.with.enableCrossOsArchive).toBe(true)
    expect(mac.with.path).toContain('.build/ppt-runtime')
    expect(mac.with.path).toContain('.build/office-template-cache')
    expect(mac.with.path).not.toContain('node_modules')
    expect(mac.with.path).not.toContain('.build/office-runtime')
    expect(mac.with.key).toContain('hashFiles(')
  })

  it('runs native desktop acceptance on pull requests and explicit extended dispatches', () => {
    for (const name of [
      'Smoke test packaged Windows Harness',
      'Check recovery UI on native Windows at three display scales'
    ]) {
      const probe = step('windows-x64', name)
      expect(workflow.on.workflow_dispatch.inputs.checks.default).toBe('standard')
      expect(enabled(probe.if)).toBe(false)
      expect(enabled(probe.if, { checks: 'extended' })).toBe(true)
      expect(enabled(probe.if, { event: 'pull_request' })).toBe(true)
      expect(enabled(probe.if, { event: 'push', checks: 'extended' })).toBe(false)
    }
    const packaged = step('windows-x64', 'Smoke test packaged Windows Harness')
    expect(packaged.run).toContain('check-workbench-install.mjs "$executable"')
    expect(packaged.run.indexOf('Copy-Item')).toBeLessThan(packaged.run.indexOf('check-workbench-install.mjs'))
    const evidence = step('windows-x64', 'Upload Windows workbench installation evidence')
    expect(enabled(evidence.if, { event: 'pull_request' })).toBe(true)
    expect(evidence.with.path).toContain('workbench-install/*.png')
    expect(evidence.with.path).toContain('workbench-install/results.json')
    expect(jobs['windows-x64'].steps.some(candidate => candidate.run?.includes('probe-electron-node-runtime'))).toBe(false)
    const afterPack = readFileSync('scripts/release/after-pack.cjs', 'utf8')
    for (const gate of ['verifyPackagedHarness', 'verifyOfficeRuntime', 'verifyPackagedPptRuntime']) {
      expect(afterPack).toContain(`await ${gate}(context)`)
    }
  })

  it('runs the packaged PPT chart round trip after the Windows package is built', () => {
    const chart = step('windows-x64', 'Verify packaged PPT bar line and pie round trip')
    expect(chart.run).toContain('ELECTRON_RUN_AS_NODE')
    expect(chart.run).toContain('verify-packaged-ppt-charts.cjs')
    expect(chart.run).toContain('app.asar')
    const build = jobs['windows-x64'].steps.find(candidate => candidate.name === 'Build isolated Windows development package')
    const chartIndex = jobs['windows-x64'].steps.indexOf(chart)
    expect(chartIndex).toBeGreaterThan(jobs['windows-x64'].steps.indexOf(build))
  })

  it('preserves source bytes before Windows checkout so template hashes remain reusable', () => {
    const steps = jobs['windows-x64'].steps
    const preserveIndex = steps.findIndex(candidate => candidate.name === 'Preserve shared asset fingerprints during checkout')
    const checkoutIndex = steps.findIndex(candidate => candidate.uses === 'actions/checkout@v4')
    expect(preserveIndex).toBeGreaterThanOrEqual(0)
    expect(preserveIndex).toBeLessThan(checkoutIndex)
    expect(steps[preserveIndex].run).toBe('git config --global core.autocrlf false')
  })

  it('restores Electron before ci and retains install scripts plus timing evidence', () => {
    for (const name of ['macos', 'windows-x64']) {
      const steps = jobs[name].steps
      const installIndex = steps.findIndex(candidate => candidate.name === 'Install dependencies with timings')
      const configIndex = steps.findIndex(candidate => candidate.name === 'Configure native download caches before dependency installation')
      const cacheIndex = steps.findIndex(candidate => candidate.uses === 'actions/cache@v4' && candidate.with.path.includes('${{ env.ELECTRON_CACHE }}'))
      expect(configIndex).toBeGreaterThanOrEqual(0)
      expect(cacheIndex).toBeGreaterThan(configIndex)
      expect(installIndex).toBeGreaterThan(cacheIndex)
      expect(steps[configIndex].run).toContain('electron_config_cache=')
      expect(steps[installIndex].run).toContain('--timing')
      expect(steps[installIndex].run).toContain('--prefer-offline')
      expect(steps[installIndex].run).not.toContain('--ignore-scripts')
      expect(step(name, 'Upload dependency installation timings').if).toBe('always()')
    }
  })

  it('archives pull-request payloads, release payloads and opt-in development builds', () => {
    const archive = step('windows-x64', 'Archive and verify unpacked Windows payload')
    expect(enabled(archive.if)).toBe(false)
    expect(enabled(archive.if, { event: 'pull_request' })).toBe(true)
    for (const input of [{ mode: 'signed' }, { mode: 'prerelease' }, { checks: 'extended' }, { event: 'push', ref: 'refs/tags/v1.0.0' }]) {
      expect(enabled(archive.if, input)).toBe(true)
    }
    expect(workflow.on.workflow_dispatch.inputs.checks.default).toBe('standard')
  })

  it('resigns existing artifacts without rebuilding either native platform', () => {
    const input = { mode: 'resign', target: 'windows' }
    expect(enabled(jobs.macos.if, input)).toBe(false)
    expect(enabled(jobs['windows-x64'].if, input)).toBe(false)
    expect(jobs['sign-windows'].needs).toEqual(['validate-dispatch', 'windows-x64'])
    expect(jobs['sign-windows'].if).toContain('always()')
    expect(jobs['sign-windows'].if).toContain("inputs.mode == 'resign'")
  })

  it('splits the complete Windows test suite into parallel unit/contract and serial integration phases', () => {
    const windowsFull = step('windows-x64', 'Run complete Windows test suite')
    expect(windowsFull.run).toContain('vitest run --mode windows-parallel')
    expect(windowsFull.run).toContain('vitest run --mode windows-serial')

    const parallel = resolveVitestConfig('windows-parallel').test
    const serial = resolveVitestConfig('windows-serial').test
    expect(parallel.fileParallelism).toBe(true)
    expect(serial.fileParallelism).toBe(false)
    expect(serial.include).toEqual(WINDOWS_SERIAL_SUITES)
    for (const pattern of [...WINDOWS_COMPLETE_EXCLUDES, ...WINDOWS_SERIAL_SUITES]) {
      expect(parallel.exclude).toContain(pattern)
    }
    for (const pattern of WINDOWS_COMPLETE_EXCLUDES) {
      expect(serial.exclude).toContain(pattern)
    }
  })
})
