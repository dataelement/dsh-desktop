import { derivedSourceRegions, paragraphSpec } from './native-derived-layout.js';
import { nativeTextExtent } from './native-text.js';

const inside = ([x,y,w,h],[a,b,c,d]) => a >= x && b >= y && a+c <= x+w+.1 && b+d <= y+h+.1;
const comparable = (a,b) => Math.abs(a-b)<2;
const regular = points => points.slice(1).every((value,index)=>comparable(value-points[index],points[1]-points[0]));

export function componentFamily(source,canvas) {
  const interior = [0,0,canvas.width,canvas.height];
  const caption = source.slots.filter(slot=>slot.role==='body' && slot.action==='replace-content');
  const plates = (source.obstacles ?? []).filter(object=>object.objectType==='sp' && !object.hasText &&
    !object.transformed && !object.linked && !object.sharedArtwork && inside(interior,object.bounds) &&
    caption.some(slot=>inside(object.bounds,slot.bounds)));
  const cards = plates.filter(object=>object.fillKind==='gradFill').sort((a,b)=>a.bounds[0]-b.bounds[0]);
  if (cards.length===3 && cards.every(({bounds:[,y,w,h]})=>comparable(y,cards[0].bounds[1]) &&
      comparable(w,cards[0].bounds[2]) && comparable(h,cards[0].bounds[3]) && h>w &&
      y>=canvas.height*.32 && w>=canvas.width*.20) && regular(cards.map(o=>o.bounds[0]))) {
    const icons = derivedSourceRegions(source,canvas).hidden.filter(id=>!cards.some(card=>card.elementId===id));
    if (icons.length===3) return {family:'cards',plates:cards,icons};
  }
  const bars = plates.filter(object=>object.direct && object.mediaPart && object.bounds[2]>=4*object.bounds[3])
    .sort((a,b)=>a.bounds[1]-b.bounds[1]);
  if (bars.length===4 && bars.every(({bounds:[x,,w,h],mediaPart})=>mediaPart===bars[0].mediaPart &&
      comparable(x,bars[0].bounds[0]) && comparable(w,bars[0].bounds[2]) && comparable(h,bars[0].bounds[3])) &&
      regular(bars.map(o=>o.bounds[1]))) return {family:'bars',plates:bars,icons:[]};
}

