import { describe, expect, it } from 'vitest'
import { readDesktopHostEvent } from '../../src/main/shell/backend/host-process'

describe('private Host ready URL', () => {
  it('accepts only a credential-free loopback root', () => {
    expect(readDesktopHostEvent({ type: 'ready', url: 'http://127.0.0.1:1234/' })).toMatchObject({ type: 'ready' })
    for (const url of ['http://127.0.0.1:1234/?token=secret', 'http://127.0.0.1:1234/#secret',
      'http://user:secret@127.0.0.1:1234/', 'http://example.com:1234/', 'file:///tmp/host', 'http://127.0.0.1:1234/api']) {
      expect(readDesktopHostEvent({ type: 'ready', url })).toBeUndefined()
    }
  })
})
