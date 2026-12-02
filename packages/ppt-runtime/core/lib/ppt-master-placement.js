import path from 'node:path';
import sharp from 'sharp';
import { colorLuminance } from './native-contrast.js';
import { derivedSourceRegions, paragraphSpec } from './native-derived-layout.js';
import { nativeTextExtent } from './native-text.js';
import { pptMasterForegroundArtwork } from './ppt-master-repair.js';
import { sampleRegionBackground } from './ppt-master-review.js';

const BODY = 18;
const TITLE = 36;
const CELL = 16;
const round = box => box.map(Math.round);
const area = ([,,w,h]) => w*h;
const occupies = ([x,y,w,h],[a,b,c,d]) =>
  Math.min(x+w,a+c)>Math.max(x,a) && Math.min(y+h,b+d)>Math.max(y,b);
const contains = ([x,y,w,h],[a,b,c,d]) => a>=x && b>=y && a+c<=x+w && b+d<=y+h;
const directId = id => Number(/-o(\d+)$/u.exec(id)?.[1]) || undefined;

function clip([x,y,w,h], [width,height], pad = 0) {
  const left=Math.max(0,Math.floor(x-pad)), top=Math.max(0,Math.floor(y-pad));
  return [left,top,Math.min(width,Math.ceil(x+w+pad))-left,Math.min(height,Math.ceil(y+h+pad))-top];
}

const hexColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/iu.test(value);

export function classifyDensityGrade(canvas, clear) {
  if (!Array.isArray(canvas) || canvas[0] <= 0 || canvas[1] <= 0 || !Array.isArray(clear) || !clear.length) {
    return 'sparse-accent';
  }
  const [cw, ch] = canvas;
  const [, , w, h] = clear[0];
  const clearShare = (w * h) / (cw * ch);
  const widthShare = w / cw;
  if (clearShare >= 0.42 && widthShare >= 0.65) return 'full-body';
  if (clearShare >= 0.26 && widthShare >= 0.45) return 'split-body';
  return 'sparse-accent';
}

export function classifySurfaceMode(background) {
  if (!hexColor(background)) return 'light';
  // WCAG 4.5:1 white-text cutoff: (1.0 + 0.05) / (0.18 + 0.05) = 4.56; mid-tone sky blues (~0.25) use dark ink.
  return colorLuminance(background.slice(1)) < 0.18 ? 'dark' : 'light';
}

