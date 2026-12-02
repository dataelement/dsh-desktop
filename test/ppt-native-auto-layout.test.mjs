import { expect, it } from 'vitest';
import { measureNativeReadability } from '../packages/ppt-runtime/core/lib/native-readability.js';
import { composeNativeComponent } from '../packages/ppt-runtime/core/lib/native-components.js';
import sharp from 'sharp';
import { measureOrnamentMask, ornamentOverlap } from '../packages/ppt-runtime/core/lib/native-ornament.js';
import { sampleComponentInk } from '../packages/ppt-runtime/core/lib/native-contrast.js';
import { leftArtworkContour } from '../packages/ppt-runtime/core/lib/native-art-edge.js';
import PptxGenJS from 'pptxgenjs';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { planAutomaticNativePages } from '../packages/ppt-runtime/core/lib/native-auto-layout.js';
import { buildLockedMother } from '../packages/ppt-runtime/core/lib/native-content.js';
import { describeNativePages } from '../packages/ppt-runtime/core/lib/native-selection.js';
import { inspectNativeFill, inspectNativePptx, fillNativePptx, verifyNativeSlides, nativeReadabilityPackage } from '../packages/ppt-runtime/core/lib/native-pptx.js';
import { composeDerivedPage, derivedSourceRegions } from '../packages/ppt-runtime/core/lib/native-derived-layout.js';
import { fitNativeText } from '../packages/ppt-runtime/core/lib/native-text.js';

it('keeps already fitting text unchanged, tightens line spacing before size, and bounds the reduction', () => {
  const slot = {kind:'text',role:'body',fixedFontFlow:true,direct:true,layoutConfidence:'explicit',
    bounds:[0,0,158,42],fontSize:18,lineHeight:22.5,textInsets:[0,0,0,0]};
  expect(fitNativeText(slot,'短文')).toBe(slot);
  expect(fitNativeText(slot,'这是一个需要在两行之内保留的说明')).toMatchObject({fontSize:18,lineHeight:21.38});
  const oneLine = {...slot,bounds:[0,0,158,25]};
  expect(fitNativeText(oneLine,'九个汉字需要缩字号')).toMatchObject({fontSize:16.56});
  expect(fitNativeText(oneLine,'甲'.repeat(80))).toBeUndefined();
  expect(fitNativeText({...oneLine,direct:false},'九个汉字需要缩字号')).toBeUndefined();
});

