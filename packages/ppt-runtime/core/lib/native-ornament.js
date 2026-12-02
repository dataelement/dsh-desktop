import sharp from 'sharp';

const insideBox = ([x,y,w,h],canvas) =>
  [Math.max(0,x),Math.max(0,y),Math.min(canvas.width,x+w),Math.min(canvas.height,y+h)];

/** Background carriers and intentional panels are separate from foreground ornaments. */
export function foregroundOrnaments(source,canvas,art) {
  const {width,height}=canvas;
  return (source.obstacles??[]).filter(object=>{
    if (object.hasText || art.hidden.includes(object.elementId) || object===art.feature) return false;
    const [left,top,right,bottom]=insideBox(object.visualBounds??object.bounds,canvas);
    const w=right-left,h=bottom-top;
    if (w<6 || h<6 || w>=width*.84 && h>=height*.84) return false;
    if (object.mediaPart || object.objectType==='pic') return true;
    return object.fillKind==='solidFill' && w*h<width*height*.33;
  }).map(object=>object.elementId);
}

/** Same renderer, differently visible source objects. A row contains half-open pixel spans. */
export async function measureOrnamentMask(original,without) {
  const decode=buffer=>sharp(buffer).flatten({background:'#FFFFFF'}).toColourspace('srgb')
    .resize({width:384,height:384,fit:'inside',withoutEnlargement:true}).raw().toBuffer({resolveWithObject:true});
  const [a,b]=await Promise.all([decode(original),decode(without)]);
  const {width,height,channels}=a.info;
  if (width!==b.info.width || height!==b.info.height || channels!==3 || b.info.channels!==3)
    throw new Error('装饰避让需要同尺寸模板预览');
  const rows=Array.from({length:height},(_,y)=>{
    const spans=[];
    let start=-1,last=-1;
    for (let x=0;x<width;x++) {
      const at=(y*width+x)*3;
      if (Math.max(...[0,1,2].map(i=>Math.abs(a.data[at+i]-b.data[at+i])))<14) continue;
      if (start!==-1 && x-last>4) {spans.push(start,last+1);start=-1;}
      if (start===-1) start=x;
      last=x;
    }
    if (start!==-1) spans.push(start,last+1);
    return spans;
  });
  return {width,rows};
}

function bands(mask,canvas,top,bottom) {
  const scale=mask.width/canvas.width;
  const rate=mask.rows.length/canvas.height;
  const from=Math.max(0,Math.floor(top*rate)),to=Math.min(mask.rows.length,Math.ceil(bottom*rate));
  const bins=new Uint8Array(mask.width);
  for (let y=from;y<to;y++) {
    const row=mask.rows[y];
    for (let x=0;x<row.length;x+=2) bins.fill(1,row[x],row[x+1]);
  }
  return {bins,scale};
}

/** Free horizontal intervals throughout a requested table's rendered vertical span. */
export function ornamentLanes(mask,canvas,top,bottom,left,right,clearance=4) {
  const {bins,scale}=bands(mask,canvas,top-clearance,bottom+clearance);
  const lanes=[];
  let start=0;
  for (let x=0;x<=bins.length;x++) {
    if (x<bins.length && !bins[x]) continue;
    if (x>start) {
      const from=Math.max(left,start/scale+clearance);
      const to=Math.min(right,x/scale-clearance);
      if (to>from) lanes.push([from,to]);
    }
    start=x+1;
  }
  return lanes;
}

export function ornamentOverlap(mask,canvas,[x,y,w,h],rendererReserve=0) {
  if (w<=0 || h<=0) return false;
  return !ornamentLanes(mask,canvas,y,y+h+rendererReserve,x,x+w)
    .some(([left,right])=>left<=x+.01 && right>=x+w-.01);
}
