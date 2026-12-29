// Hooks and tests may run under Electron; inventory the physical archive, not its virtual directory.
const fs = process.versions.electron ? require('original-fs') : require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const asar = require('@electron/asar')
const { verifyPackageGraph } = require('./runtime-package-graph.cjs')

const MANIFEST_FILE = 'desktop-runtime.json'
const PACKAGE = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\/package\.json$/u
// Mach-O bundles keep the signature in the binary and only add CodeResources.
// A bundle whose executable is not Mach-O (LibreOfficeDev.app) also gets CodeDirectory,
// CodeRequirements and CodeSignature. codesign writes alternate slots as Name-N, such as CodeRequirements-1.
const SIGNED_BUNDLE_SIGNATURE = /\/_CodeSignature\/(?:CodeResources|CodeDirectory|CodeRequirements|CodeSignature)(?:-[1-9]\d*)?$/u
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Portable paths are metadata, never filesystem expressions. */
function runtimePath(root, name) {
  if (typeof name !== 'string' || !name || /[\\:\0]/u.test(name) || name.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`Invalid runtime relative path: ${JSON.stringify(name)}`)
  }
  return path.join(root, ...name.split('/'))
}

function fileRecord(name, body, executable, storage) {
  return { path: name, size: body.length, sha256: createHash('sha256').update(body).digest('hex'), executable, storage }
}

// A .map can also contain application data. Recognise v3 maps with arbitrary
// names (including indexed maps) without treating every .map as debug output.
function isSourceMap(body) {
  let value
  try {
    value = JSON.parse(body.toString('utf8').replace(/^\uFEFF/u, ''))
  } catch (error) {
    if (error instanceof SyntaxError) return false
    throw error
  }
  return value?.version === 3 && (typeof value.mappings === 'string' || Array.isArray(value.sections))
}

function physicalFileRecord(name, physical, platform) {
  const stat = fs.lstatSync(physical)
  const hash = createHash('sha256')
  const chunk = Buffer.allocUnsafe(1024 * 1024)
  const descriptor = fs.openSync(physical, 'r')
  try {
    let count
    while ((count = fs.readSync(descriptor, chunk, 0, chunk.length, null)) !== 0) hash.update(chunk.subarray(0, count))
  } finally {
    fs.closeSync(descriptor)
  }
  return { path: name, size: stat.size, sha256: hash.digest('hex'), executable: platform !== 'win32' && (stat.mode & 0o111) !== 0, storage: 'resource' }
}

