import { lstat, readdir, rm, stat } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Remove macOS Finder metadata from a Windows unpacked application tree.
 * The Windows package is produced on a different host, but generated assets
 * and restored build caches can still carry .DS_Store files into the payload.
 * Keep this deliberately narrow so build and signing caches remain untouched.
 */
export async function cleanWindowsMetadata(root) {
  const directory = resolve(root)
  if (!(await stat(directory)).isDirectory()) throw new Error(`Not a directory: ${directory}`)
  const removed = []

  async function visit(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      const info = await lstat(path)
      if (info.isSymbolicLink()) throw new Error(`Linked path in Windows package: ${path}`)
      if (info.isDirectory()) {
        await visit(path)
      } else if (info.isFile() && entry.name === '.DS_Store') {
        await rm(path, { force: true })
        removed.push(path)
      }
    }
  }

  await visit(directory)
  return removed
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const root = process.argv[2]
  if (!root || process.argv.length > 3) {
    console.error('Usage: node scripts/release/clean-windows-metadata.mjs <win-unpacked-directory>')
    process.exitCode = 1
  } else {
    cleanWindowsMetadata(root)
      .then(removed => {
        console.log(`[windows-metadata] Removed ${removed.length} .DS_Store file(s) from ${resolve(root)}`)
        removed.forEach(path => console.log(`[windows-metadata] ${path}`))
      })
      .catch(error => {
        console.error(`[windows-metadata] Fatal: ${error.message}`)
        process.exitCode = 1
      })
  }
}
