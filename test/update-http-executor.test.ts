import { EventEmitter } from 'node:events'
import type { ClientRequest, IncomingMessage } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { UpdateHttpExecutor } from '../src/main/update/http-executor'

function fixture() {
  vi.useFakeTimers()
  // Model only Electron's event protocol; native transport is covered by update-transport.test.ts.
  const request = new EventEmitter() as ClientRequest
  request.abort = vi.fn(() => { request.emit('abort') })
  const response = new EventEmitter() as IncomingMessage
  const reject = vi.fn()
  new UpdateHttpExecutor(1000).addErrorAndTimeoutHandlers(request, reject)
  return { request, response, reject }
}
afterEach(() => vi.useRealTimers())

it('refreshes the idle budget on headers and every body chunk, regardless of total time', () => {
  const { request, response, reject } = fixture()
  vi.advanceTimersByTime(900)
  request.emit('response', response)
  for (let i = 0; i < 8; i++) {
    vi.advanceTimersByTime(900)
    response.emit('data', Buffer.from('progress'))
  }
  expect(reject).not.toHaveBeenCalled()
  response.emit('end')
  expect(vi.getTimerCount()).toBe(0)
  expect(request.abort).not.toHaveBeenCalled()
})

it('does not mistake Electron writable close for response completion before headers', () => {
  const { request, reject } = fixture()
  request.emit('finish')
  request.emit('close')
  vi.advanceTimersByTime(1000)
  expect(reject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'ETIMEDOUT' }))
  expect(request.abort).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['end', 'error', 'aborted', 'close'])('cleans response listeners and timer on %s', event => {
  const { request, response, reject } = fixture()
  request.emit('response', response)
  response.emit(event, new Error('network failure'))
  expect(vi.getTimerCount()).toBe(0)
  expect(response.eventNames()).toEqual([])
  expect(request.eventNames()).toEqual([])
  vi.advanceTimersByTime(10_000)
  expect(request.abort).not.toHaveBeenCalled()
  expect(reject).toHaveBeenCalledTimes(event === 'end' ? 0 : 1)
})

it.each(['abort', 'error'])('cleans request listeners and timer on %s before headers', event => {
  const { request, reject } = fixture()
  request.emit(event, new Error('network failure'))
  expect(vi.getTimerCount()).toBe(0)
  expect(request.eventNames()).toEqual([])
  expect(reject).toHaveBeenCalledTimes(event === 'error' ? 1 : 0)
})

it.each([0, 999, 1.5, NaN, 2_147_483_648])('rejects invalid idle budget %s', value => {
  expect(() => new UpdateHttpExecutor(value)).toThrow(/idle timeout/)
})
