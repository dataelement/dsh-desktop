import { pathToFileURL } from 'node:url'

const guardModule = process.argv[2]
const guarded = process.argv[3] === 'guard'
const uncaught = []

process.on('uncaughtException', error => {
  uncaught.push(error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown')
})

if (guarded) {
  const loaded = await import(guardModule.startsWith('file:') ? guardModule : pathToFileURL(guardModule).href)
  loaded.installStdioErrorGuard()
}

process.send?.('ready')
process.on('message', async message => {
  if (message !== 'go') return
  for (let index = 0; index < 3; index++) {
    console.error('stdio-guard-probe ' + String(index))
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  process.send?.({ uncaught }, () => process.exit(0))
})
