import { readFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all'
import { describe, expect, it } from 'vitest'
import { patchPath, projectRoot } from './patch-path'

const PI_AI_ONBOARDING_PROVIDERS = [
  'openai',
  'anthropic',
  'google',
  'openrouter',
  'xai',
  'moonshotai-cn',
  'minimax-cn',
  'zai-coding-cn',
  'mistral',
  'groq',
  'together'
] as const

interface DirectoryEntry {
  provider: string
  displayName: string
  settingsNs: string
  settingsPath: string[]
  active?: boolean
}
interface ProviderRow {
  entry: DirectoryEntry
  apiKeyEnv?: string
  credential?: { configured: boolean; writable: boolean }
}
interface ReadinessState {
  status: string
  rows: ProviderRow[]
  writable: boolean
  credentialError: string | null
}
interface NativeOnboarding {
  joinProviderDirectory: (registered: { id: string; name: string }[], directory: DirectoryEntry[]) => DirectoryEntry[]
  onboardingReadiness: (state: ReadinessState) => { kind: string; reason?: string }
  zh: Record<string, string>
}

async function nativeOnboarding(): Promise<NativeOnboarding> {
  const installed = await readFile(path.join(projectRoot, 'node_modules/@deepseek-ai/dsh-client-ui-settings-models/lib/client.js'), 'utf8')
  // Execute the published factory, exposing its actual join/readiness functions;
  // this does not reimplement or extract the decision logic into a fixture.
  const source = installed.replace(/exports\.apply\s*=\s*apply;/, 'exports.onboarding = { joinProviderDirectory, onboardingReadiness, zh }; exports.apply = apply;')
  let result: NativeOnboarding | undefined
  const modules: Record<string, unknown> = {
    react: {},
    'react/jsx-runtime': {},
    '@deepseek-ai/dsh-client-ui-primitives/client': {},
    '@deepseek-ai/dsh-client-store': {}
  }
  vm.runInNewContext(source, { window: { __ModuleLoader__: {
    load({ factory }: { factory: (require: (id: string) => unknown) => { onboarding: NativeOnboarding } }) {
      result = factory(id => {
        if (!(id in modules)) throw new Error('Unexpected client dependency: ' + id)
        return modules[id]
      }).onboarding
    }
  } } })
  if (!result) throw new Error('Published Models factory did not expose onboarding decisions')
  return result
}

const directoryEntry = (provider: string, displayName = provider): DirectoryEntry => ({
  provider, displayName, settingsNs: provider === 'deepseek-official' ? 'llm-deepseek' : 'llm-pi-ai', settingsPath: []
})

describe('desktop provider onboarding contract', () => {
  it.each(PI_AI_ONBOARDING_PROVIDERS)('%s has a bundled model catalog', (provider) => {
    expect(getBuiltinModels(provider).length).toBeGreaterThan(0)
  })

  it('joins the alpha.3 directory account-first while retaining third-party declaration order', async () => {
    const native = await nativeOnboarding()
    const directory = [directoryEntry('openrouter', 'Zulu'), directoryEntry('deepseek-official'), directoryEntry('openai', 'Alpha')]
    const rows = native.joinProviderDirectory([
      { id: 'openai', name: 'OpenAI' }, { id: 'deepseek-account', name: 'Account' }
    ], directory)
    expect(rows.map(row => row.provider)).toEqual(['deepseek-account', 'deepseek-official', 'openrouter', 'openai'])
    expect(rows.find(row => row.provider === 'openai')?.active).toBe(true)
    expect(rows.find(row => row.provider === 'openrouter')?.active).toBe(false)
    expect(directory.map(row => row.provider)).toEqual(['openrouter', 'deepseek-official', 'openai'])
    expect(native.zh.onboardingTitle).toBe('接入模型提供方')
    expect(native.zh.addCatalog).toBe('第三方模型提供商')
    expect(native.zh.addCustom).toBe('自定义模型 API')
  })

  it('offers key setup only when no provider is usable and the official credential can be written', async () => {
    const native = await nativeOnboarding()
    const official: ProviderRow = {
      entry: { ...directoryEntry('deepseek-official'), active: true },
      apiKeyEnv: 'DEEPSEEK_API_KEY', credential: { configured: false, writable: true }
    }
    const state: ReadinessState = { status: 'ready', rows: [official], writable: true, credentialError: null }
    expect(native.onboardingReadiness(state)).toEqual({ kind: 'credential-missing' })
    const configured = { ...official, entry: { ...directoryEntry('openai'), active: true }, credential: { configured: true, writable: true } }
    expect(native.onboardingReadiness({ ...state, rows: [official, configured] })).toEqual({ kind: 'provider-ready' })
    expect(native.onboardingReadiness({ ...state, writable: false })).toEqual({ kind: 'unavailable', reason: 'settings-read-only' })
    expect(native.onboardingReadiness({ ...state, rows: [{ ...official, credential: { configured: false, writable: false } }] })).toEqual({ kind: 'unavailable', reason: 'credential-read-only' })
    expect(native.onboardingReadiness({ ...state, credentialError: 'offline' })).toEqual({ kind: 'unavailable', reason: 'credentials-unavailable' })
    expect(native.onboardingReadiness({ ...state, rows: [] })).toEqual({ kind: 'adapter-absent' })
    expect(native.onboardingReadiness({ ...state, status: 'loading', rows: [] })).toEqual({ kind: 'loading' })
  })

  it('retires the former fixed-provider onboarding patch in favor of native directory and readiness', async () => {
    const patch = await readFile(patchPath('@deepseek-ai/dsh-client-ui-settings-models'), 'utf8')
    expect(patch).not.toContain('ONBOARDING_PROVIDERS')
    expect(patch).not.toContain('SETTINGS_PROVIDER_PRIORITY')
  })
})
