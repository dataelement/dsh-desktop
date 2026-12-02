import { bindLockedPage } from './native-content.js';
import { rankNativePages } from './native-selection.js';
import { fitNativeText, nativeTextLines } from './native-text.js';
import { composeDerivedPage, paragraphSpec, tableInsets } from './native-derived-layout.js';
import { composeNativeComponent } from './native-components.js';
import { composeBoundSource, sourceComponentDispositions, sourceComponentIds } from './native-source-components.js';
import { colorLuminance, componentInkMarker, contrastBacking } from './native-contrast.js';

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const TABLE_URI = 'http://schemas.openxmlformats.org/drawingml/2006/table';
const emu = value => Math.round(value * 12700);
const fitsAt = (slot, text) => text.split('\n').length <= Math.max(1, slot.paragraphs.length) || slot.paragraphs.length === 1;
const intersection = ([x,y,w,h],[sx,sy,sw,sh]) => Math.min(x+w,sx+sw)-Math.max(x,sx)>1 && Math.min(y+h,sy+sh)-Math.max(y,sy)>1;
const blockedSourceText = source => {
  const owned = sourceComponentIds(source);
  return source.slots.some(slot=>slot.text.trim() && !owned.has(slot.elementId) &&
    !['replace-content','review-branding'].includes(slot.action));
};
const composeComponent = (page,source,canvas) => composeBoundSource(page,source,canvas) ?? composeNativeComponent(page,source,canvas);

// Assign scarce compatible slots first. An augmenting path can move a short block out of a long block's only fitting slot.
function matchSlots(blocks, slots, measure) {
  const choices = blocks.map(block => slots.filter(slot => measure(block, slot)));
  const occupied = new Map();
  function move(index, visited) {
    for (const slot of choices[index]) {
      if (visited.has(slot)) continue;
      visited.add(slot);
      if (!occupied.has(slot) || move(occupied.get(slot), visited)) {
        occupied.set(slot, index);
        return true;
      }
    }
    return false;
  }
  if (choices.map((_, index) => index).sort((a,b) => choices[a].length-choices[b].length)
    .some(index => !move(index, new Set()))) return undefined;
  return blocks.map((_, index) => [...occupied].find(([, owner]) => owner === index)[0]);
}

function bindExisting(page, source) {
  const writable = source.slots.filter(slot => slot.action === 'replace-content');
  const title = writable.find(slot => slot.role === 'title');
  const place = (text, slot) => fitsAt(slot, text) && fitNativeText(slot, text);
  if (source.sourceComponents?.length || !title || !place(page.title, title) ||
    source.slots.some(slot => slot.text.trim() && !['replace-content','review-branding'].includes(slot.action))) return undefined;
  const body = matchSlots(page.blocks, writable.filter(slot => slot.kind === 'text' && slot.role === 'body'),
    (block, slot) => place(block.text, slot));
  if (!body || [title,...body].some((slot,i,used) => used.slice(0,i).some(other => intersection(slot.bounds,other.bounds)))) return undefined;
  const matrices = matchSlots(page.series, source.tables.filter(table => table.resizable), (matrix, table) => {
    const rows = [matrix.columns, ...matrix.rows];
    // Exact grids are checked cell by cell. A smaller or larger grid takes the explicitly measured derived path.
    return rows.length === table.rows && matrix.columns.length === table.columns &&
      rows.every((row,r) => row.every((value,c) => {
        const slot = writable.find(item => item.elementId === table.id+'-r'+r+'-c'+c);
        return slot && (!value || place(value,slot));
      }));
  });
  if (!matrices) return undefined;
  return bindLockedPage(page, source, {
    source_slide: source.slideNumber, rationale: '主题与逐块容量通过，沿用源对象',
    replacements: [], fact_bindings: [], data_bindings: [],
    locked_bindings: {title:title.elementId,blocks:page.blocks.map((block,index) => ({id:block.id,element_id:body[index].elementId})),
      matrices:page.series.map((matrix,index) => ({id:matrix.id,table_id:matrices[index].id}))}
  }, 'adaptive');
}

