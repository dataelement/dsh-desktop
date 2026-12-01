import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildPnpmShimCommand,
  buildProfileInstallArguments,
  buildProfilePluginCommandEnvironment,
  buildProfilePluginRemoveArguments,
  diagnosticLine,
  ensureProfilePnpmShim,
  installProfileDependenciesWithDsh,
  removeProfilePluginWithDsh
} from '../src/main/profile/profile-plugin-command'
import { electronNodeExecutable } from '../src/main/shell/backend/electron-node-executable'
import { resolveTestNodeExecutable } from './node-executable'
const TEST_NODE_EXECUTABLE = resolveTestNodeExecutable()

const existingRunnerPath = join(
  __dirname,
  '..',
  'packages',
  'dsh-desktop-market-installer',
  'pnpm-runner.mjs'
)

describe('profile-plugin-command', () => {
  const testDir = join(__dirname, '.temp-profile-plugin-command-test')

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it.each(['desktop', 'Enterprise', 'Enterprise_Team-1'])('uses exact %s cwd and argv for install and removal', async (profile) => {
    const directory = join(testDir, 'profiles', profile)
    const reportPath = join(testDir, 'report.json')
    const entry = join(testDir, 'fake-dsh.mjs')
    await mkdir(join(directory, 'node_modules', 'kept'), { recursive: true })
    await writeFile(join(directory, 'pnpm-lock.yaml'), 'preserved lock')
    await writeFile(join(directory, 'node_modules', 'kept', 'data'), 'preserved tree')
    await writeFile(entry, `
      import { writeFileSync } from 'node:fs'
      writeFileSync(${JSON.stringify(reportPath)}, JSON.stringify({ cwd: process.cwd(), argv: process.argv.slice(2) }))
    `)
    const options = {
      dshHome: testDir,
      profile,
      dshEntryPath: entry,
      nodeExecutablePath: TEST_NODE_EXECUTABLE,
      pnpmEntryPath: entry
    }
    expect(await installProfileDependenciesWithDsh(options)).toEqual({ ok: true })
    expect(JSON.parse(await readFile(reportPath, 'utf8'))).toEqual({
      cwd: directory,
      argv: ['plugin', '--profile', profile, 'install', '--no-frozen-lockfile']
    })
    expect(await removeProfilePluginWithDsh(options, '@example/plugin', true)).toEqual({ ok: true })
    expect(JSON.parse(await readFile(reportPath, 'utf8'))).toEqual({
      cwd: directory,
      argv: ['plugin', '--profile', profile, 'remove', '--workspace-root', '@example/plugin']
    })
    expect(await readFile(join(directory, 'pnpm-lock.yaml'), 'utf8')).toBe('preserved lock')
    expect(await readFile(join(directory, 'node_modules', 'kept', 'data'), 'utf8')).toBe('preserved tree')
  })

  it.each(['', '.', '..', '../desktop', 'a/b', 'a\\b', 'node_modules'])('rejects unsafe profile %j before starting commands', async (profile) => {
    const options = {
      dshHome: testDir,
      profile,
      dshEntryPath: TEST_NODE_EXECUTABLE,
      nodeExecutablePath: TEST_NODE_EXECUTABLE,
      pnpmEntryPath: TEST_NODE_EXECUTABLE
    }
    expect(() => buildProfileInstallArguments('/dsh', profile)).toThrow(/Invalid profile name/u)
    expect(() => buildProfilePluginRemoveArguments('/dsh', 'plugin', false, profile)).toThrow(/Invalid profile name/u)
    await expect(installProfileDependenciesWithDsh(options)).rejects.toThrow(/Invalid profile name/u)
    await expect(removeProfilePluginWithDsh(options, 'plugin')).rejects.toThrow(/Invalid profile name/u)
    await expect(ensureProfilePnpmShim(options)).rejects.toThrow(/Invalid profile name/u)
  })

  it('defaults install arguments to web and retains the lockfile repair flag', () => {
    expect(buildProfileInstallArguments('/dsh')).toEqual([
      '/dsh', 'plugin', '--profile', 'web', 'install', '--no-frozen-lockfile'
    ])
  })

  it.skipIf(process.platform === 'win32')('bounds timeout cleanup when the child ignores SIGTERM', async () => {
    const directory = join(testDir, 'profiles', 'desktop')
    const entry = join(testDir, 'stalled.mjs')
    const pidPath = join(testDir, 'pid')
    await mkdir(directory, { recursive: true })
    await writeFile(entry, `
      import { writeFileSync } from 'node:fs'
      process.on('SIGTERM', () => {})
      writeFileSync(${JSON.stringify(pidPath)}, String(process.pid))
      setInterval(() => {}, 100)
    `)
    const started = Date.now()
    const result = await installProfileDependenciesWithDsh({
      dshHome: testDir, profile: 'desktop', dshEntryPath: entry,
      nodeExecutablePath: TEST_NODE_EXECUTABLE, pnpmEntryPath: entry
    }, 500)
    expect(result).toMatchObject({ ok: false, mayStillBeRunning: true, detail: expect.stringContaining('timed out') })
    expect(Date.now() - started).toBeLessThan(4000)
    const pid = Number(await readFile(pidPath, 'utf8'))
    // Wait for the actual exit notification; SIGKILL dispatch alone does not prove exit.
    await expect.poll(() => {
      try { process.kill(pid, 0); return false } catch { return true }
    }).toBe(true)
  })

  it.skipIf(process.platform === 'win32')('kills descendants even after their command leader exits on SIGTERM', async () => {
    const directory = join(testDir, 'profiles', 'desktop')
    const entry = join(testDir, 'leader.mjs')
    const descendant = join(testDir, 'descendant.mjs')
    const pidPath = join(testDir, 'descendant-pid')
    await mkdir(directory, { recursive: true })
    await writeFile(descendant, `
      import { writeFileSync } from 'node:fs'
      process.on('SIGTERM', () => {})
      writeFileSync(${JSON.stringify(pidPath)}, String(process.pid))
      setInterval(() => {}, 100)
    `)
    await writeFile(entry, `
      import { spawn } from 'node:child_process'
      spawn(process.execPath, [${JSON.stringify(descendant)}], { stdio: 'ignore' })
      setInterval(() => {}, 100)
    `)
    expect(await installProfileDependenciesWithDsh({
      dshHome: testDir, profile: 'desktop', dshEntryPath: entry,
      nodeExecutablePath: TEST_NODE_EXECUTABLE, pnpmEntryPath: entry
    }, 500)).toMatchObject({ ok: false, mayStillBeRunning: true })
    const pid = Number(await readFile(pidPath, 'utf8'))
    await expect.poll(() => {
      try { process.kill(pid, 0); return false } catch { return true }
    }).toBe(true)
  })

  it.skipIf(process.platform === 'win32')('marks a signaled exit as unsafe for rollback', async () => {
    const directory = join(testDir, 'profiles', 'desktop')
    const entry = join(testDir, 'signaled.mjs')
    await mkdir(directory, { recursive: true })
    await writeFile(entry, "process.kill(process.pid, 'SIGTERM')")
    expect(await installProfileDependenciesWithDsh({
      dshHome: testDir, profile: 'desktop', dshEntryPath: entry,
      nodeExecutablePath: TEST_NODE_EXECUTABLE, pnpmEntryPath: entry
    })).toMatchObject({ ok: false, mayStillBeRunning: true, detail: expect.stringContaining('SIGTERM') })
  })

  it('can target a workspace-root package explicitly', () => {
    expect(buildProfilePluginRemoveArguments('/app/dsh/bin.js', 'dshmarket', true)).toEqual([
      '/app/dsh/bin.js',
      'plugin',
      '--profile',
      'web',
      'remove',
      '--workspace-root',
      'dshmarket'
    ])
  })

  it('runs the DSH remove command with the bundled pnpm shim on PATH', async () => {
    const profileDirectory = join(testDir, 'profiles', 'web')
    const reportPath = join(testDir, 'report.json')
    const dshEntryPath = join(testDir, 'fake-dsh.mjs')
    await mkdir(profileDirectory, { recursive: true })
    await writeFile(
      dshEntryPath,
      `
        import { spawnSync } from 'node:child_process'
        import { writeFileSync } from 'node:fs'
        const pnpm = spawnSync('pnpm', ['--version'], {
          encoding: 'utf8',
          shell: process.platform === 'win32'
        })
        writeFileSync(${JSON.stringify(reportPath)}, JSON.stringify({
          argv: process.argv.slice(2),
          dshHome: process.env.DSH_HOME,
          pnpmVersion: pnpm.stdout?.trim(),
          pnpmStatus: pnpm.status,
          pnpmError: pnpm.error?.message
        }))
        process.exit(pnpm.status ?? 1)
      `,
      'utf8'
    )

    const result = await removeProfilePluginWithDsh(
      {
        dshHome: testDir,
        dshEntryPath,
        nodeExecutablePath: TEST_NODE_EXECUTABLE,
        pnpmEntryPath: join(process.cwd(), 'node_modules', 'pnpm', 'bin', 'pnpm.cjs'),
        environment: process.env
      },
      '@example/plugin'
    )

    expect(result).toEqual({ ok: true })
    expect(JSON.parse(await readFile(reportPath, 'utf8'))).toEqual({
      argv: ['plugin', '--profile', 'web', 'remove', '@example/plugin'],
      dshHome: testDir,
      pnpmVersion: '10.34.5',
      pnpmStatus: 0
    })
  })

  it('runs package commands and both shims as Node through the Electron runtime', async () => {
    // The Desktop ships no standalone Node: the main process passes the Electron
    // executable (the macOS Helper) and its own environment, which has no Node
    // mode. Without ELECTRON_RUN_AS_NODE the command and the shims would boot
    // Electron apps instead of running dsh and pnpm.
    const electron = createRequire(import.meta.url)('electron') as string
    const profileDirectory = join(testDir, 'profiles', 'web')
    const reportPath = join(testDir, 'report.json')
    const dshEntryPath = join(testDir, 'fake-dsh.mjs')
    await mkdir(profileDirectory, { recursive: true })
    await writeFile(
      dshEntryPath,
      `
        import { spawnSync } from 'node:child_process'
        import { writeFileSync } from 'node:fs'
        const shell = process.platform === 'win32'
        const pnpm = spawnSync('pnpm', ['--version'], { encoding: 'utf8', shell })
        const node = spawnSync('node', ['-p', 'process.versions.electron'], { encoding: 'utf8', shell })
        writeFileSync(${JSON.stringify(reportPath)}, JSON.stringify({
          electron: process.versions.electron,
          pnpmVersion: pnpm.stdout?.trim(),
          shimNodeElectron: node.stdout?.trim()
        }))
        process.exit(pnpm.status ?? 1)
      `,
      'utf8'
    )
    const { ELECTRON_RUN_AS_NODE: _runAsNode, ...environment } = process.env

    const result = await removeProfilePluginWithDsh(
      {
        dshHome: testDir,
        dshEntryPath,
        nodeExecutablePath: electronNodeExecutable(electron),
        pnpmEntryPath: join(process.cwd(), 'node_modules', 'pnpm', 'bin', 'pnpm.cjs'),
        environment
      },
      '@example/plugin'
    )

    expect(result).toEqual({ ok: true })
    const report = JSON.parse(await readFile(reportPath, 'utf8'))
    expect(report.electron).toMatch(/^\d+\./u)
    expect(report.pnpmVersion).toBe('10.34.5')
    expect(report.shimNodeElectron).toBe(report.electron)
  }, 60_000)

  it('observes a fast command exit before sampling a large profile tree', async () => {
    const profileDirectory = join(testDir, 'profiles', 'web')
    const dshEntryPath = join(testDir, 'fast-dsh.mjs')
    await mkdir(join(profileDirectory, 'node_modules'), { recursive: true })
    await Promise.all(
      Array.from({ length: 1024 }, (_, index) =>
        mkdir(join(profileDirectory, 'node_modules', `package-${String(index)}`))
      )
    )
    await writeFile(dshEntryPath, 'process.exit(0)\n', 'utf8')

    await expect(removeProfilePluginWithDsh(
      {
        dshHome: testDir,
        dshEntryPath,
        nodeExecutablePath: TEST_NODE_EXECUTABLE,
        pnpmEntryPath: join(process.cwd(), 'node_modules', 'pnpm', 'bin', 'pnpm.cjs'),
        environment: process.env
      },
      '@example/plugin'
    )).resolves.toEqual({ ok: true })
  }, 10_000)
})