it('preflights per block, keeps admitted geometry, and exports oversized data as an exact editable table', async () => {
  const pptx = new PptxGenJS();
  pptx.defineLayout({name:'four-three',width:10,height:7.5});
  pptx.layout = 'four-three';
  const slide = pptx.addSlide();
  const add = (text,x,y,w,h,fontSize) => slide.addText(text,{x:x/72,y:y/72,w:w/72,h:h/72,fontSize,margin:0,color:'006AAD'});
  add('Source title',40,48,600,75,32);
  add('Limited sample',40,150,158,25,18);
  add('Long sample',240,150,360,42,18);
  const source = Buffer.from(await pptx.write({outputType:'nodebuffer'}));
  const profile = inspectNativePptx(source);
  const card = {version:1,source_sha256:profile.sourceSha256,pages:[{
    source_slide:1,rule:'strict-only',design_logic:'Cover with two independent body columns',rows:[]
  }]};
  const matrix = {id:'data',columns:['项目','值','范围'],rows:[['高','19.7%', '含数值说明'],['低','—','仅公开披露']]};
  const prose = [{id:'short',text:'九个汉字需要缩字号'},{id:'long',text:'这段材料说明必须逐字保留，以及它所需要的原始限定条件。'}];
  const content = buildLockedMother(JSON.stringify({pages:[
    {page:1,title:'简洁标题',relation:'headline',blocks:prose,series:[]},
    {page:2,title:'完整数据',relation:'table',blocks:[{id:'note',text:'原文保留。'}],series:[matrix]}
  ]}),'Test auto layout');
  const pages = planAutomaticNativePages(content,profile,describeNativePages(profile,card));
  for (const page of pages) {
    const ids = new Set(page.replacements.map(edit=>edit.element_id));
    page.replacements.push(...profile.pages[0].slots.filter(slot=>!ids.has(slot.elementId)).map(slot=>({element_id:slot.elementId,text:''})));
  }
  const plan = {title:'Auto layout',pages};
  const options = {mode:'adaptive',card};
  expect(pages.map(page=>page.fitting)).toEqual(['existing','derived']);
  expect(inspectNativeFill(source,plan,40,options)).toEqual([]);
  const {bytes,audit} = fillNativePptx(source,plan,40,options);
  expect(audit.typographyChanges).toEqual([
    expect.objectContaining({outputPage:1,fromFont:18,toFont:16.56,toLineHeight:21.38}),
    expect.objectContaining({outputPage:1,fromFont:18,toFont:18,toLineHeight:21.38})
  ]);
  expect(audit.layoutChanges).toEqual([]);
  expect(audit.derivedPages[0].tables).toEqual([expect.objectContaining({id:'data',rows:3,columns:3})]);
  const inspected = inspectNativePptx(bytes);
  expect(inspected.pages[0].slots.slice(1).map(slot=>slot.text)).toEqual(prose.map(block=>block.text));
  expect(inspected.pages[1].slots.filter(slot=>slot.kind==='table-cell').map(slot=>slot.text)).toEqual([matrix.columns,...matrix.rows].flat());
  const archive = unzipSync(bytes), part = audit.assignments[1].part;
  const xml = strFromU8(archive[part]);
  expect(xml).toContain('uri="http://schemas.openxmlformats.org/drawingml/2006/table"');
  archive[part] = strToU8(xml.replace('19.7%','19.1%'));
  expect(()=>verifyNativeSlides(source,zipSync(archive),audit.assignments,plan,options)).toThrow(/保护节点/);
});


it('keeps the source photograph and measured evidence in separate columns', () => {
  const canvas={width:768,height:576};
  const photo={elementId:'photo',objectType:'sp',mediaPart:'../media/architecture.jpeg',bounds:[0,0,240,576],direct:false};
  const source={role:'content',slots:[{role:'title',bounds:[280,95,310,53]}],obstacles:[photo]};
  const page={title:'可读性与完整内容',relationship:'comparison',blocks:[{text:'来源和数据单位按原文呈现。'}],
    series:[{id:'matrix',columns:['年份','观测指标','值'],rows:[['2025','业务活动参与率','18.5%']]}]};
  const layout=composeDerivedPage(page,source,canvas);
  expect(layout.region).toBe('narrow');
  expect(layout.hidden).toEqual([]);
  expect(layout.elements.every(item=>item.bounds[0]>240)).toBe(true);
  expect(layout.tables[0].x).toBeGreaterThan(240);
  expect(layout.tables[0].rows).toEqual([page.series[0].columns,...page.series[0].rows]);
});

it('only retires interior plates bound to cleared sample text, preserving live links and decoration', () => {
  const canvas={width:720,height:540};
  const sample={role:'body',action:'replace-content',text:'sample',bounds:[145,200,150,23]};
  const gradient={elementId:'sample-plate',objectType:'sp',fillKind:'gradFill',bounds:[120,173,230,88]};
  const sidebar={elementId:'stripe',objectType:'sp',fillKind:'solidFill',bounds:[0,20,19,498]};
  const link={...gradient,elementId:'linked',linked:true};
  const title={role:'title',action:'replace-content',text:'title',bounds:[125,52,250,38]};
  const brand={role:'body',action:'review-branding',text:'company',bounds:[600,505,52,17]};
  const source={role:'content',slots:[sample,title,brand],obstacles:[gradient,sidebar,link]};
  expect(derivedSourceRegions(source,canvas).hidden).toEqual(['sample-plate']);
  expect(derivedSourceRegions({...source,slots:[{...sample,action:'review-branding'},title,brand]},canvas).hidden).toEqual([]);
});


