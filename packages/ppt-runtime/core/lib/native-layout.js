import { nativeTextExtent } from './native-text.js';
/** Native layout permission boundary. The model selects verified regions; code owns geometry. */
const finiteBox = b => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[2] > 0 && b[3] > 0;
const bottom = b => b[1] + b[3];
const intersects = (a,b) => a[0] < b[0]+Math.max(1,b[2])-.5 && a[0]+a[2] > b[0]+.5 && a[1] < b[1]+Math.max(1,b[3])-.5 && bottom(a) > b[1]+.5;
const overlap = (a,b) => [Math.max(a[0],b[0]),Math.max(a[1],b[1]),Math.min(a[0]+a[2],b[0]+Math.max(1,b[2])),Math.min(bottom(a),b[1]+Math.max(1,b[3]))];
const union = boxes => { const x=Math.min(...boxes.map(b=>b[0])), y=Math.min(...boxes.map(b=>b[1])); return [x,y,Math.max(...boxes.map(b=>b[0]+b[2]))-x,Math.max(...boxes.map(bottom))-y]; };

/** Conservative visible text estimate using original size, insets and explicit line spacing. */
export function textExtent(slot, text) {
  return nativeTextExtent(slot,text);
}

/** Model descriptions never grant new objects, coordinates or protected-asset permissions. */
export function validateTemplateCard(profile, input) {
  if (!input || input.version !== 1 || input.source_sha256 !== profile.sourceSha256 || !Array.isArray(input.pages) || !input.pages.length || input.pages.length > profile.slideCount) throw new Error('模板卡版本、原稿哈希或页集合无效');
  const seen=new Set();
  const pages=input.pages.map(originalPage => {
    let page=originalPage;
    if(page.candidate_id) {
      const candidate=profile.pages[page.source_slide-1]?.regions?.find(c=>c.id===page.candidate_id);
      if(!candidate) throw new Error('请选择inspect实际返回的合法区域候选');
      page={...page,rule:'text-rows-v1',rows:candidate.rows};
    }
    const source=profile.pages[page.source_slide-1];
    if (!source || seen.has(page.source_slide) || typeof page.design_logic !== 'string' || !page.design_logic.trim() || page.design_logic.length>3000 || !['text-rows-v1','strict-only'].includes(page.rule) || !Array.isArray(page.rows)) throw new Error('模板卡需包含不重复源页、设计说明与有效规则');
    seen.add(page.source_slide);
    if(page.rule==='strict-only') {
      if(page.rows.length) throw new Error('strict-only页不授予行组适配权限');
      return {source_slide:page.source_slide,design_logic:page.design_logic,rule:page.rule,rows:[]};
    }
    if(page.rows.length<2 || page.rows.length>6) throw new Error('模板卡需包含2–6个原有文本行组');
    const used=new Set(), rows=page.rows.map(row => {
      if (!Array.isArray(row) || !row.length || row.length>6) throw new Error('文本行组数量无效');
      const slots=row.map(id=>{
        const s=source.slots.find(s=>s.elementId===id);
        if (!s) throw new Error(`${id}: 原稿中不存在该文字槽`);
        if (used.has(id)) throw new Error(`${id}: 行组中重复使用同一源对象`);
        if (s.kind!=='text' || s.action!=='replace-content' || !s.direct || !s.fixedFontFlow || s.layoutConfidence !== 'explicit' || s.transformed || !finiteBox(s.bounds)) throw new Error(`${id}: 原稿状态${s.action}，不支持此对象的受控适配；不能授权保护、组合、旋转、缩字或未知字号对象`);
        used.add(id); return s;
      });
      if (Math.max(...slots.map(s=>s.bounds[1]))-Math.min(...slots.map(s=>s.bounds[1]))>2) throw new Error('模型行组与原稿纵向对齐不符');
      for (let i=1;i<slots.length;i++) if (slots[i].bounds[0]<slots[i-1].bounds[0]+slots[i-1].bounds[2]-1) throw new Error('行组须沿原稿从左到右且不重叠');
      return slots;
    });
    const boxes=rows.map(r=>union(r.map(s=>s.bounds)));
    for(let i=1;i<boxes.length;i++) if(boxes[i][1]<bottom(boxes[i-1])-.5) throw new Error('行组须沿原稿从上到下且不重叠');
    for(let i=1;i<boxes.length;i++) for(const object of source.obstacles ?? []) {
      const b=object.bounds;
      if(used.has(object.elementId) || !Array.isArray(b)) continue;
      if(b[3]<=2 && b[3]>=0 && b[1]>bottom(boxes[i-1])+.5 && b[1]<boxes[i][1]-.5 && b[2]>=Math.min(boxes[i-1][2],boxes[i][2])*.8) throw new Error(`行组跨越固定分隔线${object.elementId}；请将分隔线外的页眉/页脚排除于适配行组，保留正文标题及正文行组`);
    }
    const area=union(boxes);
    if(area[0]<0 || area[1]<0 || area[0]+area[2]>profile.canvas.width+.5 || bottom(area)>profile.canvas.height+.5) throw new Error('原稿内容区域越界');
    return { source_slide:page.source_slide, design_logic:page.design_logic, rule:page.rule, rows:page.rows, area };
  });
  return { version:1, source_sha256:input.source_sha256, pages };
}

