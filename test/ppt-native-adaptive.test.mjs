import { beforeAll, expect, it } from 'vitest';
import PptxGenJS from 'pptxgenjs';
import { unzipSync,zipSync,strFromU8,strToU8 } from 'fflate';
import { inspectNativePptx,fillNativePptx,verifyNativeSlides } from '../packages/ppt-runtime/core/lib/native-pptx.js';
import { validateTemplateCard } from '../packages/ppt-runtime/core/lib/native-layout.js';
let bytes,profile,card,plan;
beforeAll(async()=>{
  const p=new PptxGenJS(); p.defineLayout({name:'test',width:10,height:5.625});p.layout='test';
  const slide=p.addSlide();
  const add=(text,x,y,w,h,size)=>slide.addText(text,{x:x/72,y:y/72,w:w/72,h:h/72,fontSize:size,fontFace:'Arial',margin:0,breakLine:false});
  add('Sample report',40,30,640,20,12); add('Three priorities',40,110,600,65,42);
  for(let i=0;i<3;i++) { add('Metric',40+i*220,225,180,44,32); add('Source body\nSecond sample paragraph',40+i*220,280,180,75,14); }
  bytes=Buffer.from(await p.write({outputType:'nodebuffer'})); profile=inspectNativePptx(bytes);
  const slots=profile.pages[0].slots, title=slots[1], metrics=[slots[2],slots[4],slots[6]], bodies=[slots[3],slots[5],slots[7]];
  card={version:1,source_sha256:profile.sourceSha256,pages:[{source_slide:1,rule:'text-rows-v1',design_logic:'One headline, then three aligned parallel metrics and explanations.',rows:[[title.elementId],metrics.map(s=>s.elementId),bodies.map(s=>s.elementId)]}]};
  plan={title:'Controlled fill',pages:[{source_slide:1,rationale:'Three parallel priorities',replacements:slots.map(s=>({element_id:s.elementId,text:s===title?'三个重点':bodies.includes(s)?'甲'.repeat(75):metrics.includes(s)?'目标':'模拟项目'}))}]};
});
it('keeps strict protection and refuses dense content without dropping it',()=>{
  expect(()=>fillNativePptx(bytes,plan,40,{mode:'strict'})).toThrow(/容量不足/);
  expect(inspectNativePptx(bytes).sourceSha256).toBe(profile.sourceSha256);
});
it('keeps already fitting pages byte-for-byte equivalent between modes',()=>{
  const short=structuredClone(plan);for(const e of short.pages[0].replacements) e.text='短文';
  const strict=fillNativePptx(bytes,short,40,{mode:'strict'}), adaptive=fillNativePptx(bytes,short,40,{mode:'adaptive',card});
  expect(adaptive.audit.layoutChanges).toEqual([]);expect(adaptive.bytes).toEqual(strict.bytes);
});
it('uses code-owned vertical geometry and preserves all exact content',()=>{
  const result=fillNativePptx(bytes,plan,40,{mode:'adaptive',card});
  expect(result.audit.layoutChanges).toHaveLength(7);
  expect(result.audit.changes.filter(c=>c.after==='甲'.repeat(75))).toHaveLength(3);
  const output=inspectNativePptx(result.bytes);
  for(const patch of result.audit.layoutChanges) { expect(patch.bounds[0]).toBe(patch.before[0]);expect(patch.bounds[2]).toBe(patch.before[2]); }
  expect(output.pages[0].slots.map(s=>s.fontSize)).toEqual(profile.pages[0].slots.map(s=>s.fontSize));
  expect(verifyNativeSlides(bytes,result.bytes,result.audit.assignments,plan,{mode:'adaptive',card})).toBe(true);
});
it('rejects wrong source hashes, reordered rows and made-up permissions',()=>{
  expect(()=>validateTemplateCard(profile,{...card,source_sha256:'0'.repeat(64)})).toThrow();
  const bad=structuredClone(card);bad.pages[0].rows.reverse();expect(()=>validateTemplateCard(profile,bad)).toThrow(/从上到下/);
  bad.pages[0].rows[0][0]='s1-o999';expect(()=>validateTemplateCard(profile,bad)).toThrow(/不存在/);
});
it('separates auto-height text from font shrinking and freezes height only during adaptation',()=>{
  const parts=unzipSync(bytes),part='ppt/slides/slide1.xml';
  parts[part]=strToU8(strFromU8(parts[part]).replaceAll('</a:bodyPr>','<a:spAutoFit/></a:bodyPr>'));
  const source=zipSync(parts),p=inspectNativePptx(source),c={...card,source_sha256:p.sourceSha256};
  expect(p.pages[0].slots.every(s=>s.action==='replace-content')).toBe(true);
  const result=fillNativePptx(source,plan,40,{mode:'adaptive',card:c});
  const xml=strFromU8(unzipSync(result.bytes)[result.audit.assignments[0].part]);
  expect((xml.match(/<a:noAutofit/g)??[]).length).toBe(7);
  expect(verifyNativeSlides(source,result.bytes,result.audit.assignments,plan,{mode:'adaptive',card:c})).toBe(true);
});
it('refuses to move a header across its original separator',()=>{
  const p=structuredClone(profile);p.pages[0].obstacles.push({elementId:'s1-fixed-line',bounds:[40,80,640,0]});
  const c=structuredClone(card);c.pages[0].rows.unshift([p.pages[0].slots[0].elementId]);
  expect(()=>validateTemplateCard(p,c)).toThrow(/页眉/);
});
it('refuses overflow beyond the original content region and incomplete slot plans',()=>{
  const huge=structuredClone(plan); huge.pages[0].replacements[3].text='甲'.repeat(1000);
  expect(()=>fillNativePptx(bytes,huge,40,{mode:'adaptive',card})).toThrow(/容量不足/);
  const missing=structuredClone(plan);missing.pages[0].replacements.shift();
  expect(()=>fillNativePptx(bytes,missing,40,{mode:'adaptive',card})).toThrow(/未填写/);
});
it('detects post-fill asset/style/geometry changes even in adaptive mode',()=>{
  const result=fillNativePptx(bytes,plan,40,{mode:'adaptive',card}), parts=unzipSync(result.bytes), part=result.audit.assignments[0].part;
  const xml=strFromU8(parts[part]);parts[part]=strToU8(xml.replace('sz="4200"','sz="1000"'));
  expect(()=>verifyNativeSlides(bytes,zipSync(parts),result.audit.assignments,plan,{mode:'adaptive',card})).toThrow(/保护节点/);
  parts[part]=strToU8(xml.replace(/甲+/u,match=>match.slice(1)));
  expect(()=>verifyNativeSlides(bytes,zipSync(parts),result.audit.assignments,plan,{mode:'adaptive',card})).toThrow(/原文不完整/);
});
it('does not silently enable adaptive mode on pages absent from the card',()=>{
  const other=structuredClone(card);other.pages[0].source_slide=2;
  expect(()=>fillNativePptx(bytes,plan,40,{mode:'adaptive',card:other})).toThrow(/模板卡/);
});

