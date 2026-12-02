import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { app, BrowserWindow, net, protocol } from 'electron'
import { forwardWebRequest } from '../../src/main/shell/window/web-document'

const root = process.env.DSH_WEB_MEDIA_FIXTURE_ROOT
if (root === undefined) throw new Error('Web media fixture root is required')
app.setName('DSH Web Media Smoke')
for (const name of ['userData', 'logs', 'crashDumps'] as const) {
  const directory = join(root, name)
  mkdirSync(directory, { recursive: true })
  app.setPath(name, directory)
}
app.on('window-all-closed', () => undefined)
protocol.registerSchemesAsPrivileged([{
  scheme: 'dsh-app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
}])

// One minute of mono PCM avoids codec downloads and external media assets.
const sampleRate = 8_000
const dataLength = 60 * sampleRate * 2
const firstChunkLength = 256 * 1_024
const seekTime = 40
const wave = Buffer.alloc(44 + dataLength)
wave.write('RIFF', 0)
wave.writeUInt32LE(wave.length - 8, 4)
wave.write('WAVEfmt ', 8)
wave.writeUInt32LE(16, 16)
wave.writeUInt16LE(1, 20)
wave.writeUInt16LE(1, 22)
wave.writeUInt32LE(sampleRate, 24)
wave.writeUInt32LE(sampleRate * 2, 28)
wave.writeUInt16LE(2, 32)
wave.writeUInt16LE(16, 34)
wave.write('data', 36)
wave.writeUInt32LE(dataLength, 40)
const text = 'compressed content through the desktop protocol\n'.repeat(100)
const gzip = gzipSync(text)
const ranges: number[] = []
const server = createServer((request, response) => {
  if (request.url === '/gzip') {
    response.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip', 'content-length': gzip.length })
    response.end(gzip)
    return
  }
  if (request.url !== '/media.wav') {
    response.writeHead(200, { 'content-type': 'text/html' })
    response.end('<!doctype html><title>Media fixture</title>')
    return
  }
  const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
  const start = range === undefined || range === null ? 0 : Number(range[1])
  const end = range?.[2] ? Math.min(Number(range[2]), wave.length - 1) : wave.length - 1
  ranges.push(start)
  console.log('MEDIA HTTP', JSON.stringify({ range: request.headers.range, start, end,
    bytes: start === 0 && end >= firstChunkLength ? firstChunkLength : end - start + 1 }))
  response.writeHead(range ? 206 : 200, {
    'content-type': 'audio/wav',
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    'content-length': end - start + 1,
    ...(range ? { 'content-range': `bytes ${start}-${end}/${wave.length}` } : {})
  })
  if (start === 0 && end >= firstChunkLength) {
    // Leave enough data for demuxer probing, then pause at about 16s. Seeking to 40s is
    // beyond Chromium's five 32 KiB look-ahead blocks, so it must request another range;
    // it cannot pass by downloading the entire file first.
    response.write(wave.subarray(0, firstChunkLength))
  } else {
    response.end(wave.subarray(start, end + 1))
  }
})
const watchdog = setTimeout(() => { console.error('Web media fixture timed out'); app.exit(2) }, 45_000)

async function run(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  assert.ok(address !== null && typeof address !== 'string')
  const host = `http://127.0.0.1:${address.port}`
  protocol.handle('dsh-app', request => forwardWebRequest(request, host, 'dsh=fixture'))
  const window = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } })
  for (const [transport, url] of [['http-control', `${host}/`], ['media-seek', 'dsh-app://app/']] as const) {
    await window.loadURL(url)
    ranges.length = 0
    console.log('MEDIA TRANSPORT', transport)
    const loaded: { duration: number; bufferedEnd: number; seekableEnd: number } =
      await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const audio = document.createElement('audio')
      audio.preload = 'auto'
      audio.muted = true
      const events = []
      for (const name of ['loadstart', 'loadedmetadata', 'loadeddata', 'progress', 'stalled', 'seeking', 'seeked']) {
        audio.addEventListener(name, () => events.push(name))
      }
      const timer = setTimeout(() => reject(new Error('Media did not load: ' + JSON.stringify({
        readyState: audio.readyState, duration: audio.duration, seekable: audio.seekable.length,
        buffered: audio.buffered.length, currentTime: audio.currentTime, events,
        networkState: audio.networkState, src: audio.currentSrc, visibility: document.visibilityState
      }))), 15000)
      audio.onerror = () => { clearTimeout(timer); reject(new Error('Media error ' + audio.error?.code)) }
      audio.addEventListener('loadeddata', () => {
        const bufferedEnd = audio.buffered.length ? audio.buffered.end(audio.buffered.length - 1) : 0
        const seekableEnd = audio.seekable.length ? audio.seekable.end(audio.seekable.length - 1) : 0
        clearTimeout(timer)
        resolve({ duration: audio.duration, bufferedEnd, seekableEnd })
      }, { once: true })
      document.body.append(audio)
      audio.src = '/media.wav'
    })`)
    const beforeSeek = ranges.length
    const currentTime: number = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const audio = document.querySelector('audio')
      const timer = setTimeout(() => reject(new Error('Media did not seek: ' + JSON.stringify({
        readyState: audio.readyState, duration: audio.duration, seekable: audio.seekable.length,
        currentTime: audio.currentTime
      }))), 15000)
      audio.addEventListener('seeked', () => { clearTimeout(timer); resolve(audio.currentTime) }, { once: true })
      audio.currentTime = ${seekTime}
    })`)
    const media = { ...loaded, currentTime }
    assert.equal(media.duration, 60)
    assert.ok(media.bufferedEnd < seekTime, JSON.stringify(media))
    assert.ok(media.seekableEnd >= seekTime, JSON.stringify(media))
    assert.ok(Math.abs(media.currentTime - seekTime) < 0.1, JSON.stringify(media))
    assert.ok(ranges.slice(beforeSeek).some(start => start >= firstChunkLength), JSON.stringify({ beforeSeek, ranges }))
    console.log('PASS', transport, JSON.stringify({ ...media, beforeSeek, ranges }))
  }
  const decoded: { body: string; length: string | null; encoding: string | null } = await window.webContents.executeJavaScript(`
    fetch('/gzip').then(async response => ({ body: await response.text(),
      length: response.headers.get('content-length'), encoding: response.headers.get('content-encoding') }))
  `)
  assert.equal(decoded.body, text)
  assert.equal(decoded.length, null)
  assert.equal(decoded.encoding, null)
  // Record Chromium's network fetch too; the production proxy uses Node's global fetch.
  const chromiumResponse = await net.fetch(`${host}/gzip`)
  assert.equal(await chromiumResponse.text(), text)
  console.log('PASS decoded-gzip', JSON.stringify({
    node: process.versions.node, electron: process.versions.electron,
    encodedLength: gzip.length, decodedLength: Buffer.byteLength(text),
    netFetchLength: chromiumResponse.headers.get('content-length'),
    netFetchEncoding: chromiumResponse.headers.get('content-encoding')
  }))
  window.destroy()
}

app.whenReady().then(run).then(() => {
  clearTimeout(watchdog)
  server.closeAllConnections()
  server.close()
  app.exit(0)
}).catch(error => {
  console.error(error)
  server.closeAllConnections()
  server.close()
  app.exit(1)
})
