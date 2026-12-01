import { nativeTextExtent } from './native-text.js';
import { ornamentLanes, ornamentOverlap } from './native-ornament.js';
import { sourceComponentIds } from './native-source-components.js';

const total = sizes => sizes.reduce((sum, size) => sum + size, 0);
export const tableInsets = [8,4,8,4];
export const paragraphSpec = (width,fontSize,lineHeight,textInsets=[0,0,0,0]) =>
  ({bounds:[0,0,width,0],fontSize,lineHeight,textInsets});

const contains = ([x,y,w,h],[a,b,c,d],slack=0) =>
  a>=x-slack && b>=y-slack && a+c<=x+w+slack && b+d<=y+h+slack;

function meets([x,y,w,h],[a,b,c,d]) {
  return Math.min(x+w,a+c)-Math.max(x,a)>1 && Math.min(y+h,b+d)-Math.max(y,b)>1;
}

/** Content plates are coupled to source sample text. Art at the page edges is retained. */
export function derivedSourceRegions(source,canvas) {
  const all = source.obstacles ?? [];
  const sampleSlots = source.slots.filter(slot=>slot.role==='body' && slot.action==='replace-content' && slot.text.trim());
  const title = source.slots.find(slot=>slot.role==='title');
  const eligiblePlate = object => {
    const [, ,w,h] = object.bounds;
    const rasterPlate = object.mediaPart && all.filter(other=>other.mediaPart===object.mediaPart &&
      other!==object && Math.abs(other.bounds[2]-w)<1 && Math.abs(other.bounds[3]-h)<1 &&
      !other.transformed).length>=2;
    const samplePanel=object.fillKind==='solidFill' && (
      !object.direct && w>=3*h && h<canvas.height*.14 ||
      all.some(other=>other!==object && other.fillKind==='solidFill' &&
        Math.abs(other.bounds[2]-w)<2 && Math.abs(other.bounds[3]-h)<2 &&
        (Math.abs(other.bounds[0]-object.bounds[0])<2 || Math.abs(other.bounds[1]-object.bounds[1])<2)));
    return object.objectType==='sp' && !object.hasText && !object.transformed && !object.linked && !object.sharedArtwork &&
      (object.fillKind==='gradFill' || samplePanel || rasterPlate) &&
      w>=60 && h>=24 && w*h<canvas.width*canvas.height*.35 &&
      contains([0,0,canvas.width,canvas.height],object.bounds) &&
      sampleSlots.some(slot=>{
        const [sx,sy,sw,sh]=slot.bounds;
        return contains(object.bounds,slot.bounds,1) || samplePanel && sw>0 && sh>0 &&
          contains(object.bounds,[sx+sw*.2,sy+sh*.2,sw*.6,sh*.6],1);
      }) &&
      !source.slots.some(slot=>slot.text.trim() &&
        (slot===title || slot.action!=='replace-content') && meets(object.bounds,slot.bounds));
  };
  const plates = all.filter(eligiblePlate);
  // Raster motifs fully enclosed in a repeated gradient sample group can be retired along
  // with their caption, provided the original source has no writable data graphic.
  const instances = plates.filter(plate=>plate.fillKind==='gradFill');
  const motifs = instances.map(plate=>all.filter(object=>
    !object.hasText && !object.linked && !object.sharedArtwork && !object.transformed && object.mediaPart &&
    /\.png$/iu.test(object.mediaPart) && contains(plate.bounds,object.bounds) &&
    object.bounds[2]<plate.bounds[2]*.7 && object.bounds[3]<plate.bounds[3]*.7));
  const icons = motifs.length>=3 && motifs.every(items=>items.length===1) ? motifs.flat() : [];
  const tableIds=(source.tables??[]).filter(table=>table.resizable && source.slots
    .filter(slot=>slot.elementId.startsWith(table.id+'-')).every(slot=>slot.action==='replace-content')).map(table=>table.id);
  const children=all.filter(object=>object.objectType==='sp' && !object.hasText && !object.linked &&
    !object.sharedArtwork && !object.transformed && plates.some(plate=>plate!==object &&
      contains(plate.bounds,object.bounds) && object.bounds[2]<plate.bounds[2]*.6 && object.bounds[3]<plate.bounds[3]*.8));
  const hidden = [...new Set([...plates,...icons,...children].map(object=>object.elementId).concat(tableIds,[...sourceComponentIds(source)]))];
  const photo = all.find(object=>/\.(?:jpe?g|png)$/iu.test(object.mediaPart ?? '') &&
    !hidden.includes(object.elementId) && !object.linked && object.bounds[2]>=canvas.width*.28 && object.bounds[3]>=canvas.height*.48 &&
    (object.bounds[0]<canvas.width*.2 || object.bounds[0]+object.bounds[2]>canvas.width*.8));
  const photoSide = photo && (photo.bounds[0]+photo.bounds[2]/2<canvas.width/2 ? 'left' : 'right');
  // A plate spanning both title and body belongs to the source composition.
  const feature = all.find(object=>!object.transformed && object.fillKind==='gradFill' && !object.linked && title &&
    contains(object.bounds,title.bounds,1) && sampleSlots.some(slot=>contains(object.bounds,slot.bounds,1)));
  const edgeRails = all.filter(object=>(object.mediaPart || object.fillKind==='solidFill' && object.bounds[2]<canvas.width*.17) &&
    !hidden.includes(object.elementId) && object.visualBounds)
    .map(object=>object.visualBounds)
    .filter(([x,,w,h])=>h>=canvas.height*.68 && w<=canvas.width*.45 && (x<1 || x+w>canvas.width-1));
  const leftRail=Math.max(0,...edgeRails.filter(box=>box[0]<1).map(([x,,w])=>x+w));
  const rightRail=Math.min(canvas.width,...edgeRails.filter(box=>box[0]+box[2]>canvas.width-1).map(box=>box[0]));
  const topArt=all.filter(object=>object.mediaPart && object.visualBounds).map(object=>object.visualBounds)
    .filter(([,,w,h])=>w<canvas.width*.26 && h<canvas.height*.35)
    .filter(([,y,,h])=>y < 0 && y+h>0);
  const lowerRightArt=all.filter(object=>object.mediaPart && !hidden.includes(object.elementId) && object.visualBounds)
    .map(object=>object.visualBounds)
    .filter(([x,y,w,h])=>x>canvas.width*.74 && y>canvas.height*.63 &&
       w<canvas.width*.14 && h<canvas.height*.22 && x+w<canvas.width);
  return {title,photo,photoSide,feature,hidden,leftRail,rightRail,topArt,lowerRightArt};
}

