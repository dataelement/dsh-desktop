import { expect,it } from 'vitest';
import { pptMasterTableFailures } from '../packages/ppt-runtime/core/lib/ppt-master-tools.js';
import { inspectPptMasterRepair } from '../packages/ppt-runtime/core/lib/ppt-master-repair.js';

it('resolves an upstream table detail to its output page, physical cell and frozen reference',()=>{
  const mother={pages:[{series:[{columns:['项目','较早值'],rows:[['价格','2022-11：20 美元/百万 token']]}]}]};
  const plans=[{page:1,objects:[{kind:'text'},
    {kind:'table',cells:[['s1h1','s1h2'],['s1r1c1','s1r1c2']]}]}];
  const report="  dsh_page_001.svg: matrix-1-2: Native PPTX table fallback text is missing from metadata columns/rows and will disappear with --native-charts-and-tables: '2022-11：20 美元/百万 token'";
  expect(pptMasterTableFailures(report,plans,mother)).toEqual([expect.objectContaining({
    page:1,object:2,row:2,column:2,field:'s1r1c2',type:'table-export',
  })]);
  expect(pptMasterTableFailures('dsh_page_001.svg: matrix-1-2: border topology not projected',plans,mother))
    .toEqual([{page:1,object:2,type:'table-export',issue:'border topology not projected'}]);
});

it('preserves the trend and its data series through automatic visual repair',async()=>{
  const trend={kind:'trend',series:[1],box:[0,0,500,270]};
  const page={page:2,source:3,objects:[trend]};
  const check=objects=>inspectPptMasterRepair('',{...page,objects},page,[1280,720]);
  expect((await check([{kind:'table',cells:[['s1h1']]}])).issues)
    .toEqual([expect.objectContaining({type:'trend-repair-kind',page:2,object:1,series:[1]})]);
  expect((await check([{...trend,series:[2]}])).issues).toHaveLength(1);
  expect((await check([{...trend,labelLayout:'spaced'}])).issues).toEqual([]);
});
