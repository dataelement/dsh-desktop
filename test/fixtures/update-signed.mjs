/** Native Windows NSIS qualification. Supplied executables are downloaded and verified, never executed. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile as execFileCallback } from 'node:child_process'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import updaterModule from 'electron-updater'
import updaterPackage from 'electron-updater/package.json'
import runtimePackage from 'builder-util-runtime/package.json'
import { UpdateHttpExecutor } from '../../src/main/update/http-executor'
import { setUpdateHttpExecutor } from '../../src/main/update/upstream-api'
import { artifactDigest, createArtifactUpdateServer } from './update-artifact-server.mjs'
import { releasePublisherAcceptsSignature } from '../../scripts/verify/authenticode-publisher.mjs'

const integrityOnly = process.env.DSH_UPDATE_INTEGRITY_ONLY === '1'
if (!integrityOnly) assert.equal(process.platform, 'win32', 'Authenticode qualification must run natively on Windows')
const root = process.env.DSH_UPDATE_TEST_ROOT
assert.ok(root)
app.setPath('userData', join(root, 'runtime', 'electron'))
const report = { passed: false, cases: [], installerExecuted: false, platform: process.platform,
  arch: process.arch, electron: process.versions.electron, updater: updaterPackage.version, builderUtilRuntime: runtimePackage.version, fixtures: [],
  signatureQualification: !integrityOnly, syntheticPayloads: integrityOnly }
const { NsisUpdater } = updaterModule
async function main() {
  await app.whenReady()
  report.baselineUnsigned = integrityOnly
  report.baselineKind = integrityOnly ? 'synthetic-integrity-only' : 'supplied-signed-baseline'
  report.historicalSignedUpgradeQualified = false
  if (process.env.DSH_UPDATE_PREPARATION_REPORT) {
    const preparation = JSON.parse(await readFile(process.env.DSH_UPDATE_PREPARATION_REPORT, 'utf8'))
    assert.equal(preparation.prepared, true, 'Fixture preparation must succeed')
    assert.equal(preparation.publisher, process.env.DSH_UPDATE_PUBLISHER)
    assert.equal(typeof preparation.baselineUnsigned, 'boolean')
    report.baselineUnsigned = preparation.baselineUnsigned
    report.baselineKind = preparation.baselineKind
    report.preparation = preparation
  }
  if (integrityOnly) {
    const old = Buffer.concat(Array.from({ length: 8 }, (_, i) => Buffer.alloc(8192, i)))
    const next = Buffer.from(old)
    next.fill(42, 8192, 16384)
    next.fill(43, 40960, 49152)
    const oldPath = join(root, 'runtime', 'old.exe')
    const newPath = join(root, 'runtime', 'new.exe')
    for (const [file, bytes] of [[oldPath, old], [newPath, next]]) {
      await writeFile(file, bytes)
      const chunks = Array.from({ length: 8 }, (_, i) => bytes.subarray(i * 8192, (i + 1) * 8192))
      await writeFile(file + '.blockmap', gzipSync(JSON.stringify({ version: '2', files: [{ name: 'file', offset: 0,
        sizes: chunks.map(chunk => chunk.length), checksums: chunks.map(chunk => createHash('sha256').update(chunk).digest('base64')) }] })))
    }
    process.env.DSH_UPDATE_SIGNED = newPath
    process.env.DSH_UPDATE_UNSIGNED = oldPath
    process.env.DSH_UPDATE_OLD = oldPath
  }
  const server = await createArtifactUpdateServer({ signed: process.env.DSH_UPDATE_SIGNED,
    unsigned: process.env.DSH_UPDATE_UNSIGNED, old: process.env.DSH_UPDATE_OLD,
    signedBlockmap: process.env.DSH_UPDATE_SIGNED + '.blockmap', oldBlockmap: process.env.DSH_UPDATE_OLD + '.blockmap' })
  if (!integrityOnly) {
    if (report.preparation) {
      assert.equal(report.preparation.inputs.signed.sha512, server.artifacts.signed.sha512)
      assert.equal(report.preparation.inputs.unsigned.sha512, server.artifacts.unsigned.sha512)
      assert.equal(report.preparation.inputs.baseline.sha512, server.artifacts.old.sha512)
    }
    const execFile = promisify(execFileCallback)
    const { stdout } = await execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$signed = Get-AuthenticodeSignature -LiteralPath $env:DSH_UPDATE_SIGNED; $unsigned = Get-AuthenticodeSignature -LiteralPath $env:DSH_UPDATE_UNSIGNED; $old = Get-AuthenticodeSignature -LiteralPath $env:DSH_UPDATE_OLD; @{ oldStatus = [int]$old.Status; oldSubject = $old.SignerCertificate.Subject; signedStatus = [int]$signed.Status; signedSubject = $signed.SignerCertificate.Subject; unsignedStatus = [int]$unsigned.Status; unsignedSubject = $unsigned.SignerCertificate.Subject } | ConvertTo-Json -Compress'], { timeout: 20_000 })
    report.authenticodeInputs = JSON.parse(stdout.replace(/^﻿/u, '').trim())
    const publisher = process.env.DSH_UPDATE_PUBLISHER
    const described = (status, subject) => `status ${status}, subject ${subject || 'none'}`
    // Windows can report Valid for a catalog or other embedded signer. The updater
    // still rejects that file unless the signer is the packaged publisher.
    assert.equal(releasePublisherAcceptsSignature(report.authenticodeInputs.signedStatus, report.authenticodeInputs.signedSubject, publisher), true,
      `Signed fixture must verify as the release publisher (${described(report.authenticodeInputs.signedStatus, report.authenticodeInputs.signedSubject)})`)
    assert.equal(releasePublisherAcceptsSignature(report.authenticodeInputs.unsignedStatus, report.authenticodeInputs.unsignedSubject, publisher), false,
      `Unsigned fixture must not verify as the release publisher (${described(report.authenticodeInputs.unsignedStatus, report.authenticodeInputs.unsignedSubject)})`)
    if (report.baselineUnsigned) {
      assert.equal(releasePublisherAcceptsSignature(report.authenticodeInputs.oldStatus, report.authenticodeInputs.oldSubject, publisher), false,
        `Unsigned baseline must not verify as the release publisher (${described(report.authenticodeInputs.oldStatus, report.authenticodeInputs.oldSubject)})`)
    } else {
      assert.equal(report.authenticodeInputs.oldStatus, 0, 'Signed baseline must have a trusted valid Authenticode signature')
    }
  }
  const fixtures = []
  const forbidden = () => { throw new Error('Installer execution, quit and relaunch are forbidden in qualification') }
  async function fixture(publisher = process.env.DSH_UPDATE_PUBLISHER, differential = false, multipleRanges = true) {
    const directory = join(root, 'runtime', 'case-' + fixtures.length)
    await mkdir(directory)
    const config = join(directory, 'app-update.yml')
    await writeFile(config, JSON.stringify({ ...(!integrityOnly ? { publisherName: [publisher] } : {}), updaterCacheDirName: 'cache' }))
    const updater = new NsisUpdater(undefined, { version: '1.0.0', name: 'update-qualification', isPackaged: true,
      appUpdateConfigPath: config, userDataPath: directory, baseCachePath: directory,
      whenReady: async () => {}, quit: forbidden, relaunch: forbidden, onQuit: forbidden })
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.disableWebInstaller = true
    updater.disableDifferentialDownload = !differential
    updater.quitAndInstall = forbidden
    updater.doInstall = forbidden
    const logs = []
    const errors = []
    let downloaded = 0
    updater.logger = Object.fromEntries(['info', 'warn', 'error', 'debug'].map(level => [level, value => logs.push(String(value))]))
    setUpdateHttpExecutor(updater, new UpdateHttpExecutor())
    updater.on('error', error => errors.push(error.code))
    updater.on('update-downloaded', () => { downloaded++ })
    updater.setFeedURL({ provider: 'generic', url: server.url, channel: 'nightly', useMultipleRangeRequest: multipleRanges })
    const f = { updater, directory, logs, errors, downloaded: () => downloaded }
    fixtures.push(f)
    return f
  }
  async function check(f) {
    const start = server.requests.length
    const result = await f.updater.checkForUpdates()
    assert.equal(result.updateInfo.version, '1.0.1-nightly.1')
    assert.equal(server.requests.length - start, 1, 'A check must only read metadata')
    assert.ok(server.requests.at(-1).path.endsWith('.yml'))
    assert.equal(result.downloadPromise, null)
  }
  async function rejected(f, code) {
    await check(f)
    await assert.rejects(f.updater.downloadUpdate(), { code })
    assert.ok(f.errors.includes(code))
    assert.equal(f.downloaded(), 0)
    assert.equal(f.updater.installerPath, null)
    const cache = await readdir(join(f.directory, 'cache'), { recursive: true })
    assert.ok(!cache.some(file => file.endsWith('.exe')), 'Rejected payloads must be removed from cache')
  }
  async function ready(f) {
    const paths = await f.updater.downloadUpdate()
    assert.equal(paths.length, 1)
    assert.equal(await artifactDigest(paths[0]), server.artifacts.signed.sha512)
    assert.ok(f.downloaded() > 0)
    assert.equal(f.updater.installerPath, paths[0])
  }
  try {
    if (!integrityOnly) {
      server.select('signed')
      const wrong = await fixture('CN=Not the release publisher')
      await rejected(wrong, 'ERR_UPDATER_INVALID_SIGNATURE')
      report.cases.push('valid-hash-wrong-publisher-rejected-cache-cleared')
      server.select('unsigned')
      const unsigned = await fixture()
      await rejected(unsigned, 'ERR_UPDATER_INVALID_SIGNATURE')
      report.cases.push('valid-hash-unsigned-rejected-cache-cleared')
      server.select('signed')
      await check(unsigned)
      await ready(unsigned)
      report.cases.push('explicit-retry-after-signature-rejection-ready')
    }
    server.select('signed', true)
    const corrupt = await fixture()
    await rejected(corrupt, 'ERR_CHECKSUM_MISMATCH')
    report.cases.push('corrupt-transfer-hash-rejected-cache-cleared')
    server.select('signed')
    await check(corrupt)
    assert.equal(corrupt.downloaded(), 0, 'Checking after rejection must not download or mark ready')
    await ready(corrupt) // Explicit retry on the same real updater instance.
    report.cases.push(integrityOnly ? 'explicit-retry-valid-hash-ready' : 'explicit-retry-valid-signature-ready')
    const before = server.requests.length
    await ready(corrupt)
    assert.equal(server.requests.length, before, 'Validated downloaded cache must be reused')
    report.cases.push('validated-cache-reused')
    for (const [name, multipleRanges, fault] of [
      ['multipart-range-reconstruction', true], ['single-range-reconstruction', false],
      ['missing-old-blockmap-full-fallback', true, 'missing-old-blockmap'],
      ['rejected-range-full-fallback', true, 'reject-ranges']
    ]) {
      const f = await fixture(process.env.DSH_UPDATE_PUBLISHER, true, multipleRanges)
      await mkdir(join(f.directory, 'cache'))
      await copyFile(server.artifacts.old.file, join(f.directory, 'cache', 'installer.exe'))
      server.select('signed', false, fault)
      const start = server.requests.length
      await check(f)
      await ready(f)
      const requests = server.requests.slice(start)
      const payloads = requests.filter(r => r.path.endsWith('.exe'))
      assert.ok(requests.some(r => r.path.endsWith('1.0.0.exe.blockmap')))
      assert.ok(requests.some(r => r.path.endsWith('1.0.1-nightly.1.exe.blockmap')))
      if (!fault) {
        assert.ok(payloads.length > 0 && payloads.every(r => r.range), 'Full fallback cannot pass range qualification')
        assert.equal(payloads.some(r => r.range.includes(',')), multipleRanges)
        assert.ok(payloads.reduce((bytes, r) => bytes + r.bytes, 0) < server.artifacts.signed.size,
          'Differential fixture must reuse old bytes')
      } else {
        assert.equal(payloads.filter(r => !r.range).length, 1)
        assert.equal(payloads.at(-1).bytes, server.artifacts.signed.size)
        if (fault === 'reject-ranges') assert.ok(payloads.some(r => r.range))
      }
      report.cases.push(name)
      report.fixtures.push({ name, requests })
    }
    assert.deepEqual(server.failures, [])
    for (const artifact of Object.values(server.artifacts)) assert.equal(await artifactDigest(artifact.file), artifact.sha512)
    report.passed = true
  } finally {
    await server.close()
    // Paths are operator-provided, not copied into the portable evidence report.
    report.inputs = Object.fromEntries(Object.entries(server.artifacts).map(([key, value]) => [key, { size: value.size, sha512: value.sha512 }]))
    report.requests = server.requests
    report.errors = fixtures.map(f => f.errors)
    await writeFile(join(root, 'result.json'), JSON.stringify(report, null, 2) + '\n')
  }
}
main().then(() => app.exit(0), async error => {
  console.error(error)
  await writeFile(join(root, 'failure.txt'), String(error.stack ?? error))
  app.exit(1)
})
