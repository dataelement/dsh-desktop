import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { listGenerations, readDesired } from 'dsh-desktop-market-installer/generations/registry'
import { prepareGenerationsForLaunch } from '../../src/main/profile/generation-launch'
import { DesktopHostProcess } from '../../src/main/shell/backend/host-process'
import { pluginPnpmRunnerPath, pnpmEntryPath } from '../../src/main/shell/plugin-maintenance'
import { writeDesktopProductPatch } from '../../src/main/shell/product-patch'
import { ensureHostBundle, hostBundle } from './host-bundle-helper'

const require = createRequire(import.meta.url)
const electron = require('electron') as string
const root = resolve(import.meta.dirname, '../..')

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Expected a JSON object: ' + JSON.stringify(value))
  }
  return value as Record<string, unknown>
}

function packTarball(directory: string, destination: string): Promise<string> {
  const command = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  return new Promise((resolvePack, reject) => {
    execFile(command, ['pack', directory, '--pack-destination', destination], {
      cwd: destination,
      timeout: 60_000,
      shell: process.platform === 'win32'
    }, (error, stdout, stderr) => {
      if (error !== null) {
        reject(new Error(`npm pack failed: ${error.message}\n${stderr}`))
        return
      }
      const archive = stdout.trim().split(/\r?\n/u).at(-1)?.trim()
      if (!archive) {
        reject(new Error(`npm pack produced no tarball path: ${stdout}`))
        return
      }
      resolvePack(join(destination, archive))
    })
  })
}

async function waitForJsonFile(path: string, timeoutMs = 60_000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      return record(JSON.parse(await readFile(path, 'utf8')))
    } catch (error) {
      if (Date.now() >= deadline) throw error
      await new Promise(resolveWait => setTimeout(resolveWait, 100))
    }
  }
}

function marketFixtureSource(): string {
  return [
    "const { readFileSync, writeFileSync } = require('node:fs')",
    "const { join } = require('node:path')",
    "const { spawn } = require('node:child_process')",
    '',
    "exports.name = 'dsh-market-self-update-fixture'",
    'exports.apply = function apply(ctx) {',
    "  const pkg = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf8'))",
    "  ctx.inject(['webServer', 'loader'], (hostCtx) => {",
    "    const profileContext = hostCtx.get('profileContext')",
    '    if (!profileContext) return',
    "    writeFileSync(join(profileContext.dir, '.self-update-boot.json'), JSON.stringify({",
    '      version: pkg.version,',
    '      hasPackageManager: profileContext.packageManager !== undefined,',
    '      args: profileContext.packageManager?.args ?? null',
    '    }))',
    '    const tarball = process.env.DSH_TEST_SELF_UPDATE_TARBALL',
    "    if (pkg.version !== '1.85.1' || !tarball || !profileContext.packageManager) return",
    '    const pm = profileContext.packageManager',
    "    const child = spawn(pm.command, [...pm.args, 'add', tarball, '--save-exact'], {",
    '      cwd: profileContext.dir,',
    '      env: { ...process.env, ...pm.env },',
    "      stdio: ['ignore', 'pipe', 'pipe']",
    '    })',
    "    let stdout = ''",
    "    let stderr = ''",
    "    child.stdout.on('data', chunk => { stdout += String(chunk) })",
    "    child.stderr.on('data', chunk => { stderr += String(chunk) })",
    "    child.on('exit', (code, signal) => {",
    "      writeFileSync(join(profileContext.dir, '.self-update-result.json'), JSON.stringify({",
    '        code,',
    '        signal,',
    '        stdout,',
    '        stderr',
    '      }))',
    '    })',
    '  })',
    '}',
    ''
  ].join('\n')
}

async function writeMarketFixture(directory: string, version: string): Promise<void> {
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({
    name: 'dshmarket',
    version,
    main: 'index.js',
    private: true,
    dsh: { bundle: { patch: 'cordis.patch.yml' } }
  }))
  await writeFile(join(directory, 'cordis.patch.yml'), [
    '- insert:',
    '    - id: dsh-market',
    "      name: 'dshmarket'",
    ''
  ].join('\n'))
  await writeFile(join(directory, 'index.js'), marketFixtureSource())
}

