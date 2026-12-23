import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() } }))

import { clearManifestCache } from '../../src/main/recovery/plugin-market-check'
import { listInstalledProfilePlugins } from '../../src/main/recovery/plugin-recovery'
import { buildRepairPlan } from '../../src/main/repair-policy'
import { DESKTOP_PROFILE } from '../../src/main/shell/safe-mode-page'
import { runStartupRecovery } from '../../src/main/shell/startup-recovery-session'
import { identifyStartupRecovery } from '../../src/main/shell/plugin-failure-identify'
import {
  isStartupRecoveryPageUrl,
  loadStartupRecoveryPlan,
  readStartupRecoveryNavigation,
  recordStartupRepairRound,
  startupRecoveryPageUrl,
  startupRecoveryTargets,
  startupRecoveryViewModel
} from '../../src/main/shell/startup-recovery'

const temporary: string[] = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe('startup recovery page', () => {
  it('prefers structured owner metadata over a misleading stack frame', async () => {
    const installed = ['my-bundle', 'other-plugin']
    expect(await identifyStartupRecovery({
      message: 'failed to apply loader entry sidebar (@x/core): boom',
      installed,
      diagnostic: '    at file:///opt/app/node_modules/other-plugin/index.js:1:1',
      pluginFailures: [{
        stage: 'apply',
        packageName: '@x/core',
        message: 'boom',
        chain: [],
        owner: { packageName: 'my-bundle' }
      }]
    })).toEqual({ plugins: ['my-bundle'], certain: true })
  })

  it('names only installed packages that appear as whole tokens', () => {
    const installed = ['example-plugin', '@scope/example', 'other-plugin']
    expect(startupRecoveryTargets('failed to import example-plugin from the profile', installed)).toEqual(['example-plugin'])
    expect(startupRecoveryTargets('example-plugin-extra failed', installed)).toEqual([])
    expect(startupRecoveryTargets('failed @scope/example', installed)).toEqual(['@scope/example'])
    expect(startupRecoveryTargets('unrelated failure', installed)).toEqual([])
  })

  it('uses an activate diagnostic to name the installed plugin and ignores a bare entry id', () => {
    const installed = ['dsh-better-sidebar', 'other-plugin']
    const message = [
      'dsh: startup failed: 1 required plugin did not activate',
      '',
      'Plugins waiting for services (1):',
      '  Plugin                     Missing services',
      '  better-sidebar (required)  webRuntime'
    ].join('\n')
    const diagnostic = [
      'Error: failed to activate loader entry better-sidebar (dsh-better-sidebar): pending (waiting for service: webRuntime)',
      '    at Entry._failure (file:///opt/app/node_modules/other-plugin/index.js:1:1)'
    ].join('\n')
    expect(startupRecoveryTargets(message, installed, diagnostic)).toEqual(['dsh-better-sidebar'])
    expect(startupRecoveryTargets(message, installed)).toEqual([])
  })

  it('keeps apply and import loader references', () => {
    const installed = ['example-plugin']
    expect(startupRecoveryTargets(
      'failed to apply loader entry sidebar (example-plugin): boom',
      installed
    )).toEqual(['example-plugin'])
    expect(startupRecoveryTargets(
      'failed to import loader entry sidebar (example-plugin): boom',
      installed
    )).toEqual(['example-plugin'])
  })

  it('does not turn off Computer Use because its package appears only in a stack frame', () => {
    const installed = ['example-plugin', '@deepseek-ai/dsh-cua']
    const message = 'failed to import loader entry sidebar (example-plugin): boom'
    const diagnostic = [
      'Error: failed to import loader entry sidebar (example-plugin): boom',
      '    at file:///opt/app/node_modules/@deepseek-ai/dsh-cua-macos/lib/index.js:1:1'
    ].join('\n')
    expect(startupRecoveryTargets(message, installed, diagnostic)).toEqual(['example-plugin'])
  })

  it('turns off Computer Use when the runtime group itself fails to load', () => {
    const installed = ['@deepseek-ai/dsh-cua']
    expect(startupRecoveryTargets(
      'failed to import loader entry cua-runtime (@deepseek-ai/dsh-cua/runtime-group): boom',
      installed
    )).toEqual(['@deepseek-ai/dsh-cua'])
  })

  it('offers Computer Use and the named market plugin together', () => {
    const installed = ['example-plugin', '@deepseek-ai/dsh-cua']
    expect(startupRecoveryTargets(
      [
        'failed to import loader entry cua-windows (@deepseek-ai/dsh-cua-windows): boom',
        'failed to import loader entry sidebar (example-plugin): boom'
      ].join('\n'),
      installed
    )).toEqual(['@deepseek-ai/dsh-cua', 'example-plugin'])
  })

  it('does not add another installed package when the explicit reference is not installed', () => {
    const installed = ['other-plugin']
    const message = 'other-plugin failed to activate loader entry base (@deepseek-ai/dsh-base): boom'
    expect(startupRecoveryTargets(message, installed)).toEqual([])
  })

  it('accepts the existing page navigation and ignores other targets', () => {
    expect(readStartupRecoveryNavigation('dsh-recovery://auto-process')).toBe('auto-process')
    expect(readStartupRecoveryNavigation('dsh-recovery://show-log')).toBe('show-log')
    expect(readStartupRecoveryNavigation('dsh-recovery://quit')).toBe('quit')
    expect(readStartupRecoveryNavigation('dsh-recovery://skip-third-party')).toBe('skip-third-party')
    expect(readStartupRecoveryNavigation('dsh-recovery://safe-mode')).toBe('safe-mode')
    expect(readStartupRecoveryNavigation('dsh-recovery://upgrade?plugin=example-plugin')).toBeUndefined()
    expect(readStartupRecoveryNavigation('https://dshdesktop.com/')).toBeUndefined()
    expect(isStartupRecoveryPageUrl('dsh-desktop://desktop/plugin-recovery.html?state=%7B%7D')).toBe(true)
    expect(isStartupRecoveryPageUrl('dsh-desktop://desktop/safe-mode.html')).toBe(false)
  })

  it('uses the existing recovery view model and does not add operation history', () => {
    const model = startupRecoveryViewModel({
      message: 'example-plugin failed',
      plugins: ['example-plugin'],
      launchDirectory: '/tmp/profile',
      locale: 'zh',
      logs: ['example-plugin failed', 'plugin operation install example-plugin@1.2.3 settled failed']
    })
    const url = new URL(startupRecoveryPageUrl(model, '2', 'light'))
    const state = JSON.parse(url.searchParams.get('state') ?? '{}') as {
      canRepair?: boolean
      offerRepairAgent?: boolean
      primaryLabel?: string
      repairDetails?: string[]
      rawError?: string
      summary?: string
    }
    expect(url.pathname).toBe('/plugin-recovery.html')
    expect(state.canRepair).toBe(true)
    expect(state.offerRepairAgent).toBe(false)
    expect(state.primaryLabel).toBe('一键修复')
    expect(state.summary).toContain('别着急，我们已找到可尝试的修复方案')
    expect(state.repairDetails).toEqual([
      '本轮将停用 1 个相关插件并重启验证。插件文件和数据保留。',
      '停用插件 example-plugin（保留插件文件和数据）'
    ])
    expect(state.rawError).toBe('example-plugin failed')
    expect(JSON.stringify(state)).not.toContain('1.2.3')
  })

  it('shows one untried upgrade and nothing else in the plan', () => {
    const model = startupRecoveryViewModel({
      message: 'dsh-better-sidebar failed',
      plugins: ['dsh-better-sidebar'],
      launchDirectory: '/tmp/profile',
      locale: 'zh',
      plan: buildRepairPlan({
        plugins: ['dsh-better-sidebar'],
        upgrades: [{ packageName: 'dsh-better-sidebar', targetVersion: '0.31.0', installedVersion: '0.30.0' }]
      })
    })
    expect(model.primaryLabel).toBe('一键修复')
    expect(model.repairDetails).toEqual([
      '本轮将升级 1 个相关插件并重启验证。若仍未解决，下轮将停用相关插件。',
      '升级插件 dsh-better-sidebar（当前 0.30.0） 至 0.31.0'
    ])
  })

  it('offers a compatible market upgrade, then disable after that version is recorded', async () => {
    const home = join(tmpdir(), `dsh-startup-market-${Date.now()}`)
    temporary.push(home)
    await writeProfile(home, 'desktop', 'round-plugin')
    clearManifestCache()
    const fetchFn = (async () => new Response(JSON.stringify({
      'dist-tags': { latest: '2.0.0' },
      versions: { '2.0.0': { name: 'round-plugin', version: '2.0.0' } }
    }), { status: 200 })) as typeof fetch
    const request = {
      dshHome: home,
      profile: DESKTOP_PROFILE,
      plugins: ['round-plugin'],
      appVersion: '0.12.1',
      runtimeVersion: '0.2.2',
      locale: 'zh' as const,
      fetchFn
    }
    const first = await loadStartupRecoveryPlan(request)
    expect(first.action).toBe('upgrade')
    expect(first.upgrades[0]?.installedVersion).toBe('1.0.0')
    expect(first.upgrades[0]?.targetVersion).toBe('2.0.0')
    await recordStartupRepairRound(home, '0.12.1', first, 'restart')
    const second = await loadStartupRecoveryPlan(request)
    expect(second.action).toBe('disable')
    expect(second.plugins).toEqual(['round-plugin'])
    const journal = await readFile(join(home, 'repair-journal.json'), 'utf8')
    expect(journal).toContain('2.0.0')
    expect(journal).not.toContain('插件操作')
  })
})