/** Bounded geometry discovery; returned candidates have already passed the permission validator. */
export function discoverTemplateRegions(profile) {
  return profile.pages.map(page=>{
    const slots=page.slots.filter(s=>s.kind==='text'&&s.action==='replace-content'&&s.direct&&s.fixedFontFlow&&s.layoutConfidence==='explicit'&&!s.transformed&&finiteBox(s.bounds)).sort((a,b)=>a.bounds[1]-b.bounds[1]||a.bounds[0]-b.bounds[0]);
    const rows=[];
    for(const s of slots) { let row=rows.find(r=>Math.abs(r[0].bounds[1]-s.bounds[1])<=2); if(!row) rows.push(row=[]); row.push(s); }
    const ordered=rows.map(r=>r.sort((a,b)=>a.bounds[0]-b.bounds[0])).filter(r=>r.length<=6);
    const candidates=[];
    for(let start=0;start<ordered.length&&candidates.length<12;start++) for(let count=2;count<=6&&start+count<=ordered.length&&candidates.length<12;count++) {
      const groups=ordered.slice(start,start+count).map(r=>r.map(s=>s.elementId));
      try { const card=validateTemplateCard(profile,{version:1,source_sha256:profile.sourceSha256,pages:[{source_slide:page.slideNumber,design_logic:'Geometry candidate; model must explain semantic use.',rule:'text-rows-v1',rows:groups}]});
        candidates.push({id:`s${page.slideNumber}-region-${candidates.length+1}`,rows:groups,area:card.pages[0].area});
      } catch { /* Non-candidates retain strict protection; no mutation or model retries. */ }
    }
    return candidates;
  });
}

/** Rebalance vertical whitespace inside the original union; preserve x, width, fonts and assets. */
export function planAdaptiveLayout(page, replacements, card) {
  if (!card || card.rule==='strict-only') return []; // Unsupported pages retain strict protection.
  const byId=new Map(replacements.map(e=>[e.element_id,e]));
  const rows=card.rows.map(ids=>ids.map(id=>page.slots.find(s=>s.elementId===id)));
  // Controlled adaptation is a capacity remedy; fitting pages retain the original design exactly.
  if(rows.flat().every(s=>typeof byId.get(s.elementId)?.text==='string' && textExtent(s,byId.get(s.elementId).text).height<=s.bounds[3]+.5)) return [];
  const gap=Math.max(12,Math.min(24,Math.min(...rows.flat().map(s=>s.fontSize))*.65));
  const heights=rows.map(row=>Math.max(...row.map(s=>{
    const edit=byId.get(s.elementId);
    if (!edit || typeof edit.text!=='string') throw new Error('适配行组须填写全部槽');
    return Math.max(s.fontSize*1.12,textExtent(s,edit.text).height);
  })));
  const needed=heights.reduce((a,b)=>a+b,0)+gap*(rows.length-1);
  if(needed>card.area[3]+.5) throw new Error(`受控适配容量不足：需${needed.toFixed(1)}pt，原区域${card.area[3].toFixed(1)}pt；请换页/拆页，不缩字或删文`);
  // Keep the original outer edges. Extra space goes to the final body row, not arbitrary new gaps.
  heights[heights.length-1]+=card.area[3]-needed;
  let y=card.area[1]; const patches=[];
  for(let i=0;i<rows.length;i++) {
    for(const slot of rows[i]) {
      const bounds=[slot.bounds[0],y,slot.bounds[2],heights[i]];
      for(const obstacle of page.obstacles ?? []) {
        if(card.rows.flat().includes(obstacle.elementId)) continue;
        if(!Array.isArray(obstacle.bounds)) throw new Error('无法核对原稿障碍物');
        if(intersects(bounds,obstacle.bounds)) {
          const next=overlap(bounds,obstacle.bounds), before=overlap(slot.bounds,obstacle.bounds);
          if(!intersects(slot.bounds,obstacle.bounds) || next[0]<before[0]-.5 || next[1]<before[1]-.5 || next[2]>before[2]+.5 || next[3]>before[3]+.5) throw new Error(`${slot.elementId}: 适配将碰到原稿固定对象${obstacle.elementId}`);
        }
      }
      patches.push({elementId:slot.elementId,before:slot.bounds,bounds,rule:card.rule,freezeAutoHeight:slot.autoFit==='auto-height'});
    }
    y+=heights[i]+gap;
  }
  return patches;
}
