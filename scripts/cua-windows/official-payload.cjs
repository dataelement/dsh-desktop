/** Files the published 0.4.0-rc.2 Windows helper must contain beside the provider executable. */
const officialWindowsPayloadFiles = [
  'CuaProtocol.dll',
  'CuaProtocol.pdb',
  'Humanizer.dll',
  'Json.More.dll',
  'JsonPointer.Net.dll',
  'JsonSchema.Net.dll',
  'Microsoft.Bcl.AsyncInterfaces.dll',
  'Microsoft.WindowsAPICodePack.Core.dll',
  'Microsoft.WindowsAPICodePack.ExtendedLinguisticServices.dll',
  'Microsoft.WindowsAPICodePack.Sensors.dll',
  'Microsoft.WindowsAPICodePack.Shell.dll',
  'Microsoft.WindowsAPICodePack.ShellExtensions.dll',
  'Microsoft.WindowsAPICodePack.dll',
  'System.Buffers.dll',
  'System.Collections.Immutable.dll',
  'System.CommandLine.dll',
  'System.ComponentModel.Annotations.dll',
  'System.IO.Pipelines.dll',
  'System.Memory.dll',
  'System.Numerics.Vectors.dll',
  'System.Runtime.CompilerServices.Unsafe.dll',
  'System.Text.Encodings.Web.dll',
  'System.Text.Json.dll',
  'System.Threading.Tasks.Extensions.dll',
  'cs/System.CommandLine.resources.dll',
  'cua-helper.json',
  'de/System.CommandLine.resources.dll',
  'dsh-cua-windows.exe',
  'dsh-cua-windows.exe.config',
  'dsh-app-cast-helper.exe',
  'dsh-app-cast-helper.json',
  'dsh-app-cast-helper.LICENSE',
  'es/System.CommandLine.resources.dll',
  'fr/System.CommandLine.resources.dll',
  'it/System.CommandLine.resources.dll',
  'ja/System.CommandLine.resources.dll',
  'ko/System.CommandLine.resources.dll',
  'pl/System.CommandLine.resources.dll',
  'pt-BR/System.CommandLine.resources.dll',
  'ru/System.CommandLine.resources.dll',
  'tr/System.CommandLine.resources.dll',
  'zh-Hans/System.CommandLine.resources.dll',
  'zh-Hant/System.CommandLine.resources.dll'
]

// The upstream archive includes debugging symbols, which electron-builder
// excludes by default. Keep every runtime sidecar mandatory in the product.
const runtimeWindowsPayloadFiles = officialWindowsPayloadFiles.filter(name => name !== 'CuaProtocol.pdb')

module.exports = { officialWindowsPayloadFiles, runtimeWindowsPayloadFiles }