it('resizes a reusable native table per output page while preserving locked cells and source bytes', async () => {
  const { readFile } = await import('node:fs/promises');
  const { bindLockedPage } = await import('../packages/ppt-runtime/core/lib/native-content.js');
  const original = await readFile(new URL('../packages/ppt-runtime/core/native-templates/nordic-operating-report.pptx', import.meta.url));
  const input = inspectNativePptx(original);
  const source = input.pages.find(page => page.tables.some(table => table.canGrow));
  const table = source.tables.find(table => table.canGrow);
  const card = {version:1,source_sha256:input.sourceSha256,pages:[{
    source_slide:source.slideNumber,design_logic:'Table with stable row styles',rule:'strict-only',rows:[]
  }]};
  const pages = [9, 3].map(count => {
    const mother = {title:'验证可编辑矩阵',blocks:[],series:[{
      id:'series',columns:['期','指标甲','指标乙'],rows:Array.from({length:count},(_,i)=>[`${i+1}`,'20%','—'])
    }]};
    const plan = bindLockedPage(mother,source,{
      source_slide:source.slideNumber,replacements:[],fact_bindings:[],data_bindings:[],
      locked_bindings:{title:source.slots.find(slot=>slot.role==='title').elementId,blocks:[],matrices:[{id:'series',table_id:table.id}]}
    },'adaptive');
    const ids = new Set(plan.replacements.map(edit=>edit.element_id));
    for(const slot of source.slots) if(slot.action==='replace-content'&&!ids.has(slot.elementId))
      plan.replacements.push({element_id:slot.elementId,text:''});
    return plan;
  });
  const plan = {title:'Locked matrix',pages};
  const output=fillNativePptx(original,plan,40,{mode:'adaptive',card});
  expect(output.audit.tableChanges.map(change=>[change.toRows,change.toColumns])).toEqual([[10,3],[4,3]]);
  expect(inspectNativePptx(output.bytes).pages.map(page=>page.slots.filter(slot=>slot.kind==='table-cell').length)).toEqual([30,12]);
  expect(output.audit.changes.find(change=>change.elementId===table.id+'-r9-c2')?.after).toBe('—');
  expect(output.audit.panelChanges.filter(change=>change.outputPage===2)).toHaveLength(1);
  expect(inspectNativePptx(original).sourceSha256).toBe(input.sourceSha256);
  const rejects=structuredClone(plan);rejects.pages[0].table_layouts[0].rows=3;
  expect(()=>fillNativePptx(original,rejects,40,{mode:'adaptive',card})).toThrow(/删除已有内容/);
  expect(()=>fillNativePptx(original,plan,40,{mode:'strict'})).toThrow(/受控模式/);
});
