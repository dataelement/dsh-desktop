const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { runtimePath } = require('./runtime-manifest.cjs')
const { buildPackageGraph } = require('./runtime-package-graph.cjs')

const wasm = '@deepseek-ai/libreoffice-kit-wasm'

function forbiddenFiles(platform) {
  const rules = [
    { rule: 'source-map', pattern: '\\.(?:[cm]?[jt]s|css)\\.map$' },
    { rule: 'ppt-private-compiler', pattern: '(^|/)dsh-ppt/node_modules/typescript(?:/|$)' }
  ]
  if (platform === 'darwin') rules.push({ rule: 'mac-wasm', pattern: '(^|/)(libreoffice-kit-wasm|office-wasm)/' })
  if (platform !== 'linux') rules.push({ rule: 'raw-wasm', pattern: '(^|/)dsoffice\\.(cjs|wasm|data|data\\.js\\.metadata)$' })
  return rules
}

/** Independent acceptance policy: checkout lock versions and explicit installed entry/native files. */
function runtimeRequirements(projectDir, platform, arch) {
  if (!['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64'].includes(platform + '-' + arch)) throw new Error('Unsupported runtime target')
  const root = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8'))
  const lock = JSON.parse(fs.readFileSync(path.join(projectDir, 'package-lock.json'), 'utf8'))
  const packageVersions = {}
  const requiredPackagePaths = {}
  const packageEntries = {}
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (!name.startsWith('node_modules/')) continue
    // Local file packages can be represented as lock links; their source manifest owns the version.
    const metadata = entry.link
      ? JSON.parse(fs.readFileSync(runtimePath(projectDir, entry.resolved) + '/package.json', 'utf8'))
      : entry
    const version = metadata.version
    if (typeof version === 'string') {
      packageVersions['app.asar/' + name] = version
      const packageName = name.slice(name.lastIndexOf('node_modules/') + 'node_modules/'.length)
      packageEntries['app.asar/' + name] = { ...metadata, name: metadata.name ?? packageName, version }
      if (!entry.dev && !entry.optional && !entry.devOptional) requiredPackagePaths['app.asar/' + name] = version
    }
  }
  // npm file: packages resolve private dependencies from their physical source directory.
  // electron-builder materializes the package, so retain that same closure under its install path.
  for (const [installation, link] of Object.entries(lock.packages)) {
    if (!installation.startsWith('node_modules/') || !link.link) continue
    runtimePath(projectDir, link.resolved)
    for (const [source, entry] of Object.entries(lock.packages)) {
      if (!source.startsWith(link.resolved + '/node_modules/')) continue
      const projected = 'app.asar/' + installation + source.slice(link.resolved.length)
      const packageName = source.slice(source.lastIndexOf('node_modules/') + 'node_modules/'.length)
      packageVersions[projected] = entry.version
      packageEntries[projected] = { ...entry, name: entry.name ?? packageName }
      if (!entry.dev && !entry.optional && !entry.devOptional) requiredPackagePaths[projected] = entry.version
    }
  }
  const requiredPackages = {}
  const requirePackage = name => {
    const version = packageVersions['app.asar/node_modules/' + name]
    if (!version) throw new Error('Required runtime package has no locked version: ' + name)
    requiredPackages[name] = version
  }
  for (const name of Object.keys(root.dependencies)) requirePackage(name)
  const files = ['out/main/index.js', 'out/main/host.js', 'out/main/operation-report-worker.js', 'out/preload/app.cjs']
    .map(name => ({ path: 'app.asar/' + name }))
  const native = (name, relative, executable = false) => {
    requirePackage(name)
    files.push({ path: 'app.asar/node_modules/' + name + '/' + relative, unpacked: true, executable })
  }
  const target = platform + '-' + arch
  if (platform === 'darwin') native('@deepseek-ai/node-addon-system-' + target, 'bin/system.node')
  else if (platform === 'linux') {
    native('@deepseek-ai/node-addon-system-' + target, 'bin/glibc/system.node')
    native('@deepseek-ai/node-addon-system-' + target, 'bin/landlock-run', true)
  }
  native('@koromix/koffi-' + target, platform + '_' + arch + '/koffi.node')
  native('@vscode/ripgrep-' + target, 'bin/' + (platform === 'win32' ? 'rg.exe' : 'rg'), true)
  const pty = 'prebuilds/' + target + '/'
  if (platform === 'win32') {
    for (const file of ['conpty.node', 'conpty_console_list.node', 'conpty/conpty.dll', 'conpty/OpenConsole.exe']) native('node-pty', pty + file)
  } else {
    native('node-pty', pty + 'pty.node')
    if (platform === 'darwin') native('node-pty', pty + 'spawn-helper', true)
  }
  const sherpa = 'sherpa-onnx-' + (platform === 'win32' ? 'win' : platform) + '-' + arch
  native(sherpa, 'sherpa-onnx.node')
  for (const name of platform === 'darwin' ? ['libonnxruntime.dylib', 'libsherpa-onnx-c-api.dylib', 'libsherpa-onnx-cxx-api.dylib']
    : platform === 'linux' ? ['libonnxruntime.so', 'libsherpa-onnx-c-api.so', 'libsherpa-onnx-cxx-api.so']
      : ['onnxruntime.dll', 'sherpa-onnx-c-api.dll', 'sherpa-onnx-cxx-api.dll']) native(sherpa, name)
  if (platform !== 'darwin') {
    native(wasm, 'prebuilds.json')
    requiredPackagePaths['app.asar/node_modules/' + wasm] = requiredPackages[wasm]
  }
  if (platform === 'win32') {
    files.push({ path: 'app.asar/build/office-wasm-cache.cjs' })
    for (const name of require('../../build/office-wasm-cache.cjs').assets) files.push({ path: 'office-wasm/' + name + '.zst' })
  }
  if (platform === 'linux') {
    for (const name of require('../../build/office-wasm-cache.cjs').assets) native(wasm, 'assets/' + name)
  }
  if (platform !== 'linux') native('@deepseek-ai/libreoffice-kit-' + target, 'bin/' + (platform === 'win32' ? 'dsoffice.exe' : 'dsoffice'), true)
  for (const name of ['packaged-pnpm-invocation.mjs', 'office-cli.mjs', 'office-engine-resolution.mjs',
    'dsh-desktop.patch.yml', 'dsh-desktop-safe.patch.yml', 'safe-mode.html', 'office-runtime/primary-runtime/runtime.json']) files.push({ path: name })
  files.push({ path: platform === 'win32' ? 'office-runtime/primary-runtime/dependencies/python/python.exe'
    : 'office-runtime/primary-runtime/dependencies/python/bin/python3', executable: true })
  // Python standalone intentionally ships these relative aliases. No other link is accepted.
  const pythonLock = JSON.parse(fs.readFileSync(path.join(projectDir, 'scripts/office-runtime/lock.json'), 'utf8'))
  const minor = pythonLock.pythonVersion.split('.').slice(0, 2).join('.')
  const python = 'office-runtime/primary-runtime/dependencies/python/'
  const allowedLinks = platform === 'win32' ? {} : {
    [python + 'bin/2to3']: '2to3-' + minor,
    [python + 'share/man/man1/python3.1']: 'python' + minor + '.1',
    [python + 'bin/python']: 'python' + minor,
    [python + 'bin/python3']: 'python' + minor,
    [python + 'bin/python3-config']: 'python' + minor + '-config',
    [python + 'lib/libpython' + minor + '.so']: 'libpython' + minor + '.so.1.0',
    [python + 'lib/pkgconfig/python3.pc']: 'python-' + minor + '.pc',
    [python + 'lib/pkgconfig/python3-embed.pc']: 'python-' + minor + '-embed.pc'
  }
  for (const entry of ['@deepseek-ai/dsh/lib/bin.js', 'pnpm/bin/pnpm.cjs', 'node-pty/lib/index.js', 'sherpa-onnx-node/sherpa-onnx.js']) files.push({ path: 'app.asar/node_modules/' + entry })
  if (platform === 'darwin' || platform === 'win32') {
    const animator = platform === 'win32' ? 'dsh-cua-animator.exe' : 'dsh-cua-animator'
    native('@deepseek-ai/dsh-cua-animations', 'native/bin/' + target + '/' + animator, true)
    if (platform === 'darwin') {
      files.push({ path: 'app.asar/node_modules/@deepseek-ai/dsh-cua-animations/native/bin/' + target + '/WindowBorder.metal', unpacked: true })
    }
  }
  if (platform === 'win32') {
    native('@deepseek-ai/dsh-app-cast', 'native/bin/' + target + '/dsh-app-cast-helper.exe', true)
  }
  if (platform === 'darwin') {
    const name = '@deepseek-ai/dsh-cua-macos'
    const directory = 'native/bin/' + target + '/'
    const currentBytes = fs.readFileSync(path.join(projectDir, 'node_modules', name, directory, 'current.json'))
    const current = JSON.parse(currentBytes.toString())
    if (!/^[a-f0-9]{64}$/u.test(current.bundle)) throw new Error('Invalid locked CUA native bundle')
    files.push({ path: 'app.asar/node_modules/' + name + '/' + directory + 'current.json', sha256: createHash('sha256').update(currentBytes).digest('hex') })
    native(name, directory + current.bundle + '/DSH Computer Use.app/Contents/MacOS/dsh-cua-native', true)
  } else if (platform === 'win32') {
    // The published helper is framework-dependent. The gate names its executable, protocol, config and sidecars.
    const { runtimeWindowsPayloadFiles } = require('../cua-windows/official-payload.cjs')
    for (const file of runtimeWindowsPayloadFiles) {
      native('@deepseek-ai/dsh-cua-windows', 'native/bin/win-' + arch + '/' + file, file.endsWith('.exe'))
    }
  }
  // pnpm's published distribution intentionally contains these npm aliases.
  const packageAliases = Object.fromEntries(['string-width', 'strip-ansi', 'wrap-ansi'].map(name => [
    'app.asar/node_modules/pnpm/dist/node_modules/' + name + '-cjs', name
  ]))
  // pnpm's fixed distribution owns a private dependency tree absent from the root npm lock.
  const bundled = path.join(projectDir, 'node_modules/pnpm/dist/node_modules')
  const visitBundled = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        const manifest = path.join(full, 'package.json')
        const relative = path.relative(projectDir, full).split(path.sep).join('/')
        if (/(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+$/u.test(relative) && fs.existsSync(manifest)) {
          packageEntries['app.asar/' + relative] = JSON.parse(fs.readFileSync(manifest, 'utf8'))
        }
        visitBundled(full)
      }
    }
  }
  visitBundled(bundled)
  const packageGraph = buildPackageGraph(packageEntries, requiredPackagePaths)
  return { release: root.version, packageVersions, requiredPackagePaths, requiredPackages, files, allowedLinks, packageAliases, packageGraph, forbiddenFiles: forbiddenFiles(platform) }
}

module.exports = { runtimeRequirements, forbiddenFiles }