describe('startup recovery session', () => {
  async function recoveryHome(plugin?: string): Promise<string> {
    const home = await mkdtemp(join(tmpdir(), 'recovery-skip-'))
    temporary.push(home)
    if (plugin) await writeProfile(home, DESKTOP_PROFILE, plugin)
    return home
  }

  it.each(['empty', 'disabled', 'already-tried', 'only-skipped', 'built-in'])('offers only Safe Mode when no further skip is useful: %s', async scenario => {
    const home = await recoveryHome(scenario === 'empty' ? undefined : scenario === 'built-in' ? '@deepseek-ai/dsh-base' : 'demo')
    if (scenario === 'disabled') {
      const market = join(home, 'profiles', DESKTOP_PROFILE, '.dsh-market')
      await mkdir(market, { recursive: true })
      await writeFile(join(market, 'state.json'), JSON.stringify({ disabled: ['demo'] }))
    }
    const skip = vi.fn(), relaunch = vi.fn(), enterSafeMode = vi.fn()
    await runStartupRecovery(sessionOptions({
      dshHome: home, plugins: [], message: 'unknown', relaunch, enterSafeMode,
      skippedAllThirdParty: scenario === 'already-tried',
      skippedPackages: new Set(scenario === 'only-skipped' ? ['demo'] : []),
      skipThirdPartyThisLaunch: skip,
      show: url => {
        expect(JSON.parse(new URL(url).searchParams.get('state') ?? '{}')).toMatchObject({
          primaryAction: 'safe-mode', primaryLabel: '进入安全模式', showSafeMode: false
        })
        return true
      },
      bindRound: deliverQueued(['dsh-recovery://skip-third-party', 'dsh-recovery://safe-mode'])
    }))
    expect(skip).not.toHaveBeenCalled()
    expect(relaunch).not.toHaveBeenCalled()
    expect(enterSafeMode).toHaveBeenCalledOnce()
  })

  it('rechecks the last enabled plugin before accepting a stale skip action', async () => {
    const home = await recoveryHome('demo')
    const skip = vi.fn(), enterSafeMode = vi.fn(), relaunch = vi.fn()
    const actions: string[] = []
    await runStartupRecovery(sessionOptions({
      dshHome: home, plugins: [], skipThirdPartyThisLaunch: skip, enterSafeMode, relaunch,
      show: async url => {
        actions.push(JSON.parse(new URL(url).searchParams.get('state') ?? '{}').primaryAction)
        await writeFile(join(home, 'profiles', DESKTOP_PROFILE, 'package.json'), '{}')
        return true
      },
      bindRound: deliverQueued(['dsh-recovery://skip-third-party', 'dsh-recovery://safe-mode'])
    }))
    expect(actions).toEqual(['skip-third-party', 'safe-mode'])
    expect(enterSafeMode).toHaveBeenCalledOnce()
    expect(skip).not.toHaveBeenCalled()
    expect(relaunch).not.toHaveBeenCalled()
  })

  it('makes a one-time skip the unknown failure primary action and writes it before relaunch', async () => {
    const actions: string[] = []
    await runStartupRecovery(sessionOptions({
      dshHome: await recoveryHome('demo'), skippedPackages: new Set(['other', 'demo\0one-row']),
      plugins: [], message: 'unidentified failure', locale: 'en',
      show: url => {
        const state = JSON.parse(new URL(url).searchParams.get('state') ?? '{}')
        expect(state).toMatchObject({
          primaryAction: 'skip-third-party', primaryLabel: 'Start without third-party plugins this time',
          showSafeMode: true, safeModeOnly: false, safeModeLabel: 'Enter Safe Mode', canRepair: false
        })
        expect(state.offerRepairAgent).toBe(false)
        expect(state.summary).not.toContain('Agent')
        return true
      },
      bindRound: deliverQueued(['dsh-recovery://skip-third-party']),
      skipThirdPartyThisLaunch: async () => { await Promise.resolve(); actions.push('skip') },
      relaunch: () => { actions.push('relaunch') },
      enterSafeMode: () => { actions.push('safe-mode') }
    }))
    expect(actions).toEqual(['skip', 'relaunch'])
  })

  it('keeps Safe Mode available when preparing a one-time skip fails', async () => {
    const relaunch = vi.fn()
    const enterSafeMode = vi.fn()
    const states: string[] = []
    await runStartupRecovery(sessionOptions({
      dshHome: await recoveryHome('demo'), plugins: [], message: 'unknown', relaunch, enterSafeMode,
      show: url => { states.push(new URL(url).searchParams.get('state') ?? ''); return true },
      bindRound: deliverQueued(['dsh-recovery://skip-third-party', 'dsh-recovery://safe-mode']),
      skipThirdPartyThisLaunch: async () => { throw new Error('write refused') }
    }))
    expect(states).toHaveLength(2)
    expect(states[1]).toContain('无法保存本次跳过设置')
    expect(states[1]).toContain('进入安全模式')
    expect(relaunch).not.toHaveBeenCalled()
    expect(enterSafeMode).toHaveBeenCalledOnce()
  })

  it('lets a user enter Safe Mode without disabling the identified plugin', async () => {
    const enterSafeMode = vi.fn()
    const relaunch = vi.fn()
    await runStartupRecovery(sessionOptions({
      enterSafeMode, relaunch, skippedAllThirdParty: true, skipThirdPartyThisLaunch: vi.fn(),
      show: url => {
        expect(JSON.parse(new URL(url).searchParams.get('state') ?? '{}')).toMatchObject({
          primaryAction: 'auto-process', showSafeMode: true, safeModeOnly: false
        })
        return true
      },
      bindRound: deliverQueued(['dsh-recovery://safe-mode'])
    }))
    expect(enterSafeMode).toHaveBeenCalledOnce()
    expect(relaunch).not.toHaveBeenCalled()
  })

  it('turns off the built-in Computer Use switch and does not write the retired bundle back', async () => {
    const home = join(tmpdir(), `dsh-cua-recovery-${Date.now()}`)
    temporary.push(home)
    const profile = 'desktop'
    const directory = join(home, 'profiles', profile)
    const cua = '@deepseek-ai/dsh-cua'
    const message = 'failed to import loader entry cua-macos (@deepseek-ai/dsh-cua-macos): boom'
    const manifest = JSON.stringify({ dsh: { profile: { bundles: ['@deepseek-ai/dsh-web-app'] } } })
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), manifest)
    await writeFile(join(directory, 'cordis.patch.yml'), [
      '- id: keep-me',
      '  config: { enabled: true, note: stay }',
      '- id: ui-cua',
      "  name: '@deepseek-ai/dsh-cua'",
      '  config: { enabled: true, note: stay }'
    ].join('\n') + '\n')
    const installed = await listInstalledProfilePlugins(home, profile, 'switchable')
    expect(installed).toContain(cua)
    expect(installed).not.toContain('@deepseek-ai/dsh-cua-bundle')
    expect(startupRecoveryTargets('unrelated failure', installed)).toEqual([])
    const plugins = startupRecoveryTargets(message, installed)
    expect(plugins).toEqual([cua])
    const fetchFn = vi.fn<typeof fetch>()
    const plan = await loadStartupRecoveryPlan({ dshHome: home, profile, plugins, appVersion: '1', runtimeVersion: '1', locale: 'en', fetchFn })
    expect(plan.action).toBe('disable')
    expect(plan.plugins).toEqual([cua])
    expect(fetchFn).not.toHaveBeenCalled()
    const relaunch = vi.fn()
    await runStartupRecovery(sessionOptions({
      dshHome: home, message, plugins, loadPlan: async () => plan, relaunch,
      bindRound: deliverQueued(['dsh-recovery://auto-process'])
    }))
    expect(relaunch).toHaveBeenCalledOnce()
    expect(await readFile(join(directory, 'cordis.patch.yml'), 'utf8')).toBe([
      '- id: keep-me',
      '  config: { enabled: true, note: stay }',
      '- id: ui-cua',
      "  name: '@deepseek-ai/dsh-cua'",
      '  config: { enabled: false, note: stay }'
    ].join('\n') + '\n')
    expect(await readFile(join(directory, 'package.json'), 'utf8')).toBe(manifest)
    await expect(readFile(join(directory, '.dsh-market/state.json'), 'utf8')).rejects.toThrow()
  })

  it('offers Computer Use when the profile never wrote the switch', async () => {
    const home = join(tmpdir(), `dsh-cua-recovery-default-${Date.now()}`)
    temporary.push(home)
    const directory = join(home, 'profiles', 'desktop')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [] } } }))
    const installed = await listInstalledProfilePlugins(home, 'desktop', 'switchable')
    if (process.platform === 'linux') {
      expect(installed).not.toContain('@deepseek-ai/dsh-cua')
      return
    }
    expect(installed).toContain('@deepseek-ai/dsh-cua')
    expect(startupRecoveryTargets(
      'failed to import loader entry cua-macos (@deepseek-ai/dsh-cua-macos): boom',
      installed
    )).toEqual(['@deepseek-ai/dsh-cua'])
  })

  it('does not offer Computer Use when the switch is already off', async () => {
    const home = join(tmpdir(), `dsh-cua-recovery-off-${Date.now()}`)
    temporary.push(home)
    const directory = join(home, 'profiles', 'desktop')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [] } } }))
    await writeFile(join(directory, 'cordis.patch.yml'), "- id: ui-cua\n  name: '@deepseek-ai/dsh-cua'\n  config:\n    enabled: false\n")
    const installed = await listInstalledProfilePlugins(home, 'desktop', 'switchable')
    expect(installed).not.toContain('@deepseek-ai/dsh-cua')
    expect(startupRecoveryTargets('failed @deepseek-ai/dsh-cua-windows', installed, 'cua-runtime')).toEqual([])
  })

  it('disables the named desktop plugin and relaunches, leaving the web profile alone', async () => {
    const home = join(tmpdir(), `dsh-startup-recovery-${Date.now()}`)
    temporary.push(home)
    await writeProfile(home, 'desktop', 'example-plugin')
    await writeProfile(home, 'web', 'web-plugin')
    const actions = [
      'dsh-recovery://rollback',
      'dsh-recovery://agent',
      'dsh-recovery://show-log',
      'dsh-recovery://auto-process'
    ]
    const urls: string[] = []
    let relaunched = false
    let openedLog = false
    await runStartupRecovery({
      ...sessionOptions({
        dshHome: home,
        message: 'failed to import example-plugin',
        launchDirectory: join(home, 'profiles', 'desktop'),
        show: url => { urls.push(url); return true },
        bindRound: deliverQueued(actions),
        relaunch: () => { relaunched = true },
        quit: () => { throw new Error('quit was not requested') },
        openLog: () => { openedLog = true }
      })
    })
    expect(relaunched).toBe(true)
    expect(openedLog).toBe(true)
    expect(actions).toEqual([])
    expect(urls).toHaveLength(4)
    expect(new URL(urls[1] ?? '').searchParams.get('state')).toContain('应用版本回退还在更新卡片')
    expect(new URL(urls[2] ?? '').searchParams.get('state')).toContain('修复代理要等应用重新启动后')
    const desktopState = await readFile(join(home, 'profiles', 'desktop', '.dsh-market', 'state.json'), 'utf8')
    expect(desktopState).toContain('example-plugin')
    await expect(readFile(join(home, 'profiles', 'web', '.dsh-market', 'state.json'), 'utf8')).rejects.toThrow()
  })

  it('records a failed upgrade and shows disable on the next round', async () => {
    const upgradePlan = buildRepairPlan({
      plugins: ['example-plugin'],
      upgrades: [{ packageName: 'example-plugin', targetVersion: '2.0.0', installedVersion: '1.0.0' }]
    })
    const disablePlan = buildRepairPlan({ plugins: ['example-plugin'] })
    const recorded: string[] = []
    let upgraded = 0
    let relaunched = false
    const urls: string[] = []
    await runStartupRecovery({
      ...sessionOptions({
        show: url => { urls.push(url); return true },
        bindRound: deliverQueued(['dsh-recovery://auto-process', 'dsh-recovery://quit']),
        loadPlan: async () => recorded.includes('failed') ? disablePlan : upgradePlan,
        upgradePlugin: async () => { upgraded += 1; return { ok: false, detail: 'upgrade failed' } },
        recordRound: async (_plan, status) => { recorded.push(status) },
        relaunch: () => { relaunched = true }
      })
    })
    expect(upgraded).toBe(1)
    expect(relaunched).toBe(false)
    expect(recorded).toEqual(['pending', 'failed'])
    expect(new URL(urls[0] ?? '').searchParams.get('state')).toContain('升级插件 example-plugin（当前 1.0.0） 至 2.0.0')
    expect(new URL(urls[1] ?? '').searchParams.get('state')).toContain('停用插件 example-plugin（保留插件文件和数据）')
  })

  it('relaunches after the upgrade round is saved', async () => {
    const upgradePlan = buildRepairPlan({
      plugins: ['example-plugin'],
      upgrades: [{ packageName: 'example-plugin', targetVersion: '2.0.0', installedVersion: '1.0.0' }]
    })
    const recorded: string[] = []
    let relaunched = false
    await runStartupRecovery({
      ...sessionOptions({
        bindRound: deliverQueued(['dsh-recovery://auto-process']),
        loadPlan: async () => upgradePlan,
        upgradePlugin: async () => ({ ok: true }),
        recordRound: async (_plan, status) => { recorded.push(status) },
        relaunch: () => { relaunched = true }
      })
    })
    expect(recorded).toEqual(['pending', 'restart'])
    expect(relaunched).toBe(true)
  })

  it('keeps an action that arrives before the page finishes opening', async () => {
    let quit = 0
    let deliver: ((url: string) => void) | undefined
    await runStartupRecovery({
      ...sessionOptions({
        show: async () => {
          deliver?.('dsh-recovery://quit')
          return true
        },
        bindRound: next => {
          deliver = next
          return () => { if (deliver === next) deliver = undefined }
        },
        quit: () => { quit += 1 }
      })
    })
    expect(quit).toBe(1)
    expect(deliver).toBeUndefined()
  })

  it('cancels the wait when the recovery page does not open', async () => {
    let quit = 0
    let cleaned = false
    await expect(runStartupRecovery({
      ...sessionOptions({
        show: () => false,
        bindRound: deliver => {
          deliver('dsh-recovery://quit')
          return () => { cleaned = true }
        },
        quit: () => { quit += 1 }
      })
    })).rejects.toThrow('The startup recovery page did not open')
    expect(cleaned).toBe(true)
    expect(quit).toBe(0)
  })

  it('cancels the wait when loading the recovery page rejects', async () => {
    let cleaned = false
    await expect(runStartupRecovery({
      ...sessionOptions({
        show: () => Promise.reject(new Error('load failed')),
        bindRound: () => () => { cleaned = true }
      })
    })).rejects.toThrow('load failed')
    expect(cleaned).toBe(true)
  })

  it('ends the wait when the window closes after the page is open', async () => {
    let relaunched = false
    let cleaned = false
    await runStartupRecovery({
      ...sessionOptions({
        show: () => true,
        bindRound: (_deliver, cancel) => {
          queueMicrotask(() => { cancel() })
          return () => { cleaned = true }
        },
        relaunch: () => { relaunched = true }
      })
    })
    expect(relaunched).toBe(false)
    expect(cleaned).toBe(true)
  })

  it('cancels the wait on shutdown without raising a presentation failure', async () => {
    let quitting = false
    let cleaned = false
    await runStartupRecovery({
      ...sessionOptions({
        show: () => true,
        bindRound: (_deliver, cancel) => {
          queueMicrotask(() => {
            quitting = true
            cancel()
          })
          return () => { cleaned = true }
        },
        isQuitting: () => quitting
      })
    })
    expect(cleaned).toBe(true)
  })

  it('does not raise a failure when shutdown closes the page while it is loading', async () => {
    let quitting = false
    let cleaned = false
    await runStartupRecovery({
      ...sessionOptions({
        show: () => { quitting = true; return false },
        bindRound: () => () => { cleaned = true },
        isQuitting: () => quitting
      })
    })
    expect(cleaned).toBe(true)
  })

  it('runs the first action once', async () => {
    let quit = 0
    let shows = 0
    await runStartupRecovery({
      ...sessionOptions({
        show: async () => {
          shows += 1
          return true
        },
        bindRound: deliver => {
          queueMicrotask(() => {
            deliver('dsh-recovery://quit')
            deliver('dsh-recovery://auto-process')
          })
          return () => undefined
        },
        quit: () => { quit += 1 },
        relaunch: () => { throw new Error('duplicate action relaunched') }
      })
    })
    expect(shows).toBe(1)
    expect(quit).toBe(1)
  })

  it('lets a later round survive cleanup from the previous round', async () => {
    const actions = ['dsh-recovery://show-log', 'dsh-recovery://quit']
    let current: ((url: string) => void) | undefined
    const listeners = new Set<() => void>()
    let previous: (() => void) | undefined
    let openedLog = false
    let quit = 0
    await runStartupRecovery({
      ...sessionOptions({
        show: () => true,
        bindRound: deliver => {
          current = deliver
          const stop = (): void => undefined
          listeners.add(stop)
          const cleanup = (): void => {
            if (current === deliver) current = undefined
            listeners.delete(stop)
          }
          const stale = previous
          previous = cleanup
          stale?.()
          queueMicrotask(() => {
            const action = actions.shift()
            if (current === deliver && action !== undefined) deliver(action)
          })
          return cleanup
        },
        openLog: () => { openedLog = true },
        quit: () => { quit += 1 }
      })
    })
    expect(openedLog).toBe(true)
    expect(quit).toBe(1)
    expect(actions).toEqual([])
    expect(current).toBeUndefined()
    expect(listeners.size).toBe(0)
  })

  it('opens the recovery page for the installed plugin named by a host diagnostic', async () => {
    const home = join(tmpdir(), `dsh-startup-evidence-${Date.now()}`)
    temporary.push(home)
    await writeProfile(home, 'desktop', 'dsh-better-sidebar')
    const installed = await listInstalledProfilePlugins(home, DESKTOP_PROFILE)
    const message = [
      'dsh: startup failed: 1 required plugin did not activate',
      'Plugins waiting for services (1):',
      '  better-sidebar (required)  webRuntime'
    ].join('\n')
    const diagnostic = 'failed to activate loader entry better-sidebar (dsh-better-sidebar): pending (waiting for service: webRuntime)'
    const plugins = startupRecoveryTargets(message, installed, diagnostic)
    expect(plugins).toEqual(['dsh-better-sidebar'])
    const urls: string[] = []
    await runStartupRecovery({
      ...sessionOptions({
        dshHome: home,
        plugins,
        message,
        launchDirectory: join(home, 'profiles', 'desktop'),
        show: url => { urls.push(url); return true },
        bindRound: deliverQueued(['dsh-recovery://quit'])
      })
    })
    const state = new URL(urls[0] ?? '').searchParams.get('state') ?? ''
    expect(state).toContain('dsh-better-sidebar')
    expect(state).toContain('一键修复')
    expect(state).toContain('停用插件 dsh-better-sidebar（保留插件文件和数据）')
    expect(state).not.toContain('插件操作')
  })
})

function deliverQueued(actions: string[]): Parameters<typeof runStartupRecovery>[0]['bindRound'] {
  return deliver => {
    queueMicrotask(() => {
      const next = actions.shift()
      if (next !== undefined) deliver(next)
    })
    return () => undefined
  }
}

function sessionOptions(overrides: Partial<Parameters<typeof runStartupRecovery>[0]> = {}): Parameters<typeof runStartupRecovery>[0] {
  return {
    dshHome: '/tmp/dsh-home',
    profile: DESKTOP_PROFILE,
    message: 'example-plugin failed',
    plugins: ['example-plugin'],
    launchDirectory: '/tmp/dsh-home/profiles/desktop',
    locale: 'zh',
    theme: 'light',
    show: () => true,
    bindRound: deliver => {
      queueMicrotask(() => { deliver('dsh-recovery://quit') })
      return () => undefined
    },
    relaunch: () => undefined,
    quit: () => undefined,
    openLog: () => undefined,
    isQuitting: () => false,
    ...overrides
  }
}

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
