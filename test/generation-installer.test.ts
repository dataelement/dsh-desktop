import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { approveBuilds, recordPendingBuilds } from '../node_modules/@deepseek-ai/dsh-plugin-manager/lib/types/build-approval.js'
import {
  generationBuildApprovals,
  installGeneration,
  pinnedGitBuildApproval,
  verifyGenerationPeers
} from '../packages/dsh-desktop-market-installer/generations/installer'
import { listGenerations, registryLayout } from '../packages/dsh-desktop-market-installer/generations/registry'

/**
 * Promotion and hoist cases use stubbed installs. Workspace isolation and exact
 * archive script consent also exercise the pinned pnpm with real local packages;
 * packaged Windows acceptance remains covered by the native smoke workflow.
 */
describe('the generation installer', () => {
  const homes: string[] = []

  async function freshHome(): Promise<string> {
    const home = await mkdtemp(join(tmpdir(), 'dsh-geninstall-'))
    homes.push(home)
    return home
  }

  afterEach(async () => {
    await Promise.all(homes.map((home) => rm(home, { recursive: true, force: true })))
    homes.length = 0
  })

  /** Populate a staging node_modules the way pnpm would, then hand back success. */
  function stubInstall(
    layout: (dir: string) => Promise<void>
  ): (stagingDir: string) => Promise<{ code: number; output: string }> {
    return async (stagingDir: string) => {
      await layout(stagingDir)
      return { code: 0, output: 'Done in 4.2s' }
    }
  }

  it('accepts only explicit safe build approvals from the Profile workspace', () => {
    const sha = 'a'.repeat(40)
    expect(generationBuildApprovals([
      'packages:',
      '  - .',
      'allowBuilds:',
      '  cloudflared: true',
      '  ignored-package: false',
      "  '@linxin666/dsh-remote-web-ui@git+https://github.com/zhu1090093659/dsh-web.git': true",
      `  "@linxin666/dsh-remote-web-ui@https://codeload.github.com/zhu1090093659/dsh-web/tar.gz/${sha}": true`,
      '  ../../outside: true',
      '  arbitrary key: true',
      '  placeholder: set this to true or false',
      ''
    ].join('\r\n'))).toEqual([
      'cloudflared',
      '@linxin666/dsh-remote-web-ui@git+https://github.com/zhu1090093659/dsh-web.git',
      `@linxin666/dsh-remote-web-ui@https://codeload.github.com/zhu1090093659/dsh-web/tar.gz/${sha}`
    ])
  })

  it('reads flow YAML, comments, and exact registry version identities without widening consent', () => {
    expect(generationBuildApprovals(`
allowBuilds: { 'esbuild@0.25.12': true, '@scope/native@1.2.3-beta.1': true, refused: false } # decisions
nested:
  allowBuilds:
    unsafe: true
`)).toEqual(['esbuild@0.25.12', '@scope/native@1.2.3-beta.1'])
    expect(generationBuildApprovals(`allowBuilds:
  plain: true # explicit approval
  'native@^1.0.0': true
  'native@*': true
  'native@latest': true
  'native@v1.0.0': true
  'native@1.0.0 || other': true
  quoted: 'true'
  numeric: 1
  nested:
    unsafe: true
`)).toEqual(['plain'])
    expect(generationBuildApprovals('nested:\n  allowBuilds:\n    unsafe: true\n')).toEqual([])
  })

  it.each([true, false])('preserves exact build-metadata registry decisions (%s) when staging', async allowed => {
    const home = await freshHome()
    const profile = join(home, 'profiles', 'web')
    await mkdir(profile, { recursive: true })
    const identity = '@scope/native@1.0.0-beta.1+build.42'
    const policy = `allowBuilds: { '${identity}': ${allowed}, 'native@v1.0.0+build.42': true }\n`
    await writeFile(join(profile, 'pnpm-workspace.yaml'), policy)
    expect(generationBuildApprovals(policy)).toEqual(allowed ? [identity] : [])
    let stagedPolicy = ''
    await installGeneration({
      dshHome: home, pluginSpec: '@scope/native@1.0.0-beta.1+build.42',
      nodeExecutablePath: 'node', pnpmEntryPath: 'pnpm',
      runInstall: async directory => {
        stagedPolicy = await readFile(join(directory, 'pnpm-workspace.yaml'), 'utf8')
        return { code: 1, output: 'fixture stopped after policy inspection' }
      }
    })
    expect(stagedPolicy).toContain(`  "${identity}": ${allowed}`)
    expect(stagedPolicy).not.toContain('native@v1.0.0')
    expect(stagedPolicy).not.toContain('"@scope/native":')
  })

  it.each([
    'allowBuilds: { native: true, native: false }',
    'allowBuilds: { native: true }\nallowBuilds: { other: true }',
    'allowBuilds: [native]',
    'allowBuilds: { native: true',
    'allowBuilds: &policy { native: true }',
    'policy: &policy { native: true }\nallowBuilds: *policy',
    'allowBuilds: { native: &decision true }',
    'allowBuilds:\n  native: true\n  nested:\n    inherited: *missing'
  ])('rejects malformed or ambiguous build policy instead of forwarding consent (%s)', policy => {
    expect(() => generationBuildApprovals(policy)).toThrow()
  })

  it('does not run pnpm or publish a generation when the Profile build policy is invalid', async () => {
    const home = await freshHome()
    const profile = join(home, 'profiles', 'web')
    await mkdir(profile, { recursive: true })
    await writeFile(join(profile, 'pnpm-workspace.yaml'), 'allowBuilds: &policy { native: true }\n')
    let ran = false
    const result = await installGeneration({
      dshHome: home, pluginSpec: 'native@1.0.0', nodeExecutablePath: 'node', pnpmEntryPath: 'pnpm',
      runInstall: async () => { ran = true; return { code: 0, output: '' } }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('anchors or aliases')
    expect(ran).toBe(false)
    expect(await listGenerations(home)).toEqual([])
  })

  it('only forwards content-bound file approvals without deriving broader package consent', () => {
    const directory = `native@file:source/${'a'.repeat(64)}`
    const archive = `native@file:source/${'b'.repeat(64)}.tgz`
    expect(generationBuildApprovals(`allowBuilds:
  '${directory}': true
  '${archive}': true
  'native@file:/temporary/source/native': true
  'native@file:../../mutable.tgz': true
  native: false
`)).toEqual([directory, archive])
  })

  it('round-trips exact archive script consent through Profile and real pnpm 10.34.5', async () => {
    const home = await freshHome()
    const source = join(home, 'fixture')
    const profileName = 'script-approval'
    const profile = join(home, 'profiles', profileName)
    const archive = join(home, 'fixture.tgz')
    const witness = join(home, 'lifecycle-witness')
    const pnpm = join(import.meta.dirname, '..', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
    expect(execFileSync(process.execPath, [pnpm, '--version'], { encoding: 'utf8' }).trim()).toBe('10.34.5')
    await mkdir(source, { recursive: true })
    await mkdir(profile, { recursive: true })
    await writeFile(join(source, 'package.json'), JSON.stringify({
      name: 'dsh-script-consent-fixture', version: '1.0.0',
      scripts: { postinstall: 'node postinstall.cjs' }
    }))
    const pack = () => execFileSync(process.execPath, [pnpm, 'pack', '--out', archive], { cwd: source, encoding: 'utf8' })
    await writeFile(join(source, 'postinstall.cjs'), "require('node:fs').appendFileSync(process.env.DSH_SCRIPT_WITNESS, 'ran\\n')")
    pack()
    const install = (pluginSpec = archive) => installGeneration({
      dshHome: home, profile: profileName, pluginSpec, expectedPluginName: 'dsh-script-consent-fixture',
      nodeExecutablePath: process.execPath, pnpmEntryPath: pnpm, strictDepBuilds: true,
      environment: { ...process.env, DSH_SCRIPT_WITNESS: witness }
    })
    const first = await install()
    expect(first.ok).toBe(false)
    const identity = first.detail?.match(/dsh-script-consent-fixture@file:source\/[a-f0-9]{64}\.tgz/u)?.[0]
    expect(identity).toBeDefined()
    await expect(readFile(witness)).rejects.toMatchObject({ code: 'ENOENT' })
    const workspace = join(profile, 'pnpm-workspace.yaml')
    // Use the manager's actual pending/approval serialization, including flow YAML.
    const pending = await recordPendingBuilds(profile, first.detail ?? '')
    expect(pending).toEqual([identity])
    await approveBuilds(profile, pending)
    expect(generationBuildApprovals(await readFile(workspace, 'utf8'))).toEqual([identity])
    const approved = await install()
    expect(approved, approved.detail).toMatchObject({ ok: true })
    expect(await readFile(witness, 'utf8')).toBe('ran\n')
    await rm(witness)
    // Identical bytes at another origin cannot borrow this source's consent.
    const otherArchive = join(home, 'other-origin.tgz')
    await writeFile(otherArchive, await readFile(archive))
    const otherOrigin = await install(otherArchive)
    expect(otherOrigin.ok).toBe(false)
    expect(otherOrigin.detail).not.toContain(identity)
    await expect(readFile(witness)).rejects.toMatchObject({ code: 'ENOENT' })
    // Same name/version and origin, different bytes must request new consent.
    await writeFile(join(source, 'changed.txt'), 'different bytes')
    pack()
    const changed = await install()
    expect(changed.ok).toBe(false)
    expect(changed.detail).not.toContain(identity)
    await expect(readFile(witness)).rejects.toMatchObject({ code: 'ENOENT' })
    const changedIdentity = changed.detail?.match(/dsh-script-consent-fixture@file:source\/[a-f0-9]{64}\.tgz/u)?.[0]
    expect(changedIdentity).toBeDefined()
    await writeFile(workspace, 'allowBuilds:\n  "' + changedIdentity + '": false\n')
    const refused = await install()
    // An explicit refusal permits installation, but never its lifecycle script.
    expect(refused, refused.detail).toMatchObject({ ok: true })
    await expect(readFile(witness)).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30000)

  it('copies a linked archive before hashing and installing, isolating later source edits', async () => {
    const home = await freshHome()
    const archive = join(home, 'original.tgz')
    const alias = join(home, 'alias.tar.gz')
    await writeFile(archive, 'original archive bytes')
    // File symlinks require elevated privileges on some Windows runners.
    if (process.platform !== 'win32') await symlink(archive, alias)
    const result = await installGeneration({
      dshHome: home, pluginSpec: process.platform === 'win32' ? archive : alias, nodeExecutablePath: 'node', pnpmEntryPath: 'pnpm',
      runInstall: async staging => {
        const sources = await readdir(join(staging, 'source'))
        expect(sources).toHaveLength(1)
        expect(sources[0]).toMatch(/^[a-f0-9]{64}\.tgz$/u)
        const snapshot = join(staging, 'source', sources[0] ?? '')
        expect((await lstat(snapshot)).isSymbolicLink()).toBe(false)
        await writeFile(archive, 'changed after staging')
        expect(await readFile(snapshot, 'utf8')).toBe('original archive bytes')
        return { code: 1, output: 'fixture stopped after snapshot inspection' }
      }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('fixture stopped after snapshot inspection')
  })

  it('derives pnpm 10 git prepare keys only from a matching repository approval', () => {
    const sha = 'a'.repeat(40)
    const spec = `github:zhu1090093659/dsh-web#${sha}&path:/packages/dsh-remote-web-ui`
    const stable = '@linxin666/dsh-remote-web-ui@git+https://github.com/zhu1090093659/dsh-web.git'
    const exact = `@linxin666/dsh-remote-web-ui@git+ssh://git@github.com/zhu1090093659/dsh-web.git#${sha}&path:/packages/dsh-remote-web-ui`

    expect(pinnedGitBuildApproval('@linxin666/dsh-remote-web-ui', spec, [stable])).toBe(exact)
    expect(pinnedGitBuildApproval('@linxin666/dsh-remote-web-ui', spec, [
      '@linxin666/dsh-remote-web-ui'
    ])).toBeUndefined()
    expect(pinnedGitBuildApproval('@linxin666/dsh-remote-web-ui', spec, [
      '@linxin666/dsh-remote-web-ui@git+https://github.com/other/repo.git'
    ])).toBeUndefined()
  })

  it.each([undefined, 'packages:\n  - .\n', 'allowBuilds:\n  esbuild: false\n'])(
    'isolates staging from ancestor workspaces without approvals (%s)',
    async (profileWorkspace) => {
      const home = await freshHome()
      const ancestor = join(home, 'profiles', '.generations')
      const ancestorYaml = 'packages:\n  - .\nallowBuilds:\n  unsafe: true\n'
      await mkdir(ancestor, { recursive: true })
      await writeFile(join(ancestor, 'pnpm-workspace.yaml'), ancestorYaml)
      if (profileWorkspace !== undefined) {
        const profile = join(home, 'profiles', 'web')
        await mkdir(profile, { recursive: true })
        await writeFile(join(profile, 'pnpm-workspace.yaml'), profileWorkspace)
      }
      const result = await installGeneration({
        dshHome: home,
        pluginSpec: 'isolated-plugin@1.0.0',
        expectedPluginName: 'isolated-plugin',
        nodeExecutablePath: process.execPath,
        pnpmEntryPath: '/unused',
        runInstall: stubInstall(async (staging) => {
          const policy = await readFile(join(staging, 'pnpm-workspace.yaml'), 'utf8')
          expect(policy).toContain('packages:\n  - .\n')
          if (profileWorkspace?.includes('esbuild: false')) {
            expect(policy).toContain('\"esbuild\": false')
          } else {
            expect(policy).not.toContain('allowBuilds:')
          }
          expect(policy).not.toContain('unsafe')
          const pkg = join(staging, 'node_modules', 'isolated-plugin')
          await mkdir(pkg, { recursive: true })
          await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: 'isolated-plugin', version: '1.0.0' }))
        })
      })
      expect(result.ok).toBe(true)
      expect(await readFile(join(ancestor, 'pnpm-workspace.yaml'), 'utf8')).toBe(ancestorYaml)
    }
  )

  it('installs with real pnpm inside an ancestor workspace without modifying it (#747)', async () => {
    const home = await freshHome()
    const ancestor = join(home, 'profiles', '.generations')
    const source = join(home, 'fixture-plugin')
    await mkdir(ancestor, { recursive: true })
    await mkdir(source, { recursive: true })
    const ancestorYaml = 'packages:\n  - .\n'
    const ancestorManifest = JSON.stringify({ name: 'ancestor-workspace', private: true })
    await writeFile(join(ancestor, 'pnpm-workspace.yaml'), ancestorYaml)
    await writeFile(join(ancestor, 'package.json'), ancestorManifest)
    await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'isolated-plugin', version: '1.0.0', main: 'index.js' }))
    await writeFile(join(source, 'index.js'), 'module.exports = 42')
    const result = await installGeneration({
      dshHome: home,
      pluginSpec: `file:${source}`,
      expectedPluginName: 'isolated-plugin',
      nodeExecutablePath: process.execPath,
      pnpmEntryPath: join(import.meta.dirname, '..', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
    })
    expect(result).toMatchObject({ ok: true, generation: { pluginName: 'isolated-plugin', version: '1.0.0' } })
    expect(await readFile(join(ancestor, 'pnpm-workspace.yaml'), 'utf8')).toBe(ancestorYaml)
    expect(await readFile(join(ancestor, 'package.json'), 'utf8')).toBe(ancestorManifest)
    await expect(readFile(join(ancestor, 'pnpm-lock.yaml'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(join(ancestor, 'node_modules', 'isolated-plugin', 'package.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 15000)

  it('forwards Profile build approvals into the isolated pnpm staging workspace', async () => {
    const home = await freshHome()
    const profile = join(home, 'profiles', 'web')
    await mkdir(profile, { recursive: true })
    await writeFile(
      join(profile, 'pnpm-workspace.yaml'),
      [
        'packages:',
        '  - .',
        'allowBuilds:',
        '  cloudflared: true',
        "  '@linxin666/dsh-remote-web-ui@git+https://github.com/zhu1090093659/dsh-web.git': true",
        '  esbuild: false',
        'patchedDependencies:',
        '  unsafe: ./outside.patch',
        ''
      ].join('\n')
    )

    const result = await installGeneration({
      dshHome: home,
      pluginSpec: 'github:zhu1090093659/dsh-web#path:/packages/dsh-remote-web-ui',
      expectedPluginName: '@linxin666/dsh-remote-web-ui',
      nodeExecutablePath: 'node',
      pnpmEntryPath: 'pnpm',
      runInstall: stubInstall(async (staging) => {
        const stagedPolicy = await readFile(join(staging, 'pnpm-workspace.yaml'), 'utf8')
        expect(stagedPolicy).toContain('"cloudflared": true')
        expect(stagedPolicy).toContain(
          '"@linxin666/dsh-remote-web-ui@git+https://github.com/zhu1090093659/dsh-web.git": true'
        )
        expect(stagedPolicy).not.toContain('git+ssh://')
        expect(stagedPolicy).toContain('\"esbuild\": false')
        expect(stagedPolicy).not.toContain('patchedDependencies')

        const pkg = join(staging, 'node_modules', '@linxin666', 'dsh-remote-web-ui')
        await mkdir(pkg, { recursive: true })
        await writeFile(
          join(pkg, 'package.json'),
          JSON.stringify({ name: '@linxin666/dsh-remote-web-ui', version: '0.3.11' })
        )
        await writeFile(join(staging, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
      })
    })

    expect(result.ok).toBe(true)
  })

  it('pins the staging workspace to the registry the market read from (#337)', async () => {
    const home = await freshHome()
    let npmrc = ''
    const result = await installGeneration({
      dshHome: home,
      pluginSpec: 'demo-plugin@2.1.0',
      nodeExecutablePath: 'node',
      pnpmEntryPath: 'pnpm',
      registry: 'https://mirrors.cloud.tencent.com/npm',
      runInstall: stubInstall(async (staging) => {
        npmrc = await readFile(join(staging, '.npmrc'), 'utf8')
        const pkg = join(staging, 'node_modules', 'demo-plugin')
        await mkdir(pkg, { recursive: true })
        await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: 'demo-plugin', version: '2.1.0' }))
        await writeFile(join(staging, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
      })
    })

    expect(result.ok).toBe(true)
    expect(npmrc).toContain('registry=https://mirrors.cloud.tencent.com/npm/')
    // The settings the promotion rename depends on are still there.
    expect(npmrc).toContain('node-linker=hoisted')
    expect(npmrc).toContain('side-effects-cache=false')
  })

  it('does not reuse pre-approval generation bytes when the same lockfile is rebuilt', async () => {
    const home = await freshHome()
    let built = false
    const options = {
      dshHome: home, pluginSpec: 'demo@1.0.0', nodeExecutablePath: 'node', pnpmEntryPath: 'pnpm',
      runInstall: stubInstall(async staging => {
        const pkg = join(staging, 'node_modules', 'demo')
        await mkdir(pkg, { recursive: true })
        await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0' }))
        await writeFile(join(pkg, 'built.txt'), String(built))
        await writeFile(join(staging, 'pnpm-lock.yaml'), 'same-lock')
      })
    }
    const previous = await installGeneration(options)
    const profile = join(home, 'profiles', 'web')
    await mkdir(profile, { recursive: true })
    await writeFile(join(profile, 'pnpm-workspace.yaml'), 'allowBuilds:\n  node-pty: true\n')
    built = true
    const approved = await installGeneration({ ...options, strictDepBuilds: true })
    expect(approved.ok).toBe(true)
    expect(approved.generation?.id).not.toBe(previous.generation?.id)
    expect(await readFile(join(approved.generation!.directory, 'node_modules', 'demo', 'built.txt'), 'utf8')).toBe('true')
    const mismatch = await installGeneration({ ...options, expectedVersion: '2.0.0' })
    expect(mismatch.ok).toBe(false)
    expect(mismatch.detail).toContain('ERR_RESOLVED_VERSION_MISMATCH')
  })

  it('leaves the staging registry unpinned when the caller resolved none', async () => {
    const home = await freshHome()
    let npmrc = ''
    await installGeneration({
      dshHome: home,
      pluginSpec: 'demo-plugin@2.1.0',
      nodeExecutablePath: 'node',
      pnpmEntryPath: 'pnpm',
      runInstall: stubInstall(async (staging) => {
        npmrc = await readFile(join(staging, '.npmrc'), 'utf8')
        const pkg = join(staging, 'node_modules', 'demo-plugin')
        await mkdir(pkg, { recursive: true })
        await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: 'demo-plugin', version: '2.1.0' }))
        await writeFile(join(staging, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
      })
    })

    expect(npmrc).not.toContain('registry=')
  })

  it("reports pnpm's error code rather than the staging path that follows it (#337)", async () => {
    const home = await freshHome()
    const result = await installGeneration({
      dshHome: home,
      pluginSpec: 'dshmarket@1.45.0',
      nodeExecutablePath: 'node',
      pnpmEntryPath: 'pnpm',
      runInstall: async () => ({
        code: 1,
        output: [
          'Progress: resolved 1, reused 0, downloaded 0, added 0',
          'ERR_PNPM_NO_MATCHING_VERSION  No matching version found for dshmarket@1.45.0 while fetching it from https://registry.npmmirror.com/',
          '',
          'This error happened while installing a direct dependency of /tmp/.generations/staging/bfeb523f',
          'The latest release of dshmarket is "1.44.0".'
        ].join('\n')
      })
    })

    expect(result.ok).toBe(false)
    expect(result.detail).toContain('ERR_PNPM_NO_MATCHING_VERSION')
    expect(result.detail).toContain('registry.npmmirror.com')
    expect(result.detail).not.toContain('This error happened while installing')
  })

  it('promotes a clean install into a generation and records its metadata', async () => {
    const home = await freshHome()
    const result = await installGeneration({
      dshHome: home,
      pluginSpec: 'demo-plugin@2.1.0',
      nodeExecutablePath: 'node',
      pnpmEntryPath: 'pnpm',
      runInstall: stubInstall(async (staging) => {
        const pkg = join(staging, 'node_modules', 'demo-plugin')
        await mkdir(pkg, { recursive: true })
        await writeFile(
          join(pkg, 'package.json'),
          JSON.stringify({ name: 'demo-plugin', version: '2.1.0' })
        )
        await writeFile(join(staging, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
      })
    })

    expect(result.ok).toBe(true)
    expect(result.generation?.pluginName).toBe('demo-plugin')
    expect(result.generation?.version).toBe('2.1.0')
    expect(result.generation?.id).toMatch(/^demo-plugin\+2\.1\.0\+[0-9a-f]{12}$/u)

    const onDisk = await listGenerations(home)
    expect(onDisk.map((generation) => generation.pluginName)).toEqual(['demo-plugin'])
  })

  it('hoists every host singleton out of the generation, declared or not', async () => {
    const home = await freshHome()
    const result = await installGeneration({
      dshHome: home,
      pluginSpec: '@scope/widget',
      nodeExecutablePath: 'node',
      pnpmEntryPath: 'pnpm',
      runInstall: stubInstall(async (staging) => {
        const modules = join(staging, 'node_modules')
        // the plugin itself
        await mkdir(join(modules, '@scope', 'widget'), { recursive: true })
        await writeFile(
          join(modules, '@scope', 'widget', 'package.json'),
          JSON.stringify({ name: '@scope/widget', version: '1.0.0' })
        )
        // a private dep it legitimately owns — must survive
        await mkdir(join(modules, 'lodash'), { recursive: true })
        await writeFile(join(modules, 'lodash', 'index.js'), '')
        // an unmet peer pnpm dropped in — must be hoisted
        await mkdir(join(modules, 'react'), { recursive: true })
        await writeFile(join(modules, 'react', 'index.js'), '')
        // a transitive @deepseek-ai package pnpm installed privately — hoisted
        await mkdir(join(modules, '@deepseek-ai', 'schemastery'), { recursive: true })
        await writeFile(join(modules, '@deepseek-ai', 'schemastery', 'index.js'), '')
        // Conflicting hoisted installs can leave private host packages inside a
        // dependency's own node_modules. Those must be removed too, not hidden
        // from a top-level-only scan.
        await mkdir(join(modules, 'lodash', 'node_modules', 'react-dom'), { recursive: true })
        await writeFile(join(modules, 'lodash', 'node_modules', 'react-dom', 'index.js'), '')
        await mkdir(
          join(modules, 'lodash', 'node_modules', '@deepseek-ai', 'cordis'),
          { recursive: true }
        )
        await writeFile(
          join(modules, 'lodash', 'node_modules', '@deepseek-ai', 'cordis', 'index.js'),
          ''
        )
        await writeFile(join(staging, 'pnpm-lock.yaml'), 'x\n')
      })
    })

    expect(result.ok).toBe(true)
    expect(result.hoisted?.sort()).toEqual([
      '@deepseek-ai/cordis',
      '@deepseek-ai/schemastery',
      'react',
      'react-dom'
    ])

    const generationModules = join(result.generation!.directory, 'node_modules')
    expect(await readFile(join(generationModules, 'lodash', 'index.js'), 'utf8')).toBe('')
    await expect(readFile(join(generationModules, 'react', 'index.js'))).rejects.toThrow()
    await expect(
      readFile(join(generationModules, '@deepseek-ai', 'schemastery', 'index.js'))
    ).rejects.toThrow()
    await expect(
      readFile(join(generationModules, 'lodash', 'node_modules', 'react-dom', 'index.js'))
    ).rejects.toThrow()
    await expect(
      readFile(
        join(
          generationModules,
          'lodash',
          'node_modules',
          '@deepseek-ai',
          'cordis',
          'index.js'
        )
      )
    ).rejects.toThrow()
  })

  it('keeps an @deepseek-ai plugin in its own generation while hoisting its host singletons', async () => {
    // The singleton pattern covers the whole @deepseek-ai scope, which once
    // removed the plugin itself: migration then failed with ENOENT on its
    // package.json and rolled the Profile back.
    const home = await freshHome()
    const plugin = '@deepseek-ai/dsh-subagent-demo'
    const result = await installGeneration({
      dshHome: home,
      pluginSpec: `${plugin}@0.1.0`,
      expectedPluginName: plugin,
      nodeExecutablePath: 'node',
      pnpmEntryPath: 'pnpm',
      runInstall: stubInstall(async (staging) => {
        const modules = join(staging, 'node_modules')
        await writeFile(join(staging, 'package.json'), JSON.stringify({ dependencies: { [plugin]: '0.1.0' } }))
        await mkdir(join(modules, plugin), { recursive: true })
        await writeFile(join(modules, plugin, 'package.json'), JSON.stringify({ name: plugin, version: '0.1.0' }))
        await mkdir(join(modules, '@deepseek-ai', 'schemastery'), { recursive: true })
        await writeFile(join(modules, '@deepseek-ai', 'schemastery', 'index.js'), '')
        // A nested copy of the plugin's own name is still a private host package.
        await mkdir(join(modules, 'lodash', 'node_modules', plugin), { recursive: true })
        await writeFile(join(modules, 'lodash', 'package.json'), JSON.stringify({ name: 'lodash', version: '4.0.0' }))
        await writeFile(join(modules, 'lodash', 'node_modules', plugin, 'index.js'), '')
        await writeFile(join(staging, 'pnpm-lock.yaml'), 'x\n')
      })
    })

    expect(result.ok, result.detail).toBe(true)
    expect(result.hoisted?.sort()).toEqual(['@deepseek-ai/dsh-subagent-demo', '@deepseek-ai/schemastery'])
    const generation = result.generation!
    const generationModules = join(generation.directory, 'node_modules')
    expect(JSON.parse(await readFile(join(generationModules, plugin, 'package.json'), 'utf8')).name).toBe(plugin)
    await expect(readFile(join(generationModules, 'lodash', 'node_modules', plugin, 'index.js'))).rejects.toThrow()
    await expect(readFile(join(generationModules, '@deepseek-ai', 'schemastery', 'index.js'))).rejects.toThrow()
    expect(await verifyGenerationPeers(home, generation)).toEqual({ ok: true, problems: [] })
  })

  it('fails without promoting when pnpm exits non-zero', async () => {
    const home = await freshHome()
    const result = await installGeneration({
      dshHome: home,
      pluginSpec: 'broken',
      nodeExecutablePath: 'node',
      pnpmEntryPath: 'pnpm',
      runInstall: async () => ({ code: 1, output: 'ERR_PNPM_FETCH_404  GET https://... 404' })
    })

    expect(result.ok).toBe(false)
    expect(result.detail).toContain('ERR_PNPM_FETCH_404')
    expect(await listGenerations(home)).toEqual([])
    // staging is cleaned, not left behind
    const staging = registryLayout(home).staging
    const { readdir } = await import('node:fs/promises')
    expect(await readdir(staging).catch(() => [])).toEqual([])
  })

  it('reuses an existing generation when the inputs are identical', async () => {
    const home = await freshHome()
    const install = () =>
      installGeneration({
        dshHome: home,
        pluginSpec: 'stable@1.0.0',
        nodeExecutablePath: 'node',
        pnpmEntryPath: 'pnpm',
        runInstall: stubInstall(async (staging) => {
          const pkg = join(staging, 'node_modules', 'stable')
          await mkdir(pkg, { recursive: true })
          await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: 'stable', version: '1.0.0' }))
          await writeFile(join(staging, 'pnpm-lock.yaml'), 'identical\n')
        })
      })

    const first = await install()
    const second = await install()
    expect(first.generation?.id).toBe(second.generation?.id)
    expect(await listGenerations(home)).toHaveLength(1)
  })

  it('rejects a linked package tree without following or deleting its external target', async () => {
    const home = await freshHome()
    const external = join(home, 'outside-generation')
    await mkdir(external, { recursive: true })
    await writeFile(join(external, 'sentinel.txt'), 'keep me\n', 'utf8')

    const result = await installGeneration({
      dshHome: home,
      pluginSpec: 'linked-tree@1.0.0',
      nodeExecutablePath: 'node',
      pnpmEntryPath: 'pnpm',
      runInstall: stubInstall(async (staging) => {
        const modules = join(staging, 'node_modules')
        const plugin = join(modules, 'linked-tree')
        await mkdir(plugin, { recursive: true })
        await writeFile(
          join(plugin, 'package.json'),
          JSON.stringify({ name: 'linked-tree', version: '1.0.0' })
        )
        await symlink(
          external,
          join(modules, 'linked-dependency'),
          process.platform === 'win32' ? 'junction' : 'dir'
        )
        await writeFile(join(staging, 'pnpm-lock.yaml'), 'linked\n')
      })
    })

    expect(result.ok).toBe(false)
    expect(result.detail).toMatch(/generation package tree is not self-contained/u)
    expect(await readFile(join(external, 'sentinel.txt'), 'utf8')).toBe('keep me\n')
    expect(await listGenerations(home)).toEqual([])
  })

  it('fails peer validation when a required host singleton cannot resolve', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'missing-peer')
    const plugin = join(directory, 'node_modules', 'peer-plugin')
    await mkdir(plugin, { recursive: true })
    await writeFile(
      join(plugin, 'package.json'),
      JSON.stringify({
        name: 'peer-plugin',
        version: '1.0.0',
        peerDependencies: { '@deepseek-ai/cordis': '*' }
      })
    )

    const result = await verifyGenerationPeers(home, {
      id: 'missing-peer',
      pluginName: 'peer-plugin',
      version: '1.0.0',
      directory
    })
    expect(result.ok).toBe(false)
    expect(result.problems).toContain('@deepseek-ai/cordis does not resolve from the installation closure')
  })

  it('fails peer validation when the root package identity does not match generation metadata', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'wrong-root')
    const plugin = join(directory, 'node_modules', 'expected-plugin')
    await mkdir(plugin, { recursive: true })
    await writeFile(
      join(plugin, 'package.json'),
      JSON.stringify({ name: 'different-plugin', version: '1.0.0' })
    )

    const result = await verifyGenerationPeers(home, {
      id: 'wrong-root',
      pluginName: 'expected-plugin',
      version: '1.0.0',
      directory
    })

    expect(result.ok).toBe(false)
    expect(result.problems).toContain(
      'plugin package manifest name does not match generation metadata: different-plugin != expected-plugin'
    )
  })

  it('accepts host singletons inside the closure, rejects private copies, and permits optional missing dependencies', async () => {
    const home = await freshHome()
    const closureReact = join(home, 'profiles', 'node_modules', 'react')
    await mkdir(closureReact, { recursive: true })
    await writeFile(join(closureReact, 'package.json'), JSON.stringify({ name: 'react', main: 'index.js' }))
    await writeFile(join(closureReact, 'index.js'), 'export default {}\n')

    const goodDirectory = join(home, 'profiles', '.generations', 'live', 'good-peer')
    const goodPlugin = join(goodDirectory, 'node_modules', 'good-plugin')
    await mkdir(goodPlugin, { recursive: true })
    await writeFile(
      join(goodPlugin, 'package.json'),
      JSON.stringify({
        name: 'good-plugin',
        version: '1.0.0',
        dependencies: { react: '*' },
        optionalDependencies: { 'missing-optional-dependency': '*' },
        peerDependencies: { '@deepseek-ai/optional': '*' },
        peerDependenciesMeta: { '@deepseek-ai/optional': { optional: true } }
      })
    )
    const good = await verifyGenerationPeers(home, {
      id: 'good-peer',
      pluginName: 'good-plugin',
      version: '1.0.0',
      directory: goodDirectory
    })
    expect(good).toEqual({ ok: true, problems: [] })

    const badDirectory = join(home, 'profiles', '.generations', 'live', 'bad-peer')
    const badPlugin = join(badDirectory, 'node_modules', 'bad-plugin')
    const privateReact = join(badDirectory, 'node_modules', 'react')
    await mkdir(badPlugin, { recursive: true })
    await mkdir(privateReact, { recursive: true })
    await writeFile(
      join(badPlugin, 'package.json'),
      JSON.stringify({ name: 'bad-plugin', version: '1.0.0', dependencies: { react: '*' } })
    )
    await writeFile(join(privateReact, 'package.json'), JSON.stringify({ name: 'react', main: 'index.js' }))
    await writeFile(join(privateReact, 'index.js'), 'module.exports = {}\n')
    const bad = await verifyGenerationPeers(home, {
      id: 'bad-peer',
      pluginName: 'bad-plugin',
      version: '1.0.0',
      directory: badDirectory
    })
    expect(bad.ok).toBe(false)
    expect(bad.problems).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/private host singleton react is present/u),
        expect.stringMatching(/react resolves outside the installation closure/u)
      ])
    )
  })

  it('accepts named Harness fallback links without trusting the rest of the checkout', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'linked-host')
    const plugin = join(directory, 'node_modules', 'root-plugin')
    const closure = join(home, 'profiles', 'node_modules')
    const checkout = join(home, 'checkout', 'node_modules')
    const provided = ['react', '@deepseek-ai/cordis', 'shared-util']
    await mkdir(plugin, { recursive: true })
    await writeFile(join(plugin, 'package.json'), JSON.stringify({
      name: 'root-plugin', dependencies: Object.fromEntries(provided.map(name => [name, '*']))
    }))
    for (const name of provided) {
      const target = join(checkout, name)
      await mkdir(target, { recursive: true })
      await mkdir(join(closure, name, '..'), { recursive: true })
      await writeFile(join(target, 'package.json'), JSON.stringify({ name, main: 'index.js' }))
      await writeFile(join(target, 'index.js'), 'module.exports = {}')
      await symlink(target, join(closure, name), 'junction')
    }
    const generation = { id: 'linked-host', pluginName: 'root-plugin', version: '1.0.0', directory }
    expect(await verifyGenerationPeers(home, generation)).toEqual({ ok: true, problems: [] })

    // A different React inside the plugin must still fail, even when the host
    // has provided a valid React link to that same checkout.
    const privateReact = join(plugin, 'node_modules', 'react')
    await mkdir(privateReact, { recursive: true })
    await writeFile(join(privateReact, 'package.json'), JSON.stringify({ name: 'react', main: 'index.js' }))
    await writeFile(join(privateReact, 'index.js'), 'module.exports = {}')
    const privateResult = await verifyGenerationPeers(home, generation)
    expect(privateResult.ok).toBe(false)
    expect(privateResult.problems).toEqual(expect.arrayContaining([
      expect.stringMatching(/private host singleton react is present/u)
    ]))
    await rm(join(plugin, 'node_modules'), { recursive: true })

    // Nor may a provided package's entry escape into an arbitrary sibling.
    const sibling = join(checkout, 'unrelated.js')
    await writeFile(sibling, 'module.exports = {}')
    await mkdir(join(checkout, 'escaped-util'), { recursive: true })
    await writeFile(join(checkout, 'escaped-util', 'package.json'), JSON.stringify({
      name: 'escaped-util', main: 'index.js'
    }))
    await symlink(sibling, join(checkout, 'escaped-util', 'index.js'))
    await symlink(join(checkout, 'escaped-util'), join(closure, 'escaped-util'), 'junction')
    await writeFile(join(plugin, 'package.json'), JSON.stringify({
      name: 'root-plugin', dependencies: { 'escaped-util': '*' }
    }))
    const escaped = await verifyGenerationPeers(home, generation)
    expect(escaped.problems).toContain(
      `escaped-util resolves outside the generation and installation closure: ${await realpath(sibling)}`
    )
  })

  it('resolves removed host peers from a separate installation without Profile links (#744)', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'host-fallback')
    const plugin = join(directory, 'node_modules', 'root-plugin')
    const host = join(home, 'separate-installation', 'node_modules')
    const name = '@deepseek-ai/host-peer'
    const entry = join(host, '@deepseek-ai', 'dsh', 'lib', 'bin.js')
    await mkdir(plugin, { recursive: true })
    await mkdir(join(host, name), { recursive: true })
    await writeFile(join(host, name, 'package.json'), JSON.stringify({ name, main: 'index.js' }))
    await writeFile(join(host, name, 'index.js'), 'module.exports = {}')
    await writeFile(join(plugin, 'package.json'), JSON.stringify({ name: 'root-plugin', peerDependencies: { [name]: '*' } }))
    const generation = { id: 'host-fallback', pluginName: 'root-plugin', version: '1.0.0', directory }
    expect((await verifyGenerationPeers(home, generation)).ok).toBe(false)
    expect(await verifyGenerationPeers(home, generation, { dshEntryPath: entry })).toEqual({ ok: true, problems: [] })
    // Ordinary peers remain plugin-owned, even if the host happens to ship them.
    const ordinary = join(host, 'ordinary-peer')
    await mkdir(ordinary, { recursive: true })
    await writeFile(join(ordinary, 'package.json'), JSON.stringify({ name: 'ordinary-peer', main: 'index.js' }))
    await writeFile(join(ordinary, 'index.js'), 'module.exports = {}')
    await writeFile(join(plugin, 'package.json'), JSON.stringify({ name: 'root-plugin', peerDependencies: { 'ordinary-peer': '*' } }))
    expect((await verifyGenerationPeers(home, generation, { dshEntryPath: entry })).problems).toContain(
      'ordinary-peer does not resolve from the generation or installation closure'
    )
  })

  it('validates current host entries when legacy Profile links point at an older installation', async () => {
    const home = await freshHome()
    const checkout = join(home, 'current-installation')
    const dshEntryPath = join(checkout, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
    const directory = join(checkout, '.generations', 'plugin')
    const plugin = join(directory, 'node_modules', 'root-plugin')
    const name = '@deepseek-ai/dsh-llm'
    const oldPackage = join(home, 'old-installation', 'node_modules', name)
    const currentPackage = join(checkout, 'node_modules', name)
    for (const root of [oldPackage, currentPackage]) {
      await mkdir(root, { recursive: true })
      await writeFile(join(root, 'package.json'), JSON.stringify({ name, main: 'index.js' }))
      await writeFile(join(root, 'index.js'), 'module.exports = {}')
    }
    const closure = join(home, 'profiles', 'node_modules')
    await mkdir(join(closure, '@deepseek-ai'), { recursive: true })
    await symlink(oldPackage, join(closure, name), 'junction')
    await mkdir(plugin, { recursive: true })
    await writeFile(join(plugin, 'package.json'), JSON.stringify({ name: 'root-plugin', peerDependencies: { [name]: '*' } }))
    const generation = { id: 'plugin', pluginName: 'root-plugin', version: '1.0.0', directory }
    expect((await verifyGenerationPeers(home, generation)).ok).toBe(false)
    expect(await verifyGenerationPeers(home, generation, { dshEntryPath })).toEqual({ ok: true, problems: [] })

    // Merely being in the current checkout does not authorize arbitrary dependencies.
    const other = join(checkout, 'node_modules', 'unrelated')
    await mkdir(other, { recursive: true })
    await writeFile(join(other, 'package.json'), JSON.stringify({ name: 'unrelated', main: 'index.js' }))
    await writeFile(join(other, 'index.js'), 'module.exports = {}')
    await writeFile(join(plugin, 'package.json'), JSON.stringify({ name: 'root-plugin', dependencies: { unrelated: '*' } }))
    expect((await verifyGenerationPeers(home, generation, { dshEntryPath })).problems).toEqual([
      expect.stringContaining('unrelated resolves outside the generation and installation closure')
    ])
  })

  it('validates host singletons declared by a transitive package, not only the root plugin', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'transitive-peer')
    const modules = join(directory, 'node_modules')
    await mkdir(join(modules, 'root-plugin'), { recursive: true })
    await mkdir(join(modules, 'root-plugin', 'node_modules', 'transitive-package'), {
      recursive: true
    })
    await writeFile(
      join(modules, 'root-plugin', 'package.json'),
      JSON.stringify({
        name: 'root-plugin',
        version: '1.0.0',
        dependencies: { 'transitive-package': '1.0.0' }
      })
    )
    await writeFile(
      join(modules, 'root-plugin', 'node_modules', 'transitive-package', 'package.json'),
      JSON.stringify({
        name: 'transitive-package',
        version: '1.0.0',
        main: 'index.js',
        dependencies: { '@deepseek-ai/cordis': '*' }
      })
    )
    await writeFile(
      join(modules, 'root-plugin', 'node_modules', 'transitive-package', 'index.js'),
      'module.exports = {}\n'
    )

    const result = await verifyGenerationPeers(home, {
      id: 'transitive-peer',
      pluginName: 'root-plugin',
      version: '1.0.0',
      directory
    })
    expect(result.ok).toBe(false)
    expect(result.problems).toContain(
      'transitive-package: @deepseek-ai/cordis does not resolve from the installation closure'
    )
  })

  it('accepts type packages and subpath exports without root entries, but rejects a missing required package', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'lexical-shape')
    const modules = join(directory, 'node_modules')
    const packages = {
      'root-plugin': { dependencies: { '@types/example': '*', 'type-only': '*', 'type-extensionless': '*', 'subpaths': '*', 'esm-only': '*', 'sdk-shape': '*' },
        peerDependencies: { typescript: '*' }, peerDependenciesMeta: { typescript: { optional: true } } },
      '@types/example': { types: 'index.d.ts' },
      'type-only': { types: 'api.d.ts', exports: { '.': { types: './api.d.ts' } } },
      'type-extensionless': { types: 'index' },
      'esm-only': { exports: { '.': { types: './index.d.ts', import: './index.mjs' } } },
      subpaths: { exports: { './feature': './feature.js' } },
      'sdk-shape': { exports: { '.': './missing.js', './client': { import: './client.mjs' } } }
    }
    for (const [name, fields] of Object.entries(packages)) {
      await mkdir(join(modules, name), { recursive: true })
      await writeFile(join(modules, name, 'package.json'), JSON.stringify({ name, ...fields }))
    }
    await writeFile(join(modules, '@types/example/index.d.ts'), 'export interface Example {}')
    await writeFile(join(modules, 'type-extensionless/index.d.ts'), 'export interface Retried {}')
    await writeFile(join(modules, 'sdk-shape/client.mjs'), 'export default {}')
    await writeFile(join(modules, 'esm-only/index.mjs'), 'export default {}')
    await writeFile(join(modules, 'type-only/api.d.ts'), 'export interface Api {}')
    await writeFile(join(modules, 'subpaths/feature.js'), 'module.exports = {}')
    // An optional development peer happens to resolve above the allowed roots.
    const external = join(home, 'node_modules', 'typescript')
    await mkdir(external, { recursive: true })
    await writeFile(join(external, 'package.json'), JSON.stringify({ name: 'typescript', main: 'index.js' }))
    await writeFile(join(external, 'index.js'), 'module.exports = {}')
    const generation = { id: 'lexical-shape', pluginName: 'root-plugin', version: '1.0.0', directory }
    expect(await verifyGenerationPeers(home, generation)).toEqual({ ok: true, problems: [] })
    const externalSubpaths = join(home, 'node_modules', 'subpaths')
    await mkdir(externalSubpaths, { recursive: true })
    await writeFile(join(externalSubpaths, 'package.json'), JSON.stringify({
      name: 'subpaths', exports: { './feature': './feature.js' }
    }))
    await writeFile(join(externalSubpaths, 'feature.js'), 'module.exports = {}')
    await rm(join(modules, 'subpaths'), { recursive: true })
    expect((await verifyGenerationPeers(home, generation)).problems).toContain(
      `subpaths resolves outside the generation and installation closure: ${await realpath(join(externalSubpaths, 'feature.js'))}`
    )
    await rm(externalSubpaths, { recursive: true })
    expect((await verifyGenerationPeers(home, generation)).problems).toContain(
      'subpaths does not resolve from the generation or installation closure'
    )
  })

  it('accepts packages whose exports wildcard redirects package.json to a nested helper manifest (#745)', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'wildcard-exports')
    const modules = join(directory, 'node_modules')
    const sdkRoot = join(modules, '@modelcontextprotocol', 'sdk')
    const sdkNested = join(sdkRoot, 'dist', 'cjs')
    await mkdir(sdkNested, { recursive: true })
    await writeFile(join(sdkRoot, 'package.json'), JSON.stringify({
      name: '@modelcontextprotocol/sdk',
      version: '1.32.1',
      exports: {
        './*': './dist/cjs/*',
        './client': { import: './dist/cjs/client/index.js' }
      }
    }))
    await writeFile(join(sdkNested, 'package.json'), JSON.stringify({
      type: 'commonjs'
    }))
    await mkdir(join(sdkNested, 'client'), { recursive: true })
    await writeFile(join(sdkNested, 'client', 'index.js'), 'module.exports = {}')

    const pluginDir = join(modules, 'mcp-plugin')
    await mkdir(pluginDir, { recursive: true })
    await writeFile(join(pluginDir, 'package.json'), JSON.stringify({
      name: 'mcp-plugin',
      version: '1.0.0',
      dependencies: {
        '@modelcontextprotocol/sdk': '^1.32.1'
      }
    }))

    const generation = { id: 'wildcard-exports', pluginName: 'mcp-plugin', version: '1.0.0', directory }
    const result = await verifyGenerationPeers(home, generation)
    expect(result).toEqual({ ok: true, problems: [] })
  })

  it('validates CLI-only host peers by their executable while retaining closure checks', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'cli-peer')
    const plugin = join(directory, 'node_modules', 'root-plugin')
    const host = join(home, 'profiles', 'node_modules', '@deepseek-ai', 'dsh')
    await mkdir(plugin, { recursive: true })
    await mkdir(join(host, 'lib'), { recursive: true })
    await writeFile(join(plugin, 'package.json'), JSON.stringify({ name: 'root-plugin',
      peerDependencies: { '@deepseek-ai/dsh': '>=0.1.7-rc.2' } }))
    await writeFile(join(host, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh',
      version: '0.1.7-rc.2', type: 'module', bin: { dsh: 'lib/bin.js' } }))
    const entry = join(host, 'lib', 'bin.js')
    await writeFile(entry, 'throw new Error("validation must not execute the CLI")')
    const generation = { id: 'cli-peer', pluginName: 'root-plugin', version: '1.0.0', directory }
    expect(await verifyGenerationPeers(home, generation, { dshEntryPath: entry })).toEqual({ ok: true, problems: [] })
    await rm(entry)
    expect((await verifyGenerationPeers(home, generation)).ok).toBe(false)
    await mkdir(entry)
    expect((await verifyGenerationPeers(home, generation)).ok).toBe(false)
    await rm(entry, { recursive: true })
    await writeFile(entry, '')
    await writeFile(join(host, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh',
      main: 'missing.js', bin: { dsh: 'lib/bin.js' } }))
    expect((await verifyGenerationPeers(home, generation)).ok).toBe(false)
    await writeFile(join(host, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', bin: '../escape.js' }))
    await writeFile(join(host, '..', 'escape.js'), '')
    expect((await verifyGenerationPeers(home, generation)).ok).toBe(false)
  })

  it('does not accept a broken root entry merely because its package manifest exists', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'broken-entry')
    for (const [name, fields] of Object.entries({
      'root-plugin': { dependencies: { broken: '*' } }, broken: { main: 'missing.js' }
    })) {
      const path = join(directory, 'node_modules', name)
      await mkdir(path, { recursive: true })
      await writeFile(join(path, 'package.json'), JSON.stringify({ name, ...fields }))
    }
    const result = await verifyGenerationPeers(home, {
      id: 'broken-entry', pluginName: 'root-plugin', version: '1.0.0', directory
    })
    expect(result.problems).toContain('broken does not resolve from the generation or installation closure')
  })

  it('fails validation when a required ordinary dependency is missing', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'missing-dependency')
    const plugin = join(directory, 'node_modules', 'ordinary-plugin')
    await mkdir(plugin, { recursive: true })
    await writeFile(
      join(plugin, 'package.json'),
      JSON.stringify({
        name: 'ordinary-plugin',
        version: '1.0.0',
        dependencies: { 'missing-ordinary-dependency': '1.0.0' }
      })
    )

    const result = await verifyGenerationPeers(home, {
      id: 'missing-dependency',
      pluginName: 'ordinary-plugin',
      version: '1.0.0',
      directory
    })

    expect(result.ok).toBe(false)
    expect(result.problems).toContain(
      'missing-ordinary-dependency does not resolve from the generation or installation closure'
    )
  })

  it('rejects an ordinary dependency that a nested package resolves outside the allowed roots', async () => {
    const home = await freshHome()
    const directory = join(home, 'profiles', '.generations', 'live', 'external-dependency')
    const modules = join(directory, 'node_modules')
    const plugin = join(modules, 'external-plugin')
    const nested = join(plugin, 'node_modules', 'nested-package')
    const external = join(home, 'profiles', '.generations', 'node_modules', 'external-package')
    await mkdir(nested, { recursive: true })
    await mkdir(external, { recursive: true })
    await writeFile(
      join(plugin, 'package.json'),
      JSON.stringify({
        name: 'external-plugin',
        version: '1.0.0',
        dependencies: { 'nested-package': '1.0.0' }
      })
    )
    await writeFile(
      join(nested, 'package.json'),
      JSON.stringify({
        name: 'nested-package',
        version: '1.0.0',
        main: 'index.js',
        dependencies: { 'external-package': '1.0.0' }
      })
    )
    await writeFile(join(nested, 'index.js'), 'module.exports = {}\n')
    await writeFile(
      join(external, 'package.json'),
      JSON.stringify({ name: 'external-package', version: '1.0.0', main: 'index.js' })
    )
    await writeFile(join(external, 'index.js'), 'module.exports = {}\n')

    const result = await verifyGenerationPeers(home, {
      id: 'external-dependency',
      pluginName: 'external-plugin',
      version: '1.0.0',
      directory
    })

    expect(result.ok).toBe(false)
    const externalEntry = await realpath(join(external, 'index.js'))
    expect(result.problems).toContain(
      `nested-package: external-package resolves outside the generation and installation closure: ${externalEntry}`
    )
  })
})
