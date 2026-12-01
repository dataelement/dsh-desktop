/** Infer only unambiguous zero-baseline bar series. Everything else stays protected. */
export function nativeNumber(text) {
  const match = /^\s*([+−-]?\d[\d,]*(?:\.\d+)?)\s*(%|％|倍|亿|万|家|起|分)?\s*$/u.exec(text);
  return match ? { value: Number(match[1].replaceAll(',', '').replace('−', '-')), unit: match[2] ?? '' } : undefined;
}
const cy = b => b[1] + b[3] / 2;
export function inspectDataGraphics(page, canvas) {
  const rectangles = (page.obstacles ?? []).filter(o => o.primitive === 'rect' && !o.hasText && o.direct && !o.transformed && o.bounds[3] > 2 && o.bounds[3] <= 32 && o.bounds[2] > o.bounds[3] * 1.2);
  const groups = [];
  for (const bar of rectangles) {
    let group = groups.find(g => Math.abs(g[0].bounds[0] - bar.bounds[0]) <= 1 && Math.abs(g[0].bounds[3] - bar.bounds[3]) <= 1);
    if (!group) groups.push(group = []);
    group.push(bar);
  }
  const series = [];
  for (const bars of groups) {
    if (bars.length < 3 || bars.length > 12) continue;
    bars.sort((a, b) => a.bounds[1] - b.bounds[1]);
    if (bars.some((b, i) => i && b.bounds[1] < bars[i - 1].bounds[1] + bars[i - 1].bounds[3])) continue;
    const right = Math.max(...bars.map(b => b.bounds[0] + b.bounds[2]));
    const rows = bars.map(bar => {
      const values = page.slots.filter(s => s.kind === 'text' && s.action === 'replace-content' && s.bounds && Math.abs(cy(s.bounds) - cy(bar.bounds)) <= 5 && s.bounds[0] >= right - 1 && s.bounds[0] < right + Math.min(240,canvas.width*.25) && nativeNumber(s.text)?.value > 0).sort((a, b) => a.bounds[0] - b.bounds[0]);
      const label = page.slots.filter(s => s.kind === 'text' && s.bounds && Math.abs(cy(s.bounds) - cy(bar.bounds)) <= 5 && s.bounds[0] + s.bounds[2] <= bar.bounds[0] + 1).sort((a, b) => b.bounds[0] - a.bounds[0])[0];
      return values[0] && label ? { graphic: bar.elementId, valueSlot: values[0].elementId, labelSlot: label.elementId, bounds: bar.bounds, original: nativeNumber(values[0].text) } : undefined;
    });
    if (rows.some(r => !r) || new Set(rows.map(r => r.valueSlot)).size !== rows.length || new Set(rows.map(r => r.original.unit)).size !== 1) continue;
    const scale = rows[0].bounds[2] / rows[0].original.value;
    if (rows.some(r => Math.abs(r.bounds[2] - r.original.value * scale) > Math.max(1, r.bounds[2] * .025))) continue;
    series.push({ id: `bars-${series.length + 1}`, rule: 'bar-series-v1', capacity: rows.length, maxWidth: right - bars[0].bounds[0], sourceScale:scale, rows });
  }
  // Infer the original plot boundary from aligned value columns, not the longest observed bar.
  // A short series may intentionally use only part of the same common-scale plotting region.
  if(series.length) {
    const gap=Math.max(4,Math.min(...series.map(g=>Math.min(...g.rows.map(r=>page.slots.find(s=>s.elementId===r.valueSlot).bounds[0]))-righter(g.rows))));
    for(const group of series) {
      let capacity=Math.min(...group.rows.map(r=>page.slots.find(s=>s.elementId===r.valueSlot).bounds[0]-r.bounds[0]-gap));
      for(const r of group.rows) for(const obstacle of page.obstacles??[]) {
        const b=obstacle.bounds;
        if(group.rows.some(row=>[row.graphic,row.valueSlot,row.labelSlot].includes(obstacle.elementId))||!b||b[3]<=0)continue;
        if(b[0]>=r.bounds[0]+r.bounds[2]+.5&&b[1]<r.bounds[1]+r.bounds[3]&&b[1]+b[3]>r.bounds[1])capacity=Math.min(capacity,b[0]-r.bounds[0]-2);
      }
      group.maxWidth=Math.max(group.maxWidth,capacity);
    }
  }
  const axis = page.slots.filter(s => s.kind === 'text' && s.bounds && nativeNumber(s.text) && /^\s*[−+-]?\d+(?:\.\d+)?\s*$/u.test(s.text));
  const numericAxis = axis.some(a => axis.filter(b => Math.abs(a.bounds[0] - b.bounds[0]) < 2 && b.bounds[1] !== a.bounds[1]).length >= 2);
  const bands = (page.obstacles ?? []).filter(o => o.primitive === 'rect' && !o.hasText && o.bounds[3] >= 18 && o.bounds[3] <= 90 && o.bounds[2] > o.bounds[3] * 2);
  const frozenBand = bands.some(a => bands.some(b => a !== b && Math.abs(a.bounds[1] - b.bounds[1]) < 1 && Math.abs(a.bounds[0] + a.bounds[2] - b.bounds[0]) < 2 && [a,b].every(box => page.slots.some(s => s.bounds && /\d+(?:\.\d+)?%/u.test(s.text) && s.bounds[0] >= box.bounds[0] - 1 && s.bounds[0] < box.bounds[0] + box.bounds[2] && cy(s.bounds) >= box.bounds[1] && cy(s.bounds) <= box.bounds[1] + box.bounds[3]))));
  const sequenceGroups=[];
  for(const line of (page.obstacles??[]).filter(o=>o.primitive==='line'&&o.bounds[3]<=2&&o.bounds[2]>canvas.width*.4)) {
    const nodes=(page.obstacles??[]).filter(o=>!o.hasText&&o.direct&&['rect','ellipse'].includes(o.primitive)&&o.bounds[2]>=10&&o.bounds[3]>=10&&Math.abs(cy(o.bounds)-cy(line.bounds))<=2&&o.bounds[0]>=line.bounds[0]-o.bounds[2]&&o.bounds[0]+o.bounds[2]<=line.bounds[0]+line.bounds[2]+o.bounds[2]&&o.bounds[2]/o.bounds[3]>=.7&&o.bounds[2]/o.bounds[3]<=1.5).sort((a,b)=>a.bounds[0]-b.bounds[0]);
    if(nodes.length<3||nodes.length>10)continue;
    const labels=nodes.map(n=>page.slots.filter(s=>s.kind==='text'&&s.bounds&&s.bounds[1]>=n.bounds[1]+n.bounds[3]&&s.bounds[1]<=n.bounds[1]+n.bounds[3]+45&&n.bounds[0]+n.bounds[2]/2>=s.bounds[0]&&n.bounds[0]+n.bounds[2]/2<=s.bounds[0]+s.bounds[2]).sort((a,b)=>a.bounds[1]-b.bounds[1])[0]?.elementId);
    if(labels.every(Boolean)&&new Set(labels).size===labels.length)sequenceGroups.push({rule:'sequence-labels-v1',labelSlots:labels,note:'连接节点表达阶段/流程，不将不同量纲的独立统计数据串成一条流程。'});
  }
  return { series, sequenceGroups, blocked: page.protectedCharts > 0 ? '原生图表数据尚未开放，请选其他有已验证数据能力的源页' : numericAxis && !series.length ? '含未绑定数轴/定量图形，不能用新文字冒充更新图表' : frozenBand ? '含固定比例条而无数据绑定，请选其他源页' : undefined };
}

