import sharp from 'sharp';

export const componentInkMarker = 'FF00FF';
export const contrastBacking = 'F5F9FC';
const dark = '061A27';
const minimum = 4.5;
// A lookup table keeps the whole rendered-pixel pass inexpensive.
const linear = Array.from({length:256},(_,value)=>{
  const c=value/255;
  return c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4;
});
const luminance = (r,g,b) => .2126*linear[r]+.7152*linear[g]+.0722*linear[b];
export const colorLuminance = hex => luminance(...hex.match(/../gu).map(channel=>parseInt(channel,16)));
const ratio = (a,b) => (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
const round = value=>Math.floor(value*1000)/1000;

/** Chooses a readable ink against every sampled opaque glyph pixel. */
export function assessComponentInk(preferred,backgrounds,bounds) {
  const worst = color => {
    const luma=colorLuminance(color);
    return backgrounds.reduce((value,background)=>Math.min(value,ratio(luma,background)),Infinity);
  };
  const before=backgrounds.length ? worst(preferred) : null;
  if (before!==null && before>=minimum) return {color:preferred,before:round(before),after:round(before)};
  if (backgrounds.length) {
    const rgb=preferred.match(/../gu).map(channel=>parseInt(channel,16));
    const shades=Math.max(...rgb)-Math.min(...rgb)>10
      ? [.94,.88,.82,.76,.70,.60].map(scale=>rgb.map(value=>Math.round(value*scale).toString(16).padStart(2,'0')).join('').toUpperCase())
      : [];
    for (const color of [...shades,dark,'FFFFFF','000407','000000']) {
      const contrast=worst(color);
      if (contrast>=minimum) return {color,before:round(before),after:round(contrast)};
    }
  }
  return {color:dark,before:before===null?null:round(before),
    after:round(ratio(colorLuminance(dark),colorLuminance(contrastBacking))),backing:bounds};
}

/** Measures the composited pixels at the exact text positions from the real Office renderer.
 * Only strong-coverage marker pixels are sampled, excluding antialiased letter edges.
 */
export async function sampleComponentInk(background,marker,canvas,fields) {
  const decode = bytes=>sharp(bytes).flatten({background:'#FFFFFF'}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const [base,marked] = await Promise.all([decode(background),decode(marker)]);
  const {width,height,channels} = base.info;
  if (width!==marked.info.width || height!==marked.info.height || channels!==3 || marked.info.channels!==channels)
    throw new Error('文字对比度测量需要相同尺寸的实际页图');
  const sx=width/canvas.width,sy=height/canvas.height;
  return Object.fromEntries(fields.map(field=>{
    const [x,y,w,h]=field.bounds;
    const colors=new Set();
    let minX=width,minY=height,maxX=0,maxY=0;
    for (let row=Math.max(0,Math.floor(y*sy));row<Math.min(height,Math.ceil((y+h)*sy));row++) {
      for (let col=Math.max(0,Math.floor(x*sx));col<Math.min(width,Math.ceil((x+w)*sx));col++) {
        const at=(row*width+col)*channels;
        const r=base.data[at],g=base.data[at+1],b=base.data[at+2];
        if (marked.data[at]<247 || marked.data[at+1]>8 || marked.data[at+2]<247 ||
            (r>=239 && g<=16 && b>=239)) continue;
        colors.add((r<<16)|(g<<8)|b);
        minX=Math.min(minX,col);minY=Math.min(minY,row);maxX=Math.max(maxX,col);maxY=Math.max(maxY,row);
      }
    }
    const left=Math.max(x,minX/sx-3),top=Math.max(y,minY/sy-2);
    const right=Math.min(x+w,(maxX+1)/sx+3),bottom=Math.min(y+h,(maxY+1)/sy+2);
    const bounds=colors.size ? [left,top,right-left,bottom-top] : field.bounds;
    const backgrounds=Array.from(colors,rgb=>luminance(rgb>>16,(rgb>>8)&255,rgb&255));
    return [field.key,assessComponentInk(field.preferred,backgrounds,bounds)];
  }));
}
