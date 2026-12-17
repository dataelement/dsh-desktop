import { describe, expect, it } from 'vitest'
import { liveWebContentsId, loopbackSocketHeaderPatch, type WebContentsSource } from '../../src/main/shell/window/loopback-socket-headers'

const hostUrl = 'http://127.0.0.1:43130/'
const requestUrl = 'ws://127.0.0.1:43130/socket'
const requestHeaders = { Origin: 'dsh-app://app' }

function patch(window: WebContentsSource | undefined, webContentsId: number | undefined = 7) {
  return loopbackSocketHeaderPatch({
    hostUrl, cookie: 'session=1', requestUrl, requestHeaders, webContentsId, window
  })
}

describe('loopback socket headers after the main window is destroyed', () => {
  it('does not read webContents when the window reports itself destroyed', () => {
    let reads = 0
    const window: WebContentsSource = {
      isDestroyed: () => true,
      get webContents(): WebContentsSource['webContents'] {
        reads += 1
        throw new TypeError('Object has been destroyed')
      }
    }
    expect(liveWebContentsId(window)).toBeUndefined()
    expect(patch(window)).toEqual({})
    expect(reads).toBe(0)
  })

  it('returns an empty patch when webContents throws Object has been destroyed', () => {
    const window: WebContentsSource = {
      isDestroyed: () => false,
      get webContents(): WebContentsSource['webContents'] { throw new TypeError('Object has been destroyed') }
    }
    expect(liveWebContentsId(window)).toBeUndefined()
    expect(patch(window)).toEqual({})
  })

  it('returns an empty patch when the webContents id itself throws', () => {
    const window: WebContentsSource = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        get id(): number { throw new TypeError('Object has been destroyed') }
      }
    }
    expect(liveWebContentsId(window)).toBeUndefined()
    expect(patch(window)).toEqual({})
  })

  it('still rewrites the live main window socket and cancels a foreign origin', () => {
    const window = { isDestroyed: () => false, webContents: { isDestroyed: () => false, id: 7 } }
    expect(patch(window)).toEqual({
      requestHeaders: {
        origin: 'http://127.0.0.1:43130',
        cookie: 'session=1',
        'sec-fetch-site': 'same-origin'
      }
    })
    expect(patch(window, 8)).toEqual({})
    expect(loopbackSocketHeaderPatch({
      hostUrl, cookie: 'session=1', requestUrl, requestHeaders: { Origin: 'https://example.test' },
      webContentsId: 7, window
    })).toEqual({ cancel: true })
  })
})
