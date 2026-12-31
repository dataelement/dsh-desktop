import { chmod, link, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  activePluginSkips,
  clearActivatedSkips,
  forgetUninstalledPlugin,
  notePluginHang,
  readPluginSkipRecords,
  rememberPluginSkip,
  skipEnvironment,
  rememberRetriedPlugin,
  tryPluginSkipWrite
} from '../../src/main/shell/plugin-skip-record'

const temporary: string[] = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function home(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-skip-'))
  temporary.push(directory)
  return directory
}

describe('plugin skip records', () => {
  it('keeps the original crash skip through deselection and rollback, pruning only a confirmed uninstall', async () => {
    const root = await home()
    const dir = join(root, 'profiles', 'desktop')
    await mkdir(dir, { recursive: true })
    const manifest = join(dir, 'package.json')
    const crash = { packageName: 'bad', pluginVersion: '1', dshVersion: '4', reason: 'crash' } as const
    await rememberPluginSkip(root, crash)
    await writeFile(manifest, JSON.stringify({ dependencies: { bad: '1' }, dsh: { profile: { bundles: [] } } }))
    expect(await activePluginSkips(root, new Map(), '4', 'desktop')).toEqual([])
    expect(await readPluginSkipRecords(root)).toEqual([crash])
    const restored = new Map([['bad', '1']])
    expect(await activePluginSkips(root, restored, '4', 'desktop')).toEqual([crash])
    await writeFile(manifest, '{"dependencies":{}}')
    expect(await activePluginSkips(root, new Map(), '4', 'desktop')).toEqual([])
    expect(await readPluginSkipRecords(root)).toEqual([])
  })

  it('keeps both concurrent writes for 100 rounds, including a queued reader', async () => {
    const dshHome = await home()
    for (let i = 0; i < 100; i++) {
      const next = ['one', 'two'].map(packageName => ({ packageName, pluginVersion: String(i), dshVersion: '4', reason: 'crash' as const }))
      const [, , records] = await Promise.all([
        ...next.map(record => rememberPluginSkip(dshHome, record)),
        readPluginSkipRecords(dshHome)
      ])
      expect(records).toEqual(next)
      expect(JSON.parse(await readFile(join(dshHome, 'desktop-plugin-skips.json'), 'utf8'))).toEqual(next)
    }
    expect(await readdir(dshHome)).toEqual(['desktop-plugin-skips.json'])
  }, 20_000)

  it('replaces rather than truncates the previous snapshot', async () => {
    const dshHome = await home()
    const previous = await notePluginHang(dshHome, 'one', '1', '4')
    // A hard link exposes in-place writes without blocking replacement on Windows.
    const before = join(dshHome, 'previous.json')
    await link(join(dshHome, 'desktop-plugin-skips.json'), before)
    const next = await notePluginHang(dshHome, 'two', '1', '4')
    expect(JSON.parse(await readFile(before, 'utf8'))).toEqual([previous])
    expect(await readPluginSkipRecords(dshHome)).toEqual([previous, next])
  })

  it('orders hang increments, clears, version pruning and a failed manual retry', async () => {
    const dshHome = await home()
    const hang = () => notePluginHang(dshHome, 'one', '1', '4', 'row')
    const results = await Promise.all([hang(), hang()])
    expect(results.map(record => record.hangCount)).toEqual([1, 2])
    expect((await notePluginHang(dshHome, 'one', '2', '4', 'row')).hangCount).toBe(1)
    const versions = new Map([['one', '2'], ['two', '1']])
    const [, , , , retry, active] = await Promise.all([
      clearActivatedSkips(dshHome, '4', [{ packageName: 'one', pluginVersion: '2', entryId: 'row' }]),
      notePluginHang(dshHome, 'obsolete', '1', '4'),
      notePluginHang(dshHome, 'two', '1', '4'),
      rememberRetriedPlugin(dshHome, 'one', '2', '4', 'row'),
      notePluginHang(dshHome, 'one', '2', '4', 'row'),
      activePluginSkips(dshHome, versions, '4')
    ])
    expect(retry).toMatchObject({ hangCount: 2 })
    expect(retry).not.toHaveProperty('wholePackage')
    expect(active).toEqual([retry])
    expect(await readPluginSkipRecords(dshHome)).toEqual([expect.objectContaining({ packageName: 'two' }), retry])
  })

  it('serializes retry marks and removals', async () => {
    const dshHome = await home()
    await Promise.all([
      rememberRetriedPlugin(dshHome, 'one', '1', '4'), rememberRetriedPlugin(dshHome, 'two', '1', '4'),
      clearActivatedSkips(dshHome, '4', [{ packageName: 'one', pluginVersion: '1', entryId: 'active' }]), rememberRetriedPlugin(dshHome, 'three', '1', '4')
    ])
    expect((await readPluginSkipRecords(dshHome)).map(row => row.packageName)).toEqual(['two', 'three'])
  })

  it('ignores opaque rows without losing them during pruning, concurrent writes or retry', async () => {
    const root = await home()
    const path = join(root, 'desktop-plugin-skips.json')
    const crash = { packageName: 'one', pluginVersion: '1', dshVersion: '4', reason: 'crash' } as const
    const opaque = [{ ...crash, reason: 'manual', future: { data: 'private' } }, null, { ...crash, hangCount: 'two' }, { packageName: 'one' }]
    const keep = { ...crash, packageName: 'two', future: true }
    await writeFile(path, JSON.stringify([crash, ...opaque, keep, { ...crash, packageName: 'obsolete' }]))
    const versions = new Map([['one', '1'], ['two', '1'], ['three', '1']])
    expect(await activePluginSkips(root, versions, '4')).toEqual([crash, keep])
    await Promise.all([rememberPluginSkip(root, { ...crash, packageName: 'three' }), rememberRetriedPlugin(root, 'one', '1', '4')])
    expect((await activePluginSkips(root, versions, '4')).map(row => row.packageName)).toEqual(['two', 'three'])
    await forgetUninstalledPlugin(root, 'one')
    const saved = JSON.parse(await readFile(path, 'utf8'))
    expect(saved).toHaveLength(opaque.length + 2)
    expect(saved).toEqual(expect.arrayContaining([...opaque, keep, { ...crash, packageName: 'three' }]))
  })

  it.each(['[', '{}', 'null'])(
    'preserves damaged recovery files and accepts later writes after repair: %s', async damaged => {
      const dshHome = await home()
      const skips = join(dshHome, 'desktop-plugin-skips.json')
      const retries = join(dshHome, 'desktop-plugin-retries.json')
      await writeFile(skips, damaged)
      await writeFile(retries, '["one",42]')
      const report = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        expect(await readPluginSkipRecords(dshHome)).toEqual([])
        expect(await activePluginSkips(dshHome, new Map(), '4')).toEqual([])
        expect(report).toHaveBeenCalled()
        await expect(forgetUninstalledPlugin(dshHome, 'one')).rejects.toThrow('preserving')
        await expect(rememberRetriedPlugin(dshHome, 'two', '1', '4')).rejects.toThrow('preserving')
        expect(await readFile(skips, 'utf8')).toBe(damaged)
        expect(await readFile(retries, 'utf8')).toBe('["one",42]')
        await writeFile(skips, '[]')
        await notePluginHang(dshHome, 'one', '1', '4')
        expect(await readPluginSkipRecords(dshHome)).toHaveLength(1)
      } finally {
        report.mockRestore()
      }
    }
  )

  it('skips a crashed plugin on the next launch and drops the record after a version change', async () => {
    const dshHome = await home()
    await rememberPluginSkip(dshHome, {
      packageName: 'my-bundle',
      pluginVersion: '1.0.0',
      dshVersion: '0.4.1-alpha.1',
      reason: 'crash'
    })
    const versions = new Map([['my-bundle', '1.0.0']])
    expect(await activePluginSkips(dshHome, versions, '0.4.1-alpha.1')).toEqual([
      expect.objectContaining({ packageName: 'my-bundle', reason: 'crash' })
    ])
    expect(skipEnvironment(await activePluginSkips(dshHome, versions, '0.4.1-alpha.1'))).toBe(
      JSON.stringify([{ packageName: 'my-bundle' }])
    )
    expect(await activePluginSkips(dshHome, new Map([['my-bundle', '1.0.1']]), '0.4.1-alpha.1')).toEqual([])
    expect(await readPluginSkipRecords(dshHome)).toEqual([])
  })

  it('records a hang only after two consecutive stuck launches and skips that row', async () => {
    const dshHome = await home()
    await notePluginHang(dshHome, 'my-bundle', '1.0.0', '0.4.1-alpha.1', 'sidebar')
    const versions = new Map([['my-bundle', '1.0.0']])
    expect(await activePluginSkips(dshHome, versions, '0.4.1-alpha.1')).toEqual([])
    await notePluginHang(dshHome, 'my-bundle', '1.0.0', '0.4.1-alpha.1', 'sidebar')
    expect(skipEnvironment(await activePluginSkips(dshHome, versions, '0.4.1-alpha.1'))).toBe(
      JSON.stringify([{ packageName: 'my-bundle', entryId: 'sidebar' }])
    )
    await rememberRetriedPlugin(dshHome, 'my-bundle', '1.0.0', '0.4.1-alpha.1', 'sidebar')
    expect(await activePluginSkips(dshHome, versions, '0.4.1-alpha.1')).toEqual([])
  })

  it('keeps a hang skip while that row is listed in the launch skip environment', async () => {
    const dshHome = await home()
    await notePluginHang(dshHome, 'my-bundle', '1.0.0', '0.4.1-alpha.1', 'sidebar')
    await notePluginHang(dshHome, 'my-bundle', '1.0.0', '0.4.1-alpha.1', 'sidebar')
    const versions = new Map([['my-bundle', '1.0.0']])
    const active = await activePluginSkips(dshHome, versions, '0.4.1-alpha.1')
    expect(skipEnvironment(active)).toBe(JSON.stringify([{ packageName: 'my-bundle', entryId: 'sidebar' }]))
    expect(await readPluginSkipRecords(dshHome)).toEqual([
      expect.objectContaining({ packageName: 'my-bundle', entryId: 'sidebar', hangCount: 2 })
    ])
  })

  it('ignores a stale wholePackage flag without migrating the skip file', async () => {
    const dshHome = await home()
    const path = join(dshHome, 'desktop-plugin-skips.json')
    const old = JSON.stringify([{
      packageName: 'my-bundle',
      pluginVersion: '1.0.0',
      dshVersion: '0.4.1-alpha.1',
      entryId: 'my-webserver',
      reason: 'hang',
      hangCount: 2,
      wholePackage: true
    }])
    await writeFile(path, old)
    expect(skipEnvironment(await activePluginSkips(dshHome, new Map([['my-bundle', '1.0.0']]), '0.4.1-alpha.1'))).toBe(
      JSON.stringify([{ packageName: 'my-bundle', entryId: 'my-webserver' }])
    )
    expect(await readFile(path, 'utf8')).toBe(old)
  })

  it('marks this-launch skips separately from recorded skips', () => {
    expect(skipEnvironment([{ packageName: 'my-bundle', thisLaunch: true }])).toBe(
      JSON.stringify([{ packageName: 'my-bundle', thisLaunch: true }])
    )
  })

  it('does not throw when a skip record cannot be written', async () => {
    const dshHome = await home()
    // Windows allows creating files in a read-only directory.
    const path = join(dshHome, 'desktop-plugin-skips.json')
    await writeFile(path, '[]')
    await chmod(path, 0o444)
    try {
      await expect(tryPluginSkipWrite(() => notePluginHang(dshHome, 'my-bundle', '1.0.0', '0.4.1-alpha.1', 'sidebar'))).resolves.toBe(false)
      expect(await readFile(path, 'utf8')).toBe('[]')
    } finally {
      await chmod(path, 0o644)
    }
  })

  it('still returns active skips when an outdated record cannot be rewritten', async () => {
    const dshHome = await home()
    await rememberPluginSkip(dshHome, {
      packageName: 'my-bundle',
      pluginVersion: '1.0.0',
      dshVersion: '0.4.1-alpha.1',
      reason: 'crash'
    })
    await chmod(join(dshHome, 'desktop-plugin-skips.json'), 0o444)
    await chmod(dshHome, 0o555)
    try {
      await expect(activePluginSkips(dshHome, new Map([['my-bundle', '2.0.0']]), '0.4.1-alpha.1')).resolves.toEqual([])
    } finally {
      await chmod(dshHome, 0o755)
      await chmod(join(dshHome, 'desktop-plugin-skips.json'), 0o644)
    }
  })

  it('reports a failed skip clear so retry cannot claim success', async () => {
    const dshHome = await home()
    await rememberPluginSkip(dshHome, {
      packageName: 'my-bundle',
      pluginVersion: '1.0.0',
      dshVersion: '0.4.1-alpha.1',
      reason: 'crash'
    })
    await chmod(join(dshHome, 'desktop-plugin-skips.json'), 0o444)
    try {
      await expect(tryPluginSkipWrite(() => rememberRetriedPlugin(dshHome, 'my-bundle', '1.0.0', '0.4.1-alpha.1'))).resolves.toBe(false)
      expect(await activePluginSkips(dshHome, new Map([['my-bundle', '1.0.0']]), '0.4.1-alpha.1')).toEqual([
        expect.objectContaining({ packageName: 'my-bundle', reason: 'crash' })
      ])
    } finally {
      await chmod(join(dshHome, 'desktop-plugin-skips.json'), 0o644)
    }
  })

  it('atomically retries only the selected row and preserves other skips across restart', async () => {
    const dshHome = await home()
    const versions = new Map([['demo', '1']])
    for (const row of ['left:a', 'right:a']) {
      await notePluginHang(dshHome, 'demo', '1', '4', row)
      await notePluginHang(dshHome, 'demo', '1', '4', row)
    }
    await rememberRetriedPlugin(dshHome, 'demo', '1', '4', 'left:a')
    expect((await activePluginSkips(dshHome, versions, '4')).map(r => r.entryId)).toEqual(['right:a'])
    expect((await notePluginHang(dshHome, 'demo', '1', '4', 'left:a')).hangCount).toBe(2)
  })

  it.each([['2', '4', 'row'], ['1', '5', 'row'], ['1', '4', 'other']])('does not transfer a retry to %s/%s/%s', async (version, runtime, row) => {
    const root = await home()
    await writeFile(join(root, 'desktop-plugin-retries.json'), '["demo"]')
    await rememberRetriedPlugin(root, 'demo', '1', '4', 'row')
    const current = new Map([['demo', version]])
    await activePluginSkips(root, current, runtime)
    expect((await notePluginHang(root, 'demo', version, runtime, row)).hangCount).toBe(1)
    expect(await activePluginSkips(root, current, runtime)).toEqual([])
  })
})
