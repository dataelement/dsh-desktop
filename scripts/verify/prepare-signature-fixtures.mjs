/** Select read-only release artifacts for native qualification; never alter signed bytes or invent a differential base. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { t as listTar } from 'tar'
import { parse } from 'yaml'
import { releasePublisherAcceptsSignature } from './authenticode-publisher.mjs'

const require = createRequire(import.meta.url)
const { computeOperations } = require('electron-updater/out/differentialDownloader/downloadPlanBuilder.js')
const logger = { info() {}, warn() {}, debug() {} }

async function digest(file) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('base64')
}

/** Read the packaged updater identity without extracting an arbitrary archive to disk. */
export async function readPackagedPublisher(archive) {
  const contents = []
  let matches = 0
  let bytes = 0
  let invalid
  const parser = listTar({ strict: true, onReadEntry(entry) {
    if (entry.path !== 'win-unpacked/resources/app-update.yml') return
    matches++
    if (entry.type !== 'File') invalid = new Error('Packaged app-update.yml must be a regular file')
    entry.on('data', chunk => {
      bytes += chunk.length
      if (bytes > 65_536) invalid = new Error('Packaged app-update.yml exceeds 64 KiB')
      else contents.push(chunk)
    })
  } })
  await pipeline(createReadStream(archive), parser)
  if (invalid) throw invalid
  assert.equal(matches, 1, 'Expected exactly one packaged app-update.yml')
  const config = parse(Buffer.concat(contents).toString('utf8'))
  const publishers = typeof config?.publisherName === 'string' ? [config.publisherName] : config?.publisherName
  assert.ok(Array.isArray(publishers) && publishers.length === 1 && typeof publishers[0] === 'string'
    && publishers[0].trim(), 'Packaged app-update.yml must configure one nonempty publisherName')
  return publishers[0]
}

async function artifact(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const executables = entries.filter(entry => entry.isFile() && entry.name.endsWith('.exe'))
  assert.equal(executables.length, 1, 'Expected exactly one installer in ' + directory)
  const executable = join(directory, executables[0].name)
  const metadata = parse(await readFile(join(directory, 'latest.yml'), 'utf8'))
  assert.ok(typeof metadata?.version === 'string' && Array.isArray(metadata.files), 'Invalid latest.yml')
  const file = metadata.files.find(item => item.url === basename(executable))
  const size = (await stat(executable)).size
  const sha512 = await digest(executable)
  assert.ok(file && file.size === size && file.sha512 === sha512, 'latest.yml does not match installer bytes')
  const blockmap = JSON.parse(gunzipSync(await readFile(executable + '.blockmap'), { maxOutputLength: 64 * 1024 * 1024 }).toString('utf8'))
  assert.ok(typeof blockmap?.version === 'string' && Array.isArray(blockmap.files) && blockmap.files.length === 1,
    'Unsupported blockmap format')
  const map = blockmap.files[0]
  assert.ok(map?.name === 'file' && map.offset === 0 && Array.isArray(map.sizes) && Array.isArray(map.checksums)
    && map.sizes.length > 0 && map.sizes.length === map.checksums.length
    && map.sizes.every(value => Number.isSafeInteger(value) && value > 0)
    && map.checksums.every(value => typeof value === 'string' && value.length > 0)
    && map.sizes.reduce((sum, value) => sum + value, 0) === size, 'Blockmap must cover the installer exactly')
  return { executable, blockmap, size, sha512, version: metadata.version }
}

/** Use the locked updater's actual plan, including checksum-size matching and operation coalescing. */
export function inspectDifferentialPlan(old, current) {
  assert.equal(old.blockmap.version, current.blockmap.version, 'Blockmap versions differ')
  const operations = computeOperations(old.blockmap, current.blockmap, logger)
  const download = operations.filter(operation => operation.kind === 1)
  const copy = operations.filter(operation => operation.kind === 0)
  const downloadBytes = download.reduce((sum, operation) => sum + operation.end - operation.start, 0)
  const copyBytes = copy.reduce((sum, operation) => sum + operation.end - operation.start, 0)
  return { downloadRanges: download.length, downloadBytes, copyBytes, fullSize: current.size,
    supported: download.length >= 2 && copyBytes > 0 && downloadBytes > 0 && downloadBytes < current.size
      && downloadBytes + copyBytes === current.size }
}

/** Prepare paths and evidence. Native Authenticode checks remain mandatory in the Electron fixture. */
export async function prepareSignatureFixtures({ signedDirectory, unsignedDirectory, previousSignedDirectory, outputDirectory }) {
  await mkdir(outputDirectory, { recursive: true })
  const report = { prepared: false, signatureQualification: false }
  try {
    const signed = await artifact(resolve(signedDirectory))
    const unsigned = await artifact(resolve(unsignedDirectory))
    assert.equal(signed.version, unsigned.version, 'Signed and unsigned artifact versions differ')
    const publisher = await readPackagedPublisher(join(unsignedDirectory, 'win-unpacked.tar.gz'))
    const baseline = previousSignedDirectory ? await artifact(resolve(previousSignedDirectory)) : unsigned
    const plan = inspectDifferentialPlan(baseline, signed)
    Object.assign(report, { baselineUnsigned: !previousSignedDirectory,
      baselineKind: previousSignedDirectory ? 'previous-signed-artifact' : 'current-unsigned-artifact',
      historicalSignedUpgradeQualified: false, publisher, version: signed.version, baselineVersion: baseline.version,
      plan, inputs: { signed: { size: signed.size, sha512: signed.sha512 },
        unsigned: { size: unsigned.size, sha512: unsigned.sha512 }, baseline: { size: baseline.size, sha512: baseline.sha512 } } })
    assert.ok(plan.supported,
      'Actual artifacts cannot qualify shared-byte multipart reconstruction; supply a previous signed artifact with a suitable blockmap (do not modify fixture bytes)')
    const config = { signed: signed.executable, unsigned: unsigned.executable, publisher, old: baseline.executable,
      baselineUnsigned: report.baselineUnsigned, baselineKind: report.baselineKind,
      preparationReport: join(resolve(outputDirectory), 'preparation.json') }
    await writeFile(join(outputDirectory, 'fixtures.json'), JSON.stringify(config, null, 2) + String.fromCharCode(10))
    report.prepared = true
    return config
  } catch (error) {
    report.failure = String(error.stack ?? error)
    throw error
  } finally {
    await writeFile(join(outputDirectory, 'preparation.json'), JSON.stringify(report, null, 2) + String.fromCharCode(10))
  }
}

