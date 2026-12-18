import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Set DSH_MAKENSIS to electron-builder's pinned makensis to compile the actual
// includes on any host. The same fixture also exercises silent failure on Windows.
const compiler = process.env.DSH_MAKENSIS

async function pathExists (path: string): Promise<boolean> {
  try {
    await readFile(path)
    return true
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'EISDIR') return true
    return false
  }
}

async function readInstallerTrace (path: string): Promise<string> {
  const text = await readFile(path, 'utf16le').catch(() => '')
  return text.replace(/^\uFEFF/, '').replace(/\u0000+$/g, '')
}

function processIsAlive (pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitForProcessState (pid: number, alive: boolean): Promise<boolean> {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    if (processIsAlive(pid) === alive) return true
    await new Promise(resolveSleep => setTimeout(resolveSleep, 200))
  }
  return processIsAlive(pid) === alive
}

function startDirectoryProcess (executable: string): ChildProcess {
  return spawn(executable, ['-n', '120', '127.0.0.1'], { stdio: 'ignore', windowsHide: true })
}

async function compileErrorsInstaller (temp: string): Promise<string> {
  const tool: { path: string, env?: Record<string, string> } = compiler
    ? { path: compiler }
    : await createRequire(import.meta.url)('app-builder-lib/out/toolsets/windows.js').getMakeNsisPath(undefined)
  const executable = join(temp, 'errors.exe')
  const payload = join(temp, 'not-an-executable.txt')
  await writeFile(payload, 'Deliberately invalid extraction helper for failure injection.')
  await writeFile(join(temp, 'LICENSE.txt'), 'fixture')
  await writeFile(join(temp, 'COPYING'), 'fixture')
  const script = join(temp, 'errors.nsi')
  await writeFile(script, String.raw`
Unicode true
Name "DSH failure fixture"
OutFile "${executable}"
RequestExecutionLevel user
!define APP_FILENAME "dsh-fixture"
!define APP_EXECUTABLE_FILENAME "dsh-fixture.exe"
!define DSH_SEVENZIP_PATH "${payload}"
!define DSH_SEVENZIP_LICENSE_DIR "${temp}"
!include "FileFunc.nsh"
Var parameters
Var scenario
!macro installApplicationFiles
  !insertmacro dshExtractPayload "$PLUGINSDIR\missing.7z"
!macroend
!include "${resolve('build/installer.nsh')}"
Section
  InitPluginsDir
  ${'$'}{GetParameters} $parameters
  ${'$'}{GetOptions} $parameters "/ROOT=" $INSTDIR
  ${'$'}{GetOptions} $parameters "/CASE=" $scenario
  ; GetOptions treats apostrophes as quotes. A path that contains one is read
  ; from UTF-16LE root.txt instead of the command line. Plain FileRead stops at
  ; the first UTF-16 null, so the read has to be FileReadUTF16LE.
  ${'$'}{If} ${'$'}{FileExists} "$EXEDIR\root.txt"
    FileOpen $R0 "$EXEDIR\root.txt" r
    FileReadUTF16LE $R0 $INSTDIR
    FileClose $R0
    StrCpy $R1 $INSTDIR 1 -1
    ${'$'}{If} $R1 == "$\n"
      StrCpy $INSTDIR $INSTDIR -1
    ${'$'}{EndIf}
    StrCpy $R1 $INSTDIR 1 -1
    ${'$'}{If} $R1 == "$\r"
      StrCpy $INSTDIR $INSTDIR -1
    ${'$'}{EndIf}
  ${'$'}{EndIf}
  FileOpen $R0 "$EXEDIR\trace.txt" w
  FileWriteUTF16LE $R0 "case=$scenario dir=$INSTDIR"
  FileClose $R0
  ${'$'}{If} $scenario == "staging"
    ; The parent is a file, so CreateDirectory cannot succeed.
    StrCpy $INSTDIR "$INSTDIR\child"
    !insertmacro dshStageApplication
  ${'$'}{ElseIf} $scenario == "extract"
    !insertmacro dshExtractPayload "$PLUGINSDIR\missing.7z"
  ${'$'}{ElseIf} $scenario == "release-unowned"
    StrCpy $dshFinalDirectory $INSTDIR
    Call dshReleaseInstallDirectory
    ; FileOpen "a" does not seek to the end, so a second write would replace
    ; the start of the UTF-16 trace. Rewrite the whole record instead.
    FileOpen $R0 "$EXEDIR\trace.txt" w
    FileWriteUTF16LE $R0 "case=$scenario dir=$INSTDIR$\r$\nrelease=$dshReleaseCode"
    FileClose $R0
    SetErrorLevel 99
    Quit
  ${'$'}{ElseIf} $scenario == "release"
    StrCpy $dshFinalDirectory $INSTDIR
    StrCpy $dshNewDirectory "$INSTDIR.new"
    StrCpy $dshOldDirectory "$INSTDIR.old"
    Call dshPromoteDirectories
    ${'$'}{If} ${'$'}{Errors}
      FileOpen $R0 "$EXEDIR\trace.txt" w
      FileWriteUTF16LE $R0 "case=$scenario dir=$INSTDIR$\r$\nrelease=$dshReleaseCode stage=$dshOldMoved win32=$R2"
      FileClose $R0
      SetErrorLevel 2
      Quit
    ${'$'}{EndIf}
    !insertmacro dshFinishDirectories
    SetErrorLevel 99
    Quit
  ${'$'}{Else}
    StrCpy $dshFinalDirectory $INSTDIR
    StrCpy $dshNewDirectory "$INSTDIR.new"
    StrCpy $dshOldDirectory "$INSTDIR.old"
    ${'$'}{If} $scenario == "rollback"
      ; Model a completed backup followed by a missing staged directory.
      StrCpy $dshOldMoved "1"
    ${'$'}{EndIf}
    Call dshPromoteDirectories
    ${'$'}{If} ${'$'}{Errors}
      SetErrorLevel 2
      Quit
    ${'$'}{EndIf}
  ${'$'}{EndIf}
  ; Every injected failure must quit before reaching this sentinel.
  SetErrorLevel 99
SectionEnd
`)
  execFileSync(tool.path, [process.platform === 'win32' ? '/V2' : '-V2', script], { timeout: 30_000, env: { ...process.env, ...tool.env } })
  return executable
}

