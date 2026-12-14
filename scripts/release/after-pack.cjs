const fs = require('node:fs')
const path = require('node:path')
const { writeRuntimeManifest } = require('./runtime-manifest.cjs')
const { runtimeRequirements } = require('./runtime-requirements.cjs')
const { Arch } = require('builder-util')
const verifyPackagedPptRuntime = require('../verify/verify-packaged-ppt-runtime.cjs')
const { afterPack: verifyOfficeRuntime } = require('../verify/verify-office-runtime.cjs')
const { verifyAsarUnpack } = require('../verify/verify-asar-unpack.cjs')
const { verifyPackagedHarness } = require('../verify/verify-packaged-harness.cjs')

const DEFAULT_UPDATE_FEED = 'https://dshdesktop.com/updates/latest/'

/** Directory builds never get electron-builder's app-update.yml: on macOS it is written only for zip/dmg. */
function writeAppUpdateConfig(context, resourcesDir) {
  const target = path.join(resourcesDir, 'app-update.yml')
  if (fs.existsSync(target)) return
  const publish = context.packager.config.publish
  const configured = Array.isArray(publish)
    ? publish.find(item => item && item.provider === 'generic' && typeof item.url === 'string')
    : null
  const url = configured ? configured.url : DEFAULT_UPDATE_FEED
  const cacheDir = context.packager.appInfo.updaterCacheDirName
  fs.writeFileSync(target, `provider: generic\nurl: ${url}\nupdaterCacheDirName: ${cacheDir}\n`)
}

/** electron-builder afterPack: package-content gates run before signing. */
module.exports = async function afterPack(context) {
  const product = context.packager.appInfo.productFilename
  const resourcesDir = context.electronPlatformName === 'darwin' || context.electronPlatformName === 'mas'
    ? path.join(context.appOutDir, `${product}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources')
  const target = { platform: context.electronPlatformName, arch: Arch[context.arch], stage: 'assembled' }
  if (target.platform === 'win32') {
    const { packOfficeWasm } = require('./pack-office-wasm.cjs')
    await packOfficeWasm(context.packager.projectDir, resourcesDir)
  }
  // Signed native files may change later. This embedded descriptor records assembly only.
  writeRuntimeManifest(resourcesDir, runtimeRequirements(context.packager.projectDir, target.platform, target.arch), target)
  verifyAsarUnpack(resourcesDir)
  await verifyPackagedHarness(context)
  await verifyPackagedPptRuntime(context)
  await verifyOfficeRuntime(context)
  writeAppUpdateConfig(context, resourcesDir)
}