function tableGeometry(matrix,width,fontSize,stretch,feature) {
  const rows = [matrix.columns,...matrix.rows];
  const factor = fontSize>=14 ? 1.2 : 1.18;
  const spacing = fontSize*factor;
  const lengths = matrix.columns.map((_,i)=>Math.max(...rows.map(row=>[...row[i]].length)));
  const compact = lengths.map(length=>length<=5 ? Math.max(37,length*fontSize+17) : 0);
  const compactWidth = total(compact);
  const weighted = lengths.map((length,i)=>compact[i]?0:Math.sqrt(Math.min(65,length)));
  const fullWeights = total(weighted);
  let widths = fullWeights && compactWidth<width*.38
    ? weighted.map((weight,i)=>compact[i] || (width-compactWidth)*weight/fullWeights)
    : lengths.map(length=>width*Math.sqrt(Math.min(65,Math.max(4,length)))/
      total(lengths.map(value=>Math.sqrt(Math.min(65,Math.max(4,value))))));
  if (feature) {
    const measure = value => nativeTextExtent(paragraphSpec(10000,fontSize,spacing,tableInsets),value).width;
    const floor = matrix.columns.map((header,c)=>Math.max(
      38, [...header].length<=6 ? measure(header)+5 : 0,
      ...matrix.rows.map(row=>/\d/u.test(row[c]) && row[c].length<=19
        ? measure(row[c])*(/[\u2E80-\u9FFF]/u.test(row[c])?1.22:1)+8 : 0)
    ));
    const required = total(floor);
    if (required>=width) return {id:matrix.id,rows,widths,heights:[],fontSize,spacing,height:Infinity};
    const weights = widths.map((value,c)=>Math.max(1,value-floor[c]));
    widths = floor.map((value,c)=>value+(width-required)*weights[c]/total(weights));
  }
  const heights = rows.map((row,r)=>Math.max(fontSize+9+stretch,...row.map((value,c)=>{
    const measured = nativeTextExtent(paragraphSpec(widths[c],fontSize,spacing,tableInsets),value);
    return measured.width<=widths[c]-.25 ? Math.ceil(measured.height+(r===0?3:2)+stretch) : Infinity;
  })));
  return {id:matrix.id,rows,widths,heights,fontSize,spacing,height:total(heights)};
}

