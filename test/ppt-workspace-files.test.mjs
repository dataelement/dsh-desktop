import { strict as assert } from 'node:assert'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'vitest'
import { pptWorkspace, publishWorkspaceTree, copyGeneratedTree } from '../packages/ppt-runtime/core/lib/ppt-workspace-files.js'

test('PPT uses scoped file operations only when the current policy root failed realpath', async () => {
  const root = 'R:\\workspace'
  const session = { header: { cwd: root } }
  const execution = { agent: { session }, signal: new AbortController().signal }
  const error = Object.assign(new Error('denied'), { syscall: 'realpath', code: 'EPERM', path: root })
  const fail = async () => { throw error }
  const calls = []
  const policy = { workspaceRoot: root, mode: 'workspace-write' }
  const service = { writeNewFile: (...args) => calls.push(args) }
  const ctx = { sandboxPolicy: { resolve: () => policy }, workingDirectory: { ensure: async () => root }, get: () => service }
  const workspace = await pptWorkspace(ctx, execution, fail)
  workspace.files.write('result.pptx', Buffer.from('ppt'))
  assert.deepEqual(calls, [[execution, 'result.pptx', Buffer.from('ppt')]])
  policy.workspaceRoot = 'R:\\other'
  assert.throws(() => workspace.files.write('result.pptx', Buffer.alloc(1)))
  await assert.rejects(pptWorkspace(ctx, execution, fail), e => e === error)
  policy.workspaceRoot = root
  policy.mode = 'read-only'
  await assert.rejects(pptWorkspace(ctx, execution, fail), e => e === error)
  assert.deepEqual(await pptWorkspace(ctx, execution, async () => root), { root })
})

test('workspace output becomes visible only after all generated files were written', async () => {
  const source = await mkdtemp(path.join(os.tmpdir(), 'ppt-workspace-'))
  try {
    await mkdir(path.join(source, 'slides'))
    await writeFile(path.join(source, 'slides', '母稿.json'), '一页')
    const created = []
    const files = { ensure: p => assert.equal(p, 'projects'), mkdir: p => created.push(p), write: (p, b) => created.push([p, b.toString()]),
      publish: (p, name) => created.push([p, name]) }
    await publishWorkspaceTree(files, 'projects/deck', stage => copyGeneratedTree(files, stage, source))
    const stage = created[0]
    assert.match(stage, /^projects\/\.ppt-stage-/)
    assert.deepEqual(created.slice(1), [stage + '/slides', [stage + '/slides/母稿.json', '一页'], [stage, 'deck']])
    created.length = 0
    await assert.rejects(publishWorkspaceTree(files, 'deck', () => { throw Error('disk full') }))
    assert.equal(created.some(Array.isArray), false)
  } finally {
    await rm(source, { recursive: true })
  }
})
