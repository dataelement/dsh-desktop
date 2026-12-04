import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  cacheDesktopSources,
  checkBaseline,
  diffReport,
  parseBaseline,
  resolvedDshVersion
} from '../../scripts/upstream-baseline.mjs'

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const temporary: string[] = []

const mandatory = [
  'apps/desktop/src/mandatory-update-ipc.ts',
  'apps/desktop/src/mandatory-update-policy.ts',
  'apps/desktop/src/mandatory-update-window.ts',
  'apps/desktop/src/preload-mandatory-overlay.ts',
  'apps/desktop/src/preload-mandatory.ts'
]
const officialUpdate = [
  'apps/desktop-host/src/update-tasks.ts',
  'apps/desktop/src/preload-update-dialog.ts',
  'apps/desktop/src/update-attention.ts',
  'apps/desktop/src/settings.ts',
  'apps/desktop/src/update-channel.ts',
  'apps/desktop/src/update-coordinator.ts',
  'apps/desktop/src/update-dialog.ts',
  'apps/desktop/src/settings-file.ts',
  'apps/desktop/src/update-cleanup-log.ts',
  'apps/desktop/src/update-configuration.ts',
  'apps/desktop/src/update-error.ts',
  'apps/desktop/src/update-journal.ts',
  'apps/desktop/src/update-settings.ts',
  'apps/desktop/src/update-overlay.ts',
  'apps/desktop/src/update-presentation.ts',
  'apps/desktop/src/update-schedule.ts',
  'apps/desktop/src/update-window.ts',
  'apps/desktop/src/updates/electron-updater/channel.ts',
  'apps/desktop/src/updates/electron-updater/discard.ts'
]
const feishuAuth = ['apps/desktop/src/policy-test-auth.ts']
const productDecision = [
  'apps/desktop-host/src/cli.ts',
  'apps/desktop/src/account-backend.ts',
  'apps/desktop/src/command-installation.ts',
  'apps/desktop/src/command-management.ts',
  'apps/desktop/src/command-manager-entry.ts',
  'apps/desktop/src/preload-platform-account.ts',
  'apps/desktop/src/preload-welcome.ts',
  'apps/desktop/src/welcome-api.ts',
  'apps/desktop/src/welcome-backend.ts',
  'apps/desktop/src/welcome-window.ts'
]

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe('upstream baseline', () => {
  it('keeps the old shell base while selectively porting alpha.3 and retaining unported update groups', async () => {
    const baseline = parseBaseline(JSON.parse(await readFile(resolve(root, 'upstream-baseline.json'), 'utf8')))
    const lock = JSON.parse(await readFile(resolve(root, 'package-lock.json'), 'utf8'))
    expect(baseline.dshVersion).toBe(resolvedDshVersion(lock))
    expect(baseline.commit).toBe('9c2670d3bce5275e0d1610272958121af87787bb')
    expect(baseline.skipped).toEqual([...mandatory, ...officialUpdate, ...feishuAuth, ...productDecision].sort())
    expect(baseline.portedDshVersion).toBe('0.2.2-rc.5')
    // Transport and quit copy are now selectively ported; the rest of official updates stays skipped.
    for (const file of ['apps/desktop/src/updates/electron-updater/http-executor.ts', 'apps/desktop/src/locale.ts']) {
      expect(baseline.skipped).not.toContain(file)
      expect(baseline.modules.some(module => module.upstream.includes(file)
        && module.sourceCommit === '841f76d3c51966375ebed9b25512ebce4ac02079'
        && module.sourceDshVersion === '0.2.3-alpha.3')).toBe(true)
    }
    for (const required of ['electron-updater', 'update-configuration.ts', 'update-settings.ts', 'update-cleanup-log.ts']) {
      expect(baseline.skipped.some(file => file.includes(required))).toBe(true)
    }
    const errors = checkBaseline(baseline, { lockVersion: baseline.dshVersion, root })
    expect(errors).toEqual([])
  })

  it('allows only explicitly documented splits and keeps accidental duplicates invalid', () => {
    const baseline = sampleBaseline()
    const original = baseline.modules[0]
    if (original === undefined) throw new Error('Missing fixture module')
    const file = original.upstream[0]
    if (file === undefined) throw new Error('Missing fixture source')
    const first = { ...original, splitUpstream: [file], divergences: ['assembly'] }
    const second = { ...first, path: 'src/preload/guest-keyboard.ts', divergences: ['keyboard only'] }
    expect(parseBaseline({ ...baseline, modules: [first, second] }).modules).toHaveLength(2)
    expect(() => parseBaseline({ ...baseline, modules: [original, second] })).toThrow('重复登记')
    expect(() => parseBaseline({ ...baseline, modules: [first, { ...second, splitUpstream: undefined }] })).toThrow('重复登记')
    expect(() => parseBaseline({ ...baseline, modules: [first, { ...second, path: first.path }] })).toThrow('模块路径重复')
    expect(() => parseBaseline({ ...baseline, modules: [{ ...first, upstream: [file, file] }] })).toThrow('文件重复')
    expect(() => parseBaseline({ ...baseline, modules: [{ ...first, splitUpstream: ['other.ts'] }] })).toThrow('splitUpstream')
    expect(() => parseBaseline({ ...baseline, modules: [{ ...first, divergences: [] }] })).toThrow('splitUpstream')
    expect(() => parseBaseline({ ...baseline, modules: [first, second], skipped: [file] })).toThrow('同时出现在')
  })

  it('validates paired selective source metadata and reports it separately from global changes', () => {
    const baseline = sampleBaseline()
    const original = baseline.modules[0]
    if (original === undefined) throw new Error('Missing fixture module')
    const sourceCommit = '841f76d3c51966375ebed9b25512ebce4ac02079'
    for (const metadata of [{ sourceCommit }, { sourceDshVersion: '0.2.3-alpha.3' }, { sourceCommit: 'bad', sourceDshVersion: '0.2.3-alpha.3' }]) {
      expect(() => parseBaseline({ ...baseline, modules: [{ ...original, ...metadata }] })).toThrow()
    }
    const selective = parseBaseline({ ...baseline, modules: [{ ...original, sourceCommit, sourceDshVersion: '0.2.3-alpha.3' }] })
    const report = diffReport(new Map(), new Map(), selective)
    expect(report.changes).toEqual([])
    expect(report.selectivePorts).toEqual([{ path: original.path, sourceCommit, sourceDshVersion: '0.2.3-alpha.3', files: original.upstream }])
    expect(diffReport(new Map(), new Map(), baseline).selectivePorts).toEqual([])
  })

  it.skipIf(!process.env.DSH_UPSTREAM_SNAPSHOT)('resolves all selective sources in the supplied official snapshot', async () => {
    const snapshot = process.env.DSH_UPSTREAM_SNAPSHOT
    if (snapshot === undefined) throw new Error('Snapshot not supplied')
    const baseline = parseBaseline(JSON.parse(await readFile(resolve(root, 'upstream-baseline.json'), 'utf8')))
    const selective = baseline.modules.filter(module => module.sourceCommit !== undefined)
    expect(selective.length).toBeGreaterThan(0)
    for (const module of selective) {
      expect(module.sourceCommit).toBe('841f76d3c51966375ebed9b25512ebce4ac02079')
      for (const file of module.upstream) expect((await readFile(resolve(snapshot, file))).length).toBeGreaterThan(0)
    }
    for (const file of baseline.skipped) expect((await readFile(resolve(snapshot, file))).length).toBeGreaterThan(0)
  })

  it('fails when dshVersion does not match the lockfile', () => {
    const baseline = sampleBaseline({ dshVersion: '0.0.0' })
    const errors = checkBaseline(baseline, { lockVersion: '0.2.2-rc.1', root })
    expect(errors.map(error => error.code)).toContain('version-mismatch')
  })

  it('fails when a registered module path is missing', async () => {
    const fixture = await makeTemp()
    const baseline = sampleBaseline({ path: 'src/main/shell/missing.ts' })
    const errors = checkBaseline(baseline, { lockVersion: baseline.dshVersion, root: fixture })
    expect(errors).toEqual([
      expect.objectContaining({ code: 'missing-path', path: 'src/main/shell/missing.ts' })
    ])
  })

  it('fails when a new upstream desktop file is neither ported nor skipped', () => {
    const baseline = sampleBaseline()
    const before = new Map([['apps/desktop/src/main.ts', 'old']])
    const after = new Map([
      ['apps/desktop/src/main.ts', 'old'],
      ['apps/desktop/src/new-feature.ts', 'new']
    ])
    const report = diffReport(before, after, baseline)
    expect(report.unregistered).toEqual(['apps/desktop/src/new-feature.ts'])
    expect(report.changes).toEqual([])
    expect(report.changedUnregistered).toEqual([])
    expect(report.missingSkipped).toEqual(['apps/desktop/src/policy-test-auth.ts'])
  })

  it('lists a modified desktop file that is neither ported nor skipped', () => {
    const baseline = sampleBaseline()
    const before = new Map([
      ['apps/desktop/src/main.ts', 'old'],
      ['apps/desktop/src/locale.ts', 'old'],
      ['apps/desktop/src/policy-test-auth.ts', 'kept']
    ])
    const after = new Map([
      ['apps/desktop/src/main.ts', 'new'],
      ['apps/desktop/src/locale.ts', 'changed'],
      ['apps/desktop/src/policy-test-auth.ts', 'kept']
    ])
    const report = diffReport(before, after, baseline)
    expect(report.changedUnregistered).toEqual(['apps/desktop/src/locale.ts'])
    expect(report.missingSkipped).toEqual([])
    expect(report.unregistered).toEqual([])
  })

  it('reads two commits from a local repository and ignores the cache directory contents as source', async () => {
    const repository = await makeTemp()
    const cache = await makeTemp()
    await git(repository, ['init'])
    await git(repository, ['config', 'user.email', 'baseline@example.com'])
    await git(repository, ['config', 'user.name', 'baseline'])
    await git(repository, ['config', 'commit.gpgsign', 'false'])
    await git(repository, ['config', 'core.autocrlf', 'false'])
    await writeRepoFile(repository, 'apps/desktop/src/main.ts', 'first\n')
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'first'])
    const first = (await git(repository, ['rev-parse', 'HEAD'])).trim()
    await writeRepoFile(repository, 'apps/desktop/src/main.ts', 'second\n')
    await writeRepoFile(repository, 'apps/desktop/src/extra.ts', 'extra\n')
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'second'])
    const second = (await git(repository, ['rev-parse', 'HEAD'])).trim()

    const before = await cacheDesktopSources(repository, first, cache)
    const after = await cacheDesktopSources(repository, second, cache)
    const report = diffReport(before, after, sampleBaseline())
    expect(report.changes).toEqual([{ path: 'src/main/shell/app.ts', files: ['apps/desktop/src/main.ts'] }])
    expect(report.unregistered).toEqual(['apps/desktop/src/extra.ts'])
    expect(await readFile(join(cache, second, 'apps/desktop/src/extra.ts'), 'utf8')).toBe('extra\n')

    const baselineFile = join(repository, 'baseline.json')
    const cliBaseline = sampleBaseline()
    for (const module of cliBaseline.modules) {
      module.sourceCommit = second
      module.sourceDshVersion = '0.2.3-alpha.3'
    }
    await writeFile(baselineFile, JSON.stringify(cliBaseline))
    const result = await runNode([
      'scripts/upstream-diff.mjs',
      '--from', first,
      '--to', second,
      '--repository', repository,
      '--cache', cache,
      '--baseline', baselineFile
    ])
    expect(result.code).toBe(1)
    expect(result.stdout).toContain(`整体比较 ${first} → ${second}`)
    expect(result.stdout).toContain(`选择性移植 src/main/shell/app.ts: ${second} (0.2.3-alpha.3)`)
    expect(result.stderr).toContain('apps/desktop/src/extra.ts')
  })
})

