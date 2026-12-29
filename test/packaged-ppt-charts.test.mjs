import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

// Use a fresh Node loader, not Vitest's transformed dynamic import or its cache.
const probe = root => promisify(execFile)(process.execPath, ['-e', `
  const { createRequire } = require('node:module')
  const { verifyECharts } = require('./scripts/verify/verify-packaged-ppt-charts.cjs')
  const root = process.argv[1]
  const core = createRequire(require('node:path').join(root, 'node_modules/dsh-ppt/package.json'))
  verifyECharts(root, core).catch(error => { console.error(error); process.exitCode = 1 })
`, root])

it('renders a bar chart with both entry conditions and the renderer’s five ECharts modules', async () => {
  await probe(await realpath(process.cwd()))
}, 30000)

it('rejects ancestor fallback and uses the nested renderer’s import condition, not the checkout’s', async () => {
  const parent = await realpath(await mkdtemp(path.join(tmpdir(), 'dsh-chart-probe-')))
  const root = path.join(parent, 'app')
  const renderer = path.join(root, 'node_modules/dsh-ppt/node_modules/@aiden0z/pptx-renderer')
  try {
    await mkdir(renderer, { recursive: true })
    await writeFile(path.join(renderer, 'index.js'), '')
    const outside = path.join(parent, 'node_modules/echarts')
    await mkdir(outside, { recursive: true })
    await writeFile(path.join(outside, 'index.js'), 'throw new Error("ancestor executed")')
    await expect(probe(root)).rejects.toThrow(/dependency escaped .*echarts/)

    const nested = path.join(renderer, 'node_modules/echarts')
    await mkdir(nested, { recursive: true })
    await writeFile(path.join(nested, 'package.json'), JSON.stringify({
      exports: { '.': { require: './default.cjs', import: './default.mjs' } }
    }))
    await writeFile(path.join(nested, 'default.cjs'), 'exports.init = () => {}')
    await writeFile(path.join(nested, 'default.mjs'), 'throw new Error("nested import failed")')
    await expect(probe(root)).rejects.toThrow('nested import failed')
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
}, 30000)
