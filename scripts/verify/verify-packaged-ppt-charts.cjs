const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { createRequire, registerHooks } = require('node:module')
const os = require('node:os')
const path = require('node:path')
const { fileURLToPath, pathToFileURL } = require('node:url')

// Packaging outputs can be below the checkout. Node's ancestor search must not
// turn a missing packaged renderer, ECharts or transitive dependency into a pass.
function guardPackageImports(appRoot, coreRequire) {
  const probe = pathToFileURL(__filename).href
  let renderer
  return registerHooks({
    resolve(name, context, nextResolve) {
      // Dynamic import uses import conditions, unlike createRequire.resolve().
      const parentURL = coreRequire && context.parentURL === probe && /^echarts(?:\/|$)/.test(name)
        ? (renderer ??= pathToFileURL(coreRequire.resolve('@aiden0z/pptx-renderer')).href) : context.parentURL
      const result = nextResolve(name, { ...context, parentURL })
      if (result.url.startsWith('file:')) {
        const relative = path.relative(appRoot, fileURLToPath(result.url))
        if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
          throw new Error(`Packaged PPT dependency escaped ${appRoot}: ${name} from ${parentURL} resolved to ${result.url}`)
        }
      }
      return result
    }
  })
}

async function verifyECharts(appRoot, coreRequire) {
  const hook = guardPackageImports(appRoot, coreRequire)
  try {
    const rendererRequire = createRequire(coreRequire.resolve('@aiden0z/pptx-renderer'))
    const cjs = rendererRequire('echarts')
    const esm = await import('echarts')
    assert.equal(typeof cjs.init, 'function')
    assert.equal(typeof esm.init, 'function')
    assert.equal(cjs.version, esm.version)
    const core = await import('echarts/core')
    const { BarChart } = await import('echarts/charts')
    const { GridComponent } = await import('echarts/components')
    const { LabelLayout } = await import('echarts/features')
    const { SVGRenderer } = await import('echarts/renderers')
    core.use([BarChart, GridComponent, LabelLayout, SVGRenderer])
    const chart = core.init(null, null, { ssr: true, renderer: 'svg', width: 480, height: 300 })
    try {
      chart.setOption({
        animation: false, xAxis: { type: 'category', data: ['A', 'B'] }, yAxis: {},
        series: [{ type: 'bar', data: [3, 7], itemStyle: { color: '#2596be' } }]
      })
      assert.match(chart.renderToSVGString(), /fill="#2596be"/i, 'Missing rendered bars')
    } finally {
      chart.dispose()
    }
  } finally {
    hook.deregister()
  }
}

const samples = [
  { type: 'bar', name: 'Units', values: [11, 27, 34] },
  { type: 'line', name: 'Margin', values: [17, 33, 21] },
  { type: 'pie', name: 'Share', values: [23, 32, 45] }
]
const labels = ['Q1', 'Q2', 'Q3']

async function roundTrip(core, temporary) {
  const coreRequire = createRequire(path.join(core, 'package.json'))
  const Pptx = coreRequire('pptxgenjs')
  const yaml = coreRequire('js-yaml')
  const sharp = coreRequire('sharp')
  const load = name => import(pathToFileURL(path.join(core, 'lib', name)).href)
  const { convertPptxToPptd } = await load('pptx-converter.js')
  const { parsePptdProject, renderPptdProject } = await load('pptd.js')
  const { renderOfficeTemplatePreview } = await load('office-template-preview.js')
  const deck = new Pptx()
  for (const { type, name, values } of samples) {
    deck.addSlide().addChart(type, [{ name, labels, values }], { x: 1, y: 1, w: 8, h: 3, barDir: 'col' })
  }

  async function reopen(bytes, filename) {
    const { source, diagnostics } = await convertPptxToPptd(Buffer.from(bytes), filename)
    assert.deepEqual(diagnostics.filter(item => item.level === 'unsupported'), [])
    assert.equal(source.pages.size, samples.length)
    const pages = [...source.pages.values()]
    for (const [index, { type, name, values }] of samples.entries()) {
      const charts = yaml.load(pages[index]).elements.filter(element => element.elementType === 'chart')
      const stage = `${filename} slide ${index + 1} (${type})`
      assert.equal(charts.length, 1, stage)
      const [chart] = charts
      const encode = type === 'pie' ? { category: 'category', value: 'series_1' } : { x: 'category', y: 'series_1' }
      assert.deepEqual(chart.series.map(({ type, name, encode }) => ({ type, name, encode })), [{ type, name, encode }], stage)
      assert.deepEqual(chart.data.rows, labels.map((label, i) => [label, values[i]]), stage)
    }
    return parsePptdProject(source)
  }

  const project = await reopen(await deck.write({ outputType: 'nodebuffer' }), 'input.pptx')
  const preview = await renderOfficeTemplatePreview(project, temporary, 960, samples.length)
  assert.equal(preview.engine, 'libreoffice-pdfium')
  for (const [index, { type }] of samples.entries()) {
    const png = sharp(path.join(temporary, 'preview', 'pages', `page-${index + 1}.png`))
    const { width, height } = await png.metadata()
    assert(width >= 800 && height >= 400, `Incomplete ${type} preview`)
    const { channels } = await png.stats()
    assert(channels.some(channel => channel.stdev > 1), `Blank ${type} preview`)
  }
  await reopen((await renderPptdProject(project)).bytes, 'exported.pptx')
}

// Separate cold process, not part of the 120s afterPack budget:
// ELECTRON_RUN_AS_NODE=1 <packaged-helper> verify-packaged-ppt-charts.cjs <resources>/app.asar
async function main(appRoot) {
  assert(process.versions.electron && appRoot, 'Run with packaged Electron and pass the app.asar path')
  const root = await fs.realpath(appRoot)
  const resources = path.dirname(root)
  process.env.DSH_DESKTOP_OFFICE_RESOURCES = path.join(resources, 'office-runtime')
  const { registerOfficeEngineResolution } = await import(pathToFileURL(path.join(resources, 'office-engine-resolution.mjs')).href)
  registerOfficeEngineResolution(path.join(root, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ppt-charts-'))
  const hook = guardPackageImports(resources)
  try {
    await roundTrip(path.join(root, 'node_modules', 'dsh-ppt'), temporary)
    console.log('Packaged PPT bar, line and pie import, Office preview, export and reopen passed')
  } finally {
    hook.deregister()
    await fs.rm(temporary, { recursive: true, force: true })
  }
}

module.exports = { verifyECharts, roundTrip }

if (require.main === module) {
  main(process.argv[2]).catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