describe('Windows installation error dialogs', () => {
  it('localizes errors and defaults silent retry dialogs to cancellation', async () => {
    const helper = await readFile(resolve('build/installer-errors.nsh'), 'utf8')
    expect(helper).toContain('$LANGUAGE == 2052')
    expect(helper).toContain('StrCpy $dshInstallError "${EN}"')
    expect(helper).toContain('StrCpy $dshInstallError "${ZH}"')
    expect(helper).toContain('/SD IDCANCEL IDRETRY ${RETRY_LABEL}')
    expect(helper).toContain('DetailPrint $dshInstallError')
    expect(helper).toContain('StrCpy $dshInstallError "$dshInstallError$\\r$\\n$\\r$\\n$dshDirectoryOccupants"')
  })

  it('bounds both automatic rename retries before the existing dialogs', async () => {
    const source = await readFile(resolve('build/installer-directories.nsh'), 'utf8')
    // Waiting only helps a busy source directory. Asserting the order keeps a
    // later edit from waiting out an existing destination or any other error.
    const rename = source.slice(source.indexOf('!macro dshRenameWithRetry'), source.indexOf('!macroend'))
    const busy = rename.indexOf('$R2 == 5')
    const destinationFree = rename.indexOf('${IfNot} ${FileExists} "${DESTINATION}"')
    const wait = rename.indexOf('Sleep 800')
    const giveUp = rename.indexOf('SetErrors')
    expect(busy).toBeGreaterThan(-1)
    expect(busy).toBeLessThan(destinationFree)
    expect(destinationFree).toBeLessThan(wait)
    expect(wait).toBeLessThan(giveUp)
    expect(rename).toContain('$R2 == 32')
    expect(rename).toContain('${AndIf} $dshRenameRetries < 15')
    expect(source).toContain('kernel32::MoveFileW')
    expect(source).toContain('?e')
    expect(source).not.toContain('GetLastError')
    expect(source).toContain('仍从该安装目录运行的进程')
    expect(source).toContain('!insertmacro dshRenameWithRetry $dshFinalDirectory $dshOldDirectory')
    expect(source).toContain('!insertmacro dshRenameWithRetry $dshNewDirectory $dshFinalDirectory')
    expect(source).toContain('Call dshRollbackDirectories')
    expect(source).not.toContain('taskkill')
  })

  it.skipIf(!compiler && process.env.DSH_TEST_NSIS !== '1')('compiles the real installer includes and preserves old files on silent failure', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'dsh-nsis-errors-'))
    try {
      const executable = await compileErrorsInstaller(temp)
      expect((await readFile(executable)).subarray(0, 2).toString()).toBe('MZ')
      if (process.platform !== 'win32') return

      for (const scenario of ['staging', 'extract', 'backup', 'promote', 'rollback']) {
        const target = join(temp, scenario)
        if (scenario === 'staging' || scenario === 'promote') {
          await writeFile(target, 'preserved')
        } else if (scenario === 'rollback') {
          await mkdir(`${target}.old`)
          await writeFile(join(`${target}.old`, 'old.txt'), 'preserved')
        } else {
          await mkdir(target)
          await writeFile(join(target, 'old.txt'), 'preserved')
        }
        if (scenario === 'backup' || scenario === 'promote') {
          await mkdir(`${target}.new`)
          await writeFile(join(`${target}.new`, 'new.txt'), 'new')
        }
        if (scenario === 'backup') {
          // A nonempty backup destination forces Rename to fail.
          await mkdir(`${target}.old`)
          await writeFile(join(`${target}.old`, 'occupied.txt'), 'occupied')
        }
        const result = spawnSync(executable, ['/S', `/CASE=${scenario}`, `/ROOT=${target}`], { timeout: 15_000 })
        expect(result.error, scenario).toBeUndefined()
        expect(result.status, scenario).toBe(2)
        const preserved = scenario === 'staging' || scenario === 'promote' ? target : join(target, 'old.txt')
        expect(await readFile(preserved, 'utf8'), scenario).toBe('preserved')
      }
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'win32' || (!compiler && process.env.DSH_TEST_NSIS !== '1'))('releases processes in the install directory and leaves a sibling running', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'dsh-nsis-release-'))
    const pids: number[] = []
    try {
      const executable = await compileErrorsInstaller(temp)
      const target = join(temp, "必昇 Desktop's\u2019")
      const sibling = `${target}-sibling`
      await mkdir(target)
      await mkdir(sibling)
      await mkdir(`${target}.new`)
      await writeFile(join(target, 'dsh-fixture.exe'), 'marker')
      await writeFile(join(target, 'old.txt'), 'old')
      await writeFile(join(`${target}.new`, 'new.txt'), 'new')
      const ping = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'ping.exe')
      const targetHelper = join(target, 'dsh-cua-windows.exe')
      const siblingHelper = join(sibling, 'dsh-cua-windows.exe')
      await copyFile(ping, targetHelper)
      await copyFile(ping, siblingHelper)
      const targetProcess = startDirectoryProcess(targetHelper)
      const siblingProcess = startDirectoryProcess(siblingHelper)
      if (targetProcess.pid === undefined || siblingProcess.pid === undefined) {
        throw new Error('simulated process did not start')
      }
      pids.push(targetProcess.pid, siblingProcess.pid)
      expect(processIsAlive(targetProcess.pid)).toBe(true)
      expect(processIsAlive(siblingProcess.pid)).toBe(true)
      await writeFile(join(temp, 'root.txt'), `${target}\r\n`, 'utf16le')
      const result = spawnSync(executable, ['/S', '/CASE=release'], { timeout: 60_000 })
      const trace = await readInstallerTrace(join(temp, 'trace.txt'))
      const pathLine = trace.split(/\r?\n/).find(line => line.startsWith('case=')) ?? ''
      expect(pathLine, trace).toBe(`case=release dir=${target}`)
      expect(result.error, trace).toBeUndefined()
      expect(result.status, trace).toBe(99)
      expect(await waitForProcessState(targetProcess.pid, false)).toBe(true)
      expect(processIsAlive(siblingProcess.pid)).toBe(true)
      expect(await readFile(join(target, 'new.txt'), 'utf8')).toBe('new')
      await expect(readFile(join(target, 'old.txt'), 'utf8')).rejects.toThrow()
      expect(await pathExists(`${target}.new`)).toBe(false)
      expect(await pathExists(`${target}.old`)).toBe(false)
    } finally {
      for (const pid of pids) {
        try { process.kill(pid) } catch { /* already exited */ }
      }
      for (const pid of pids) await waitForProcessState(pid, false)
      await rm(temp, { recursive: true, force: true })
    }
  }, 120_000)

  it.skipIf(process.platform !== 'win32' || (!compiler && process.env.DSH_TEST_NSIS !== '1'))('does not stop processes when the directory has no product executable', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'dsh-nsis-unowned-'))
    const pids: number[] = []
    try {
      const executable = await compileErrorsInstaller(temp)
      const target = join(temp, "必昇 Desktop's\u2019")
      await mkdir(target)
      await writeFile(join(target, 'old.txt'), 'old')
      const ping = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'ping.exe')
      const helper = join(target, 'dsh-cua-windows.exe')
      await copyFile(ping, helper)
      const child = startDirectoryProcess(helper)
      if (child.pid === undefined) throw new Error('simulated process did not start')
      pids.push(child.pid)
      expect(processIsAlive(child.pid)).toBe(true)
      await writeFile(join(temp, 'root.txt'), `${target}\r\n`, 'utf16le')
      const result = spawnSync(executable, ['/S', '/CASE=release-unowned'], { timeout: 60_000 })
      const trace = await readInstallerTrace(join(temp, 'trace.txt'))
      const pathLine = trace.split(/\r?\n/).find(line => line.startsWith('case=')) ?? ''
      expect(pathLine, trace).toBe(`case=release-unowned dir=${target}`)
      expect(trace, trace).toContain('release=skipped')
      expect(result.error, trace).toBeUndefined()
      expect(result.status, trace).toBe(99)
      expect(processIsAlive(child.pid)).toBe(true)
    } finally {
      for (const pid of pids) {
        try { process.kill(pid) } catch { /* already exited */ }
      }
      for (const pid of pids) await waitForProcessState(pid, false)
      await rm(temp, { recursive: true, force: true })
    }
  }, 120_000)
})
