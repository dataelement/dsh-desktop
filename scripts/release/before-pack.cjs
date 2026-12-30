const { Arch } = require('builder-util')
const { verifyOfficeWasmInput } = require('./verify-office-wasm-input.cjs')
const prepareNativeAndDmg = require('./prepare-dmg-background.cjs')

// Use the builder target, not the host. --prepackaged skips beforePack entirely.
module.exports = async context => {
  await verifyOfficeWasmInput(context.packager.projectDir, context.electronPlatformName, Arch[context.arch])
  await prepareNativeAndDmg(context)
}
