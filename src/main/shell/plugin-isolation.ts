import { readFile } from 'node:fs/promises'
import { isMap, isSeq, parseDocument } from 'yaml'
import { isThirdPartyPackageName, profileCordisPatchPath, profilePackageJsonPath } from '../recovery/plugin-recovery'

/** Only the Profile's explicit bare-name inserts are eligible. These rows
 * confer no bundle ownership or permission to edit the user's patch. */
export async function handwrittenIsolationRows(home: string, profile: string) {
  const rows = new Map<string, Set<string>>()
  try {
    const patch = parseDocument(await readFile(profileCordisPatchPath(home, profile), 'utf8'))
    if (patch.errors.length || !isSeq(patch.contents)) return rows
    const manifest: unknown = JSON.parse(await readFile(profilePackageJsonPath(home, profile), 'utf8'))
    if (!manifest || typeof manifest !== 'object' || !('dependencies' in manifest)) return rows
    const deps = manifest.dependencies
    if (!deps || typeof deps !== 'object' || Array.isArray(deps)) return rows
    const visit = (entries: unknown) => {
      if (!isSeq(entries)) return
      for (const entry of entries.items) {
        if (!isMap(entry) || entry.get('disabled') === true) continue
        if (entry.get('group') === true) {
          visit(entry.get('config'))
          continue
        }
        const name = entry.get('name'), id = entry.get('id')
        if (typeof name !== 'string' || !isThirdPartyPackageName(name) || !Object.hasOwn(deps, name)
          || typeof id !== 'string' || !id) continue
        const ids = rows.get(name) ?? new Set<string>()
        ids.add(id)
        rows.set(name, ids)
      }
    }
    for (const item of patch.contents.items) if (isMap(item)) visit(item.get('insert'))
  } catch (error) {
    // Leave malformed Profile diagnostics to Host. Never log YAML or JSON contents.
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      console.warn('Desktop: could not verify hand-written plugin rows', error instanceof Error ? error.name : 'unknown')
    }
    rows.clear()
  }
  return rows
}