describe('profile pnpm shim and failure reporting', () => {
  it('keeps the desktop shim on the same lock-recovery runner Harness uses', () => {
    // Both writers share <dshHome>/.desktop-bin, so a desktop-written shim
    // that called pnpm directly would silently drop the recovery until
    // Harness next rewrote them.
    const base = {
      dshHome: '/home/.dsh',
      dshEntryPath: '/app/dsh/bin.js',
      nodeExecutablePath: '/app/node',
      pnpmEntryPath: '/app/pnpm.cjs'
    }

    expect(buildPnpmShimCommand(base)).toEqual(['/app/pnpm.cjs'])
    expect(
      buildPnpmShimCommand({ ...base, pnpmRunnerPath: '/app/missing-runner.mjs' })
    ).toEqual(['/app/pnpm.cjs'])
    expect(
      buildPnpmShimCommand({ ...base, pnpmRunnerPath: existingRunnerPath })
    ).toEqual([existingRunnerPath, '/app/pnpm.cjs'])
  })

  it.each(['web', 'desktop', 'Enterprise'])('guards the selected %s projection without guarding unrelated profiles', async (profile) => {
    const home = join(__dirname, '.temp-profile-plugin-command-runner-test')
    try {
      await mkdir(join(home, 'profiles', profile), { recursive: true })
      await writeFile(
        join(home, 'profiles', profile, 'package.json'),
        JSON.stringify({
          dsh: {
            desktop: {
              generationProjection: {
                version: 1,
                plugins: { 'generation-plugin': { visibleVersion: '1.0.0' } }
              }
            }
          }
        })
      )

      const runtime = {
        dshHome: home,
        profile: 'unrelated',
        nodeExecutablePath: TEST_NODE_EXECUTABLE,
        pnpmEntryPath: TEST_NODE_EXECUTABLE
      }
      await expect(ensureProfilePnpmShim(runtime)).resolves.toBe(join(home, '.desktop-bin'))
      await expect(ensureProfilePnpmShim({ ...runtime, profile, pnpmRunnerPath: existingRunnerPath })).resolves.toBe(join(home, '.desktop-bin'))
      await expect(ensureProfilePnpmShim({
        dshHome: home,
        profile,
        dshEntryPath: '/app/dsh/bin.js',
        nodeExecutablePath: '/app/node',
        pnpmEntryPath: '/app/pnpm.cjs',
        pnpmRunnerPath: '/app/missing-runner.mjs'
      })).rejects.toThrow(/generation-aware pnpm runner is unavailable/u)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('quotes the console-hide bootstrap in the Windows pnpm shim', async () => {
    const home = join(__dirname, '.temp-profile-plugin-command-console-hide')
    const bootstrap = 'C:\\Program Files (x86)\\DSH Desktop\\resources\\windows-hide-console-import.mjs'
    try {
      await ensureProfilePnpmShim({
        dshHome: home,
        nodeExecutablePath: '/app/node',
        pnpmEntryPath: '/app/pnpm.cjs',
        hideConsoleBootstrapPath: bootstrap
      })
      if (process.platform !== 'win32') return
      const shim = await readFile(join(home, '.desktop-bin', 'pnpm.cmd'), 'utf8')
      expect(shim).toContain(`@set "DSH_DESKTOP_HIDE_CONSOLE_BOOTSTRAP=${bootstrap}"`)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('reports the failure that names a cause, not dsh’s wrapper line', () => {
    // dsh always ends with "pnpm failed in profile directory …", which names
    // nothing — reporting that turns every failure into a dead end.
    expect(
      diagnosticLine(
        [
          'Progress: resolved 120, reused 118',
          "error: EPERM: operation not permitted, rename 'x_tmp_1_1' -> 'x'",
          'dsh: pnpm failed in profile directory C:\\profiles\\web'
        ].join('\n')
      )
    ).toContain('EPERM')
    expect(diagnosticLine('a\nb\nlast line')).toBe('last line')
    expect(diagnosticLine('   ')).toBeUndefined()
  })
})

describe('buildProfilePluginCommandEnvironment', () => {
  it('runs plugin repair through Electron Node mode on every platform', () => {
    const windows = buildProfilePluginCommandEnvironment(
      { Path: 'C:\\Windows\\System32' },
      'C:\\shim',
      'C:\\DSH Desktop\\DSH Desktop.exe',
      'win32'
    )
    const mac = buildProfilePluginCommandEnvironment(
      { PATH: '/usr/bin' },
      '/shim',
      '/Applications/DSH Desktop.app/Contents/Frameworks/DSH Desktop Helper.app/Contents/MacOS/DSH Desktop Helper',
      'darwin'
    )
    expect(windows.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(mac.ELECTRON_RUN_AS_NODE).toBe('1')
  })
  it('keeps the user PATH when the environment block stores it lowercase', () => {
    // Spreading `process.env` keeps only the casing the OS block stores, so
    // on a machine whose registry PATH value name is lowercase the previous
    // exact-case read produced an empty base PATH — plugin commands then ran
    // with just the shim and bundled-node directories (issue #232).
    const userPath = 'C:\\Windows\\System32;C:\\Users\\tester\\bin'
    const result = buildProfilePluginCommandEnvironment(
      { path: userPath },
      'C:\\shim',
      'C:\\bundled\\node.exe'
    )
    if (process.platform === 'win32') {
      expect(result.PATH).toContain(userPath)
    } else {
      // POSIX: `path` is a different variable and must stay out of PATH.
      expect(result.PATH).not.toContain(userPath)
    }
  })
})
