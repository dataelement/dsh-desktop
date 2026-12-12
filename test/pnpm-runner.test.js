import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile, symlink, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  MARKER,
  SIDELINE_MARKER,
  blockedTargets,
  gitPrepareApprovalKey,
  lockedRenameTarget,
  mergeApprovedGitPrepareKey,
  runWithLockRecovery,
  sidelinePath,
  suspendGenerationProjectionForPnpm
} from '../packages/dsh-desktop-market-installer/pnpm-runner.mjs'

const WINDOWS_LOCK_FAILURE = [
  'Update failed: dshmarket',
  "error: EPERM: operation not permitted, rename 'C:\\Users\\u\\AppData\\Roaming\\dsh-desktop-dev\\harness\\profiles\\web\\node_modules\\argparse_tmp_19856_4' -> 'C:\\Users\\u\\AppData\\Roaming\\dsh-desktop-dev\\harness\\profiles\\web\\node_modules\\argparse'",
  '    at Worker.<anonymous> (D:\\AA\\DSH Desktop Dev\\resources\\app\\node_modules\\pnpm\\dist\\pnpm.cjs:104217:22)'
].join('\n')

it('dispatches pnpm through a linked package directory and preserves its exit code', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pnpm linked entry ')))
  try {
    const linkedPackage = join(root, 'linked installer')
    await symlink(resolve('packages/dsh-desktop-market-installer'), linkedPackage, 'junction')
    const pnpm = join(root, 'fake-pnpm.cjs')
    await writeFile(pnpm, 'console.log("pnpm-dispatched"); process.exitCode = 7;')
    const result = spawnSync(process.execPath, [join(linkedPackage, 'pnpm-runner.mjs'), pnpm, '--version'], {
      cwd: root, encoding: 'utf8', timeout: 10000
    })
    expect(result.error).toBeUndefined()
    expect(result.stdout).toContain('pnpm-dispatched')
    expect(result.status).toBe(7)
    // Importing the linked runner as a library must not execute its CLI.
    const imported = spawnSync(process.execPath, ['--input-type=module', '-e',
      `await import(${JSON.stringify(new URL('../packages/dsh-desktop-market-installer/pnpm-runner.mjs', import.meta.url).href)}); console.log("imported");`
    ], { cwd: root, encoding: 'utf8', timeout: 10000 })
    expect(imported.status).toBe(0)
    expect(imported.stdout).toBe('imported\n')
  } finally { await rm(root, { recursive: true, force: true }) }
})

const BLOCKED_TARGET =
  'C:\\Users\\u\\AppData\\Roaming\\dsh-desktop-dev\\harness\\profiles\\web\\node_modules\\argparse'

const GIT_SHA = 'c36e0d9992d31a81972e8eebe5208eab7d2e7ed3'
const GIT_EXACT_KEY = `@linxin666/dsh-remote-web-ui@git+ssh://git@github.com/zhu1090093659/dsh-web.git#${GIT_SHA}&path:/packages/dsh-remote-web-ui`
const GIT_PREPARE_FAILURE = [
  'ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED Failed to prepare git-hosted package',
  'onlyBuiltDependencies:',
  `  - "${GIT_EXACT_KEY}"`
].join('\n')

function fakePnpm(runs) {
  const calls = []
  const spawnProcess = (executable, args, options) => {
    const run = runs[calls.length] ?? { code: 0, output: '' }
    calls.push({ executable, args, options })
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.pid = 4242
    child.kill = () => {
      child.emit('exit', null, 'SIGKILL')
      return true
    }
    if (run.silent) return child
    queueMicrotask(() => {
      if (run.output) child.stderr.emit('data', run.output)
      child.emit('exit', run.code, null)
    })
    return child
  }
  return { spawnProcess, calls }
}

