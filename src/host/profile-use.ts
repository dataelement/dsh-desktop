import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { PROFILE_REPAIR_PENDING_FILENAME, PROFILE_USE_FILENAME } from '../shared/profile-use'

async function assertRepairCompleted(projectDirectory: string): Promise<void> {
  try {
    await lstat(join(projectDirectory, PROFILE_REPAIR_PENDING_FILENAME))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  throw new Error('Profile installer completion is unknown; resolve the pending repair before starting this Profile')
}

/** Hold the Profile lease from the first read until the Host event loop drains. */
export async function withHostProfileUse(projectDirectory: string, start: () => Promise<void>): Promise<void> {
  await withFileLock(join(projectDirectory, PROFILE_USE_FILENAME), async () => {
    // Check under the lease: maintenance can persist this marker before releasing ownership.
    await assertRepairCompleted(projectDirectory)
    let release: () => void = () => {}
    const drained = new Promise<void>(resolve => { release = resolve })
    // A pending Promise and this listener add no handles: an idle Host can still exit.
    process.once('beforeExit', release)
    try {
      await start()
      await drained
    } finally {
      process.removeListener('beforeExit', release)
    }
  }, { waitMs: 0 })
}