function mixHex(base, target, ratio) {
  const ch = (hex, i) => parseInt(hex.slice(i, i + 2), 16);
  return '#' + [1, 3, 5].map(i => Math.round(ch(base, i) * (1 - ratio) + ch(target, i) * ratio)
    .toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function buildDesignTokens(roster, sourceDetails = []) {
  const [cw, ch] = roster[0]?.canvas ?? [960, 540];
  const scale = cw / 960;
  const px = n => Math.round(n * scale);
  const tablePalette = roster.find(p => p.tableColors)?.tableColors;
  const lightPage = roster.find(p => p.pageColors && classifySurfaceMode(p.background) === 'light');
  const darkPage = roster.find(p => p.pageColors && classifySurfaceMode(p.background) === 'dark');
  const brandAccent = (hexColor(tablePalette?.header) && tablePalette.header)
    || (hexColor(lightPage?.pageColors?.header) && lightPage.pageColors.header)
    || (hexColor(darkPage?.pageColors?.header) && darkPage.pageColors.header)
    || '#193F57';
  const lightBg = (hexColor(lightPage?.background) && lightPage.background) || '#F8F9FA';
  const rawLightInk = (hexColor(lightPage?.pageColors?.ink) && lightPage.pageColors.ink) || '#172E46';
  // Ensure light-surface body ink is genuinely dark (lum <= 0.08 -> >= 8:1 on white) rather than washed-out mid-blue (#37779B).
  const lightInk = colorLuminance(rawLightInk.slice(1)) > 0.08 ? mixHex(rawLightInk, '#0F172A', 0.62) : rawLightInk;
  const darkBg = (hexColor(darkPage?.background) && darkPage.background) || mixHex('#0F172A', brandAccent, 0.35);
  const darkAccent = hexColor(darkPage?.pageColors?.header) && colorLuminance(darkPage.pageColors.header.slice(1)) >= 0.25
    ? darkPage.pageColors.header : mixHex(brandAccent, '#FFFFFF', 0.42);
  const rawTitle = sourceDetails.find(s => s.role === 'body' && s.title)?.title?.[2];
  const titleSize = Number.isFinite(rawTitle) ? Math.max(px(28), Math.min(px(38), Math.round(rawTitle))) : px(32);
  return {
    schema: 'dsh.ppt-design-tokens.v1',
    canvas: [cw, ch],
    scale: Number(scale.toFixed(3)),
    grid: {
      marginX: Math.round(cw * 0.055),
      marginTop: Math.round(ch * 0.075),
      marginBottom: Math.round(ch * 0.06),
      gutter: px(20),
      titleGap: px(16),
      sectionGap: px(18),
    },
    typography: {
      kicker: { size: px(14), weight: 600, lineHeight: 1.25 },
      title: { size: titleSize, weight: 700, lineHeight: 1.20, maxLines: 2 },
      subtitle: { size: px(17), weight: 400, lineHeight: 1.35, maxLines: 2 },
      cardHead: { size: px(19), weight: 700, lineHeight: 1.28 },
      body: { size: px(17), weight: 400, lineHeight: 1.42 },
      kpiNum: { size: px(56), weight: 700, lineHeight: 1.05 },
      footnote: { size: px(13), weight: 400, lineHeight: 1.30 },
    },
    surfaces: {
      light: {
        bg: lightBg,
        cardBg: '#FFFFFF',
        cardBorder: mixHex(lightBg, lightInk, 0.16),
        accent: brandAccent,
        accentSoft: mixHex('#FFFFFF', brandAccent, 0.10),
        ink: lightInk,
        mutedInk: mixHex(lightBg, lightInk, 0.82),
        onAccent: '#FFFFFF',
      },
      dark: {
        bg: darkBg,
        cardBg: mixHex(darkBg, '#FFFFFF', 0.08),
        cardBorder: mixHex(darkBg, '#FFFFFF', 0.22),
        accent: darkAccent,
        accentSoft: mixHex(darkBg, darkAccent, 0.18),
        ink: '#F8FAFC',
        mutedInk: '#CBD5E1',
        onAccent: darkBg,
      },
    },
    brandAccent,
    fontFamily: 'PingFang SC, Microsoft YaHei, Noto Sans CJK SC, Arial, sans-serif',
  };
}

/** Clear rectangular candidates are conservative around irregular foreground artwork. */
export function pptMasterClearRegions(canvas, blockers) {
  const [w,h]=canvas, margin=Math.ceil(Math.min(w,h)*.045);
  let regions=[[margin,margin,w-2*margin,h-2*margin]];
  for (const box of blockers) {
    const [a,b,c,d]=clip(box,canvas,8);
    const split=regions.flatMap(region=>{
      if (!occupies(region,[a,b,c,d])) return [region];
      const [x,y,width,height]=region, right=x+width, bottom=y+height;
      return [[x,y,a-x,height],[a+c,y,right-a-c,height],
        [x,y,width,b-y],[x,b+d,width,bottom-b-d]];
    }).filter(([, ,width,height])=>width>=150 && height>=100).sort((a,b)=>area(b)-area(a));
    regions=[];
    for (const candidate of split) {
      if (!regions.some(existing=>contains(existing,candidate))) regions.push(candidate);
      if (regions.length===24) break;
    }
  }
  return regions.slice(0,3);
}

function textHeight(text, width, size, line = 1.25) {
  const usable=width*.9;
  const estimate=nativeTextExtent(paragraphSpec(usable,size,size*line,[2,2,2,2]),text);
  return estimate.width<=usable ? Math.ceil(estimate.height) : Infinity;
}

function tableHeight(series,width) {
  const rows=[series.columns,...series.rows];
  const weights=series.columns.map((_,i)=>Math.sqrt(Math.max(3,...rows.map(row=>[...row[i]].length))));
  const denominator=weights.reduce((sum,weight)=>sum+weight,0);
  const widths=weights.map(weight=>width*weight/denominator-18);
  return rows.reduce((sum,row)=>sum+Math.max(27,...row.map((text,i)=>textHeight(text,widths[i],CELL)+7)),0);
}

function stackHeight(page, width) {
  return textHeight(page.title,width,TITLE,1.15)+15+
    page.blocks.reduce((total,b)=>total+textHeight(b.text,width,BODY)+8,0)+
    page.series.reduce((total,series)=>total+tableHeight(series,width)+14,0);
}

function edgeFurniture(object,canvas) {
  const [id,kind,box,text,fill]=object;
  if (kind!=='shape'||text||!box||!/^#[0-9a-f]{6}$/iu.test(fill??'')) return undefined;
  const [x,y,w,h]=box, [width,height]=canvas;
  const across=w>=width*.52 && h>=3 && h<=height*.065 && (y<=height*.08 || y+h>=height*.92);
  const rail=h>=height*.47 && w>=3 && w<=width*.075 && (x<=width*.085 || x+w>=width*.915);
  return across||rail ? { id, box, type:'edge-band' } : undefined;
}

function panels(objects,canvas) {
  const [w,h]=canvas;
  const text=objects.filter(([,kind,box])=>kind==='text'&&box);
  return objects.flatMap(([id,kind,box,value,fill])=>{
    if (kind!=='shape'||!box||value||!/^#[0-9a-f]{6}$/iu.test(fill??'')||
      box[2]<w*.14||box[3]<h*.11||area(box)>w*h*.58||
      !text.some(([, ,bounds])=>contains(box,[bounds[0]+10,bounds[1]+4,Math.max(0,bounds[2]-20),Math.max(0,bounds[3]-8)]))) return [];
    return [[id,box,fill,Math.max(0,Math.floor((box[2]-28)/(BODY*1.12))),Math.max(0,Math.floor((box[3]-24)/(BODY*1.3)))]];
  }).sort((a,b)=>area(b[1])-area(a[1])).slice(0,4);
}

function pageRole(objects, index) {
  const labels=objects.map(([, , ,label])=>label?.trim()).filter(Boolean);
  if (labels.some(label=>/^(?:目录|議程|议程|contents|agenda|table of contents?)(?:\s|[:：]|$)/iu.test(label))) return 'agenda';
  if (labels.some(label=>/^(?:thank\s*you\b|谢谢(?:观看|聆听|大家)?(?:[！!。\s]|$)|致谢|questions\s*(?:[?&]|$))/iu.test(label))) return 'closing';
  const partLabels=labels.filter(label=>/^(?:part|chapter|section)\s*[\dIVX]+$|^第[一二三四五六七八九十\d]+[章节部分]$/iu.test(label));
  if (partLabels.length===1) return 'section';
  if (partLabels.length>=2) return 'agenda';
  if (index===1 && labels.length>0 && labels.length<=9 && labels.every(label=>label.length<95) &&
      !objects.some(([,kind])=>kind==='chart'||kind==='table')) return 'cover';
  return 'body';
}

export function pptMasterPageRoles(page) {
  const role=page.role;
  if (['cover','agenda','section','closing','body'].includes(role)) return [role];
  const title=page.title.trim();
  if (/^(?:目录|议程|agenda|contents|table of contents?)(?:\s|[:：]|$)/iu.test(title)) return ['agenda'];
  if (/^(?:thank\s*you\b|谢谢(?:观看|聆听|大家)?(?:[！!。\s]|$)|致谢)/iu.test(title)) return ['closing'];
  if (/^(?:part|chapter|section)\s*[\dIVX]+(?:\b|[:：])|^第[一二三四五六七八九十\d]+[章节部分](?:[\s、：:]|$)/iu.test(title)) return ['section'];
  return page.page===1 ? ['cover','body'] : ['body'];
}

// A flattened background can contain a logo even when the OOXML exposes just
// one picture. Only protect a compact coloured mark on a light, clear margin.
async function embeddedBrand(preview, canvas) {
  const W=480;
  const {data,info:{height:H}}=await sharp(preview).resize({width:W}).removeAlpha().raw()
    .toBuffer({resolveWithObject:true});
  const bright=(x,y)=>{
    const i=(y*W+x)*3;
    return Math.min(data[i],data[i+1],data[i+2])>221 && Math.max(data[i],data[i+1],data[i+2])-Math.min(data[i],data[i+1],data[i+2])<24;
  };
  const results=[];
  for (const right of [false,true]) {
    const x0=Math.round(W*(right ? .73 : .045)), x1=Math.round(W*(right ? .94 : .27));
    const y0=Math.round(H*.09), y1=Math.round(H*.245);
    const rows=[];
    for(let y=y0;y<y1;y++){
      let saturated=0,light=0,dark=0;
      for(let x=x0;x<x1;x++){
        const i=(y*W+x)*3;
        const lo=Math.min(data[i],data[i+1],data[i+2]), hi=Math.max(data[i],data[i+1],data[i+2]);
        if(bright(x,y)) light++;
        if(lo<170) dark++;
        if(hi-lo>58 && lo<160 && hi>95) saturated++;
      }
      if(saturated>=3 && dark<=.68*(x1-x0) && light>=.25*(x1-x0)) rows.push(y);
    }
    const bands=[];
    for(const y of rows){
      const last=bands.at(-1);
      if(last && y-last[1]<=2) last[1]=y;
      else bands.push([y,y]);
    }
    for(const [top,bottom] of bands) {
      if(bottom-top<6 || bottom-top>H*.09 || top<=y0 || bottom>=y1-1) continue;
      const ink=[];
      let light=0,total=0;
      for(let y=top-4;y<=bottom+4;y++)for(let x=x0;x<x1;x++){
        if(bright(x,y)) light++;
        else if(y>=top && y<=bottom) {
          const i=(y*W+x)*3;
          if(Math.min(data[i],data[i+1],data[i+2])<142) ink.push(x);
        }
        total++;
      }
      if(!ink.length || light/total<.55) continue;
      const left=Math.min(...ink)-3,end=Math.max(...ink)+4;
      if(left<x0 || end>x1 || end-left<W*.035 || end-left>W*.20) continue;
      results.push(round([left*canvas[0]/W,(top-4)*canvas[1]/H,(end-left)*canvas[0]/W,(bottom-top+9)*canvas[1]/H]));
    }
  }
  // Second pass: light/gold brand marks baked onto a dark or strongly saturated corner banner (e.g. red curve + white/gold logo).
  const pxLum = (x, y) => {
    const i = (y * W + x) * 3;
    return (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
  };
  const isBannerBg = (x, y) => {
    const i = (y * W + x) * 3;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    return hi < 95 || (hi - lo > 70 && lo < 95);
  };
  const isLightMark = (x, y) => {
    const i = (y * W + x) * 3;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    return !isBannerBg(x, y) && (pxLum(x, y) > 0.42 || (r > 180 && g > 140 && b > 60));
  };
  for (const right of [false, true]) {
    const x0 = Math.round(W * (right ? .62 : .03)), x1 = Math.round(W * (right ? .97 : .38));
    const y0 = Math.round(H * .03), y1 = Math.round(H * .28);
    const span = x1 - x0;
    const rows = [];
    for (let y = y0; y < y1; y++) {
      let banner = 0, mark = 0;
      for (let x = x0; x < x1; x++) {
        if (isBannerBg(x, y)) banner++;
        else if (isLightMark(x, y)) mark++;
      }
      if (banner >= span * 0.30 && mark >= 3 && mark <= span * 0.55) rows.push(y);
    }
    const bands = [];
    for (const y of rows) {
      const last = bands.at(-1);
      if (last && y - last[1] <= 3) last[1] = y;
      else bands.push([y, y]);
    }
    for (const [top, bottom] of bands) {
      if (bottom - top < 6 || bottom - top > H * 0.16) continue;
      const xs = [];
      for (let y = top; y <= bottom; y++) {
        for (let x = x0; x < x1; x++) {
          // Only count light marks adjacent to banner background (not the outer white page margin).
          if (!isLightMark(x, y)) continue;
          let nearBanner = false;
          for (let dx = -6; dx <= 6 && !nearBanner; dx += 3) {
            const nx = x + dx;
            if (nx >= x0 && nx < x1 && isBannerBg(nx, y)) nearBanner = true;
          }
          if (nearBanner) xs.push(x);
        }
      }
      if (!xs.length) continue;
      const left = Math.max(x0, Math.min(...xs) - 6);
      const end = Math.min(x1, Math.max(...xs) + 7);
      if (end - left < W * 0.04 || end - left > W * 0.32) continue;
      const box = round([left * canvas[0] / W, Math.max(0, top - 6) * canvas[1] / H,
        (end - left) * canvas[0] / W, (bottom - top + 13) * canvas[1] / H]);
      if (!results.some(existing => occupies(existing, box))) results.push(box);
    }
  }
  return results;
}

function inheritedSampleFragments(source, canvas, roster, fixed) {
  const represented=new Set(roster.objects.map(([id])=>id));
  const size=roster.canvas;
  const [width,height]=size;
  const fragments=source.obstacles.flatMap(object=>{
    const id=directId(object.elementId);
    if(!id||represented.has(id)||fixed.includes(id)||!object.direct||!object.mediaPart||object.sharedArtwork) return [];
    const box=clip((object.visualBounds??object.bounds).map((n,i)=>n*(i%2?height/canvas.height:width/canvas.width)),size);
    const interior=[width*.035,height*.045,width*.93,height*.91];
    return contains(interior,box)?[{id,box}]:[];
  });
  const sampleIds=new Set();
  for(const large of fragments) {
    if(large.box[2]<width*.18||large.box[3]<height*.12) continue;
    const cluster=fragments.filter(fragment=>fragment.id!==large.id&&
      fragment.box[2]<width*.15&&fragment.box[3]<height*.13&&contains(clip(large.box,size,5),fragment.box));
    // Multiple small image-fill fragments inside an unrepresented central
    // picture indicate a composite sample. Standalone and edge artwork stay.
    if(cluster.length<3) continue;
    sampleIds.add(large.id);
    for(const fragment of cluster) sampleIds.add(fragment.id);
  }
  return [...sampleIds];
}

/** For a slide with left/right curved or diagonal dark artwork + clean light canvas (white, cream, light grey), trim clear box past both encroaching edges. */
async function trimPhotoLeftEdge(preview, box, canvas) {
  if (!preview || !Array.isArray(box) || box.length !== 4) return box;
  const [bx, by, bw, bh] = box;
  if (bw < canvas[0] * 0.45) return box;
  const W = 480;
  const { data, info: { height: H } } = await sharp(preview).resize({ width: W }).removeAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const x0 = Math.max(0, Math.floor(bx * W / canvas[0]));
  const x1 = Math.min(W, Math.ceil((bx + bw) * W / canvas[0]));
  const y0 = Math.max(0, Math.floor(by * H / canvas[1]));
  const y1 = Math.min(H, Math.ceil((by + bh) * H / canvas[1]));
  // Estimate clean light background color from center band (supports white, warm cream, light grey).
  const midX0 = Math.floor(x0 + (x1 - x0) * 0.30), midX1 = Math.ceil(x0 + (x1 - x0) * 0.70);
  const rs = [], gs = [], bs = [];
  for (let y = y0; y < y1; y += 6) {
    for (let x = midX0; x < midX1; x += 6) {
      const i = (y * W + x) * 3;
      if (Math.min(data[i], data[i + 1], data[i + 2]) > 200) {
        rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
      }
    }
  }
  const med = arr => arr.length ? arr.sort((a, b) => a - b)[arr.length >> 1] : 250;
  const bgR = med(rs), bgG = med(gs), bgB = med(bs);
  const colCleanShare = x => {
    let clean = 0, total = 0;
    for (let y = y0; y < y1; y += 2) {
      const i = (y * W + x) * 3;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const isWhite = Math.min(r, g, b) > 226 && Math.max(r, g, b) - Math.min(r, g, b) < 22;
      const isBgMatch = Math.min(r, g, b) > 200 && (Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB)) < 38;
      if (isWhite || isBgMatch) clean++;
      total++;
    }
    return total ? clean / total : 0;
  };
  let newX = bx;
  let newRight = bx + bw;
  // Left edge trim
  let leftDirty = 0;
  for (let x = x0; x < Math.min(x1, x0 + Math.floor(W * 0.14)); x += 2) {
    if (colCleanShare(x) < 0.78) leftDirty++;
  }
  if (leftDirty >= 1) {
    const maxScan = Math.min(x1 - Math.floor(W * 0.36), Math.floor(W * 0.48));
    let cleanX = x0, streak = 0;
    for (let x = x0; x < maxScan; x++) {
      if (colCleanShare(x) >= 0.80) {
        streak++;
        if (streak >= 5) break;
      } else {
        streak = 0;
        cleanX = x + 1;
      }
    }
    if (streak >= 5) {
      const candX = Math.round(cleanX * canvas[0] / W) + 14;
      if (candX > bx + 8 && (newRight - candX) >= canvas[0] * 0.40) newX = candX;
    }
  }
  // Right edge trim (e.g. curved dark decorative swoop on right side of light canvas)
  let rightDirty = 0;
  for (let x = x1 - 1; x > Math.max(x0, x1 - Math.floor(W * 0.14)); x -= 2) {
    if (colCleanShare(x) < 0.78) rightDirty++;
  }
  if (rightDirty >= 1) {
    const minScan = Math.max(x0 + Math.floor(W * 0.36), Math.floor(W * 0.56));
    let cleanR = x1, streak = 0;
    for (let x = x1 - 1; x >= minScan; x--) {
      if (colCleanShare(x) >= 0.80) {
        streak++;
        if (streak >= 5) break;
      } else {
        streak = 0;
        cleanR = x;
      }
    }
    if (streak >= 5) {
      const candR = Math.round(cleanR * canvas[0] / W) - 14;
      if (candR < newRight - 8 && (candR - newX) >= canvas[0] * 0.40) newRight = candR;
    }
  }
  const newW = newRight - newX;
  return (newX !== bx || newRight !== bx + bw) && newW >= canvas[0] * 0.40 ? [newX, by, newW, bh] : box;
}

async function describeSource(directory, roster, source, canvas, signal, previewDirectory) {
  const { regions, unavailable }=await pptMasterForegroundArtwork(directory,roster.source,roster.canvas,signal);
  const blockers=regions.map(({id,box})=>({ id, box, type:'inherited-art' }));
  const brand=[];
  const fixed=[];
  let hasFullBleedPhoto = false;
  let title;
  if (source) {
    const geometry=derivedSourceRegions(source,canvas);
    const sx=roster.canvas[0]/canvas.width, sy=roster.canvas[1]/canvas.height;
    if (geometry.title) {
      const slot=geometry.title;
      title=[directId(slot.elementId),round(slot.bounds.map((n,i)=>n*(i%2?sy:sx))),Math.round(slot.fontSize*sy)];
    }
    for (const object of source.obstacles) {
      if (!object.direct||!object.mediaPart||geometry.hidden.includes(object.elementId)) continue;
      const box=clip((object.visualBounds??object.bounds).map((n,i)=>n*(i%2?sy:sx)),roster.canvas);
      const id=directId(object.elementId);
      const [w,h]=roster.canvas;
      const share=area(box)/(w*h);
      if (share>.78 && id && roster.objects[0]?.[0]===id && previewDirectory) {
        hasFullBleedPhoto = true;
        const found=await embeddedBrand(path.join(previewDirectory,`page-${roster.source}.png`),roster.canvas).catch(()=>[]);
        if (found.length) {
          fixed.push(id);
          brand.push(...found);
        }
      }
      const [x,y,bw,bh]=box;
      if(id && share>=.002 && share<=.10 && y<h*.12 && y+bh<h*.39 &&
          (x>w*.70 || x+bw<w*.30) && roster.objects.find(item=>item[0]===id)?.[1]==='image'){
        fixed.push(id);
        brand.push(round(box));
      }
      if (share<.015 || share>.78) continue;
      if (blockers.some(item=>item.id===`slide:${id}` || contains(item.box,box))) continue;
      blockers.push({ id, box, type:'source-picture' });
    }
  }
  blockers.push(...brand.map(box=>({type:'brand',box})));
  blockers.push(...roster.objects.map(item=>edgeFurniture(item,roster.canvas)).filter(Boolean));
  const sampleFragments=source?inheritedSampleFragments(source,canvas,roster,fixed):[];
  const retainedBlockers=blockers.filter(({id})=>!sampleFragments.includes(
    typeof id==='string'?Number(/^slide:(\d+)$/u.exec(id)?.[1]):id));
  const samples=roster.objects.map(([, , ,text])=>text).filter(Boolean).join(' ');
  const expressions=[
    ...(/趋势|走势|\b(?:trend|trajectory|over time)\b/iu.test(samples)?['trend']:[]),
    ...(/阶段|里程碑|路线图|\b(?:timeline|roadmap|sequence|phase|milestone)\b/iu.test(samples)?['sequence']:[]),
    ...(roster.objects.some(([,kind])=>kind==='chart')?['chart']:[]),
    ...(roster.objects.some(([,kind])=>kind==='table')?['table']:[]),
  ];
  const role = pageRole(roster.objects,roster.source);
  const clear=pptMasterClearRegions(roster.canvas,retainedBlockers.map(item=>item.box));
  // In brand-shell mode, interior non-edge source-pictures are auto-removed on body slides; compute full-height clear box.
  const [cw, ch] = roster.canvas;
  const isEdgeAnchored = ([bx, by, bw, bh]) =>
    bx <= cw * 0.02 || by <= ch * 0.04 || bx + bw >= cw * 0.98 || by + bh >= ch * 0.97;
  const shellBlockers = role === 'cover'
    ? retainedBlockers
    : retainedBlockers.filter(item => item.type !== 'source-picture' || isEdgeAnchored(item.box));
  let brandShellClear = pptMasterClearRegions(roster.canvas, shellBlockers.map(item => item.box));
  const hasLeftArt = shellBlockers.some(item => item.box[0] <= cw * 0.05 && item.box[2] >= cw * 0.10 && item.box[3] >= ch * 0.20);
  if (previewDirectory && (role === 'agenda' || role === 'section' || (role === 'body' && (hasLeftArt || hasFullBleedPhoto))) && brandShellClear[0]) {
    const trimmed = await trimPhotoLeftEdge(path.join(previewDirectory, `page-${roster.source}.png`), brandShellClear[0], roster.canvas).catch(() => brandShellClear[0]);
    brandShellClear = [trimmed, ...brandShellClear.slice(1)];
  }
  let detectedBg = roster.background;
  const sampleBox = brandShellClear[0] ?? clear[0];
  if (previewDirectory && sampleBox) {
    const sampled = await sampleRegionBackground(path.join(previewDirectory, `page-${roster.source}.png`), sampleBox, roster.canvas).catch(() => undefined);
    if (sampled) detectedBg = sampled;
  }
  return { source:roster.source, role, expressions,
    densityGrade:classifyDensityGrade(roster.canvas,brandShellClear.length ? brandShellClear : clear),
    surfaceMode:classifySurfaceMode(detectedBg),
    ...(hasFullBleedPhoto && { hasFullBleedPhoto: true }),
    fixed:[...new Set(fixed)],brand,
    sampleFragments,
    reserve:retainedBlockers.map(({type,id,box})=>[type,id,round(clip(box,roster.canvas))]),
    clear,
    brandShellClear,
    panels:panels(roster.objects,roster.canvas).filter(([,box])=>!retainedBlockers.some(obstacle=>occupies(box,obstacle.box))),
    ...(title&&{title}), ...(unavailable&&{ artNeedsReview:true }) };
}

function fitExistingPanels(page, frames) {
  const available=frames.map(([,box])=>box).sort((a,b)=>area(a)-area(b));
  const take = heightAtWidth => {
    const fit=available.findIndex(([, ,w,h])=>heightAtWidth(w-28)<=h-24);
    if (fit<0) return false;
    const [box]=available.splice(fit,1);
    // Nested frames cannot each hold unrelated content at the same time.
    for (let i=available.length-1;i>=0;i--) if (occupies(box,available[i])) available.splice(i,1);
    return true;
  };
  const tables=[...page.series].sort((a,b)=>b.rows.length*b.columns.length-a.rows.length*a.columns.length)
    .filter(series=>take(width=>tableHeight(series,width))).length;
  const blocks=[...page.blocks].sort((a,b)=>b.text.length-a.text.length)
    .filter(item=>take(width=>textHeight(item.text,width,BODY))).length;
  return [tables,blocks];
}

function barWidths(page) {
  return page.series.flatMap(({ columns, rows },i)=>{
    if (columns.length!==2||rows.length<2||rows.length>12||
      !rows.every(([,value])=>/^\d+(?:\.\d+)?%?$/u.test(value.trim()))||
      new Set(rows.map(([,value])=>value.trim().endsWith('%'))).size>1) return [];
    // The bridge's bars can use up to 22px. Reserve enough space for the longest
    // label or value before giving the rest of the width to the bar track.
    const needed = index => Math.max(...rows.map(row=>[...row[index]].reduce((n,char)=>
      n+22*(/[^\x00-\xff]/u.test(char)?1.1:.7),0)));
    const label=needed(0), value=needed(1);
    return [[`s${i+1}`,Math.ceil(Math.max(190,label>60?label/.23:0,value>48?value/.17:0))]];
  });
}

export async function inspectPptMasterSources({directory,roster,profile,previewDirectory,signal}) {
  const sources=[];
  for (let i=0;i<roster.length;i+=4) {
    sources.push(...await Promise.all(roster.slice(i,i+4).map(page=>
      describeSource(directory,page,profile?.pages[page.source-1],profile?.canvas,signal,previewDirectory))));
  }
  return sources;
}

export async function buildPptMasterPlacement({sources:cached,mother,templateFidelity='brand-shell',...options}) {
  const sources=cached??await inspectPptMasterSources(options);
  const fit=mother.pages.map(page=>{
    const heights=new Map();
    const groups=new Map();
    for (const source of sources) {
      const options=source.clear.map((box,index)=>{
        const width=box[2];
        if (!heights.has(width)) heights.set(width,stackHeight(page,width));
        const height=heights.get(width);
        return [index+1,height,box[3]-height];
      });
      const best=options.sort((a,b)=>b[2]-a[2])[0];
      if (!best || !Number.isFinite(best[2])) continue;
      const key=best.join(':');
      if (!groups.has(key)) groups.set(key,[[],...best]);
      groups.get(key)[0].push(source.source);
    }
    const panelGroups=new Map();
    for (const source of sources) {
      const matched=fitExistingPanels(page,source.panels);
      if (!matched.some(Boolean)) continue;
      const key=matched.join(':');
      if (!panelGroups.has(key)) panelGroups.set(key,[[],...matched]);
      panelGroups.get(key)[0].push(source.source);
    }
    const bars=barWidths(page);
    const baseRoles=pptMasterPageRoles(page);
    // A dense closing/action slide (>=2 body blocks or data tables/charts) must never be crammed into a sparse "Thank You" slide.
    const denseClosing=baseRoles.includes('closing') && ((page.blocks?.length ?? 0) >= 2 || (page.series?.length ?? 0) > 0);
    const eligibleRaw=sources.filter(source=>
      baseRoles.includes(source.role) && !(denseClosing && source.role==='closing' && source.densityGrade==='sparse-accent'));
    const roles=eligibleRaw.length ? baseRoles : (denseClosing ? ['body'] : [...new Set([...baseRoles,'body'])]);
    const eligible=eligibleRaw.length ? eligibleRaw : sources.filter(source=>roles.includes(source.role));
    const rank=new Map([...groups.values()].flatMap(([ids,,remaining])=>ids.map(id=>[id,remaining])));
    const fit=new Map([...panelGroups.values()].flatMap(([ids,tables,blocks])=>ids.map(id=>[id,tables*2+blocks])));
    const preferred=page.relation==='trend' ? ['trend','chart'] :
      page.relation==='sequence' || page.relation==='timeline' ? ['sequence'] : [];
    const matches=source=>Number(preferred.some(kind=>source.expressions?.includes(kind)));
    const dense=page.series.length>0 || page.blocks.reduce((n,b)=>n+b.text.length,0)>120 ||
      page.relation==='rules' || page.relation==='comparison';
    const densityPenalty=source=>templateFidelity==='brand-shell'
      ? (source.densityGrade==='full-body' ? 0 : source.densityGrade==='split-body' ? 1 : 2)
      : (dense && source.densityGrade==='sparse-accent' ? 1 : 0);
    const candidates=[...eligible].sort((a,b)=>
      roles.indexOf(a.role)-roles.indexOf(b.role) ||
      densityPenalty(a)-densityPenalty(b) ||
      Number((rank.get(b.source)??0)>=0)-Number((rank.get(a.source)??0)>=0) ||
      matches(b)-matches(a) ||
      (fit.get(b.source)??0)-(fit.get(a.source)??0) ||
      (rank.get(b.source)??0)-(rank.get(a.source)??0) || a.source-b.source).slice(0,3).map(s=>s.source);
    return {page:page.page, roles, candidates, stack:[...groups.values()], panelFit:[...panelGroups.values()], ...(bars.length&&{bars})};
  });
  return { method:'native-foreground-capacity-v1', sources, fit, box:'[x,y,w,h]，单位 px',
    reserve:'[种类,源对象ID,保护区]。继承装饰由模板保留；所选源页的原生边带和图片优先保留。避开整块覆底，允许贴合设计的局部可读衬底。',
    panels:'[可复用底框ID,边界,底色,约每行汉字,约行数]。这是内容容器，保留框后重新填入冻结内容，样例文字和数据不用保留。',
    title:'[原题对象ID,题框,原字号px]。用作对齐和层级参考。',
    panelFit:'[容量相同的源页列表,可占独立原框的母稿矩阵数,可占独立原框的母稿说明数]。这是按阅读字号估算的原容器复用情况，允许将矩阵改排成图表或组合。',
    bars:'[母稿矩阵,建议的条形图组件最小宽度px]。按组件最大字体预留标签和数值宽度。窄栏可换成直接排指标、分组或换宽框。',
    stack:'[同容量的源页列表,净区序号,预计所需高度,剩余高度]。按标题36、正文18、表格16 px 的单列估算。按表达关系和源图选版，容量用于识别拥挤；负余量可换宽版或混排。模型仍可自由选择。' };
}
