import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { assessComponentInk, colorLuminance } from './native-contrast.js';
import { nativeHash, nativeReadabilityPackage } from './native-pptx.js';
import { inspectVisualLayoutPage, inspectVisualLayoutDeck } from './native-visual-layout.js';
import { renderOfficeTemplatePreview } from './office-template-preview.js';

const RGB = 3;
const key = (data,index) => (data[index]<<16)|(data[index+1]<<8)|data[index+2];
const hex = color=>color.toString(16).padStart(6,'0').toUpperCase();
const contrast = (a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
const luminance = color=>colorLuminance(hex(color));
const decode = buffer=>sharp(buffer).flatten({background:'#FFFFFF'}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
const increment = (hist,value)=>hist.set(value,(hist.get(value)??0)+1);

export async function measureNativeReadability(canvas,fields,images,{ locateContrast = false } = {}) {
  const [original,background,marker,isolated]=await Promise.all(images.map(decode));
  const {width,height}=original.info;
  if ([original,background,marker,isolated].some(({info})=>info.width!==width || info.height!==height || info.channels!==RGB))
    throw new Error('演示文稿可读性检查页图尺寸不一致');
  const stats=fields.map(field=>({field,count:0,visible:0,measured:0,colors:new Map(),pairs:new Map(),minX:width,minY:height,maxX:-1,maxY:-1,rows:new Map()}));
  const markers=new Map(stats.map(record=>[parseInt(record.field.marker,16),record]));
  const luminances=new Map();
  const sampledLuminance=color=>{
    if (!luminances.has(color)) luminances.set(color,luminance(color));
    return luminances.get(color);
  };
  for (let iy=0;iy<height;iy++) for (let ix=0;ix<width;ix++) {
    const at=(iy*width+ix)*RGB;
    const base=key(background.data,at), active=key(marker.data,at), clean=key(isolated.data,at);
    const isolatedField=markers.get(clean);
    if (isolatedField && clean!==base) {
      isolatedField.count++;
      increment(isolatedField.rows,iy);
      isolatedField.minX=Math.min(isolatedField.minX,ix);
      isolatedField.minY=Math.min(isolatedField.minY,iy);
      isolatedField.maxX=Math.max(isolatedField.maxX,ix);
      isolatedField.maxY=Math.max(isolatedField.maxY,iy);
      // White and colored substrates rasterize glyph edges slightly differently.
      // A one-pixel match tolerates this without treating missing strokes as visible.
      let visible=active===clean;
      if (!visible) for (let dy=-1;dy<=1 && !visible;dy++) {
        if (iy+dy<0 || iy+dy>=height) continue;
        for (let dx=-1;dx<=1 && !visible;dx++) {
          if (ix+dx<0 || ix+dx>=width) continue;
          const neighbor=((iy+dy)*width+ix+dx)*RGB;
          visible=key(marker.data,neighbor)===clean && key(background.data,neighbor)!==clean;
        }
      }
      if (visible) isolatedField.visible++;
    }
    const record=markers.get(active);
    if (!record || active===base || active!==clean) continue;
    const ink=key(original.data,at);
    record.measured++;
    increment(record.colors,ink);
    let backgrounds=record.pairs.get(ink);
    if (!backgrounds) {
      backgrounds=new Set();
      record.pairs.set(ink,backgrounds);
    }
    backgrounds.add(base);
    if (locateContrast && contrast(sampledLuminance(ink),sampledLuminance(base))<4.5) {
      let low=record.lowContrast;
      if (!low) record.lowContrast=low={count:0,minX:ix,minY:iy,maxX:ix,maxY:iy};
      low.count++;
      low.minX=Math.min(low.minX,ix);
      low.minY=Math.min(low.minY,iy);
      low.maxX=Math.max(low.maxX,ix);
      low.maxY=Math.max(low.maxY,iy);
    }
  }
  const canvasBounds=({minX,minY,maxX,maxY})=>[minX*canvas.width/width,minY*canvas.height/height,
    (maxX-minX+1)*canvas.width/width,(maxY-minY+1)*canvas.height/height];
  return stats.map(({field,count,visible,measured,colors,pairs,minX,minY,maxX,maxY,rows,lowContrast})=>{
    const [x,y,w,h]=field.bounds;
    const detected=count ? canvasBounds({minX,minY,maxX,maxY}) : null;
    const boundsRisk=Boolean(detected && !field.transformed &&
      (detected[0]<x-3 || detected[1]<y-3 || detected[0]+detected[2]>x+w+3 || detected[1]+detected[3]>y+h+3));
    const colorsByFrequency=[...colors].sort((a,b)=>b[1]-a[1]);
    // Solid center pixels dominate uniform authored fills. Multicolor fields stay intact if judgment is ambiguous.
    const dominant=colorsByFrequency[0];
    const single=dominant && dominant[1]>=measured*.80;
    const meaningful=single ? [dominant] : colorsByFrequency.filter(([,qty])=>qty>=Math.max(6,measured*.06));
    let minimum=Infinity;
    for (const [ink] of meaningful) {
      const foreground=luminance(ink);
      for (const base of pairs.get(ink)) minimum=Math.min(minimum,contrast(foreground,luminance(base)));
    }
    const before=Number.isFinite(minimum)?Number(minimum.toFixed(3)):null;
    const coverage=count ? Math.min(1,visible/count) : null;
    const previous=dominant ? hex(dominant[0]) : null;
    const choice=field.role!=='footer' && single && before!==null && before<4.5
      ? assessComponentInk(previous,Array.from(pairs.get(dominant[0]),luminance),field.bounds) : null;
    const inkRows=[...rows].filter(([,pixels])=>pixels>=2).map(([y])=>y);
    const font=field.style?.fontSize??14;
    const lineCount=detected?.[3]>=font*1.25
      ? inkRows.filter((y,i)=>i===0 || y-inkRows[i-1]>Math.max(3,Math.round(height/canvas.height*font*.40))).length
      : Number(inkRows.length>0);
    return {id:field.id,role:field.role,lineCount,cell:field.cell,previous,before,after:choice?.after??before,
      ...(locateContrast && {text:field.text?.slice(0,56)}),
      ...(lowContrast?.count>=8 && {lowContrastBounds:canvasBounds(lowContrast)}),
      ...(choice && {choice}), glyphs:visible, sampledGlyphs:measured, isolatedGlyphs:count, coverage,
      occlusion:count>=15 && count-visible>=12 && coverage<.95,
      overflow:boundsRisk && !field.cell, tableGeometryRisk:boundsRisk && field.cell,
      capacityRisk:field.estimated, unsupportedGeometry:field.transformed, detected, bounds:field.bounds};
  });
}

export async function checkNativeReadability(result,stage,maxPages,signal,options={}) {
  let deck;
  const probes=path.join(stage,'readability-probes');
  const report={status:'checked',threshold:4.5,pages:[],visual:{status:'checked',pages:[]}};
  try {
    deck=nativeReadabilityPackage(result,options);
    if (!deck.pages.some(page=>page.fields.length)) {
      report.pages=deck.pages.map(page=>({page:page.page,fields:[]}));
      report.visual.pages=deck.pages.map(page=>inspectVisualLayoutPage(page,[]));
      return {result,report};
    }
    await mkdir(probes,{mode:0o700});
    const render = async(name,bytes)=>{
      const dir=path.join(probes,name);
      await mkdir(dir,{mode:0o700});
      if (options.renderProbe) return options.renderProbe(dir,bytes,signal);
      await renderOfficeTemplatePreview({...deck.canvas,pages:deck.pages},dir,1600,maxPages,undefined,signal,bytes);
      return path.join(dir,'preview','pages');
    };
    const folders=[options.originalImagesDir ?? await render('original',result.bytes)];
    for (const [name,bytes] of [
      ['background',()=>deck.paint('background')],
      ['marker',()=>deck.paint('marker')],['isolated',()=>deck.paint('isolated')]
    ]) folders.push(await render(name,bytes()));
    const changes=new Map();
    for (const page of deck.pages) {
      signal?.throwIfAborted();
      const fields=page.fields.length ? await measureNativeReadability(deck.canvas,page.fields,
        await Promise.all(folders.map(folder=>readFile(path.join(folder,`page-${page.page}.png`),{signal}))),options) : [];
      if (options.readOnly) for (const field of fields) field.after=field.before;
      report.pages.push({page:page.page,fields});
      report.visual.pages.push(inspectVisualLayoutPage(page,fields));
      const edits=new Map(fields.filter(field=>field.choice && (field.choice.color!==field.previous || field.choice.backing)).map(field=>[field.id,field.choice]));
      if (!options.readOnly && edits.size) changes.set(page.page,edits);
    }
    report.visual.pages=inspectVisualLayoutDeck(report.visual.pages);
    if (!changes.size) return {result,report};
    const bytes=deck.paint('final',changes);
    return {result:{bytes,audit:{...result.audit,preReadabilitySha256:result.audit.outputSha256,outputSha256:nativeHash(bytes)}},report};
  } catch (error) {
    signal?.throwIfAborted();
    return {result,report:{status:'unavailable',detail:error.message,pages:[]}};
  } finally {
    deck?.close();
    await rm(probes,{recursive:true,force:true});
  }
}
