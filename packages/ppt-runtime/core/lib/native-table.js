import { nativeTextExtent } from './native-text.js'

const EMU = 12700
const MAX_ROWS = 24
const children = (node, name) => [...(node?.children ?? [])].filter(child => child.localName === name)
const child = (node, name) => children(node, name)[0]
const nodes = (node, name) => [...node.getElementsByTagNameNS('*', name)]
const sum = values => values.reduce((total, value) => total + value, 0)

function tableStructure(frame) {
  const table = nodes(frame, 'tbl')[0]
  if (!table) return undefined
  const rows = children(table, 'tr')
  const columns = children(child(table, 'tblGrid'), 'gridCol')
  const xfrm = child(frame, 'xfrm')
  const ext = child(xfrm, 'ext')
  const offset = child(xfrm, 'off')
  const widths = columns.map(column => Number(column.getAttribute('w')))
  const heights = rows.map(row => Number(row.getAttribute('h')))
  return { table, rows, columns, xfrm, ext, offset, widths, heights }
}

function cellStyles(row) {
  return children(row, 'tc').map(cell => {
    const body = child(cell, 'txBody')
    const properties = nodes(body, 'rPr').map(prop => prop.outerHTML)
    const paragraphProperties = nodes(body, 'pPr').map(prop => prop.outerHTML)
    return JSON.stringify([child(cell, 'tcPr')?.outerHTML, child(body, 'bodyPr')?.outerHTML, paragraphProperties, properties])
  }).join('\n')
}

/** Inspect only rectangular editable tables; merged, linked and transformed grids retain their original shape. */
export function inspectNativeTable(frame, slideNumber, canvas) {
  const info = tableStructure(frame)
  const id = nodes(frame, 'cNvPr')[0]?.getAttribute('id')
  if (!info || !id) return undefined
  const { rows, columns, widths, heights, ext, offset, xfrm } = info
  const x = Number(offset?.getAttribute('x')), y = Number(offset?.getAttribute('y'))
  const valid = frame.parentElement?.localName === 'spTree' && Boolean(ext && offset) &&
    !['rot', 'flipH', 'flipV'].some(name => xfrm.hasAttribute(name)) &&
    rows.length >= 2 && columns.length >= 2 &&
    [...widths, ...heights].every(value => Number.isSafeInteger(value) && value > 0) &&
    Math.abs(sum(widths) - Number(ext.getAttribute('cx'))) <= EMU &&
    Math.abs(sum(heights) - Number(ext.getAttribute('cy'))) <= EMU &&
    x >= 0 && y >= 0 && x + sum(widths) <= canvas.width * EMU + 1 && y + sum(heights) <= canvas.height * EMU + 1 &&
    rows.every(row => {
      const cells = children(row, 'tc')
      return cells.length === columns.length && cells.every(cell => {
        const body = child(cell, 'txBody')
        return body && nodes(body, 't').length > 0 && !nodes(body, 'fld').length &&
          !nodes(body, 'normAutofit').length && !nodes(body, 'hlinkClick').length &&
          !['rowSpan', 'gridSpan', 'hMerge', 'vMerge'].some(name => cell.hasAttribute(name)) &&
          (!child(cell, 'tcPr')?.hasAttribute('vert') || child(cell, 'tcPr').getAttribute('vert') === 'horz')
      })
    })
  const body = rows.slice(1).map(cellStylesSafe)
  // Structural growth is safe only when the last two body rows establish a reusable row style.
  const repeat = valid && body.length >= 2 && !nodes(rows.at(-1), 'extLst').length && body.at(-1) === body.at(-2)
  return { id: `s${slideNumber}-o${id}`, rows: rows.length, columns: columns.length, resizable: valid, canGrow: repeat }
}

function cellStylesSafe(row) {
  return children(row, 'tc').every(cell => child(cell, 'txBody')) ? cellStyles(row) : ''
}

export function nativeTableSlots(frame, slideNumber) {
  const info = tableStructure(frame)
  const id = nodes(frame, 'cNvPr')[0]?.getAttribute('id')
  if (!info || !id) return []
  const x = Number(info.offset?.getAttribute('x') ?? 0) / EMU
  const y = Number(info.offset?.getAttribute('y') ?? 0) / EMU
  return info.rows.flatMap((row, r) => children(row, 'tc').flatMap((cell, c) => {
    const body = child(cell, 'txBody')
    if (!body) return []
    const paragraphs = nodes(body, 'p')
    const cp = child(cell, 'tcPr')
    const rp = nodes(body, 'rPr').concat(nodes(body, 'defRPr')).find(prop => Number(prop.getAttribute('sz')) > 0)
    const fontSize = Number(rp?.getAttribute('sz')) / 100 || 18
    return [{
      elementId: `s${slideNumber}-o${id}-r${r}-c${c}`, kind: 'table-cell', role: 'body', action: 'replace-content',
      text: paragraphs.map(p => nodes(p, 't').map(t => t.textContent).join('')).join('\n'),
      paragraphs: paragraphs.map(p => ({ runs: nodes(p, 'r').map((run, index) => ({ source_run: index, text: child(run, 't')?.textContent ?? '' })) })),
      bounds: [x + sum(info.widths.slice(0, c)) / EMU, y + sum(info.heights.slice(0, r)) / EMU, info.widths[c] / EMU, info.heights[r] / EMU],
      fontSize, lineHeight: fontSize * 1.25,
      textInsets: ['marL', 'marT', 'marR', 'marB'].map((key, i) => Number(cp?.getAttribute(key) ?? (i % 2 ? 45720 : 91440)) / EMU)
    }]
  }))
}

