import { describe, expect, it } from 'vitest'
import { desktopInstallationDirectory, installationDirectoryEnvironment } from '../../src/main/shell/installation-directory'

describe('desktopInstallationDirectory', () => {
  it('returns the executable directory only for a packaged Windows build', () => {
    expect(desktopInstallationDirectory('win32', true, 'C:\\Program Files\\DSH\\DSH Desktop.exe'))
      .toBe('C:\\Program Files\\DSH')
    expect(desktopInstallationDirectory('win32', false, 'C:\\Program Files\\DSH\\DSH Desktop.exe')).toBeUndefined()
    expect(desktopInstallationDirectory('darwin', true, '/Applications/DSH Desktop.app/Contents/MacOS/DSH Desktop')).toBeUndefined()
    expect(desktopInstallationDirectory('linux', true, '/opt/dsh-desktop/dsh-desktop')).toBeUndefined()
    expect(installationDirectoryEnvironment('win32', true, 'C:\\Program Files\\DSH\\DSH Desktop.exe')).toEqual({
      DSH_DESKTOP_INSTALLATION_DIRECTORY: 'C:\\Program Files\\DSH'
    })
    expect(installationDirectoryEnvironment('darwin', true, '/Applications/DSH Desktop.app/Contents/MacOS/DSH Desktop')).toEqual({})
  })
})
