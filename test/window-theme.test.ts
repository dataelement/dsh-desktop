// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { mountWindowTheme } from '../src/preload/window-theme'

it('synchronizes fixed themes and system preference changes even when the resolved palette stays dark', async () => {
  const doc = document.implementation.createHTMLDocument()
  const ipc = { invoke: vi.fn().mockResolvedValue({ ok: true }) }
  doc.documentElement.setAttribute('data-ds-theme-source', 'light')
  const dispose = mountWindowTheme(doc, ipc)
  try {
    expect(ipc.invoke).toHaveBeenLastCalledWith('desktop-titlebar:set-theme', false, 'light')
    doc.documentElement.setAttribute('data-ds-theme-source', 'dark')
    doc.body.setAttribute('data-ds-dark-theme', '')
    await Promise.resolve()
    expect(ipc.invoke).toHaveBeenLastCalledWith('desktop-titlebar:set-theme', true, 'dark')

    doc.documentElement.setAttribute('data-ds-theme-source', 'system')
    await Promise.resolve()
    expect(ipc.invoke).toHaveBeenLastCalledWith('desktop-titlebar:set-theme', true, 'system')
    doc.body.removeAttribute('data-ds-dark-theme')
    await Promise.resolve()
    expect(ipc.invoke).toHaveBeenLastCalledWith('desktop-titlebar:set-theme', false, 'system')
  } finally {
    dispose()
  }
  ipc.invoke.mockClear()
  doc.documentElement.setAttribute('data-ds-theme-source', 'light')
  doc.body.setAttribute('data-ds-dark-theme', '')
  await Promise.resolve()
  expect(ipc.invoke).not.toHaveBeenCalled()
})

it('keeps the native backdrop until the reloaded page publishes a theme', async () => {
  const doc = document.implementation.createHTMLDocument()
  const ipc = { invoke: vi.fn().mockResolvedValue({ ok: true }) }
  const dispose = mountWindowTheme(doc, ipc)
  expect(ipc.invoke).not.toHaveBeenCalled()
  doc.documentElement.setAttribute('data-ds-theme-source', 'light')
  await Promise.resolve()
  expect(ipc.invoke).toHaveBeenCalledWith('desktop-titlebar:set-theme', false, 'light')
  doc.documentElement.removeAttribute('data-ds-theme-source')
  await Promise.resolve()
  expect(ipc.invoke).toHaveBeenCalledTimes(1)
  dispose()
})
