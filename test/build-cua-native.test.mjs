import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import {
  archName,
  matchingArchitecture,
  vswhereArguments,
  developerEnvironmentCommand,
  decodeUnicodeCommandOutput,
  parseDeveloperEnvironment,
  verifyBuiltBinary
} from '../scripts/release/build-cua-native.cjs'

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

it('keeps Chinese paths from the UTF-16 Visual Studio environment', () => {
  const text = [
    '--- dsh native build environment ---',
    'TEMP=C:\\Users\\张三\\AppData\\Local\\Temp',
    'INCLUDE=C:\\用户\\include',
    ''
  ].join('\r\n')
  const buffer = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
  expect(buffer.subarray(2).toString('utf8')).not.toContain('张三')
  const environment = parseDeveloperEnvironment(decodeUnicodeCommandOutput(buffer))
  expect(environment.TEMP).toBe('C:\\Users\\张三\\AppData\\Local\\Temp')
  expect(environment.INCLUDE).toBe('C:\\用户\\include')
  const command = developerEnvironmentCommand('C:\\Program Files\\Microsoft Visual Studio\\VC\\Auxiliary\\Build\\vcvarsall.bat', 'x64')
  expect(command.slice(0, 4)).toEqual(['/u', '/d', '/s', '/c'])
  expect(command[4]).toContain('1>&2')
  expect(vswhereArguments('Microsoft.VisualStudio.Component.VC.Tools.x86.x64')).toContain('-utf8')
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
