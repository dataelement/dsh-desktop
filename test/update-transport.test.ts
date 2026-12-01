import { execFile as execFileCallback } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

const execFile = promisify(execFileCallback)
it.each(['transport', 'integrity'])('qualifies %s through actual Electron and locked updater', async mode => {
  const result = await execFile(process.execPath, [resolve('scripts/verify/verify-update-qualification.mjs'), mode], {
    timeout: 35_000, maxBuffer: 2_000_000, env: { ...process.env, DSH_UPDATE_TEST_TIMEOUT_MS: '25000' }
  })
  const directory = result.stdout.match(/UPDATE_QUALIFICATION_RESULT (.+)/)?.[1]?.trim()
  if (!directory) throw new Error('Missing native qualification evidence: ' + result.stdout + result.stderr)
  const report: unknown = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'))
  expect(report).toEqual(expect.objectContaining({ passed: true, platform: process.platform }))
  if (mode === 'integrity') {
    expect(report).toEqual(expect.objectContaining({ signatureQualification: false, syntheticPayloads: true,
      installerExecuted: false, cases: expect.arrayContaining(['corrupt-transfer-hash-rejected-cache-cleared',
        'explicit-retry-valid-hash-ready', 'multipart-range-reconstruction', 'single-range-reconstruction',
        'missing-old-blockmap-full-fallback', 'rejected-range-full-fallback']) }))
  }
}, 40_000)
