import { createHash } from 'node:crypto';

export const NATIVE_CONTENT_REVISION = 2;
export const NATIVE_RELATIONSHIPS = ['headline','comparison','trend','process','parallel','table','timeline','conclusion'];
const compact = value => value.normalize('NFKC').replace(/\s+/gu, '');
const bounded = (v, max) => typeof v === 'string' && !!v.trim() && v.length <= max;
const idPattern = /^[A-Za-z0-9_-]{1,60}$/u;

// Match complete measurements, model identifiers and periods before bare numbers.
const numericPattern = /[A-Za-z]+-\d+(?:\.\d+)?|(?<!\d)(?:19|20)\d{2}-\d{2}(?!\d)|(?:(?<!\d)[+−-])?\d+(?:,\d{3})*(?:\.\d+)?%?/gu;
const aliases = [
  [/两位数级(?:的)?差距|(?:差距)?仍为两位数级/gu, '两位数级'],
  [/不(?:包含|包括)全部|未(?:包含|包括)全部/gu, '不含全部'],
  [/每三次(?:约)?失败一次/gu, '每3次失败1次'],
];
function normalized(value) {
  const original = compact(value).replace(/[−–]/gu, '-')
    .replace(/(?<!\d)((?:19|20)\d{2})(?:-(0?[1-9]|1[0-2])(?!\d)|年(0?[1-9]|1[0-2])月)/gu,
      (_, year, numericMonth, chineseMonth) => year + '-' + (numericMonth ?? chineseMonth).padStart(2, '0'));
  return aliases.reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), original);
}
const measurements = value => [...normalized(value).matchAll(numericPattern)]
  .map(([value]) => value.replaceAll(',', '').replace(/^\+/u, '').toLowerCase());
function matchesAnchor(anchor, text, actualMeasurements) {
  const expected = measurements(anchor);
  const normalizedAnchor = normalized(anchor);
  if (expected.length === 1 && expected[0] === normalizedAnchor.replaceAll(',', '').replace(/^\+/u, '').toLowerCase()) {
    return actualMeasurements.has(expected[0]);
  }
  return expected.every(value => actualMeasurements.has(value)) && text.includes(normalizedAnchor);
}

/** Quotes are checked against a host-captured material snapshot, not model assertions. */
export function buildContentContract(material, input) {
  if (!bounded(material, 100000) || !input || !bounded(input.task, 4000) || !Array.isArray(input.facts) || !input.facts.length || input.facts.length > 100 || !Array.isArray(input.page_plan) || !input.page_plan.length || input.page_plan.length > 40) throw new Error('内容合同需包含原材料、事实清单和逐页计划（最多100事实/40页）');
  const ids = new Set();
  const facts = input.facts.map(f => {
    if (!idPattern.test(f.id) || ids.has(f.id) || !bounded(f.quote, 3000) || typeof f.required !== 'boolean' || !Array.isArray(f.preserve) || !f.preserve.length || f.preserve.length > 20) throw new Error(`${f?.id??'unknown'}: 每条事实需唯一ID、原文quote、required与非空preserve；请同时检查所有facts的空preserve`);
    if (!compact(material).includes(compact(f.quote))) throw new Error(`${f.id}: quote不是原材料中的连续原文，不能把生成建议登记为事实`);
    if (f.preserve.some(t => !bounded(t, 500) || !compact(f.quote).includes(compact(t)))) throw new Error(`${f.id}: preserve须来自对应原文`);
    ids.add(f.id);
    // Lexical guards catch lost values/qualifiers; they are not a semantic proof.
    const qualifiers = f.quote.match(/不包含全部|不包括全部|并非全部|至少|最多|超过|不足|不含|不包含|不包括|未包含/gu) ?? [];
    return { id:f.id, quote:f.quote, required:f.required, preserve:[...new Set([...f.preserve, ...measurements(f.quote), ...qualifiers].map(normalized))] };
  });
  const pages = new Set();
  const pagePlan = input.page_plan.map(p => {
    if (!Number.isInteger(p.page) || p.page < 1 || p.page > input.page_plan.length || pages.has(p.page) || !bounded(p.conclusion, 1000) || !NATIVE_RELATIONSHIPS.includes(p.relationship) || !Array.isArray(p.fact_ids) || new Set(p.fact_ids).size !== p.fact_ids.length || p.fact_ids.some(id => !ids.has(id))) throw new Error('逐页计划需连续页码、结论、信息关系和有效事实ID');
    pages.add(p.page); return {page:p.page, conclusion:p.conclusion, relationship:p.relationship, fact_ids:[...p.fact_ids]};
  });
  for (const f of facts) if (f.required && !pagePlan.some(p => p.fact_ids.includes(f.id))) throw new Error(`${f.id}: 必保留信息没有安排输出页，请换版/精炼/拆页，不得静默省略`);
  return {revision:NATIVE_CONTENT_REVISION, materialSha256:createHash('sha256').update(material).digest('hex'), material, task:input.task, facts, page_plan:pagePlan.sort((a,b)=>a.page-b.page)};
}

