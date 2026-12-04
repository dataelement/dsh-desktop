import { nativeTextExtent } from './native-text.js';
import { derivedSourceRegions } from './native-derived-layout.js';
import { componentFamily } from './native-components.js';

function probeCapacity(slot) {
  const [x,y,width,height]=slot.bounds;
  if (!(width>0 && height>0 && slot.fontSize>0) || slot.transformed) return null;
  const fits = text => {
    const extent=nativeTextExtent(slot,text);
    return extent.width<=width-.25 && extent.height<=height-.25;
  };
  const maxChars = (sample,separator,limit) => {
    let low=0, high=limit+1;
    while(high-low>1) {
      const mid=Math.floor((low+high)/2);
      const text=Array.from({length:mid},(_,index)=>sample[index%sample.length]).join(separator);
      if(fits(text)) low=mid;
      else high=mid;
    }
    return low;
  };
  const rows=Math.max(1,Math.ceil(height/slot.fontSize));
  const letters=Math.ceil(width/slot.fontSize);
  return { id:slot.elementId,role:slot.role,bounds:[x,y,width,height],fontFace:slot.fontFace,
    fontSize:slot.fontSize,lineHeight:slot.lineHeight,insets:slot.textInsets,
    hanChars:maxChars('管理运营数据结构', '', Math.min(2000,rows*letters)),
    latinWords:maxChars(['Metric','and','change'], ' ', Math.min(600,rows*letters)),
    lines:maxChars('文', '\n', Math.min(200,rows)), adjustment:slot.kind==='text' && slot.direct &&
      slot.fixedFontFlow && slot.layoutConfidence==='explicit' ? 'bounded-typography' : 'fill-only' };
}

export function sourceFooters(source) {
  return source.slots.filter(slot=>slot.action==='review-branding' && !slot.sampleFooterDate && !slot.marginLabel && slot.text.trim());
}

export function describeNativeCapacity(source, canvas, entry) {
  const writable=source.slots.filter(slot=>slot.action==='replace-content');
  const text=writable.filter(slot=>slot.kind==='text').map(probeCapacity).filter(Boolean);
  const title=text.find(slot=>slot.role==='title');
  const body=text.filter(slot=>slot.role!=='title');
  const art=derivedSourceRegions(source,canvas);
  const footer=sourceFooters(source).map(slot=>({id:slot.elementId,bounds:slot.bounds}));
  const component=componentFamily(source,canvas);
  const data=source.tables.map(table=>({id:table.id,rows:table.rows,columns:table.columns,canGrow:table.canGrow,resizable:table.resizable}));
  const margin=Math.max(20,Math.min(canvas.width,canvas.height)*.075);
  const left=Math.max(margin,art.leftRail+10,art.photoSide==='left'?art.photo.bounds[0]+art.photo.bounds[2]+13:0);
  const right=Math.min(canvas.width-margin,art.rightRail-10,art.photoSide==='right'?art.photo.bounds[0]-14:canvas.width);
  const top=Math.max(margin,(title?.bounds[1]??0)+(title?.bounds[3]??0)+8);
  const bottom=Math.min(canvas.height-margin,...footer.map(slot=>slot.bounds[1]-10));
  const region=source.regions?.find(region=>region.id===entry?.candidate_id);
  return {method:'typographic-probe-v1', title, body, footer, data,
    allowedRegion:region?.area, safeContentRegion:right>left && bottom>top ? [left,top,right-left,bottom-top]:null,
    ...(component && {repeat:{family:component.family, items:component.plates.map(plate=>({id:plate.elementId,bounds:plate.bounds})),
      operations:component.family==='cards'?['fill']:['fill','redistribute','repeat'],
      purposes:component.family==='cards'?['comparison']:['parallel','process','timeline']}}) };
}
