const fs = require('node:fs')
const path = require('node:path')
const { createRuntimeManifest, verifyRuntimeManifest } = require('./runtime-manifest.cjs')
const { runtimeRequirements } = require('./runtime-requirements.cjs')

/** Final signed Resources inventory stays outside the sealed application. Does not attest code signing. */
function finalRuntimeManifest(operation, resources, output, platform, arch, projectDir = process.cwd()) {
  resources = fs.realpathSync(resources)
  const parent = fs.realpathSync(path.dirname(path.resolve(output)))
  output = path.join(parent, path.basename(output))
  const relative = path.relative(resources, output)
  if ((!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) || parent.split(path.sep).some(part => part.endsWith('.app'))) {
    throw new Error('Final runtime sidecar must be outside the application Resources and signed .app')
  }
  if (!['create', 'verify'].includes(operation)) throw new Error('Expected create or verify')
  if (fs.existsSync(output) && !fs.lstatSync(output).isFile()) throw new Error('Final runtime sidecar is not a regular file')
  const requirements = runtimeRequirements(projectDir, platform, arch)
  const target = { platform, arch, stage: 'signed' }
  if (operation === 'create') {
    // Refuse stale output rather than replacing the evidence of an earlier build.
    const manifest = createRuntimeManifest(resources, requirements, target)
    fs.writeFileSync(output, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  }
  const manifest = verifyRuntimeManifest(resources, requirements, target, JSON.parse(fs.readFileSync(output, 'utf8')))
  console.log('Final runtime inventory verified: ' + manifest.release + ' ' + platform + '-' + arch + ', ' + manifest.files.length + ' files, ' + manifest.packages.length + ' packages')
  return manifest
}

module.exports = { finalRuntimeManifest }
if (require.main === module) {
  try {
    const [operation, resources, output, platform, arch, projectDir] = process.argv.slice(2)
    if (!operation || !resources || !output || !platform || !arch) throw new Error('Usage: node final-runtime-manifest.cjs <create|verify> <Resources> <external-output.json> <platform> <arch> [projectDir]')
    finalRuntimeManifest(operation, resources, output, platform, arch, projectDir)
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}
