import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { expect, it } from 'vitest'
import { ensureHostBundle } from '../host/host-bundle-helper'

it('mounts the real custom-scheme client with main-only credentials across restart and Safe Mode', async () => {
  await ensureHostBundle()
  const electron: unknown = createRequire(import.meta.url)('electron')
  if (typeof electron !== 'string') throw new Error('Electron executable required')
  const temporary = await mkdtemp(join(tmpdir(), 'dsh-private-auth-ui-'))
  let passed = false
  try {
    await build({ entryPoints: [resolve('test/shell/private-auth-ui-electron-fixture.ts')],
      outfile: join(temporary, 'fixture.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'silent' })
    const env: NodeJS.ProcessEnv = { ...process.env, DSH_AUTH_UI_ROOT: resolve('.'), DSH_AUTH_UI_TEMP: temporary }
    delete env.ELECTRON_RUN_AS_NODE
    const result = spawnSync(electron, [join(temporary, 'fixture.cjs')], {
      cwd: temporary, env, encoding: 'utf8', timeout: 150_000, killSignal: 'SIGKILL', maxBuffer: 2_000_000
    })
    const evidence = result.stdout + '\n' + result.stderr
    expect(result.error, evidence).toBeUndefined()
    expect(result.status, evidence).toBe(0)
    for (const phase of ['normal', 'refresh-retry', 'restart', 'crash-recovery', 'safe', 'stale-generation-rejected', 'credential-rotation']) {
      expect(result.stdout, evidence).toContain('PASS ' + phase)
    }
    console.log(result.stdout.trim())
    passed = true
  } finally {
    if (passed) await rm(temporary, { recursive: true, force: true })
    else console.error('Private authentication native evidence retained at', temporary)
  }
}, 160_000)
