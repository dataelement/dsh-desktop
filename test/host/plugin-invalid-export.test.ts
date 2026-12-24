import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'

const temporary: string[] = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

// A plugin whose default export is not a function or object with an `apply` method
// throws synchronously when the Loader builds its fiber. Before the fix that threw
// rejection escaped as an unhandledRejection and `installFailLoud` exited the whole
// Host with code 1 ("fatal load failure: invalid plugin"). The Host must instead
// keep running, load the healthy plugins, and report the real cause for the one bad
// entry. This runs a real Host subprocess so `installFailLoud` is actually installed.
it('an invalid plugin export does not crash the Host, only stops itself', async () => {
  const require = createRequire(import.meta.url)
  const appBoot = pathToFileURL(require.resolve('@deepseek-ai/dsh-app-boot')).href
  const directory = await mkdtemp(join(tmpdir(), 'invalid-export-'))
  temporary.push(directory)
  await writeFile(join(directory, 'cordis.yml'), '[]\n')
  await writeFile(join(directory, 'ok.mjs'), 'export const name = "ok"\nexport function apply() {}\n')
  await writeFile(join(directory, 'bad.mjs'), 'export default 42\n')
  const script = join(directory, 'host.mjs')
  await writeFile(script, [
    `import { boot, installFailLoud } from ${JSON.stringify(appBoot)}`,
    `installFailLoud('dsh')`,
    `const ctx = await boot('dsh', ${JSON.stringify(join(directory, 'cordis.yml'))}, [{ insert: [`,
    `  { id: 'ok', name: './ok.mjs' },`,
    `  { id: 'bad', name: './bad.mjs' }`,
    `] }])`,
    `const ok = [...ctx.loader.entries()].find(e => e.options.id === 'ok')`,
    `process.stdout.write('OK_STATE=' + String(ok?.fiber?.state) + '\\n')`,
    `process.stdout.write('BOOT_SURVIVED\\n')`,
    `await new Promise(r => setTimeout(r, 300))`,
    `await ctx.fiber.dispose()`,
    `process.exit(0)`
  ].join('\n') + '\n')

  const result = await new Promise<{ code: number | null, out: string, err: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [script], {
      cwd: process.cwd(),
      env: { ...process.env, DSH_OPTIONAL_STARTUP_MS: '200' }
    })
    let out = ''
    let err = ''
    child.stdout.on('data', chunk => { out += String(chunk) })
    child.stderr.on('data', chunk => { err += String(chunk) })
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('host subprocess timed out')) }, 20_000)
    child.on('error', reject)
    child.on('close', code => { clearTimeout(timer); resolve({ code, out, err }) })
  })

  expect(result.code).toBe(0)
  expect(result.out).toContain('BOOT_SURVIVED')
  expect(result.out).toContain('OK_STATE=2')
  // The real cause is reported, not a generic startup timeout, and never a fatal exit.
  expect(result.err).toContain('invalid plugin')
  expect(result.err).not.toContain('fatal load failure')
  expect(result.err).not.toContain('startup timed out')
}, 30_000)
