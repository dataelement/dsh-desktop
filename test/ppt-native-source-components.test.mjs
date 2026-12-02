import { expect, it } from 'vitest';
import PptxGenJS from 'pptxgenjs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { planAutomaticNativePages } from '../packages/ppt-runtime/core/lib/native-auto-layout.js';
import { buildLockedMother } from '../packages/ppt-runtime/core/lib/native-content.js';
import { fillNativePptx, inspectNativePptx, nativeReadabilityPackage } from '../packages/ppt-runtime/core/lib/native-pptx.js';
import { describeNativePages } from '../packages/ppt-runtime/core/lib/native-selection.js';
import { inspectVisualLayoutPage } from '../packages/ppt-runtime/core/lib/native-visual-layout.js';

it('binds all fields to a source trend or removes the sample bars together on table fallback', async () => {
  const pptx=new PptxGenJS();
  pptx.layout='LAYOUT_WIDE';
  const slide=pptx.addSlide();
  const rect=(x,y,w,h,color)=>slide.addShape(pptx.ShapeType.rect,{x,y,w,h,fill:{color},line:{color}});
  const text=(value,x,y,w,h,fontSize)=>slide.addText(value,{x,y,w,h,fontSize,margin:0});
  rect(0,0,.4,7.5,'191919');
  text('Example trend',.92,1,11,0.55,34);
  text('Sample caption',.92,1.59,10,.3,15);
  slide.addShape(pptx.ShapeType.line,{x:1.4,y:5.8,w:7,h:0,line:{color:'191919'}});
  [1.4,2,2.5].forEach((h,i)=>{
    rect(1.8+i*2,5.8-h,1.25,h,'E92337');
    text(String(30+i*20),1.8+i*2,5.8-h-.34,1.25,.26,15);
    text(String(2020+i),1.8+i*2,5.94,1.25,.3,15);
  });
  const source=Buffer.from(await pptx.write({outputType:'nodebuffer'}));
  const profile=inspectNativePptx(source);
  const [raw]=profile.pages;
  const [trend]=raw.sourceComponents;
  expect(trend.kind).toBe('source-trend');
  const protectedRail=raw.obstacles.find(item=>item.bounds[0]===0).elementId.split('-o').at(-1);
  const card={version:1,source_sha256:profile.sourceSha256,pages:[
    {source_slide:1,rule:'strict-only',design_logic:'trend',rows:[]}
  ]};
  const matrix={id:'measured',columns:['年份','使用 AI','使用生成式 AI'],
    rows:[['2020','12%','—'],['2021','50%','15%'],['2022','73%','44%']]};
  const task={page:1,title:'采用率逐年增加',relation:'trend',blocks:[{id:'note',text:'保留所有数值和限定条件。'}],series:[matrix]};
  const run=lockedPage=>{
    const content=buildLockedMother(JSON.stringify({pages:[lockedPage]}),'Audit');
    const pages=planAutomaticNativePages(content,profile,describeNativePages(profile,card),new Map(),true);
    const retired=new Set(trend.members.map(item=>item.elementId));
    pages[0].replacements.push(...raw.slots.filter(slot=>slot.action==='replace-content' && !retired.has(slot.elementId))
      .map(slot=>({element_id:slot.elementId,text:''})));
    return fillNativePptx(source,{title:'Audit',pages},40,{mode:'adaptive',card});
  };
  const result=run(task), [entry]=result.audit.derivedPages;
  expect(entry.component.kind).toBe('source-trend');
  expect(entry.component.fields).toHaveLength(14);
  expect(nativeReadabilityPackage(result).pages[0].fields.map(item=>item.text))
    .toEqual(expect.arrayContaining([...matrix.columns,...matrix.rows.flat(),task.title,task.blocks[0].text]));
  const [part]=result.audit.assignments.map(assignment=>assignment.part);
  const archive=unzipSync(result.bytes);
  const xml=strFromU8(archive[part]);
  expect(xml).toContain('id="'+protectedRail+'"');
  const [output]=nativeReadabilityPackage(result).pages;
  expect(output.sourceComponents).toEqual([expect.objectContaining({disposition:'rebound',residue:[]})]);
  const brokenId=entry.sourceComponents[0].members[0].split('-o').at(-1);
  const existingId=entry.component.fields[0].outputId;
  archive[part]=strToU8(xml.replace('id="'+existingId+'"','id="'+brokenId+'"'));
  const [tampered]=nativeReadabilityPackage({...result,bytes:Buffer.from(zipSync(archive))}).pages;
  expect(inspectVisualLayoutPage(tampered,[]).issues).toContainEqual(expect.objectContaining({type:'source-component-residue'}));

  const fallback=run({...task,series:[{...matrix,rows:[['2020','未披露','—'],...matrix.rows.slice(1)]}]});
  const [fallbackPage]=fallback.audit.derivedPages;
  expect(fallbackPage.tables[0]).toMatchObject({rows:4,columns:3});
  expect(nativeReadabilityPackage(fallback).pages[0].sourceComponents)
    .toEqual([expect.objectContaining({disposition:'retired',residue:[]})]);
});
