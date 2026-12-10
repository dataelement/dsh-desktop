import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { win32 } from 'node:path'

const require = createRequire(import.meta.url)
const koffi = require('koffi')
const mockMissingAllocator = new URL(import.meta.url).searchParams.has('missing-allocator')

function consoleState() {
  const kernel32 = koffi.load('kernel32.dll')
  const getConsoleProcessList = kernel32.func('GetConsoleProcessList', 'uint32', ['void *', 'uint32'])
  const window = kernel32.func('GetConsoleWindow', 'void *', [])()
  const visible = koffi.load('user32.dll').func('IsWindowVisible', 'bool', ['void *'])
  return {
    // Allocating a no-window console does not give us a window handle.
    attached: getConsoleProcessList(Buffer.alloc(4), 1) > 0,
    visible: window !== null && visible(window)
  }
}

function hideAllocatorExport() {
  const load = koffi.load
  koffi.load = (...args) => {
    const lib = load(...args)
    if (win32.basename(args[0]).toLowerCase() !== 'kernel32.dll') return lib
    return {
      func(...signature) {
        if (signature.some(part => typeof part === 'string' && part.includes('AllocConsoleWithOptions'))) {
          throw new Error('fixture: AllocConsoleWithOptions export missing')
        }
        return lib.func(...signature)
      }
    }
  }
}

async function runTarget(outerPid, scenario) {
  const state = consoleState()
  const waiting = scenario === 'cancel'
  const exitCode = scenario === 'nonzero' ? 23 : 0
  const powershell = win32.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const command = [
    '[Console]::Out.WriteLine("native-stdout $PID")',
    "[Console]::Error.WriteLine('native-stderr')",
    // Bound the native child's lifetime even if cancellation regresses.
    waiting ? 'Start-Sleep -Seconds 25; exit 91' : `exit ${exitCode}`
  ].join('; ')

  // This is the same unadorned spawn as a Node CLI wrapper uses.
  const encoded = Buffer.from(command, 'utf16le').toString('base64')
  const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    stdio: ['ignore', 'pipe', 'pipe']
  })
  console.log(JSON.stringify({
    ...state, outerPid, runnerPid: process.ppid, targetPid: process.pid,
    nativePid: child.pid, electron: process.versions.electron,
    spawnWrapped: spawn.name === 'patchedSpawn'
  }))
  child.stdout.pipe(process.stdout, { end: false })
  child.stderr.pipe(process.stderr, { end: false })
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  console.log(`native-exit ${code}`)
  process.exitCode = code ?? 1
}

async function runJob(scenario) {
  const { LocalSubprocessRuntime } = await import('@deepseek-ai/dsh-subprocess-local')
  const host = consoleState()
  // Select the real Job path without booting a complete Harness Profile.
  const runtime = {
    selectContainmentMode: () => 'windows-job', internals: {},
    live: new Set(), controlChannels: new Set(), reportSpillFailure: console.error
  }
  const controller = new AbortController()
  const handle = LocalSubprocessRuntime.prototype.spawn.call(runtime, {
    argv: [process.execPath, import.meta.filename, 'target', String(process.pid), scenario],
    cwd: process.cwd(), env: { ...process.env },
    stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' }, graceMs: 1000, signal: controller.signal
  })
  let stdout = ''
  let stderr = ''
  let cancelled = false
  const cancelWhenReady = () => {
    if (scenario !== 'cancel' || cancelled || !/native-stdout \d+\r?\n/.test(stdout) || !stderr.includes('native-stderr')) return
    cancelled = true
    controller.abort()
  }
  handle.stdout.on('data', chunk => {
    stdout += chunk
    cancelWhenReady()
  })
  handle.stderr.on('data', chunk => {
    stderr += chunk
    cancelWhenReady()
  })

  try {
    const result = await handle.done
    const rangeExited = await handle.waitForExit(AbortSignal.timeout(5_000))
    const [metadata, nativeOutput, nativeExit, ...extraOutput] = stdout.trim().split(/\r?\n/)
    if (!metadata || extraOutput.length || (nativeExit !== undefined && !/^native-exit -?\d+$/.test(nativeExit))) {
      throw new Error(`Unexpected Job output: ${JSON.stringify({ stdout, stderr, result })}`)
    }
    const stderrLines = stderr.trim().split(/\r?\n/)
    const isBootstrapDiagnostic = line => line.startsWith('[windows-hide-console] ')
    console.log(JSON.stringify({
      ...JSON.parse(metadata), host, ...result, rangeExited, cancelled,
      grandchildCode: nativeExit === undefined ? null : Number(nativeExit.slice('native-exit '.length)),
      grandchildStdout: nativeOutput,
      grandchildStderr: stderrLines.filter(line => !isBootstrapDiagnostic(line)).join('\n'),
      bootstrapDiagnostics: stderrLines.filter(isBootstrapDiagnostic)
    }))
  } finally {
    handle.terminate()
  }
}

if (mockMissingAllocator) {
  hideAllocatorExport()
} else if (process.argv[2] === 'target') {
  await runTarget(Number(process.argv[3]), process.argv[4])
} else {
  await runJob(process.argv[2] ?? 'success')
}