it('measures the painted slope through the full content span and leaves space to its right', async () => {
  const canvas={width:768,height:576};
  const source={role:'content',slots:[{role:'title',bounds:[410,124,225,53]}],obstacles:[
    {elementId:'photo',objectType:'sp',mediaPart:'../media/building.jpeg',bounds:[0,0,275,576],direct:false}
  ]};
  const image=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="768" height="576">
    <rect width="768" height="576" fill="white"/>
    <path d="M0 0 H260 L370 576 H0Z" fill="#146996"/>
    <rect x="430" y="60" width="80" height="20" fill="#133344"/>
  </svg>`)).png().toBuffer();
  const edge=await leftArtworkContour(image,canvas);
  expect(edge.at(-1)).toBeGreaterThan(360);
  expect(Math.max(...edge)).toBeLessThan(380);
  const page={title:'年度重点',relationship:'timeline',blocks:[
    {text:'管理建议：Q2 达到规定的验证标准后才进入规模复制。'},
    {text:'管理建议：Q4 按照组合 ROI 重排预算。'}
  ],
    series:[{id:'matrix',columns:['季度','举措'],rows:[['Q1','立项'],['Q2','验证'],['Q3','执行'],['Q4','复盘']]}]};
  const layout=composeDerivedPage(page,source,canvas,edge);
  const table=layout.tables[0];
  const end=Math.ceil((table.y+table.height)*edge.length/canvas.height);
  expect(table.x).toBeGreaterThan(Math.max(...edge.slice(0,end)));
  const notes=layout.elements.filter(item=>item.role==='body');
  expect(notes).toHaveLength(2);
  expect(notes[0].bounds[1]).toBe(notes[1].bounds[1]);
  for (const note of notes) {
    expect(note.fixedLines).toBe(true);
    expect(note.spec.bounds[2]).toBeLessThan(note.bounds[2]);
    expect(note.bounds[1]+note.bounds[3]).toBeLessThan(table.y);
  }
  expect(layout.region).toBe('narrow');
  const darkBackdrop=await sharp({create:{width:768,height:576,channels:3,background:'#185e89'}}).png().toBuffer();
  expect(await leftArtworkContour(darkBackdrop,canvas)).toBeUndefined();
});

it('reserves a line plus renderer slack between stacked native table bands', () => {
  const canvas={width:768,height:576};
  const source={role:'content',slots:[
    {role:'title',action:'replace-content',text:'title',bounds:[155,125,436,37]},
    {role:'body',action:'replace-content',text:'sample',bounds:[155,181,436,27]}
  ],obstacles:[{elementId:'plate',objectType:'sp',fillKind:'gradFill',bounds:[125,100,515,375]}]};
  const page={title:'治理',relationship:'comparison',blocks:[{text:'按原文记录治理口径。'}],
    series:[
      {id:'cases',columns:['指标','2025 年'],rows:[['事故','362 起，约 +55%']]},
      {id:'status',columns:['指标','本期'],rows:[['覆盖','44%']]},
      {id:'causes',columns:['落地障碍','提及比例'],rows:[['知识缺口','59%']]}
    ]};
  const layout=composeDerivedPage(page,source,canvas);
  expect(layout.region).toBe('feature');
  const [top,left,right]=layout.tables;
  expect(left.y).toBe(right.y);
  expect(left.y-top.y-top.height).toBeGreaterThan(top.spacing+15);
  expect(right.widths[1]).toBeGreaterThan(4*right.fontSize+16);
});


it('repeats a regular template bar group and keeps every locked field attached to its row', () => {
  const canvas={width:768,height:576};
  const bounds=y=>[78,y,394,73];
  const obstacles=Array.from({length:4},(_,i)=>({
    elementId:'bar-'+i,objectType:'sp',direct:true,mediaPart:'../media/bar.png',bounds:bounds(159+i*92)
  }));
  const slots=obstacles.map(object=>{
    const [,y]=object.bounds;
    return {role:'body',action:'replace-content',bounds:[176,y+14,248,24]};
  });
  const source={obstacles,slots};
  const rows=Array.from({length:6},(_,i)=>['模块 '+i,'切入点 '+i,'衡量 '+i]);
  const page={title:'经营体系',relationship:'parallel',blocks:[],
    series:[{id:'matrix',columns:['模块','优先切入点','核心衡量'],rows}]};
  const layout=composeNativeComponent(page,source,canvas);
  expect(layout.kind).toBe('bars');
  expect(layout.moves.map(move=>move.clone)).toEqual([false,false,false,false,true,true]);
  expect(layout.moves[4].source).toBe('bar-0');
  expect(layout.texts.slice(4).map(field=>field.value)).toEqual(rows.flat());
  expect(layout.texts.at(-1).key).toBe('matrix-r6-c2');
  expect(composeNativeComponent(page,{...source,obstacles:obstacles.slice(0,-1)},canvas)).toBeUndefined();
  const oversized={...page,series:[{...page.series[0],rows:[...rows.slice(0,5),['模块','切入点','过长'.repeat(100)]]}]};
  expect(composeNativeComponent(oversized,source,canvas)).toBeUndefined();
});


it('selects ink against actual glyph areas on light, dark, and mixed backgrounds', async () => {
  const canvas={width:40,height:32};
  const square=(x,y,w,h,color)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`;
  const paint=source=>sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="32">${source}</svg>`)).png().toBuffer();
  const artwork=square(0,0,40,32,'#FFFFFF')+square(20,0,20,32,'#182740');
  const glyphs=[square(3,3,4,5,'#FF00FF'),square(23,3,4,5,'#FF00FF'),square(16,15,8,4,'#FF00FF')].join('');
  const [background,marker]=await Promise.all([paint(artwork),paint(artwork+glyphs)]);
  const result=await sampleComponentInk(background,marker,canvas,[
    {key:'light',bounds:[0,0,20,12],preferred:'FFFFFF'},
    {key:'brand',bounds:[0,0,20,12],preferred:'73ABB9'},
    {key:'dark',bounds:[20,0,20,12],preferred:'FFFFFF'},
    {key:'mixed',bounds:[0,12,40,12],preferred:'FFFFFF'}
  ]);
  expect(result.light).toMatchObject({color:'061A27',before:1});
  expect(result.light.after).toBeGreaterThanOrEqual(4.5);
  const [red,green,blue]=result.brand.color.match(/../gu).map(value=>parseInt(value,16));
  expect(red).toBeLessThan(green);
  expect(green).toBeLessThan(blue);
  expect(result.brand.after).toBeGreaterThanOrEqual(4.5);
  expect(result.dark.color).toBe('FFFFFF');
  expect(result.dark.before).toBe(result.dark.after);
  expect(result.mixed.backing).toEqual([13,13,14,8]);
  expect(result.mixed.after).toBeGreaterThanOrEqual(4.5);
});


it('checks rendered foreground, overflow and blocked glyphs with independent marker images', async () => {
  const canvas={width:44,height:32};
  const fields=[{id:'first',marker:'800080',bounds:[1,2,12,13]},
    {id:'second',marker:'880080',bounds:[22,6,18,14]}];
  const square=(x,y,w,h,color)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`;
  const paint=source=>sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="44" height="32">${source}</svg>`)).png().toBuffer();
  const blank=square(0,0,44,32,'#FFFFFF');
  const marks=square(3,5,7,5,'#800080')+square(28,9,7,6,'#880080');
  const revealed=square(17,4,4,5,'#800080');
  const foreground=square(28,9,7,6,'#161626');
  const result=await measureNativeReadability(canvas,fields,await Promise.all([
    paint(blank+foreground),paint(blank),paint(blank+marks),paint(blank+marks+revealed)
  ]),{locateContrast:true});
  expect(result[0]).toMatchObject({before:1,overflow:true,occlusion:true});
  expect(result[0].lowContrastBounds).toEqual([3,5,7,5]);
  expect(result[0].choice.after).toBeGreaterThanOrEqual(4.5);
  expect(result[1].choice).toBeUndefined();
  expect(result[1].occlusion).toBe(false);
});

it('gives PPT Master localized evidence for only the affected output pages', async () => {
  const {summarizePptMasterReview}=await import('../packages/ppt-runtime/core/lib/ppt-master-review.js');
  const report={status:'checked',pages:[
    {page:1,fields:[{id:'s1-o2',text:'已通过',bounds:[0,0,45,30]}]},
    {page:2,fields:[{id:'s2-o3',text:'口径说明',bounds:[30,60,300,45],lowContrastBounds:[36,63,120,18]},
      {id:'s2-o4',text:'单像素疑点',bounds:[0,0,300,45]}]},
  ],visual:{pages:[
    {page:1,issues:[]},
    {page:2,issues:[
      {type:'low-contrast',id:'s2-o3',contrast:1.4},
      {type:'occlusion-suspect',id:'s2-o3'},
      {type:'low-contrast',id:'s2-o4',contrast:1.1},
    ]},
  ]}};
  expect(summarizePptMasterReview(report,[{source:1},{source:8}])).toEqual({
    status:'repair_suggested',checkedPages:2,pages:[{page:2,sourcePage:8,issues:[{
      object:'s2-o3',text:'口径说明',box:[40,80,400,60],issues:['low-contrast','occlusion-suspect'],
      contrast:1.4,contrastRegion:[48,84,160,24],
    }]}],
  });
  expect(summarizePptMasterReview({status:'unavailable',detail:'render unavailable'},[]))
    .toEqual({status:'unavailable',detail:'render unavailable'});
});

it('can change ordinary filled text ink without changing wording, layout or unselected artwork', async () => {
  const pptx=new PptxGenJS();
  const slide=pptx.addSlide();
  slide.addText('Template headline',{x:1,y:1,w:7,h:1,fontSize:28,margin:0,color:'DDDDDD'});
  slide.addShape('rect',{x:0,y:2,w:2,h:2,fill:{color:'336633'}});
  const original=Buffer.from(await pptx.write({outputType:'nodebuffer'}));
  const slot=inspectNativePptx(original).pages[0].slots[0];
  const result=fillNativePptx(original,{title:'Test',pages:[{source_slide:1,replacements:[{element_id:slot.elementId,text:'Approved update'}]}]});
  const text=nativeReadabilityPackage(result);
  try {
    const [field]=text.pages[0].fields;
    expect(field.text).toBe('Approved update');
    const zipBefore=unzipSync(result.bytes);
    const packed=unzipSync(text.paint('final',new Map([[1,new Map([[field.id,{color:'142C38'}]])]])));
    const part=text.pages[0].part;
    expect(strFromU8(packed[part])).toContain('142C38');
    expect(strFromU8(packed[part])).toContain('336633');
    expect(strFromU8(packed[part])).toContain('Approved update');
    for (const key of Object.keys(packed).filter(key=>key!==part)) expect(packed[key]).toEqual(zipBefore[key]);
  } finally { text.close(); }
});


it('moves a native table out of rendered source ornament pixels without changing its cells', async () => {
  const canvas={width:768,height:576};
  const png=svg=>sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="768" height="576">
    <rect width="768" height="576" fill="white"/>${svg}</svg>`)).png().toBuffer();
  const artwork=await png('<path d="M0 120L160 485 0 485Z" fill="#14729A"/><circle cx="645" cy="458" r="38" fill="#3580AB"/>');
  const mask=await measureOrnamentMask(artwork,await png(''));
  const source={role:'content',slots:[{role:'title',bounds:[70,110,485,56]}],obstacles:[]};
  const rows=Array.from({length:5},(_,i)=>[`指标 ${i}`,`业务量 ${i}`,`考核 ${i}`]);
  const page={title:'看板',relationship:'table',blocks:[{text:'模拟业务数据。'}],
    series:[{id:'matrix',columns:['周期','目标','方法'],rows}]};
  const baseline=composeDerivedPage(page,source,canvas);
  const box=table=>[table.x,table.y,table.width,table.height];
  expect(ornamentOverlap(mask,canvas,box(baseline.tables[0]),12)).toBe(true);
  const revised=composeDerivedPage(page,source,canvas,undefined,mask);
  expect(revised.ornamentStatus).toBe('clear');
  expect(ornamentOverlap(mask,canvas,box(revised.tables[0]),12)).toBe(false);
  expect(revised.tables[0].rows).toEqual([page.series[0].columns,...rows]);
  expect(revised.elements[0].bounds).toEqual(baseline.elements[0].bounds);
});

