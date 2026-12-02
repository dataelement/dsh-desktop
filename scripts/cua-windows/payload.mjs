import { copyFile, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { source, safeRelative, sha256 } from './source.mjs'

export const receiptName = 'desktop-cua-build.json'
const required = ['dsh-cua-windows.exe', 'dsh-cua-windows.dll', 'dsh-cua-windows.deps.json',
  'dsh-cua-windows.runtimeconfig.json', 'coreclr.dll', 'hostfxr.dll', 'hostpolicy.dll', 'LICENSE.deepseek.txt']

export async function regularFiles(directory, prefix = '') {
  const stat = await lstat(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Native payload directory is not a real directory')
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = safeRelative(prefix + entry.name)
    const full = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await regularFiles(full, name + '/'))
    else if (entry.isFile()) files.push({ name, full })
    else throw new Error('Native payload links or special files are forbidden: ' + name)
  }
  const names = files.map(file => file.name.toLowerCase())
  if (new Set(names).size !== names.length) throw new Error('Duplicate native payload path')
  return files.sort((a, b) => a.name.localeCompare(b.name, 'en'))
}

function identity(spec) {
  return { schemaVersion: 1, sourceCommit: spec.sourceCommit, npmVersion: spec.npmVersion,
    archiveSha256: spec.archiveSha256, sdkVersion: spec.sdkVersion, architecture: spec.architecture }
}

async function hashes(directory) {
  return Object.fromEntries(await Promise.all((await regularFiles(directory)).filter(file => file.name !== receiptName)
    .map(async file => [file.name, sha256(await readFile(file.full))])))
}

export async function verifyPayload(directory, spec = source) {
  const files = await hashes(directory)
  const receipt = JSON.parse(await readFile(join(directory, receiptName), 'utf8'))
  for (const [key, value] of Object.entries(identity(spec))) {
    if (receipt[key] !== value) throw new Error('CUA receipt identity mismatch: ' + key)
  }
  for (const name of required) if (!files[name]) throw new Error('Missing self-contained CUA payload: ' + name)
  if (!receipt.files || JSON.stringify(files) !== JSON.stringify(receipt.files)) throw new Error('CUA payload hash inventory mismatch')
  return receipt
}

export async function existingPayload(target, spec = source) {
  try { await lstat(target) } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  return verifyPayload(target, spec)
}

// Build/copy/verify in a sibling first; only the final rename makes it visible.
// Existing directories, including invalid receipts, are never overwritten.
export async function installPayload(published, target, license, spec = source) {
  const existing = await existingPayload(target, spec)
  if (existing) return existing
  const staging = target + '.staging-' + process.pid
  await mkdir(staging)
  try {
    for (const file of await regularFiles(published)) {
      if (file.name === receiptName || file.name === 'LICENSE.deepseek.txt') throw new Error('Reserved CUA payload file: ' + file.name)
      const destination = join(staging, file.name)
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(file.full, destination)
    }
    await copyFile(license, join(staging, 'LICENSE.deepseek.txt'))
    const receipt = { ...identity(spec), files: await hashes(staging) }
    await writeFile(join(staging, receiptName), JSON.stringify(receipt, null, 2) + '\n')
    await verifyPayload(staging, spec)
    await rename(staging, target)
    return receipt
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