/** Inventory actual Resources plus ASAR logical entries; follow only explicitly named Python aliases. */
function inventoryRuntime(resources, platform, stage = 'assembled', allowedLinks = {}, packageAliases = {}) {
  if (!fs.lstatSync(resources).isDirectory()) throw new Error('Runtime Resources is not a directory')
  resources = fs.realpathSync(resources)
  const archive = runtimePath(resources, 'app.asar')
  if (!fs.lstatSync(archive).isFile()) throw new Error('Runtime app.asar is not a regular file')
  asar.uncache(archive)
  const files = []
  const sourceMaps = new Set()
  const bodies = new Map()
  const unpacked = new Set()
  for (const entry of asar.listPackage(archive)) {
    // listPackage uses the build host's separators; persisted inventory paths are always POSIX.
    const name = entry.replaceAll('\\', '/').replace(/^\//u, '')
    runtimePath(resources, name)
    // ASAR lookup splits dirname on path.sep, so its API still needs a host-native path.
    const archiveName = path.join(...name.split('/'))
    const info = asar.statFile(archive, archiveName, false)
    if (info.link !== undefined) throw new Error(`Unexpected ASAR symlink: ${name}`)
    if (info.files) continue
    const logical = `app.asar/${name}`
    let body
    let executable = platform !== 'win32' && info.executable === true
    if (info.unpacked) {
      const physical = runtimePath(resources, `app.asar.unpacked/${name}`)
      // Check each parent too: a regular leaf under a directory symlink escapes lstat(leaf).
      let parent = resources
      for (const part of `app.asar.unpacked/${name}`.split('/')) {
        parent = path.join(parent, part)
        if (fs.lstatSync(parent).isSymbolicLink()) throw new Error(`Unexpected runtime symlink: ${parent}`)
      }
      const stat = fs.lstatSync(physical)
      if (!stat.isFile() || (stage === 'assembled' && stat.size !== info.size)) throw new Error(`Missing or incomplete unpacked runtime file: ${name}`)
      body = fs.readFileSync(physical)
      executable = platform !== 'win32' && (stat.mode & 0o111) !== 0
      unpacked.add(`app.asar.unpacked/${name}`)
    } else body = asar.extractFile(archive, archiveName)
    files.push(fileRecord(logical, body, executable, info.unpacked ? 'unpacked' : 'asar'))
    if (logical.endsWith('.map') && isSourceMap(body)) sourceMaps.add(logical)
    if (PACKAGE.test(name) || name === 'package.json' || name.endsWith('/current.json')) bodies.set(logical, body)
  }
  const visit = (directory, prefix = '') => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + entry.name
      runtimePath(resources, name)
      if (name === MANIFEST_FILE && stage === 'assembled') {
        if (!entry.isFile()) throw new Error('Runtime descriptor is not a regular file')
        continue
      }
      const physical = runtimePath(resources, name)
      if (entry.isDirectory()) visit(physical, name + '/')
      else if (entry.isFile()) {
        if (name.startsWith('app.asar.unpacked/') && !unpacked.has(name) && !(stage === 'signed' && SIGNED_BUNDLE_SIGNATURE.test(name))) throw new Error(`Untracked unpacked runtime file: ${name}`)
        files.push(physicalFileRecord(name, physical, platform))
        if (name.endsWith('.map') && !unpacked.has(name) && isSourceMap(fs.readFileSync(physical))) sourceMaps.add(name)
      } else if (entry.isSymbolicLink() && allowedLinks[name] === fs.readlinkSync(physical)) {
        const linkTarget = allowedLinks[name]
        const resolved = fs.realpathSync(physical)
        const relative = path.relative(resources, resolved)
        if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative) || !fs.statSync(resolved).isFile()) throw new Error('Runtime symlink escaped Resources: ' + name)
        files.push({ ...fileRecord(name, Buffer.from(linkTarget), platform !== 'win32' && (fs.statSync(resolved).mode & 0o111) !== 0, 'symlink'), linkTarget })
      } else throw new Error(`Unexpected runtime symlink or special file: ${name}`)
    }
  }
  visit(resources)
  files.sort((a, b) => a.path.localeCompare(b.path, 'en'))
  const packages = [...bodies].filter(([name]) => PACKAGE.test(name)).map(([name, body]) => {
    const metadata = JSON.parse(body.toString())
    const expectedName = packageAliases[name.slice(0, -'/package.json'.length)] ?? name.match(PACKAGE)[1]
    if (!record(metadata) || metadata.name !== expectedName || typeof metadata.version !== 'string' || !metadata.version) throw new Error(`Invalid runtime package: ${name}`)
    return { name: metadata.name, version: metadata.version, path: name.slice(0, -'/package.json'.length) }
  }).sort((a, b) => a.path.localeCompare(b.path, 'en'))
  return { files, packages, bodies, sourceMaps }
}

/** Check independent requirements BEFORE writing; missing files cannot become the new baseline. */
function assertRequirements(inventory, requirements, platform) {
  for (const { rule, pattern } of requirements.forbiddenFiles ?? []) {
    const match = new RegExp(pattern, 'u')
    const file = inventory.files.find(entry => match.test(entry.path) || (rule === 'source-map' && inventory.sourceMaps?.has(entry.path)))
    if (file) throw new Error(`Forbidden runtime file [${rule}]: ${file.path} (${file.size} bytes)`)
  }
  const root = JSON.parse(inventory.bodies.get('app.asar/package.json')?.toString() ?? 'null')
  if (!record(root) || root.version !== requirements.release) throw new Error('Runtime shell release version mismatch')
  const files = new Map(inventory.files.map(file => [file.path, file]))
  const packages = new Map(inventory.packages.map(pkg => [pkg.path, pkg]))
  if (requirements.packageGraph) verifyPackageGraph(inventory.packages, requirements.packageGraph)
  for (const pkg of requirements.packageGraph ? [] : inventory.packages) {
    const expected = requirements.packageVersions[pkg.path]
    if (expected && pkg.version !== expected) throw new Error(`Runtime package version mismatch: ${pkg.name}@${pkg.version}, expected ${expected}`)
  }
  for (const [name, version] of Object.entries(requirements.packageGraph ? {} : requirements.requiredPackagePaths ?? {})) {
    if (packages.get(name)?.version !== version) throw new Error(`Missing or mixed locked production package: ${name}@${version}`)
  }
  for (const [name, version] of Object.entries(requirements.requiredPackages)) {
    const pkg = packages.get(`app.asar/node_modules/${name}`)
    if (!pkg || pkg.version !== version) throw new Error(`Missing or mixed runtime package: ${name}@${version}`)
  }
  for (const required of requirements.files) {
    runtimePath('', required.path)
    const file = files.get(required.path)
    if (!file || file.size === 0) throw new Error(`Missing required runtime file: ${required.path} (0 bytes)`)
    if (required.sha256 && file.sha256 !== required.sha256) throw new Error(`Required runtime entry integrity mismatch: ${required.path}`)
    if (required.unpacked && file.storage !== 'unpacked') throw new Error(`Required native payload is not unpacked: ${required.path}`)
    if (required.executable && platform !== 'win32' && !file.executable) throw new Error(`Required runtime file lacks executable permission: ${required.path}`)
  }
}

