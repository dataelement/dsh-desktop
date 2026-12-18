export interface SuspendedGenerationProjection {
  plugins: string[]
  restore: () => Promise<void>
}

export function suspendGenerationProjectionForPnpm(
  profileDirectory: string
): Promise<SuspendedGenerationProjection>

export function pnpmLaunchArguments(
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
  platform?: NodeJS.Platform
): string[]

export function recordedVirtualStoreDir(raw: string): string | undefined

export function configuredVirtualStoreDir(npmrc: string): string | undefined

export function virtualStoreDirConfig(
  npmrc: string,
  recorded: string | undefined,
  modulesDirectory: string
): string | undefined

export function virtualStoreDirPin(
  recorded: string | undefined,
  modulesDirectory: string
): string | undefined

export function pnpmArgumentsWithVirtualStore(
  args: readonly string[],
  virtualStoreDir: string | undefined
): string[]
