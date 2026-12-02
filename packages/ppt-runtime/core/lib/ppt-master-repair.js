import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';
import { isSafeSvg } from './pptx-resources.js';

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const MAX_ART_BYTES = 8 * 1024 * 1024;
const MAX_ARTWORK = 24;

async function boundedRead(file, limit) {
  const info = await stat(file);
  if (!info.isFile() || info.size > limit) throw new Error('Unsupported template artwork size');
  return readFile(file);
}

function parse(window, bytes) {
  const xml = bytes.toString('utf8');
  if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) throw new Error('Unsupported template artwork XML');
  const doc = new window.DOMParser().parseFromString(xml, 'application/xml');
  if (doc.documentElement.localName !== 'svg' || doc.documentElement.namespaceURI !== SVG) {
    throw new Error('Unsupported template artwork SVG');
  }
  return doc.documentElement;
}

async function embedImage(image, directory) {
  const href = image.getAttribute('href') ?? image.getAttributeNS(XLINK, 'href');
  const filename = /^\.\.\/\.\.\/images\/([\w.-]+\.(?:png|jpe?g|gif|webp|svg))$/iu.exec(href ?? '')?.[1];
  if (!filename) throw new Error('Unsupported template artwork reference');
  const bytes = await boundedRead(path.join(directory, 'images', filename), MAX_ART_BYTES);
  if (/\.svg$/iu.test(filename) && !isSafeSvg(bytes)) throw new Error('Unsupported template image SVG');
  const png = await sharp(bytes, { limitInputPixels: 8_000_000 })
    .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  image.removeAttributeNS(XLINK, 'href');
  image.setAttribute('href', 'data:image/png;base64,' + png.toString('base64'));
}

async function alphaMask(window, root, canvas) {
  const [width, height] = canvas;
  const scale = 256 / Math.max(width, height);
  root.setAttribute('viewBox', `0 0 ${width} ${height}`);
  root.setAttribute('width', Math.max(1, Math.round(width * scale)));
  root.setAttribute('height', Math.max(1, Math.round(height * scale)));
  const svg = Buffer.from(new window.XMLSerializer().serializeToString(root));
  if (!isSafeSvg(svg)) throw new Error('Unsupported embedded template artwork');
  return sharp(svg, { limitInputPixels: 256 * 256 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
}

async function artworkMasks(directory, page, canvas) {
  const { window } = new JSDOM('');
  const artwork = [];
  let unavailable = false;
  try {
    const file = path.join(directory, 'authoring-svg-flat', `slide_${String(page.source).padStart(2, '0')}.svg`);
    const source = parse(window, await boundedRead(file, MAX_ART_BYTES));
    const relevant = [...source.children].filter(node => node.getAttribute('data-pptx-asset-role') === 'decoration' ||
      (page.keep ?? []).some(id => node.getAttribute('data-pptx-source-ref') === `slide:${id}`));
    unavailable = relevant.length > MAX_ARTWORK;
    for (const node of relevant.slice(0, MAX_ARTWORK)) {
      const icon = node.getAttribute('data-icon');
      try {
        let root, id;
        if (icon) {
          if (!/^imported\/[\w.-]+$/u.test(icon) || node.hasAttribute('transform')) throw new Error('Unsupported template artwork placement');
          root = parse(window, await boundedRead(path.join(directory, 'icons', `${icon}.svg`), MAX_ART_BYTES));
          const view = root.getAttribute('viewBox')?.trim().split(/\s+/u).map(Number);
          if (!view || view.length !== 4 || view.some((value, index) => value !== ([0, 0, ...canvas][index]))) {
            throw new Error('Unsupported template artwork viewport');
          }
          id = root.querySelector('[data-pptx-source-ref]')?.getAttribute('data-pptx-source-ref') ?? icon;
          for (const image of root.getElementsByTagNameNS(SVG, 'image')) await embedImage(image, directory);
        } else {
          // Authored text and sample data have separate validation. Here only
          // the source objects the plan explicitly keeps are candidates.
          if (node.querySelector('text') || node.getAttribute('data-pptx-semantic-object') === 'table') continue;
          id = node.getAttribute('data-pptx-source-ref');
          root = source.cloneNode(false);
          for (const defs of [...source.children].filter(child => child.localName === 'defs')) root.append(defs.cloneNode(true));
          root.append(node.cloneNode(true));
        }
        artwork.push({ id, ...await alphaMask(window, root, canvas) });
      } catch {
        unavailable = true;
      }
    }
  } catch {
    unavailable = true;
  } finally {
    window.close();
  }
  return { artwork, unavailable };
}

const solidPanel = object => object?.kind === 'rect' && /^#[0-9a-f]{6}$/iu.test(object.color) &&
  Array.isArray(object.box) && object.box.length === 4 && object.box.every(Number.isFinite) &&
  object.box[2] > 0 && object.box[3] > 0;
const contains = ([x, y, w, h], px, py) => px >= x && py >= y && px < x + w && py < y + h;
const bounds = () => ({ left: Infinity, top: Infinity, right: -1, bottom: -1 });
function include(box, x, y) {
  box.left = Math.min(box.left, x);
  box.top = Math.min(box.top, y);
  box.right = Math.max(box.right, x + 1);
  box.bottom = Math.max(box.bottom, y + 1);
}

export async function pptMasterForegroundArtwork(directory, source, canvas, signal) {
  signal.throwIfAborted();
  const { artwork, unavailable } = await artworkMasks(directory, { source }, canvas);
  signal.throwIfAborted();
  const regions = artwork.flatMap(mask => {
    const { width, height, channels } = mask.info;
    const edge = bounds();
    let covered = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (mask.data[(y * width + x) * channels + channels - 1] < 192) continue;
      include(edge, x, y);
      covered++;
    }
    const fraction = covered / (width * height);
    if (fraction < .004 || fraction > .78) return [];
    const sx = canvas[0] / width, sy = canvas[1] / height;
    return [{ id: mask.id, box: [edge.left * sx, edge.top * sy, (edge.right-edge.left)*sx, (edge.bottom-edge.top)*sy], fraction }];
  });
  return { regions, unavailable };
}

function coverEvidence(mask, panel, previous, canvas) {
  const { width, height, channels } = mask.info;
  const sx = canvas[0] / width, sy = canvas[1] / height;
  const art = bounds(), overlap = bounds();
  let pixels = 0, covered = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (mask.data[(y * width + x) * channels + channels - 1] < 192) continue;
    pixels++;
    include(art, x, y);
    const px = (x + .5) * sx, py = (y + .5) * sy;
    if (!contains(panel, px, py) || previous.some(box => contains(box, px, py))) continue;
    covered++;
    include(overlap, x, y);
  }
  // A panel must newly hide a material part of an identified artwork.
  // Ignore tiny or fringe overlap even when a rectangular envelope intersects.
  if (covered < pixels * .30 || covered < width * height * .02) return;
  const toCanvas = ({ left, top, right, bottom }) =>
    [left * sx, top * sy, (right - left) * sx, (bottom - top) * sy].map(Math.round);
  return { artwork: mask.id, artworkBox: toCanvas(art), overlapBox: toCanvas(overlap),
    newlyCoveredPercent: Math.round(1000 * covered / pixels) / 10 };
}

