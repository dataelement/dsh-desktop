const { lstat, readFile } = require('node:fs/promises')
const { join, resolve } = require('node:path')
const { assets, digest } = require('../../build/office-wasm-cache.cjs')

const PACKAGE = '@deepseek-ai/libreoffice-kit-wasm'
const ENGINE_FIELDS = ['loader', 'wasm', 'data', 'metadata']

async function verifyOfficeWasmInput(projectDir, platform, arch) {
  if (platform !== 'win32' && platform !== 'linux') return

  const directory = join(projectDir, 'node_modules', PACKAGE)
  let file = join(projectDir, 'package.json')
  try {
    const root = JSON.parse(await readFile(file, 'utf8'))
    const version = root.optionalDependencies?.[PACKAGE]
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
      throw new Error(`Expected an exact optionalDependencies version for ${PACKAGE}`)
    }

    file = join(directory, 'package.json')
    const installed = JSON.parse(await readFile(file, 'utf8'))
    if (installed?.name !== PACKAGE || installed.version !== version) {
      throw new Error(`Expected ${PACKAGE}@${version}, got ${installed?.name}@${installed?.version}`)
    }

    file = join(directory, 'prebuilds.json')
    const manifest = JSON.parse(await readFile(file, 'utf8'))
    if (manifest?.schemaVersion !== 1 || manifest.platform !== 'wasm' || manifest.status !== 'built'
      || manifest.version !== version || manifest.engine?.kind !== 'wasm'
      || manifest.engine.programDirectory !== '/instdir/program') {
      throw new Error(`Expected built WASM manifest v1 for ${version}`)
    }
    for (const [index, name] of assets.entries()) {
      const entry = 'assets/' + name
      const hash = manifest.files?.[entry]
      if (manifest.engine[ENGINE_FIELDS[index]] !== entry || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) {
        throw new Error(`Invalid engine path or SHA-256 for ${entry}`)
      }
    }
    for (const name of assets) {
      const entry = 'assets/' + name
      file = join(directory, entry)
      if (!(await lstat(file)).isFile()) throw new Error('Expected a regular file')
      if (await digest(file) !== manifest.files[entry]) throw new Error('SHA-256 mismatch')
    }
  } catch (cause) {
    throw new Error(`Office WASM input ${platform}-${arch} at ${file}: ${cause.message}`, { cause })
  }
}

module.exports = { verifyOfficeWasmInput }

if (require.main === module) {
  verifyOfficeWasmInput(resolve(__dirname, '../..'), process.platform, process.arch).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
