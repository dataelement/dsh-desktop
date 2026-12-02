import { createHash } from 'node:crypto';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { validateTemplateCard, planAdaptiveLayout, textExtent, discoverTemplateRegions } from './native-layout.js';
import { inspectDataGraphics, planDataGraphics } from './native-data.js';
import { applyNativeTextFlow, applyNativeTypography, fitNativeText } from './native-text.js';
import { applyDerivedPage } from './native-auto-layout.js';
import { adaptNativeTables, inspectNativeTable, nativeTableSlots } from './native-table.js';
import { omitEmptyPanels } from './native-panels.js';
import { inspectSourceComponents, sourceComponentIds } from './native-source-components.js';

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
export const nativeHash = bytes => createHash('sha256').update(bytes).digest('hex');
const els = (n, name) => [...n.getElementsByTagNameNS('*', name)];
const child = (n, name) => [...(n?.children ?? [])].find(x => x.localName === name);
const relFile = part => path.posix.join(path.posix.dirname(part), '_rels', path.posix.basename(part) + '.rels');
const targetPart = (part, target) => target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(part), target));
const textOf = n => els(n, 'p').map(p => els(p, 't').map(t => t.textContent).join('')).join('\n');

/** Bounded package reader. Unknown OOXML parts remain opaque and unchanged. */
function packageContext(bytes) {
  if (bytes.length > 86 * 1024 * 1024) throw new Error('PPTX exceeds native input budget');
  let total = 0, count = 0;
  const entries = unzipSync(bytes, { filter(file) {
    total += file.originalSize; count++;
    if (count > 10000 || total > 256 * 1024 * 1024 || file.originalSize > 64 * 1024 * 1024
      || file.name.startsWith('/') || file.name.includes('\\') || file.name.split('/').includes('..'))
      throw new Error('PPTX package resource/path budget exceeded');
    return true;
  } });
  const window = new JSDOM('').window, parser = new window.DOMParser(), serializer = new window.XMLSerializer();
  const read = part => {
    if (!entries[part]) throw new Error(`Missing PPTX part: ${part}`);
    const xml = strFromU8(entries[part]);
    if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) throw new Error('PPTX XML declarations are not permitted');
    const doc = parser.parseFromString(xml, 'application/xml');
    if (els(doc, 'parsererror').length) throw new Error(`Invalid XML: ${part}`);
    return doc;
  };
  const write = (part, doc) => { entries[part] = strToU8(serializer.serializeToString(doc)); };
  const relationships = part => entries[relFile(part)] ? els(read(relFile(part)), 'Relationship') : [];
  const linked = (part, suffix) => {
    const rel = relationships(part).find(r => r.getAttribute('Type').endsWith('/' + suffix) && r.getAttribute('TargetMode') !== 'External');
    return rel ? targetPart(part, rel.getAttribute('Target')) : undefined;
  };
  const presentation = read('ppt/presentation.xml');
  const relations = new Map(relationships('ppt/presentation.xml').map(r => [r.getAttribute('Id'), r]));
  const slides = els(presentation, 'sldId').map(n => {
    const rel = relations.get(n.getAttributeNS(R, 'id'));
    if (!rel || rel.getAttribute('TargetMode') === 'External') throw new Error('Invalid native slide relationship');
    return targetPart('ppt/presentation.xml', rel.getAttribute('Target'));
  });
  if (!slides.length || slides.length > 200) throw new Error('Native template must have 1–200 pages');
  return { entries, window, read, write, linked, relationships, presentation, slides };
}

function placeholderPeer(shape, doc) {
  const ph = els(shape, 'ph')[0];
  if (!ph || !doc) return undefined;
  return els(doc, 'sp').find(s => {
    const p = els(s, 'ph')[0];
    return p && (ph.hasAttribute('idx') ? p.getAttribute('idx') === ph.getAttribute('idx') : (p.getAttribute('type') ?? 'obj') === (ph.getAttribute('type') ?? 'obj'));
  });
}
function shapeFacts(shape, layout, master) {
  const peers = [shape, placeholderPeer(shape, layout), placeholderPeer(shape, master)].filter(Boolean);
  const xf = peers.map(s => child(child(s, 'spPr'), 'xfrm') ?? child(s, 'xfrm')).find(Boolean);
  const off = child(xf, 'off'), ext = child(xf, 'ext');
  let x = Number(off?.getAttribute('x') ?? 0), y = Number(off?.getAttribute('y') ?? 0);
  let w = Number(ext?.getAttribute('cx') ?? 0), h = Number(ext?.getAttribute('cy') ?? 0);
  let transformed = Boolean(Number(xf?.getAttribute('rot') ?? 0)) || ['flipH','flipV'].some(k=>['1','true'].includes(xf?.getAttribute(k)));
  for (let parent = shape.parentElement; parent?.localName === 'grpSp'; parent = parent.parentElement) {
    const g = child(child(parent, 'grpSpPr'), 'xfrm');
    const o = child(g, 'off'), e = child(g, 'ext'), co = child(g, 'chOff'), ce = child(g, 'chExt');
    const sx = Number(e?.getAttribute('cx') ?? 0) / Number(ce?.getAttribute('cx') ?? 1);
    const sy = Number(e?.getAttribute('cy') ?? 0) / Number(ce?.getAttribute('cy') ?? 1);
    x = Number(o?.getAttribute('x') ?? 0) + (x - Number(co?.getAttribute('x') ?? 0)) * sx;
    y = Number(o?.getAttribute('y') ?? 0) + (y - Number(co?.getAttribute('y') ?? 0)) * sy;
    w *= sx; h *= sy;
    transformed ||= Boolean(Number(g?.getAttribute('rot') ?? 0)) || ['flipH','flipV'].some(key=>['1','true'].includes(g?.getAttribute(key)));
  }
  const bounds = [x, y, w, h].map(n => n / 12700);
  const nativeSize = peers.flatMap(s => els(s, 'rPr').concat(els(s, 'defRPr'))).map(p => Number(p.getAttribute('sz')) / 100).find(n => n > 0);
  const masterSize = master ? els(master, 'defRPr').map(p => Number(p.getAttribute('sz')) / 100).find(n => n > 0) : undefined;
  const fontSize = nativeSize ?? masterSize ?? 18;
  const face = peers.flatMap(s => els(s, 'latin')).map(n => n.getAttribute('typeface')).find(Boolean);
  return { bounds, fontSize, fontFace: face ?? 'theme-inherited', layoutConfidence: nativeSize ? 'explicit' : 'inherited-estimate', transformed };
}

