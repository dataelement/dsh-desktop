import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const report = process.env.FIXTURE_REPORT
if (typeof report === 'string' && report.length > 0) {
  writeFileSync(report, JSON.stringify(process.env.FIXTURE_MODE === 'launch-args'
    ? {
      bootstrap: process.env.DSH_DESKTOP_HIDE_CONSOLE_BOOTSTRAP ?? '',
      execArgv: process.execArgv
    }
    : {
      home: process.env.DSH_HOME ?? '',
      profile: process.env.DSH_DESKTOP_PROFILE ?? '',
      productName: process.env.DSH_DESKTOP_PRODUCT_NAME ?? '',
      execPath: process.execPath
    }))
}

const starting = { type: 'starting', runId: '00000000-0000-4000-8000-000000000001' }
if (process.env.FIXTURE_MODE === 'ready-before-starting') {
  process.send?.({ type: 'ready', url: 'http://127.0.0.1:9/' })
} else {
  process.send?.(starting)
  if (process.env.FIXTURE_MODE === 'duplicate-starting') process.send?.(starting)
}

if (process.env.FIXTURE_MODE === 'output') {
  process.stdout.write('child-stdout\n')
  process.stderr.write('child-stderr http://127.0.0.1:9/?token=secret\n')
  process.exit(0)
}

if (process.env.FIXTURE_MODE === 'fatal') {
  process.send?.({ type: 'fatal', message: 'fixture failed' })
  process.exit(1)
}

if (process.env.FIXTURE_MODE === 'invalid') {
  process.send?.({ type: 'nope' })
  setTimeout(() => { process.exit(0) }, 1000)
} else {
  process.once('message', message => {
    if (message?.type !== 'desktop-auth' || !/^[A-Za-z0-9_-]{43}$/u.test(message.secret)) process.exit(2)
    if (process.env.FIXTURE_MODE === 'stall') return
    if (process.env.FIXTURE_MODE === 'disconnect-stall') {
      process.disconnect()
      setTimeout(() => process.exit(1), 8000)
      return
    }
    if (process.env.FIXTURE_MODE === 'disconnect-crash') {
      process.disconnect()
      setTimeout(() => {
        process.stderr.write('dsh: fatal uncaught exception: test crash ?token=secret\n', () => process.exit(7))
      }, 25)
      return
    }
    const publishReady = () => {
      const ready = { type: 'ready', url: process.env.FIXTURE_MODE === 'secret-url'
        ? 'http://127.0.0.1:9/?token=' + message.secret : 'http://127.0.0.1:9/', injections: ['boot'] }
      process.send?.(ready)
      if (process.env.FIXTURE_MODE === 'duplicate-ready') setTimeout(() => { process.send?.(ready) }, 30)
      if (process.env.FIXTURE_MODE === 'disconnect-ready') setTimeout(() => { process.disconnect(); process.exit(0) }, 30)
    }
    const delay = Number(process.env.FIXTURE_READY_DELAY_MS)
    if (Number.isSafeInteger(delay) && delay > 0) setTimeout(publishReady, delay)
    else publishReady()
  })
  let refreshCount = 0
  process.on('message', message => {
    if (process.env.FIXTURE_MODE === 'refresh-errors' && message?.type === 'boot-injections') {
      if (++refreshCount === 1) return
      process.send?.({ type: 'boot-injections', requestId: message.requestId, error: 'Desktop boot injections unavailable' })
    }
    if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'shutdown') {
      if (process.env.FIXTURE_MODE === 'inherited-pipes') {
        // Outlive the Host while holding its stdout/stderr open, like a plugin proxy.
        const proxy = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 4000)'], {
          stdio: ['ignore', 'inherit', 'inherit'], env: process.env
        })
        proxy.unref()
      }
      process.send?.({ type: 'shutdown-complete' }, () => { process.exit(0) })
    }
  })
}
