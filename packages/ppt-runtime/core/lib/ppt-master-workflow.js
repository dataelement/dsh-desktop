import { readFile } from 'node:fs/promises'
import path from 'node:path'

export const NATIVE_WORKFLOW_GUIDE = '使用 PPT Master Edit Native PPTX。先独立整理完整母稿，有 JSON 传 mother_file，也可传 mother_json。用 pptx_master_prepare 传 project:true 开启项目，按官方原生编辑流程结合源页净区分级选版，用 pptx_master_plan_native 保存源页、段落分配和 data_contract_json。plan_native 会返回选中源页的 defaultRemoveIds、primaryClearBox 和 reusablePanels，常规页优先直接传 layout 参数（支持 cover/agenda/kpi-split/cards/timeline/rules-list/closing-decision）由宿主按 design.json 自动排版，无需手写裸 SVG 坐标；特殊创意页仍可用 svg 补充。用 pptx_master_apply_native_file 的 file 和 pages_json 写入并检查项目批次文件。百分比趋势及约定的表格通过 data_objects 绑定本页母稿矩阵和版面（配合 kpi-split 时 box 可传 "auto" 自动分配），直接生成 PowerPoint 原生对象。原生表格自动按内容分列、定行高、对齐和强调关键值，配色从模板继承。单表页可在 data_objects 传 table_context:{intro:"一行导读",conclusion:"b1"}，box 覆盖导读、表格和结论的共同净区，结论引用母稿段落，由宿主排放，SVG 不重复添加。保留品牌，清理样例与旧数据（确实需要保留的模板文字用 keep_ids 显式声明），保留所有冻结事实，按页导出检查和返修。最后用 present 展示成品。'

const editId=/^(?:[A-Za-z_][\w.-]{0,100}|imported\/[\w.-]{1,100})$/u
const barKinds = new Set(['bar', 'column'])
const dataKinds = new Set(['line', 'table', ...barKinds])
const layoutKinds = new Set(['cover', 'agenda', 'kpi-split', 'cards', 'timeline', 'rules-list', 'closing-decision'])

function objectJson(value, label) {
  const data=JSON.parse(value??'{}')
  if(!data||typeof data!=='object'||Array.isArray(data)) throw new Error(label+' 必须是 JSON 对象')
  return data
}

function listJson(value, label) {
  const data=JSON.parse(value??'[]')
  if(!Array.isArray(data)) throw new Error(label+' 必须是 JSON 数组')
  return data
}

