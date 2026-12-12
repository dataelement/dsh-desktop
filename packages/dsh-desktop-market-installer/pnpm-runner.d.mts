export interface RestoreGenerationProjectionOptions {
  readonly retireInstalled?: boolean
}

export interface SuspendedGenerationProjection {
  plugins: string[]
  restore: (options?: RestoreGenerationProjectionOptions) => Promise<string[] | void>
}

export function suspendGenerationProjectionForPnpm(
  profileDirectory: string
): Promise<SuspendedGenerationProjection>

export function pnpmLaunchArguments(
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
  platform?: NodeJS.Platform
): string[]