function inspect(ctx) {
  const size = els(ctx.presentation, 'sldSz')[0];
  const canvas = { width: Number(size?.getAttribute('cx')) / 12700, height: Number(size?.getAttribute('cy')) / 12700 };
  const pages = ctx.slides.map((part, i) => {
    const doc = ctx.read(part), layoutPart = ctx.linked(part, 'slideLayout');
    const layout = layoutPart ? ctx.read(layoutPart) : undefined, masterPart = layoutPart ? ctx.linked(layoutPart, 'slideMaster') : undefined;
    const master = masterPart ? ctx.read(masterPart) : undefined;
    const slots = [];
    for (const shape of els(doc, 'sp')) {
      const body = child(shape, 'txBody'), id = els(shape, 'cNvPr')[0]?.getAttribute('id');
      if (!body || !id || !els(body, 't').length) continue;
      const text = textOf(body), facts = shapeFacts(shape, layout, master);
      const bodyPr=child(body,'bodyPr'), fixedFontFlow=!els(body,'normAutofit').length && bodyPr?.getAttribute('wrap') !== 'none' && Number(bodyPr?.getAttribute('numCol') ?? 1) === 1 && (!bodyPr?.hasAttribute('vert') || bodyPr.getAttribute('vert')==='horz') && !Number(bodyPr?.getAttribute('rot') ?? 0);
      const paragraphs = els(body, 'p').map((p, paragraph) => ({ paragraph,
        runs: els(p, 'r').map((r, index) => { const rp = child(r, 'rPr'); return { source_run: index, text: child(r, 't')?.textContent ?? '', style: {
          font: child(rp, 'latin')?.getAttribute('typeface') ?? 'inherited', size: rp?.getAttribute('sz') ?? 'inherited', bold: rp?.getAttribute('b') ?? 'inherited',
          spacing: rp?.getAttribute('spc') ?? 'inherited', color: els(rp ?? r, 'srgbClr')[0]?.getAttribute('val') ?? els(rp ?? r, 'schemeClr')[0]?.getAttribute('val') ?? 'inherited'
        } }; })
      }));
      const [, , width, height] = facts.bounds;
      slots.push({ elementId: `s${i + 1}-o${id}`, kind: 'text', name: els(shape, 'cNvPr')[0]?.getAttribute('name'), text,
        ...facts, fixedFontFlow, autoFit: els(body,'normAutofit').length ? 'font-shrink' : els(body,'spAutoFit').length ? 'auto-height' : 'fixed', direct: shape.parentElement?.localName === 'spTree' && Boolean(child(child(shape, 'spPr'), 'xfrm')), textInsets: ['lIns','tIns','rIns','bIns'].map((k,j) => Number(child(body,'bodyPr')?.getAttribute(k) ?? (j % 2 ? 45720 : 91440)) / 12700), lineHeight: (() => { const spacing = child(child(els(body,'p')[0],'pPr'),'lnSpc'); const pts = child(spacing,'spcPts'), pct = child(spacing,'spcPct'); return pts ? Number(pts.getAttribute('val'))/100 : facts.fontSize * (pct ? Number(pct.getAttribute('val')) / 100000 : 1.25); })(), paragraphs, action: facts.transformed || !fixedFontFlow || !(width > 0 && height > 0) ? 'review-layout' : 'replace-content',
        textCapacity: Math.max(1, Math.floor(width / facts.fontSize) * Math.max(1, Math.floor(height / (facts.fontSize * 1.25)))) });
    }
    const frames = els(doc, 'graphicFrame');
    const tables = frames.map(frame => inspectNativeTable(frame, i + 1, canvas)).filter(Boolean);
    for (const frame of frames) slots.push(...nativeTableSlots(frame, i + 1));
    const titleCandidates=slots.filter(s=>s.kind==='text' && s.bounds[1]<canvas.height*.55);
    const metric = slot => /^[+−-]?[$¥€]?[\d][\d.,\s]*(?:[%％×倍万亿+]|[KMBT])?$/iu.test(slot.text.trim());
    const title=titleCandidates.filter(slot=>!metric(slot)).sort((a,b)=>b.fontSize-a.fontSize)[0]
      ?? slots.filter(s=>s.kind==='text').sort((a,b)=>b.fontSize-a.fontSize)[0];
    for (const slot of slots) slot.role = slot === title ? 'title' : 'body';
    const media = new Map(ctx.relationships(part).filter(rel=>rel.getAttribute('TargetMode')!=='External')
      .map(rel=>[rel.getAttribute('Id'),rel.getAttribute('Target')]));
    const protectedTargets = new Set([
      ...els(doc,'spTgt').map(node=>node.getAttribute('spid')),
      ...els(doc,'stCxn').concat(els(doc,'endCxn')).map(node=>node.getAttribute('id')),
    ]);
    const obstacles = els(doc,'sp').concat(els(doc,'pic'),els(doc,'graphicFrame')).map(shape => {
      const props=child(shape,'spPr'), drawing=child(shape,'blipFill') ?? child(props,'blipFill');
      const blip=child(drawing,'blip'), facts=shapeFacts(shape,layout,master);
      const [x,y,w,h]=facts.bounds;
      const turn=Number(child(props,'xfrm')?.getAttribute('rot')??0)*Math.PI/10800000;
      const direct=shape.parentElement?.localName==='spTree';
      const visualWidth=direct && turn ? Math.abs(w*Math.cos(turn))+Math.abs(h*Math.sin(turn)) : w;
      const visualHeight=direct && turn ? Math.abs(w*Math.sin(turn))+Math.abs(h*Math.cos(turn)) : h;
      const drawingId=els(shape,'cNvPr')[0]?.getAttribute('id');
      return {elementId:`s${i+1}-o${drawingId}`,...facts,
        visualBounds:[x+(w-visualWidth)/2,y+(h-visualHeight)/2,visualWidth,visualHeight],
        objectType:shape.localName,primitive:child(props,'prstGeom')?.getAttribute('prst'),
        fillKind:[...(props?.children??[])].find(node=>['solidFill','gradFill','blipFill'].includes(node.localName))?.localName,
        fillColor:child(child(props,'solidFill'),'srgbClr')?.getAttribute('val'),
        mediaPart:media.get(blip?.getAttributeNS(R,'embed')),linked:Boolean(blip?.getAttributeNS(R,'link')) ||
          protectedTargets.has(drawingId) || els(shape,'hlinkClick').length>0 || els(shape,'hlinkHover').length>0,
        hasText:Boolean(child(shape,'txBody')),direct};
    });
    return { slideNumber: i + 1, part, obstacles, role: i === 0 ? 'cover' : slots.some(s => s.kind === 'table-cell') ? 'table' : slots.length > 3 ? 'multi-block' : 'content',
      roleBasis: 'native-geometry-and-source-text; verify with attached page image', slots, tables,
      protectedPictures: els(doc, 'pic').length, protectedCharts: els(doc, 'chart').length };
  });
  const marginMarker=slot=>slot.transformed && slot.kind==='text' &&
    slot.bounds[2]<=canvas.width*.055 &&
    (slot.bounds[0]<canvas.width*.04 || slot.bounds[0]+slot.bounds[2]>canvas.width*.96) &&
    /^(?:[A-Z]?[0-9]{1,3})\s*\/\s*[A-Z][A-Z -]{1,25}$/u.test(slot.text.trim());
  const marginPages=pages.filter(page=>page.slots.some(marginMarker)).length;
  for (const page of pages) for (const slot of page.slots) {
    if (slot.kind !== 'text') continue;
    if (marginPages>=3 && marginMarker(slot)) { slot.action='review-branding'; slot.marginLabel=true; continue; }
    const repeated = pages.filter(p => p.slots.some(s => s.text.trim() === slot.text.trim())).length;
    if (slot.bounds[1] > canvas.height * .85 && repeated >= Math.min(3, pages.length) && pages.length > 1 && !/^\s*[\d\s./年日期-]+\s*$/u.test(slot.text)) {
      slot.action = 'review-branding';
      slot.sampleFooterDate = /^(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(?:19|20)\d{2}$/iu.test(slot.text.trim());
    }
  }
  const layoutMedia = new Map();
  for (const page of pages) for (const object of page.obstacles) {
    if (!object.mediaPart) continue;
    const key = JSON.stringify([object.mediaPart,...object.visualBounds.map(point=>Math.round(point/3))]);
    const uses = layoutMedia.get(key) ?? [];
    uses.push([page.slideNumber,object]);
    layoutMedia.set(key,uses);
  }
  for (const uses of layoutMedia.values()) {
    if (new Set(uses.map(([slide])=>slide)).size<2) continue;
    for (const [,object] of uses) object.sharedArtwork=true;
  }
  for (const page of pages) {
    page.dataGraphics=inspectDataGraphics(page,canvas);
    page.sourceComponents=inspectSourceComponents(page,canvas);
  }
  return { version: 1, route: 'native-pptx', canvas, slideCount: pages.length, pages };
}

export function inspectNativePptx(bytes) {
  const ctx = packageContext(bytes);
  try { const profile={ ...inspect(ctx), sourceSha256: nativeHash(bytes) }; const regions=discoverTemplateRegions(profile);profile.pages.forEach((page,i)=>page.regions=regions[i]);return profile; } finally { ctx.window.close(); }
}

/** Independent semantic comparison: only allowlisted text nodes may differ in cloned slides. */
export function verifyNativeSlides(originalBytes, outputBytes, assignments, plan, options = {}) {
  const source = packageContext(originalBytes), output = packageContext(outputBytes);
  const canonical = (node, permitted = false) => {
    if (node.nodeType === 3) return permitted ? '' : node.nodeValue;
    if (node.nodeType !== 1) return '';
    const attrs = [...node.attributes].filter(a => a.namespaceURI !== 'http://www.w3.org/2000/xmlns/' && !(permitted && a.namespaceURI === 'http://www.w3.org/XML/1998/namespace' && a.localName === 'space'))
      .map(a => [a.namespaceURI, a.localName, a.value]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return [node.namespaceURI, node.localName, attrs, [...node.childNodes].map(c => canonical(c, permitted))];
  };
  try {
    if (output.slides.length !== assignments.length) throw new Error('原生输出页数不一致');
    const profile = { ...inspect(source), sourceSha256: nativeHash(originalBytes) };
    for (const [index, assignment] of assignments.entries()) {
      if (output.slides[index] !== assignment.part) throw new Error('原生页序不一致');
      const a = source.read(assignment.sourcePart), b = output.read(assignment.part);
      const card = options.mode === 'adaptive' ? validateTemplateCard(profile, options.card) : undefined;
      const rawPage = profile.pages[assignment.sourcePage - 1];
      const { source: sourcePage, instance } = adaptNativeTables(a, rawPage, plan.pages[index], options.mode);
      omitEmptyPanels(a,sourcePage,instance,profile.canvas,options.mode);
      const patches = options.mode === 'adaptive' && !instance.fitting ? planAdaptiveLayout(sourcePage,instance.replacements,card.pages.find(p=>p.source_slide===assignment.sourcePage)) : [];
      // Build the expected structural change from the trusted source, never from output geometry.
      applyLayout(a, patches);
      applyDataLayout(a,planDataGraphics(sourcePage,instance.replacements,options.mode??'strict',instance.data_bindings));
      for (const patch of patches) { const shape = els(a,'sp').find(s=>els(s,'cNvPr')[0]?.getAttribute('id')===patch.elementId.split('-o')[1]); const edit = instance.replacements.find(e=>e.element_id===patch.elementId); trimParagraphs(child(shape,'txBody'),edit.text); }
      for (const edit of instance.replacements) {
        const match=/^s\d+-o(\d+)(?:-r(\d+)-c(\d+))?$/u.exec(edit.element_id);
        if(!match) throw new Error('输出槽标识无效');
        const shape=els(b,match[2]===undefined?'sp':'graphicFrame').find(s=>els(s,'cNvPr')[0]?.getAttribute('id')===match[1]);
        const body=match[2]===undefined?child(shape,'txBody'):child([...els(shape,'tr')[Number(match[2])].children].filter(n=>n.localName==='tc')[Number(match[3])],'txBody');
        if(!body) throw new Error('输出文字槽缺失');
        const actual=els(body,'p').map(p=>els(p,'t').map(t=>t.textContent).join(''));
        const srcSlot=sourcePage.slots.find(s=>s.elementId===edit.element_id);
        const singleParagraph=(Array.isArray(srcSlot.paragraphs)?srcSlot.paragraphs.length:srcSlot.paragraphs)===1;
        const expected=singleParagraph?[edit.text.replaceAll('\r\n','\n').replaceAll('\n','')]:edit.text.replaceAll('\r\n','\n').split('\n');
        if(singleParagraph) actual[0]=actual[0]?.replaceAll('\n','');
        if(expected.some((line,i)=>actual[i]!==line) || actual.slice(expected.length).some(line=>line!=='')) throw new Error(`原生第${index+1}页填写原文不完整或被改变`);
        if(options.mode==='adaptive') {
          const src=sourcePage.slots.find(s=>s.elementId===edit.element_id);
          const shape=els(a,match[2]===undefined?'sp':'graphicFrame').find(s=>els(s,'cNvPr')[0]?.getAttribute('id')===match[1]);
          const target=match[2]===undefined?child(shape,'txBody'):child([...els(shape,'tr')[Number(match[2])].children].filter(n=>n.localName==='tc')[Number(match[3])],'txBody');
          const patch=patches.find(p=>p.elementId===src.elementId), slot=patch?{...src,bounds:patch.bounds}:src;
          const mappings=nativeRunMappings(target,edit);
          replaceAdaptiveBody(source,target,edit,slot,mappings,instance.fitting === 'existing');
        }
      }
      if (instance.fitting === 'derived') applyDerivedPage(a, instance.derived_content, sourcePage, profile.canvas, instance.derived_left_art, instance.derived_component,
        instance.derived_contrast, options.componentProbe, instance.derived_ornament);
      const allowedIds = new Set(instance.replacements.map(e => e.element_id));
      const clean = doc => {
        for (const shape of els(doc, 'sp').concat(els(doc, 'graphicFrame'))) {
          const id = els(shape, 'cNvPr')[0]?.getAttribute('id');
          if (shape.localName === 'sp' && allowedIds.has(`s${assignment.sourcePage}-o${id}`)) {
            for (const t of els(child(shape, 'txBody'), 't')) { t.textContent = ''; t.removeAttributeNS('http://www.w3.org/XML/1998/namespace', 'space'); }
          } else if (shape.localName === 'graphicFrame') for (const [r, row] of els(shape, 'tr').entries()) for (const [c, cell] of [...row.children].filter(n => n.localName === 'tc').entries()) {
            if (allowedIds.has(`s${assignment.sourcePage}-o${id}-r${r}-c${c}`)) for (const t of els(cell, 't')) { t.textContent = ''; t.removeAttributeNS('http://www.w3.org/XML/1998/namespace', 'space'); }
          }
        }
        return JSON.stringify(canonical(doc.documentElement));
      };
      if (clean(a) !== clean(b)) throw new Error(`原生第${index + 1}页保护节点/样式变化`);
    }
    return true;
  } finally { source.window.close(); output.window.close(); }
}

function trimParagraphs(body, text) {
  const count = text.replaceAll('\r\n','\n').split('\n').length;
  for (const p of els(body,'p').slice(count)) p.remove();
}
function applyLayout(doc, patches) {
  for (const patch of patches) {
    const shape = els(doc,'sp').find(s=>els(s,'cNvPr')[0]?.getAttribute('id')===patch.elementId.split('-o')[1]);
    const xf = child(child(shape,'spPr'),'xfrm');
    if (!xf) throw new Error('受控适配要求原生独立文本框');
    child(xf,'off').setAttribute('y',String(Math.round(patch.bounds[1]*12700)));
    child(xf,'ext').setAttribute('cy',String(Math.round(patch.bounds[3]*12700)));
    // Auto-height is distinct from font shrinking. Freeze it only in approved adaptive containers.
    const bp=child(child(shape,'txBody'),'bodyPr');
    if(patch.freezeAutoHeight) for(const auto of els(bp,'spAutoFit')) auto.replaceWith(doc.createElementNS(A,'a:noAutofit'));
  }
}

function applyDataLayout(doc,patches) {
  for(const patch of patches) {
    const shape=els(doc,'sp').find(s=>els(s,'cNvPr')[0]?.getAttribute('id')===patch.elementId.split('-o')[1]);
    const xf=child(child(shape,'spPr'),'xfrm');
    if(!xf||!Number.isFinite(patch.bounds[2])||patch.bounds[2]<0) throw new Error('数据图形没有可核对的原始几何');
    child(xf,'ext').setAttribute('cx',String(Math.round(patch.bounds[2]*12700)));
  }
}
function nativeRunMappings(body,edit) {
  if(edit.source_runs===undefined)return edit.paragraph_runs;
  const paragraphs=els(body,'p'), raw=edit.text.replaceAll('\r\n','\n');
  let indices=edit.source_runs,lines=paragraphs.length===1?[raw]:raw.split('\n');
  if(paragraphs.length===1&&indices?.length===raw.split('\n').length&&new Set(indices).size===1) indices=[indices[0]];
  if(edit.paragraph_runs!==undefined||!Array.isArray(indices)||indices.length!==lines.length||indices.some(n=>!Number.isInteger(n)||n<0))throw new Error('source_runs需引用每个原段落的现有样式；单段软换行复用同一原run');
  return indices.map((source_run,paragraph)=>({paragraph,runs:[{source_run,text:lines[paragraph]}]}));
}
function replaceBody(ctx, body, value, slot, mappings) {
  if (typeof value !== 'string' || value.length > 12000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)) throw new Error('Native replacement requires bounded plain text');
  const paragraphs = els(body, 'p'), normalized=value.replaceAll('\r\n','\n'), lines=paragraphs.length===1?[normalized]:normalized.split('\n');
  const mapped = new Map();
  if (mappings !== undefined) {
    if (!Array.isArray(mappings) || mappings.length > paragraphs.length) throw new Error('原段落映射数量无效');
    for (const mapping of mappings) {
      if (!mapping || Object.keys(mapping).some(k => !['paragraph', 'runs'].includes(k)) || !Number.isInteger(mapping.paragraph) || mapping.paragraph < 0 || mapping.paragraph >= paragraphs.length || mapped.has(mapping.paragraph) || !Array.isArray(mapping.runs)) throw new Error('原段落映射无效');
      const runs = els(paragraphs[mapping.paragraph], 'r'), values = new Map();
      for (const segment of mapping.runs) {
        if (!segment || Object.keys(segment).some(k => !['source_run', 'text'].includes(k)) || !Number.isInteger(segment.source_run) || !runs[segment.source_run] || !child(runs[segment.source_run], 't') || values.has(segment.source_run) || typeof segment.text !== 'string' || /[\r\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(segment.text) || (paragraphs.length!==1&&segment.text.includes('\n'))) throw new Error('只允许引用现有文字运行的纯文本映射');
        values.set(segment.source_run, segment.text);
      }
      const joined = runs.map((_, i) => values.get(i) ?? '').join('');
      if (joined !== (lines[mapping.paragraph] ?? '')) throw new Error('原文字运行映射须与该段text完全一致，不能遗漏内容');
      mapped.set(mapping.paragraph, values);
    }
  }
  if (lines.length > paragraphs.length) throw new Error(`${slot.elementId}: 原段落只有${paragraphs.length}段，请精简或选用其他源页；禁止截断`);
  if ((slot.kind === 'text' || slot.kind === 'table-cell') && value) {
    const extent = textExtent(slot, value);
    if (extent.height > slot.bounds[3] + .5 || extent.width > slot.bounds[2] + .5) throw new Error(`${slot.elementId}: 预计需要${extent.lines}行/${extent.height.toFixed(1)}pt，源框${slot.bounds[3].toFixed(1)}pt；容量不足，不缩字、不丢内容。可选择受控适配或其他源页`);
  }
  paragraphs.forEach((p, i) => {
    const runs = els(p, 'r'), ts = els(p, 't'), text = lines[i] ?? '';
    if (!ts.length) { if (text) throw new Error('Unfillable empty paragraph'); return; }
    if (els(p, 'fld').length && text) throw new Error('动态字段不允许作为普通文本替换');
    const styles = new Set(runs.filter(r => child(r, 't')?.textContent.trim()).map(r => child(r, 'rPr')?.outerHTML ?? 'inherited'));
    if (styles.size > 1 && text && !mapped.has(i) && text !== ts.map(t => t.textContent).join('')) throw new Error(`${slot.elementId}: 第${i}段混合文字样式，请用source_runs数组为每段显式选一个原source_run（例如两段填[0,0]）；不更改样式`);
    if (mapped.has(i)) {
      const values = mapped.get(i);
      runs.forEach((r, k) => { const t = child(r, 't'); if (t) t.textContent = values.get(k) ?? ''; });
    } else ts.forEach((t, k) => { t.textContent = k === 0 ? text : ''; });
    for (const t of ts) if (/^\s|\s$/u.test(t.textContent)) t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
  });
}

function replaceAdaptiveBody(ctx, body, edit, slot, mappings, measured) {
  const fit = measured && edit.text ? fitNativeText(slot,edit.text) ?? slot : slot;
  replaceBody(ctx,body,edit.text,fit,mappings);
  const typography = fit === slot ? undefined : {
    fromFont:slot.fontSize, toFont:fit.fontSize, fromLineHeight:slot.lineHeight, toLineHeight:fit.lineHeight
  };
  if (typography) applyNativeTypography(body,fit);
  return {flow:applyNativeTextFlow(body,fit,edit.text),typography};
}

/** Use the same OOXML edit checks for all slots, without exporting a package. */
export function inspectNativeFill(bytes, plan, maxSlides, options) {
  const issues = [];
  fillNativePptx(bytes, plan, maxSlides, {...options, issues});
  return issues;
}

/** Reconstruct from immutable original plus allowlisted edits; no workspace XML is consumed. */
export function fillNativePptx(bytes, plan, maxSlides = 40, options = {}) {
  if (!['strict','adaptive'].includes(options.mode ?? 'strict')) throw new Error('无效填写模式');
  if (!plan || typeof plan.title !== 'string' || !plan.title.trim() || plan.title.length > 160 || !Array.isArray(plan.pages) || !plan.pages.length || plan.pages.length > maxSlides) throw new Error('Invalid native fill plan');
  const ctx = packageContext(bytes);
  try {
    const profile = inspect(ctx);
    profile.sourceSha256 = nativeHash(bytes);
    const card = options.mode === 'adaptive' ? validateTemplateCard(profile, options.card) : undefined;
    const layoutChanges = [], dataChanges = [], textFlowChanges = [], tableChanges = [], panelChanges = [], typographyChanges = [], derivedPages = [];
    const originalEntries = { ...ctx.entries }, types = ctx.read('[Content_Types].xml');
    const presRels = ctx.read('ppt/_rels/presentation.xml.rels');
    const slideList = els(ctx.presentation, 'sldIdLst')[0];
    if (!slideList) throw new Error('Native slide list missing');
    if (els(ctx.presentation, 'custShowLst').length || els(ctx.presentation, 'sectionLst').length) throw new Error('带自定义放映或分节的模板暂不支持重排，请保留原稿另行确认');
    for (const n of [...slideList.children]) n.remove();
    for (const n of els(presRels, 'Relationship')) if (n.getAttribute('Type').endsWith('/slide')) n.remove();
    const changes = [], assignments = [], changedParts = new Set(['ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', '[Content_Types].xml']);
    const maxIndex = Math.max(0, ...Object.keys(ctx.entries).map(n => Number(/^ppt\/slides\/slide(\d+)\.xml$/u.exec(n)?.[1] ?? 0)));
    plan.pages.forEach((rawInstance, index) => {
      let instance = rawInstance;
      if (!instance || Object.keys(instance).some(k => !['source_slide', 'replacements', 'rationale', 'fact_bindings', 'data_bindings', 'table_layouts', 'omit_empty_panels', 'fitting', 'derived_content', 'derived_left_art', 'derived_component', 'derived_contrast', 'derived_ornament', 'capacity_check'].includes(k)) || !Number.isInteger(instance.source_slide)) throw new Error('原生计划仅允许源页、填写内容与选页理由');
      if (instance.fitting !== undefined && (options.mode !== 'adaptive' || !['existing','derived'].includes(instance.fitting) ||
          (instance.fitting === 'derived') !== Boolean(instance.derived_content) || (instance.derived_component !== undefined &&
          (instance.fitting !== 'derived' || !['cards','bars','timeline','source-trend','source-metrics','source-stages'].includes(instance.derived_component))))) throw new Error('宿主自动适配计划无效');
      if (instance.derived_contrast && !instance.derived_component) throw new Error('文字对比度只适用于已核验组件');
      let source = profile.pages[instance.source_slide - 1];
      if (!source || !Array.isArray(instance.replacements) || instance.replacements.length > 300) throw new Error('Invalid native source page or replacements');
      const doc = ctx.read(source.part), destination = `ppt/slides/slide${maxIndex + index + 1}.xml`;
      const capture = (error, element_id) => {
        if (!options.issues) throw error;
        options.issues.push({page:index+1,source_slide:source.slideNumber,code:'layout',
          ...(element_id ? {element_id} : {}),detail:error.message});
      };
      try {
        if (new Set(instance.replacements.map(edit => edit?.element_id)).size !== instance.replacements.length) throw new Error('Invalid or duplicate native slot');
        const adapted = adaptNativeTables(doc, source, instance, options.mode);
        source = adapted.source;
        instance = adapted.instance;
        tableChanges.push(...adapted.changes.map(change => ({ ...change, outputPage: index + 1 })));
        panelChanges.push(...omitEmptyPanels(doc,source,instance,profile.canvas,options.mode).map(elementId=>({elementId,outputPage:index+1})));
      } catch (error) {
        capture(error);
        return;
      }
      let patches = [];
      try {
        patches = options.mode === 'adaptive' && !instance.fitting ? planAdaptiveLayout(source, instance.replacements,card.pages.find(p=>p.source_slide===source.slideNumber)) : [];
        applyLayout(doc, patches);
      } catch (error) { capture(error); }
      let dataPatches = [];
      try {
        dataPatches = planDataGraphics(source,instance.replacements,options.mode??'strict',instance.data_bindings);
        applyDataLayout(doc,dataPatches);
      } catch (error) { capture(error); }
      dataChanges.push(...dataPatches.map(p=>({...p,outputPage:index+1})));
      layoutChanges.push(...patches.map(p=>({...p,outputPage:index+1})));
      const seen = new Set();
      for (const edit of instance.replacements) try {
        if (!edit || Object.keys(edit).some(k => !['element_id', 'text', 'paragraph_runs', 'source_runs'].includes(k)) || seen.has(edit.element_id)) throw new Error('Invalid or duplicate native slot');
        seen.add(edit.element_id);
        const slot = source.slots.find(s => s.elementId === edit.element_id);
        if (!slot || slot.action !== 'replace-content') throw new Error('该对象受模板保护，不能填写');
        const match = /^s\d+-o(\d+)(?:-r(\d+)-c(\d+))?$/u.exec(edit.element_id);
        const shape = els(doc, match[2] === undefined ? 'sp' : 'graphicFrame').find(s => els(s, 'cNvPr')[0]?.getAttribute('id') === match[1]);
        const body = match[2] === undefined ? child(shape, 'txBody') : child([...els(shape, 'tr')[Number(match[2])].children].filter(n => n.localName === 'tc')[Number(match[3])], 'txBody');
        if (!body) throw new Error('Native text slot has no body');
        const mappings=nativeRunMappings(body,edit);
        const patch = patches.find(p=>p.elementId===slot.elementId);
        if (patch) trimParagraphs(body,edit.text);
        const target = patch ? {...slot,bounds:patch.bounds} : slot;
        if (options.mode === 'adaptive') {
          const {flow,typography} = replaceAdaptiveBody(ctx,body,edit,target,mappings,instance.fitting === 'existing');
          textFlowChanges.push(...flow.map(item=>({...item,elementId:slot.elementId,outputPage:index+1})));
          if (typography) typographyChanges.push({...typography,elementId:slot.elementId,outputPage:index+1});
        } else replaceBody(ctx,body,edit.text,target,mappings);
        changes.push({ outputPage: index + 1, sourcePage: source.slideNumber, elementId: slot.elementId, before: slot.text, after: edit.text });
      } catch (error) { capture(error,edit?.element_id); }
      const retired = instance.fitting==='derived' ? sourceComponentIds(source) : new Set();
      const missing = source.slots.filter(slot => slot.action === 'replace-content' && !seen.has(slot.elementId) && !retired.has(slot.elementId));
      if (missing.length) capture(new Error(`源第${source.slideNumber}页仍有未填写样例槽，请替换或清空：${missing.map(slot => slot.elementId).join(', ')}`));
      if (instance.fitting !== 'derived' && source.slots.some(slot => slot.role === 'title' && slot.action === 'replace-content' && !instance.replacements.find(e => e.element_id === slot.elementId)?.text.trim())) capture(new Error('页面标题不能为空，请填写当前任务的具体标题'));
      if (instance.fitting === 'derived') {
        try {
          const derived = applyDerivedPage(doc,instance.derived_content,source,profile.canvas,instance.derived_left_art,instance.derived_component,
            instance.derived_contrast,options.componentProbe,instance.derived_ornament);
          derivedPages.push({outputPage:index+1,sourcePage:source.slideNumber,...derived});
        } catch (error) { capture(error); }
      }
      if (options.issues) return;
      ctx.write(destination, doc); changedParts.add(destination);
      // Read-only shared assets are retained. Notes get their own back-reference per instance.
      if (ctx.entries[relFile(source.part)]) {
        const rels = ctx.read(relFile(source.part));
        for (const rel of els(rels, 'Relationship')) {
          if (rel.getAttribute('TargetMode') === 'External') continue;
          if (rel.getAttribute('Type').endsWith('/slide')) throw new Error('带内部跨页跳转的模板暂不支持重排');
          if (rel.getAttribute('Type').endsWith('/notesSlide')) {
            const oldNote = targetPart(source.part, rel.getAttribute('Target'));
            const note = `ppt/notesSlides/native-note-${maxIndex + index + 1}.xml`;
            ctx.entries[note] = ctx.entries[oldNote]; changedParts.add(note);
            if (ctx.entries[relFile(oldNote)]) {
              const nr = ctx.read(relFile(oldNote));
              for (const n of els(nr, 'Relationship')) if (n.getAttribute('Type').endsWith('/slide')) n.setAttribute('Target', path.posix.relative(path.posix.dirname(note), destination));
              ctx.write(relFile(note), nr); changedParts.add(relFile(note));
            }
            rel.setAttribute('Target', path.posix.relative(path.posix.dirname(destination), note));
            const ov = types.createElementNS(CT, 'Override'); ov.setAttribute('PartName', '/' + note); ov.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml'); types.documentElement.append(ov);
          }
        }
        ctx.write(relFile(destination), rels); changedParts.add(relFile(destination));
      }
      const relationshipId = `rIdNative${maxIndex + index + 1}`;
      if (els(presRels, 'Relationship').some(r => r.getAttribute('Id') === relationshipId)) throw new Error('Native relationship collision');
      const rel = presRels.createElementNS(REL, 'Relationship'); rel.setAttribute('Id', relationshipId); rel.setAttribute('Type', R + '/slide'); rel.setAttribute('Target', path.posix.relative('ppt', destination)); presRels.documentElement.append(rel);
      const slide = ctx.presentation.createElementNS(P, 'p:sldId'); slide.setAttribute('id', String(256 + index)); slide.setAttributeNS(R, 'r:id', relationshipId); slideList.append(slide);
      const ov = types.createElementNS(CT, 'Override'); ov.setAttribute('PartName', '/' + destination); ov.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'); types.documentElement.append(ov);
      assignments.push({ outputPage: index + 1, sourcePage: source.slideNumber, sourcePart: source.part, part: destination, rationale: instance.rationale ?? '' });
    });
    if (options.issues) return;
    ctx.write('ppt/presentation.xml', ctx.presentation); ctx.write('ppt/_rels/presentation.xml.rels', presRels);
    // Reachability collection prevents unselected source slides/notes leaking into delivery.
    const keep = new Set(['[Content_Types].xml', '_rels/.rels']);
    const visit = part => {
      if (keep.has(part)) return;
      if (!ctx.entries[part]) throw new Error(`Broken native relationship: ${part}`);
      keep.add(part);
      if (ctx.entries[relFile(part)]) { keep.add(relFile(part)); for (const rel of ctx.relationships(part)) if (rel.getAttribute('TargetMode') !== 'External') visit(targetPart(part, rel.getAttribute('Target'))); }
    };
    for (const rel of els(ctx.read('_rels/.rels'), 'Relationship')) if (rel.getAttribute('TargetMode') !== 'External') visit(targetPart('', rel.getAttribute('Target')));
    for (const name of Object.keys(ctx.entries)) if (!keep.has(name)) { delete ctx.entries[name]; changedParts.add(name); }
    for (const ov of els(types, 'Override')) if (!ctx.entries[ov.getAttribute('PartName').slice(1)]) ov.remove();
    ctx.write('[Content_Types].xml', types);
    const untouched = Object.keys(originalEntries).filter(n => !changedParts.has(n));
    if (untouched.some(n => !ctx.entries[n] || nativeHash(originalEntries[n]) !== nativeHash(ctx.entries[n]))) throw new Error('Native protected part changed');
    const packed = zipSync(Object.fromEntries(Object.entries(ctx.entries).sort(([a], [b]) => a.localeCompare(b)).map(([n, v]) => [n, [v, { mtime: new Date(1980, 0, 1), level: /\.(png|jpe?g|gif)$/iu.test(n) ? 0 : 6 }]])));
    verifyNativeSlides(bytes, packed, assignments, plan, options);
    return { bytes: Buffer.from(packed), audit: { route: 'native-pptx', mode: options.mode ?? 'strict', layoutChanges, dataChanges, textFlowChanges, tableChanges, panelChanges, typographyChanges, derivedPages, sourceSha256: nativeHash(bytes), outputSha256: nativeHash(packed), title: plan.title, assignments, changes, protectedPartsUnchanged: untouched.length, changedParts: [...changedParts], limitations: ['Capacity is estimated; inspect final native Office preview.', 'Only verified zero-baseline horizontal bar series are editable; unsupported charts stay unavailable.'] } };
  } finally { ctx.window.close(); }
}

/** Open a checked output; only writable replacements and runtime-authored objects can change. */
export function nativeReadabilityPackage(result, { inspectAllText = false } = {}) {
  const ctx=packageContext(result.bytes);
  try {
    const profile=inspect(ctx);
    const replacements=new Map();
    for (const edit of result.audit.changes) {
      if (!edit.after.trim()) continue;
      const ids=replacements.get(edit.outputPage) ?? new Set();
      ids.add(edit.elementId.replace(/^s\d+-/u,''));
      replacements.set(edit.outputPage,ids);
    }
    const pages=profile.pages.map(page=>{
      const explicit=replacements.get(page.slideNumber) ?? new Set();
      const entry=result.audit.derivedPages.find(item=>item.outputPage===page.slideNumber);
      const componentFields=new Map(entry?.component?.fields.map(field=>[field.outputId,field.key]));
      const generated=new Set(entry?.component?.fields.map(field=>field.outputId) ?? entry?.generated ?? []);
      const frameIds=new Set(entry?.component?.plates.map(plate=>plate.outputId));
      const objects=page.obstacles.filter(object=>frameIds.has(object.elementId.split('-o').at(-1)));
      const xml=ctx.read(page.part);
      const shapes=new Map(els(xml,'sp').concat(els(xml,'graphicFrame')).map(node=>[els(node,'cNvPr')[0]?.getAttribute('id'),node]));
      const fields=page.slots.filter(slot=>{
        const local=slot.elementId.replace(/^s\d+-/u,'');
        return slot.text.trim() && (inspectAllText || explicit.has(local) || generated.has(local.split('-')[0].slice(1)) ||
          slot.action==='review-branding' && !slot.marginLabel);
      }).map((slot,index)=>{
        const tuple=/^s\d+-o(\d+)(?:-r(\d+)-c(\d+))?$/u.exec(slot.elementId);
        const marker=[128+8*(index%16),8*(Math.floor(index/16)%16),128+8*Math.floor(index/256)]
          .map(value=>value.toString(16).padStart(2,'0')).join('').toUpperCase();
        const node=shapes.get(tuple[1]), name=els(node,'cNvPr')[0]?.getAttribute('name');
        const cell=tuple[2]===undefined?undefined:[...els(node,'tr')[Number(tuple[2])].children].filter(n=>n.localName==='tc')[Number(tuple[3])];
        const paragraphs=els(child(cell??node,'txBody'),'p');
        const explicitLines=paragraphs.flatMap(paragraph=>{
          const lines=[''];
          for(const element of paragraph.children) {
            if(element.localName==='br') lines.push('');
            else if(element.localName==='r' || element.localName==='fld') lines[lines.length-1]+=child(element,'t')?.textContent??'';
          }
          return lines;
        });
        const role=slot.action==='review-branding'?'footer':
          componentFields.get(tuple[1])==='title' || name==='DSH adapted title' || (!entry && slot.role==='title')?'title':'body';
        const style={bounds:slot.bounds,fontSize:slot.fontSize,lineHeight:slot.lineHeight,textInsets:slot.textInsets};
        return {role,explicitLines,style,id:slot.elementId,shape:tuple[1],row:tuple[2],column:tuple[3],marker,bounds:slot.bounds,
          text:slot.text,transformed:slot.transformed??false,cell:slot.kind==='table-cell',
          estimated:!slot.transformed && slot.fixedFontFlow && textExtent(slot,slot.text).height>slot.bounds[3]+3};
      });
      if (fields.length>512) throw new Error('单页文字像素检查超出 512 个字段');
      return {page:page.slideNumber,part:page.part,fields,
        sourcePage:result.audit.assignments.find(a=>a.outputPage===page.slideNumber)?.sourcePage,
        layout:entry?.component?.kind??entry?.region??'original',
        ornamentStatus:entry?.ornamentStatus,
        sourceComponents:entry?.sourceComponents?.map(group=>({...group,residue:group.members.filter(id=>
          els(xml,'cNvPr').some(node=>id===`s${entry.sourcePage}-o${node.getAttribute('id')}`))})),
        componentBounds:objects.map(object=>object.bounds)};
    });
    const paint = (mode,edits=new Map()) => {
      const entries={...ctx.entries};
      for (const page of pages) {
        const changes=edits.get(page.page);
        if (!page.fields.length || (mode==='final' && !changes?.size)) continue;
        const doc=ctx.read(page.part);
        const make = name=>doc.createElementNS(A,'a:'+name);
        const nodes=els(doc,'sp').concat(els(doc,'graphicFrame'));
        const byId=new Map(nodes.map(node=>[els(node,'cNvPr')[0]?.getAttribute('id'),node]));
        if (mode==='isolated') {
          const keep=new Set(page.fields.map(field=>field.shape));
          for (const node of [...nodes,...els(doc,'pic'),...els(doc,'cxnSp')]) {
            const meta=els(node,'cNvPr')[0];
            if (!keep.has(meta?.getAttribute('id'))) {
              meta?.setAttribute('hidden','1');
              continue;
            }
            const props=child(node,'spPr');
            const fills=['solidFill','gradFill','blipFill','pattFill','grpFill','noFill'];
            if (props) {
              const fill=[...props.children].find(part=>fills.includes(part.localName));
              fill?.replaceWith(make('noFill'));
              const line=child(props,'ln');
              if (line) line.replaceChildren(make('noFill'));
            }
            for (const cell of els(node,'tcPr')) {
              const fill=[...cell.children].find(part=>fills.includes(part.localName));
              fill?.replaceWith(make('noFill'));
              for (const line of [...cell.children].filter(part=>part.localName.startsWith('ln'))) line.replaceChildren(make('noFill'));
            }
          }
        }
        for (const field of page.fields) {
          const choice=changes?.get(field.id);
          if (mode==='final' && !choice) continue;
          const node=byId.get(field.shape);
          const cell=field.cell ? [...els(node,'tr')[Number(field.row)].children].filter(n=>n.localName==='tc')[Number(field.column)] : null;
          const body=child(cell??node,'txBody');
          for (const run of els(body,'r').concat(els(body,'fld'))) {
            if (!child(run,'t')?.textContent) continue;
            let styling=child(run,'rPr');
            if (!styling) { styling=make('rPr'); run.prepend(styling); }
            for (const item of [...styling.children]) {
              if (['noFill','solidFill','gradFill','pattFill','blipFill','grpFill'].includes(item.localName) ||
                  item.localName==='highlight' && (mode==='isolated' || choice?.backing)) item.remove();
            }
            const fill=make('solidFill'), color=make('srgbClr');
            color.setAttribute('val',mode==='final'?choice.color:field.marker);
            if (mode==='background') { const alpha=make('alpha');alpha.setAttribute('val','0');color.append(alpha); }
            fill.append(color);
            const line=child(styling,'ln');
            if (line) line.after(fill); else styling.prepend(fill);
            if (choice?.backing) {
              const highlight=make('highlight'), paper=make('srgbClr');
              paper.setAttribute('val','F5F9FC');
              highlight.append(paper);
              const after=[...styling.children].find(n=>['uLnTx','uLn','uFillTx','uFill','latin','ea','cs','sym','hlinkClick','hlinkMouseOver','rtl','extLst'].includes(n.localName));
              styling.insertBefore(highlight,after??null);
            }
          }
        }
        entries[page.part]=strToU8(new ctx.window.XMLSerializer().serializeToString(doc));
      }
      return Buffer.from(zipSync(entries,{level:6}));
    };
    return {canvas:profile.canvas,pages,paint,close:()=>ctx.window.close()};
  } catch (error) {
    ctx.window.close();
    throw error;
  }
}

/** Temporary copy for locating visible source decoration. Original bytes remain untouched. */
export function nativeOrnamentProbe(bytes, byPage) {
  const ctx=packageContext(bytes);
  try {
    for (const [page,ids] of byPage) {
      const part=ctx.slides[page-1],doc=ctx.read(part);
      const wanted=new Set(ids.map(id=>id.replace(/^s\d+-o/u,'')));
      for (const node of els(doc,'cNvPr')) if (wanted.has(node.getAttribute('id'))) node.setAttribute('hidden','1');
      ctx.write(part,doc);
    }
    return Buffer.from(zipSync(ctx.entries,{level:6}));
  } finally { ctx.window.close(); }
}
