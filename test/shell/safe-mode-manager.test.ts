import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() } }))

import { runSafeModeManager } from '../../src/main/shell/safe-mode-manager'
import { DESKTOP_PROFILE, readSafeModeManagerAction, safeModePageUrl } from '../../src/main/shell/safe-mode-page'
import { buildSafeModeViewModel } from '../../src/main/safe-mode'
import { profileDirectoryName, profilePackageJsonPath } from '../../src/main/recovery/plugin-recovery'

const temporary: string[] = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe('safe mode page actions', () => {
  it('accepts disable, enable, restart and quit, and rejects other payloads', () => {
    expect(readSafeModeManagerAction('apply', { plugins: ['example-plugin'] })).toEqual({
      type: 'apply',
      plugins: ['example-plugin']
    })
    expect(readSafeModeManagerAction('enable', { plugins: ['@scope/example-plugin'] })?.type).toBe('enable')
    expect(readSafeModeManagerAction('restart', undefined)).toEqual({ type: 'restart' })
    expect(readSafeModeManagerAction('quit', {})).toEqual({ type: 'quit' })
    expect(readSafeModeManagerAction('agent', { prompt: '请先说明结论。' })).toEqual({
      type: 'agent',
      prompt: '请先说明结论。'
    })
    expect(readSafeModeManagerAction('agent', { prompt: '' })).toBeUndefined()
    expect(readSafeModeManagerAction('upgrade', { plugins: ['example-plugin'] })).toEqual({
      type: 'upgrade',
      plugins: ['example-plugin']
    })
    expect(readSafeModeManagerAction('recovery-open', undefined)).toEqual({ type: 'recovery-open' })
    expect(readSafeModeManagerAction('backup-restore', { removalId: 'removal-1' })).toEqual({
      type: 'backup-restore',
      removalId: 'removal-1'
    })
    expect(readSafeModeManagerAction('backup-delete', { removalId: '../backup' })).toBeUndefined()
    expect(readSafeModeManagerAction('apply', { plugins: ['../example-plugin'] })).toBeUndefined()
    expect(readSafeModeManagerAction('apply', { plugins: [] })).toBeUndefined()
    expect(readSafeModeManagerAction('apply', { plugins: ['example-plugin', 'example-plugin'] })).toBeUndefined()
  })

  it('frames the existing page on the desktop scheme', () => {
    const model = buildSafeModeViewModel({ locale: 'zh', plugins: ['example-plugin'] })
    const url = new URL(safeModePageUrl(model, '3', 'dark'))
    expect(url.href.startsWith('dsh-desktop://desktop/safe-mode.html')).toBe(true)
    expect(url.searchParams.get('seq')).toBe('3')
    expect(url.searchParams.get('theme')).toBe('dark')
    expect(url.searchParams.get('state')).toContain('example-plugin')
  })

  it('keeps the default profile on web and names desktop explicitly', () => {
    expect(profileDirectoryName()).toBe('web')
    expect(profilePackageJsonPath('/dsh')).toBe(join('/dsh', 'profiles', 'web', 'package.json'))
    expect(profilePackageJsonPath('/dsh', DESKTOP_PROFILE)).toBe(join('/dsh', 'profiles', 'desktop', 'package.json'))
    expect(() => profilePackageJsonPath('/dsh', '..')).toThrow('Invalid profile name')
    expect(() => profilePackageJsonPath('/dsh', 'desktop/../web')).toThrow('Invalid profile name')
  })
})