function setBudget(items, original, target, field) {
  const total = sum(original)
  let left = target
  items.forEach((item, i) => {
    const value = i === items.length - 1 ? left : Math.round(original[i] * target / total)
    item.setAttribute(field, String(value))
    left -= value
  })
}

function wantedSize(table, entries, explicit) {
  if (explicit) return { rows: explicit.rows, columns: explicit.columns }
  if (!entries.length) return undefined
  const rows = Math.max(...entries.map(entry => entry.row)) + 1
  const columns = Math.max(...entries.map(entry => entry.column)) + 1
  // Existing callers get safe compaction only for an unambiguous matrix with a populated header.
  if (rows < 2 || columns < 2 || rows * columns !== entries.length ||
      entries.some(entry => entry.row >= table.rows || entry.column >= table.columns)) return undefined
  return { rows, columns }
}

/** Recompute geometry from the source and validated edits so export and verification use the same contract. */
export function adaptNativeTables(doc, source, instance, mode) {
  const requested = instance.table_layouts ?? []
  if (!Array.isArray(requested) || requested.length > source.tables.length ||
      new Set(requested.map(item => item?.table_id)).size !== requested.length ||
      requested.some(item => !source.tables.some(table => table.id === item?.table_id))) throw new Error('表格适配须引用当前源页的唯一表格 ID')
  if (mode !== 'adaptive') {
    if (requested.length) throw new Error('原生表格结构适配须使用受控模式')
    return { source, instance, changes: [] }
  }
  const slots = [...source.slots]
  let replacements = instance.replacements
  const changes = []
  for (const table of source.tables) {
    const prefix = table.id + '-r'
    const explicit = requested.find(item => item.table_id === table.id)
    const edits = replacements.filter(edit => typeof edit?.element_id === 'string' && edit.element_id.startsWith(prefix))
    const nonempty = edits.filter(edit => typeof edit.text === 'string' && edit.text.trim()).map(edit => {
      const dimensions = /^([0-9]+)-c([0-9]+)$/u.exec(edit.element_id.slice(prefix.length))
      if (!dimensions) throw new Error('原生表格单元格 ID 无效')
      return { row: Number(dimensions[1]), column: Number(dimensions[2]), edit }
    })
    const size = wantedSize(table, nonempty, explicit)
    if (!explicit && (!table.resizable || !size)) continue
    if (!table.resizable || !size || !Number.isInteger(size.rows) || !Number.isInteger(size.columns) ||
        size.rows < 2 || size.rows > Math.max(table.rows, MAX_ROWS) || size.columns < 2 || size.columns > table.columns ||
        (size.rows > table.rows && !table.canGrow))
      throw new Error(table.id + ' 不支持请求的行列数或行样式无法安全复用')
    if (nonempty.some(cell => cell.row >= size.rows || cell.column >= size.columns)) throw new Error(table.id + ' 调整会删除已有内容')
    if (size.rows === table.rows && size.columns === table.columns) continue
    const frame = nodes(doc, 'graphicFrame').find(item => `s${source.slideNumber}-o${nodes(item, 'cNvPr')[0]?.getAttribute('id')}` === table.id)
    const info = tableStructure(frame)
    const bodyTemplate = info.rows.at(-1)
    for (let i = info.rows.length; i < size.rows; i++) info.table.append(bodyTemplate.cloneNode(true))
    children(info.table, 'tr').slice(size.rows).forEach(row => row.remove())
    const newRows = children(info.table, 'tr')
    for (const row of newRows) children(row, 'tc').slice(size.columns).forEach(cell => cell.remove())
    info.columns.slice(size.columns).forEach(column => column.remove())
    setBudget(info.columns.slice(0, size.columns), info.widths.slice(0, size.columns), sum(info.widths), 'w')
    if (size.rows > table.rows) {
      const bodyHeights = newRows.slice(1).map(row => Number(row.getAttribute('h')))
      setBudget(newRows.slice(1), bodyHeights, sum(info.heights.slice(1)), 'h')
    }
    const totalHeight = sum(newRows.map(row => Number(row.getAttribute('h'))))
    info.ext.setAttribute('cy', String(totalHeight))
    const adapted = nativeTableSlots(frame, source.slideNumber)
    const boundsById = new Map(adapted.map(slot => [slot.elementId, slot]))
    if (nonempty.some(({ edit }) => {
      const slot = boundsById.get(edit.element_id)
      const extent = nativeTextExtent(slot, edit.text)
      return extent.width > slot.bounds[2] + .5 || extent.height > slot.bounds[3] + .5
    })) {
      if (explicit) throw new Error(table.id + ' 原字号排版容量不足，请更换版式或表格')
      // Compaction never narrows the retained columns or reduces the retained row heights.
      throw new Error(table.id + ' 无法按原字号紧凑排版')
    }
    replacements = replacements.filter(edit => !edits.includes(edit) || boundsById.has(edit.element_id))
    for (let i = slots.length - 1; i >= 0; i--) if (slots[i].elementId.startsWith(prefix)) slots.splice(i, 1)
    slots.push(...adapted)
    changes.push({ tableId: table.id, fromRows: table.rows, fromColumns: table.columns, toRows: size.rows, toColumns: size.columns })
  }
  return { source: { ...source, slots }, instance: { ...instance, replacements }, changes }
}
