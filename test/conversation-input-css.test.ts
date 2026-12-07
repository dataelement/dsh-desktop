import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)

describe('packaged conversation input CSS', () => {
  it('injects the accessory row without an undefined client variable', async () => {
    const entry = require.resolve('@deepseek-ai/dsh-client-ui-conversation/package.json')
      .replace(/package\.json$/u, 'lib/client.js')
    const bundle = await readFile(entry, 'utf8')
    // alpha.3 delivers lazy stylesheet metadata; evaluate it through the module registration.
    let registration: { meta: () => { stylesheets: Record<string, { text: (context: unknown) => string }> } } | undefined
    runInNewContext(bundle, { window: { __ModuleLoader__: { load: (value: typeof registration) => { registration = value } } } })
    const stylesheet = registration?.meta().stylesheets['src/client/skeleton/InputBar.module.css']
    expect(stylesheet).toBeDefined()

    const styles: Array<{ textContent?: string }> = []
    const document = {
      querySelector: () => null,
      createElement: () => ({ dataset: {}, textContent: '' }),
      head: { appendChild: (style: { textContent?: string }) => { styles.push(style) } }
    }
    const style = document.createElement()
    if (stylesheet === undefined) throw new Error('InputBar stylesheet metadata is missing')
    style.textContent = stylesheet.text({})
    document.head.appendChild(style)
    expect(styles).toHaveLength(1)
    // Slot outlets keep an empty data-slot-item wrapper, so :empty never matches
    // and the accessory's 12px padding keeps pushing the draft past the image.
    expect(styles[0]?.textContent).toContain('.uV2eYG_promptRow>.uV2eYG_accessory:has([data-slot]):not(:has([data-slot-item]:not(:empty))){display:none}')
    expect(styles[0]?.textContent).toContain('.uV2eYG_input{padding-left:12px}')
    expect(styles[0]?.textContent).toContain('.uV2eYG_placeholder{left:12px}')
  })
})