describe('profile maintenance actions', () => {
  it('accepts exact directory names and all, and bounds untrusted selections', () => {
    expect(readSafeModeManagerAction('profiles-inspect', {})).toEqual({ type: 'profiles-inspect' })
    expect(readSafeModeManagerAction('profiles-repair', { profiles: ['Enterprise', 'desktop'] })).toEqual({ type: 'profiles-repair', profiles: ['Enterprise', 'desktop'] })
    expect(readSafeModeManagerAction('profiles-repair', { all: true })).toEqual({ type: 'profiles-repair', profiles: 'all' })
    for (const name of ['Enterprise_team', 'safe', 'web-safe-mode', '企业 Profile']) {
      expect(readSafeModeManagerAction('profiles-repair', { profiles: [name] })).toEqual({ type: 'profiles-repair', profiles: [name] })
    }
    for (const profiles of [[], ['../desktop'], ['a/b'], ['a\\b'], ['desktop-safe-mode'], ['node_modules'], ['x'.repeat(256)], ['a', 'a'], Array.from({ length: 201 }, (_, i) => 'p' + i)]) {
      expect(readSafeModeManagerAction('profiles-repair', { profiles })).toBeUndefined()
    }
    expect(readSafeModeManagerAction('profiles-repair', { all: true, profiles: ['desktop'] })).toBeUndefined()
    expect(readSafeModeManagerAction('profiles-repair', { all: false })).toBeUndefined()
  })

  it.each(['en', 'zh'] as const)('refreshes reports, validates exact current names and keeps repair errors on page (%s)', async locale => {
    const home = join(tmpdir(), 'dsh-profile-manager-' + locale + '-' + Date.now())
    temporary.push(home)
    await writeProfile(home, 'desktop', 'example-plugin')
    const repaired: Array<readonly string[] | 'all'> = []
    const urls: string[] = []
    const actions = [
      { action: 'profiles-inspect', selection: {} },
      { action: 'profiles-repair', selection: { profiles: ['enterprise'] } },
      { action: 'profiles-repair', selection: { profiles: ['Enterprise', 'missing'] } },
      { action: 'profiles-repair', selection: { profiles: ['Enterprise'] } },
      { action: 'profiles-repair', selection: { all: true } },
      { action: 'quit', selection: {} }
    ]
    let loading = 0
    await runSafeModeManager({
      dshHome: home, profile: 'desktop', locale, theme: 'light',
      show: url => { urls.push(url) },
      nextAction: async () => {
        const next = actions.shift()
        if (!next) throw new Error('unexpected extra action')
        return next
      },
      loadProfiles: async () => {
        loading += 1
        return [{ name: 'Enterprise', status: 'ready', detail: 'report-' + loading }, { name: 'desktop-safe-mode', status: 'ignored' }, { name: 'node_modules', status: 'ignored' }]
      },
      repairProfiles: async profiles => {
        repaired.push(profiles)
        if (profiles === 'all') return { ok: false, notice: 'backend guard refused' }
        throw new Error('repair unavailable')
      },
      quit: () => {}, exitSafeMode: () => {}, isQuitting: () => false
    })
    expect(repaired).toEqual([['Enterprise'], 'all'])
    expect(loading).toBe(6)
    const models = urls.map(url => JSON.parse(new URL(url).searchParams.get('state') ?? '{}'))
    expect(models[0].profileMaintenance.reports).toEqual([{ name: 'Enterprise', status: 'ready', detail: 'report-1' }])
    expect(models[1].profileMaintenance.reports[0].detail).toBe('report-2')
    expect(models[4].notice).toContain('repair unavailable')
    expect(models[4].noticeTone).toBe('error')
    expect(models[5].notice).toBe('backend guard refused')
  })

  it('keeps nonrepairable inspection reports but rejects their selected repair', async () => {
    const home = join(tmpdir(), 'dsh-profile-inspection-only-' + Date.now())
    temporary.push(home)
    const reports = [
      { name: 'Enterprise', status: 'ready' },
      { name: 'linked', status: 'linked', repairable: false },
      { name: 'busy', status: 'busy', repairable: false },
      { name: 'invalid', status: 'invalid', repairable: false }
    ]
    const actions = [
      { action: 'profiles-repair', selection: { profiles: ['linked'] } },
      { action: 'profiles-repair', selection: { profiles: ['Enterprise', 'busy'] } },
      { action: 'profiles-repair', selection: { profiles: ['invalid'] } },
      { action: 'quit', selection: {} }
    ]
    const repairProfiles = vi.fn()
    const urls: string[] = []
    await runSafeModeManager({
      dshHome: home, profile: 'desktop', locale: 'en', theme: 'light',
      show: url => { urls.push(url) },
      nextAction: async () => {
        const next = actions.shift()
        if (!next) throw new Error('unexpected extra action')
        return next
      },
      loadProfiles: async () => reports, repairProfiles,
      quit: () => {}, exitSafeMode: () => {}, isQuitting: () => false
    })
    expect(repairProfiles).not.toHaveBeenCalled()
    const models = urls.map(url => JSON.parse(new URL(url).searchParams.get('state') ?? '{}'))
    expect(models[0].profileMaintenance.reports).toEqual(reports)
    expect(models.slice(1).every(model => model.noticeTone === 'error')).toBe(true)
  })

  it('awaits repair completion before requesting the next action', async () => {
    const home = join(tmpdir(), 'dsh-profile-serial-' + Date.now())
    temporary.push(home)
    let finishRepair: ((result: { ok: boolean; notice: string }) => void) | undefined
    const pendingRepair = new Promise<{ ok: boolean; notice: string }>(resolve => { finishRepair = resolve })
    const nextAction = vi.fn()
      .mockResolvedValueOnce({ action: 'profiles-repair', selection: { profiles: ['Enterprise'] } })
      .mockResolvedValueOnce({ action: 'quit', selection: {} })
    const urls: string[] = []
    const repairProfiles = vi.fn(() => pendingRepair)
    const running = runSafeModeManager({
      dshHome: home, profile: 'desktop', locale: 'en', theme: 'light',
      show: url => { urls.push(url) }, nextAction,
      loadProfiles: async () => [{ name: 'Enterprise', status: 'ready' }], repairProfiles,
      quit: () => {}, exitSafeMode: () => {}, isQuitting: () => false
    })
    await vi.waitFor(() => expect(repairProfiles).toHaveBeenCalledOnce())
    expect(nextAction).toHaveBeenCalledTimes(1)
    finishRepair?.({ ok: true, notice: 'repaired Enterprise' })
    await running
    expect(nextAction).toHaveBeenCalledTimes(2)
    expect(JSON.parse(new URL(urls[1] ?? '').searchParams.get('state') ?? '{}').noticeTone).toBe('success')
  })

  it('retains a page and refuses repair when inspection fails', async () => {
    const home = join(tmpdir(), 'dsh-profile-load-failure-' + Date.now())
    temporary.push(home)
    const repair = vi.fn()
    const urls: string[] = []
    await runSafeModeManager({
      dshHome: home, profile: 'desktop', locale: 'en', theme: 'light',
      show: url => { urls.push(url) },
      nextAction: async () => urls.length === 1
        ? { action: 'profiles-repair', selection: { all: true } }
        : { action: 'quit', selection: {} },
      loadProfiles: async () => { throw new Error('cannot inspect') }, repairProfiles: repair,
      quit: () => {}, exitSafeMode: () => {}, isQuitting: () => false
    })
    expect(repair).not.toHaveBeenCalled()
    expect(urls).toHaveLength(2)
    expect(urls[0]).toContain('cannot+inspect')
    expect(JSON.parse(new URL(urls[0] ?? '').searchParams.get('state') ?? '{}').profileMaintenance.canRepair).toBe(false)
  })
})

