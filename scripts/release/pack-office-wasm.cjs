const { createReadStream, createWriteStream, existsSync } = require('node:fs')
const { mkdir, readFile } = require('node:fs/promises')
const { join } = require('node:path')
const { pipeline } = require('node:stream/promises')
const { constants, createZstdCompress } = require('node:zlib')
const { assets, digest } = require('../../build/office-wasm-cache.cjs')

async function packOfficeWasm(project, resources) {
  const relative = 'node_modules/@deepseek-ai/libreoffice-kit-wasm'
  const installed = join(resources, 'app.asar.unpacked', relative)
  const manifest = JSON.parse(await readFile(join(installed, 'prebuilds.json'), 'utf8'))
  const output = join(resources, 'office-wasm')
  await mkdir(output, { recursive: true })
  for (const name of assets) {
    const entry = 'assets/' + name
    const source = join(project, relative, entry)
    if (existsSync(join(installed, entry))) throw new Error('Duplicate uncompressed Office WASM asset: ' + entry)
    if (await digest(source) !== manifest.files[entry]) throw new Error('Office WASM source checksum mismatch: ' + entry)
    await pipeline(createReadStream(source), createZstdCompress({
      params: { [constants.ZSTD_c_compressionLevel]: 15 }
    }), createWriteStream(join(output, name + '.zst')))
  }
}

module.exports = { packOfficeWasm }
