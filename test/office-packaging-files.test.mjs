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
])('keeps Office staging out of the %s ASAR and excludes raw WASM only on Windows', async (_, build) => {
  const root = await mkdtemp(join(tmpdir(), 'office-packaging-'))
  try {
    const config = doMergeConfigs([structuredClone(build)])
    const info = { projectDir: root, config, buildResourcesDir: config.directories.buildResources, debugLogger: { isEnabled: false } }
    const app = join(root, config.directories.output, 'app')
    const cache = join(root, 'build/office-wasm-cache.cjs')
    const python = join(root, '.build/office-runtime/primary-runtime/dependencies/python/DLLs/_asyncio.pyd')
    const main = join(root, 'out/main/index.js')
    for (const file of [cache, python, main]) {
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

      const filter = getNodeModuleFileMatcher(root, app, value => value, options, info).createFilter()
      const includes = file => filter(join(root, 'node_modules/@deepseek-ai/libreoffice-kit-wasm', file), { isDirectory: () => false })
      expect(includes('prebuilds.json')).toBe(true)
      for (const name of assets) expect(includes('assets/' + name)).toBe(platform !== 'win')
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
