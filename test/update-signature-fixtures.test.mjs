import { afterEach, beforeEach, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { c as createTar } from 'tar'
import { parse, stringify } from 'yaml'
import { releasePublisherAcceptsSignature } from '../scripts/verify/authenticode-publisher.mjs'
import { finalizeQualification, prepareSignatureFixtures, readPackagedPublisher } from '../scripts/verify/prepare-signature-fixtures.mjs'

const { buildBlockMap } = createRequire(import.meta.url)('app-builder-lib/out/targets/blockmap/blockmap')
let root
let signedDirectory
let unsignedDirectory
let outputDirectory
let original
let current
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'update-fixtures-'))
  signedDirectory = join(root, 'signed')
  unsignedDirectory = join(root, 'unsigned')
  outputDirectory = join(root, 'evidence')
  // Content-defined chunks move when random bytes change, and the two edits can
  // collapse into one download range. Constant 32 KiB chunks keep the boundaries.
  const chunkSize = 32 * 1024
  original = Buffer.alloc(8 * chunkSize, 1)
  current = Buffer.from(original)
  current.fill(2, chunkSize, 2 * chunkSize)
  current.fill(3, 5 * chunkSize, 6 * chunkSize)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

// Preparation tests use unsigned arbitrary bytes. They never claim native signature qualification.
async function artifact(directory, bytes, version = '1.0.1') {
  await mkdir(directory, { recursive: true })
  const executable = join(directory, 'setup.exe')
  await writeFile(executable, bytes)
  const metadata = await buildBlockMap(executable, 'gzip', executable + '.blockmap')
  await writeFile(join(directory, 'latest.yml'), stringify({ version, files: [{ url: 'setup.exe', size: metadata.size, sha512: metadata.sha512 }] }))
}
async function packagedIdentity(publisherName = 'CN=Fixture Publisher, O=Fixture Organization', includeConfig = true) {
  const archiveRoot = join(root, 'archive')
  await mkdir(join(archiveRoot, 'win-unpacked', 'resources'), { recursive: true })
  await writeFile(join(archiveRoot, 'win-unpacked', 'resources', includeConfig ? 'app-update.yml' : 'other.yml'), stringify({ publisherName }))
  await createTar({ cwd: archiveRoot, gzip: true, file: join(unsignedDirectory, 'win-unpacked.tar.gz') }, ['win-unpacked'])
}
async function inputs() {
  await artifact(signedDirectory, current)
  await artifact(unsignedDirectory, original)
  await packagedIdentity()
  return { signedDirectory, unsignedDirectory, outputDirectory }
}

it('uses real blockmaps and reports unsigned-current baseline without asserting signed history', async () => {
  const config = await prepareSignatureFixtures(await inputs())
  expect(config.publisher).toBe('CN=Fixture Publisher, O=Fixture Organization')
  expect(config.baselineUnsigned).toBe(true)
  expect(config.old).toBe(join(unsignedDirectory, 'setup.exe'))
  const report = JSON.parse(await readFile(config.preparationReport, 'utf8'))
  expect(report).toMatchObject({ prepared: true, signatureQualification: false, baselineUnsigned: true,
    historicalSignedUpgradeQualified: false, baselineKind: 'current-unsigned-artifact', plan: { supported: true } })
  expect(report.plan.downloadRanges).toBeGreaterThanOrEqual(2)
  expect(report.plan.copyBytes).toBeGreaterThan(0)
  expect(report.plan.copyBytes + report.plan.downloadBytes).toBe(current.length)
  expect(await readFile(config.signed)).toEqual(current)
  expect(await readFile(config.old)).toEqual(original)
})

it('prefers configured previous signed artifact without pretending preparation checked its signature', async () => {
  const options = await inputs()
  const previousSignedDirectory = join(root, 'previous')
  await artifact(previousSignedDirectory, original, '0.9.0')
  const config = await prepareSignatureFixtures({ ...options, previousSignedDirectory })
  expect(config).toMatchObject({ baselineUnsigned: false, baselineKind: 'previous-signed-artifact', old: join(previousSignedDirectory, 'setup.exe') })
  const report = JSON.parse(await readFile(config.preparationReport, 'utf8'))
  expect(report).toMatchObject({ baselineVersion: '0.9.0', signatureQualification: false })
})

