// @vitest-environment jsdom
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import React, { act } from 'react'
import * as jsx from 'react/jsx-runtime'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'
import { desktopUi } from './helpers/template-library-controls.mjs'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const officeSource = await readFile(resolve('packages/dsh-desktop-office/client.js'), 'utf8')
const manager = await readFile(resolve('packages/ppt-runtime/client/personal-template-manager.js'), 'utf8')
const pptSource = (await readFile(resolve('packages/ppt-runtime/adapter/lib/client.js'), 'utf8')).replace('/* PERSONAL_TEMPLATE_MANAGER */', manager)
let root, container, disposers = []
afterEach(async () => {
  if (root) await act(async () => root.unmount())
  for (const dispose of disposers.reverse()) dispose?.()
  disposers = []; container?.remove(); document.querySelectorAll('style[data-plugin-css]').forEach(node => node.remove())
})

async function fixture(preset = 'ptc') {
  const sessionId = 'session-a'
  const office = [{ id: 'excel-example', title: 'Excel example', mode: 'excel', revision: 'a'.repeat(24), pages: 1, pageAspectRatios: [1.6], thumbnail: 'data:image/png;base64,iVBORw0KGgo=' }]
  const ppt = [{ id: 'ppt-example', name: 'PPT example', category: 'business', palette: { background: 'FFFFFF', surface: 'F4F4F4', text: '242424', muted: '666666', accent: '3888FF', secondary: 'E7E7E9' } }]
  const seats = [], dictionaries = new Map()
  let documentMode = 'excel', presentationMode = null, currentPreset = preset
  const connection = { rpc: { async call(route, endpoint, payload) {
    if (route === '/api') {
      if (payload.endpoint === 'mode') { documentMode = payload.mode; presentationMode = null }
      return { ok: true, value: { mode: documentMode, presentationMode, selectedTemplateId: null, templates: office } }
    }
    if (endpoint === 'presentation/mode') { presentationMode = payload.mode; documentMode = null }
    return { ok: true, value: { status: 'ok', data: { templates: ppt, presentationMode, documentMode, selectedTemplateId: null } } }
  } } }
  const ctx = {
    get: () => connection,
    effect(run) { disposers.push(run()) }, on() {},
    locale: { register(ns, values) { dictionaries.set(ns, values); return () => {} } },
    slots: { inject(_seat, run) { run() }, register(meta, component) { seats.push({ meta, component, props: meta.inject(sessionId) }) } }
  }
  for (const source of [officeSource, pptSource]) {
    let plugin
    window.__ModuleLoader__ = { load({ factory }) { plugin = factory(name => {
      if (name === 'react') return React
      if (name === 'react/jsx-runtime') return jsx
      if (name === 'dsh-desktop-client-ui') return desktopUi
      return {}
    }) } }
    new Function(source)(); plugin.apply(ctx)
  }
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
  const render = () => {
    const renderSeats = name => seats.filter(({ meta }) => meta.name === name).sort((a, b) => a.meta.order - b.meta.order).map(({ meta, component, props }) => React.createElement(component, {
      ...props, key: meta.name + meta.id, sessionId, session: { blank: true }, t: key => dictionaries.get(meta.locale)?.zh[key] ?? key,
      useProjection: key => key === 'agentPreset' ? currentPreset : undefined
    }))
    return React.createElement(React.Fragment, null,
      React.createElement('div', { 'data-mode-actions': '' }, renderSeats('conversation.hero.options')),
      ...renderSeats('conversation.hero.dock'))
  }
  await act(async () => root.render(render()))
  return {
    labels() { return [...container.querySelectorAll('[data-mode-actions] button')].map(button => button.textContent) },
    panels() { return { office: container.querySelector('[data-office-dock]')?.dataset.officeDock ?? null, ppt: !!container.querySelector('[data-office-ppt-template-panel]') } },
    async setPreset(next) { currentPreset = next; await act(async () => root.render(render())) }
  }
}

it('hides PPT, Word and Excel in chat mode and restores them in agent mode', async () => {
  const f = await fixture('ptc')
  expect(f.labels()).toEqual(['PPT', 'Word', 'Excel'])
  expect(f.panels()).toEqual({ office: 'excel', ppt: false })
  await f.setPreset('chat')
  expect(f.labels()).toEqual([])
  expect(f.panels()).toEqual({ office: null, ppt: false })
  await f.setPreset('ptc')
  expect(f.labels()).toEqual(['PPT', 'Word', 'Excel'])
  expect(f.panels()).toEqual({ office: 'excel', ppt: false })
})
