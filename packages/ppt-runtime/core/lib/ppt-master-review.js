import path from 'node:path';
import sharp from 'sharp';
import { unzipSync, strFromU8 } from 'fflate';
import { colorLuminance } from './native-contrast.js';
import { checkNativeReadability } from './native-readability.js';

// The shared checker reports PowerPoint points; author accepts SVG pixels (96 dpi).
const roundBox=box=>box?.map(value=>Math.round(value*96/72));
const priority=['overflow','occlusion-suspect','footer-collision','low-contrast','measurement-line-break','measurement-wrap-review'];
const contrastRatio=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
const rgbHex=(r,g,b)=>'#'+[r,g,b].map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase();

/** Sample background luminance, spread, and chromatic busyness inside a canvas box of a rendered PNG. */
export async function sampleRegionStats(imagePath, box, canvas) {
  if (!imagePath || !Array.isArray(box) || box.length !== 4 || !Array.isArray(canvas) || canvas[0] <= 0 || canvas[1] <= 0) {
    return undefined;
  }
  const { data, info } = await sharp(imagePath).flatten({ background: '#FFFFFF' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const [bx, by, bw, bh] = box;
  const insetX = bw * 0.04, insetY = bh * 0.04;
  const left = Math.max(0, Math.min(width - 1, Math.floor((bx + insetX) * width / canvas[0])));
  const right = Math.max(left + 1, Math.min(width, Math.ceil((bx + bw - insetX) * width / canvas[0])));
  const top = Math.max(0, Math.min(height - 1, Math.floor((by + insetY) * height / canvas[1])));
  const bottom = Math.max(top + 1, Math.min(height, Math.ceil((by + bh - insetY) * height / canvas[1])));
  const stepX = Math.max(1, Math.floor((right - left) / 20));
  const stepY = Math.max(1, Math.floor((bottom - top) / 20));
  const samples = [];
  for (let y = top; y < bottom; y += stepY) {
    for (let x = left; x < right; x += stepX) {
      const idx = (y * width + x) * channels;
      const r = data[idx], g = data[idx + 1], b = data[idx + 2];
      const hex = rgbHex(r, g, b);
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      samples.push({ lum: colorLuminance(hex.slice(1)), hex, sat });
    }
  }
  if (!samples.length) return undefined;
  samples.sort((a, b) => a.lum - b.lum);
  const median = samples[Math.floor(samples.length / 2)];
  const p10 = samples[Math.floor(samples.length * 0.10)].lum;
  const p90 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.90))].lum;
  const lumSpread = p90 - p10;
  const outlierCount = samples.filter(s => Math.abs(s.lum - median.lum) >= 0.16 || (s.sat >= 55 && Math.abs(s.lum - median.lum) >= 0.06)).length;
  const whiteCount = samples.filter(s => s.lum >= 0.85 && s.sat < 25).length;
  const busyShare = outlierCount / samples.length;
  const whiteShare = whiteCount / samples.length;
  // A predominantly white region (>= 65% white) only looks busy because of removable sample text/icons, not a photo background.
  return {
    hex: median.hex,
    lumSpread: Number(lumSpread.toFixed(3)),
    busyShare: Number(busyShare.toFixed(3)),
    whiteShare: Number(whiteShare.toFixed(3)),
    busy: whiteShare < 0.65 && (lumSpread >= 0.16 || busyShare >= 0.14),
  };
}

/** Sample the median-luminance background pixel inside a canvas box of a rendered PNG. */
export async function sampleRegionBackground(imagePath, box, canvas) {
  const stats = await sampleRegionStats(imagePath, box, canvas);
  return stats?.hex;
}