function tryPacking(page,area,type,styles,insets,quiet,tableLane) {
  const [x,y,w,h] = area, [head,body,table,gap,extra] = styles;
  const [left,top] = insets;
  const width = w-left*2, right = x+left+width, bottom = y+h;
  const elements = [], tables = [];
  const text = (value,pointSize,l,t,boxWidth,role,fixedLines=false) => {
    // Leave room for substituted fonts. Explicit line breaks keep Office from
    // inserting an extra line into a short, already packed column.
    const measuredWidth = fixedLines ? boxWidth*.88 : boxWidth;
    const spec = paragraphSpec(measuredWidth,pointSize,pointSize*(role==='title'?1.14:1.29));
    const extent = nativeTextExtent(spec,value);
    if (extent.width>boxWidth-.25) return Infinity;
    const height = Math.ceil(extent.height+(fixedLines?8:3));
    elements.push({value,role,spec,fixedLines,bounds:[l,t,boxWidth,height]});
    return height;
  };
  const titleY = y+top, contentX=x+left;
  let cursor = titleY+text(page.title,head,contentX,titleY,width,'title')+gap*1.18;
  const leadingRule = [contentX,cursor-7,Math.min(52,width*.15),2.4];
  const quietX=Math.max(contentX,quiet[0]);
  const quietWidth=Math.min(right,quiet[1])-quietX;
  const useQuiet=type!=='feature' && quietWidth>=width*.65;
  const proseX=useQuiet?quietX:contentX, proseWidth=useQuiet?quietWidth:width;
  let headerStrip;

  function prose(rows,cols,px,py,available,fixedLines=false) {
    let at=py;
    const columnWidth=(available-gap*(cols-1))/cols;
    for (let i=0;i<rows.length;i+=cols) {
      const heights=rows.slice(i,i+cols).map((block,c)=>text(block.text,fixedLines?Math.min(body,15):body,px+c*(columnWidth+gap),at,columnWidth,'body',fixedLines));
      at+=Math.max(...heights)+gap*.64;
    }
    return at;
  }
  function matrixRow(matrices,px,py,available) {
    if (tableLane) [px,available]=[tableLane[0],tableLane[1]-tableLane[0]];
    const columnGap = gap*.85;
    const demand = matrices.map(matrix=>Math.sqrt(matrix.columns.length)*Math.log(matrix.rows.length+4));
    let tx=px;
    const heights=matrices.map((matrix,i)=>{
      const tw=(available-columnGap*(matrices.length-1))*demand[i]/total(demand);
      const tableLayout=tableGeometry(matrix,tw,table,extra+(type==='comparison-notes'?7:0),type==='feature');
      const years=tableLayout.rows.slice(1).map(row=>row[0]);
      const orderedYears=type==='trend' && years.every((year,index)=>/^\d{4}$/u.test(year) && (!index || year>years[index-1]));
      tables.push({...tableLayout,x:tx,y:py,width:tw,highlightNewest:orderedYears});
      tx+=tw+columnGap;
      return tableLayout.height;
    });
    return py+Math.max(...heights);
  }

  if (type==='comparison-notes') {
    const dataWidth=width*.54;
    const notesX=contentX+dataWidth+gap*1.25;
    const start=cursor+gap*.56;
    cursor=Math.max(matrixRow(page.series,contentX,start,dataWidth),prose(page.blocks,1,notesX,start,right-notesX));
  } else {
    const tableFirst=type==='trend';
    const narrowNotes=type==='narrow' && page.relationship==='timeline' && page.blocks.length===2 && proseWidth>=350;
    const twoColumns=narrowNotes || ((type==='wide' && page.blocks.length>=3 || tableFirst) && proseWidth>=460);
    const proseCols = twoColumns ? 2 : 1;
    if (!tableFirst) cursor=prose(page.blocks,proseCols,proseX,cursor,proseWidth,narrowNotes);
    if (type==='feature') {
      headerStrip=[contentX-7,titleY-5,width+14,cursor-titleY+2];
      cursor += Math.max(5,gap*.55);
    }
    if (page.series.length) {
      const groups = type==='narrow' || width<425 ? page.series.map(matrix=>[matrix]) :
        page.series.length>=3 ? [[page.series[0]],page.series.slice(1)] : [page.series];
      for (const [index,group] of groups.entries()) {
        // Office can expand multiline rows a few points beyond the declared grid.
        if (index>0) cursor+=type==='feature' ? table*1.2+18 : Math.max(16,gap);
        cursor=matrixRow(group,contentX,cursor,width);
      }
    }
    if (tableFirst) cursor=prose(page.blocks,proseCols,proseX,cursor+gap*.65,proseWidth);
  }

  if (!Number.isFinite(cursor) || cursor>bottom) return undefined;
  return {elements,tables,leadingRule,headerStrip,usedBottom:cursor};
}

