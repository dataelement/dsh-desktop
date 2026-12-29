const guardedStreams = new WeakSet<object>()

function isBrokenPipe(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EPIPE'
}

/**
 * GUI launches can inherit a stdout/stderr pipe whose reader later exits.
 * The next console write then emits EPIPE on that stream. Without a listener
 * Node treats it as an uncaught exception and Electron shows a blocking dialog.
 * Other stream errors still surface.
 */
export function installStdioErrorGuard(
  streams: ReadonlyArray<NodeJS.EventEmitter | undefined> = [process.stdout, process.stderr]
): void {
  for (const stream of streams) {
    if (stream === undefined || guardedStreams.has(stream)) continue
    guardedStreams.add(stream)
    stream.on('error', (error: unknown) => {
      if (!isBrokenPipe(error)) throw error
    })
  }
}