it('keeps recognized numeric measures on one line and checks authored splits from rendered fields', async () => {
  const {nativeTextLines}=await import('../packages/ppt-runtime/core/lib/native-text.js');
  const {inspectVisualLayoutPage,inspectVisualLayoutDeck}=await import('../packages/ppt-runtime/core/lib/native-visual-layout.js');
  const style={bounds:[15,20,79,80],fontSize:16,lineHeight:20,textInsets:[0,0,0,0]};
  expect(nativeTextLines(style,'使用组织有 16 家').flat().some(line=>line.includes('16 家'))).toBe(true);
  const page={page:1,sourcePage:4,layout:'cards',componentBounds:[[0,20,20,20],[27,20,20,20],[60,20,20,20]],
    fields:[{id:'body',text:'数据 16 家',explicitLines:['数据 16 ','家'],style}]};
  const fields=[{id:'body',role:'title',after:8,detected:[15,22,45,32],bounds:[15,20,50,50],lineCount:2},
    {id:'note',role:'footer',detected:[15,49,50,10]}];
  const result=inspectVisualLayoutPage(page,fields);
  expect(result.issues.map(issue=>issue.type)).toEqual(['footer-collision','measurement-line-break','component-gap']);
  const other={...result,page:2,titleAnchor:[15,28],issues:[]};
  expect(inspectVisualLayoutDeck([result,other])[1].issues[0]).toMatchObject({type:'title-alignment',compareWithPage:1});
});