export function planAutomaticNativePages(content, profile, sourcePages, leftContours = new Map(), reuseComponents = false) {
  const selected = new Map();
  const choices = rankNativePages(content,sourcePages,{adaptive:true,limit:sourcePages.length});
  return content.locked.map((page,index) => {
    const candidates = choices[index].suggestedSourceSlides.map(id=>sourcePages[id-1]).filter(source => !source.hasDataSeries);
    const used = source => selected.get(source.source_slide) ?? 0;
    // Keep relevant roles above generic pages and distribute equivalent substrate pages.
    const priority = source => {
      const raw = profile.pages[source.source_slide-1];
      // Prefer the source cover for the first prose page and the closing role for the last page.
      if (index===0 && !page.series.length && raw.role==='cover') return 8;
      return (source.roles.includes(page.relationship) ? 3 : 0) - Math.min(3,used(source)) - (raw.role==='cover' ? 3 : 0);
    };
    candidates.sort((a,b) => priority(b)-priority(a));
    const use = instance => {
      selected.set(instance.source_slide,(selected.get(instance.source_slide) ?? 0)+1);
      return instance;
    };
    const checked = candidates.some(candidate=>candidate.capacityVerified);
    const attempts = [];
    const viable = [];
    function add(candidate, plan, kind, slack = 0) {
      if (checked) attempts.push({source_slide:candidate.source_slide,kind,fits:Boolean(plan)});
      if (!plan) return false;
      viable.push({plan, score:priority(candidate)*3+slack});
      return true;
    }
    function take() {
      const plan=viable.sort((a,b)=>b.score-a.score)[0]?.plan;
      return plan && use(checked?{...plan,capacity_check:{method:'content-fit-v1',attempts}}:plan);
    }
    for (const candidate of candidates) {
      const source=profile.pages[candidate.source_slide-1];
      const bound=bindExisting(page,source);
      if (add(candidate,bound && {...bound,fitting:'existing'},'existing') && !checked) break;
    }
    if (viable.length) return take();
    if (reuseComponents && ['trend','comparison','parallel','process','timeline'].includes(page.relationship)) {
      for (const candidate of candidates) {
        const source=profile.pages[candidate.source_slide-1];
        if (blockedSourceText(source)) continue;
        const component=composeComponent(page,source,profile.canvas);
        const plan=component && {
          source_slide:source.slideNumber,rationale:'复用模板中的重复组件并核对每个字段',
          replacements:[],fact_bindings:[],data_bindings:[],fitting:'derived',
          derived_content:page,derived_component:component.kind
        };
        if (add(candidate,plan,component?.kind??'repeat-component',component?.binding?4:0) && !checked) break;
      }
    }
    if (viable.length) return take();
    for (const candidate of candidates) {
      const source=profile.pages[candidate.source_slide-1];
      if (blockedSourceText(source)) continue;
      const leftArt=leftContours.get(source.slideNumber);
      const layout=composeDerivedPage(page,source,profile.canvas,leftArt);
      const plan=layout && {
        source_slide:source.slideNumber,
        rationale:page.series.length?'源版式无法逐块容纳，沿用主题并放置可编辑表格':'源文字框无法逐块容纳，沿用主题并重排正文区',
        replacements:[],fact_bindings:[],data_bindings:[],fitting:'derived',derived_content:page,
        ...(leftArt && {derived_left_art:leftArt})
      };
      const fontSizes=layout?.tables.length?layout.tables.map(table=>table.fontSize):
        layout?.elements.filter(item=>item.role!=='title').map(item=>item.spec.fontSize)??[];
      const typography=fontSizes.length?Math.min(...fontSizes):0;
      // Left/right artwork and large feature panels already supply structure; keep it when readable.
      const sourceStructure=layout && ['cover','feature','narrow'].includes(layout.region)?4:0;
      if (add(candidate,plan,'derived',typography*2+sourceStructure) && !checked) break;
    }
    if (viable.length) return take();
    throw new Error('母稿第 '+(index+1)+' 页没有通过容量检查的版式，请提供容量更大的模板');
  });
}

function add(doc,parent,ns,prefix,name,attributes={}) {
  const node = doc.createElementNS(ns,prefix+':'+name);
  for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,String(value));
  parent.append(node);
  return node;
}

