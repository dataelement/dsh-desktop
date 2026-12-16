import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertWindowsExecutable, directoryInstallSection, directoryInstallerExits, directoryInstallUtil } from '../scripts/release/windows-directory-installer.mjs'

const require = createRequire(import.meta.url)
const template = join(dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'installSection.nsh')
const installUtil = join(dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'include', 'installUtil.nsh')

describe('pinned NSIS directory transaction', () => {
  it('accepts Windows PE headers and rejects host binaries', () => {
    // Header validation is independent of the machine running the build.
    const pe = Buffer.alloc(0x48)
    pe.write('MZ')
    pe.writeUInt32LE(0x40, 0x3c)
    pe.write('PE\0\0', 0x40)
    pe.writeUInt16LE(0x14c, 0x44)
    expect(() => assertWindowsExecutable(pe)).not.toThrow()
    expect(() => assertWindowsExecutable(Buffer.from('Mach-O'))).toThrow('not a Windows PE')
    pe.writeUInt16LE(0xaa64, 0x44)
    expect(() => assertWindowsExecutable(pe)).toThrow('unsupported PE machine')
  })
  it('stages before app shutdown and promotes before registration', async () => {
    const source = await readFile(template, 'utf8')
    const adapted = directoryInstallSection(source)
    expect(adapted.indexOf('!insertmacro dshStageApplication'))
      .toBeLessThan(adapted.indexOf('!insertmacro CHECK_APP_RUNNING'))
    expect(adapted.indexOf('Call dshPromoteDirectories'))
      .toBeLessThan(adapted.indexOf('!insertmacro registryAddInstallInfo'))
    expect(adapted).toContain('!macroundef uninstallOldVersion')
    expect(adapted).not.toContain('Call uninstallOldVersion')
    expect(adapted).not.toContain('!insertmacro installApplicationFiles\n!insertmacro registryAddInstallInfo')
    expect(directoryInstallerExits('Quit\n')).toContain('Call dshCleanupDirectories')
    const adaptedUtil = directoryInstallUtil(await readFile(installUtil, 'utf8'))
    expect(adaptedUtil).not.toContain('Function uninstallOldVersion')
    expect(adaptedUtil).not.toContain('Function GetInQuotes')
    expect(adaptedUtil).not.toContain('Function GetFileParent')
    const directories = await readFile(join('build', 'installer-directories.nsh'), 'utf8')
    const release = directories.indexOf('Call dshReleaseInstallDirectory')
    const backup = directories.indexOf('!insertmacro dshRenameWithRetry $dshFinalDirectory $dshOldDirectory')
    const promote = directories.indexOf('!insertmacro dshRenameWithRetry $dshNewDirectory $dshFinalDirectory')
    expect(release).toBeGreaterThan(-1)
    expect(release).toBeLessThan(backup)
    expect(backup).toBeLessThan(promote)
    expect(directories.indexOf('Call dshReleaseInstallDirectory', release + 1)).toBe(-1)
    expect(directories).toContain('ExecutablePath')
    expect(directories).toContain('[Diagnostics.Stopwatch]::StartNew()')
    expect(directories).toContain('SessionId')
    expect(directories).toContain('kernel32::GetCurrentProcessId()')
    const executableLines = directories
      .split('\n')
      .filter(line => !line.trimStart().startsWith(';'))
      .join('\n')
    expect(executableLines).toContain('AsyncWaitHandle.WaitOne(30000)')
    expect(executableLines).toContain('AsyncWaitHandle.WaitOne(10000)')
    expect(executableLines).toContain('exit 124')
    expect(executableLines).not.toContain('/TIMEOUT=')
    expect(directories).toContain('${APP_EXECUTABLE_FILENAME}')
    expect(directories).toContain('${PRODUCT_FILENAME}.exe')
    expect(directories).toContain('-ErrorAction Stop')
    expect(directories).toContain('ReparsePoint')
    expect(directories).not.toContain('$_.Path')
    expect(directories).not.toContain('$$_.Path')
    expect(directories).toContain('Function dshEscapePowerShellLiteral')
    expect(directories).not.toContain('taskkill')
    const quotedPath = "'".repeat(260).replaceAll("'", "''")
    const commands = [...directories.matchAll(/-Command "([\s\S]*?)"/g)].map(match => match[1] ?? '')
    expect(commands.length).toBeGreaterThan(0)
    for (const command of commands) {
      const expanded = command.replaceAll('$$', '$').replaceAll('$R9', quotedPath).replaceAll('$R6', '123456')
      expect(expanded.length).toBeLessThanOrEqual(8192)
    }
  })

  it('rejects a changed electron-builder template', () => {
    expect(() => directoryInstallSection('!include installer.nsh'))
      .toThrow('electron-builder NSIS template changed')
  })
})
