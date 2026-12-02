import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { patchPath } from './patch-path'

const projectRoot = path.resolve(import.meta.dirname, '..')

describe('cordis-plugin-loader resolution patch', () => {
  it('passes ctx.baseUrl into the new Harness runtime resolver', async () => {
    const loader = await readFile(path.join(projectRoot, 'node_modules', '@deepseek-ai', 'cordis-plugin-loader', 'lib', 'index.js'), 'utf8')
    const boot = await readFile(path.join(projectRoot, 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'lib', 'index.js'), 'utf8')
    expect(loader).toContain('parent = this.ctx.baseUrl;')
    expect(loader).toContain('this.ctx.loader.internal.import(name, parent, {})')
    expect(loader).toContain('createResolve(this.ctx.baseUrl)')
    expect(boot).toContain('async function createRuntimeResolution(options)')
  })

  it('delegates imports with the owning base URL and preserves inner failures', async () => {
    const { EntryTree } = await import('@deepseek-ai/cordis-plugin-loader')
    const tree = Object.create(EntryTree.prototype)
    const baseUrl = new URL('./fixture-profile/cordis.yml', import.meta.url).href
    const calls: unknown[][] = []
    const moduleNamespace = { apply: () => {} }
    const cause = new Error('plugin private dependency failed')
    tree.ctx = { baseUrl, loader: { internal: { import: async (...args: unknown[]) => {
      calls.push(args)
      if (args[0] === 'broken-plugin') throw cause
      return moduleNamespace
    } } } }

    await expect(tree.import('fixture-plugin')).resolves.toBe(moduleNamespace)
    await expect(tree.import('broken-plugin')).rejects.toBe(cause)
    expect(calls).toEqual([['fixture-plugin', baseUrl, {}], ['broken-plugin', baseUrl, {}]])
  })

  it('includes configurable timeout and logs stuck plugin entries', async () => {
    const patch = await readFile(patchPath('@deepseek-ai/cordis-plugin-loader'), 'utf8')

    expect(patch).toContain('DSH_LOADER_TIMEOUT_MS')
    expect(patch).toContain('plugin tree initialization timed out after')
    expect(patch).toContain('stuck entries:')
  })

  it('EntryTree.prototype.await times out and throws with culprit plugin info', async () => {
    const { EntryTree } = await import('@deepseek-ai/cordis-plugin-loader')
    const hangingPromise = new Promise(() => {})
    const mockTree = Object.create(EntryTree.prototype)
    const mockEntry = {
      options: { id: 'entry-99', name: 'slow-stuck-plugin' },
      _initTask: hangingPromise,
      _failure: (stage: string, err: Error) => {
        const error = new Error(`failed to ${stage} loader entry entry-99 (slow-stuck-plugin): ${err.message}`)
        ;(error as any).dshPluginFailure = { stage, packageName: 'slow-stuck-plugin' }
        return error
      }
    }
    mockTree.entries = function*() {
      yield mockEntry
    }
    mockTree.getTasks = () => [hangingPromise]

    await expect(mockTree.await({ timeout: 50 })).rejects.toThrow(
      /failed to apply loader entry entry-99 \(slow-stuck-plugin\): plugin initialization timed out/
    )
  })
})
