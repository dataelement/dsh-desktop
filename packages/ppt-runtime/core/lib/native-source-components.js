import { nativeTextExtent, nativeTextLines } from './native-text.js';

const near = (a,b,tolerance=2) => Math.abs(a-b)<=tolerance;
const inside = ([x,y,w,h],[a,b,c,d],pad=0) =>
  a>=x-pad && b>=y-pad && a+c<=x+w+pad && b+d<=y+h+pad;
const right = ([x,,w]) => x+w;
const bottom = ([,y,,h]) => y+h;
const center = ([x,,w]) => x+w/2;
const frame = boxes => {
  const x=Math.min(...boxes.map(box=>box[0])), y=Math.min(...boxes.map(box=>box[1]));
  return [x,y,Math.max(...boxes.map(right))-x,Math.max(...boxes.map(bottom))-y];
};
const sampleNumber=/^(?:[+-]?\d[\d.,]*(?:[%％×+])?|[—–-])$/u;
const year=/^(?:19|20)\d{2}$/u;
const percent=/^\d+(?:\.\d+)?[%％]$/u;
const exactNumber=/^\d+(?:\.\d+)?$/u;
const memberIds = group => group.members.map(object=>object.elementId);

export function inspectSourceComponents(source,canvas) {
  const title=source.slots.find(slot=>slot.role==='title');
  const captions=source.slots.filter(slot=>slot.role==='body' && slot.action==='replace-content' && slot.text.trim());
  if (!title || !captions.length) return [];
  const safe=(source.obstacles??[]).filter(object=>object.direct && object.objectType==='sp' &&
    !object.linked && !object.sharedArtwork && !object.mediaPart);
  const content=[canvas.width*.045,bottom(title.bounds),canvas.width*.91,canvas.height*.94-bottom(title.bounds)];
  const rects=safe.filter(object=>!object.hasText && !object.transformed && object.fillKind==='solidFill' &&
    object.primitive==='rect' && object.bounds[2]>=22 && object.bounds[3]>=16 && inside(content,object.bounds));
  const lines=safe.filter(object=>!object.hasText && !object.transformed && object.primitive==='line' &&
    object.bounds[2]>0 && object.bounds[3]===0);
  const groups=[];
  const textObjects=slots=>safe.filter(object=>slots.some(slot=>slot.elementId===object.elementId));
  const ruleLabels=(rule,pattern)=>captions.filter(slot=>pattern.test(slot.text.trim()) &&
    near(rule.bounds[0],slot.bounds[0],4) && slot.bounds[1]>rule.bounds[1] &&
    slot.bounds[1]-rule.bounds[1]<canvas.height*.045 && slot.bounds[2]<=rule.bounds[2]+4);
  const add=(kind,members,plates)=> {
    if (groups.some(group=>members.some(object=>group.members.includes(object)))) return;
    groups.push({id:kind+':'+plates[0].elementId,kind,members,plates,bounds:frame(plates.map(object=>object.bounds))});
  };

  const yearBars=rects.filter(({bounds:box})=>captions.some(slot=>year.test(slot.text.trim()) &&
    near(center(box),center(slot.bounds),box[2]*.28) && slot.bounds[1]>=bottom(box)-2 &&
    slot.bounds[1]-bottom(box)<canvas.height*.08) && captions.some(slot=>sampleNumber.test(slot.text.trim()) &&
    near(center(box),center(slot.bounds),box[2]*.28) && slot.bounds[1]<box[1] &&
    Math.abs(bottom(slot.bounds)-box[1])<canvas.height*.045));
  for (const anchor of yearBars) {
    const bars=yearBars.filter(item=>near(item.bounds[2],anchor.bounds[2]) &&
      near(bottom(item.bounds),bottom(anchor.bounds))).sort((a,b)=>a.bounds[0]-b.bounds[0]);
    if (bars.length<3 || new Set(bars.map(item=>Math.round(item.bounds[3]/2))).size<3 ||
        bars.slice(1).some((bar,i)=>bar.bounds[0]<right(bars[i].bounds))) continue;
    const baseline=lines.filter(({bounds:box})=>near(box[1],bottom(anchor.bounds)) &&
      box[0]<=bars[0].bounds[0] && right(box)>=right(bars.at(-1).bounds) &&
      box[2]<=frame(bars.map(item=>item.bounds))[2]*1.3);
    const plot=frame(bars.map(item=>item.bounds));
    const sideRules=lines.filter(rule=>rule.bounds[0]>right(plot) && rule.bounds[1]>=plot[1]-canvas.height*.04 &&
      rule.bounds[1]<plot[1]+plot[3]*.55 && ruleLabels(rule,/%$/u).length===1);
    const labels=captions.filter(slot=>bars.some(({bounds:bar})=>near(center(slot.bounds),center(bar),bar[2]*.28) &&
      ((sampleNumber.test(slot.text.trim()) && slot.bounds[1]<bar[1] && Math.abs(bottom(slot.bounds)-bar[1])<canvas.height*.045) ||
       (slot.bounds[1]>=bottom(bar)-2 && slot.bounds[1]-bottom(bar)<canvas.height*.12))));
    add('source-trend',[...bars,...baseline,...sideRules,...textObjects([...labels,...sideRules.flatMap(rule=>ruleLabels(rule,/%$/u))])],bars);
  }

  for (const track of rects) {
    const slices=rects.filter(item=>item!==track && inside(track.bounds,item.bounds,2) &&
      near(item.bounds[1],track.bounds[1]) && near(item.bounds[3],track.bounds[3]) &&
      item.bounds[2]<track.bounds[2]*.88 && captions.some(slot=>sampleNumber.test(slot.text.trim()) &&
        inside(item.bounds,slot.bounds,2))).sort((a,b)=>a.bounds[0]-b.bounds[0]);
    if (slices.length<2 || !near(slices[0].bounds[0],track.bounds[0],4) ||
        !near(right(slices.at(-1).bounds),right(track.bounds),4) ||
        slices.slice(1).some((item,i)=>!near(item.bounds[0],right(slices[i].bounds),4))) continue;
    const guides=lines.filter(rule=>rule.bounds[1]>bottom(track.bounds) && ruleLabels(rule,sampleNumber).length===1);
    const rules=guides.length>=2?guides:[];
    const labels=captions.filter(slot=>inside(track.bounds,slot.bounds,2));
    add('source-metrics',[track,...slices,...rules,...textObjects([...labels,...rules.flatMap(rule=>ruleLabels(rule,sampleNumber))])],[track,...slices]);
  }

  for (const anchor of rects) {
    const [x,y,w,h]=anchor.bounds;
    const tiles=rects.filter(item=>near(item.bounds[2],w) && near(item.bounds[3],h) &&
      captions.filter(slot=>inside(item.bounds,slot.bounds,1)).length>=2);
    const grid=[[x,y],[x+w,y],[x,y+h],[x+w,y+h]]
      .map(([left,top])=>tiles.find(item=>near(item.bounds[0],left,6) && near(item.bounds[1],top,6)));
    if (grid.some(item=>!item) || new Set(grid).size!==4) continue;
    const box=frame(grid.map(item=>item.bounds));
    const axes=safe.filter(object=>{
      const label=source.slots.find(slot=>slot.elementId===object.elementId);
      const [a,b,c,d]=object.bounds;
      return label?.role==='body' && label.action!=='review-branding' && /(?:→|➝)/u.test(label.text) &&
        ((object.transformed && c<canvas.width*.05 && near(a+c,box[0],canvas.width*.025) &&
          b>=box[1] && b+d<=bottom(box)+canvas.height*.03) ||
          (!object.transformed && b>=bottom(box)-2 && b-bottom(box)<canvas.height*.04 && a>=box[0] && a+c<=right(box)));
    });
    if (!axes.length) continue;
    const guides=lines.filter(rule=>rule.bounds[0]>right(box) && rule.bounds[1]>=box[1] &&
      rule.bounds[1]<=bottom(box) && ruleLabels(rule,/^(?:0?[1-9])[.)、\s]/u).length===1);
    const rules=guides.length>=3 && guides.every(rule=>near(rule.bounds[0],guides[0].bounds[0]) &&
      near(rule.bounds[2],guides[0].bounds[2]))?guides:[];
    const labels=captions.filter(slot=>grid.some(tile=>inside(tile.bounds,slot.bounds,1)));
    add('source-stages',[...grid,...axes,...rules,...textObjects([...labels,...rules.flatMap(rule=>ruleLabels(rule,/^(?:0?[1-9])[.)、\s]/u))])],grid);
  }

  const rectanglesWithCopy=rects.filter(item=>captions.filter(slot=>inside(item.bounds,slot.bounds,1)).length>=2 &&
    item.bounds[2]>=canvas.width*.58 && item.bounds[3]<=canvas.height*.19);
  for (const item of rectanglesWithCopy) add('source-panel',
    [item,...textObjects(captions.filter(slot=>inside(item.bounds,slot.bounds,1)))],[item]);
  return groups;
}