it('fails and preserves evidence when actual artifacts have no reusable multipart plan', async () => {
  const options = await inputs()
  await artifact(signedDirectory, randomBytes(current.length))
  await expect(prepareSignatureFixtures(options)).rejects.toThrow(/previous signed artifact/)
  expect(JSON.parse(await readFile(join(outputDirectory, 'preparation.json'), 'utf8'))).toMatchObject({ prepared: false, baselineUnsigned: true, plan: { supported: false } })
  await expect(readFile(join(outputDirectory, 'fixtures.json'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('fails if configured previous fixture is missing instead of silently using unsigned base', async () => {
  await expect(prepareSignatureFixtures({ ...await inputs(), previousSignedDirectory: join(root, 'missing') })).rejects.toMatchObject({ code: 'ENOENT' })
})

it('rejects stale metadata and mismatched source-run versions', async () => {
  const options = await inputs()
  const metadata = join(signedDirectory, 'latest.yml')
  const parsed = parse(await readFile(metadata, 'utf8'))
  parsed.files[0].sha512 = 'stale'
  await writeFile(metadata, stringify(parsed))
  await expect(prepareSignatureFixtures(options)).rejects.toThrow(/installer bytes/)
  await artifact(signedDirectory, current, '2.0.0')
  await expect(prepareSignatureFixtures(options)).rejects.toThrow(/versions differ/)
})

it('rejects missing or ambiguous packaged publisher configuration', async () => {
  await inputs()
  await packagedIdentity(['CN=One', 'CN=Two'])
  await expect(readPackagedPublisher(join(unsignedDirectory, 'win-unpacked.tar.gz'))).rejects.toThrow(/one nonempty publisher/)
  await rm(join(root, 'archive'), { recursive: true })
  await packagedIdentity('CN=One', false)
  await expect(readPackagedPublisher(join(unsignedDirectory, 'win-unpacked.tar.gz'))).rejects.toThrow(/exactly one packaged/)
})

// These records exercise the evidence aggregator only; no synthetic record is a native qualification.
async function aggregationRecords() {
  const identity = { sourceRunId: '123', signedRunId: '123', runId: '123', runAttempt: '2', headSha: 'a'.repeat(40) }
  const status = { code: 0, signal: null, timedOut: false, platform: 'win32' }
  const input = { size: 1024, sha512: Buffer.alloc(64, 1).toString('base64') }
  const result = { passed: true, platform: 'win32', signatureQualification: true, syntheticPayloads: false,
    installerExecuted: false, baselineUnsigned: true, baselineKind: 'current-unsigned-artifact',
    authenticodeInputs: { signedStatus: 0, signedSubject: 'CN=Fixture', unsignedStatus: 2, unsignedSubject: null, oldStatus: 2, oldSubject: null },
    preparation: { prepared: true, plan: { supported: true }, version: '1.0.1', publisher: 'CN=Fixture',
      inputs: { signed: input, unsigned: input, baseline: input } },
    inputs: { signed: input, unsigned: input, old: input },
    cases: ['valid-hash-wrong-publisher-rejected-cache-cleared', 'valid-hash-unsigned-rejected-cache-cleared',
      'explicit-retry-after-signature-rejection-ready', 'corrupt-transfer-hash-rejected-cache-cleared',
      'explicit-retry-valid-signature-ready', 'validated-cache-reused', 'multipart-range-reconstruction',
      'single-range-reconstruction', 'missing-old-blockmap-full-fallback', 'rejected-range-full-fallback'] }
  for (const name of ['transport-test', 'windows-signed-test']) {
    await mkdir(join(outputDirectory, name), { recursive: true })
    await writeFile(join(outputDirectory, name, 'process.json'), JSON.stringify(status))
    await writeFile(join(outputDirectory, name, 'result.json'), JSON.stringify(name.startsWith('transport') ? { passed: true, platform: 'win32' } : result))
  }
  return { identity, result, status, record: join(outputDirectory, 'windows-signed-test', 'result.json') }
}

it('accepts a signature only when electron-updater would install it for that publisher', () => {
  expect(releasePublisherAcceptsSignature(0, 'CN=Fixture', 'CN=Fixture')).toBe(true)
  expect(releasePublisherAcceptsSignature(0, 'CN=Example Publisher', 'Example Publisher')).toBe(true)
  expect(releasePublisherAcceptsSignature(0, 'CN=Microsoft Windows, O=Microsoft Corporation, C=US', 'CN=Fixture')).toBe(false)
  expect(releasePublisherAcceptsSignature(2, null, 'CN=Fixture')).toBe(false)
})

it('admits an unsigned baseline that Windows reports as Valid for a different signer', async () => {
  const { identity, result, record } = await aggregationRecords()
  result.authenticodeInputs.unsignedStatus = 0
  result.authenticodeInputs.unsignedSubject = 'CN=Microsoft Windows, O=Microsoft Corporation, C=US'
  result.authenticodeInputs.oldStatus = 0
  result.authenticodeInputs.oldSubject = 'CN=Microsoft Windows, O=Microsoft Corporation, C=US'
  await writeFile(record, JSON.stringify(result))
  const summary = await finalizeQualification(outputDirectory, identity)
  expect(summary.passed).toBe(true)
  expect(summary.baselineUnsigned).toBe(true)
})

it('aggregates all successful evidence with exact run identity and explicit baseline scope', async () => {
  const { identity } = await aggregationRecords()
  const summary = await finalizeQualification(outputDirectory, identity)
  expect(summary).toMatchObject({ schemaVersion: 1, passed: true, platform: 'win32', signatureQualification: true,
    syntheticPayloads: false, ...identity, baselineUnsigned: true, historicalSignedUpgradeQualified: false })
  expect(JSON.parse(await readFile(join(outputDirectory, 'qualification.json'), 'utf8'))).toEqual(summary)
})

it.each(['non-native', 'synthetic', 'case-missing', 'bad-baseline', 'hash-mismatch', 'child-failed'])('does not create admission evidence for %s records', async mode => {
  const { identity, result, record, status } = await aggregationRecords()
  if (mode === 'non-native') result.platform = 'darwin'
  if (mode === 'synthetic') result.syntheticPayloads = true
  if (mode === 'case-missing') result.cases.pop()
  if (mode === 'bad-baseline') {
    result.authenticodeInputs.oldStatus = 0
    result.authenticodeInputs.oldSubject = 'CN=Fixture'
  }
  if (mode === 'hash-mismatch') result.inputs.old = { size: 1024, sha512: 'other' }
  if (mode === 'child-failed') {
    status.code = 1
    await writeFile(join(outputDirectory, 'windows-signed-test', 'process.json'), JSON.stringify(status))
  }
  await writeFile(record, JSON.stringify(result))
  await expect(finalizeQualification(outputDirectory, identity)).rejects.toThrow()
  await expect(readFile(join(outputDirectory, 'qualification.json'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('rejects invalid source-run identity before writing admission evidence', async () => {
  const { identity } = await aggregationRecords()
  await expect(finalizeQualification(outputDirectory, { ...identity, sourceRunId: '' })).rejects.toThrow(/identity/)
})

it('wires mandatory native qualification after both artifact downloads and preserves failed evidence', async () => {
  const workflow = parse(await readFile(resolve('.github/workflows/update-qualification.yml'), 'utf8'))
  expect(workflow.on.workflow_call.inputs['source-run-id'].required).toBe(true)
  expect(workflow.permissions).toEqual({ contents: 'read', actions: 'read' })
  const job = workflow.jobs['windows-update-downloads']
  expect(job['runs-on']).toBe('windows-2025')
  expect(job.if).toBeUndefined()
  const downloads = job.steps.filter(step => step.uses === 'actions/download-artifact@v4')
  expect(downloads).toHaveLength(3)
  expect(downloads.slice(0, 2).every(step => step.if === undefined)).toBe(true)
  const qualification = job.steps.find(step => step.name === 'Qualify native transport and real Authenticode updater rejections')
  expect(qualification.if).toBeUndefined()
  expect(qualification['continue-on-error']).toBeUndefined()
  expect(job.steps.at(-1)).toMatchObject({ if: 'always()', uses: 'actions/upload-artifact@v4' })
})
