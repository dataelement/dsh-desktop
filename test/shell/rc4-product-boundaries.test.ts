import { access, readFile, readdir } from 'node:fs/promises'
import { constants } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { SAFE_MODE_BUNDLES } from '../../src/main/recovery/safe-mode-profile'

const root = join(import.meta.dirname, '../..')
const require = createRequire(import.meta.url)

describe('optional-capability product boundaries', () => {
  it('keeps Computer Use optional and out of shipped profiles, and no longer treats chat import as an optional bundle', () => {
    const official = require('@deepseek-ai/dsh-official-bundles') as {
      OPTIONAL_BUNDLES: readonly string[]
      MORE_BUNDLES: readonly string[]
      EXTENSION_BUNDLES: readonly string[]
      EXPERIMENTAL_BUNDLES: readonly string[]
      PROFILE_TEMPLATES: Record<string, { bundles: readonly string[] }>
    }
    const cua = require('@deepseek-ai/dsh-cua-bundle/package.json') as {
      dsh?: { bundle?: { platforms?: string[] } }
    }
    const cuaName = '@deepseek-ai/dsh-cua-bundle'
    expect(official.OPTIONAL_BUNDLES).toContain(cuaName)
    expect(official.EXPERIMENTAL_BUNDLES).toContain(cuaName)
    expect(official.EXTENSION_BUNDLES).toContain(cuaName)
    expect(official.MORE_BUNDLES).not.toContain(cuaName)
    expect(SAFE_MODE_BUNDLES).not.toContain(cuaName)
    for (const template of Object.values(official.PROFILE_TEMPLATES)) {
      expect(template.bundles).not.toContain(cuaName)
    }
    const chatImport = '@deepseek-ai/dsh-deepseek-chat-import'
    expect(official.OPTIONAL_BUNDLES).not.toContain(chatImport)
    expect(official.MORE_BUNDLES).not.toContain(chatImport)
    expect(SAFE_MODE_BUNDLES).not.toContain(chatImport)
    for (const template of Object.values(official.PROFILE_TEMPLATES)) {
      expect(template.bundles).not.toContain(chatImport)
    }
    expect(cua.dsh?.bundle?.platforms).toEqual(['darwin', 'win32'])
  })

  it.each(['darwin', 'win32', 'linux'])('loads only the matching native Computer Use provider on %s', async platform => {
    const manifest = require('@deepseek-ai/dsh-cua-bundle/package.json') as {
      dsh: { bundle: { patch: string } }
      optionalDependencies: Record<string, string>
    }
    const source = await readFile(join(root, 'node_modules/@deepseek-ai/dsh-cua-bundle', manifest.dsh.bundle.patch), 'utf8')
    // Use the shipped declarative platform expressions without importing native
    // providers or probing the developer desktop. Each evaluation gets only a
    // simulated platform; the registered entries themselves come from the bundle.
    const layers = parse(source, { customTags: [{
      tag: 'tag:yaml.org,2002:js',
      resolve: (expression: string) => vm.runInNewContext(expression, { process: { platform } })
    }] }) as { insert: { name: string; disabled?: boolean }[] }[]
    const rows = layers.flatMap(layer => layer.insert)
    const nativeProviders = rows.filter(row => row.name === '@deepseek-ai/dsh-cua-macos' || row.name === '@deepseek-ai/dsh-cua-windows')
    expect(nativeProviders.map(row => row.name)).toEqual(['@deepseek-ai/dsh-cua-macos', '@deepseek-ai/dsh-cua-windows'])
    for (const row of nativeProviders) expect(manifest.optionalDependencies[row.name]).toBeDefined()
    expect(nativeProviders.filter(row => row.disabled !== true).map(row => row.name)).toEqual(
      platform === 'darwin' ? ['@deepseek-ai/dsh-cua-macos'] : platform === 'win32' ? ['@deepseek-ai/dsh-cua-windows'] : []
    )
  })

  it('unpacks CUA payload directories including receipts and non-executable sidecars', async () => {
    const config = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { build: { asarUnpack: string[] } }
    const { minimatch } = require('minimatch') as { minimatch: (file: string, pattern: string) => boolean }
    const covered = (file: string) => config.build.asarUnpack.some(pattern => minimatch(file, pattern))
    for (const packageName of ['dsh-cua-macos', 'dsh-cua-windows']) {
      expect(config.build.asarUnpack).toContain('node_modules/@deepseek-ai/' + packageName + '/native/bin/**/*')
    }
    // macOS needs its receipt and complete signed .app, not just the extensionless
    // executable. Windows' declared layout also needs sidecars, not only .exe.
    for (const file of [
      'dsh-cua-macos/native/bin/darwin-arm64/current.json',
      'dsh-cua-macos/native/bin/darwin-x64/generation/DSH Computer Use.app/Contents/Info.plist',
      'dsh-cua-macos/native/bin/darwin-x64/generation/DSH Computer Use.app/Contents/MacOS/dsh-cua-native',
      'dsh-cua-macos/native/bin/darwin-x64/generation/DSH Computer Use.app/Contents/_CodeSignature/CodeResources',
      'dsh-cua-windows/native/bin/win-x64/dsh-cua-windows.exe',
      'dsh-cua-windows/native/bin/win-x64/CuaProtocol.dll',
      'dsh-cua-windows/native/bin/win-x64/cua-helper.json',
      'dsh-cua-windows/native/bin/win-x64/zh-Hans/System.CommandLine.resources.dll'
    ]) expect(covered('node_modules/@deepseek-ai/' + file), file).toBe(true)
  })

  it.runIf(process.platform === 'darwin')('covers both shipped macOS architectures and their complete signed helper applications', async () => {
    const prefix = 'node_modules/@deepseek-ai/dsh-cua-macos/native/bin'
    const config = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { build: { asarUnpack: string[] } }
    const { minimatch } = require('minimatch') as { minimatch: (file: string, pattern: string) => boolean }
    for (const architecture of ['arm64', 'x64']) {
      const directory = prefix + '/darwin-' + architecture
      const receipt = JSON.parse(await readFile(join(root, directory, 'current.json'), 'utf8')) as { bundle: string }
      expect(receipt.bundle).toMatch(/^[a-f0-9]{64}$/)
      const application = join(root, directory, receipt.bundle, 'DSH Computer Use.app/Contents')
      await access(join(application, 'MacOS/dsh-cua-native'), constants.X_OK)
      await access(join(application, 'Info.plist'))
      await access(join(application, '_CodeSignature/CodeResources'))
      const files = await readdir(join(root, directory), { recursive: true, withFileTypes: true })
      const regular = files.filter(file => file.isFile())
      expect(regular.length).toBeGreaterThan(5)
      for (const file of regular) {
        const relative = join(file.parentPath, file.name).slice(root.length + 1).replaceAll('\\', '/')
        expect(config.build.asarUnpack.some(pattern => minimatch(relative, pattern)), relative).toBe(true)
      }
    }
  })

  it.runIf(process.platform === 'win32')('ships the actual Windows helper selected by the installed provider', async () => {
    // This target-native check deliberately fails if the upstream optional package
    // omits native/bin, even when the unpack glob itself is correct.
    const { officialWindowsPayloadFiles } = require('../../scripts/cua-windows/official-payload.cjs') as { officialWindowsPayloadFiles: string[] }
    const directory = join(root, 'node_modules/@deepseek-ai/dsh-cua-windows/native/bin/win-' + process.arch)
    await access(join(directory, 'dsh-cua-windows.exe'), constants.X_OK)
    for (const file of officialWindowsPayloadFiles) await access(join(directory, file))
    await access(join(root, 'node_modules/@deepseek-ai/dsh-cua-windows/LICENSE'))
  })

  it('keeps application updates on the product feed and out of the official update modules', async () => {
    const packageJson = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
      build: { publish: { url: string }[]; asarUnpack: string[]; mac: { extendInfo: Record<string, string> } }
    }
    expect(packageJson.build.publish.map(item => item.url)).toEqual(['https://dshdesktop.com/updates/latest/'])
    expect(packageJson.build.asarUnpack).not.toContain('node_modules/@deepseek-ai/dsh-experimental-cua-macos/native/**/*')
    expect(packageJson.build.mac.extendInfo.NSScreenCaptureUsageDescription).toMatch(/Computer Use/)
    const sources = await Promise.all([
      'src/main/shell/app.ts',
      'src/main/shell/window/ipc.ts',
      'src/preload/app.ts',
      'src/host/index.ts',
      'src/main/update/update-manager.ts'
    ].map(file => readFile(join(root, file), 'utf8')))
    const combined = sources.join('\n')
    expect(combined).not.toMatch(/update-configuration|update-settings|updates\/electron-updater|desktop-stable|updatesChannel/)
    expect(combined).not.toMatch(/updates\.deepseek|electron-updater\.github/)
  })
})
