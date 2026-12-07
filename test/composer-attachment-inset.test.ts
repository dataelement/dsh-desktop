import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)

/** Injected CSS for one packaged stylesheet. Reads the bundle the client loads. */
function injectedStylesheet(bundle: string, key: string): string {
  let registration: { meta: () => { stylesheets: Record<string, { text: (context: unknown) => string }> } } | undefined
  runInNewContext(bundle, {
    window: { __ModuleLoader__: { load: (value: typeof registration) => { registration = value } } },
  })
  const stylesheet = registration?.meta().stylesheets[key]
  if (stylesheet === undefined) throw new Error(`missing stylesheet ${key}`)
  return stylesheet.text({})
}

describe('composer attachment rail inset', () => {
  it('keeps the thumbnail left edge on the patched 12px text column', async () => {
    const attachmentEntry = require.resolve('@deepseek-ai/dsh-client-ui-attachment/package.json')
      .replace(/package\.json$/u, 'lib/client.js')
    const conversationEntry = require.resolve('@deepseek-ai/dsh-client-ui-conversation/package.json')
      .replace(/package\.json$/u, 'lib/client.js')
    const [attachmentBundle, conversationBundle] = await Promise.all([
      readFile(attachmentEntry, 'utf8'),
      readFile(conversationEntry, 'utf8'),
    ])
    const attachment = injectedStylesheet(attachmentBundle, 'src/client/ComposerAttachments.module.css')
    const conversation = injectedStylesheet(conversationBundle, 'src/client/skeleton/InputBar.module.css')

    // The outer rail is the rule that pulls thumbnails toward the draft.
    // A bare "12px" also appears on gaps and file cards, so match this rule.
    expect(attachment).toContain('{min-width:0;margin-bottom:-6px;padding:2px 10px 0 12px}')
    expect(attachment).not.toContain('padding:2px 10px 0}')
    expect(conversation).toContain('.uV2eYG_input{padding-left:12px}')
    expect(conversation).toContain('.uV2eYG_placeholder{left:12px}')
  })
})
