import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'

const temporary: string[] = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

// The boot cleanup deadline is 5s. Its timer must be cancelled once cleanup finishes,
// otherwise the failed process stays alive for the full deadline and delays a restart.
it('exits promptly after a required plugin fails to start', async () => {
  const appBoot = pathToFileURL(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-app-boot')).href
  const directory = await mkdtemp(join(tmpdir(), 'boot-failure-exit-'))
  temporary.push(directory)
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  await writeFile(join(directory, 'bad.mjs'), 'export function apply() { throw new Error("required boom") }\n')
  const script = join(directory, 'host.mjs')
  await writeFile(script, [
    `import { boot } from ${JSON.stringify(appBoot)}`,
    `await boot('dsh', ${JSON.stringify(join(directory, 'cordis.yml'))}, [{ insert: [{ id: 'session', name: './bad.mjs' }] }])`,
    `  .then(() => { console.log('BOOTED') }, () => { console.log('REJECTED') })`
  ].join('\n') + '\n')

  const result = await new Promise<{ code: number | null, out: string, lingered: number }>((resolve, reject) => {
    const child = spawn(process.execPath, [script], { cwd: process.cwd() })
    let out = ''
    let rejectedAt = 0
    child.stdout.on('data', chunk => {
      out += String(chunk)
      if (rejectedAt === 0 && out.includes('REJECTED')) rejectedAt = Date.now()
    })
    child.stderr.resume()
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('host subprocess timed out')) }, 20_000)
    child.on('error', reject)
    child.on('close', code => { clearTimeout(timer); resolve({ code, out, lingered: Date.now() - rejectedAt }) })
  })

  expect(result.out).toContain('REJECTED')
  expect(result.code).toBe(0)
  expect(result.lingered).toBeLessThan(3_000)
}, 30_000)
