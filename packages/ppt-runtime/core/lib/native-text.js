const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const advance = (s, font) => [...s].reduce((n, c) => n + (/[^\x00-\xff]/u.test(c) ? 1 : /[MW@]/u.test(c) ? .85 : .53) * font, 0);
const measurementToken = /[+−-]?\d+(?:[,，]\d{3})*(?:\.\d+)?(?:[^\S\r\n]*(?:个百分点|平方公里|平方千米|平方米|平方英尺|亿元|万元|美元|人民币|万家|万人|亿人|小时|分钟|公斤|千克|km²|m²|USD|RMB|GB|MB|km|kg|ms|[%％‰家人年季度月日件次倍元吨米秒]))/giu;

export const nativeMeasurements = text => [...text.matchAll(measurementToken)];
const closing = /^[，。；：、！？）】》,.!?;:%％]/u;
export function nativeTextLines(slot, text) {
  const font = slot.fontSize, margins = slot.textInsets ?? [7.2,3.6,7.2,3.6];
  // A small guard absorbs font fallback/Office rounding; final rendering remains authoritative.
  const width = (slot.bounds?.[2] - margins[0] - margins[2]) * .97;
  if (!(width > font && font > 0)) return undefined;
  return text.replaceAll('\r\n','\n').split('\n').map(paragraph => {
    const words=[];
    const tokens = value => [...segmenter.segment(value)].map(item=>item.segment);
    let cursor=0;
    for (const measure of nativeMeasurements(paragraph)) {
      words.push(...tokens(paragraph.slice(cursor,measure.index)),measure[0]);
      cursor=measure.index+measure[0].length;
    }
    words.push(...tokens(paragraph.slice(cursor)));
    const lines = [[]];
    for (const word of words) {
      let row = lines.at(-1);
      if (row.length && advance(row.join('') + word, font) > width) {
        if(closing.test(word)) {
          const carry=[];
          // Carry the preceding token with closing punctuation; never hang punctuation outside the frame.
          while(row.length&&advance(row.join('')+word,font)>width) carry.unshift(row.pop());
          lines.push(row=carry);
        } else lines.push(row=[]);
      }
      // Exceptionally long tokens are measured as overflowing, never silently truncated.
      row.push(word);
    }
    if (lines.length > 1 && advance(lines.at(-1).join(''), font) < font * 2.8) {
      const last = lines.at(-1), prev = lines.at(-2);
      while (prev.length > 1 && advance(last.join(''), font) < font * 2.8 && advance(prev.at(-1) + last.join(''), font) <= width) last.unshift(prev.pop());
    }
    return lines.map(r => r.join(''));
  });
}
export function nativeTextExtent(slot, text) {
  const paragraphs = nativeTextLines(slot,text), font = slot.fontSize, margins = slot.textInsets ?? [7.2,3.6,7.2,3.6];
  if (!paragraphs) return {height:Infinity,width:Infinity,lines:Infinity};
  const lines = paragraphs.flat();
  return {height:margins[1]+margins[3]+font+Math.max(0,lines.length-1)*Math.max(font,slot.lineHeight ?? font*1.25)+font*.12,width:Math.max(0,...lines.map(s=>advance(s,font)))+margins[0]+margins[2],lines:lines.length};
}

/** Insert only soft breaks, cloning the selected original text run's style. */
export function applyNativeTextFlow(body, slot, text) {
  const paragraphs = [...body.children].filter(n=>n.localName==='p');
  const measured = nativeTextLines(slot,text), lines=measured&&paragraphs.length===1?[measured.flat()]:measured;
  if (!lines || lines.every(p => p.length <= 1)) return [];
  const changes=[];
  const A='http://schemas.openxmlformats.org/drawingml/2006/main';
  lines.forEach((parts,i)=>{
    if(parts.length<=1) return;
    const p=paragraphs[i], runs=[...p.children].filter(n=>n.localName==='r'), active=runs.filter(r=>[...r.children].some(t=>t.localName==='t'&&t.textContent));
    if(active.length!==1) return; // Mixed-style segments keep their original protected flow.
    const run=active[0], anchor=run.nextSibling, first=parts[0];
    [...run.children].find(t=>t.localName==='t').textContent=first;
    for(const part of parts.slice(1)) {
      const br=body.ownerDocument.createElementNS(A,'a:br'), copy=run.cloneNode(true);
      [...copy.children].find(t=>t.localName==='t').textContent=part;
      p.insertBefore(br,anchor);p.insertBefore(copy,anchor);
    }
    changes.push({paragraph:i,lines:parts.length,rule:'word-wrap-v1'});
  });
  return changes;
}

/** Preserve the source point size where possible. Only explicit, fixed text uses the small adjustment budget. */
export function fitNativeText(slot, text) {
  const fits = candidate => {
    const measured = nativeTextExtent(candidate, text);
    return measured.width <= candidate.bounds[2] - .25 && measured.height <= candidate.bounds[3] - .25;
  };
  if (fits(slot)) return slot;
  if (slot.kind !== 'text' || !slot.fixedFontFlow || !slot.direct || slot.layoutConfidence !== 'explicit') return undefined;
  const originalLine = slot.lineHeight ?? slot.fontSize * 1.25;
  const floor = slot.role === 'title' ? 20 : 14;
  for (const [sizeFactor, lineFactor] of [[1,.95],[1,.90],[.96,.95],[.96,.90],[.92,.95],[.92,.90]]) {
    const fontSize = Math.round(slot.fontSize * sizeFactor * 100) / 100;
    if (fontSize < floor) continue;
    const lineHeight = Math.round(Math.max(fontSize * 1.12, originalLine * lineFactor) * 100) / 100;
    if (lineHeight > originalLine) continue;
    const adjusted = { ...slot, fontSize, lineHeight };
    if (fits(adjusted)) return adjusted;
  }
  return undefined;
}

export function applyNativeTypography(body, slot) {
  const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const make = name => body.ownerDocument.createElementNS(A, 'a:' + name);
  const find = (n, name) => [...n.children].find(part => part.localName === name);
  for (const paragraph of [...body.children].filter(n => n.localName === 'p')) {
    let properties = find(paragraph, 'pPr');
    if (!properties) {
      properties = make('pPr');
      paragraph.prepend(properties);
    }
    const spacing = make('lnSpc'), points = make('spcPts');
    points.setAttribute('val', String(Math.round(slot.lineHeight * 100)));
    spacing.append(points);
    const previous = find(properties, 'lnSpc');
    if (previous) previous.replaceWith(spacing);
    else properties.prepend(spacing);
    for (const run of [...paragraph.children].filter(n => n.localName === 'r')) {
      const value = find(run, 't');
      if (!value?.textContent) continue;
      let style = find(run, 'rPr');
      if (!style) {
        style = make('rPr');
        run.prepend(style);
      }
      style.setAttribute('sz', String(Math.round(slot.fontSize * 100)));
    }
  }
}