/** Append native editable text and tables to a cloned source, using its own drawing palette. */
export function applyDerivedPage(doc,page,source,canvas,leftArt,componentKind,contrasts,probe,ornamentsMask) {
  const component = componentKind && composeComponent(page,source,canvas);
  if (componentKind && component?.kind!==componentKind) throw new Error('重复组件源结构或容量发生变化');
  const layout = !component && composeDerivedPage(page,source,canvas,leftArt,ornamentsMask);
  if (!component && !layout) throw new Error('衍生版式无法在可用区域内完整容纳锁定母稿');
  const tree = doc.getElementsByTagNameNS(P,'spTree')[0];
  const generated=[];
  let id = Math.max(0,...[...doc.getElementsByTagNameNS(P,'cNvPr')].map(node=>Number(node.getAttribute('id'))));
  const groups=sourceComponentDispositions(source,component?.binding);
  const retiredSource=sourceComponentIds(source);
  const a = (n,name,attributes)=>add(doc,n,A,'a',name,attributes);
  const p = (n,name,attributes)=>add(doc,n,P,'p',name,attributes);
  const colors = [...doc.getElementsByTagNameNS(A,'srgbClr')].map(node=>node.getAttribute('val')).filter(color=>/^[\dA-F]{6}$/iu.test(color));
  const palette = new Map();
  for (const color of colors) palette.set(color,(palette.get(color)??0)+1);
  const accent = [...palette].sort(([,a],[,b])=>b-a).find(([color])=>colorLuminance(color)>.035 && colorLuminance(color)<.53)?.[0];
  const tint = (color, toward, weight) => color.match(/../gu).map(part=>Math.round(parseInt(part,16)*(1-weight)+toward*weight).toString(16).padStart(2,'0')).join('').toUpperCase();
  const heading = accent && colorLuminance(accent)>.18 ? tint(accent,0,.24) : accent;
  const retiredNodes=[...tree.children].filter(node=>retiredSource.has(
    `s${source.slideNumber}-o${node.getElementsByTagNameNS(P,'cNvPr')[0]?.getAttribute('id')}`));
  if (retiredNodes.length!==retiredSource.size) throw new Error('源组件成员不完整，无法整组移除');
  for (const node of retiredNodes) node.remove();
  const fill = (n,color,scheme) => a(a(n,'solidFill'),color?'srgbClr':'schemeClr',{val:color??scheme});
  function transform(frame, box, kind) {
    const [x,y,width,height] = box;
    const xfrm = kind==='table' ? p(frame,'xfrm') : a(frame,'xfrm');
    a(xfrm,'off',{x:emu(x),y:emu(y)});
    a(xfrm,'ext',{cx:emu(width),cy:emu(height)});
  }
  function shape(name,box,background,text=false,geometry='rect') {
    const node = p(tree,'sp'), nv = p(node,'nvSpPr');
    p(nv,'cNvPr',{id:++id,name});
    p(nv,'cNvSpPr',text?{txBox:1}:{});
    p(nv,'nvPr');
    const props = p(node,'spPr');
    transform(props,box,'shape');
    a(a(props,'prstGeom',{prst:geometry}),'avLst');
    if (background) fill(props,background);
    else a(props,'noFill');
    a(a(props,'ln'),'noFill');
    return node;
  }
  function textBody(node,namespace,value,spec,color,bold,fixedLines=false,alignment,explicitLines) {
    const body = namespace(node,'txBody');
    a(a(body,'bodyPr',{lIns:0,tIns:0,rIns:0,bIns:0,anchor:'t',wrap:fixedLines?'none':'square'}),'noAutofit');
    a(body,'lstStyle');
    for (const lines of explicitLines ?? nativeTextLines(spec,value) ?? [[]]) {
      const paragraph = a(body,'p');
      const properties = a(paragraph,'pPr',{marL:0,marR:0,indent:0,...(alignment && {algn:alignment})});
      a(a(properties,'lnSpc'),'spcPts',{val:Math.round(spec.lineHeight*100)});
      a(a(properties,'spcBef'),'spcPts',{val:0});
      a(a(properties,'spcAft'),'spcPts',{val:0});
      lines.forEach((line,index)=>{
        if (index) a(paragraph,'br');
        const run = a(paragraph,'r');
        const style = a(run,'rPr',{lang:'zh-CN',sz:Math.round(spec.fontSize*100),...(bold?{b:1}:{})});
        fill(style,color,'tx1');
        // Resolve Latin and East Asian fonts from the preserved template theme.
        a(style,'latin',{typeface:bold?'+mj-lt':'+mn-lt'});
        a(style,'ea',{typeface:bold?'+mj-ea':'+mn-ea'});
        const leaf = a(run,'t');
        leaf.textContent = line;
        if (/^\s|\s$/u.test(line)) leaf.setAttributeNS('http://www.w3.org/XML/1998/namespace','xml:space','preserve');
      });
      a(paragraph,'endParaRPr',{sz:Math.round(spec.fontSize*100)});
    }
  }

  if (component) {
    const byId = new Map([...doc.getElementsByTagNameNS(P,'sp')].map(node=>{
      const metadata=node.getElementsByTagNameNS(P,'cNvPr')[0];
      return [`s${source.slideNumber}-o${metadata?.getAttribute('id')}`,node];
    }));
    for (const hidden of component.hidden) byId.get(hidden).getElementsByTagNameNS(P,'cNvPr')[0].setAttribute('hidden','1');
    const meshes=component.plates.map(sourceId=>({sourceId,outputId:byId.get(sourceId).getElementsByTagNameNS(P,'cNvPr')[0].getAttribute('id')}));
    for (const move of component.moves) {
      const original=byId.get(move.source);
      if (original.parentNode!==tree || original.getElementsByTagNameNS(P,'txBody').length ||
          original.getElementsByTagNameNS(A,'hlinkClick').length || original.getElementsByTagNameNS(A,'hlinkMouseOver').length ||
          doc.getElementsByTagNameNS(P,'timing').length) throw new Error('组件包含未核验的文本或关联');
      const node=move.clone ? original.cloneNode(true) : original;
      const metadata=node.getElementsByTagNameNS(P,'cNvPr')[0];
      if (move.clone) {
        metadata.setAttribute('id',String(++id));
        metadata.setAttribute('name','DSH repeated template plate');
        tree.append(node);
        meshes.push({sourceId:move.source,outputId:String(id)});
      }
      const xf=node.getElementsByTagNameNS(A,'xfrm')[0];
      const off=xf?.getElementsByTagNameNS(A,'off')[0], ext=xf?.getElementsByTagNameNS(A,'ext')[0];
      if (!off || !ext || Number(xf.getAttribute('rot') ?? 0)!==0 ||
          ['flipH','flipV'].some(name=>['1','true'].includes(xf.getAttribute(name)))) throw new Error('组件没有安全的本地几何');
      for (const [key,value] of Object.entries({x:move.box[0],y:move.box[1]})) off.setAttribute(key,emu(value));
      for (const [key,value] of Object.entries({cx:move.box[2],cy:move.box[3]})) ext.setAttribute(key,emu(value));
    }
    const ink=heading??'215976';
    for (const item of component.shapes) shape('DSH component '+item.kind,item.bounds,item.color??(item.paper?'D5ECF7':ink),
      false,item.kind==='node'?'ellipse':'rect');
    if (contrasts && (Object.keys(contrasts).length!==component.texts.length ||
        component.texts.some(item=>!Object.hasOwn(contrasts,item.key)))) throw new Error('文字对比度结果与组件字段不同步');
    const fields=component.texts.map(item=>{
      const preferred=item.style.paper?'FFFFFF':item.style.tab?'061A27':item.style.ink?'203E51':ink;
      const choice=!probe && contrasts?.[item.key];
      if (choice && (!/^[0-9A-F]{6}$/u.test(choice.color) || !Number.isFinite(choice.after) || choice.after<4.5))
        throw new Error('组件字段没有通过文字对比度检查');
      if (choice?.backing) {
        const [x,y,w,h]=item.bounds, [left,top,width,height]=choice.backing;
        if (![left,top,width,height].every(Number.isFinite) || width<=0 || height<=0 ||
            left<x-.01 || top<y-.01 || left+width>x+w+.01 || top+height>y+h+.01)
          throw new Error('文字衬底不能离开组件文本框');
        shape('DSH contrast '+item.key,choice.backing,contrastBacking);
      }
      const field=shape('DSH field '+item.key,item.bounds,undefined,true);
      const color=probe==='marker' ? componentInkMarker : choice ? choice.color : preferred;
      if (probe!=='background') textBody(field,p,item.value,item.spec,color,item.style.bold,true,item.style.align,item.explicitLines);
      return {key:item.key,outputId:String(id),bounds:item.bounds,preferred,...(choice && {contrast:choice})};
    });
    const extension = [...tree.children].find(node=>node.namespaceURI===P && node.localName==='extLst');
    if (extension) tree.append(extension);
    return {tables:[],paragraphs:page.blocks.length,region:component.kind,retiredPanels:[...component.hidden,...retiredSource],sourceComponents:groups,
      component:{kind:component.kind,plates:meshes,fields}};
  }

  const retired = new Set(layout.hidden);
  for (const object of [...doc.getElementsByTagNameNS(P,'sp'),...doc.getElementsByTagNameNS(P,'graphicFrame')]) {
    const metadata = object.getElementsByTagNameNS(P,'cNvPr')[0];
    if (retired.has(`s${source.slideNumber}-o${metadata?.getAttribute('id')}`)) metadata.setAttribute('hidden','1');
  }
  if (layout.headerStrip) shape('DSH source panel heading',layout.headerStrip,'F2F8FB');
  shape('DSH theme accent',layout.leadingRule,accent??'283746');
  for (const item of layout.elements) {
    const header = item.role==='title';
    const textShape=shape(header?'DSH adapted title':'DSH adapted paragraph',item.bounds,undefined,true);
    generated.push(String(id));
    textBody(textShape,p,item.value,item.spec,
      layout.region==='feature' ? '153952' : header?(heading??'263649'):'263649',header,item.fixedLines);
  }
  for (const item of layout.tables) {
    const node = p(tree,'graphicFrame'), nv = p(node,'nvGraphicFramePr');
    p(nv,'cNvPr',{id:++id,name:'DSH matrix '+item.id});
    generated.push(String(id));
    p(nv,'cNvGraphicFramePr');
    p(nv,'nvPr');
    transform(node,[item.x,item.y,item.width,item.height],'table');
    const graphic = a(a(node,'graphic'),'graphicData',{uri:TABLE_URI});
    const table = a(graphic,'tbl');
    a(table,'tblPr',{firstRow:1});
    const grid = a(table,'tblGrid');
    const boundaries = [0];
    for (const width of item.widths) boundaries.push(boundaries.at(-1)+width);
    for (let c=0;c<item.widths.length;c++) a(grid,'gridCol',{w:emu(boundaries[c+1])-emu(boundaries[c])});
    item.rows.forEach((row,r)=>{
      const tr = a(table,'tr',{h:emu(item.heights[r])});
      row.forEach((value,c)=>{
        const cell = a(tr,'tc');
        const recent=item.highlightNewest && r>=item.rows.length-2;
        textBody(cell,a,value,paragraphSpec(item.widths[c],item.fontSize,item.spacing,tableInsets),
          r===0?'FFFFFF':'263649',r===0 || recent);
        const props = a(cell,'tcPr',{marL:emu(tableInsets[0]),marT:emu(tableInsets[1]),marR:emu(tableInsets[2]),marB:emu(tableInsets[3]),anchor:'t'});
        for (const side of ['lnL','lnR','lnT','lnB']) {
          const line = a(props,side,{w:emu(.45)});
          fill(line,accent?tint(accent,255,.78):'D7E2EA');
        }
        const paper=recent ? (accent?tint(accent,255,.82):'DDEBF4') :
          r%2===0 ? (accent?tint(accent,255,.94):'F2F6F9') : 'FFFFFF';
        fill(props,r===0?(heading??'283746'):paper);
      });
    });
  }
  // spTree extensions follow the drawing children in the PresentationML sequence.
  const extension = [...tree.children].find(node=>node.namespaceURI===P && node.localName==='extLst');
  if (extension) tree.append(extension);
  return {tables:layout.tables.map(item=>({id:item.id,rows:item.rows.length,columns:item.widths.length,fontSize:item.fontSize})),
    paragraphs:page.blocks.length,region:layout.region,retiredPanels:layout.hidden,sourceComponents:groups,generated,...(layout.ornamentStatus && {ornamentStatus:layout.ornamentStatus})};
}
