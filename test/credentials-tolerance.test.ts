import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { credentialKey, credentialRef } from '@deepseek-ai/dsh-credentials'
import CredentialsLocal, { parseCredentialsDocument } from '@deepseek-ai/dsh-credentials-local'

const validDocument = `version: 1
refs:
  TEST_API_KEY: original-ref
records:
  valid-scope/valid-id:
    kind: api-key
    key: original-record
`

const invalidEntries = [
  ['invalid record address', 'records:\n  agnes-api-key:\n    kind: api-key\n    key: fixture-secret'],
  ['invalid reference address', 'refs:\n  INVALID-REF!: fixture-secret'],
  ['non-string reference', 'refs:\n  TEST_API_KEY: 123'],
  ['empty reference', 'refs:\n  TEST_API_KEY: ""'],
  ['unknown record kind', 'records:\n  valid-scope/valid-id:\n    kind: future'],
  ['unknown record field', 'records:\n  valid-scope/valid-id:\n    kind: api-key\n    typo: fixture-secret']
] as const

describe('Credentials Local strict document boundary', () => {
  it.each(invalidEntries)('rejects %s instead of silently discarding it', (_name, section) => {
    expect(() => parseCredentialsDocument('version: 1\n' + section + '\n', 'fixture.yaml')).toThrow()
  })

  it('retains valid records and refs while reporting foreign top-level keys', () => {
    const parsed = parseCredentialsDocument(validDocument + 'foreign: fixture-value\n', 'fixture.yaml')
    expect([...parsed.refs]).toEqual([['TEST_API_KEY', 'original-ref']])
    expect([...parsed.records]).toEqual([['valid-scope/valid-id', { kind: 'api-key', key: 'original-record' }]])
    expect(parsed.ignoredKeys).toEqual(['foreign'])
  })

  it('fails plugin activation for an invalid store without rewriting it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-creds-test-'))
    const ctx = new Context()
    const filename = join(dir, '.credentials.yaml')
    const text = 'version: 1\n' + invalidEntries[0][1] + '\n'
    await writeFile(filename, text, { mode: 0o600 })
    const fiber = ctx.plugin(CredentialsLocal, { path: filename, watch: false })
    try {
      await expect(fiber).rejects.toThrow('credential key')
      expect(await readFile(filename, 'utf8')).toBe(text)
    } finally {
      await fiber.dispose()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps the last good snapshot on invalid hot reload and refuses same-key writes until repaired', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-creds-test-'))
    const ctx = new Context()
    const filename = join(dir, '.credentials.yaml')
    const warnings: string[] = []
    const removeExporter = ctx.logger.exporter({ export(message) {
      if (message.type === 'warn') warnings.push(String(message.args[0]))
    } })
    await writeFile(filename, validDocument, { mode: 0o600 })
    const fiber = ctx.plugin(CredentialsLocal, { path: filename, debounceMs: 10 })
    const ref = credentialRef('TEST_API_KEY')
    const key = credentialKey('valid-scope', 'valid-id')
    try {
      await fiber
      const credentials = ctx.credentials
      expect(await credentials.resolve(ref)).toEqual({ value: 'original-ref', source: 'file' })
      // A valid change proves the real watcher has started before testing rejection.
      await writeFile(filename, validDocument.replace('original-ref', 'watched-ref'), { mode: 0o600 })
      await expect.poll(() => credentials.resolve(ref)).toEqual({ value: 'watched-ref', source: 'file' })
      const invalid = validDocument.replace('original-ref', 'untrusted-ref') + '  orphan:\n    kind: api-key\n    key: fixture-secret\n'
      await writeFile(filename, invalid, { mode: 0o600 })
      await expect.poll(() => warnings.some(line => line.includes('keeping the last good document'))).toBe(true)
      expect(await credentials.resolve(ref)).toEqual({ value: 'watched-ref', source: 'file' })
      expect(await credentials.readRecord(key)).toEqual({ kind: 'api-key', key: 'original-record' })
      await expect(credentials.set(ref, 'replacement-ref')).rejects.toThrow('credential key')
      const mutate = vi.fn(async () => ({ kind: 'api-key' as const, key: 'replacement-record' }))
      await expect(credentials.modifyRecord(key, mutate)).rejects.toThrow('credential key')
      expect(mutate).not.toHaveBeenCalled()
      expect(await readFile(filename, 'utf8')).toBe(invalid)
      await writeFile(filename, validDocument.replace('original-ref', 'repaired-ref'), { mode: 0o600 })
      await expect.poll(() => credentials.resolve(ref)).toEqual({ value: 'repaired-ref', source: 'file' })
      await credentials.set(ref, 'saved-ref')
      expect(await credentials.resolve(ref)).toEqual({ value: 'saved-ref', source: 'file' })
      expect(await credentials.readRecord(key)).toEqual({ kind: 'api-key', key: 'original-record' })
    } finally {
      await fiber.dispose()
      await removeExporter()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
