import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const fixture = new URL('./fixtures/hidden-console-job.mjs', import.meta.url)
const bootstrap = new URL('../../build/windows-hide-console-import.mjs', import.meta.url)

function hasWindowlessConsoleApi() {
  const kernel32 = require('koffi').load('kernel32.dll')
  try {
    kernel32.func('AllocConsoleWithOptions', 'int32', ['const void *', 'void *'])
    return true
  } catch (error) {
    if (error instanceof Error && error.message.includes('AllocConsoleWithOptions')) return false
    throw error
  }
}

function runJob(scenario: 'success' | 'nonzero' | 'cancel', missingAllocator = false) {
  const electron: string = require('electron')
  const preload = missingAllocator ? ['--import', new URL('?missing-allocator', fixture).href] : []
  return promisify(execFile)(electron, [
    ...preload, '--import', bootstrap.href, fileURLToPath(fixture), scenario
  ], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, timeout: 40_000 })
}

function processIsAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return false
    throw error
  }
}

async function expectProcessRangeExited(report: Record<string, unknown>) {
  expect(report.rangeExited).toBe(true)
  for (const key of ['outerPid', 'runnerPid', 'targetPid', 'nativePid']) {
    const pid = report[key]
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) {
      throw new Error(`Missing valid ${key}: ${String(pid)}`)
    }
    await expect.poll(() => processIsAlive(pid), { message: `${key} ${pid} still exists`, timeout: 3_000 }).toBe(false)
  }
  expect(new Set([report.outerPid, report.runnerPid, report.targetPid, report.nativePid]).size).toBe(4)
}

it.skipIf(process.platform !== 'win32').each([
  { scenario: 'success', expectedExit: 0 },
  { scenario: 'nonzero', expectedExit: 23 },
  { scenario: 'cancel', expectedExit: 1 }
] as const)('preserves real Electron Job shell output and cleanup ($scenario)', async ({ scenario, expectedExit }) => {
  const { stdout, stderr } = await runJob(scenario)
  const report: Record<string, unknown> = JSON.parse(stdout.trim())
  expect(report.electron).toMatch(/^\d+\./)
  expect(report.spawnWrapped).toBe(true)
  const attached = hasWindowlessConsoleApi()
  expect(report.attached, stderr).toBe(attached)
  expect(report.visible).toBe(false)
  expect(report.host).toEqual({ attached, visible: false })
  expect(report.grandchildStdout).toBe(`native-stdout ${report.nativePid}`)
  expect(report.grandchildStderr).toBe('native-stderr')
  if (attached) expect(report.bootstrapDiagnostics).toEqual([])
  expect(report.exitCode, stderr).toBe(expectedExit)
  expect(report.signal).toBeNull()
  expect(report.cancelled).toBe(scenario === 'cancel')
  expect(report.grandchildCode).toBe(scenario === 'cancel' ? null : expectedExit)
  await expectProcessRangeExited(report)
}, 45_000)

it.skipIf(process.platform !== 'win32')('keeps the Job wrapper active after the Host cannot allocate a no-window console', async () => {
  const { stdout, stderr } = await runJob('success', true)
  const report: Record<string, unknown> = JSON.parse(stdout.trim())
  expect(stderr).toContain('fixture: AllocConsoleWithOptions export missing')
  expect(report.host).toEqual({ attached: false, visible: false })
  expect(report.spawnWrapped, stderr).toBe(true)
  expect(report.visible).toBe(false)
  expect(report.grandchildStdout).toBe(`native-stdout ${report.nativePid}`)
  expect(report.grandchildStderr).toBe('native-stderr')
  expect(report.grandchildCode, stderr).toBe(0)
  expect(report.exitCode).toBe(0)
  await expectProcessRangeExited(report)
}, 45_000)
