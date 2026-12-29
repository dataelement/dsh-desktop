import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { installStdioErrorGuard } from '../../src/main/shell/stdio-error-guard'

const guardModule = pathToFileURL(join(import.meta.dirname, '../../src/main/shell/stdio-error-guard.ts')).href
const childScript = join(import.meta.dirname, 'stdio-error-guard-child.mjs')

function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code })
}

async function writeAfterClosedPipes(guarded: boolean): Promise<string[]> {
  const child = spawn(process.execPath, [
    '--experimental-strip-types',
    childScript,
    guardModule,
    guarded ? 'guard' : 'plain'
  ], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  })
  const result = await new Promise<string[]>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('stdio guard child timed out'))
    }, 5_000)
    child.once('error', error => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('message', message => {
      if (message === 'ready') {
        child.stdout?.destroy()
        child.stderr?.destroy()
        child.send('go')
        return
      }
      if (typeof message === 'object' && message !== null && 'uncaught' in message && Array.isArray(message.uncaught)) {
        clearTimeout(timer)
        resolve(message.uncaught.map(code => String(code)))
      }
    })
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      reject(new Error('stdio guard child exited before reporting: ' + String(code) + ' ' + String(signal)))
    })
  })
  return result
}

describe('stdio error guard', () => {
  it('ignores EPIPE and still surfaces other stream errors', () => {
    const stream = new EventEmitter()
    installStdioErrorGuard([stream])
    expect(() => stream.emit('error', errno('EPIPE'))).not.toThrow()
    expect(() => stream.emit('error', errno('ECONNRESET'))).toThrow(/ECONNRESET/)
  })

  it('does not stack listeners when installed twice', () => {
    const stream = new EventEmitter()
    installStdioErrorGuard([stream])
    installStdioErrorGuard([stream])
    expect(stream.listenerCount('error')).toBe(1)
  })

  it('keeps writing after the parent closes stdout and stderr', async () => {
    await expect(writeAfterClosedPipes(true)).resolves.toEqual([])
  })

  it('records EPIPE when the same closed pipes have no guard', async () => {
    const uncaught = await writeAfterClosedPipes(false)
    expect(uncaught.length).toBeGreaterThan(0)
    expect(uncaught.every(code => code === 'EPIPE')).toBe(true)
  })

  it('installs the guard before the shell registers privileged schemes', async () => {
    const source = await readFile(join(import.meta.dirname, '../../src/main/shell/app.ts'), 'utf8')
    const guardAt = source.indexOf('installStdioErrorGuard()')
    const protocolAt = source.indexOf('protocol.registerSchemesAsPrivileged')
    expect(guardAt).toBeGreaterThan(-1)
    expect(protocolAt).toBeGreaterThan(guardAt)
  })
})
