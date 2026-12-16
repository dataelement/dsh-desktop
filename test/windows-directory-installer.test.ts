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
    const releaseAgain = directories.indexOf('Call dshReleaseInstallDirectory', release + 1)
    const promote = directories.indexOf('!insertmacro dshRenameWithRetry $dshNewDirectory $dshFinalDirectory')
    const waitForExit = directories.indexOf('$R1 > 5')
    const forceStop = directories.indexOf('Stop-Process')
    expect(release).toBeGreaterThan(-1)
    expect(release).toBeLessThan(backup)
    expect(releaseAgain).toBeGreaterThan(backup)
    expect(releaseAgain).toBeLessThan(promote)
    expect(directories.match(/StartsWith\('\$R9' \+ '\\'/g)).toHaveLength(3)
    expect(directories.match(/ProcessId -ne \$\$pid/g)).toHaveLength(3)
    expect(directories).toContain('$R1 > 15')
    expect(waitForExit).toBeGreaterThan(-1)
    expect(waitForExit).toBeLessThan(forceStop)
    expect(directories).toContain('Waiting for processes using $dshFinalDirectory to exit')
    expect(directories).toContain('Function dshEscapePowerShellLiteral')
    expect(directories).not.toContain('taskkill')
  })

  it('rejects a changed electron-builder template', () => {
    expect(() => directoryInstallSection('!include installer.nsh'))
      .toThrow('electron-builder NSIS template changed')
  })
})