describe('packaged pnpm runner', () => {
  it.each(['view', 'info', 'show', 'v'])('does not suspend generation projections for read-only %s queries', async command => {
    const { spawnProcess, calls } = fakePnpm([{ code: 0, output: '' }])
    const isolateProjection = vi.fn(() => { throw new Error('A metadata query must not rewrite the Profile') })
    const result = await runWithLockRecovery('/node', ['/pnpm.cjs', command, 'plugin', '--json'], {
      spawnProcess, isolateProjection, watchActivity: () => undefined
    })
    expect(result.code).toBe(0)
    expect(isolateProjection).not.toHaveBeenCalled()
    expect(calls[0].options.env.DSH_DESKTOP_REGISTRY_VIEW).toMatch(/registry-view\.mjs$/u)
  })

  it('extracts only a safe exact key from pnpm git prepare failures', () => {
    expect(gitPrepareApprovalKey(GIT_PREPARE_FAILURE)).toBe(GIT_EXACT_KEY)
    expect(gitPrepareApprovalKey(GIT_PREPARE_FAILURE.replace('github.com/', 'evil.example/')))
      .toBeUndefined()
    expect(gitPrepareApprovalKey(`onlyBuiltDependencies:\n  - "${GIT_EXACT_KEY}"`))
      .toBeUndefined()
  })

  it('maps an approved repository to pnpm 10s pinned git key', () => {
    const yaml = [
      'packages:',
      '  - .',
      'allowBuilds:',
      "  '@linxin666/dsh-remote-web-ui': true",
      '  @linxin666/dsh-remote-web-ui@git+https://github.com/zhu1090093659/dsh-web.git: true',
      ''
    ].join('\r\n')
    const merged = mergeApprovedGitPrepareKey(yaml, GIT_PREPARE_FAILURE)
    expect(merged.key).toBe(GIT_EXACT_KEY)
    expect(merged.workspaceYaml).toContain(`  "${GIT_EXACT_KEY}": true\r\n`)

    const unrelated = yaml.replace('zhu1090093659/dsh-web', 'other/repo')
    expect(mergeApprovedGitPrepareKey(unrelated, GIT_PREPARE_FAILURE).key).toBeUndefined()
  })

  it('automatically retries a git prepare after the repository was approved', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'dsh-pnpm-git-approval-'))
    const workspacePath = join(profile, 'pnpm-workspace.yaml')
    try {
      await writeFile(workspacePath, [
        'packages:',
        '  - .',
        'allowBuilds:',
        '  @linxin666/dsh-remote-web-ui@git+https://github.com/zhu1090093659/dsh-web.git: true',
        ''
      ].join('\n'))
      const { spawnProcess, calls } = fakePnpm([
        { code: 1, output: GIT_PREPARE_FAILURE },
        { code: 0, output: '' }
      ])
      const lines = []

      const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'github:x/y'], {
        profileDirectory: profile,
        spawnProcess,
        wait: async () => undefined,
        report: (line) => lines.push(line)
      })

      expect(result.code).toBe(0)
      expect(calls).toHaveLength(2)
      expect(calls[0].options.env.npm_config_pm_on_fail).toBeUndefined()
      expect(calls[1].options.env.npm_config_pm_on_fail).toBe('ignore')
      expect(await readFile(workspacePath, 'utf8')).toContain(`"${GIT_EXACT_KEY}": true`)
      expect(lines.join('\n')).toContain('mapped the approved Git build')
    } finally {
      await rm(profile, { recursive: true, force: true })
    }
  })

  it('temporarily removes only generation-owned dependency fields and restores them', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'dsh-pnpm-projection-'))
    const manifestPath = join(profile, 'package.json')
    try {
      await writeFile(manifestPath, JSON.stringify({
        name: 'dsh-profile-web',
        dependencies: {
          'generation-plugin': '1.0.0',
          'shared-plugin': '2.0.0'
        },
        pnpm: {
          overrides: {
            'generation-plugin': 'link:../.generations/live/generation+1+x/node_modules/generation-plugin',
            'shared-plugin': '2.0.1'
          }
        },
        dsh: {
          desktop: {
            generationProjection: {
              version: 1,
              plugins: {
                'generation-plugin': {
                  generationId: 'generation+1+x',
                  visibleVersion: '1.0.0'
                }
              }
            }
          }
        }
      }))

      const isolation = await suspendGenerationProjectionForPnpm(profile)
      expect(isolation.plugins).toEqual(['generation-plugin'])
      const suspended = JSON.parse(await readFile(manifestPath, 'utf8'))
      expect(suspended.dependencies).toEqual({ 'shared-plugin': '2.0.0' })
      expect(suspended.pnpm.overrides).toEqual({ 'shared-plugin': '2.0.1' })
      expect(suspended.dsh.desktop.generationProjection.plugins).toHaveProperty('generation-plugin')

      suspended.dependencies['new-shared-plugin'] = '3.0.0'
      await writeFile(manifestPath, JSON.stringify(suspended))
      await isolation.restore()
      await isolation.restore()

      const restored = JSON.parse(await readFile(manifestPath, 'utf8'))
      expect(restored.dependencies).toEqual({
        'shared-plugin': '2.0.0',
        'new-shared-plugin': '3.0.0',
        'generation-plugin': '1.0.0'
      })
      expect(restored.pnpm.overrides).toEqual({
        'shared-plugin': '2.0.1',
        'generation-plugin': 'link:../.generations/live/generation+1+x/node_modules/generation-plugin'
      })
    } finally {
      await rm(profile, { recursive: true, force: true })
    }
  })

  it('restores generation-owned fields after pnpm fails', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'dsh-pnpm-projection-failure-'))
    const manifestPath = join(profile, 'package.json')
    try {
      await writeFile(manifestPath, JSON.stringify({
        dependencies: { 'generation-plugin': '1.0.0' },
        pnpm: {
          overrides: {
            'generation-plugin': 'link:../.generations/live/generation+1+x/node_modules/generation-plugin'
          }
        },
        dsh: {
          desktop: {
            generationProjection: {
              version: 1,
              plugins: { 'generation-plugin': { visibleVersion: '1.0.0' } }
            }
          }
        }
      }))
      const { spawnProcess, calls } = fakePnpm([
        { code: 1, output: 'ERR_PNPM_NO_MATCHING_VERSION' }
      ])

      const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'install'], {
        profileDirectory: profile,
        spawnProcess,
        wait: async () => undefined,
        report: () => undefined
      })

      expect(result.code).toBe(1)
      expect(calls).toHaveLength(1)
      const restored = JSON.parse(await readFile(manifestPath, 'utf8'))
      expect(restored.dependencies['generation-plugin']).toBe('1.0.0')
      expect(restored.pnpm.overrides['generation-plugin']).toMatch(/^link:/u)
    } finally {
      await rm(profile, { recursive: true, force: true })
    }
  })

  it('retires a generation-projected plugin when pnpm add installs it in place and keeps sibling projections', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-pnpm-projection-retire-'))
    const profile = join(home, 'profiles', 'desktop')
    const manifestPath = join(profile, 'package.json')
    const generationsRoot = join(home, 'profiles', '.generations')
    const marketGenId = 'dshmarket+1.85.1+aaaaaaaaaaaa'
    const siblingGenId = 'other-gen+2.0.0+bbbbbbbbbbbb'
    try {
      await mkdir(profile, { recursive: true })
      await mkdir(join(generationsRoot, 'live', marketGenId, 'node_modules', 'dshmarket'), { recursive: true })
      await mkdir(join(generationsRoot, 'live', siblingGenId, 'node_modules', 'other-gen'), { recursive: true })
      await writeFile(join(generationsRoot, 'live', marketGenId, 'generation.json'), JSON.stringify({
        id: marketGenId,
        pluginName: 'dshmarket',
        version: '1.85.1'
      }))
      await writeFile(join(generationsRoot, 'live', siblingGenId, 'generation.json'), JSON.stringify({
        id: siblingGenId,
        pluginName: 'other-gen',
        version: '2.0.0'
      }))
      await writeFile(join(generationsRoot, 'desired.json'), JSON.stringify([marketGenId, siblingGenId]))
      await writeFile(manifestPath, JSON.stringify({
        dependencies: {
          dshmarket: '1.85.1',
          'other-gen': '2.0.0'
        },
        pnpm: {
          overrides: {
            dshmarket: `link:../.generations/live/${marketGenId}/node_modules/dshmarket`,
            'other-gen': `link:../.generations/live/${siblingGenId}/node_modules/other-gen`
          }
        },
        dsh: {
          profile: { bundles: ['@deepseek-ai/dsh-base', 'dshmarket', 'other-gen'] },
          desktop: {
            generationProjection: {
              version: 1,
              plugins: {
                dshmarket: { generationId: marketGenId, visibleVersion: '1.85.1' },
                'other-gen': { generationId: siblingGenId, visibleVersion: '2.0.0' }
              }
            }
          }
        }
      }))

      const spawnProcess = vi.fn((executable, args) => {
        const child = new EventEmitter()
        child.stdout = new EventEmitter()
        child.stderr = new EventEmitter()
        queueMicrotask(async () => {
          const current = JSON.parse(await readFile(manifestPath, 'utf8'))
          expect(current.dependencies.dshmarket).toBeUndefined()
          expect(current.dependencies['other-gen']).toBeUndefined()
          current.dependencies.dshmarket = '1.86.1'
          await writeFile(manifestPath, JSON.stringify(current, null, 2))
          child.emit('exit', 0, null)
        })
        return child
      })

      const lines = []
      const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'dshmarket@1.86.1', '--save-exact'], {
        profileDirectory: profile,
        spawnProcess,
        wait: async () => undefined,
        report: (message) => lines.push(message)
      })

      expect(result.code).toBe(0)
      const after = JSON.parse(await readFile(manifestPath, 'utf8'))
      expect(after.dependencies).toEqual({
        dshmarket: '1.86.1',
        'other-gen': '2.0.0'
      })
      expect(after.pnpm.overrides).toEqual({
        'other-gen': `link:../.generations/live/${siblingGenId}/node_modules/other-gen`
      })
      expect(after.dsh.desktop.generationProjection.plugins).toEqual({
        'other-gen': { generationId: siblingGenId, visibleVersion: '2.0.0' }
      })
      expect(JSON.parse(await readFile(join(generationsRoot, 'desired.json'), 'utf8'))).toEqual([siblingGenId])
      expect(lines).toContain('retired 1 generation projection(s) after pnpm add')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('restores a generation-projected plugin and desired.json when pnpm add fails', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-pnpm-projection-add-fail-'))
    const profile = join(home, 'profiles', 'desktop')
    const manifestPath = join(profile, 'package.json')
    const generationsRoot = join(home, 'profiles', '.generations')
    const marketGenId = 'dshmarket+1.85.1+aaaaaaaaaaaa'
    try {
      await mkdir(profile, { recursive: true })
      await mkdir(join(generationsRoot, 'live', marketGenId, 'node_modules', 'dshmarket'), { recursive: true })
      await writeFile(join(generationsRoot, 'live', marketGenId, 'generation.json'), JSON.stringify({
        id: marketGenId,
        pluginName: 'dshmarket',
        version: '1.85.1'
      }))
      await writeFile(join(generationsRoot, 'desired.json'), JSON.stringify([marketGenId]))
      await writeFile(manifestPath, JSON.stringify({
        dependencies: { dshmarket: '1.85.1' },
        pnpm: {
          overrides: {
            dshmarket: `link:../.generations/live/${marketGenId}/node_modules/dshmarket`
          }
        },
        dsh: {
          desktop: {
            generationProjection: {
              version: 1,
              plugins: {
                dshmarket: { generationId: marketGenId, visibleVersion: '1.85.1' }
              }
            }
          }
        }
      }))

      const { spawnProcess } = fakePnpm([{ code: 1, output: 'ERR_PNPM_NO_MATCHING_VERSION' }])
      const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'dshmarket@99.0.0', '--save-exact'], {
        profileDirectory: profile,
        spawnProcess,
        wait: async () => undefined,
        report: () => undefined
      })

      expect(result.code).toBe(1)
      const after = JSON.parse(await readFile(manifestPath, 'utf8'))
      expect(after.dependencies.dshmarket).toBe('1.85.1')
      expect(after.pnpm.overrides.dshmarket).toBe(`link:../.generations/live/${marketGenId}/node_modules/dshmarket`)
      expect(JSON.parse(await readFile(join(generationsRoot, 'desired.json'), 'utf8'))).toEqual([marketGenId])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('recognizes a Windows locked rename inside a profile', () => {
    expect(lockedRenameTarget(WINDOWS_LOCK_FAILURE)).toBe(BLOCKED_TARGET)
    expect(
      lockedRenameTarget(
        "EBUSY: resource busy or locked, rename '/p/node_modules/a_tmp_1_1' -> '/p/node_modules/a'"
      )
    ).toBe('/p/node_modules/a')
  })

  it('leaves unrelated failures alone', () => {
    expect(lockedRenameTarget('ERR_PNPM_FETCH_500  GET https://registry/x failed')).toBeUndefined()
    expect(
      lockedRenameTarget("EPERM: operation not permitted, rename '/tmp/a' -> '/etc/passwd'")
    ).toBeUndefined()
    expect(lockedRenameTarget('')).toBeUndefined()
  })

  it('names the sidelined directory next to the blocked one', () => {
    expect(sidelinePath('/p/node_modules/argparse', 42)).toBe(
      `/p/node_modules/argparse${SIDELINE_MARKER}42`
    )
  })

  it('passes a successful run straight through', async () => {
    const { spawnProcess, calls } = fakePnpm([{ code: 0, output: '' }])
    const moveAside = vi.fn()

    const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'x'], {
      spawnProcess,
      moveAside,
      wait: async () => undefined
    })

    expect(result.code).toBe(0)
    expect(calls).toHaveLength(1)
    expect(moveAside).not.toHaveBeenCalled()
  })

  it('does not retry a failure that is not a locked rename', async () => {
    const { spawnProcess, calls } = fakePnpm([{ code: 1, output: 'ERR_PNPM_NO_MATCHING_VERSION' }])

    const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'x'], {
      spawnProcess,
      wait: async () => undefined
    })

    expect(result.code).toBe(1)
    expect(calls).toHaveLength(1)
  })

  it('retries once for a lock that clears on its own', async () => {
    const { spawnProcess, calls } = fakePnpm([
      { code: 1, output: WINDOWS_LOCK_FAILURE },
      { code: 0, output: '' }
    ])
    const moveAside = vi.fn()

    const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'x'], {
      spawnProcess,
      moveAside,
      wait: async () => undefined
    })

    expect(result.code).toBe(0)
    expect(calls).toHaveLength(2)
    expect(moveAside).not.toHaveBeenCalled()
  })

  it('moves the held directory aside and installs over the freed name', async () => {
    const { spawnProcess, calls } = fakePnpm([
      { code: 1, output: WINDOWS_LOCK_FAILURE },
      { code: 1, output: WINDOWS_LOCK_FAILURE },
      { code: 0, output: '' }
    ])
    const moveAside = vi.fn(async () => undefined)

    const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'x'], {
      spawnProcess,
      moveAside,
      exists: () => true,
      listEntries: async () => [],
      wait: async () => undefined,
      now: () => 1234
    })

    expect(result.code).toBe(0)
    expect(calls).toHaveLength(3)
    expect(moveAside).toHaveBeenCalledWith(
      BLOCKED_TARGET,
      `${BLOCKED_TARGET}${SIDELINE_MARKER}1234`
    )
  })

  it('stops a pnpm that has gone silent instead of waiting out the host timeout', async () => {
    const { spawnProcess, calls } = fakePnpm([{ silent: true }])
    const lines = []

    const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'x'], {
      spawnProcess,
      idleTimeoutMs: 5,
      kill: (child) => child.kill(),
      watchActivity: () => () => undefined,
      report: (message) => lines.push(message)
    })

    expect(result.code).toBe(1)
    expect(result.idleTimedOut).toBe(true)
    // A wedged run is not retried — three stuck runs are three times the wait.
    expect(calls).toHaveLength(1)
    expect(lines[0]).toContain('touched nothing')
  })

  it('keeps a quiet run that is still writing packages', async () => {
    // Without a TTY pnpm drops its progress display: resolution, a cold
    // download and a large link phase can each pass without a line. Killing
    // those would turn a slow install into a failed one.
    const { spawnProcess } = fakePnpm([{ silent: true }])
    let stopWatching = 0
    let signalActivity = () => undefined

    const running = runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'x'], {
      spawnProcess,
      idleTimeoutMs: 40,
      kill: (child) => child.kill(),
      watchActivity: (onActivity) => {
        signalActivity = onActivity
        return () => {
          stopWatching += 1
        }
      },
      report: () => undefined
    })

    // Three quiet-but-busy stretches, each shorter than the allowance.
    for (let beat = 0; beat < 3; beat += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      signalActivity()
    }
    signalActivity()
    const result = await Promise.race([
      running,
      new Promise((resolve) => setTimeout(() => resolve('still running'), 20))
    ])

    expect(result).toBe('still running')
    signalActivity = () => undefined
    await expect(running).resolves.toMatchObject({ idleTimedOut: true })
    expect(stopWatching).toBe(1)
  })

  it('recovers a run that named its blocker and then hung', async () => {
    // pnpm raises the locked rename inside a worker and has been seen never to
    // unwind from it. That run has to be stopped — and it is also the exact
    // run this recovery exists for, so being stopped must not skip it.
    const calls = []
    const spawnProcess = () => {
      const attempt = calls.length
      calls.push(attempt)
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.pid = 4242
      child.kill = () => {
        child.emit('exit', null, 'SIGKILL')
        return true
      }
      queueMicrotask(() => {
        if (attempt < 2) {
          // Reports the failure, then never exits.
          child.stderr.emit('data', WINDOWS_LOCK_FAILURE)
          return
        }
        child.emit('exit', 0, null)
      })
      return child
    }
    const moveAside = vi.fn(async () => undefined)

    const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'x'], {
      spawnProcess,
      moveAside,
      exists: () => true,
      listEntries: async () => [],
      wait: async () => undefined,
      now: () => 99,
      idleTimeoutMs: 10_000,
      stallAfterFailureMs: 5,
      killGraceMs: 5,
      kill: (child) => child.kill(),
      watchActivity: () => () => undefined,
      report: () => undefined
    })

    expect(result.code).toBe(0)
    expect(calls).toHaveLength(3)
    expect(moveAside).toHaveBeenCalledWith(
      BLOCKED_TARGET,
      `${BLOCKED_TARGET}${SIDELINE_MARKER}99`
    )
  })

  it('gives up on a run whose kill never lands', async () => {
    // taskkill can miss on Windows. Waiting for an exit that never comes would
    // be the very hang the idle timeout exists to prevent.
    const { spawnProcess } = fakePnpm([{ silent: true }])

    const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'x'], {
      spawnProcess,
      idleTimeoutMs: 5,
      killGraceMs: 5,
      kill: () => undefined,
      watchActivity: () => () => undefined,
      report: () => undefined
    })

    expect(result.code).toBe(1)
    expect(result.idleTimedOut).toBe(true)
  })

  it('says what it did, so a report without those lines names an unwrapped pnpm', async () => {
    const { spawnProcess } = fakePnpm([
      { code: 1, output: WINDOWS_LOCK_FAILURE },
      { code: 1, output: WINDOWS_LOCK_FAILURE },
      { code: 0, output: '' }
    ])
    const lines = []

    await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'x'], {
      spawnProcess,
      moveAside: async () => undefined,
      exists: () => true,
      listEntries: async () => [],
      wait: async () => undefined,
      now: () => 1234,
      report: (message) => lines.push(message)
    })

    expect(lines.join('\n')).toContain('retrying')
    const freed = lines.find((line) => line.startsWith('freed '))
    expect(freed).toContain(BLOCKED_TARGET)
    expect(lines.at(-1)).toContain('succeeded')
    expect(MARKER).toContain('dsh-desktop')
  })

  it('reports pnpm\u2019s own failure when the directory cannot be moved either', async () => {
    const { spawnProcess, calls } = fakePnpm([
      { code: 1, output: WINDOWS_LOCK_FAILURE },
      { code: 1, output: WINDOWS_LOCK_FAILURE }
    ])

    const result = await runWithLockRecovery('/node', ['/pnpm.cjs', 'add', 'x'], {
      spawnProcess,
      moveAside: async () => {
        throw new Error('EPERM')
      },
      exists: () => true,
      listEntries: async () => [],
      wait: async () => undefined
    })

    expect(result.code).toBe(1)
    expect(result.output).toContain('EPERM')
    expect(calls).toHaveLength(2)
  })

  it('frees every destination the run staged for, not only the one pnpm named', async () => {
    // pnpm reports the first blocked destination its workers hit, but an
    // update blocks on every package it has to replace. Freeing one per
    // attempt cannot finish an update that replaces four of them.
    const tree = {
      [modules()]: [
        directory('dshmarket'),
        directory('dshmarket_tmp_7408_13'),
        directory('layout-base'),
        directory('layout-base_tmp_7408_4'),
        directory('cytoscape-fcose'),
        directory('.pnpm'),
        directory('@scope')
      ],
      [modules('@scope')]: [directory('inner'), directory('inner_tmp_7408_9')],
      [modules('cytoscape-fcose', 'node_modules')]: [directory('cose-base_tmp_7408_7')]
    }

    const targets = await blockedTargets(modules('argparse'), ROOT, {
      listEntries: async (path) => tree[path] ?? [],
      exists: () => true
    })

    // pnpm's own diagnosis leads; the rest come from the staging left behind,
    // nested node_modules and scoped packages included.
    expect(targets).toEqual([
      modules('argparse'),
      modules('dshmarket'),
      modules('layout-base'),
      modules('cytoscape-fcose', 'node_modules', 'cose-base'),
      modules('@scope', 'inner')
    ])
  })

  it('offers only destinations that are actually there', async () => {
    const targets = await blockedTargets(undefined, ROOT, {
      listEntries: async (path) =>
        path === modules() ? [directory('gone_tmp_1_1'), directory('kept_tmp_1_1')] : [],
      exists: (path) => path.endsWith('kept')
    })

    expect(targets).toEqual([modules('kept')])
  })

  it('does not mistake a sidelined copy for staging', async () => {
    // `<pkg>.dsh-old-<ts>` is this runner's own leftover. Deriving a target
    // from it would name a package that was never being replaced.
    const targets = await blockedTargets(undefined, ROOT, {
      listEntries: async (path) =>
        path === modules() ? [directory(`cose-base${SIDELINE_MARKER}17`)] : [],
      exists: () => true
    })

    expect(targets).toEqual([])
  })
})

const ROOT = join('/', 'p')

/** A path under the fake profile's node_modules, in the host's own separators. */
function modules(...segments) {
  return join(ROOT, 'node_modules', ...segments)
}

function directory(name) {
  return { name, isDirectory: () => true, isSymbolicLink: () => false }
}
