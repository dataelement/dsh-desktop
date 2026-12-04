const nodes = (node, name) => [...node.getElementsByTagNameNS('*', name)]
const child = (node, name) => [...(node?.children ?? [])].find(part => part.localName === name)
const EMU = 12700
const contains = ([x,y,w,h],[sx,sy,sw,sh]) => sx >= x-.5 && sy >= y-.5 && sx+sw <= x+w+.5 && sy+sh <= y+h+.5
const intersects = ([x,y,w,h],[sx,sy,sw,sh]) => x < sx+sw-.5 && y < sy+sh-.5 && sx < x+w-.5 && sy < y+h-.5

/** Only omit a direct, unlinked panel whose associated source text is entirely unused. */
export function omitEmptyPanels(doc, source, instance, canvas, mode) {
  if (mode !== 'adaptive' || instance.omit_empty_panels !== true) return []
  const values = new Map(instance.replacements.map(edit => [edit.element_id, edit.text]))
  const cleared = slot => slot.kind === 'text' && slot.role === 'body' &&
    slot.action === 'replace-content' && values.get(slot.elementId) === ''
  const excluded = []
  const shapes = nodes(doc, 'sp').filter(shape => shape.parentElement?.localName === 'spTree')
  for (const shape of shapes) {
    const id = nodes(shape, 'cNvPr')[0]?.getAttribute('id')
    const elementId = `s${source.slideNumber}-o${id}`
    if (id && source.slots.some(slot=>slot.elementId===elementId && slot.sampleFooterDate) &&
        !nodes(shape,'hlinkClick').length && !nodes(shape,'fld').length && !nodes(shape,'blipFill').length) {
      shape.remove()
      excluded.push(elementId)
      continue
    }
    if (source.dataGraphics?.series?.length) continue
    const props = child(shape, 'spPr')
    const geometry = child(props, 'prstGeom')
    const transform = child(props, 'xfrm')
    const offset = child(transform, 'off'), extent = child(transform, 'ext')
    const box = [['x',offset],['y',offset],['cx',extent],['cy',extent]].map(([attribute,part])=>Number(part?.getAttribute(attribute))/EMU)
    if (!id || !props || child(shape, 'txBody') || !transform ||
        ['rot','flipH','flipV'].some(attribute=>transform.hasAttribute(attribute)) ||
        (geometry && !['rect','roundRect'].includes(geometry.getAttribute('prst'))) ||
        (!geometry && !child(props, 'custGeom')) || nodes(shape,'blipFill').length || nodes(shape,'hlinkClick').length ||
        !box.every(Number.isFinite) || box[2]<12 || box[3]<12 || box[2]*box[3] > canvas.width*canvas.height*.42)
      continue
    if (!source.slots.some(slot => cleared(slot) && contains(box,slot.bounds))) continue
    if (source.slots.some(slot => !cleared(slot) && intersects(box,slot.bounds)) ||
        source.obstacles.some(object=>['pic','graphicFrame'].includes(object.objectType) && intersects(box,object.bounds))) continue
    // Captions are eligible. Brand edges, assets and panels with content stay.
    shape.remove()
    excluded.push(elementId)
  }
  return excluded
}
