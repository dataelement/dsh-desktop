/**
 * Host failures and web boot failures share one recovery page per window.
 * While a page is open, a later failure reports itself as handled instead of
 * starting a second round on the same window.
 */
export function createStartupRecoveryGate<Args extends unknown[]>(
  present: (...args: Args) => Promise<boolean>
): (...args: Args) => Promise<boolean> {
  let open = false
  return async (...args: Args) => {
    if (open) return true
    open = true
    try {
      const presented = await present(...args)
      if (!presented) open = false
      return presented
    } catch (error: unknown) {
      open = false
      throw error
    }
  }
}

/**
 * A web boot failure falls back to the fatal dialog whenever the recovery page
 * is unavailable, including when opening it throws; the user is never left on
 * a broken window without either surface.
 */
export async function presentWebBootFailure(options: {
  safeMode: boolean
  presentRecovery: () => Promise<boolean>
  reportFatal: () => Promise<void>
}): Promise<void> {
  if (!options.safeMode) {
    try {
      if (await options.presentRecovery()) return
    } catch (error: unknown) {
      console.error('dsh desktop: startup recovery page failed for a web boot failure', error)
    }
  }
  await options.reportFatal()
}
