import { expect, it } from 'vitest'
import { describeNativePages, rankNativePages } from '../packages/ppt-runtime/core/lib/native-selection.js'

it('filters fixed sample data and ranks a compatible large timeline above a small page', () => {
  const slot = (role, size) => ({role,action:'replace-content',bounds:[0,0,size,60],fontSize:12,lineHeight:15})
  const page = (slideNumber, width, protectedPictures=0) => ({
    slideNumber, role: 'content', protectedPictures, slots:[slot('title',120),slot('body',width)],
  })
  const layout = describeNativePages({pages:[page(1,250,1),page(2,24),page(3,300),page(4,250,1)]},{pages:[
    {source_slide:1,design_logic:'分季度路线图',fixed_sample_data:true},
    {source_slide:2,design_logic:'分季度路线图'},
    {source_slide:3,design_logic:'分季度路线图'},
  ]})
  expect(layout[0].blocked).toMatch(/不可替换/)
  expect(layout[3].blocked).toMatch(/尚未确认/)
  expect(rankNativePages({facts:[{id:'x',quote:'甲'.repeat(44)}],
    page_plan:[{page:1,relationship:'timeline',fact_ids:['x']}]},layout)[0].suggestedSourceSlides).toEqual([3,2])
})

it('ranks a resizable complete matrix ahead of an infeasible table and varies equally valid source pages when relations change', () => {
  const options = (id,tables=[]) => ({source_slide:id,roles:['comparison','timeline'],bodyCapacity:900,bodySlots:3,tables})
  const candidates = [
    options(1,[{rows:7,columns:4,canGrow:false}]),
    options(2,[{rows:7,columns:3,canGrow:true}]),
  ]
  const result = rankNativePages({facts:[], page_plan:[
    {page:1, relationship:'comparison', fact_ids:[], matrices:[{rows:10,columns:3}]},
    {page:2, relationship:'timeline', fact_ids:[]},
    {page:3, relationship:'timeline', fact_ids:[]},
  ]},candidates,{adaptive:true})
  expect(result.map(page=>page.suggestedSourceSlides[0])).toEqual([2,1,1])
  expect(result[0].nativeTableSources).toEqual([2])
})