it('updates a generation-projected dshmarket in place through host packageManager and pnpm-runner', async () => {
  await ensureHostBundle()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'dsh-market-self-update-')))
  const profile = join(home, 'profiles', 'desktop')
  const fixtureOld = join(home, 'fixture', 'dshmarket-old')
  const fixtureNew = join(home, 'fixture', 'dshmarket-new')
  const pnpm = pnpmEntryPath(root, path => path.endsWith('pnpm.cjs'))
  if (pnpm === undefined) throw new Error('Expected pnpm.cjs in repo node_modules')
  const runner = pluginPnpmRunnerPath(root)
  const nodeBin = `${join(home, '.desktop-bin')}${delimiter}${dirname(electron)}`
  let host: DesktopHostProcess | undefined
  let origin = ''
  let cookie = ''

  async function start(extraEnvironment: Record<string, string> = {}) {
    await prepareGenerationsForLaunch(home, () => undefined, 'desktop')
    const options: ConstructorParameters<typeof DesktopHostProcess>[0] = {
      node: electron,
      entry: hostBundle,
      runtimeDir: root,
      projectDir: profile,
      dshHome: home,
      profile: 'desktop',
      environment: {
        DSH_DESKTOP_PATCH_FILE: await writeDesktopProductPatch(home),
        npm_config_offline: 'true',
        npm_config_update_notifier: 'false',
        npm_config_registry: 'http://127.0.0.1:1',
        npm_config_store_dir: join(home, 'pnpm-store'),
        ...extraEnvironment
      },
      primaryRuntime: join(home, 'unused-runtime'),
      packageManager: {
        pnpm,
        nodeBin,
        runner
      } as NonNullable<ConstructorParameters<typeof DesktopHostProcess>[0]['packageManager']>
    }
    host = new DesktopHostProcess(options)
    const ready = await host.start()
    origin = new URL(ready.url).origin
    cookie = await host.readyCookie()
  }

  async function rpc(method: string, args: Record<string, unknown> = {}) {
    const endpoint = 'pluginManager/' + method
    const response = await fetch(origin + '/api/' + endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: endpoint, payload: { args } }),
      signal: AbortSignal.timeout(120_000)
    })
    expect(response.status).toBe(200)
    const envelope = record(await response.json())
    expect(envelope.type).toBe('server-response')
    const result = record(envelope.result)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    return result.value
  }

  async function market() {
    const bundles = await rpc('listBundles')
    if (!Array.isArray(bundles)) throw new TypeError('listBundles must return an array')
    return bundles.map(record).find(bundle => bundle.name === 'dshmarket')
  }

  try {
    await mkdir(profile, { recursive: true })
    await writeFile(join(profile, 'package.json'), JSON.stringify({
      name: 'dsh-profile-desktop',
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } }
    }))
    await writeFile(join(profile, 'cordis.yml'), '[]\n')
    await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
    await writeMarketFixture(fixtureOld, '1.85.1')
    await writeMarketFixture(fixtureNew, '1.86.1')
    const tarball = await packTarball(fixtureNew, join(home, 'fixture'))

    await start()
    const installed = await rpc('installBundle', { spec: fixtureOld })
    expect(installed, JSON.stringify(installed)).toMatchObject({ packageResult: { exitCode: 0 } })
    const generations = await listGenerations(home)
    expect(generations).toHaveLength(1)
    const generation = generations[0]
    if (!generation) throw new Error('Expected generation after installBundle')
    expect(await readDesired(home)).toEqual([generation.id])

    await host?.stop()
    await rm(join(profile, '.self-update-boot.json'), { force: true })
    await rm(join(profile, '.self-update-result.json'), { force: true })
    await start({ DSH_TEST_SELF_UPDATE_TARBALL: tarball })

    const bootBeforeUpdate = await waitForJsonFile(join(profile, '.self-update-boot.json'))
    expect(bootBeforeUpdate).toMatchObject({
      version: '1.85.1',
      hasPackageManager: true
    })
    expect(bootBeforeUpdate.args).toEqual(['--expose-internals', runner, pnpm])

    const updateResult = await waitForJsonFile(join(profile, '.self-update-result.json'))
    expect(updateResult, JSON.stringify(updateResult)).toMatchObject({ code: 0 })

    expect(await readDesired(home)).toEqual([])
    const manifestAfterUpdate = record(JSON.parse(await readFile(join(profile, 'package.json'), 'utf8')))
    expect(record(manifestAfterUpdate.dependencies)).toHaveProperty('dshmarket')
    expect(record(manifestAfterUpdate.dependencies).dshmarket).not.toBe('1.85.1')
    expect(manifestAfterUpdate.pnpm).toBeUndefined()
    expect(record(manifestAfterUpdate.dsh).desktop).toBeUndefined()
    const oldGenerationManifest = record(JSON.parse(await readFile(
      join(generation.directory, 'node_modules', 'dshmarket', 'package.json'),
      'utf8'
    )))
    expect(oldGenerationManifest.version).toBe('1.85.1')
    expect((await lstat(join(profile, 'node_modules', 'dshmarket'))).isSymbolicLink()).toBe(true)

    await host?.stop()
    await rm(join(profile, '.self-update-boot.json'), { force: true })
    await start()

    const bootAfterRestart = await waitForJsonFile(join(profile, '.self-update-boot.json'))
    expect(bootAfterRestart).toMatchObject({
      version: '1.86.1',
      hasPackageManager: true
    })
    expect(await market()).toMatchObject({
      installed: true,
      enabled: true,
      version: '1.86.1'
    })
  } finally {
    try {
      await host?.stop()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }
}, 240_000)
