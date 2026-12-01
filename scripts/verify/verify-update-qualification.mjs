/** Native qualification only: loopback downloads, isolated userData, no installation or publishing. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, realpath, writeFile } from 'node:fs/promises'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
// Resolve the installed binary without importing electron's auto-download entrypoint.
const electronPackage = dirname(createRequire(import.meta.url).resolve('electron/package.json'))
const electron = await realpath(join(electronPackage, 'dist', (await readFile(join(electronPackage, 'path.txt'), 'utf8')).trim()))

const project = fileURLToPath(new URL('../../', import.meta.url))
const [mode = 'transport', signed, unsigned, publisher, old] = process.argv.slice(2)
assert.ok(['transport', 'integrity', 'windows-signed'].includes(mode), 'Mode must be transport, integrity or windows-signed')
if (mode === 'windows-signed') {
  assert.equal(process.platform, 'win32', 'Windows signed-update qualification requires a native Windows runner')
  assert.ok(signed && unsigned && publisher && old,
    'Usage: node scripts/verify/verify-update-qualification.mjs windows-signed <signed.exe> <unsigned.exe> <publisher CN or DN> <old.exe> (both .blockmap siblings required)')
  await Promise.all([signed, unsigned, old, signed + '.blockmap', old + '.blockmap'].map(file => realpath(file)))
}
const evidence = join(project, '.build', 'update-qualification')
await mkdir(evidence, { recursive: true })
const root = await mkdtemp(join(evidence, mode + '-'))
await mkdir(join(root, 'runtime'))
await build({ entryPoints: [join(project, 'test/fixtures/update-' + (mode === 'transport' ? 'transport' : 'signed') + '.mjs')],
  outfile: join(root, 'fixture.cjs'), bundle: true, platform: 'node', format: 'cjs', packages: 'external' })
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/KEY|SECRET|TOKEN|PASSWORD|^NODE_OPTIONS$|^ELECTRON_RUN_AS_NODE$/iu.test(name)))
const child = spawn(electron, [join(root, 'fixture.cjs')], {
  env: { ...environment, DSH_UPDATE_TEST_ROOT: root, DSH_UPDATE_SIGNED: signed ? resolve(signed) : '',
    DSH_UPDATE_UNSIGNED: unsigned ? resolve(unsigned) : '', DSH_UPDATE_PUBLISHER: publisher ?? '',
    DSH_UPDATE_OLD: old ? resolve(old) : '', DSH_UPDATE_INTEGRITY_ONLY: mode === 'integrity' ? '1' : '' }, stdio: 'inherit', windowsHide: true
})
const timeoutMs = Number(process.env.DSH_UPDATE_TEST_TIMEOUT_MS ?? 180_000)
assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 180_000,
  'DSH_UPDATE_TEST_TIMEOUT_MS must be an integer from 1000 through 180000')
let timedOut = false
let launchError
let termination = Promise.resolve()
child.once('error', error => { launchError = error.message })
const deadline = setTimeout(() => {
  timedOut = true
  termination = process.platform === 'win32' ? new Promise((resolveTermination, reject) => {
    const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    killer.once('error', reject)
    killer.once('close', code => code === 0 ? resolveTermination() : reject(new Error('taskkill exited ' + code)))
  }) : Promise.resolve(child.kill('SIGKILL'))
}, timeoutMs)
try {
  const result = await new Promise(resolveResult => child.once('close', (code, signal) => resolveResult({ code, signal })))
  clearTimeout(deadline)
  await termination
  await writeFile(join(root, 'process.json'), JSON.stringify({ ...result, timedOut, launchError, platform: process.platform, arch: process.arch }, null, 2) + '\n')
  assert.equal(launchError, undefined)
  assert.equal(timedOut, false, 'Qualification timed out')
  assert.equal(result.code, 0, 'Qualification failed; evidence: ' + root)
  const report = JSON.parse(await readFile(join(root, 'result.json'), 'utf8'))
  assert.equal(report.passed, true)
  console.log('UPDATE_QUALIFICATION_RESULT ' + root)
} finally {
  clearTimeout(deadline)
  await termination
  await rm(join(root, 'runtime'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
