import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const manifest = require('../package.json')
const development = require('../electron-builder.linux-dev.cjs')
const production = require('../electron-builder.linux.cjs')

describe('Linux native packaging', () => {
  it('accepts both channels with the installed builder schema', async () => {
    const { validateConfiguration } = require('app-builder-lib/out/util/config/config.js')
    for (const config of [production, development]) {
      await expect(validateConfiguration(config, { isEnabled: false })).resolves.toBeUndefined()
    }
  })

  it('requires the matching native runtime before building either channel', () => {
    for (const name of ['package:linux:x64', 'package:dev:linux:x64']) {
      expect(manifest.scripts[name]).toMatch(new RegExp('^node scripts/verify/verify-target[.]mjs linux x64 && npm run build && electron-builder --linux deb AppImage --x64 --publish never'))
    }
    expect(manifest.scripts['package:dev:linux:x64']).toContain('--config electron-builder.linux-dev.cjs')
    expect(manifest.scripts['package:linux:x64']).toContain('--config electron-builder.linux.cjs')
  })

  it('stamps local builds with their commit so installs and artifacts stay traceable', () => {
    const stamp = execFileSync(process.execPath, ['scripts/release/local-build-version.mjs'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      encoding: 'utf8'
    }).trim()
    expect(stamp).toMatch(/^\d+\.\d+\.\d+\+local\.\d{12}\.[0-9a-f]{7}$/)
    expect(manifest.scripts['package:linux:x64:local']).toContain('--config.extraMetadata.version=$(node scripts/release/local-build-version.mjs)')
  })

  it('ships deb and AppImage with a stable executable and retains every runtime gate', () => {
    expect(manifest.build.linux).toMatchObject({
      executableName: 'dsh-desktop',
      maintainer: 'DataElement',
      category: 'Utility',
      syncDesktopName: true,
      icon: 'build/icons'
    })
    expect(manifest.build.linux.target).toEqual([
      { target: 'deb', arch: ['x64'] },
      { target: 'AppImage', arch: ['x64'] }
    ])
    expect(manifest.build.linux.artifactName).toBe('dsh-desktop-linux-${arch}-${version}.${ext}')
    expect(manifest.build.afterPack).toBe('scripts/release/after-pack.cjs')
    expect(manifest.build.asarUnpack).toContain('node_modules/@deepseek-ai/libreoffice-kit-*/**/*')
  })

  it('declares the t64 dependency names current Ubuntu installs and the AppImage sandbox fallback', () => {
    expect(manifest.build.deb.depends).toEqual(expect.arrayContaining([
      'libgtk-3-0t64 | libgtk-3-0',
      'libatspi2.0-0t64 | libatspi2.0-0'
    ]))
    expect(manifest.build.appImage.executableArgs).toEqual(['--no-sandbox'])
    expect(existsSync(new URL('../build/icons/512x512.png', import.meta.url))).toBe(true)
  })

  it('keeps development executable and desktop identity separate', () => {
    expect(development.appId).not.toBe(manifest.build.appId)
    expect(development.linux.executableName).toBe('dsh-desktop-dev')
    expect(development.extraMetadata.dshDesktopChannel).toBe('development')
    expect(development.linux.target).toEqual(manifest.build.linux.target)
    expect(development.afterPack).toBe(manifest.build.afterPack)
  })
})