/** Runs only for an automatic repair. Boxes are in the author tool's canvas units. */
export async function inspectPptMasterRepair(directory, page, exported, canvas, signal) {
  const repairedSeries = new Set(page.objects.filter(object => object.kind === 'trend')
    .flatMap(object => object.series));
  const trendIssues = (exported?.objects ?? []).flatMap((object, index) =>
    object.kind === 'trend' && object.series.some(series => !repairedSeries.has(series))
      ? [{ type: 'trend-repair-kind', page: page.page, object: index + 1, series: object.series,
        issue: '返修需保留原趋势图和母稿数据系列。标签过挤时可设置 labelLayout 为 spaced，或拉开趋势图的版面，不要换成表格。' }]
      : []);
  const canvasArea = canvas[0] * canvas[1];
  const previous = exported?.source === page.source ? exported.objects.filter(solidPanel).map(object => object.box) : [];
  const panels = page.objects.flatMap((object, index) =>
    solidPanel(object) && object.box[2] * object.box[3] >= canvasArea / 4 &&
    !previous.some(box => box.every((value, i) => value === object.box[i]))
      ? [{ object: index + 1, box: object.box }] : []);
  if (!panels.length) return { issues: trendIssues, warnings: [] };
  signal?.throwIfAborted();
  const { artwork, unavailable } = await artworkMasks(directory, page, canvas);
  signal?.throwIfAborted();
  const issues = panels.flatMap(panel => artwork.flatMap(mask => {
    const evidence = coverEvidence(mask, panel.box, previous, canvas);
    return evidence ? [{ type: 'template-artwork-covered', page: page.page, sourcePage: page.source, ...panel, ...evidence,
      issue: '新增不透明底板会盖住原模板装饰。可移入净区、改字色、缩小衬底或换源页。' }] : [];
  }));
  const warnings = unavailable ? [{ page: page.page, sourcePage: page.source,
    issue: '部分原模板装饰无法确认，请结合源页预览检查新增底板。' }] : [];
  return { issues: [...trendIssues, ...issues], warnings };
}