function parseManifest(value) {
  if (!record(value) || value.schemaVersion !== 1 || !['darwin', 'linux', 'win32'].includes(value.platform)
    || !['arm64', 'x64', 'ia32'].includes(value.arch) || !['assembled', 'signed'].includes(value.stage)
    || typeof value.release !== 'string' || !value.release || typeof value.requirementsSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(value.requirementsSha256)
    || !Array.isArray(value.files) || !Array.isArray(value.packages) || !Array.isArray(value.requiredPayloads)) throw new Error('Invalid runtime descriptor')
  for (const required of value.requiredPayloads) {
    if (!record(required)) throw new Error('Invalid required runtime payload')
    runtimePath('', required.path)
    if ((required.executable !== undefined && typeof required.executable !== 'boolean')
      || (required.unpacked !== undefined && typeof required.unpacked !== 'boolean')) throw new Error('Invalid required runtime payload')
  }
  for (const file of value.files) {
    if (!record(file)) throw new Error('Invalid runtime file record')
    runtimePath('', file.path)
    if (!Number.isSafeInteger(file.size) || file.size < 0 || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(file.sha256)
      || typeof file.executable !== 'boolean' || !['asar', 'unpacked', 'resource', 'symlink'].includes(file.storage)) throw new Error('Invalid runtime file record')
  }
  for (const pkg of value.packages) {
    if (!record(pkg) || typeof pkg.name !== 'string' || typeof pkg.version !== 'string') throw new Error('Invalid runtime package record')
    runtimePath('', pkg.path)
    if (!PACKAGE.test(pkg.path + '/package.json') || !/^(?:@[a-z0-9._~-]+\/)?[a-z0-9._~-]+$/u.test(pkg.name)) throw new Error('Invalid runtime package path or name')
  }
  for (const entries of [value.files, value.packages]) {
    if (new Set(entries.map(entry => entry.path)).size !== entries.length) throw new Error('Duplicate runtime path')
  }
  return value
}

function createRuntimeManifest(resources, requirements, { platform, arch, stage = 'assembled' }) {
  let inventory
  try {
    inventory = inventoryRuntime(resources, platform, stage, requirements.allowedLinks, requirements.packageAliases)
    assertRequirements(inventory, requirements, platform)
  } catch (cause) {
    throw new Error(`[${stage} ${platform}-${arch}] ${cause.message}`, { cause })
  }
  return parseManifest({ schemaVersion: 1, platform, arch, stage, release: requirements.release,
    requirementsSha256: createHash('sha256').update(JSON.stringify(requirements)).digest('hex'), requiredPayloads: requirements.files, files: inventory.files, packages: inventory.packages })
}

function verifyRuntimeManifest(resources, requirements, expected, value = JSON.parse(fs.readFileSync(runtimePath(resources, MANIFEST_FILE), 'utf8'))) {
  const manifest = parseManifest(value)
  if (manifest.platform !== expected.platform || manifest.arch !== expected.arch || manifest.stage !== (expected.stage ?? 'assembled')) throw new Error('Runtime target or stage mismatch')
  const actual = createRuntimeManifest(resources, requirements, expected)
  for (const key of ['release', 'requirementsSha256', 'requiredPayloads', 'packages', 'files']) {
    if (JSON.stringify(actual[key]) !== JSON.stringify(manifest[key])) throw new Error(`Runtime ${key} differ from descriptor (bytes, paths, versions or executable permissions)`)
  }
  return manifest
}

function writeRuntimeManifest(resources, requirements, target) {
  const manifest = createRuntimeManifest(resources, requirements, target)
  fs.writeFileSync(runtimePath(resources, MANIFEST_FILE), JSON.stringify(manifest, null, 2) + '\n')
  return verifyRuntimeManifest(resources, requirements, target)
}

module.exports = { MANIFEST_FILE, runtimePath, inventoryRuntime, assertRequirements, parseManifest, createRuntimeManifest, verifyRuntimeManifest, writeRuntimeManifest }
