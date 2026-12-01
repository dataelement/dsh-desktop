import { join } from 'node:path'
import { inspectProfiles, repairProfilesIncrementally, type ProfileInspection, type ProfileMaintenanceResult } from '../profile/profile-maintenance'
import { installProfileDependenciesWithDsh, type PackageCommandRuntime } from '../profile/profile-plugin-command'
import { projectGenerations } from 'dsh-desktop-market-installer/generations/projection'
import { installedDshEntryPath } from './upstream-api'

export interface ShellProfileMaintenanceOptions {
  dshHome: string
  runtimeDir: string
  activeProfiles: () => readonly string[]
  packageRuntime: () => PackageCommandRuntime
  note: (line: string) => void
}
/** Safe Mode keeps its own Host running; only idle normal Profiles are eligible. */
export class ShellProfileMaintenance {
  private pending: Promise<ProfileMaintenanceResult[]> | undefined
  constructor(private readonly options: ShellProfileMaintenanceOptions) {}
  inspect(): Promise<ProfileInspection[]> {
    return inspectProfiles({ ...this.options, bundledNodeModulesPath: join(this.options.runtimeDir, 'node_modules'), activeProfiles: this.options.activeProfiles() })
  }
  repair(selection: readonly string[] | 'all'): Promise<ProfileMaintenanceResult[]> {
    if (this.pending !== undefined) return Promise.reject(new Error('Profile maintenance is already running'))
    // Resolve installation prerequisites before the service persists an in-flight marker.
    let runtime: PackageCommandRuntime
    let entry: string
    try { runtime = this.options.packageRuntime(); entry = installedDshEntryPath(this.options.runtimeDir) } catch (error) { return Promise.reject(error) }
    const promise = repairProfilesIncrementally({
      ...this.options, selection,
      activeProfiles: this.options.activeProfiles(),
      bundledNodeModulesPath: join(this.options.runtimeDir, 'node_modules'),
      install: profile => installProfileDependenciesWithDsh({
        ...runtime, dshHome: this.options.dshHome, profile, dshEntryPath: entry
      }),
      project: async profile => { await projectGenerations(this.options.dshHome, profile) }
    }).finally(() => { if (this.pending === promise) this.pending = undefined })
    this.pending = promise
    return promise
  }
}