export const sourceComponentIds = source => new Set((source.sourceComponents??[]).flatMap(memberIds));

export function sourceComponentDispositions(source,binding) {
  return (source.sourceComponents??[]).map(group=>({id:group.id,kind:group.kind,
    disposition:group.id===binding?'rebound':'retired',members:memberIds(group)}));
}

export function composeBoundSource(page,source,canvas) {
  if (page.series.length!==1) return undefined;
  const matrix=page.series[0], rows=matrix.rows, columns=matrix.columns;
  const family=page.relationship==='trend' && columns.length===3 && rows.length>=3 && rows.length<=10 &&
    rows.every((row,i)=>year.test(row[0]) && (!i || Number(row[0])>Number(rows[i-1][0])) &&
      row.slice(1).every(value=>(percent.test(value) && parseFloat(value)<=100) || value==='—')) ? 'source-trend'
    : page.relationship==='comparison' && columns.length===2 && rows.length>=2 && rows.length<=4 &&
      rows.every(row=>exactNumber.test(row[1])) ? 'source-metrics'
    : page.relationship==='timeline' && columns.length===4 && rows.length===4 &&
      rows.every((row,i)=>row[0]==='Q'+(i+1)) ? 'source-stages' : undefined;
  const group=(source.sourceComponents??[]).find(item=>item.kind===family);
  const title=source.slots.find(slot=>slot.role==='title');
  if (!group || !title) return undefined;

  const [left,titleY,width]=title.bounds;
  const render=[0,0,canvas.width,canvas.height], texts=[], shapes=[];
  const ratio=canvas.width/960, unit=n=>n*ratio;
  const px=(f)=>left+width*f;
  const top=Math.max(bottom(title.bounds)+unit(42),canvas.height*.305);
  const limit=canvas.height*.906;
  const height=limit-top;
  const red=group.plates.map(item=>item.fillColor).find(color=>/^[0-9A-F]{6}$/u.test(color??'') &&
    parseInt(color.slice(0,2),16)>parseInt(color.slice(2,4),16)+40);
  const add=(key,value,bounds,size,style={})=>{
    if (typeof value!=='string' || !value.trim() || !inside(render,bounds) || bounds[2]<=0 || bounds[3]<=0) return false;
    for (const fontSize of [unit(size),unit(size*.92)]) {
      const spec={bounds:[0,0,bounds[2]*(style.bold?.94:.96),bounds[3]],fontSize,lineHeight:fontSize*1.2,textInsets:[0,0,0,0]};
      const lines=nativeTextLines(spec,value);
      const extent=nativeTextExtent(spec,value);
      if (extent.height+unit(3)>bounds[3] || extent.width>spec.bounds[2]+.01) continue;
      texts.push({key,value,bounds,spec,style:{ink:true,...style},explicitLines:lines});
      return true;
    }
    return false;
  };
  const cell=(r,c,box,size,style)=>add(matrix.id+'-r'+r+'-c'+c,r?rows[r-1][c]:columns[c],box,size,style);
  const shape=(kind,bounds,color)=>shapes.push({kind,bounds,color});
  const notes=(x,y,w,h)=>page.blocks.forEach((block,index)=>{
    const blockHeight=h/page.blocks.length;
    add(block.id,block.text,[x,y+index*blockHeight,w,blockHeight-unit(3)],13);
  });
  add('title',page.title,[left,titleY,width,Math.min(unit(55),top-titleY)],34,{bold:true});

  if (family==='source-trend') {
    const chart=width*.704, side=px(.74), aside=width*.26;
    const bucket=chart/rows.length, base=top+height*.77, plot=height*.53;
    const barWidth=bucket*.22;
    cell(0,0,[left,base+unit(43),chart,unit(19)],10,{align:'ctr'});
    shape('legend',[left,top+unit(4),unit(12),unit(12)],red);
    cell(0,1,[left+unit(17),top,unit(100),unit(23)],12,{bold:true});
    shape('legend',[left+unit(130),top+unit(4),unit(12),unit(12)],'444D5D');
    cell(0,2,[left+unit(147),top,unit(180),unit(23)],12,{bold:true});
    shape('axis',[left,base,chart,unit(1)],'7B8491');
    rows.forEach((row,index)=>{
      const x=left+bucket*index;
      cell(index+1,0,[x,base+unit(23),bucket,unit(18)],10,{align:'ctr'});
      for (const c of [1,2]) {
        const value=row[c], bar=value==='—'?0:parseFloat(value)*plot/100;
        const mid=x+bucket*(c===1?.26:.74);
        if (bar>0) shape('bar',[mid-barWidth/2,base-bar,barWidth,bar],c===1?red:'444D5D');
        cell(index+1,c,[mid-bucket*.245,base-bar-unit(17),bucket*.49,unit(17)],9.5,{align:'ctr',bold:true});
      }
    });
    shape('divider',[side,top+unit(2),aside,unit(2)],red);
    notes(side,top+unit(15),aside,height-unit(8));
  } else if (family==='source-metrics') {
    const chart=width*.62, side=px(.67), aside=width*.33;
    const base=left+chart*.18, available=chart*.69, max=Math.max(...rows.map(row=>Number(row[1])));
    const gap=(height-unit(46))/rows.length;
    cell(0,0,[left,top,chart*.17,unit(24)],12,{bold:true});
    cell(0,1,[base,top,chart*.82,unit(24)],16,{bold:true});
    rows.forEach((row,index)=>{
      const y=top+unit(41)+index*gap, len=max?Number(row[1])*available/max:0;
      cell(index+1,0,[left,y+unit(3),chart*.16,unit(32)],17,{bold:true});
      shape('track',[base,y+unit(4),available,unit(24)],'ECEFF2');
      if (len>0) shape('bar',[base,y+unit(4),len,unit(24)],index===0?red:'444D5D');
      cell(index+1,1,[base+len+unit(7),y,chart*.24,unit(36)],19,{bold:true});
    });
    shape('divider',[side,top+unit(2),aside,unit(2)],red);
    notes(side,top+unit(18),aside,Math.min(height,unit(176)));
  } else {
    const grid=width*.68, side=px(.72), aside=width*.28, gap=unit(10), sub=(grid-gap)/2;
    const tileHeight=(height-unit(58))/2;
    const total=columns.reduce((sum,label)=>sum+label.length,0);
    let x=left;
    columns.forEach((label,index)=>{
      const w=grid*(label.length+3)/(total+12);
      cell(0,index,[x,top,w,unit(26)],10.5,{bold:true,align:'ctr'});
      x+=w;
    });
    rows.forEach((row,index)=>{
      const x0=left+(index%2)*(sub+gap), y0=top+unit(30)+Math.floor(index/2)*(tileHeight+gap);
      const x1=x0+unit(13), w=sub-unit(26);
      shape('plate',[x0,y0,sub,tileHeight],index%2?'F4EBEC':'EEF1F4');
      shape('rule',[x0,y0,sub,unit(3)],index%2?red:'444D5D');
      cell(index+1,0,[x1,y0+unit(8),unit(37),unit(22)],16,{bold:true});
      cell(index+1,1,[x1+unit(44),y0+unit(9),w-unit(44),unit(37)],15,{bold:true});
      cell(index+1,2,[x1,y0+unit(48),w,unit(18)],11);
      cell(index+1,3,[x1,y0+unit(70),w,tileHeight-unit(74)],13);
    });
    shape('divider',[side,top+unit(2),aside,unit(2)],red);
    notes(side,top+unit(18),aside,Math.min(height,unit(173)));
  }
  if (texts.length!==1+page.blocks.length+(1+rows.length)*columns.length) return undefined;
  return {kind:family,binding:group.id,plates:[],moves:[],hidden:[],texts,shapes};
}