function slideChartTextColors(bytes, pageNumbers) {
  const result = new Map();
  if (!bytes || !pageNumbers.length) return result;
  const needed = new Set(pageNumbers.map(n => `ppt/slides/_rels/slide${n}.xml.rels`));
  const entries = unzipSync(bytes, {
    filter: file => needed.has(file.name) || /^ppt\/charts\/chart\d+\.xml$/u.test(file.name),
  });
  for (const page of pageNumbers) {
    const relBytes = entries[`ppt/slides/_rels/slide${page}.xml.rels`];
    if (!relBytes) continue;
    const relXml = strFromU8(relBytes);
    const chartTargets = [...relXml.matchAll(/Target="([^"]*charts\/chart\d+\.xml)"/gu)].map(m =>
      path.posix.normalize(path.posix.join('ppt/slides', m[1])));
    const colors = [];
    for (const target of chartTargets) {
      const chartBytes = entries[target];
      if (!chartBytes) continue;
      const xml = strFromU8(chartBytes);
      for (const txPr of xml.matchAll(/<c:txPr\b[\s\S]*?<\/c:txPr>/gu)) {
        for (const clr of txPr[0].matchAll(/<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/gu)) {
          colors.push(clr[1].toUpperCase());
        }
      }
    }
    if (colors.length) result.set(page, [...new Set(colors)]);
  }
  return result;
}

export async function probeNativeChartContrast({ bytes, plans, originalImagesDir, canvas }) {
  if (!originalImagesDir || !canvas) return [];
  const chartPages = plans.filter(plan => plan.objects?.some(obj =>
    (obj.kind === 'nativeTrend' || obj.kind === 'nativeCategoryChart') && Array.isArray(obj.box)));
  if (!chartPages.length) return [];
  let textColorsByPage = new Map();
  try {
    textColorsByPage = slideChartTextColors(bytes, chartPages.map(p => p.page));
  } catch {
    return [];
  }
  const findings = [];
  for (const plan of chartPages) {
    const colors = textColorsByPage.get(plan.page);
    if (!colors?.length) continue;
    const imagePath = path.join(originalImagesDir, `page-${plan.page}.png`);
    const pageIssues = [];
    for (const obj of plan.objects) {
      if ((obj.kind !== 'nativeTrend' && obj.kind !== 'nativeCategoryChart') || !Array.isArray(obj.box)) continue;
      const bg = await sampleRegionBackground(imagePath, obj.box, canvas).catch(() => undefined);
      if (!bg) continue;
      const bgLum = colorLuminance(bg.slice(1));
      let minRatio = Infinity;
      for (const hex of colors) {
        minRatio = Math.min(minRatio, contrastRatio(colorLuminance(hex), bgLum));
      }
      if (Number.isFinite(minRatio) && minRatio < 4.5) {
        pageIssues.push({
          object: obj.id,
          text: '原生图表轴字/标签',
          box: obj.box.map(Math.round),
          issues: ['low-contrast'],
          contrast: Number(minRatio.toFixed(2)),
          contrastRegion: obj.box.map(Math.round),
        });
      }
    }
    if (pageIssues.length) findings.push({ page: plan.page, sourcePage: plan.source, issues: pageIssues });
  }
  return findings;
}

