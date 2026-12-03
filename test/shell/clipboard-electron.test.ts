import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { expect, it } from 'vitest'

it('copies from the application before and after a pairing window shares its session', async () => {
  const electron: unknown = createRequire(import.meta.url)('electron')
  if (typeof electron !== 'string') throw new Error('Electron executable is required')
  const root = await mkdtemp(join(tmpdir(), 'dsh-clipboard-'))
  let cleanExit = false
  try {
    const fixture = resolve('test/shell/clipboard-electron-fixture.ts')
    const entry = join(root, 'fixture.cjs')
    await build({
      stdin: { contents: await readFile(fixture, 'utf8'), resolveDir: resolve('test/shell'), sourcefile: fixture, loader: 'ts' },
      bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: entry, logLevel: 'silent'
    })
    const env: NodeJS.ProcessEnv = { ...process.env, DSH_CLIPBOARD_FIXTURE_ROOT: root, DSH_CLIPBOARD_APP_SOURCE: resolve('src/main/shell/app.ts') }
    delete env.ELECTRON_RUN_AS_NODE
    const result = spawnSync(electron, [entry], {
      cwd: root, env, encoding: 'utf8', timeout: 40_000, killSignal: 'SIGKILL', maxBuffer: 2_000_000
    })
    const evidence = `${result.stdout}\n${result.stderr}`
    console.log(evidence)
    cleanExit = result.status === 0 && result.error === undefined && result.signal === null
    expect(result.error, evidence).toBeUndefined()
    expect(result.signal, evidence).toBeNull()
    expect(result.status, evidence).toBe(0)
    expect(result.stdout, evidence).toContain('CLIPBOARD-ELECTRON-COMPLETE')
  } finally {
    if (cleanExit) await rm(root, { recursive: true, force: true })
    else console.error('Clipboard Electron evidence retained at', root)
  }
}, 50_000)