export function speakerNotes(value, count) {
  const notes=listJson(value,'演讲者备注')
  if(notes.length>count||new Set(notes.map(note=>note?.page)).size!==notes.length||
    notes.some(note=>!Number.isInteger(note?.page)||note.page<1||note.page>count||
      typeof note.text!=='string'||!note.text.trim()||note.text.length>1400||
      /[\x00-\x09\x0b-\x1f]|\*\*|__|^\s*(?:#|[-] )/mu.test(note.text))) {
    throw new Error('演讲者备注须按有效页码提供纯文本，每页最多 1400 字')
  }
  return notes.map(({page,text})=>({page,text:text.trim()}))
}

function percentTrend(page, series) {
  return page.relation==='trend' && [2,3].includes(series.columns.length) &&
    series.rows.length>=2 && series.rows.length<=12 &&
    series.rows.every(row=>row.slice(1).every(value=>/^(?:[—–-]|(?:\d+(?:\.\d+)?|\.\d+)%)$/u.test(value.trim())))
}

function categoryChart(matrix) {
  if (![2, 3].includes(matrix.columns.length) || matrix.rows.length < 2 || matrix.rows.length > 12 ||
    new Set(matrix.rows.map(row => row[0].trim())).size !== matrix.rows.length) return false
  const columns = matrix.columns.slice(1).map((_, index) =>
    matrix.rows.map(row => row[index + 1].trim()).filter(value => !/^[—–-]$/u.test(value)))
  const values = columns.flat()
  const units = matrix.columns.slice(1).map(column => /[（(]([^（）()]+)[）)]\s*$/u.exec(column)?.[1].trim())
  return columns.every(column => column.length > 0) &&
    values.every(value => /^[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,8})?%?$/u.test(value) &&
      value.endsWith('%') === values[0].endsWith('%') &&
      Math.abs(Number(value.replace(/[,%]/gu, '').replace('−', '-'))) < 1e15) &&
    (columns.length===1||values[0].endsWith('%')||Boolean(units[0]&&units.every(unit=>unit===units[0])))
}

function categoryAxis(matrix) {
  const [, first] = matrix.columns
  if (matrix.columns.length === 2) return first
  if (matrix.rows.some(row => row[1].trim().endsWith('%'))) return '%'
  return /[（(]([^（）()]+)[）)]\s*$/u.exec(first)[1].trim()
}

export function nativeDataContract(mother, value) {
  const entries=listJson(value,'原生数据对象约定')
  const pages=mother.pages
  const kinds=new Map()
  function set(page, series, kind) {
    const key=page+'.'+series
    const current=kinds.get(key)
    if(current && current.kind!==kind) throw new Error('第 '+page+' 页矩阵 '+series+' 的原生对象类型冲突')
    kinds.set(key,{page,series,kind})
  }
  for(const entry of entries) {
    const {page,series,kind}=entry??{}
    const target=pages[page-1]
    const matrix=target?.series[series-1]
    if(!Number.isInteger(page)||!Number.isInteger(series)||!matrix||!dataKinds.has(kind)) {
      throw new Error('原生数据对象必须引用有效的页码、矩阵序号及 line/bar/column/table 类型')
    }
    if(barKinds.has(kind)&&!categoryChart(matrix)) throw new Error('条形图和柱状图需要同口径可比较的冻结数据')
    set(page,series,kind)
  }
  for(const page of pages) {
    page.series.forEach((series,index)=>{
      if(percentTrend(page,series)) set(page.page,index+1,'line')
    })
  }
  return [...kinds.values()]
}

export function bindNativeData(page, inputs, required, tablePalette, sourceColors, allowAutoBox = false) {
  if(!Array.isArray(inputs)||inputs.length>page.series.length) throw new Error('原生数据对象必须逐一绑定本页矩阵')
  const bySeries=new Map()
  const tableConclusions=new Set()
  const color=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/iu.test(value)
  for(const input of inputs) {
    const {kind,series,box,inks,ink,grid,header,header_ink,background,widths,size,table_context:tableContext}=input??{}
    const matrix=page.series[series-1]
    const validBox = (allowAutoBox && box === 'auto') || (Array.isArray(box) && box.length === 4 && box.every(Number.isFinite))
    if(!Number.isInteger(series)||!matrix||bySeries.has(series)||!dataKinds.has(kind)||!validBox) {
      throw new Error('原生数据对象需要有效且唯一的矩阵序号和 box:[x,y,w,h]')
    }
    if([ink,grid,header,header_ink,background].some(value=>value!==undefined&&!color(value))) {
      throw new Error('原生对象色值使用 #RRGGBB')
    }
    const seriesCount=matrix.columns.length-1
    if(inks!==undefined && (!Array.isArray(inks)||inks.length<seriesCount||!inks.every(color))) {
      throw new Error('inks 须为 #RRGGBB 色值数组，且数量不少于本页数据系列数（'+seriesCount+'）')
    }
    const normalizedInks=inks!==undefined ? inks.slice(0,seriesCount) : undefined
    if(kind==='line' && !percentTrend({relation:'trend'},matrix)) {
      throw new Error('原生折线需要 2–12 期、最多两个百分比系列')
    }
    if(barKinds.has(kind) && !categoryChart(matrix)) {
      throw new Error('原生横条图和柱状图需要 2–12 个类目、最多两个同口径数字或百分比系列。双数字系列须在列名括号内标明相同单位')
    }
    if(kind==='table' && ((size!==undefined&&(!Number.isFinite(size)||size<10||size>26)) ||
      (widths!==undefined&&(!Array.isArray(widths)||widths.length!==matrix.columns.length||
        widths.some(width=>!Number.isFinite(width)||width<=0||width>1000))))) {
      throw new Error('原生表格字号应为 10–26，列宽与数据列逐项对应')
    }
    if(tableContext!==undefined) {
      if(kind!=='table'||!tableContext||typeof tableContext!=='object'||Array.isArray(tableContext)||
        Object.keys(tableContext).some(key=>key!=='intro'&&key!=='conclusion')) {
        throw new Error('table_context 仅用于原生表格，可传 intro 与 conclusion')
      }
      const {intro,conclusion}=tableContext
      if(intro!==undefined&&(typeof intro!=='string'||!intro.trim()||intro.length>100||/[\x00-\x1f]/u.test(intro))) {
        throw new Error('表格导读应为 100 字以内的一段文字')
      }
      if(conclusion!==undefined) {
        if(typeof conclusion!=='string'||!/^b[1-9]\d*$/u.test(conclusion)||
          !page.blocks?.[Number(conclusion.slice(1))-1]||tableConclusions.has(conclusion)) {
          throw new Error('表格结论须引用一次本页冻结段落，如 b1')
        }
        tableConclusions.add(conclusion)
      }
    }
    const id='dsh-data-'+page.page+'-'+series
    if(kind==='line'){
      bySeries.set(series,{id,kind:'nativeTrend',series:[series],box,inks:normalizedInks??['#1D688A','#172E46'].slice(0,seriesCount),
        ink,grid,labelsOptional:true,endpointLabels:true})
    } else if(barKinds.has(kind)){
      const accent=sourceColors?.header
      const tones=[accent, '#172E46'].map((tone,index)=>color(tone)?tone:['#1D688A','#172E46'][index])
      bySeries.set(series,{id,kind:'nativeCategoryChart',chartType:kind,series:[series],box,
        axisTitle:categoryAxis(matrix),
        inks:normalizedInks??tones.slice(0,seriesCount),ink,grid})
    } else {
      const columns=matrix.columns.map((_,index)=>'s'+series+'h'+(index+1))
      const rows=matrix.rows.map((row,r)=>row.map((_,c)=>'s'+series+'r'+(r+1)+'c'+(c+1)))
      bySeries.set(series,{id,object:id,kind:'table',matrix:series,box,cells:[columns,...rows],widths,size,adaptiveTable:true,
        ...(tableContext&&{tableContext}),
        header:header??'#193F57',header_ink:header_ink??'#FFFFFF',background:background??'#F4F8FA',ink:ink??'#172E46',
        ...tablePalette})
    }
  }
  for(const request of required) {
    const object=bySeries.get(request.series)
    const kind=object?.chartType??(object?.kind==='nativeTrend'?'line':object?.kind)
    if(kind!==request.kind) {
      throw new Error('第 '+page.page+' 页矩阵 s'+request.series+' 必须提交原生 '+request.kind+'，不能用普通图形替代')
    }
  }
  return [...bySeries.entries()].sort(([left],[right])=>left-right).map(([,object])=>object)
}

export function planPptMasterWorkflow(job, sources, movesText) {
  const pages=job.mother.pages
  if(!Array.isArray(sources)||sources.length!==pages.length||sources.some((source,index)=>
    !Number.isInteger(source)||!job.placement.fit[index].roles.includes(job.placement.sources[source-1]?.role)
  )) throw new Error('需为每一页选择一个职责相符的源页，页数与母稿一致')
  const moves=objectJson(movesText,'段落调配')
  const assignments=pages.map(()=>[])
  const known=new Set()
  for (const page of pages) {
    page.blocks.forEach((block,index)=>{
      const ref=page.page+'.b'+(index+1)
      known.add(ref)
      const to=Object.hasOwn(moves,ref)?moves[ref]:page.page
      if(!Number.isInteger(to)||!pages[to-1]) throw new Error('段落 '+ref+' 的目标页不存在')
      assignments[to-1].push({...block,sourceRef:ref})
    })
  }
  if(Object.keys(moves).some(key=>!known.has(key))) throw new Error('只可调整母稿段落引用，如 1.b1')
  for(const page of pages) {
    const index=page.page-1
    const role=job.placement.sources[sources[index]-1].role
    if(role==='cover'&&(assignments[index].length||page.series.length)) throw new Error('封面只放标题。请把正文段落移动到实际内容页')
  }
  return {
    sources:[...sources], moves,
    mother:{...job.mother,pages:pages.map((page,index)=>({...page,blocks:assignments[index]}))}
  }
}

function nativeProtection(job,source) {
  const {brand, fixed, sampleFragments, reserve, role}=job.placement.sources[source-1]
  const [width,height]=job.base.receipt.roster[source-1].canvas
  const artwork=reserve.filter(([type,,[x,y,w,h]])=>
    (type==='source-picture'||type==='edge-band'||type==='inherited-art') &&
    w*h < width*height*.36 &&
    ((x<=1||x+w>=width-1)&&h>=height*.38 || (y<=1||y+h>=height-1)&&w>=width*.12))
  return {role, brandRects:brand,brandKeep:fixed,sampleFragments,
    protected:[...brand,...artwork.map(([, ,box])=>box)]}
}

function inheritedTablePalette(job, source) {
  const {roster} = job.base.receipt
  const role = job.placement.sources[source - 1].role
  const table = roster.map((page, index) => ({page, source: index + 1}))
    .filter(candidate => candidate.page.tableColors)
    .sort((a, b) => {
      const rank = candidate => candidate.source === source ? 0 :
        job.placement.sources[candidate.source - 1]?.role === role ? 1 : 2
      return rank(a) - rank(b) || Math.abs(a.source - source) - Math.abs(b.source - source)
    })[0]
  const colors = table?.page.tableColors ?? roster[source - 1].pageColors
  if (!colors) return undefined
  return {...Object.fromEntries(Object.entries(colors).filter(([, value]) => value != null)),
    paletteSource: {kind: table ? 'source-table' : 'source-page', page: table?.source ?? source}}
}

function validEditIdList(value, label) {
  if (!Array.isArray(value) || value.length > 200 ||
      new Set(value).size !== value.length || value.some(id => typeof id !== 'string' || !editId.test(id))) {
    throw new Error(label + ' 须为去重后的源对象 ID 数组')
  }
  return [...value]
}

export function resolveNativePageDraft(job, input, repair) {
  const page = input.page
  const retained = job.plans?.get(page)
  const drafts = job.drafts ?? (job.drafts = new Map())
  const draft = drafts.get(page)
  const previous = repair?.exportedPlans?.get(page)
  const nextDraft = { ...(draft ?? {}) }
  let removeIds
  let inheritedRemove
  if (input.remove_ids !== undefined) {
    const provided = validEditIdList(input.remove_ids, 'remove_ids')
    if (repair && previous?.remove?.length && provided.length > 0) {
      const merged = [...new Set([...previous.remove, ...provided])]
      removeIds = merged
      if (merged.length > provided.length) {
        inheritedRemove = { page, from: 'exported', ids: previous.remove.filter(id => !provided.includes(id)) }
      }
    } else {
      removeIds = provided
    }
    nextDraft.remove = removeIds
  } else if (draft?.remove !== undefined) {
    removeIds = [...draft.remove]
    if (removeIds.length) inheritedRemove = { page, from: 'draft', ids: removeIds }
  } else if (retained?.remove !== undefined) {
    removeIds = [...retained.remove]
    if (removeIds.length) inheritedRemove = { page, from: 'accepted', ids: removeIds }
  } else if (previous?.remove !== undefined) {
    removeIds = [...previous.remove]
    if (removeIds.length) inheritedRemove = { page, from: 'exported', ids: removeIds }
  } else {
    removeIds = []
  }

  let keepIds
  if (input.keep_ids !== undefined) {
    keepIds = validEditIdList(input.keep_ids, 'keep_ids')
    nextDraft.keep = keepIds
    if (input.remove_ids === undefined && removeIds.length) {
      const keepSet = new Set(keepIds)
      removeIds = removeIds.filter(id => !keepSet.has(id))
      nextDraft.remove = removeIds
      if (inheritedRemove) {
        const filtered = inheritedRemove.ids.filter(id => !keepSet.has(id))
        inheritedRemove = filtered.length ? { ...inheritedRemove, ids: filtered } : undefined
      }
    }
  } else if (draft?.keep !== undefined) {
    keepIds = [...draft.keep]
  } else if (retained?.keep !== undefined) {
    keepIds = [...retained.keep]
  } else if (previous?.keep !== undefined) {
    keepIds = [...previous.keep]
  } else {
    keepIds = []
  }

  if (input.remove_ids !== undefined && input.keep_ids === undefined && keepIds.length) {
    const removeSet = new Set(removeIds)
    keepIds = keepIds.filter(id => !removeSet.has(id))
    nextDraft.keep = keepIds
  }

  if (input.remove_ids !== undefined || input.keep_ids !== undefined) {
    drafts.set(page, nextDraft)
  }
  return { remove_ids: removeIds, keep_ids: keepIds, inheritedRemove }
}

export function editPptMasterWorkflow(job,args) {
  const source=job.nativePlan?.sources[args.page-1]
  if(!Number.isInteger(args.page)||!source) throw new Error('请先保存原生页计划并选择其中一页')
  const {remove_ids:remove=[],keep_ids:keep=[],svg='',trends=[]}=args
  let layout=args.layout
  if(typeof layout==='string') {
    const trimmed=layout.trim()
    if(layoutKinds.has(trimmed)) layout={kind:trimmed}
    else {
      try { layout=JSON.parse(trimmed) } catch { throw new Error('layout 须为组件 JSON 对象（如 {"kind":"agenda","title":"t"}）或组件名：' + [...layoutKinds].join('/')) }
    }
  }
  if(layout!==undefined && job.templateFidelity==='strict-template') {
    throw new Error('strict-template 模式严格保留原模板版式，禁止叠加通用 layout 组件；请使用原生原位编辑或切换为 brand-shell 模式')
  }
  if(layout!==undefined && (!layout || typeof layout!=='object' || Array.isArray(layout) || !layoutKinds.has(layout.kind))) {
    throw new Error('layout 须为有效组件对象（如 {"kind":"cards","title":"t"}），支持 kind: ' + [...layoutKinds].join('/'))
  }
  const replace=objectJson(args.replace_json,'原位文字替换')
  if(Buffer.byteLength(svg)>110_000||!Array.isArray(remove)||remove.length>200||
    new Set(remove).size!==remove.length||remove.some(id=>!editId.test(id))||
    !Array.isArray(keep)||keep.length>200||
    new Set(keep).size!==keep.length||keep.some(id=>!editId.test(id))||
    Object.keys(replace).length>60||Object.entries(replace).some(([id,value])=>
      !editId.test(id)||typeof value!=='string'||!value.trim()||value.length>800||/[\x00-\x09\x0b-\x1f]/u.test(value))) {
    throw new Error('每次提交一页，使用源对象 ID 和有界 SVG 片段')
  }
  const conflicts=remove.filter(id=>keep.includes(id))
  if(conflicts.length) {
    throw new Error('移除和保留对象不得重复：' + conflicts.slice(0,10).join(', '))
  }
  const series=job.nativePlan.mother.pages[args.page-1].series
  if(!Array.isArray(trends)||new Set(trends).size!==trends.length||
    trends.some(i=>!Number.isInteger(i)||!series[i-1])) throw new Error('折线数据必须绑定本页母稿矩阵序号')
  const objects=job.project
    ? bindNativeData(job.nativePlan.mother.pages[args.page-1],args.data_objects??[],
      job.nativePlan.dataContract.filter(request=>request.page===args.page), inheritedTablePalette(job, source),
      job.base.receipt.roster[source-1].pageColors, Boolean(layout))
    : trends.map(index=>({kind:'nativeTrend',series:[index],labelsOptional:true}))
  if(job.project&&trends.length) throw new Error('项目模式用 data_objects 提交数据和布局')
  const detail=job.placement.sources[source-1]
  const clearBox=(job.templateFidelity==='brand-shell' && detail.brandShellClear?.[0]) || detail.clear?.[0]
  return {page:args.page,source,mode:'native',remove,keep,replace,svg,objects,
    ...(layout&&{layout,primaryClearBox:clearBox,surfaceMode:detail.surfaceMode,
      reusablePanels:detail.panels,designTokens:job.designTokens}),
    ...(job.project&&{projectData:true}),
    ...nativeProtection(job,source)}
}

export async function readPptMasterWorkflowPage(job, source) {
  if(!Number.isInteger(source)||!job.base.receipt.roster[source-1]) throw new Error('源页不存在')
  const svg=await readFile(path.join(job.base.dir,'roundtrip','authoring-svg-flat',
    'slide_'+String(source).padStart(2,'0')+'.svg'),'utf8')
  return {source,svg:Buffer.byteLength(svg)<=44_000?svg:undefined,
    rawSvgOmitted:Buffer.byteLength(svg)>44_000,protection:nativeProtection(job,source)}
}
