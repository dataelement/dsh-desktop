import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { buildDesignTokens, buildPptMasterPlacement, classifyDensityGrade, classifySurfaceMode, pptMasterClearRegions, pptMasterPageRoles } from '../packages/ppt-runtime/core/lib/ppt-master-placement.js';

it('keeps agenda and closing pages out of a dense body-page shortlist', async () => {
  const page={page:2,title:'采用率上行，Agent 仍在早期',relation:'trend',blocks:[],series:[]};
  const source=(source,role,expressions=[])=>({source,role,expressions,clear:[[0,0,900,600]],panels:[]});
  const {fit}=await buildPptMasterPlacement({mother:{pages:[page]},sources:[
    source(1,'agenda'),source(2,'body'),source(3,'closing'),source(4,'body',['trend']),
  ]});
  expect(fit[0].candidates).toEqual([4,2]);
  expect(pptMasterPageRoles({...page,title:'目录'})).toEqual(['agenda']);
  expect(pptMasterPageRoles({...page,title:'总结与下一步'})).toEqual(['body']);
  expect(pptMasterPageRoles({...page,role:'section'})).toEqual(['section']);
});

it('keeps every proposed region clear of a clipped source picture and an interior decoration', () => {
  const regions=pptMasterClearRegions([1000,600],[[560,-22,490,640],[206,210,145,180]]);
  expect(regions.length).toBeGreaterThan(1);
  for (const [x,y,w,h] of regions) {
    expect(x+w).toBeLessThanOrEqual(552);
    expect(x+w<=198 || x>=359 || y+h<=202 || y>=398).toBe(true);
  }
  expect(pptMasterClearRegions([1000,600],[[0,0,1000,600]])).toEqual([]);
});

it('separates template art from reusable panels and measures the frozen page at several capacities', async () => {
  const directory=await mkdtemp(path.join(os.tmpdir(),'ppt-master-placement-'));
  try {
    const flat=path.join(directory,'authoring-svg-flat');
    await mkdir(flat);
    await writeFile(path.join(flat,'slide_01.svg'),`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="600">
      <rect data-pptx-asset-role="decoration" data-pptx-source-ref="master:5" x="630" y="0" width="370" height="600" fill="#22445F"/>
    </svg>`);
    await writeFile(path.join(flat,'slide_02.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="600"/>');
    const objects=[
      [2,'shape',[0,0,1000,16],null,'#FFD400'],
      [3,'shape',[64,100,380,355],null,'#FFFFFF'],
      [4,'text',[100,132,240,100],'样例内容','#141414'],
    ];
    const rows=Array.from({length:10},(_,i)=>[`第${i+1}个月回款周期`,'10 天','保留这个限定词']);
    const mother={pages:[{page:1,title:'季度经营目标与实际进展',blocks:[{text:'前两个月按月进行复核与总结'}],
      series:[{columns:['经营指标','实际进度','说明'],rows},
        {columns:['指标','比例'],rows:[['服务交付延迟','24%'],['沟通','12%']]}]}]};
    const result=await buildPptMasterPlacement({directory,roster:[
      {source:1,canvas:[1000,600],objects},{source:2,canvas:[1000,600],objects},
    ],mother,signal:new AbortController().signal});
    expect(result.sources[0].reserve.map(art=>art.slice(0,2))).toEqual([['inherited-art','master:5'],['edge-band',2]]);
    expect(result.sources[0].panels[0][0]).toBe(3);
    const [[x,,w]]=result.sources[0].clear;
    expect(x+w).toBeLessThan(630);
    expect(result.fit[0].stack.flatMap(item=>item[0])).toEqual([1,2]);
    expect(result.fit[0].bars).toEqual([['s2',632]]);
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
});

it('grades source clear zones, classifies light/dark surfaces, and synthesizes design tokens', async () => {
  expect(classifyDensityGrade([960,540],[[50,50,860,440]])).toBe('full-body');
  expect(classifyDensityGrade([960,540],[[400,60,500,340]])).toBe('split-body');
  expect(classifyDensityGrade([960,540],[[540,60,360,300]])).toBe('sparse-accent');
  expect(classifySurfaceMode('#002C43')).toBe('dark');
  expect(classifySurfaceMode('#F6F4EE')).toBe('light');

  const tokens=buildDesignTokens([
    {source:1,canvas:[960,540],background:'#F6F4EE',pageColors:{header:'#C21807',ink:'#202326'}},
    {source:2,canvas:[960,540],background:'#002C43',pageColors:{header:'#38BDF8',ink:'#F8FAFC'}},
  ],[{source:1,role:'body',title:[1,[50,40,700,60],34]}]);
  expect(tokens.schema).toBe('dsh.ppt-design-tokens.v1');
  expect(tokens.brandAccent).toBe('#C21807');
  expect(tokens.typography.title.size).toBeGreaterThanOrEqual(22);
  expect(tokens.typography.body.size).toBeGreaterThanOrEqual(12);
  expect(tokens.surfaces.dark.accent).toBe('#38BDF8');

  const densePage={page:6,title:'技术恢复与业务恢复分别确认',relation:'rules',
    blocks:[{text:'证据边界：14:40 没有快照，暂不推断该时点积压。退出条件：积压归零且门店看板时间戳同步后才能解除延迟提示，值班继续跟进并记录门店与交易复核。'}],series:[]};
  const {fit}=await buildPptMasterPlacement({mother:{pages:[densePage]},sources:[
    {source:3,role:'body',densityGrade:'sparse-accent',expressions:[],clear:[[540,60,360,300]],panels:[]},
    {source:5,role:'body',densityGrade:'full-body',expressions:[],clear:[[60,60,840,420]],panels:[]},
  ]});
  expect(fit[0].candidates[0]).toBe(5);
});
