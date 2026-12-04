import { spawn } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { source, extractSource, sha256 } from './source.mjs'
import { existingPayload, installPayload } from './payload.mjs'

async function ownedDirectory(root, segments) {
  let current = root
  for (const segment of segments) {
    current = join(current, segment)
    try { await mkdir(current) } catch (error) { if (error.code !== 'EEXIST') throw error }
    const stat = await lstat(current)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('CUA output ancestor must be a real directory: ' + current)
  }
  return current
}

export async function installedTarget(projectDir) {
  const project = await realpath(projectDir)
  const lock = JSON.parse(await readFile(join(project, 'package-lock.json'), 'utf8'))
  const packageRoot = join(project, 'node_modules', source.packageName)
  // Do not install or replace packages here. npm ci owns their identity and JS.
  for (const part of ['node_modules', 'node_modules/@deepseek-ai', 'node_modules/' + source.packageName]) {
    const stat = await lstat(join(project, part))
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('CUA installed package must not be a link: ' + part)
  }
  const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'))
  const locked = lock.packages?.['node_modules/' + source.packageName]
  if (locked?.version !== source.npmVersion || manifest.name !== source.packageName || manifest.version !== source.npmVersion ||
      lock.packages?.['node_modules/@deepseek-ai/dsh']?.version !== source.npmVersion) {
    throw new Error('CUA native source must match the installed and locked Harness/npm version')
  }
  const bin = await ownedDirectory(packageRoot, ['native', 'bin'])
  return { project, packageRoot, target: join(bin, 'win-' + source.architecture) }
}

export function runDotnet(args, cwd, capture = false) {
  return new Promise((resolveResult, reject) => {
    const child = spawn('dotnet', args, { cwd, shell: false, timeout: 600000,
      env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1' },
      stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' })
    let stdout = ''
    if (capture) child.stdout.on('data', bytes => { stdout += bytes.toString() })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code !== 0) reject(new Error('dotnet ' + args.join(' ') + ' failed: ' + (signal ?? code)))
      else resolveResult(stdout.trim())
    })
  })
}

export async function publishFromSource({ input, checkout, published, target, run = runDotnet }) {
  // The upstream tag has no global.json. This is our explicit toolchain pin.
  await writeFile(join(checkout, 'global.json'), JSON.stringify({ sdk: { version: source.sdkVersion, rollForward: 'disable', allowPrerelease: false } }))
  if (await run(['--version'], checkout, true) !== source.sdkVersion) throw new Error('Incorrect .NET SDK; expected ' + source.sdkVersion)
  const native = join(input, 'native')
  await run(['restore', join(native, 'cua-windows.slnx'), '--locked-mode'], checkout)
  await run(['run', '--project', join(native, 'tests/Protocol.Tests.csproj'), '--configuration', 'Release', '--no-restore'], checkout)
  await run(['publish', join(native, 'entry/CuaWindows.csproj'), '--configuration', 'Release', '--runtime', 'win-x64',
    '--self-contained', 'true', '--no-restore', '--output', published], checkout)
  return installPayload(published, target, join(checkout, 'LICENSE'))
}

export async function buildNative(projectDir, { archivePath, run = runDotnet } = {}) {
  const { project, packageRoot, target } = await installedTarget(projectDir)
  const existing = await existingPayload(target)
  if (existing) return existing
  const buildRoot = await ownedDirectory(project, ['.build', 'cua-windows'])
  const work = await mkdtemp(join(buildRoot, 'build-'))
  try {
    const archive = join(work, 'source.tar.gz')
    if (archivePath) await writeFile(archive, await readFile(archivePath))
    else {
      const response = await fetch(source.archiveUrl, { signal: AbortSignal.timeout(120000) })
      if (!response.ok) throw new Error('CUA source download HTTP ' + response.status)
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length > 100 * 1024 * 1024) throw new Error('CUA source archive exceeds download limit')
      await writeFile(archive, bytes)
    }
    const checkout = join(work, 'source')
    const input = await extractSource(archive, checkout)
    const upstreamBuild = await readFile(join(input, 'src/native-build.ts'))
    const installedBuild = await readFile(join(packageRoot, 'src/native-build.ts'))
    if (sha256(upstreamBuild) !== sha256(installedBuild)) throw new Error('CUA installed native-build API differs from pinned source')
    return await publishFromSource({ input, checkout, published: join(work, 'published'), target, run })
  } finally {
    // work is a newly created private directory, never a caller-supplied target.
    await rm(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length > 2) throw new Error('Usage: node scripts/cua-windows/prepare.mjs')
    if (process.platform === 'win32') {
      if (process.arch !== source.architecture) throw new Error('CUA preparation currently supports Windows x64 only')
      const receipt = await buildNative(process.cwd())
      console.log('Verified Windows CUA native payload from ' + receipt.sourceCommit + ', SDK ' + receipt.sdkVersion)
    }
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}