/** Place native evidence within source corridors, keeping photos and edge decoration visible. */
export function composeDerivedPage(page,source,canvas,leftArt,ornamentsMask) {
  const art=derivedSourceRegions(source,canvas);
  if (ornamentsMask && (!Number.isInteger(ornamentsMask.width) || ornamentsMask.width<24 || ornamentsMask.width>384 ||
      !Array.isArray(ornamentsMask.rows) || ornamentsMask.rows.length<12 || ornamentsMask.rows.length>384 ||
      ornamentsMask.rows.some(row=>!Array.isArray(row) || row.length%2 ||
        row.some((x,i)=>!Number.isInteger(x) || x<0 || x>ornamentsMask.width || i>0 && x<=row[i-1]))))
    throw new Error('模板装饰轮廓无效');
  if (leftArt && (!Array.isArray(leftArt) || leftArt.length<8 || leftArt.length>384 ||
      leftArt.some(x=>!Number.isFinite(x) || x<0 || x>Math.ceil(canvas.width)))) throw new Error('模板图形边界无效');
  const protectLeft = Boolean(leftArt && art.photoSide==='left');
  const margin=Math.max(20,Math.min(canvas.width,canvas.height)*.075);
  const titleY=art.title?.bounds[1] ?? margin;
  const protectedFooters=source.slots.filter(slot=>slot.action==='review-branding' && !slot.sampleFooterDate && !slot.marginLabel && slot.text.trim());
  const bottom=Math.min(canvas.height-margin,...protectedFooters.map(slot=>slot.bounds[1]-10));
  const right=canvas.width-margin;
  const quiet=[Math.max(margin,art.leftRail+10),Math.min(right,art.rightRail-10)];
  const titleX=Math.max(quiet[0],art.leftRail+10);
  const ornaments=art.topArt.filter(([x,,w])=>x+w>titleX && x<titleX+canvas.width*.55);
  const top=Math.max(Math.min(Math.max(margin,titleY*.73),canvas.height*.145),...ornaments.map(([,y,,h])=>y+h+11));
  const candidates=[];
  const feature=art.feature?.bounds;
  if (feature) {
    const [x,y,w,h]=feature;
    const contentBottom=Math.min(bottom,y+h);
    if (contentBottom-y>120) candidates.push({area:[x,y,w,contentBottom-y],type:'feature',insets:[14,11]});
  }
  if (art.photo) {
    const [px,,pw]=art.photo.bounds;
    const x=art.photoSide==='left' ? Math.max(titleX,px+pw+13) : titleX;
    const edge=art.photoSide==='right' ? Math.min(right,px-14) : Math.min(canvas.width-margin*.75, ...art.topArt.filter(([x,y,,h])=>x>canvas.width*.85 && y+h>top).map(([x])=>x-8));
    const cover=!page.series.length && source.role==='cover';
    const y=cover ? Math.min(titleY,canvas.height*.28) : top;
    if (edge-x>150) candidates.push({area:[x,y,edge-x,bottom-y],type:cover?'cover':'narrow',insets:[0,0]});
  }
  const wide=[titleX,top,right-titleX,bottom-top];
  const matrix=page.series[0];
  if (page.series.length===1 && matrix.columns.length===2 && matrix.rows.length<=4 && page.blocks.length>=2) {
    const comparison=[quiet[0],top,quiet[1]-quiet[0],bottom-top];
    if (comparison[2]>=canvas.width*.59) candidates.push({area:comparison,type:'comparison-notes',insets:[0,0]});
  }
  const interiorRight=Math.min(right,quiet[1],...art.lowerRightArt.map(([x])=>x-9));
  const interior=[titleX,top,interiorRight-titleX,bottom-top];
  if (page.relationship==='trend' && wide[2]>=475) {
    if (interior[2]>=canvas.width*.61) candidates.push({area:interior,type:'trend',insets:[0,0]});
    candidates.push({area:wide,type:'trend',insets:[0,0]});
  }
  if (interiorRight<right-12 && interior[2]>=canvas.width*.61 && !art.photo)
    candidates.push({area:interior,type:'wide',insets:[0,0]});
  if (!protectLeft) candidates.push({area:wide,type:'wide',insets:[0,0]},{area:wide,type:'narrow',insets:[0,0]});
  const hasCollision = layout=>Boolean(ornamentsMask && (
    layout.tables.some(item=>ornamentOverlap(ornamentsMask,canvas,[item.x,item.y,item.width,item.height],12)) ||
    layout.elements.some(item=>ornamentOverlap(ornamentsMask,canvas,item.bounds))));
  const withAudit = (layout,type) => ({...layout,region:type,hidden:art.hidden,
    ...(ornamentsMask && {ornamentStatus:hasCollision(layout)?'overlap':'clear'})});
  let fallback;
  for (const candidate of candidates) {
    const palette=candidate.type==='cover'
      ? [[38,19,14,23,4],[34,17,12,17,1],[30,14,11,9,0]]
      : [[34,17,15,20,7],[33,16,14,17,4],[31,16,13,14,2],[29,15,12,12,0],[27,14,11,9,0]];
    for (const style of palette) {
      let area=candidate.area;
      for (let attempt=0;attempt<(protectLeft?5:1);attempt++) {
        const layout=tryPacking(page,area,candidate.type,style,candidate.insets,quiet);
        if (!layout) break;
        const occupied=[...layout.elements.map(item=>item.bounds),...layout.tables.map(item=>[item.x,item.y,item.width,item.height]),layout.leadingRule,...(layout.headerStrip?[layout.headerStrip]:[])];
        const touchesFooter = placement => protectedFooters.some(slot=>placement.some(box=>meets(box,slot.bounds)));
        if (touchesFooter(occupied)) break;
        if (protectLeft) {
          const start=Math.max(0,Math.floor(Math.min(...occupied.map(box=>box[1]))*leftArt.length/canvas.height)-1);
          const end=Math.min(leftArt.length,Math.ceil((layout.usedBottom+12)*leftArt.length/canvas.height)+1);
          const left=Math.max(0,...leftArt.slice(start,end))+9;
          if (occupied.some(box=>box[0]<left)) {
            area=[left,area[1],area[0]+area[2]-left,area[3]];
            if (area[2]<150) break;
            continue;
          }
        }
        if (!hasCollision(layout)) return withAudit(layout,candidate.type);
        fallback??=withAudit(layout,candidate.type);
        if (candidate.type==='comparison-notes' || !layout.tables.length) break;
        // Keep the headline and notes anchored. Reflow tables in an unobstructed lane
        // using smaller vertical horizons as well as the full-height corridor.
        const tableY=Math.min(...layout.tables.map(table=>table.y));
        const tableLeft=area[0]+candidate.insets[0];
        const tableRight=area[0]+area[2]-candidate.insets[0];
        const cap=area[1]+area[3];
        const tried=new Set();
        let best;
        for (let horizon=cap;horizon>=tableY+45;horizon-=8) {
          const lanes=ornamentLanes(ornamentsMask,canvas,tableY,horizon+12,tableLeft,tableRight);
          for (const lane of lanes) {
            if (lane[1]-lane[0]<180 || tried.has(lane.join(':'))) continue;
            tried.add(lane.join(':'));
            const reflow=tryPacking(page,area,candidate.type,style,candidate.insets,quiet,lane);
            if (!reflow || hasCollision(reflow) || touchesFooter(reflow.tables.map(item=>[item.x,item.y,item.width,item.height]))) continue;
            if (!best || lane[1]-lane[0]>best.width) best={reflow,width:lane[1]-lane[0]};
          }
        }
        if (best) return withAudit(best.reflow,candidate.type);
        break;
      }
    }
  }
  return fallback;
}
