import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import * as tar from 'tar'

export const source = JSON.parse(await readFile(new URL('./source.json', import.meta.url), 'utf8'))
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

export function safeRelative(name) {
  if (typeof name !== 'string' || !name || name.includes('\\') || name.includes(':') || name.startsWith('/') ||
      name.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$|[<>"|?*\u0000-\u001f]/u.test(part) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(part))) {
    throw new Error('Unsafe native payload path: ' + name)
  }
  return name
}

// Inspect before extraction; unrelated repository files are never written.
export async function extractSource(archive, destination, spec = source) {
  const bytes = await readFile(archive)
  if (sha256(bytes) !== spec.archiveSha256) throw new Error('CUA source archive SHA256 mismatch')
  const selected = new Set()
  const seen = new Set()
  let expandedBytes = 0
  const prefix = spec.archiveRoot + '/'
  const allowed = name => name === 'LICENSE' || name === spec.packagePath + '/package.json' ||
    name === spec.packagePath + '/src/native-build.ts' || name.startsWith(spec.packagePath + '/native/')
  let validationError
  await tar.t({ file: archive, preservePaths: true, strict: true, onReadEntry(entry) {
    if (validationError || !entry.path.startsWith(prefix)) return
    try {
      const relative = entry.path.slice(prefix.length).replace(/\/$/u, '')
      if (!allowed(relative)) return
      safeRelative(relative)
      if (!['File', 'Directory'].includes(entry.type)) throw new Error('CUA source links or special files are forbidden: ' + relative)
      if (seen.has(relative.toLowerCase())) throw new Error('Duplicate CUA source path: ' + relative)
      seen.add(relative.toLowerCase())
      expandedBytes += entry.size
      if (expandedBytes > 32 * 1024 * 1024) throw new Error('CUA source exceeds extraction limit')
      selected.add(entry.path)
    } catch (error) { validationError = error }
  } })
  if (validationError) throw validationError
  if (!selected.has(prefix + 'LICENSE') || !selected.has(prefix + spec.packagePath + '/native/entry/CuaWindows.csproj')) {
    throw new Error('CUA source archive is incomplete')
  }
  await mkdir(destination)
  await tar.x({ file: archive, cwd: destination, strip: 1, strict: true, filter: name => selected.has(name) })
  const manifest = JSON.parse(await readFile(join(destination, spec.packagePath, 'package.json'), 'utf8'))
  if (manifest.name !== spec.packageName || manifest.version !== spec.npmVersion || manifest.license !== 'MIT') {
    throw new Error('CUA source package identity mismatch')
  }
  return join(destination, spec.packagePath)
}
