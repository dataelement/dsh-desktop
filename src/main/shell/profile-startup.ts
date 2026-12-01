import { join } from 'node:path'
import { cleanProfiles, prepareProfileWithLease } from '../profile/profile-maintenance'
import { prepareGenerationsForLaunch } from '../profile/generation-launch'

export interface DesktopProfileStartupOptions {
  dshHome: string
  runtimeDir: string
  safeMode: boolean
  note: (line: string) => void
}

/** Shared cold-start/retry/restart preparation, called with Host stopped. */
export async function prepareDesktopProfileForHost(options: DesktopProfileStartupOptions): Promise<void> {
  if (options.safeMode) return
  await cleanProfiles({
    dshHome: options.dshHome,
    bundledNodeModulesPath: join(options.runtimeDir, 'node_modules'),
    note: options.note
  })
  await prepareProfileWithLease({
    dshHome: options.dshHome, bundledNodeModulesPath: join(options.runtimeDir, 'node_modules'), note: options.note
  }, 'desktop', () => prepareGenerationsForLaunch(options.dshHome, options.note, 'desktop'))
}
