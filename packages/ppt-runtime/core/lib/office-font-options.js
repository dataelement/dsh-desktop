import path from 'node:path';
// Keep the Office engine's metric-compatible defaults and explicit CJK aliases.
// Exact installed source faces take priority over every fallback in these groups.
const sansCjk=['Microsoft YaHei','Microsoft YaHei UI','微软雅黑','PingFang SC','Noto Sans CJK SC','Noto Sans SC','Source Han Sans SC','SimHei','黑体','Heiti SC','STHeiti'];
// Fontconfig aliases are emitted for each group's first family. Give Office's
// full/PostScript PingFang face names their own groups: listing them only as
// alternatives leaves absent source faces falling back to Latin glyphs. Keep
// the source name first so an installed exact face still wins; substitutions
// preserve CJK advances without claiming identical source weight metrics.
const pingFangAliases=['PingFang SC Semibold','PingFangSC-Semibold','PingFang SC Regular','PingFangSC-Regular','PingFang SC Light','PingFangSC-Light'];
export const templateOfficeFontOptions={
  initialFontFamilies:['Microsoft YaHei','PingFang SC','Noto Sans CJK SC'],
  fontFallbacks:[
    ...pingFangAliases.map(face=>[face,'PingFang SC','Heiti SC','STHeiti','Noto Sans CJK SC',...sansCjk]),
    ['Calibri','Carlito'],
    ['Calibri Light','Carlito','Calibri'],
    ['Cambria','Caladea'],
    ['宋体','SimSun','NSimSun','Songti SC','STSong','Noto Serif CJK SC','Noto Serif SC','Source Han Serif SC'],
    ['黑体','SimHei','Heiti SC','STHeiti','Noto Sans CJK SC','Noto Sans SC','Source Han Sans SC'],
    ['微软雅黑','Microsoft YaHei','Microsoft YaHei UI','PingFang SC','Noto Sans CJK SC','Noto Sans SC'],
    ['微软雅黑 Light','微软雅黑Light','Microsoft YaHei Light','Microsoft YaHei UI Light',...sansCjk],
    ['等线','等线 Light','DengXian','DengXian Light',...sansCjk],
    ['楷体','KaiTi','Kaiti SC','STKaiti','LXGW WenKai'],
    ['仿宋','FangSong','STFangsong','Songti SC','Noto Serif CJK SC'],
    ['sans-serif','Arial','Liberation Sans','Helvetica','DejaVu Sans','Calibri','Calibri Light','Carlito',...sansCjk],
    ['serif','Times New Roman','Liberation Serif','Times','DejaVu Serif','Cambria','Caladea','SimSun','NSimSun','宋体','Songti SC','STSong','Noto Serif CJK SC','Noto Serif SC','Source Han Serif SC'],
    ['monospace','Courier New','Liberation Mono','DejaVu Sans Mono','Menlo','Monaco','Courier','NSimSun','Noto Sans Mono CJK SC',...sansCjk]
  ]
};

/** Optional explicit inventory for controlled local rendering. No system font files are changed. */
export function officePreviewFontOptions(env=process.env) {
  if(!env.DSH_PPT_FONT_DIRECTORIES)return templateOfficeFontOptions;
  let directories;
  try {directories=JSON.parse(env.DSH_PPT_FONT_DIRECTORIES);}catch{throw new Error('DSH_PPT_FONT_DIRECTORIES must be a JSON array of absolute font directories');}
  if(!Array.isArray(directories)||!directories.length||directories.length>32||directories.some(p=>typeof p!=='string'||!path.isAbsolute(p)||p.includes('\0')))throw new Error('DSH_PPT_FONT_DIRECTORIES must contain 1–32 absolute font directories');
  return {...templateOfficeFontOptions,fontDirectories:[...new Set(directories)]};
}