/** Only named slots count as coverage. Collect all failures for page-local repair. */
export function inspectContentFill(contract, pages) {
  const issues = [], coverage = [];
  if (!contract || contract.revision !== NATIVE_CONTENT_REVISION || !Array.isArray(pages) || pages.length !== contract.page_plan.length) {
    return { issues:[{page:0, code:'content-plan', detail:'请先登记当前材料的内容合同，填写页数必须与计划一致'}], coverage };
  }
  const facts = new Map(contract.facts.map(fact => [fact.id, fact]));
  for (const [index, page] of pages.entries()) {
    const pageNumber = index + 1;
    const planned = contract.page_plan[index];
    const bindings = page.fact_bindings;
    if (!Array.isArray(bindings)) {
      issues.push({page:pageNumber, code:'fact-bindings', detail:`第${pageNumber}页: 缺少 fact_bindings`});
      continue;
    }
    const byId = new Map(bindings.map(binding => [binding.fact_id, binding]));
    const unbound = planned.fact_ids.filter(id => !byId.has(id));
    const extraneous = [...byId.keys()].filter(id => !planned.fact_ids.includes(id));
    if (unbound.length || extraneous.length || byId.size !== bindings.length) {
      issues.push({page:pageNumber, code:'fact-bindings', missing:unbound, unexpected:extraneous, detail:`第${pageNumber}页: fact_bindings须逐一对应计划中的事实`});
    }
    const edits = new Map(page.replacements.map(edit => [edit.element_id, edit.text]));
    for (const id of planned.fact_ids) {
      const binding = byId.get(id);
      if (!binding) continue;
      const fact = facts.get(id);
      const elementIds = binding.element_ids;
      if (!Array.isArray(elementIds) || !elementIds.length ||
          new Set(elementIds).size !== elementIds.length || elementIds.some(id => !edits.has(id))) {
        issues.push({page:pageNumber,code:'fact-slots',fact_id:id,detail:`第${pageNumber}页/${id}: 事实绑定包含未知或未填写的文字槽`});
        continue;
      }
      const values = elementIds.map(elementId => edits.get(elementId));
      const actual = new Set(values.flatMap(measurements));
      const missing = fact.preserve.filter(token => !matchesAnchor(token, normalized(values.join(' ')), actual));
      if (missing.length) {
        issues.push({page:pageNumber,code:'fact-coverage',fact_id:id,element_ids:elementIds,missing,
          detail:`第${pageNumber}页/${id}: 缺少原文关键值或限定 ${missing.join('、')}`});
      } else {
        coverage.push({fact_id:id,page:pageNumber,element_ids:[...elementIds]});
      }
    }
  }
  return {issues,coverage};
}

export function validateContentFill(contract, pages) {
  const { issues, coverage } = inspectContentFill(contract, pages);
  if (issues.length) throw new Error(issues.map(issue => issue.detail).join('\n'));
  return {materialSha256:contract.materialSha256,coverage,note:'精确数据和限定检查之后仍须独立语义复核。'};
}

/** Capture a structured mother draft once. Page order, headings, units and matrix values stay byte-for-byte. */
export function buildLockedMother(material, task) {
  if (!bounded(material, 100000) || !bounded(task, 4000)) throw new Error('锁定母稿或任务说明超出支持范围')
  const input = JSON.parse(material)
  if (!Array.isArray(input?.pages) ||
      input.pages.length < 1 || input.pages.length > 40) throw new Error('锁定母稿须为包含 1–40 页的 JSON 对象')
  const unique = new Set()
  const originalPages = new Set()
  function blockId(value) {
    if (typeof value !== 'string' || !idPattern.test(value) || unique.has(value)) throw new Error('锁定内容块 ID 无效或重复')
    unique.add(value)
    return value
  }
  const pages = input.pages.map((page, index) => {
    if (!Number.isInteger(page?.page) || page.page < 1 || originalPages.has(page.page) || !bounded(page.title, 1000) ||
        !NATIVE_RELATIONSHIPS.includes(page.relation) || !Array.isArray(page.blocks) || page.blocks.length > 50 ||
        !Array.isArray(page.series) || page.series.length > 4) throw new Error('第 ' + (index + 1) + ' 页锁定母稿结构无效')
    originalPages.add(page.page)
    const blocks = page.blocks.map(block => {
      if (!bounded(block?.text, 3000)) throw new Error('锁定正文块长度无效')
      return { id: blockId(block.id), text: block.text }
    })
    const series = page.series.map(matrix => {
      const { columns, rows } = matrix ?? {}
      if (!Array.isArray(columns) || columns.length < 2 || columns.length > 12 || !columns.every(value => bounded(value, 500)) ||
          !Array.isArray(rows) || rows.length < 1 || rows.length > 23 || rows.some(row =>
            !Array.isArray(row) || row.length !== columns.length || row.some(value => typeof value !== 'string' || value.length > 500)))
        throw new Error('锁定矩阵须包含列名及等列宽的正文行')
      return { id: blockId(matrix.id), columns, rows }
    })
    return { page: page.page, title: page.title, relationship: page.relation, blocks, series }
  })
  return {
    revision: NATIVE_CONTENT_REVISION, materialSha256: createHash('sha256').update(material).digest('hex'),
    material, task, facts: [], locked: pages,
    page_plan: pages.map((page, index) => ({
      page: index + 1, conclusion: page.title, relationship: page.relationship, fact_ids: [],
      matrices: page.series.map(matrix => ({ rows: matrix.rows.length + 1, columns: matrix.columns.length })),
      bodyCharacters: page.blocks.reduce((total, block) => total + block.text.length, 0)
    }))
  }
}