function sampleBaseline(overrides: { dshVersion?: string, path?: string } = {}) {
  return parseBaseline({
    repository: 'example/upstream',
    commit: '0123456789abcdef0123456789abcdef01234567',
    dshVersion: overrides.dshVersion ?? '0.2.2-rc.1',
    modules: [{
      path: overrides.path ?? 'src/main/shell/app.ts',
      upstream: ['apps/desktop/src/main.ts'],
      divergences: []
    }],
    skipped: ['apps/desktop/src/policy-test-auth.ts']
  })
}

async function makeTemp() {
  const path = await mkdtemp(join(tmpdir(), 'upstream-baseline-'))
  temporary.push(path)
  return path
}

async function writeRepoFile(repository: string, file: string, contents: string) {
  const target = join(repository, file)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, contents)
}

function git(cwd: string, args: string[]) {
  return new Promise<string>((resolvePromise, reject) => {
    execFile('git', args, { cwd, encoding: 'utf8' }, (error, stdout) => {
      if (error) reject(error)
      else resolvePromise(stdout)
    })
  })
}

function runNode(args: string[]) {
  return new Promise<{ code: number, stdout: string, stderr: string }>((resolvePromise, reject) => {
    execFile(process.execPath, args, { cwd: root, encoding: 'utf8' }, (error, stdout, stderr) => {
      const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'number' ? error.code : 0
      if (error && code === 0) reject(error)
      else resolvePromise({ code, stdout, stderr })
    })
  })
}
