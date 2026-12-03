import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

export async function createMainWindowFromSource(sourcePath: string, globals: Record<string, unknown>): Promise<unknown> {
  // Run the production factory without importing app.ts's product/profile startup side effects.
  const source = await readFile(sourcePath, 'utf8')
  const file = ts.createSourceFile('app.ts', source, ts.ScriptTarget.Latest, true)
  const factory = file.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === 'createWindow')
  if (factory === undefined) throw new Error('Main window factory is missing')
  const code = ts.transpileModule(factory.getText(file), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  return runInNewContext(`${code}\ncreateWindow('', '', '', [])`, globals)
}
