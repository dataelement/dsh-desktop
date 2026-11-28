import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { forwardWebRequest } from '../../src/main/shell/window/web-document'

const body = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz'.repeat(20))
const compressed = gzipSync(body)
let host: string
let finishStream: (() => void) | undefined
const requests: Array<{ method: string | undefined; range: string | undefined; cookie: string | undefined }> = []
const server = createServer((request, response) => {
  requests.push({ method: request.method, range: request.headers.range, cookie: request.headers.cookie })
  response.setHeader('set-cookie', 'dsh=upstream-only')
  response.setHeader('accept-ranges', 'bytes')
  if (request.url === '/stream') {
    response.write(body.subarray(0, 10))
    finishStream = () => response.end(body.subarray(10))
    return
  }
  const encoded = request.url?.startsWith('/gzip')
  const data = encoded ? compressed : body
  const range = request.headers.range
  const start = range === undefined ? 0 : 10
  const end = range === undefined ? data.length - 1 : 19
  // A compressed 206 contains a complete encoded representation, so fetch can decode it.
  const payload = encoded ? data : data.subarray(start, end + 1)
  if (encoded) response.setHeader('content-encoding', 'gzip')
  if (range !== undefined) {
    response.statusCode = 206
    response.setHeader('content-range', encoded
      ? `bytes 0-${data.length - 1}/${data.length}`
      : `bytes ${start}-${end}/${data.length}`)
  }
  response.setHeader('content-length', payload.length)
  response.end(request.method === 'HEAD' ? undefined : payload)
})

beforeAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('HTTP fixture did not listen')
  host = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  finishStream?.()
  await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
})

function forward(path: string, init: RequestInit = {}): Promise<Response> {
  return forwardWebRequest(new Request(`dsh-app://app${path}`, init), host, 'dsh=fixture')
}

describe('shell HTTP forwarding', () => {
  it.each(['GET', 'HEAD'])('preserves an unencoded %s response length', async method => {
    const response = await forward('/plain', { method })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-length')).toBe(String(body.length))
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(response.headers.get('connection')).toBeNull()
    expect(Buffer.from(await response.arrayBuffer())).toEqual(method === 'HEAD' ? Buffer.alloc(0) : body)
    expect(requests.at(-1)).toEqual({ method, range: undefined, cookie: 'dsh=fixture' })
  })

  it('forwards Range and preserves the partial response length and Content-Range', async () => {
    const response = await forward('/plain', { headers: { range: 'bytes=10-19' } })
    expect(response.status).toBe(206)
    expect(response.headers.get('content-length')).toBe('10')
    expect(response.headers.get('content-range')).toBe(`bytes 10-19/${body.length}`)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(body.subarray(10, 20))
    expect(requests.at(-1)?.range).toBe('bytes=10-19')
  })

  it.each([false, true])('drops the encoded length after fetch decompresses (partial: %s)', async partial => {
    const response = await forward('/gzip', partial ? { headers: { range: `bytes=0-${compressed.length - 1}` } } : {})
    expect(response.status).toBe(partial ? 206 : 200)
    expect(compressed.length).not.toBe(body.length)
    expect(response.headers.get('content-encoding')).toBeNull()
    expect(response.headers.get('content-length')).toBeNull()
    expect(Buffer.from(await response.arrayBuffer())).toEqual(body)
  })

  it('keeps an encoded HEAD response bodyless without forwarding its encoded length', async () => {
    const response = await forward('/gzip', { method: 'HEAD' })
    expect(response.body).toBeNull()
    expect(response.headers.get('content-encoding')).toBeNull()
    expect(response.headers.get('content-length')).toBeNull()
  })

  it('streams responses that have no declared length without buffering the whole body', async () => {
    const response = await forward('/stream')
    expect(response.headers.get('content-length')).toBeNull()
    expect(response.headers.get('transfer-encoding')).toBeNull()
    const reader = response.body!.getReader()
    const first = await reader.read()
    expect(Buffer.from(first.value!)).toEqual(body.subarray(0, 10))
    finishStream?.()
    const chunks = [first.value!]
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      chunks.push(next.value)
    }
    expect(Buffer.concat(chunks)).toEqual(body)
  })
})
