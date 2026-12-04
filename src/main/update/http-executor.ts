import type { ClientRequest, IncomingMessage } from 'electron'
import type { EventEmitter } from 'node:events'
import type { RequestOptions } from 'node:http'
import { ElectronHttpExecutor, type CancellationToken, type DownloadCallOptions } from './upstream-api'

export const UPDATE_HTTP_IDLE_TIMEOUT_MS = 60_000

/** Bound silence before headers and between chunks; a progressing download has no total deadline. */
export class UpdateHttpExecutor extends ElectronHttpExecutor {
  private downloadCancellation: CancellationToken | undefined

  override doDownload(options: RequestOptions, call: DownloadCallOptions, redirects: number): void {
    // 9.7.0 doDownload does not wire its onCancel callback to the native request.
    const previous = this.downloadCancellation
    this.downloadCancellation = call.options.cancellationToken
    try { super.doDownload(options, call, redirects) }
    finally { this.downloadCancellation = previous }
  }

  constructor(
    private readonly idleTimeoutMs = UPDATE_HTTP_IDLE_TIMEOUT_MS,
    proxyLogin?: ConstructorParameters<typeof ElectronHttpExecutor>[0]
  ) {
    super(proxyLogin)
    if (!Number.isSafeInteger(idleTimeoutMs) || idleTimeoutMs < 1000 || idleTimeoutMs > 2_147_483_647) {
      throw new Error('Update HTTP idle timeout must be an integer from 1000 through 2147483647')
    }
  }

  override addErrorAndTimeoutHandlers(request: ClientRequest, reject: (error: Error) => void): void {
    // Do not install the upstream Node socket timer: Electron uses Chromium ClientRequest.
    // Electron emits response close, although its IncomingMessage overloads omit that event.
    let response: EventEmitter | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const cancellation = this.downloadCancellation
    const cancel = (): void => { stop(); request.abort() }
    const stop = (): void => {
      stopped = true
      cancellation?.off('cancel', cancel)
      clearTimeout(timer)
      request.off('response', onResponse)
      request.off('abort', stop)
      request.off('error', onError)
      response?.off('data', refresh)
      response?.off('end', stop)
      response?.off('error', onError)
      response?.off('aborted', onAborted)
      response?.off('close', onClose)
    }
    const onError = (error: Error): void => { stop(); reject(error) }
    const onAborted = (): void => onError(new Error('Update response aborted by the server'))
    const onClose = (): void => {
      if (!stopped) onError(new Error('Update response closed before completion'))
    }
    const refresh = (): void => {
      if (stopped) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        stop()
        reject(Object.assign(new Error('Update connection idle timeout'), { code: 'ETIMEDOUT' }))
        request.abort()
      }, this.idleTimeoutMs)
    }
    const onResponse = (incoming: IncomingMessage): void => {
      response = incoming
      response.on('data', refresh)
      response.once('end', stop)
      response.once('error', onError)
      response.once('aborted', onAborted)
      response.once('close', onClose)
      refresh()
    }
    cancellation?.once('cancel', cancel)
    request.once('response', onResponse)
    request.once('abort', stop)
    request.once('error', onError)
    // Electron 44 emits writable request close after finish, before response headers.
    // The response close/end events own cleanup; request close must not disarm the deadline.
    refresh()
  }
}
