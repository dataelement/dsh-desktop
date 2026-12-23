import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const HELPER_MARKERS = [
  'dsh-cua-native',
  'dsh-cua-windows',
  'dsh-cua-animator',
  'dsh-app-cast-helper',
  'DSH Computer Use'
]

/** PIDs of Computer Use helpers already running before a default-on Host boot. */
export async function listComputerUseHelperPids(): Promise<Set<number>> {
  const file = process.platform === 'win32' ? 'powershell.exe' : 'ps'
  const args = process.platform === 'win32'
    ? ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)`t$($_.CommandLine)" }']
    : ['-ax', '-o', 'pid=,command=']
  const { stdout } = await execFileAsync(file, args, { timeout: 10_000, maxBuffer: 4_000_000 })
  const pids = new Set<number>()
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line) ?? /^(\d+)\t(.*)$/.exec(line)
    if (match === null) continue
    const pid = Number(match[1])
    const text = match[2] ?? ''
    if (!Number.isInteger(pid) || pid <= 0) continue
    if (HELPER_MARKERS.some(marker => text.includes(marker))) pids.add(pid)
  }
  return pids
}

/** Stop helpers started after `before`, leaving processes that were already running. */
export async function stopNewComputerUseHelpers(before: ReadonlySet<number>): Promise<void> {
  await signalNewHelpers(before, 'SIGTERM')
  if (await waitForNewHelpersExit(before, 2_000)) return
  await signalNewHelpers(before, 'SIGKILL')
  if (await waitForNewHelpersExit(before, 2_000)) return
  const leftover = [...await listComputerUseHelperPids()].filter(pid => !before.has(pid))
  if (leftover.length > 0) {
    throw new Error(`Computer Use helpers still running: ${leftover.join(', ')}`)
  }
}

async function signalNewHelpers(before: ReadonlySet<number>, signal: NodeJS.Signals): Promise<void> {
  for (const pid of await listComputerUseHelperPids()) {
    if (before.has(pid)) continue
    try {
      process.kill(pid, signal)
    } catch (error: unknown) {
      if (!isGone(error)) throw error
    }
  }
}

async function waitForNewHelpersExit(before: ReadonlySet<number>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const leftover = [...await listComputerUseHelperPids()].filter(pid => !before.has(pid))
    if (leftover.length === 0) return true
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return [...await listComputerUseHelperPids()].every(pid => before.has(pid))
}

function isGone(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ESRCH'
}
