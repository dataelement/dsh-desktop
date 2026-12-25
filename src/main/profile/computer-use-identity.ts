/** Safe Mode and startup recovery address the built-in switch by this package. */
export const COMPUTER_USE_SWITCH = '@deepseek-ai/dsh-cua'

/**
 * Packages mounted while the built-in switch is on, including the runtime
 * group. Host failures can name the group together with one of its children.
 */
const COMPUTER_USE_PACKAGES = [
  '@deepseek-ai/dsh-computer-use',
  '@deepseek-ai/dsh-cua-macos',
  '@deepseek-ai/dsh-cua-windows',
  '@deepseek-ai/dsh-frame-forwarding',
  '@deepseek-ai/dsh-app-cast',
  '@deepseek-ai/dsh-cua-animations',
  '@deepseek-ai/dsh-cua/runtime-group'
] as const

export const COMPUTER_USE_PACKAGE_NAMES: ReadonlySet<string> = new Set(COMPUTER_USE_PACKAGES)

/**
 * True when a loader or prepare failure names a package the built-in switch
 * mounts. A package path elsewhere in the diagnostic does not count.
 */
export function computerUseFailureNamed(message: string, diagnostic = ''): boolean {
  const text = `${message}\n${diagnostic}`
  const patterns = [
    /failed to (?:apply|import|activate) loader entry \S+ \(([^)]+)\)/giu,
    /failed to prepare profile bundle (\S+)/giu
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const name = match[1]?.trim()
      if (name !== undefined && COMPUTER_USE_PACKAGE_NAMES.has(name)) return true
    }
  }
  return false
}
