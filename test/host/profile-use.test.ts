import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { afterEach, expect, it } from 'vitest'
import { withHostProfileUse } from '../../src/host/profile-use'
import { PROFILE_REPAIR_PENDING_FILENAME, PROFILE_USE_FILENAME } from '../../src/shared/profile-use'

const temporary: string[] = []
const children = new Set<ChildProcess>()

afterEach(async () => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill('SIGKILL')
      await exited
    }
  }
  children.clear()
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function fixture(): Promise<{ directory: string; script: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-profile-use-'))
  temporary.push(directory)
  const bundle = await build({
    entryPoints: [resolve('src/host/profile-use.ts')], bundle: true, platform: 'node', format: 'esm', write: false
  })
  const output = bundle.outputFiles?.[0]
  if (output === undefined) throw new Error('Profile lease bundle missing')
  const modulePath = join(directory, 'lease.mjs')
  await writeFile(modulePath, output.text)
  const script = join(directory, 'host.mjs')
  await writeFile(script, [
    "import { withHostProfileUse } from './lease.mjs'",
    "process.on('message', action => { if (action === 'exit') process.exit(0); if (action === 'drain') process.disconnect() })",
    "withHostProfileUse(process.argv[2], async () => { process.send('ready') }).catch(error => { console.error(error); process.exit(1) })"
  ].join('\n'))
  return { directory, script }
}

async function start(script: string, directory: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, [script, directory], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
  children.add(child)
  let diagnostic = ''
  child.stderr?.on('data', chunk => { diagnostic += String(chunk) })
  await new Promise<void>((ready, reject) => {
    const failed = (code: number | null): void => { reject(new Error(`Lease Host exited ${String(code)}: ${diagnostic}`)) }
    child.once('error', reject)
    child.once('exit', failed)
    child.once('message', message => {
      child.removeListener('exit', failed)
      if (message === 'ready') ready()
      else reject(new Error('Unexpected lease Host message'))
    })
  })
  return child
}

it('holds the lease after startup resolves and excludes a second process until exit', async () => {
  const { directory, script } = await fixture()
  const child = await start(script, directory)
  const target = join(directory, PROFILE_USE_FILENAME)
  expect(await readFile(`${target}.lock`, 'utf8')).toBe(`${String(child.pid)}\n`)
  let ran = false
  await expect(withFileLock(target, async () => { ran = true }, { waitMs: 0 })).rejects.toThrow('timed out')
  expect(ran).toBe(false)
  const exited = once(child, 'exit')
  child.send('exit')
  await exited
  // Explicit process.exit bypasses beforeExit; the upstream lock reclaims the dead PID.
  expect(await readFile(`${target}.lock`, 'utf8')).toBe(`${String(child.pid)}\n`)
  await withFileLock(target, async () => { ran = true }, { waitMs: 0 })
  expect(ran).toBe(true)
}, 15_000)

it('releases at natural event-loop drain without keeping the Host alive', async () => {
  const { directory, script } = await fixture()
  const child = await start(script, directory)
  const exited = once(child, 'exit')
  child.send('drain')
  await exited
  expect(child.exitCode).toBe(0)
  await expect(readFile(join(directory, `${PROFILE_USE_FILENAME}.lock`))).rejects.toMatchObject({ code: 'ENOENT' })
}, 15_000)

it('refuses startup in a real Host process while installer completion is unknown', async () => {
  const { directory, script } = await fixture()
  const pending = join(directory, PROFILE_REPAIR_PENDING_FILENAME)
  await writeFile(pending, 'installer outcome unknown\n')
  // start() resolves only if the startup callback sends ready; refusal must happen first.
  await expect(start(script, directory)).rejects.toThrow('installer completion is unknown')
  expect(await readFile(pending, 'utf8')).toBe('installer outcome unknown\n')
  await expect(readFile(join(directory, `${PROFILE_USE_FILENAME}.lock`))).rejects.toMatchObject({ code: 'ENOENT' })
  await withFileLock(join(directory, PROFILE_USE_FILENAME), async () => {}, { waitMs: 0 })
}, 15_000)

it('does not read the Profile while maintenance holds its lease', async () => {
  const { directory } = await fixture()
  let started = false
  await withFileLock(join(directory, PROFILE_USE_FILENAME), async () => {
    await expect(withHostProfileUse(directory, async () => { started = true })).rejects.toThrow('timed out')
  }, { waitMs: 0 })
  expect(started).toBe(false)
})

it('releases the lease and removes its listener when startup fails', async () => {
  const { directory } = await fixture()
  const listeners = process.listenerCount('beforeExit')
  const failure = new Error('Profile startup failed')
  await expect(withHostProfileUse(directory, async () => { throw failure })).rejects.toBe(failure)
  expect(process.listenerCount('beforeExit')).toBe(listeners)
  await withFileLock(join(directory, PROFILE_USE_FILENAME), async () => {}, { waitMs: 0 })
})
