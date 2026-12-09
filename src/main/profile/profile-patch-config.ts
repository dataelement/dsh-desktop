import { isMap, isSeq, parseDocument, type YAMLMap } from 'yaml'

function textField(map: YAMLMap, key: string): string | undefined {
  const value = map.get(key)
  return typeof value === 'string' ? value : undefined
}

/** Update the last non-insert row with this id.
 * A published package name and a file:// dev install name are the same row.
 * The same rule is applied inside @deepseek-ai/dsh-config-editor by
 * patches/@deepseek-ai+dsh-config-editor+0.2.3-alpha.4.patch.
 */
export function assignProfilePatchConfig(patchText: string, id: string, name: string, config: unknown): string {
  const document = parseDocument(patchText.trim() === '' ? '[]\n' : patchText)
  const failure = document.errors[0]
  if (failure) throw failure
  if (!isSeq(document.contents)) throw new Error('Profile patch must be a YAML sequence')
  const items = document.contents
  let index = -1
  for (let rowIndex = items.items.length - 1; rowIndex >= 0; rowIndex -= 1) {
    const item = items.items[rowIndex]
    if (!isMap(item) || item.has('insert')) continue
    if (textField(item, 'id') !== id) continue
    index = rowIndex
    break
  }
  if (index < 0) document.add(document.createNode({ id, name, config }))
  else {
    const row = items.items[index]
    if (!isMap(row)) throw new Error('Profile patch row disappeared')
    document.setIn([index, 'config'], document.createNode(config))
    if (textField(row, 'name') !== name) document.setIn([index, 'name'], name)
  }
  return String(document)
}
