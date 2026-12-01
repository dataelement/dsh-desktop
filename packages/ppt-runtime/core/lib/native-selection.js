const relationships = {
  headline: /封面|开场|headline|cover|大标题|主结论/iu,
  comparison: /对比|对照|比较|对比图|并列|comparison/iu,
  trend: /趋势|年份|折线|年度序列|trend/iu,
  process: /步骤|阶梯|流程|工作流|递进|process/iu,
  parallel: /并列|模块|卡片|分栏|要点|parallel/iu,
  table: /表格|表头|矩阵|单元格|\d[ 行列]|table/iu,
  timeline: /时间轴|时间带|季度|路线|里程碑|timeline|甘特/iu,
  conclusion: /收束|收尾|决策|结尾|行动|conclusion/iu,
};

export function describeNativePages(profile, card) {
  return profile.pages.map(source => {
    const entry = card.pages.find(page => page.source_slide === source.slideNumber);
    const available = source.slots.filter(slot => slot.action === 'replace-content');
    const title = available.find(slot => slot.role === 'title');
    const body = available.filter(slot => slot !== title && slot.kind!=='table-cell');
    const capacity = entry?.capacity?.body.map(slot=>slot.hanChars) ?? body.map(slot => {
      const [,, width, height] = slot.bounds;
      const [left, top, right, bottom] = slot.textInsets ?? [0,0,0,0];
      const lines = Math.floor((height - top - bottom + .5) / slot.lineHeight);
      return Math.max(0, Math.floor((width - left - right) / slot.fontSize) * lines);
    });
    const hasProtectedData = source.slots.some(slot => slot.action !== 'replace-content' &&
      slot.action !== 'review-branding' && /\d[\d.,]*\s*[%％]/u.test(slot.text));
    const blocked = source.dataGraphics?.blocked ||
      (entry?.fixed_sample_data || hasProtectedData ? '含不可替换的样例数据' : null) ||
      (source.protectedPictures && entry?.fixed_sample_data !== false ? '图片内容尚未确认，需在模板卡区分品牌图片和固定样例数据' : null) ||
      (source.protectedCharts ? '含未开放修改的数据图表' : null) ||
      (!title ? '缺少可写标题' : null);
    const affirmative = (entry?.design_logic ?? '').split(/[。；;.!?]/u)
      .filter(sentence => !/不适|不能|不宜/u.test(sentence)).join(' ');
    const roles = entry?.layout_roles ? [...entry.layout_roles] : Object.entries(relationships).filter(([, pattern]) => pattern.test(affirmative)).map(([name]) => name);
    if (source.role === 'cover' && !roles.includes('headline')) roles.push('headline');
    if (source.role === 'table' && !roles.includes('table')) roles.push('table');
    if (source.dataGraphics?.series?.length && !roles.includes('comparison')) roles.push('comparison');
    return { source_slide:source.slideNumber, roles, capacityVerified:Boolean(entry?.capacity), bodySlots:body.length, bodyCapacity:capacity.reduce((a,b)=>a+b,0),
      largestSlot:Math.max(0,...capacity), tables:source.tables ?? [], adaptive:entry?.rule==='text-rows-v1', hasDataSeries:Boolean(source.dataGraphics?.series?.length),
      ...(blocked ? {blocked} : {}) };
  });
}

export function rankNativePages(content, sourcePages, { adaptive = false, limit = 4 } = {}) {
  const facts = new Map(content.facts.map(fact => [fact.id, fact]))
  const assigned = new Map()
  let previous
  return content.page_plan.map(page => {
    const demand = page.bodyCharacters ?? page.fact_ids.reduce((sum, id) => sum + facts.get(id).quote.replace(/\s/gu, '').length, 0)
    const choices = sourcePages.filter(source => !source.blocked && (source.bodySlots || !demand))
      .map(source => {
        const role = source.roles.includes(page.relationship)
        const wide = source.roles.includes('table') && ['comparison', 'parallel', 'trend'].includes(page.relationship)
        const fits = !demand || source.bodyCapacity >= demand
        const wrongData = source.hasDataSeries && !['comparison', 'trend'].includes(page.relationship)
        const matrices = page.matrices ?? []
        const tables = [...(source.tables ?? [])]
        let nativeMatrices = 0
        // Allocate smallest compatible native tables first to avoid counting a single grid twice.
        for (const matrix of [...matrices].sort((a,b) => b.columns-a.columns || b.rows-a.rows)) {
          const matching = tables.map((table,index)=>({ table,index })).filter(({ table })=>
            table.columns>=matrix.columns && (table.rows>=matrix.rows || (adaptive&&table.canGrow)))
            .sort((a,b)=>a.table.columns-b.table.columns || a.table.rows-b.table.rows)
          if (matching.length) {
            tables.splice(matching[0].index,1)
            nativeMatrices++
          }
        }
        const usedFor = assigned.get(source.source_slide)
        const repeat = previous?.id === source.source_slide && previous.relationship !== page.relationship ? 24 : 0
        const reused = usedFor && !usedFor.has(page.relationship) ? 12 : 0
        const score = (role ? 60 : wide ? 30 : 0) + (fits ? 40 : 0) - (wrongData ? 65 : 0) +
          Math.min(10,source.bodySlots) + (source.adaptive ? 4 : 0) +
          nativeMatrices*70 - (fits ? repeat+reused : 0)
        return { source, score, nativeMatrices, fits }
      }).sort((a,b) => b.score-a.score || a.source.source_slide-b.source.source_slide)
    if (choices.length) {
      const id = choices[0].source.source_slide
      const related = assigned.get(id) ?? new Set()
      related.add(page.relationship)
      assigned.set(id, related)
      previous = { id, relationship: page.relationship }
    }
    return { page:page.page, relationship:page.relationship, estimatedDemand:demand,
      suggestedSourceSlides:choices.slice(0,limit).map(value => value.source.source_slide),
      ...(page.matrices?.length ? { matrixRequirements:page.matrices,
        nativeTableSources:choices.filter(choice=>choice.nativeMatrices===page.matrices.length).map(choice=>choice.source.source_slide) } : {}) }
  })
}