it('derives source-aligned capacity, distinguishes table cells, and excludes protected footers from the safe region', async () => {
  const {describeNativeCapacity}=await import('../packages/ppt-runtime/core/lib/native-capacity.js');
  const slot={kind:'text',text:'事实',bounds:[40,40,300,40],fontSize:20,lineHeight:24,textInsets:[0,0,0,0],
    fixedFontFlow:true,direct:true,layoutConfidence:'explicit'};
  const source={slots:[{...slot,elementId:'title',role:'title',action:'replace-content'},
    {...slot,elementId:'body',role:'body',action:'replace-content'},
    {...slot,elementId:'cell',kind:'table-cell',role:'body',action:'replace-content'},
    {...slot,elementId:'footer',bounds:[30,480,400,20],action:'review-branding'}],
  tables:[{id:'table',rows:2,columns:3,resizable:true,canGrow:true}]};
  const capacity=describeNativeCapacity(source,{width:720,height:540});
  expect(capacity.title).toMatchObject({id:'title',hanChars:14,lines:1,adjustment:'bounded-typography'});
  expect(capacity.body.map(entry=>entry.id)).toEqual(['body']);
  expect(capacity.data[0]).toMatchObject({rows:2,columns:3});
  expect(capacity.safeContentRegion[1]+capacity.safeContentRegion[3]).toBe(470);
});
