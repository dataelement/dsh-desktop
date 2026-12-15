import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { archName, matchingArchitecture, verifyBuiltBinary } from '../scripts/release/build-cua-native.cjs'

it('names electron-builder architectures', () => {
  expect(archName('arm64')).toBe('arm64')
  expect(archName(3)).toBe('arm64')
  expect(archName(1)).toBe('x64')
  expect(() => archName(4)).toThrow(/unsupported architecture/)
})

it('accepts a Mach-O or PE file only for the requested architecture', () => {
  const macho = Buffer.alloc(8)
  macho.writeUInt32LE(0xfeedfacf, 0)
  macho.writeUInt32LE(0x100000c, 4)
  expect(matchingArchitecture(macho, { platform: 'darwin', arch: 'arm64' })).toBe(true)
  expect(matchingArchitecture(macho, { platform: 'darwin', arch: 'x64' })).toBe(false)
  const pe = Buffer.alloc(128)
  pe.writeUInt16LE(0x5a4d, 0)
  pe.writeUInt32LE(64, 0x3c)
  pe.writeUInt32LE(0x4550, 64)
  pe.writeUInt16LE(0x8664, 68)
  expect(matchingArchitecture(pe, { platform: 'win32', arch: 'x64' })).toBe(true)
  expect(matchingArchitecture(pe, { platform: 'win32', arch: 'arm64' })).toBe(false)
})

it('rejects a binary whose record, architecture, or LibreOffice Kit SDK does not match', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-cua-native-'))
  const binary = join(directory, 'dsh-cua-animator')
  const record = join(directory, 'dsh-cua-animator.json')
  const bytes = Buffer.alloc(8)
  bytes.writeUInt32LE(0xfeedfacf, 0)
  bytes.writeUInt32LE(0x100000c, 4)
  await writeFile(binary, bytes)
  await writeFile(record, JSON.stringify({
    platform: 'darwin-arm64',
    sha256: createHash('sha256').update(bytes).digest('hex')
  }))
  expect(() => verifyBuiltBinary(binary, record, { platform: 'darwin', arch: 'arm64' })).not.toThrow()
  const mismatched = JSON.parse(await readFile(record, 'utf8'))
  mismatched.sdk = '0.0.0'
  await writeFile(record, JSON.stringify(mismatched))
  expect(() => verifyBuiltBinary(binary, record, { platform: 'darwin', arch: 'arm64' }, { kitVersion: '0.2.5' }))
    .toThrow(/LibreOffice Kit SDK 0.0.0/)
})