describe('safe mode manager', () => {
  it.each(['example-plugin'])('disables and re-enables %s in the desktop profile, then exits', async plugin => {
    const home = join(tmpdir(), `dsh-safe-manager-${Date.now()}`)
    temporary.push(home)
    await writeProfile(home, 'desktop', plugin)
    await writeProfile(home, 'web', 'web-plugin')
    const actions = [
      { action: 'apply', selection: { plugins: [plugin] } },
      { action: 'enable', selection: { plugins: [plugin] } },
      { action: 'agent', selection: { prompt: 'repair' } },
      { action: 'restart', selection: {} }
    ]
    const urls: string[] = []
    let exited = false
    await runSafeModeManager({
      dshHome: home,
      profile: DESKTOP_PROFILE,
      locale: 'zh',
      theme: 'light',
      show: url => { urls.push(url) },
      nextAction: async () => {
        const next = actions.shift()
        if (next === undefined) throw new Error('unexpected extra action')
        return next
      },
      quit: () => { throw new Error('quit was not requested') },
      exitSafeMode: () => { exited = true },
      isQuitting: () => false
    })
    expect(exited).toBe(true)
    expect(actions).toEqual([])
    expect(urls).toHaveLength(4)
    const first = new URL(urls[0] ?? '').searchParams.get('state')
    const last = new URL(urls[3] ?? '').searchParams.get('state')
    expect(first).toContain(plugin)
    expect(last).toContain('智能修复代理还没有接上')
    const desktopState = JSON.parse(await readFile(join(home, 'profiles', 'desktop', '.dsh-market', 'state.json'), 'utf8')) as { disabled?: unknown }
    expect(desktopState.disabled).toEqual([])
    await expect(readFile(join(home, 'profiles', 'web', '.dsh-market', 'state.json'), 'utf8')).rejects.toThrow()
  })

  it('turns off Computer Use in the normal profile and does not list it again', async () => {
    const home = join(tmpdir(), `dsh-safe-cua-${Date.now()}`)
    temporary.push(home)
    const directory = join(home, 'profiles', 'desktop')
    await mkdir(directory, { recursive: true })
    const manifest = JSON.stringify({ dsh: { profile: { bundles: [] } } })
    await writeFile(join(directory, 'package.json'), manifest)
    await writeFile(join(directory, 'cordis.patch.yml'), [
      '- id: ui-cua',
      "  name: '@deepseek-ai/dsh-cua'",
      '  config:',
      '    enabled: true',
      '    note: stay'
    ].join('\n') + '\n')
    const urls: string[] = []
    await runSafeModeManager({
      dshHome: home,
      profile: DESKTOP_PROFILE,
      locale: 'zh',
      theme: 'light',
      show: url => { urls.push(url) },
      nextAction: async () => urls.length === 1
        ? { action: 'apply', selection: { plugins: ['@deepseek-ai/dsh-cua'] } }
        : { action: 'quit', selection: {} },
      quit: () => {},
      exitSafeMode: () => {},
      isQuitting: () => false
    })
    const first = JSON.parse(new URL(urls[0] ?? '').searchParams.get('state') ?? '{}') as { pluginItems?: { displayName?: string }[] }
    expect(first.pluginItems?.map(plugin => plugin.displayName)).toContain('自动电脑操作')
    const second = new URL(urls[1] ?? '').searchParams.get('state') ?? ''
    expect(second).not.toContain('自动电脑操作')
    expect(await readFile(join(directory, 'cordis.patch.yml'), 'utf8')).toBe([
      '- id: ui-cua',
      "  name: '@deepseek-ai/dsh-cua'",
      '  config:',
      '    enabled: false',
      '    note: stay'
    ].join('\n') + '\n')
    expect(await readFile(join(directory, 'package.json'), 'utf8')).toBe(manifest)
    expect(await readFile(join(directory, 'package.json'), 'utf8')).not.toContain('@deepseek-ai/dsh-cua-bundle')
  })

  it('lists and turns off Computer Use when the profile never wrote the switch', async () => {
    const home = join(tmpdir(), `dsh-safe-cua-default-${Date.now()}`)
    temporary.push(home)
    const directory = join(home, 'profiles', 'desktop')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [] } } }))
    const urls: string[] = []
    await runSafeModeManager({
      dshHome: home,
      profile: DESKTOP_PROFILE,
      locale: 'zh',
      theme: 'light',
      show: url => { urls.push(url) },
      nextAction: async () => urls.length === 1
        ? { action: 'apply', selection: { plugins: ['@deepseek-ai/dsh-cua'] } }
        : { action: 'quit', selection: {} },
      quit: () => {},
      exitSafeMode: () => {},
      isQuitting: () => false
    })
    const first = JSON.parse(new URL(urls[0] ?? '').searchParams.get('state') ?? '{}') as { pluginItems?: { displayName?: string }[] }
    if (process.platform === 'linux') {
      expect(first.pluginItems?.map(plugin => plugin.displayName) ?? []).not.toContain('自动电脑操作')
      return
    }
    expect(first.pluginItems?.map(plugin => plugin.displayName)).toContain('自动电脑操作')
    expect(await readFile(join(directory, 'cordis.patch.yml'), 'utf8')).toContain('enabled: false')
  })

  it('does not list Computer Use when only the home layer turned it off', async () => {
    const home = join(tmpdir(), `dsh-safe-cua-home-off-${Date.now()}`)
    temporary.push(home)
    const directory = join(home, 'profiles', 'desktop')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [] } } }))
    await writeFile(join(home, 'cordis.patch.yml'), "- id: ui-cua\n  name: '@deepseek-ai/dsh-cua'\n  config:\n    enabled: false\n")
    const urls: string[] = []
    await runSafeModeManager({
      dshHome: home,
      profile: DESKTOP_PROFILE,
      locale: 'zh',
      theme: 'light',
      show: url => { urls.push(url) },
      nextAction: async () => ({ action: 'quit', selection: {} }),
      quit: () => {},
      exitSafeMode: () => {},
      isQuitting: () => false
    })
    const first = new URL(urls[0] ?? '').searchParams.get('state') ?? ''
    expect(first).not.toContain('自动电脑操作')
  })

  it('steps aside after the repair agent opens and stays when it fails', async () => {
    const home = join(tmpdir(), `dsh-safe-agent-${Date.now()}`)
    temporary.push(home)
    await writeProfile(home, 'desktop', 'example-plugin')
    const prompts: Array<string | undefined> = []
    const urls: string[] = []
    await runSafeModeManager({
      dshHome: home,
      profile: DESKTOP_PROFILE,
      locale: 'zh',
      theme: 'light',
      show: url => { urls.push(url) },
      nextAction: async () => ({ action: 'agent', selection: { prompt: '请先说明结论。' } }),
      quit: () => { throw new Error('quit was not requested') },
      exitSafeMode: () => { throw new Error('exit was not requested') },
      openAgent: async prompt => {
        prompts.push(prompt)
        return { ok: true }
      },
      isQuitting: () => false
    })
    expect(prompts).toEqual(['请先说明结论。'])
    expect(urls).toHaveLength(1)

    const failed = [...urls]
    await runSafeModeManager({
      dshHome: home,
      profile: DESKTOP_PROFILE,
      locale: 'zh',
      theme: 'light',
      show: url => { failed.push(url) },
      nextAction: async () => {
        if (failed.length > 2) return { action: 'quit', selection: {} }
        return { action: 'agent', selection: { prompt: '再试一次。' } }
      },
      quit: () => {},
      exitSafeMode: () => { throw new Error('exit was not requested') },
      openAgent: async () => ({ ok: false, error: '维修核心服务尚未就绪。' }),
      isQuitting: () => false
    })
    expect(new URL(failed[2] ?? '').searchParams.get('state')).toContain('维修核心服务尚未就绪。')
  })

  it('upgrades named plugins and restores a backup through the supplied handlers', async () => {
    const home = join(tmpdir(), `dsh-safe-maintain-${Date.now()}`)
    temporary.push(home)
    await writeProfile(home, 'desktop', 'example-plugin')
    const upgraded: string[][] = []
    const restored: string[] = []
    const urls: string[] = []
    const actions = [
      { action: 'upgrade', selection: { plugins: ['example-plugin'] } },
      { action: 'backup-restore', selection: { removalId: 'removal-1' } },
      { action: 'quit', selection: {} }
    ]
    await runSafeModeManager({
      dshHome: home,
      profile: DESKTOP_PROFILE,
      locale: 'zh',
      theme: 'light',
      show: url => { urls.push(url) },
      nextAction: async () => {
        const next = actions.shift()
        if (next === undefined) throw new Error('unexpected extra action')
        return next
      },
      quit: () => {},
      exitSafeMode: () => { throw new Error('exit was not requested') },
      loadHealthReports: async () => [{
        packageName: 'example-plugin',
        healthStatus: 'upgrade-available',
        healthLabel: '可升级',
        upgradeReady: true,
        upgradeVersion: '2.0.0'
      }],
      upgradePlugins: async plugins => {
        upgraded.push([...plugins])
        return { ok: true, notice: '成功升级 1 个插件。' }
      },
      restoreBackup: async removalId => {
        restored.push(removalId)
        return { ok: true, notice: '已恢复 example-plugin。' }
      },
      isQuitting: () => false
    })
    expect(upgraded).toEqual([['example-plugin']])
    expect(restored).toEqual(['removal-1'])
    expect(new URL(urls[1] ?? '').searchParams.get('state')).toContain('成功升级 1 个插件。')
    expect(new URL(urls[2] ?? '').searchParams.get('state')).toContain('已恢复 example-plugin。')
    expect(new URL(urls[0] ?? '').searchParams.get('state')).toContain('upgradeButtonLabel')
  })
})

