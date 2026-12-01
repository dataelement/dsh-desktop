/** Probe the Electron Node runtime with a disposable Harness Profile.
 *
 * This must pass on the target platform before replacing the bundled Node
 * executable: loading the native resolver alone does not prove Harness boots.
 */
import { spawn, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const electron = require('electron')
const startupTimeoutMs = 90_000

async function stop(child) {
  if (child.exitCode !== null) return
  const exited = new Promise((resolveExit) => {
    child.once('exit', resolveExit)
    child.once('error', resolveExit)
    setTimeout(resolveExit, 3_000).unref()
  })
  if (process.platform === 'win32') {
    try {
      if (child.pid !== undefined) {
        execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
      }
    } catch {
      child.kill()
    }
  } else {
    child.kill('SIGTERM')
  }
  await exited
}

export async function prepareProbeProfile(home) {
  const profile = join(home, 'harness', 'profiles', 'desktop')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop', private: true, dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } }
  }))
  await writeFile(join(profile, 'cordis.yml'), '[]\n')
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
  // Match the product telemetry opt-out without adding optional Desktop plugins.
  const patchFile = join(home, 'harness', 'desktop-product.patch.yml')
  await writeFile(patchFile, '- id: desktop-product-telemetry\n  disabled: true\n- id: product-analytics\n  disabled: true\n- id: authentication-token\n  disabled: true\n')
  return { profile, patchFile }
}

async function main() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-electron-node-probe-'))
  const { profile, patchFile } = await prepareProbeProfile(home)
  const child = spawn(electron, [
    '--expose-internals',
    join(root, 'out', 'main', 'host.js'),
    root,
    profile,
    join(home, 'unused-runtime')
  ], {
    cwd: profile,
    env: { ...process.env, DSH_HOME: join(home, 'harness'), DSH_DESKTOP_PROFILE: 'desktop', DSH_DESKTOP_PATCH_FILE: patchFile, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
    detached: process.platform === 'win32'
  })

  const secret = randomBytes(32).toString('base64url')
  const cookie = `dsh-desktop-session=${secret}`
  let handedOff = false
  let output = ''
  let launchError
  let url
  const append = (chunk) => { output = `${output}${chunk.toString('utf8')}`.slice(-16_384) }
  child.stdout.on('data', append)
  child.stderr.on('data', append)
  child.on('message', (message) => {
    if (typeof message !== 'object' || message === null) return
    if (message.type === 'starting') {
      if (handedOff) { launchError = new Error('Host repeated authentication startup'); return }
      handedOff = true
      child.send({ type: 'desktop-auth', secret }, error => {
        if (error !== null) launchError = new Error('Host authentication handoff failed')
      })
    }
    if (message.type === 'ready' && typeof message.url === 'string') {
      const endpoint = new URL(message.url)
      if (!handedOff || endpoint.hostname !== '127.0.0.1' || endpoint.search || endpoint.hash || endpoint.username || endpoint.password) {
        launchError = new Error('Host published invalid private readiness')
        return
      }
      url = message.url
    }
  })
  child.once('error', (error) => { launchError = error; append(error.message) })

  try {
    const deadline = Date.now() + startupTimeoutMs
    while (Date.now() < deadline && child.exitCode === null && launchError === undefined) {
      if (url) break
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 200))
    }
    if (!url) throw new Error('Harness did not report a ready endpoint')
    const anonymous = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) })
    if (anonymous.status !== 401 || anonymous.headers.has('set-cookie')) throw new Error('Harness accepted anonymous Desktop entry')
    const response = await fetch(new URL('/', url), {
      headers: { Cookie: cookie },
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) throw new Error(`Harness returned HTTP ${response.status}`)
    console.log(`Electron RunAsNode Harness probe passed on ${process.platform}/${process.arch} (HTTP ${response.status})`)
  } catch (error) {
    const diagnostic = output.replaceAll(secret, '[redacted]').replace(/token=[^\s]+/gu, 'token=[redacted]')
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${diagnostic}`, { cause: error })
  } finally {
    await stop(child)
    await rm(home, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
