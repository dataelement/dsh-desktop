/** Real Chromium HTTP through the production executor, with no installed application Profile. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app } from 'electron'
import { CancellationToken } from 'builder-util-runtime'
import { UpdateHttpExecutor } from '../../src/main/update/http-executor'

const root = process.env.DSH_UPDATE_TEST_ROOT
assert.ok(root)
app.setPath('userData', join(root, 'runtime', 'electron'))
const report = { passed: false, cases: [], electron: process.versions.electron, platform: process.platform }
const body = Buffer.alloc(64 * 1024, 47)
const timers = new Set()
const requests = []
const server = createServer((req, res) => {
  requests.push(req.url)
  if (req.url === '/headers-stall') return
  if (req.url === '/redirect') { res.writeHead(302, { Location: '/ok' }).end(); return }
  res.writeHead(200, { 'Content-Length': body.length })
  res.flushHeaders()
  if (req.url === '/body-stall' || req.url === '/cancel') return
  if (req.url === '/reset') { res.write(body.subarray(0, 4)); res.destroy(); return }
  if (req.url !== '/slow') { res.end(body); return }
  let offset = 0
  const timer = setInterval(() => {
    res.write(body.subarray(offset, offset + 8192))
    offset += 8192
    if (offset >= body.length) { clearInterval(timer); timers.delete(timer); res.end() }
  }, 300)
  timers.add(timer)
  res.once('close', () => { clearInterval(timer); timers.delete(timer) })
})
async function main() {
  await app.whenReady()
  await mkdir(join(root, 'runtime', 'downloads'), { recursive: true })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const executor = new UpdateHttpExecutor(1000)
  const records = []
  const create = executor.createRequest.bind(executor)
  executor.createRequest = (...args) => {
    const request = create(...args)
    const record = { request, response: undefined, aborted: false, closes: 0 }
    records.push(record)
    request.once('response', response => { record.response = response })
    request.on('abort', () => { record.aborted = true })
    request.on('close', () => { record.closes++ })
    return request
  }
  const download = (path, token = new CancellationToken()) => executor.download(new URL(origin + path),
    join(root, 'runtime', 'downloads', path.slice(1)), { cancellationToken: token,
      sha512: createHash('sha512').update(body).digest('base64') })
  try {
    for (const path of ['/headers-stall', '/body-stall']) {
      const start = Date.now()
      await assert.rejects(download(path), { code: 'ETIMEDOUT' })
      assert.ok(Date.now() - start >= 900 && Date.now() - start < 5000)
      assert.ok(records.at(-1).aborted)
      report.cases.push(path.slice(1) + '-timeout-aborts')
    }
    const start = Date.now()
    await download('/slow')
    assert.ok(Date.now() - start > 2000, 'Progress must outlive two idle intervals')
    assert.deepEqual(await readFile(join(root, 'runtime', 'downloads', 'slow')), body)
    report.cases.push('progressing-download-exceeds-total-idle-budget')
    await download('/redirect')
    report.cases.push('redirect-preserves-download')
    const token = new CancellationToken()
    const cancelling = download('/cancel', token)
    setTimeout(() => token.cancel(), 100)
    await assert.rejects(cancelling, /cancel/i)
    await assert.rejects(download('/reset'))
    // Let an obsolete timer fire if cancellation/end/error failed to clear it.
    await delay(100) // Chromium dispatches abort asynchronously after promise rejection.
    const aborted = records.filter(r => r.aborted).length
    await delay(1200)
    assert.equal(records.filter(r => r.aborted).length, aborted)
    for (const { request, response } of records) {
      assert.equal(request.listeners('response').some(fn => fn.name === 'onResponse'), false)
      assert.equal(request.listenerCount('error'), 0)
      if (response) assert.equal(response.listeners('data').some(fn => fn.name === 'refresh'), false)
    }
    report.cases.push('cancel-error-end-clean-up-idle-timers')
    report.requestCloses = records.map(r => r.closes)
    report.passed = true
  } finally {
    for (const timer of timers) clearInterval(timer)
    const closed = new Promise(resolve => server.close(resolve))
    server.closeAllConnections()
    await closed
    report.requests = requests
    await writeFile(join(root, 'result.json'), JSON.stringify(report, null, 2) + '\n')
  }
}
main().then(() => app.exit(0), async error => {
  console.error(error)
  await writeFile(join(root, 'failure.txt'), String(error.stack ?? error))
  app.exit(1)
})
