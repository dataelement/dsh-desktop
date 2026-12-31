import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const projectRoot = path.resolve(import.meta.dirname, '..')

describe('DSH Desktop sidebar branding', () => {

  it('uses upstream platform-aware collapsed titlebar spacing', async () => {
    const client = await readFile(
      path.join(projectRoot, 'node_modules/@deepseek-ai/dsh-client-ui-layout/lib/client.js'),
      'utf8'
    )

    // rc.4 ships this layout client minified; the platform checks are unchanged.
    expect(client).toContain('document.documentElement.dataset.platform===`darwin`')
    expect(client).toContain('document.documentElement.hasAttribute(`data-windows-titlebar`)')
    expect(client).toContain('const collapsedWidth=!sidebarOccupied||drawer||darwin||windowsTitlebar?0:56')
    expect(client).toContain('sidebar===0?collapsedWidth')
  })

  it('keeps the desktop hide marker on the 0.4.1 sidebar brand row', async () => {
    const [sidebar, desktopUi] = await Promise.all([
      readFile(path.join(projectRoot, 'node_modules/@deepseek-ai/dsh-client-ui-sidebar/lib/client.js'), 'utf8'),
      readFile(path.join(projectRoot, 'packages/dsh-desktop-client-ui/client.js'), 'utf8')
    ])

    // 0.17 hid the wide sidebar logo through this marker. The 0.4.1 re-anchor
    // dropped it, so the official DeepSeek HARNESS wordmark became visible again.
    expect(sidebar).toContain('"data-dsh-sidebar-brand-identity":true')
    expect(desktopUi).toContain('[data-dsh-sidebar-brand-identity] { display:none !important; }')
    // 0.17 skipped the whole logo row on macOS and Windows titlebar. Keeping the
    // 0.4.1 row after hiding the mark leaves an empty band and pushes 新会话 down.
    expect(sidebar).toContain('windowsTitlebar&&toggle,!darwinDesktop&&!windowsTitlebar&&(0,react_jsx_runtime.jsxs)(`div`,{className:SidebarRoot_module_css_default.logoRow')
  })

  it('installs the source logo into the Harness static frontend', async () => {
    const packageJson = JSON.parse(
      await readFile(path.join(projectRoot, 'package.json'), 'utf8')
    ) as { scripts: { postinstall: string } }

    expect(packageJson.scripts.postinstall).toContain('node scripts/release/install-brand-assets.mjs')
  })
})
