const { spawnSync, execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { existsSync, readFileSync } = require('node:fs')
const { dirname, join } = require('node:path')

const ENVIRONMENT_MARKER = '--- dsh native build environment ---'

function archName(arch) {
  if (arch === 'x64' || arch === 'arm64') return arch
  const names = { 1: 'x64', 3: 'arm64' }
  const name = names[arch]
  if (name === undefined) throw new Error('CUA native build: unsupported architecture ' + String(arch))
  return name
}

function matchingArchitecture(bytes, target) {
  if (target.platform === 'darwin') {
    return bytes.length >= 8 && bytes.readUInt32LE(0) === 0xfeedfacf
      && bytes.readUInt32LE(4) === (target.arch === 'arm64' ? 0x100000c : 0x1000007)
  }
  if (target.platform === 'win32' && bytes.length >= 64 && bytes.readUInt16LE(0) === 0x5a4d) {
    const offset = bytes.readUInt32LE(0x3c)
    return offset <= bytes.length - 6 && bytes.readUInt32LE(offset) === 0x4550
      && bytes.readUInt16LE(offset + 4) === (target.arch === 'arm64' ? 0xaa64 : 0x8664)
  }
  return false
}

function parseDeveloperEnvironment(output) {
  const lines = output.split(/\r?\n/u)
  const marker = lines.findIndex(line => line.trim() === ENVIRONMENT_MARKER)
  if (marker < 0) throw new Error('CUA native build: vcvarsall.bat printed no environment')
  const environment = {}
  for (const line of lines.slice(marker + 1)) {
    const separator = line.indexOf('=', 1)
    if (separator > 0) environment[line.slice(0, separator)] = line.slice(separator + 1)
  }
  return environment
}

function nativeBuildEnvironment(arch, environment = process.env) {
  if (process.platform !== 'win32' || environment.VSCMD_ARG_TGT_ARCH === arch) return environment
  const component = arch === 'arm64'
    ? 'Microsoft.VisualStudio.Component.VC.Tools.ARM64'
    : 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64'
  const programFiles = Object.entries(environment).find(([name]) => name.toLowerCase() === 'programfiles(x86)')?.[1]
  const located = programFiles === undefined ? undefined : spawnSync(
    join(programFiles, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
    ['-latest', '-products', '*', '-requires', component, '-property', 'installationPath'],
    { encoding: 'utf8', env: environment, windowsHide: true }
  )
  const installation = located?.status === 0 ? located.stdout.trim() : ''
  if (installation === '') throw new Error('CUA native build: win32-' + arch + ' needs Visual Studio C++ build tools (' + component + ')')
  const vcvarsall = join(installation, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat')
  const target = process.arch === arch ? arch : process.arch + '_' + arch
  const result = spawnSync('cmd.exe', ['/d', '/s', '/c', `"call "${vcvarsall}" ${target} && echo ${ENVIRONMENT_MARKER} && set"`], {
    encoding: 'utf8', env: environment, windowsHide: true, windowsVerbatimArguments: true, maxBuffer: 16 * 1024 * 1024
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error('CUA native build: vcvarsall.bat ' + target + ' failed (' + String(result.status) + ')')
  return parseDeveloperEnvironment(result.stdout)
}

function verifyBuiltBinary(binaryPath, recordPath, target, options = {}) {
  if (!existsSync(binaryPath)) throw new Error('CUA native build: missing ' + binaryPath)
  if (!existsSync(recordPath)) throw new Error('CUA native build: missing build record ' + recordPath)
  const bytes = readFileSync(binaryPath)
  const record = JSON.parse(readFileSync(recordPath, 'utf8'))
  const platform = target.platform + '-' + target.arch
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (record.platform !== platform || record.sha256 !== sha256) {
    throw new Error('CUA native build: ' + binaryPath + ' differs from its build record')
  }
  if (!matchingArchitecture(bytes, target)) throw new Error('CUA native build: ' + binaryPath + ' is not ' + platform)
  if (options.kitVersion !== undefined && record.sdk !== options.kitVersion) {
    throw new Error('CUA native build: ' + binaryPath + ' links LibreOffice Kit SDK ' + String(record.sdk) + ', but the install is ' + options.kitVersion)
  }
}

function runPackageBuild(pluginDir, arch, environment) {
  execFileSync(process.execPath, [join(pluginDir, 'native', 'build.mjs'), '--arch', arch], {
    cwd: pluginDir,
    env: environment,
    stdio: 'inherit'
  })
}

function buildCuaNative(platform, archInput, root = join(__dirname, '../..')) {
  if (platform === 'linux') return
  if (platform !== 'darwin' && platform !== 'win32') throw new Error('CUA native build: unsupported platform ' + platform)
  const arch = archName(archInput)
  const environment = nativeBuildEnvironment(arch)
  const target = { platform, arch }
  const animatorDir = join(root, 'node_modules/@deepseek-ai/dsh-cua-animations')
  if (!existsSync(join(animatorDir, 'package.json'))) throw new Error('CUA native build: @deepseek-ai/dsh-cua-animations is not installed')
  runPackageBuild(animatorDir, arch, environment)
  const animatorName = platform === 'win32' ? 'dsh-cua-animator.exe' : 'dsh-cua-animator'
  const animatorBin = join(animatorDir, 'native', 'bin', platform + '-' + arch)
  verifyBuiltBinary(join(animatorBin, animatorName), join(animatorBin, 'dsh-cua-animator.json'), target)
  if (platform === 'darwin' && !existsSync(join(animatorBin, 'WindowBorder.metal'))) {
    throw new Error('CUA native build: WindowBorder.metal was not written next to the animator')
  }
  if (platform !== 'win32') return
  const castDir = join(root, 'node_modules/@deepseek-ai/dsh-app-cast')
  if (!existsSync(join(castDir, 'package.json'))) throw new Error('CUA native build: @deepseek-ai/dsh-app-cast is not installed')
  runPackageBuild(castDir, arch, environment)
  const kit = JSON.parse(readFileSync(join(root, 'node_modules/@deepseek-ai/libreoffice-kit/package.json'), 'utf8'))
  const helperBin = join(castDir, 'native', 'bin', 'win32-' + arch)
  verifyBuiltBinary(
    join(helperBin, 'dsh-app-cast-helper.exe'),
    join(helperBin, 'dsh-app-cast-helper.json'),
    target,
    { kitVersion: kit.version }
  )
}

module.exports = { archName, matchingArchitecture, parseDeveloperEnvironment, verifyBuiltBinary, buildCuaNative }
