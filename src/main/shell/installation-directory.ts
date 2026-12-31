import { dirname, win32 } from 'node:path'

/**
 * Upstream reads this only for the packaged Windows desktop profile. Other
 * platforms and unpackaged launches leave workspace creation unchanged.
 */
export function desktopInstallationDirectory(
  platform: NodeJS.Platform,
  packaged: boolean,
  executablePath: string
): string | undefined {
  if (platform !== 'win32' || !packaged) return undefined
  return win32.dirname(executablePath) || dirname(executablePath)
}

export function installationDirectoryEnvironment(
  platform: NodeJS.Platform,
  packaged: boolean,
  executablePath: string
): { DSH_DESKTOP_INSTALLATION_DIRECTORY: string } | Record<string, never> {
  const directory = desktopInstallationDirectory(platform, packaged, executablePath)
  return directory === undefined ? {} : { DSH_DESKTOP_INSTALLATION_DIRECTORY: directory }
}
