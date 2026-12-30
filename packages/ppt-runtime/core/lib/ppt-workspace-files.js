import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

// Only an approved workspace whose root itself failed canonicalization may
// use the host's handle-relative operations. Never return it as a realpath.
export async function pptWorkspace(ctx, execution, workspaceDirectory) {
  try {
    return { root: await workspaceDirectory(ctx, execution) }
  } catch (error) {
    if (error?.syscall !== 'realpath' || !['EPERM', 'EACCES'].includes(error.code)) throw error
    const service = ctx.get?.('windowsWorkspaceFiles')
    if (!service) throw error
    const session = execution.agent.session
    const policy = ctx.sandboxPolicy.resolve({ session })
    if (!['workspace-write', 'danger-full-access'].includes(policy.mode) ||
        error.path !== policy.workspaceRoot || !session.header.cwd ||
        await ctx.workingDirectory.ensure(execution.agent, execution.signal) !== policy.workspaceRoot) throw error
    const root = policy.workspaceRoot
    function call(method, relative, argument) {
      if (ctx.sandboxPolicy.resolve({ session }).workspaceRoot !== root) throw new Error('Workspace changed during PPT operation')
      return service[method](execution, relative, argument)
    }
    return { root, files: {
      publish: (relative, name) => call('publishDirectory', relative, name),
      ensure: relative => call('ensureDirectory', relative),
      mkdir: relative => call('createDirectory', relative),
      write: (relative, bytes) => call('writeNewFile', relative, bytes),
      replace: (relative, bytes) => call('replaceFile', relative, bytes),
      read: (relative, limit) => call('readFile', relative, limit)
    } }
  }
}

// The source tree is private renderer output. Use relative handles for every
// file and directory in the destination tree, including its final publication.
export async function copyGeneratedTree(files, prefix, directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = prefix + '/' + entry.name
    const local = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      await files.mkdir(target)
      await copyGeneratedTree(files, target, local)
    } else if (entry.isFile()) {
      await files.write(target, await readFile(local))
    } else {
      throw new Error('Unexpected link in generated PPT files')
    }
  }
}

export async function publishWorkspaceTree(files, relative, writer) {
  const split = relative.lastIndexOf('/')
  const parent = relative.slice(0, split + 1)
  const name = relative.slice(split + 1)
  const stage = parent + '.ppt-stage-' + randomUUID()
  if (parent) await files.ensure(parent.slice(0, -1))
  await files.mkdir(stage)
  try {
    await writer(stage)
    await files.publish(stage, name)
  } catch (error) {
    throw new Error('PPT publication failed at ' + stage + ': ' + error.message, { cause: error })
  }
}
