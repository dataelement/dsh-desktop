import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { expect, it } from 'vitest'

it('checks app navigation and guest keyboard focus in real Electron with isolated userData', async () => {
  const electron: unknown = createRequire(import.meta.url)('electron')
  if (typeof electron !== 'string') throw new Error('Electron executable is required')
  const root = await mkdtemp(join(tmpdir(), 'dsh-preload-app-'))
  let cleanExit = false
  try {
    for (const [source, output] of [
      ['preload-app-electron-fixture.ts', 'fixture.cjs'],
      ['preload-app-electron-preload.ts', 'preload.cjs']
    ]) {
      if (source === undefined || output === undefined) throw new Error('Fixture source missing')
      const fixture = resolve('test/shell', source)
      await build({
        stdin: { contents: await readFile(fixture, 'utf8'), resolveDir: resolve('test/shell'), sourcefile: fixture, loader: 'ts' },
        bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
        outfile: join(root, output), loader: { '.svg': 'text' }, logLevel: 'silent'
      })
    }
    const env: NodeJS.ProcessEnv = { ...process.env, DSH_HOME: join(root, 'harness'), DSH_PRELOAD_FIXTURE_ROOT: root }
    delete env.ELECTRON_RUN_AS_NODE
    const result = spawnSync(electron, [join(root, 'fixture.cjs')], {
      cwd: root, env, encoding: 'utf8', timeout: 45_000, killSignal: 'SIGKILL', maxBuffer: 2_000_000
    })
    const evidence = `${result.stdout}\n${result.stderr}`
    cleanExit = result.status === 0 && result.error === undefined && result.signal === null
    expect(result.error, evidence).toBeUndefined()
    expect(result.status, evidence).toBe(0)
    for (const name of ['splash-history', 'electron-44-navigation-api', 'about-navigation', 'guest-focus', 'iframe-recovery', 'origin-scope', 'cleanup-fallback']) {
      expect(result.stdout, evidence).toContain(`PASS ${name}`)
    }
  } finally {
    if (cleanExit) await rm(root, { recursive: true, force: true })
    else console.error('Preload Electron evidence retained at', root)
  }
}, 55_000)
