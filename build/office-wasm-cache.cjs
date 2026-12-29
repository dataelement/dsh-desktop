const { createHash, randomUUID } = require('node:crypto')
const { createReadStream, createWriteStream } = require('node:fs')
const { lstat, mkdir, rename, rm } = require('node:fs/promises')
const { homedir } = require('node:os')
const { join, isAbsolute } = require('node:path')
const { pipeline } = require('node:stream/promises')
const { createZstdDecompress } = require('node:zlib')

// These four files are the complete offline Office fallback payload. Keep this
// contract independent from the packaged-file inventory so a missing inventory
// entry cannot make the tests silently stop checking a required asset.
const assets = Object.freeze(['dsoffice.cjs', 'dsoffice.wasm', 'dsoffice.data', 'dsoffice.data.js.metadata'])

async function digest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function verified(file, expected) {
  try {
    return (await lstat(file)).isFile() && await digest(file) === expected
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

async function restore(source, file, expected) {
  if (await verified(file, expected)) return
  // API and CLI may race on first use. Only publish complete, verified bytes.
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await pipeline(createReadStream(source), createZstdDecompress(), createWriteStream(temporary, { flags: 'wx', mode: 0o600 }))
    if (await digest(temporary) !== expected) throw new Error('Office WASM checksum mismatch for ' + source)
    try {
      await rename(temporary, file)
    } catch (error) {
      if (!await verified(file, expected)) throw error
    }
  } finally {
    await rm(temporary, { force: true })
  }
}

async function ensureOfficeWasm(resources, manifest) {
  const local = process.env.LOCALAPPDATA
  const base = local && isAbsolute(local) ? local : join(homedir(), 'AppData', 'Local')
  const hashes = assets.map(name => manifest.files['assets/' + name])
  if (!hashes.every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))) {
    throw new Error('Invalid Office WASM asset hashes')
  }
  const revision = createHash('sha256').update(hashes.join('')).digest('hex').slice(0, 16)
  const root = join(base, 'dsh-desktop', 'office-wasm', manifest.version + '-' + revision)
  await mkdir(join(root, 'assets'), { recursive: true, mode: 0o700 })
  for (const [index, name] of assets.entries()) {
    await restore(join(resources, 'office-wasm', name + '.zst'), join(root, 'assets', name), hashes[index])
  }
  return root
}

module.exports = { assets, digest, ensureOfficeWasm }