/** Discover and measure one bounded native repeat group, in points, from the source profile. */
export function composeNativeComponent(page,source,canvas) {
  if (page.series.length!==1 || page.blocks.length>2) return undefined;
  const group = componentFamily(source,canvas);
  if (!group) return undefined;
  const matrix = page.series[0], cols = matrix.columns.length, count = matrix.rows.length;
  const kind = group.family==='cards' && page.relationship==='comparison' && cols===2 &&
      count===group.plates.length && matrix.rows.every(row=>/^[-+]?\d[\d.,%]*$/u.test(row[1])) ? 'cards'
    : group.family==='bars' && ['parallel','process'].includes(page.relationship) && cols===3 && count>=4 && count<=6 ? 'bars'
    : group.family==='bars' && page.relationship==='timeline' && cols===4 &&
      count===group.plates.length && matrix.rows.every(row=>/^Q[1-4]$/u.test(row[0])) ? 'timeline' : undefined;
  if (!kind) return undefined;
  const [left,originalTop,plateWidth,plateHeight] = group.plates[0].bounds;
  const texts = [], shapes = [], moves = [];
  const fits = (bounds,value,size,bold) => {
    const spec = paragraphSpec(bounds[2]*(bold?.86:.91),size,size*1.18);
    const extent = nativeTextExtent(spec,value);
    return extent.height+3<=bounds[3] && extent.width<spec.bounds[2] ? spec : undefined;
  };
  const addText = (key,value,bounds,size,style={})=>{
    const spec=fits(bounds,value,size,style.bold);
    let explicitLines;
    if (spec && style.clauses && !value.includes('\n')) {
      const chunks=value.match(/[^、，。]+[、，。]*|[、，。]+/gu) ?? [];
      const lines=[];
      for (const chunk of chunks) {
        const last=lines.at(-1);
        if (last && nativeTextExtent(spec,last+chunk).lines===1) lines[lines.length-1]+=chunk;
        else lines.push(chunk);
      }
      if (lines.length && lines.every(line=>nativeTextExtent(spec,line).lines===1) &&
          size*1.12+(lines.length-1)*spec.lineHeight+3<=bounds[3]) explicitLines=[lines];
    }
    texts.push({key,value,bounds,spec,style,explicitLines});
  };
  const cell = (r,c,box,size,style) => addText(matrix.id+'-r'+r+'-c'+c,
    r===0 ? matrix.columns[c] : matrix.rows[r-1][c],box,size,style);
  const notes = (x,y,w,step)=>page.blocks.forEach((block,i)=>addText(block.id,block.text,[x,y+i*step,w,step],14));
  if (kind==='cards') {
    const region = group.plates.at(-1).bounds[0]+plateWidth-left;
    addText('title',page.title,[left,originalTop-132,region,46],32,{bold:true,align:'ctr'});
    page.blocks.forEach((block,i)=>addText(block.id,block.text,[left+43,originalTop-89+i*20,region-86,i===0?20:36],
      14,{ink:true,clauses:true}));
    const center=left+region/2;
    cell(0,0,[center-192,originalTop-27,72,22],14,{align:'ctr',bold:true});
    cell(0,1,[center-114,originalTop-27,306,23],16,{bold:true,align:'ctr'});
    for (const [index,plate] of group.plates.entries()) {
      const [x,y,w,h]=plate.bounds;
      cell(index+1,0,[x+10,y+h*.24,w-20,37],23,{align:'ctr',paper:true,bold:true});
      cell(index+1,1,[x+10,y+h*.43,w-20,78],57,{align:'ctr',paper:true,bold:true});
      shapes.push({kind:'line',bounds:[x+w*.42,y+h*.78,w*.16,2],paper:true});
    }
  } else {
    // Keep the left edge and the right-hand ornament of the source. Reflow only the repeat group.
    const width=plateWidth*1.08;
    const headerY=originalTop+(kind==='timeline'?9:-3);
    const start=headerY+24;
    const bottom=group.plates.at(-1).bounds[1]+plateHeight+7;
    const gap=kind==='timeline'?10:7;
    const height=(bottom-start-(count-1)*gap)/count;
    const dx=left+width*.215, textWidth=left+width-dx-10;
    const timeline=kind==='timeline';
    addText('title',page.title,[left,originalTop-(timeline?123:109),width+10,timeline?68:46],timeline?27:29,{bold:true});
    notes(left,originalTop-(timeline?54:60),width+14,22);
    cell(0,0,[left,headerY-(timeline?9:0),width*.20,22],12,{bold:true,align:'ctr'});
    if (kind==='bars') {
      const mid=dx+textWidth*.48;
      cell(0,1,[dx,headerY,mid-dx,22],12,{bold:true});
      cell(0,2,[mid+8,headerY,left+width-mid-13,22],12,{bold:true});
      for (let i=0;i<count;i++) {
        const y=start+i*(height+gap);
        moves.push({source:group.plates[i%group.plates.length].elementId,box:[left,y,width,height],clone:i>=group.plates.length});
        cell(i+1,0,[left+3,y+(height-20)/2,width*.194,24],11.3,{align:'ctr',bold:true,tab:true});
        cell(i+1,1,[dx,y+8,mid-dx,34],12,{paper:true,clauses:true});
        cell(i+1,2,[mid+8,y+8,left+width-mid-16,34],12,{paper:true,clauses:true});
      }
    } else {
      const actionWidth=textWidth*.61;
      cell(0,1,[dx,headerY-9,actionWidth-6,19],12,{bold:true});
      cell(0,2,[dx+actionWidth,headerY-9,textWidth-actionWidth,19],12,{bold:true});
      cell(0,3,[dx,headerY+7,textWidth,17],11,{bold:true});
      const lineX=left-20;
      shapes.push({kind:'line',bounds:[lineX,start+height/2,2,(count-1)*(height+gap)]});
      for (let i=0;i<count;i++) {
        const y=start+i*(height+gap), gate=i%2===1;
        moves.push({source:group.plates[i].elementId,box:[left,y,width,height],clone:false});
        shapes.push({kind:'node',bounds:[lineX+(gate?-5:-3),y+height/2-(gate?5:3),gate?12:8,gate?12:8]});
        cell(i+1,0,[left+5,y+(height-32)/2,width*.175,37],23,{align:'ctr',bold:true,tab:true});
        cell(i+1,1,[dx,y+7,actionWidth-6,36],13,{paper:true,bold:true});
        cell(i+1,2,[dx+actionWidth,y+7,textWidth-actionWidth,22],12,{paper:true});
        cell(i+1,3,[dx,y+height-27,textWidth,23],14,{paper:true,bold:gate});
      }
    }
  }
  if (texts.some(({spec,bounds})=>!spec || !inside([0,0,canvas.width,canvas.height],bounds)) ||
      moves.some(({box})=>box[2]<=0 || box[3]<37 || !inside([0,0,canvas.width,canvas.height],box))) return undefined;
  return {kind,plates:group.plates.map(o=>o.elementId),hidden:group.icons,moves,texts,shapes};
}
