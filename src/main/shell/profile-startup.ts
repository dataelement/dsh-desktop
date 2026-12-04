import { prepareProfileWithLease } from '../profile/profile-maintenance'
import { prepareGenerationsForLaunch } from '../profile/generation-launch'

export interface DesktopProfileStartupOptions {
  dshHome: string
  safeMode: boolean
  note: (line: string) => void
}

/** Shared cold-start/retry/restart preparation, called with Host stopped. */
export async function prepareDesktopProfileForHost(options: DesktopProfileStartupOptions): Promise<void> {
  if (options.safeMode) return
  await prepareProfileWithLease(options.dshHome, 'desktop', () => prepareGenerationsForLaunch(options.dshHome, options.note, 'desktop'))
}
