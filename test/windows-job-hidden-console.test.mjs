import { afterEach, describe, expect, it, vi } from 'vitest'
import { launchWindowsJob } from '@deepseek-ai/dsh-subprocess-local/src/windows-job.ts'
import { spawnSubprocess } from '@deepseek-ai/dsh-subprocess-local/src/spawn.ts'

const marker = 'DSH_DESKTOP_HIDDEN_CONSOLE'
const processDescriptors = new Map()

function stubProcessValue(key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(process, key)
  processDescriptors.set(key, descriptor)
  Object.defineProperty(process, key, { configurable: true, value })
}

function fakeProcess() {
  const stream = { on() {}, once() {}, end() {} }
  return {
    stdio: [null, null, null, null, stream, stream, stream],
    stdin: stream,
    stdout: stream,
    stderr: stream,
    pid: 1,
    on() { return this },
    once() { return this },
    kill() {}
  }
}

function jobSpec() {
  return {
    argv: ['electron.exe', 'codex.js', 'app-server'],
    cwd: process.cwd(),
    stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
    graceMs: 1_000,
    env: {}
  }
}

describe('Windows subprocess console inheritance', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    for (const [key, descriptor] of processDescriptors) Object.defineProperty(process, key, descriptor)
    processDescriptors.clear()
  })

  it('forwards the console preload to both Electron hops even when allocation failed', () => {
    vi.stubEnv(marker, undefined)
    stubProcessValue('versions', { ...process.versions, electron: '44.7.0' })
    const preload = 'file:///C:/Program%20Files/DSH/%E4%B8%AD%E6%96%87/windows-hide-console-import.mjs'
    stubProcessValue('execArgv', ['--import', preload])
    let args
    const spec = { ...jobSpec(), argv: [process.execPath, 'codex.js', 'app-server'] }
    launchWindowsJob(spec, {}, {
      runnerInvocation: [process.execPath, 'runner.js'],
      spawn(_command, actualArgs) {
        args = actualArgs
        return fakeProcess()
      }
    })
    expect(args).toEqual(['--import', preload, 'runner.js', '--', process.execPath, '--import', preload, 'codex.js', 'app-server'])
    expect(spec.argv).toEqual([process.execPath, 'codex.js', 'app-server'])
  })

  it('forwards --import= preloads unchanged, including a non-URL specifier', () => {
    vi.stubEnv(marker, '1')
    stubProcessValue('versions', { ...process.versions, electron: '44.7.0' })
    const fileImport = 'file:///C:/Desktop/build/windows-hide-console-import.mjs'
    const plain = 'C:\\not a url\\windows-hide-console-import.mjs'
    stubProcessValue('execArgv', [`--import=${fileImport}`, `--import=${plain}`])
    let args
    launchWindowsJob({ ...jobSpec(), argv: [process.execPath, 'codex.js'] }, {}, {
      runnerInvocation: [process.execPath, 'runner.js'],
      spawn(_command, actualArgs) {
        args = actualArgs
        return fakeProcess()
      }
    })
    expect(args.slice(0, 2)).toEqual([`--import=${fileImport}`, `--import=${plain}`])
    expect(args.slice(4)).toEqual([process.execPath, `--import=${fileImport}`, `--import=${plain}`, 'codex.js'])
  })

  it('keeps windowsHide true for the Job runner', () => {
    vi.stubEnv(marker, '1')
    let options
    launchWindowsJob(jobSpec(), {}, {
      runnerInvocation: [process.execPath, 'runner.js'],
      spawn(_command, _args, spawnOptions) {
        options = spawnOptions
        return fakeProcess()
      }
    })
    expect(options.windowsHide).toBe(true)

    vi.stubEnv(marker, undefined)
    launchWindowsJob(jobSpec(), {}, {
      runnerInvocation: [process.execPath, 'runner.js'],
      spawn(_command, _args, spawnOptions) {
        options = spawnOptions
        return fakeProcess()
      }
    })
    expect(options.windowsHide).toBe(true)
  })

  it('keeps windowsHide true on the Windows fallback spawn', () => {
    vi.stubEnv(marker, '1')
    let options
    spawnSubprocess(jobSpec(), {
      platform: 'win32',
      spawn(_command, _args, spawnOptions) {
        options = spawnOptions
        return fakeProcess()
      }
    })
    expect(options.windowsHide).toBe(true)

    vi.stubEnv(marker, undefined)
    spawnSubprocess(jobSpec(), {
      platform: 'win32',
      spawn(_command, _args, spawnOptions) {
        options = spawnOptions
        return fakeProcess()
      }
    })
    expect(options.windowsHide).toBe(true)
  })
})
