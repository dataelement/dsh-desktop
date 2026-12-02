import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)

// Chromium layout, native input, and the installed alpha3 Modal cannot be
// represented by jsdom. Run in the Windows serial phase with an isolated Profile.
it('keeps exact-script approval visible and clickable in a short native viewport', async () => {
  const source = await readFile(resolve('packages/dsh-desktop-workbenches/client.js'), 'utf8')
  const css = source.match(/const css = `([\s\S]*?)`/)[1]
  const root = await mkdtemp(join(tmpdir(), 'dsh-workbench-package-client-'))
  await build({
    stdin: { resolveDir: process.cwd(), loader: 'js', contents: String.raw`
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { createPortal } from 'react-dom'
      import { Modal } from './node_modules/@deepseek-ai/dsh-client-ui-primitives/src/client/Modal.tsx'
      import { Button } from './node_modules/@deepseek-ai/dsh-client-ui-primitives/src/client/Button.tsx'
      const dictionaries = new Map()
      let plugin
      window.__ModuleLoader__ = { load({ factory }) {
        plugin = factory(name => name === 'react' ? React : name === 'react-dom' ? { createPortal } : name === '@deepseek-ai/cordis' ? { Service: { tracker: Symbol() } } : { Modal, Button })
      } }
      new Function(${JSON.stringify(source.replace('return { apply, inject:', 'return { UploadWorkbenchModal, apply, inject:'))})()
      const style = document.createElement('style')
      style.textContent = ${JSON.stringify(css)}
      document.head.append(style)
      const view = createRoot(document.getElementById('root'))
      window.renderInstall = async language => {
        const ctx = {
          slots: { inject() {} }, get() {},
          locale: { register: (ns, copy) => dictionaries.set(ns, copy), bind: ns => key => dictionaries.get(ns)?.[language]?.[key] || key },
          effect: (fn, label) => { if (label === 'workbenches: install dictionaries') fn() }
        }
        plugin.apply(ctx)
        const keys = ['native@file:source/' + 'a'.repeat(64) + '.tgz', '@scope/native@file:source/' + 'b'.repeat(64) + '.tgz']
        window.approvals = []
        const listeners = new Set()
        const service = {
          ctx, localInstallBusy: () => false, localInstallUnresolved: () => false,
          installWorkbenchPackage: keys => window.approvals.push(keys),
          subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
          getSnapshot: () => snapshot
        }
        const snapshot = { localInstall: { phase: 'error', file: { name: 'native.tgz' }, pendingBuilds: keys,
          error: 'ERR_PNPM_IGNORED_BUILDS\n' + 'long diagnostic\n'.repeat(300) } }
        view.render(React.createElement(plugin.UploadWorkbenchModal, { service, onClose() {}, onInstalled() {} }))
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        document.querySelector('details').open = true
        await new Promise(resolve => requestAnimationFrame(resolve))
        const dialog = document.querySelector('[role=dialog]')
        const button = [...dialog.querySelectorAll('button')].find(button => /Allow these|允许这些/.test(button.textContent))
        if (!button) throw new Error('Missing approval button: ' + JSON.stringify([...dialog.querySelectorAll('button')].map(button => button.textContent)))
        const bounds = button.getBoundingClientRect()
        const card = dialog.getBoundingClientRect()
        const content = dialog.firstElementChild
        const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
        const hit = document.elementFromPoint(point.x, point.y)
        return { point, card: { top: card.top, bottom: card.bottom }, viewport: innerHeight,
          hit: hit === button || button.contains(hit), scrollable: content.scrollHeight > content.clientHeight,
          horizontalOverflow: content.scrollWidth > content.clientWidth, expected: keys }
      }
    ` },
    bundle: true, platform: 'browser', format: 'iife', outfile: join(root, 'renderer.js'),
    jsx: 'automatic', logLevel: 'silent',
    // clsx is bundled into the published primitives, not shipped as a runtime
    // dependency; these source components only pass strings/false/undefined.
    plugins: [{ name: 'primitive-class-names', setup(build) {
      build.onResolve({ filter: /^clsx$/ }, () => ({ path: 'clsx', namespace: 'fixture' }))
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export default (...values) => values.filter(Boolean).join(" ")', loader: 'js' }))
    } }]
  })
  await writeFile(join(root, 'page.html'), '<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:14px/1.5 sans-serif}</style><link rel="stylesheet" href="renderer.css"><div id="root"></div><script src="renderer.js"></script>')
  const entry = join(root, 'fixture.cjs')
  await writeFile(entry, `
    const { app, BrowserWindow } = require('electron')
    const assert = require('node:assert/strict')
    app.setPath('userData', ${JSON.stringify(join(root, 'profile'))})
    app.whenReady().then(async () => {
      const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
      try {
        await win.loadFile(${JSON.stringify(join(root, 'page.html'))})
        win.webContents.debugger.attach('1.3')
        for (const [width, height] of [[900, 480], [390, 480], [900, 768]]) {
          win.setContentSize(width, height)
          for (const language of ['en', 'zh']) {
            const metrics = await win.webContents.executeJavaScript('window.renderInstall(' + JSON.stringify(language) + ')')
            console.log('MODAL-GEOMETRY', width, height, language, JSON.stringify(metrics))
            assert(metrics.card.top >= 0 && metrics.card.bottom <= metrics.viewport, 'Dialog must fit viewport')
            assert(metrics.hit, 'Approval center must hit the approval button')
            assert(metrics.scrollable, 'Long diagnostic and pending keys must scroll within content')
            assert(!metrics.horizontalOverflow, 'Exact keys must wrap without horizontal overflow')
            await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...metrics.point })
            await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...metrics.point })
            const approvals = await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => resolve(window.approvals)))')
            assert.deepEqual(approvals, [metrics.expected], 'Native click must approve only displayed exact keys')
          }
        }
        console.log('PASS native upload modal short viewport')
      } catch (error) { console.error(error); process.exitCode = 1 }
      finally { win.destroy(); app.exit(process.exitCode || 0) }
    }).catch(error => { console.error(error); app.exit(1) })
  `)
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const result = spawnSync(require('electron'), [entry], { cwd: root, env, encoding: 'utf8', timeout: 30000 })
  const evidence = result.stdout + '\n' + result.stderr
  console.log(evidence)
  // Only remove this fixture's mkdtemp root after the owning process exits cleanly.
  if (result.status === 0 && !result.error && result.signal === null) {
    await rm(root, { recursive: true, force: true })
  } else {
    console.error('Native upload modal evidence retained at', root)
  }
  expect(result.error, evidence).toBeUndefined()
  expect(result.status, evidence).toBe(0)
  expect(result.stdout).toContain('PASS native upload modal short viewport')
}, 35000)