/** Geometry comes from values and the immutable source region, never model coordinates. */
export function planDataGraphics(page, replacements, mode, bindings) {
  const graphics = page.dataGraphics;
  if (graphics?.blocked) throw new Error(graphics.blocked);
  const edits = new Map(replacements.map(e => [e.element_id, e.text]));
  if (bindings !== undefined) validateDataBindings(page, replacements, bindings);
  const bindingById = new Map((bindings ?? []).map(b => [b.series_id,b]));
  for(const sequence of graphics?.sequenceGroups??[]) {
    const labels=sequence.labelSlots.map(id=>edits.get(id)??''),families=new Set();let measured=0;
    for(const text of labels) {let metric=false;if(/\d\s*[%％]/u.test(text)){families.add('ratio');metric=true;}if(/\d(?:\.\d+)?\s*(?:亿美元|万元|美元|元)/u.test(text)){families.add('money');metric=true;}if(metric)measured++;}
    if(measured>=3&&families.size>1)throw new Error('连接流程节点混入不同量纲的独立统计指标，请改用表格/并列指标页，或将节点写成真实阶段并注明建议');
  }
  const patches = [], measured=[];
  for (const group of graphics?.series ?? []) {
    const values = group.rows.map(r => nativeNumber(edits.get(r.valueSlot) ?? ''));
    if (values.some(v => !v || v.value < 0) || new Set(values.map(v => v?.unit)).size !== 1) throw new Error(`${group.id}: 数据条必须完整填写同单位非负数值，不能把旧柱形改成定性文字`);
    const binding = bindingById.get(group.id);
    if (binding) {
      if (values.some(v => v.unit && v.unit !== binding.unit)) throw new Error(`${group.id}: 数值后缀与声明单位不一致`);
      for (const value of values) value.unit = binding.unit;
    }
    const changed = group.rows.some((r, i) => values[i].value !== r.original.value || values[i].unit !== r.original.unit || edits.get(r.labelSlot) !== page.slots.find(s => s.elementId === r.labelSlot).text);
    if (mode !== 'adaptive' && changed) throw new Error('严格模式不更改数据图形；请选择受控适配或无数据图形的源页');
    measured.push({group,values,changed});
  }
  for(const item of measured) {
    const unit=item.values[0].unit;
    const peers=unit?measured.filter(p=>p.values[0].unit===unit&&p.group.rows[0].original.unit===item.group.rows[0].original.unit&&Math.abs(p.group.sourceScale-item.group.sourceScale)<=item.group.sourceScale*.025):[item];
    if(!peers.some(p=>p.changed))continue;
    const maximum=Math.max(...peers.flatMap(p=>p.values.map(v=>v.value))),width=Math.min(...peers.map(p=>p.group.maxWidth));
    const scaleGroup=peers.length>1?'common-scale:'+unit:item.group.id;
    item.group.rows.forEach((r,i)=>patches.push({elementId:r.graphic,valueSlot:r.valueSlot,labelSlot:r.labelSlot,value:item.values[i].value,unit,before:r.bounds,bounds:[r.bounds[0],r.bounds[1],maximum?width*item.values[i].value/maximum:0,r.bounds[3]],rule:'bar-series-v1',scaleGroup,plotWidth:width}));
  }
  return patches;
}
function righter(rows){return Math.max(...rows.map(r=>r.bounds[0]+r.bounds[2]));}

/** Group units live in each task plan; source-card descriptions cannot override them. */
export function validateDataBindings(page, replacements, bindings) {
  const groups = page.dataGraphics?.series ?? [], edits = new Map(replacements.map(e=>[e.element_id,e.text]));
  if (!Array.isArray(bindings) || bindings.length !== groups.length || new Set(bindings.map(b=>b.series_id)).size !== bindings.length) throw new Error('每组数据条必须有独立data_bindings，声明组单位与实际单位文字槽');
  for (const b of bindings) {
    const group = groups.find(g=>g.id===b.series_id), slot=page.slots.find(s=>s.elementId===b.unit_element_id);
    if (!group || typeof b.unit!=='string' || !b.unit.trim() || b.unit.length>30 || !slot || slot.action!=='replace-content' || group.rows.some(r=>r.valueSlot===b.unit_element_id || r.labelSlot===b.unit_element_id) || !edits.get(b.unit_element_id)?.normalize('NFKC').includes(b.unit.normalize('NFKC'))) throw new Error('数据条单位须绑定实际已填写的组标题/说明槽，不能仅在选版理由声明');
  }
}
