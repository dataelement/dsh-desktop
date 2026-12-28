import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { doMergeConfigs } = require('app-builder-lib/out/util/config/config')
const { getMainFileMatchers, getNodeModuleFileMatcher } = require('app-builder-lib/out/fileMatcher')
const { computeFileSets } = require('app-builder-lib/out/util/appFileCopier')
const { assets } = require('../build/office-wasm-cache.cjs')

it.each([
  ['release', require('../package.json').build],
  ['development', require('../electron-builder.dev.cjs')]
])('applies target Office and debug map rules in the %s ASAR', async (_, build) => {
  const root = await mkdtemp(join(tmpdir(), 'office-packaging-'))
  try {
    const config = doMergeConfigs([structuredClone(build)])
    const info = { projectDir: root, config, buildResourcesDir: config.directories.buildResources, debugLogger: { isEnabled: false } }
    const app = join(root, config.directories.output, 'app')
    const cache = join(root, 'build/office-wasm-cache.cjs')
    const python = join(root, '.build/office-runtime/primary-runtime/dependencies/python/DLLs/_asyncio.pyd')
    const main = join(root, 'out/main/index.js')
    const ppt = ['dsh-ppt', 'dsh-ppt-composer'].map(name => join(root, '.build/ppt-runtime/packages', name, 'lib/client.js'))
    for (const file of [cache, python, main, ...ppt, ...ppt.map(file => file + '.map')]) {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, 'fixture')
    }

    // Exercise the pinned builder's normalization and directory walk, including implicit **/* patterns.
    for (const platform of ['win', 'mac', 'linux']) {
      const options = config[platform]
      const matchers = getMainFileMatchers(root, app, value => value, options, { info }, dirname(app), false)
      const sets = await computeFileSets(matchers, null, { info }, false)
      const files = sets.flatMap(set => set.files)
      expect(files).not.toContain(python)
      expect(files.filter(file => file === main)).toHaveLength(1)
      expect(files.includes(cache)).toBe(platform === 'win')
      for (const file of ppt) {
        expect(files).toContain(file)
        expect(files).not.toContain(file + '.map')
      }

      const filter = getNodeModuleFileMatcher(root, app, value => value, options, info).createFilter()
      for (const prefix of ['node_modules', 'node_modules/a/node_modules']) {
        const includes = file => filter(join(root, prefix, file), { isDirectory: () => false })
        expect(includes('plugin/lib/index.js.map')).toBe(false)
        expect(includes('plugin/data.map')).toBe(true)
        expect(includes('plugin/lib/index.js')).toBe(true)
        const wasm = '@deepseek-ai/libreoffice-kit-wasm/'
        expect(includes(wasm + 'prebuilds.json')).toBe(platform !== 'mac')
        expect(includes(wasm + 'package.json')).toBe(platform !== 'mac')
        for (const name of assets) expect(includes(wasm + 'assets/' + name)).toBe(platform === 'linux')
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