/** Apply the model's mapping against a trusted snapshot. The model supplies IDs only. */
export function bindLockedPage(page, source, instance, mode) {
  const binding = instance.locked_bindings
  if (!binding || instance.replacements.length || instance.fact_bindings?.length || instance.data_bindings?.length || instance.table_layouts?.length)
    throw new Error('锁定母稿只允许提交对象绑定，原文、数据和适配尺寸由宿主填写')
  const { title, blocks, matrices } = binding
  if (!Array.isArray(blocks) || !Array.isArray(matrices) || blocks.length !== page.blocks.length || matrices.length !== page.series.length ||
      new Set(blocks.map(block => block.id)).size !== blocks.length || new Set(matrices.map(matrix => matrix.id)).size !== matrices.length)
    throw new Error('对象绑定须逐一覆盖本页全部锁定块与矩阵')
  const edits = new Map()
  const tables = new Set()
  const table_layouts = []
  function writeText(id, value, role = 'body') {
    const slot = source.slots.find(slot => slot.elementId === id && slot.kind === 'text' && slot.role === role && slot.action === 'replace-content')
    if (!slot || edits.has(id)) throw new Error('对象不存在、不可写或重复绑定 ' + id)
    const source_runs = Array.isArray(slot.paragraphs) && slot.paragraphs.some(p => p.runs?.length > 1)
      ? slot.paragraphs.slice(0,slot.paragraphs.length === 1 ? 1 : value.split('\n').length).map(p => p.runs.find(run => run.text?.trim())?.source_run ?? 0)
      : undefined
    edits.set(id, { element_id: id, text: value, ...(source_runs ? { source_runs } : {}) })
  }
  writeText(title, page.title, 'title')
  for (const block of page.blocks) writeText(blocks.find(value => value.id === block.id)?.element_id, block.text)
  for (const matrix of page.series) {
    const target = matrices.find(value => value.id === matrix.id)
    if (!target || Boolean(target.table_id) === Boolean(target.element_id)) throw new Error('矩阵须绑定一张原生表格或一个完整的正文槽')
    const rows = [matrix.columns, ...matrix.rows]
    if (target.element_id) {
      writeText(target.element_id, rows.map(row => row.join('  ·  ')).join('\n'))
      continue
    }
    const table = source.tables.find(value => value.id === target.table_id)
    if (!table || tables.has(table.id) || matrix.columns.length > table.columns ||
        (rows.length > table.rows && !(table.canGrow && mode === 'adaptive')))
      throw new Error('目标表格不能完整承载矩阵 ' + matrix.id)
    tables.add(table.id)
    const resize = mode === 'adaptive' && table.resizable && (rows.length !== table.rows || matrix.columns.length !== table.columns)
    if (resize) table_layouts.push({ table_id: table.id, rows: rows.length, columns: matrix.columns.length })
    for (const [r, row] of rows.entries()) for (const [c, value] of row.entries()) {
      const id = table.id + '-r' + r + '-c' + c
      if (r < table.rows && !source.slots.some(slot => slot.elementId === id && slot.action === 'replace-content'))
        throw new Error('目标表格包含不可填写的单元格 ' + id)
      edits.set(id, { element_id: id, text: value })
    }
  }
  return {
    source_slide: instance.source_slide, rationale: instance.rationale, replacements: [...edits.values()],
    fact_bindings: [], data_bindings: [], omit_empty_panels: true, ...(table_layouts.length ? { table_layouts } : {})
  }
}