/** Keep actual glyph evidence separate from suggestions so it never rewrites the source. */
export function summarizePptMasterReview(report, plans, chartFindings = []) {
  if (report.status!=='checked') return {status:'unavailable',detail:report.detail};
  const visual=new Map(report.visual.pages.map(page=>[page.page,page]));
  const pages=report.pages.flatMap(({page,fields})=>{
    const layout=visual.get(page);
    const sourcePage=plans[page-1].source;
    const byId=new Map(fields.map(field=>[field.id,field]));
    const groups=new Map();
    for (const issue of layout.issues) {
      const field=byId.get(issue.id);
      const isCompactPageNum = Boolean(field && !field.lowContrastBounds && Array.isArray(field.bounds)
        && field.bounds[2] <= 80 && field.bounds[3] <= 36
        && /^\s*(?:p\.?|page\s*)?\d{1,3}\s*$/iu.test(field.text ?? ''));
      if (!field || (issue.type==='low-contrast' && !field.lowContrastBounds && !isCompactPageNum)) continue;
      const {id}=field;
      if (!groups.has(id)) {
        groups.set(id,{object:id,text:field.text,box:roundBox(field.bounds),issues:[]});
      }
      const entry=groups.get(id);
      entry.issues.push(issue.type);
      if (issue.type==='low-contrast') {
        entry.contrast=issue.contrast;
        entry.contrastRegion=roundBox(field.lowContrastBounds ?? field.bounds);
      }
      if (issue.other) entry.overlaps=roundBox(byId.get(issue.other)?.detected);
      if (issue.value) entry.brokenValue=issue.value;
    }
    const rank=entry=>Math.min(...entry.issues.map(type=>priority.indexOf(type)).filter(index=>index>=0));
    const issues=[...groups.values()].sort((a,b)=>rank(a)-rank(b));
    return issues.length?[{page,sourcePage,issues}]:[];
  });
  const byPage = new Map(pages.map(entry => [entry.page, entry]));
  for (const finding of chartFindings) {
    const existing = byPage.get(finding.page);
    if (existing) existing.issues.push(...finding.issues);
    else byPage.set(finding.page, finding);
  }
  const merged = [...byPage.values()].sort((a, b) => a.page - b.page);
  return {status:merged.length?'repair_suggested':'checked',checkedPages:report.pages.length,pages:merged};
}

const ISSUE_WEIGHT = {
  'overflow': 100,
  'occlusion-suspect': 60,
  'footer-collision': 40,
  'low-contrast': 20,
  'measurement-line-break': 5,
  'measurement-wrap-review': 5,
};

function pageIssueMetrics(entry) {
  const types = (entry?.issues ?? []).flatMap(item => item.issues ?? []);
  let score = 0;
  let maxSeverity = 0;
  for (const type of types) {
    const weight = ISSUE_WEIGHT[type] ?? 10;
    score += weight;
    if (weight > maxSeverity) maxSeverity = weight;
  }
  return { score, maxSeverity, count: types.length };
}

/** Decide per repaired page whether the candidate improved over the prior export. */
export function evaluateRepairPages(beforeMap, afterReview, candidatePages) {
  const adopted = [];
  const keptOriginal = [];
  const afterByPage = new Map((afterReview?.pages ?? []).map(entry => [entry.page, entry]));
  for (const page of candidatePages) {
    const before = pageIssueMetrics(beforeMap.get(page));
    if (afterReview?.status === 'unavailable') {
      keptOriginal.push({ page, beforeScore: before.score, afterScore: null, reason: 'visual_review_unavailable' });
      continue;
    }
    const after = pageIssueMetrics(afterByPage.get(page));
    if (after.score < before.score && after.maxSeverity <= before.maxSeverity) {
      adopted.push({ page, beforeScore: before.score, afterScore: after.score });
    } else {
      keptOriginal.push({
        page,
        beforeScore: before.score,
        afterScore: after.score,
        reason: after.maxSeverity > before.maxSeverity ? 'higher_severity_introduced' : 'no_improvement',
      });
    }
  }
  return { adopted, keptOriginal };
}

export async function reviewPptMasterRender({bytes, dir, plans, canvas, originalImagesDir, renderProbe, signal}) {
  const audit={changes:[],derivedPages:[],assignments:plans.map(({page,source})=>({outputPage:page,sourcePage:source}))};
  const {report}=await checkNativeReadability({bytes,audit},dir,plans.length,
    AbortSignal.any([signal,AbortSignal.timeout(60_000)]),
    {inspectAllText:true,readOnly:true,locateContrast:true,originalImagesDir,renderProbe});
  const chartFindings = await probeNativeChartContrast({ bytes, plans, originalImagesDir, canvas });
  return summarizePptMasterReview(report,plans,chartFindings);
}
