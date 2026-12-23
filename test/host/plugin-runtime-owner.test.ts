import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'

async function crashAfterBoot(source: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'plugin-runtime-owner-'))
  const runner = join(directory, 'run.mjs')
  try {
    await writeFile(join(directory, 'plugin.mjs'), source)
    await writeFile(join(directory, 'cordis.yml'), '[]\n')
    await writeFile(runner, `
      import { boot, installFailLoud } from ${JSON.stringify(pathToFileURL(join(process.cwd(), 'node_modules/@deepseek-ai/dsh-app-boot/lib/index.js')).href)}
      installFailLoud('probe')
      await boot('probe', ${JSON.stringify(join(directory, 'cordis.yml'))}, [{
        insert: [{
          id: 'crasher',
          name: './plugin.mjs',
          __dshPluginOwner: { packageName: 'my-bundle', version: '1.0.0' }
        }]
      }])
      await new Promise(resolve => setTimeout(resolve, 1500))
    `)
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [runner], { cwd: directory, stdio: ['ignore', 'pipe', 'pipe'] })
      let output = ''
      child.stdout.on('data', chunk => { output += String(chunk) })
      child.stderr.on('data', chunk => { output += String(chunk) })
      child.once('error', reject)
      child.once('exit', () => { resolve(output) })
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

it('records the plugin that scheduled a timer crash', async () => {
  const text = await crashAfterBoot('export const name = "crasher"\nexport function apply() { setTimeout(() => { throw new Error("timer boom") }, 50) }\n')
  expect(text).toContain('[dsh-plugin-runtime-owner]')
  expect(text).toContain('my-bundle')
  expect(text).toContain('timer boom')
})

it('records the plugin that rejected a missing file read', async () => {
  const text = await crashAfterBoot('import { readFile } from "node:fs/promises"\nexport const name = "crasher"\nexport function apply() { setTimeout(() => { void readFile("/no/such/plugin-runtime-owner-file") }, 50) }\n')
  expect(text).toContain('[dsh-plugin-runtime-owner]')
  expect(text).toContain('my-bundle')
})
