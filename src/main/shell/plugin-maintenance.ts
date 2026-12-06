import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import type { PluginHealthReport } from '../recovery/plugin-market-check'
import { profilePackageJsonPath } from '../recovery/plugin-recovery'

export function pnpmEntryPath(appPath: string, exists: (path: string) => boolean): string | undefined {
  const root = join(appPath, 'node_modules', 'pnpm', 'bin')
  for (const name of ['pnpm.cjs', 'pnpm.mjs']) {
    const candidate = join(root, name)
    if (exists(candidate)) return candidate
  }
  return undefined
}

/** Resolve from the running installation, never from the managed Profile. */
export function pluginPnpmRunnerPath(appPath: string): string {
  const require = createRequire(join(appPath, 'package.json'))
  return join(require.resolve('dsh-desktop-market-installer/package.json'), '..', 'pnpm-runner.mjs')
}

export function desktopHostPackageManager(
  runtimeDir: string,
  dshHome: string,
  nodeExecutable: string,
  safeMode: boolean,
  exists: (path: string) => boolean = existsSync
): { readonly pnpm: string, readonly nodeBin: string, readonly runner?: string } | undefined {
  if (safeMode) return undefined
  const pnpm = pnpmEntryPath(runtimeDir, exists)
  if (pnpm === undefined) return undefined
  let runner: string | undefined
  try {
    const candidate = pluginPnpmRunnerPath(runtimeDir)
    if (exists(candidate)) runner = candidate
  } catch {
    // Allow minimal dev/test layouts without the market installer package to still pass pnpm.
  }
  const nodeBin = `${join(dshHome, '.desktop-bin')}${delimiter}${dirname(nodeExecutable)}`
  return { pnpm, nodeBin, ...(runner === undefined ? {} : { runner }) }
}

export function upgradeTargets(
  plugins: readonly string[],
  reports: readonly PluginHealthReport[]
): { name: string; version: string }[] {
  const byName = new Map(reports.map(report => [report.packageName, report]))
  const targets: { name: string; version: string }[] = []
  for (const name of plugins) {
    const report = byName.get(name)
    if (report?.upgradeReady === true && typeof report.upgradeVersion === 'string' && report.upgradeVersion !== '') {
      targets.push({ name, version: report.upgradeVersion })
    }
  }
  return targets
}

export async function installedPluginVersion(
  dshHome: string,
  profile: string,
  pluginName: string
): Promise<string | undefined> {
  try {
    const raw = await readFile(join(
      profilePackageJsonPath(dshHome, profile),
      '..',
      'node_modules',
      ...pluginName.split('/'),
      'package.json'
    ), 'utf8')
    const manifest: unknown = JSON.parse(raw)
    if (typeof manifest !== 'object' || manifest === null || !('version' in manifest)) return undefined
    return typeof manifest.version === 'string' && manifest.version !== '' ? manifest.version : undefined
  } catch {
    return undefined
  }
}
