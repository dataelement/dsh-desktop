import { describe, expect, it } from 'vitest'
import { evaluateRepairPages, summarizePptMasterReview } from '../packages/ppt-runtime/core/lib/ppt-master-review.js'
import { bindNativeData, editPptMasterWorkflow, nativeDataContract, planPptMasterWorkflow, resolveNativePageDraft, speakerNotes } from '../packages/ppt-runtime/core/lib/ppt-master-workflow.js'

function job() {
  const sources=[{role:'cover', brand:[],fixed:[],reserve:[]},{role:'body',brand:[[800,0,120,100]],fixed:[8],reserve:[]},
    {role:'agenda',brand:[],fixed:[],reserve:[]}]
  return {mother:{pages:[{page:1,title:'封面',blocks:[{text:'需要放进正文的段落'}],series:[]},
    {page:2,title:'正文',blocks:[{text:'正文说明'}],series:[]}]},
  placement:{sources,fit:[{roles:['cover','body']},{roles:['body']}]},
  base:{receipt:{roster:sources.map(()=>({canvas:[960,540]}))}}}
}

describe('PPT Master native workflow',()=>{
  it('uses frozen numeric category data and preserves the source chart unit',()=>{
    const page={page:1,relation:'comparison',series:[{
      columns:['国家','新获融资企业（家）'],
      rows:[['美国','1,953'],['中国','0'],['英国','—'],['法国','-10']],
    }]}
    for(const kind of ['bar','column']){
      const contract=nativeDataContract({pages:[page]},JSON.stringify([{page:1,series:1,kind}]))
      const objects=bindNativeData(page,[{kind,series:1,box:[80,100,500,280]}],contract,undefined,{header:'#E1221A'})
      expect(objects[0]).toMatchObject({kind:'nativeCategoryChart',chartType:kind,
        axisTitle:'新获融资企业（家）',inks:['#E1221A']})
    }
    page.series[0].rows[2][1]='超过 12 家'
    expect(()=>bindNativeData(page,[{kind:'bar',series:1,box:[80,100,500,280]}],[])).toThrow('同口径')
    const mixed={page:1,series:[{columns:['地区','投资（万元）','企业数（家）'],rows:[['甲','10','2'],['乙','13','3']]}]}
    expect(()=>nativeDataContract({pages:[mixed]},'[{"page":1,"series":1,"kind":"bar"}]')).toThrow('同口径')
  })

  it('binds plain-text speaker notes to unique valid output pages',()=>{
    expect(speakerNotes(JSON.stringify([{page:2,text:'第一句。\n第二句。'}]),3))
      .toEqual([{page:2,text:'第一句。\n第二句。'}])
    expect(()=>speakerNotes('[{"page":4,"text":"页码超出"}]',3)).toThrow('有效页码')
    expect(()=>speakerNotes('[{"page":2,"text":"# 改写"}]',3)).toThrow('纯文本')
  })

  it('keeps the original mother and moves a body paragraph off the cover',()=>{
    const input=job()
    expect(()=>planPptMasterWorkflow(input,[1,2])).toThrow('封面只放标题')
    const result=planPptMasterWorkflow(input,[1,2],'{"1.b1":2}')
    expect(input.mother.pages[0].blocks).toHaveLength(1)
    expect(result.mother.pages[0].blocks).toEqual([])
    expect(result.mother.pages[1].blocks.map(item=>item.sourceRef)).toEqual(['1.b1','2.b1'])
  })

  it('rejects agenda use for the body and the invention of new block references',()=>{
    expect(()=>planPptMasterWorkflow(job(),[1,3],'{"1.b1":2}')).toThrow('职责相符')
    expect(()=>planPptMasterWorkflow(job(),[1,2],'{"1.b1":2,"1.b2":2}')).toThrow('只可调整')
  })

  it('binds edits to the saved source and injects host-owned brand protection',()=>{
    const input=job()
    input.nativePlan=planPptMasterWorkflow(input,[1,2],'{"1.b1":2}')
    const edit=editPptMasterWorkflow(input,{page:2,source:1,remove_ids:['shape-10'],svg:'<g/>'})
    expect(edit).toMatchObject({source:2,page:2,brandKeep:[8],protected:[[800,0,120,100]]})
    expect(()=>editPptMasterWorkflow(input,{page:3})).toThrow('原生页计划')
    expect(()=>editPptMasterWorkflow(input,{page:2,remove_ids:['../../other-slide']})).toThrow('源对象')
  })

  it('requires the frozen percentage series as a real chart in the project route',()=>{
    const input=job()
    input.project='/workspace/ppt-master-test'
    input.mother.pages[1].relation='trend'
    input.mother.pages[1].series=[
      {columns:['年份','覆盖率','生成式覆盖率'],rows:[['2023','40%','—'],['2024','67%','29%']]},
      {columns:['范围','说明'],rows:[['总部','试行']]},
    ]
    input.nativePlan=planPptMasterWorkflow(input,[1,2],'{"1.b1":2}')
    input.nativePlan.dataContract=nativeDataContract(input.nativePlan.mother,
      '[{"page":2,"series":2,"kind":"table"}]')
    expect(()=>editPptMasterWorkflow(input,{page:2,svg:'<g/>'})).toThrow('必须提交原生')
    const result=editPptMasterWorkflow(input,{page:2,data_objects:[
      {kind:'line',series:1,box:[30,110,530,285]},
      {kind:'table',series:2,box:[600,190,300,160],widths:[1,2]},
    ]})
    expect(result.projectData).toBe(true)
    expect(result.objects).toMatchObject([
      {kind:'nativeTrend',series:[1],endpointLabels:true},
      {kind:'table',matrix:2,cells:[['s2h1','s2h2'],['s2r1c1','s2r1c2']]},
    ])
    expect(()=>nativeDataContract(input.nativePlan.mother,
      '[{"page":2,"series":1,"kind":"table"}]')).toThrow('类型冲突')
  })

  it('inherits a native table palette across source pages and derives a palette when no table exists',()=>{
    const input=job()
    input.project='/workspace/ppt-master-test'
    input.mother.pages[1].series=[{columns:['指标'],rows:[['通过率']]}]
    input.nativePlan=planPptMasterWorkflow(input,[1,2],'{"1.b1":2}')
    input.nativePlan.dataContract=nativeDataContract(input.nativePlan.mother)
    const sourceColors={header:'#C21807', background:'#F6F5F4', ink:'#45413F'}
    const tableColors={header:'#132C44', background:'#EEECE4', ink:'#202326'}
    input.base.receipt.roster[1].pageColors=sourceColors
    const args={page:2,data_objects:[
      {kind:'table',series:1,box:[30,110,500,180],header:'#223344',background:'#DDEEFF'},
    ]}
    expect(editPptMasterWorkflow(input,args).objects[0]).toMatchObject({
      ...sourceColors,paletteSource:{kind:'source-page',page:2},
    })
    input.base.receipt.roster[2].tableColors=tableColors
    expect(editPptMasterWorkflow(input,args).objects[0]).toMatchObject({
      ...tableColors,paletteSource:{kind:'source-table',page:3},
    })
  })

  it('binds table context to a frozen conclusion and rejects missing paragraph references',()=>{
    const input=job()
    input.project='/workspace/ppt-master-test'
    input.mother.pages[1].series=[{columns:['指标','最新值'],rows:[['成本','12 元']]}]
    input.nativePlan=planPptMasterWorkflow(input,[1,2],'{"1.b1":2}')
    input.nativePlan.dataContract=nativeDataContract(input.nativePlan.mother)
    const table={kind:'table',series:1,box:[40,100,650,250],table_context:{intro:'能力与成本对照',conclusion:'b1'}}
    expect(editPptMasterWorkflow(input,{page:2,data_objects:[table]}).objects[0]).toMatchObject({
      adaptiveTable:true,tableContext:table.table_context,
    })
    table.table_context.conclusion='b99'
    expect(()=>editPptMasterWorkflow(input,{page:2,data_objects:[table]})).toThrow('本页冻结段落')
  })

  it('inherits draft and accepted remove_ids on retry and clears on explicit empty array',()=>{
    const input=job()
    input.plans=new Map()
    input.drafts=new Map()
    input.nativePlan=planPptMasterWorkflow(input,[1,2],'{"1.b1":2}')
    // First attempt with remove_ids fails preflight (not saved to plans), draft keeps remove_ids.
    const first=resolveNativePageDraft(input,{page:2,remove_ids:['shape-10','shape-11'],keep_ids:['shape-9']})
    expect(first.remove_ids).toEqual(['shape-10','shape-11'])
    expect(first.keep_ids).toEqual(['shape-9'])
    expect(first.inheritedRemove).toBeUndefined()
    // Retry omits remove_ids and keep_ids -> inherits from draft.
    const retry=resolveNativePageDraft(input,{page:2})
    expect(retry.remove_ids).toEqual(['shape-10','shape-11'])
    expect(retry.keep_ids).toEqual(['shape-9'])
    expect(retry.inheritedRemove).toEqual({page:2,from:'draft',ids:['shape-10','shape-11']})
    // Explicit empty array clears draft.
    const cleared=resolveNativePageDraft(input,{page:2,remove_ids:[]})
    expect(cleared.remove_ids).toEqual([])
    expect(resolveNativePageDraft(input,{page:2}).remove_ids).toEqual([])
    // During repair, new remove_ids merges with exported plan removals.
    const repair={exportedPlans:new Map([[2,{remove:['shape-10']}]])}
    input.drafts.delete(2)
    const repaired=resolveNativePageDraft(input,{page:2,remove_ids:['shape-12']},repair)
    expect(repaired.remove_ids).toEqual(['shape-10','shape-12'])
    expect(repaired.inheritedRemove).toEqual({page:2,from:'exported',ids:['shape-10']})
    // Overlap between remove_ids and keep_ids is rejected.
    expect(()=>editPptMasterWorkflow(input,{page:2,remove_ids:['shape-10'],keep_ids:['shape-10']})).toThrow('不得重复')
  })

  it('merges native chart contrast findings into visual review summary',()=>{
    const report={status:'checked',pages:[{page:1,fields:[]},{page:2,fields:[]}],visual:{pages:[{page:1,issues:[]},{page:2,issues:[]}]}}
    const plans=[{page:1,source:1},{page:2,source:4}]
    const summary=summarizePptMasterReview(report,plans,[{
      page:2,sourcePage:4,issues:[{object:'dsh-data-2-1',text:'原生图表轴字/标签',box:[40,120,520,260],issues:['low-contrast'],contrast:1.05,contrastRegion:[40,120,520,260]}],
    }])
    expect(summary.status).toBe('repair_suggested')
    expect(summary.pages).toHaveLength(1)
    expect(summary.pages[0].page).toBe(2)
    expect(summary.pages[0].issues[0].contrast).toBe(1.05)
  })

  it('adopts only repaired pages that strictly reduce weighted issues without introducing higher severity',()=>{
    const before=new Map([
      [2,{page:2,issues:[{issues:['low-contrast']},{issues:['low-contrast']}]}],
      [5,{page:5,issues:[{issues:['overflow']}]}],
      [6,{page:6,issues:[{issues:['low-contrast']},{issues:['low-contrast']},{issues:['low-contrast']},{issues:['low-contrast']},{issues:['low-contrast']},{issues:['low-contrast']}]}],
    ])
    const after={status:'repair_suggested',pages:[
      {page:2,issues:[{issues:['low-contrast']},{issues:['low-contrast']}]},
      {page:6,issues:[{issues:['overflow']}]},
    ]}
    const result=evaluateRepairPages(before,after,[2,5,6])
    expect(result.adopted.map(item=>item.page)).toEqual([5])
    expect(result.keptOriginal.map(item=>[item.page,item.reason])).toEqual([
      [2,'no_improvement'],
      [6,'higher_severity_introduced'],
    ])
  })

  it('slices extra inks for single-series charts and reports specific ink errors',()=>{
    const page={page:1,relation:'comparison',series:[{
      columns:['方案','成本（万元）'],rows:[['A','184'],['B','178']],
    }]}
    const contract=nativeDataContract({pages:[page]},'[{"page":1,"series":1,"kind":"bar"}]')
    const objects=bindNativeData(page,[{kind:'bar',series:1,box:[80,100,500,280],inks:['#1D688A','#172E46']}],contract)
    expect(objects[0].inks).toEqual(['#1D688A'])
    expect(()=>bindNativeData(page,[{kind:'bar',series:1,box:[80,100,500,280],inks:[]}],contract)).toThrow('inks')
  })

  it('accepts declarative layout components and auto chart box allocation',()=>{
    const input=job()
    input.project='/workspace/ppt-master-test'
    input.mother.pages[1].relation='trend'
    input.mother.pages[1].series=[{columns:['周次','准确率'],rows:[['第1周','92%'],['第2周','95%']]}]
    input.nativePlan=planPptMasterWorkflow(input,[1,2],'{"1.b1":2}')
    input.nativePlan.dataContract=nativeDataContract(input.nativePlan.mother)
    const edit=editPptMasterWorkflow(input,{
      page:2,
      layout:{kind:'kpi-split',title:'t',kpi:{value:'95%',label:'第2周准确率',note_ref:'b1'}},
      data_objects:[{kind:'line',series:1,box:'auto'}],
    })
    expect(edit.layout.kind).toBe('kpi-split')
    expect(edit.objects[0].box).toBe('auto')
    const fromString=editPptMasterWorkflow(input,{
      page:2,
      layout:JSON.stringify({kind:'agenda',title:'t',items:[{num:'01',ref:'b1'}]}),
      data_objects:[{kind:'line',series:1,box:[40,120,520,260]}],
    })
    expect(fromString.layout.kind).toBe('agenda')
    const fromBareKind=editPptMasterWorkflow(input,{
      page:2,
      layout:'agenda',
      data_objects:[{kind:'line',series:1,box:[40,120,520,260]}],
    })
    expect(fromBareKind.layout).toEqual({kind:'agenda'})
    input.templateFidelity='strict-template'
    expect(()=>editPptMasterWorkflow(input,{page:2,layout:'agenda',data_objects:[{kind:'line',series:1,box:[40,120,520,260]}]})).toThrow('strict-template')
    input.templateFidelity='brand-shell'
    expect(()=>editPptMasterWorkflow(input,{page:2,layout:{kind:'unknown'}})).toThrow('layout')
  })

})
