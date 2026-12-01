import { nativeMeasurements, nativeTextLines } from './native-text.js';

const overlaps = (a,b) => Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0])>2 &&
  Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1])>2;
const short = value => value.slice(0,90);

function splitMeasurements(lines) {
  const joined=lines.join('');
  const breaks=[];
  let cursor=0;
  for(const line of lines.slice(0,-1)) {
    cursor+=line.length;
    breaks.push(cursor);
  }
  return nativeMeasurements(joined).filter(match=>
    breaks.some(at=>at>match.index && at<match.index+match[0].length)).map(match=>short(match[0]));
}

export function inspectVisualLayoutPage(page, fields) {
  const issues=page.ornamentStatus==='overlap' ? [{type:'ornament-overlap',evidence:'source-render-differential'}] : [];
  for (const group of page.sourceComponents??[]) {
    if (group.residue.length) issues.push({type:'source-component-residue',group:group.id,ids:group.residue,evidence:'exported-object-ids'});
  }
  const footers=fields.filter(field=>field.role==='footer' && field.detected);
  const content=fields.filter(field=>field.role!=='footer');
  for (const field of content) {
    const source=page.fields.find(item=>item.id===field.id);
    if (field.overflow || field.tableGeometryRisk) issues.push({type:'overflow',id:field.id,evidence:'rendered-glyphs'});
    if (field.occlusion) issues.push({type:'occlusion-suspect',id:field.id,evidence:'rendered-glyphs'});
    if (field.after!==null && field.after<4.5) issues.push({type:'low-contrast',id:field.id,evidence:'rendered-glyphs',contrast:field.after});
    if (field.detected) for (const footer of footers) {
      if(overlaps(field.detected,footer.detected)) issues.push({type:'footer-collision',id:field.id,other:footer.id,evidence:'rendered-glyphs'});
    }
    if (!source || field.lineCount<2 || field.unsupportedGeometry) continue;
    const authored=splitMeasurements(source.explicitLines);
    for(const value of authored) issues.push({type:'measurement-line-break',id:field.id,value,evidence:'authored-break-and-rendered-lines'});
    if (authored.length || !source.style || !nativeMeasurements(source.text).length) continue;
    const predicted=nativeTextLines(source.style,source.text)?.flat()??[];
    if (predicted.length<field.lineCount && source.explicitLines.length<field.lineCount) {
      // The renderer wrapped more than the style calculation. Glyph rows locate the
      // wrap but cannot establish which characters crossed it.
      issues.push({type:'measurement-wrap-review',id:field.id,evidence:'rendered-lines',observed:field.lineCount});
    }
  }
  const rects=page.componentBounds;
  if(rects?.length>=3) {
    const axis=Math.max(...rects.map(r=>r[0]))-Math.min(...rects.map(r=>r[0]))>
      Math.max(...rects.map(r=>r[1]))-Math.min(...rects.map(r=>r[1]))?0:1;
    const sorted=[...rects].sort((a,b)=>a[axis]-b[axis]);
    const gaps=sorted.slice(1).map((r,i)=>r[axis]-sorted[i][axis]-sorted[i][axis+2]);
    if (Math.max(...gaps)-Math.min(...gaps)>2) issues.push({type:'component-gap',evidence:'exported-object-geometry',gaps});
  }
  const title=content.find(item=>item.role==='title' && item.detected);
  return {page:page.page,sourcePage:page.sourcePage,layout:page.layout,issues,titleAnchor:title?.bounds.slice(0,2)};
}

export function inspectVisualLayoutDeck(pages) {
  const anchors=new Map();
  for(const page of pages) {
    const key=page.sourcePage+':'+page.layout;
    if(!page.titleAnchor) continue;
    const baseline=anchors.get(key);
    if(!baseline) {anchors.set(key,page);continue;}
    if (page.titleAnchor.some((point,i)=>Math.abs(point-baseline.titleAnchor[i])>3)) {
      page.issues.push({type:'title-alignment',compareWithPage:baseline.page,evidence:'exported-object-geometry'});
    }
  }
  return pages;
}