/** Write the fixed CI admission record only after both native child processes and all real updater cases succeed. */
export async function finalizeQualification(evidenceDirectory, identity) {
  for (const field of ['sourceRunId', 'signedRunId', 'runId', 'runAttempt']) {
    assert.match(String(identity[field]), /^[1-9][0-9]*$/, 'Invalid qualification identity: ' + field)
  }
  assert.match(identity.headSha, /^[a-f0-9]{40,64}$/, 'Invalid qualification head SHA')
  const entries = await readdir(evidenceDirectory, { withFileTypes: true })
  async function evidence(prefix) {
    const directories = entries.filter(entry => entry.isDirectory() && entry.name.startsWith(prefix))
    assert.equal(directories.length, 1, 'Expected exactly one native evidence directory for ' + prefix)
    const directory = join(evidenceDirectory, directories[0].name)
    const processResult = JSON.parse(await readFile(join(directory, 'process.json'), 'utf8'))
    assert.equal(processResult.code, 0)
    assert.equal(processResult.signal, null)
    assert.equal(processResult.timedOut, false)
    assert.equal(processResult.platform, 'win32')
    const result = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'))
    assert.equal(result.passed, true)
    assert.equal(result.platform, 'win32')
    return result
  }
  await evidence('transport-')
  const result = await evidence('windows-signed-')
  assert.equal(result.signatureQualification, true)
  assert.equal(result.syntheticPayloads, false)
  assert.equal(result.installerExecuted, false)
  assert.equal(result.preparation?.prepared, true)
  assert.equal(result.preparation?.plan?.supported, true)
  const publisher = result.preparation?.publisher
  const signatures = result.authenticodeInputs
  assert.equal(releasePublisherAcceptsSignature(signatures?.signedStatus, signatures?.signedSubject, publisher), true)
  assert.equal(releasePublisherAcceptsSignature(signatures?.unsignedStatus, signatures?.unsignedSubject, publisher), false)
  if (result.baselineUnsigned) assert.equal(releasePublisherAcceptsSignature(signatures?.oldStatus, signatures?.oldSubject, publisher), false)
  else assert.equal(signatures?.oldStatus, 0)
  for (const name of ['valid-hash-wrong-publisher-rejected-cache-cleared', 'valid-hash-unsigned-rejected-cache-cleared',
    'explicit-retry-after-signature-rejection-ready', 'corrupt-transfer-hash-rejected-cache-cleared',
    'explicit-retry-valid-signature-ready', 'validated-cache-reused', 'multipart-range-reconstruction',
    'single-range-reconstruction', 'missing-old-blockmap-full-fallback', 'rejected-range-full-fallback']) {
    assert.ok(result.cases.includes(name), 'Missing native updater case: ' + name)
  }
  for (const [input, prepared] of [['signed', 'signed'], ['unsigned', 'unsigned'], ['old', 'baseline']]) {
    assert.equal(result.inputs[input].sha512, result.preparation.inputs[prepared].sha512, 'Input hash mismatch')
  }
  const summary = { schemaVersion: 1, passed: true, platform: 'win32', syntheticPayloads: false, signatureQualification: true,
    sourceRunId: identity.sourceRunId, signedRunId: identity.signedRunId, runId: identity.runId,
    runAttempt: identity.runAttempt, headSha: identity.headSha, baselineUnsigned: result.baselineUnsigned, baselineKind: result.baselineKind,
    historicalSignedUpgradeQualified: false, version: result.preparation.version, publisher: result.preparation.publisher,
    inputs: result.inputs }
  await writeFile(join(evidenceDirectory, 'qualification.json'), JSON.stringify(summary, null, 2) + String.fromCharCode(10))
  return summary
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [signedDirectory, unsignedDirectory, outputDirectory, previousSignedDirectory] = process.argv.slice(2)
  if (signedDirectory === '--finalize') {
    assert.ok(unsignedDirectory, 'Evidence directory is required')
    await finalizeQualification(unsignedDirectory, { sourceRunId: process.env.DSH_UPDATE_SOURCE_RUN_ID,
      signedRunId: process.env.DSH_UPDATE_SIGNED_RUN_ID, runId: process.env.GITHUB_RUN_ID,
      runAttempt: process.env.GITHUB_RUN_ATTEMPT, headSha: process.env.GITHUB_SHA })
  } else {
    assert.ok(signedDirectory && unsignedDirectory && outputDirectory,
      'Usage: prepare-signature-fixtures.mjs <signed-dir> <unsigned-dir> <output-dir> [previous-signed-dir]')
    await prepareSignatureFixtures({ signedDirectory, unsignedDirectory, outputDirectory, previousSignedDirectory })
  }
}