it.each(['zh', 'en'] as const)('keeps recovery available after an upgrade throws (%s)', async locale => {
  const home = join(tmpdir(), `dsh-safe-mode-failure-${locale}-${Date.now()}`)
  temporary.push(home)
  await writeProfile(home, 'desktop', 'example-plugin')
  const urls: string[] = []
  const actions = [
    { action: 'upgrade', selection: { plugins: ['example-plugin'] } },
    { action: 'restart', selection: undefined }
  ]
  let exited = false
  const error = new Error('generation-aware runner unavailable')
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await runSafeModeManager({
      dshHome: home, profile: 'desktop', locale, theme: 'light',
      show: url => { urls.push(url) },
      nextAction: async () => {
        const next = actions.shift()
        if (next === undefined) throw new Error('unexpected extra action')
        return next
      },
      upgradePlugins: async () => { throw error },
      quit: () => { throw new Error('unexpected quit') },
      exitSafeMode: () => { exited = true },
      isQuitting: () => false
    })
    expect(exited).toBe(true)
    expect(urls).toHaveLength(2)
    const state = new URL(urls[1] ?? '').searchParams.get('state')
    expect(state).toContain('generation-aware runner unavailable')
    expect(state).toContain(locale === 'zh' ? '操作失败' : 'Operation failed')
    expect(logged).toHaveBeenCalledWith('[safe-mode] upgrade failed', error)
  } finally {
    logged.mockRestore()
  }
})

async function writeProfile(home: string, profile: string, plugin: string): Promise<void> {
  const directory = join(home, 'profiles', profile)
  await mkdir(join(directory, 'node_modules', plugin), { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({
    dependencies: { [plugin]: '1.0.0' },
    dsh: { profile: { bundles: [plugin] } }
  }))
  await writeFile(join(directory, 'node_modules', plugin, 'package.json'), JSON.stringify({
    name: plugin,
    version: '1.0.0'
  }))
}
