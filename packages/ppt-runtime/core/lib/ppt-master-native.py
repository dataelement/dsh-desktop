"""DSH's bounded authoring adapter for the PPT Master native round trip."""
from collections import Counter
from copy import deepcopy
from hashlib import sha256
from io import BytesIO
import json
import math
import os
import posixpath
import re
import sys
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from xml.dom import minidom
from xml.etree import ElementTree as ET

SVG = 'http://www.w3.org/2000/svg'
P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
C = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
SHADE = re.compile(r'^#[0-9a-fA-F]{6}$')
SLOT = re.compile(r'^slide:(\d+)$')
HAN = re.compile(r'[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]')
ET.register_namespace('', SVG)

PPT_MASTER_SCRIPTS = os.environ.get('DSH_PPT_MASTER_SCRIPTS')
if PPT_MASTER_SCRIPTS:
    sys.path.insert(0, PPT_MASTER_SCRIPTS)
    from svg_to_pptx.drawingml.elements import estimate_single_line_text_frame_width
else:
    estimate_single_line_text_frame_width = None


class LayoutIssue(ValueError):
    def __init__(self, message, **details):
        super().__init__(message)
        self.details = details


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def save(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')


def norm(text):
    return re.sub(r'\s+', '', text)


def normal_copy(source, target, max_slides):
    changed = []
    with ZipFile(source) as src, ZipFile(target, 'w', ZIP_DEFLATED) as dst:
        members=src.infolist()
        page_count=sum(re.fullmatch(r'ppt/slides/slide\d+\.xml', item.filename) is not None for item in members)
        names=[item.filename for item in members]
        if not 1 <= page_count <= int(max_slides) or len(names)!=len(set(names)) or len(names)>3500 or sum(item.file_size for item in members)>210*1024*1024 or any(
            name.startswith('/') or '..' in name.split('/') or '\\' in name for name in names):
            raise ValueError('模板 ZIP 资源与幻灯片范围无效')
        for item in members:
            if item.is_dir():
                continue
            body = src.read(item)
            if re.match(r'^ppt/(slides/slide|slideLayouts/slideLayout|slideMasters/slideMaster)\d+\.xml$', item.filename):
                root = ET.fromstring(body)
                ids = list(root.iter(f'{{{P}}}cNvPr'))
                used = {int(x.get('id')) for x in ids}
                seen = set()
                fixes = []
                for x in ids:
                    old = int(x.get('id'))
                    if old in seen:
                        new = max(used) + 1
                        # Referenced duplicate IDs have ambiguous ownership.
                        if any(el.get('spid') == str(old) or
                               (el.tag.rsplit('}', 1)[-1] in ('stCxn', 'endCxn') and el.get('id') == str(old)) for el in root.iter()):
                            raise ValueError(f'{item.filename}: referenced duplicate shape ID {old}')
                        x.set('id', str(new))
                        used.add(new)
                        fixes.append((old, new))
                    seen.add(old)
                if fixes:
                    # Change exact id bytes, preserving original namespace declarations and extension parts.
                    matches = list(re.finditer(rb'<(?:[\w.-]+:)?cNvPr\b[^>]*\bid\s*=\s*["\x27](\d+)["\x27]', body))
                    if len(matches) != len(ids):
                        raise ValueError(f'{item.filename}: shape ID compatibility repair could not be localized')
                    replacements = [(*match.span(1), el.get('id').encode('ascii'))
                                    for match, el in zip(matches, ids) if match.group(1) != el.get('id').encode('ascii')]
                    if len(replacements) != len(fixes):
                        raise ValueError(f'{item.filename}: shape ID compatibility repair mismatch')
                    for begin, end, replacement in reversed(replacements):
                        body = body[:begin] + replacement + body[end:]
                    changed.append({'part': item.filename, 'ids': fixes})
            dst.writestr(item, body)
    print(json.dumps(changed, ensure_ascii=False))


def svg_paths(workspace):
    return sorted((workspace / 'authoring-svg-flat').glob('slide_*.svg'))


def svg_rgb(value):
    return value.upper() if value and SHADE.fullmatch(value) else None


def dominant_color(values):
    counts = Counter(value for value in values if value).most_common(1)
    return counts[0][0] if counts else None


def source_table_colors(root):
    for node in root.iter(f'{{{SVG}}}metadata'):
        if not node.text or 'ppt-master.semantic-table.v2' not in node.text:
            continue
        table = json.loads(node.text)
        rows = table.get('rows', [])
        if table.get('schema') != 'ppt-master.semantic-table.v2' or len(rows) < 2:
            continue
        defaults = table.get('defaults', {})
        cell_defaults = defaults.get('cell', {})
        run_color = svg_rgb(defaults.get('run', {}).get('color'))

        def fill(row):
            return dominant_color(svg_rgb(cell.get('fill', cell_defaults.get('fill'))) for cell in row)

        def ink(row):
            return dominant_color(svg_rgb(run.get('color')) or run_color
                                  for cell in row for paragraph in cell.get('paragraphs', [])
                                  for run in paragraph.get('runs', [])) or run_color

        header, background = fill(rows[0]), fill(rows[1])
        if not header or not background:
            continue
        # Borrow recurring row colors and typical separator styles without
        # inheriting the original table's dimensions or sample data.
        body_fills = [fill(row) for row in rows[1:]]
        alternate = body_fills[1] if len(body_fills) > 1 else None
        band = (alternate and alternate != background and
                all(value == (alternate if i % 2 else background) for i, value in enumerate(body_fills)))
        borders = {}
        for side in ('left', 'right', 'top', 'bottom'):
            options = []
            for row in rows[1:]:
                for cell in row:
                    border = cell.get('borders', {}).get(side, cell_defaults.get('borders', {}).get(side, {}))
                    if border.get('style') == 'none':
                        options.append(('none',))
                    elif (border.get('style') == 'solid' and svg_rgb(border.get('color')) and
                          isinstance(border.get('width'), (int, float)) and 0 < border['width'] <= 12):
                        options.append(('solid', svg_rgb(border['color']), border['width']))
            if options:
                style, *paint = Counter(options).most_common(1)[0][0]
                borders[side] = {'style': style, **(dict(zip(('color', 'width'), paint)))}
        return {'header': header, 'background': background,
                'header_ink': ink(rows[0]), 'ink': ink(rows[1]), 'borders': borders,
                **({'alternate': alternate} if band else {})}
    return None


def color_mix(background, ink, amount):
    channels = (round(int(background[i:i+2], 16) * (1-amount) + int(ink[i:i+2], 16) * amount)
                for i in (1, 3, 5))
    return '#' + ''.join(f'{channel:02X}' for channel in channels)


def source_page_colors(root, background):
    base = svg_rgb(background)
    if not base:
        return None
    paints = []
    for text in root.iter(f'{{{SVG}}}text'):
        for run in (text, *text.iterfind(f'.//{{{SVG}}}tspan')):
            paint = svg_rgb(run.get('fill', text.get('fill')))
            if paint and ''.join(run.itertext()).strip() and contrast_ratio(paint, base) >= 3:
                try:
                    size = float(run.get('font-size', text.get('font-size', 0)))
                except ValueError:
                    size = 0
                channels = [int(paint[i:i+2], 16) for i in (1, 3, 5)]
                paints.append((size, paint, max(channels) - min(channels) >= 35))
    if not paints:
        return None
    accents = [(size, paint) for size, paint, accented in paints if accented]
    neutrals = [(size, paint) for size, paint, accented in paints if not accented]
    header = max(accents or neutrals)[1]
    ink = max(neutrals)[1] if neutrals else readable_ink(header, base, 12, False)[0]
    body = color_mix(base, ink, .045)
    separator = {'style': 'solid', 'color': color_mix(base, ink, .22), 'width': .8}
    return {'header': header, 'background': body, 'alternate': base, 'ink': ink,
            'header_ink': readable_ink(base, header, 12, True)[0],
            'borders': {'left': {'style': 'none'}, 'right': {'style': 'none'},
                        'top': separator, 'bottom': separator}}


def read_roster(workspace):
    result = []
    for index, file in enumerate(svg_paths(workspace), 1):
        root = ET.parse(file).getroot()
        width, height = [float(root.get(key)) for key in ('width', 'height')]
        objects = []
        for child in root:
            match = SLOT.match(child.get('data-pptx-source-ref', ''))
            if not match:
                continue
            texts = [''.join(t.itertext()).strip() for t in child.iter(f'{{{SVG}}}text')]
            text = ' '.join(t for t in texts if t)
            has_geo = any(x.tag.split('}')[-1] in ('rect', 'path', 'line', 'polygon', 'ellipse') for x in child.iter())
            kind = child.get('data-pptx-replace-with')
            if kind not in ('table','chart'):
                if text:
                    kind = 'text'
                elif child.get('data-pptx-source-proxy'):
                    kind = 'proxy'
                elif child.find(f'.//{{{SVG}}}image') is not None:
                    kind = 'image'
                else:
                    kind = 'shape' if has_geo else 'other'
            bounds = child.get('data-pptx-frame', '')
            box = [round(float(x)) for x in bounds.split()] if bounds else None
            visual = next((x for x in child if x.get('fill', 'none') != 'none'), None)
            fill = visual.get('fill') if visual is not None else None
            stroke = next((x.get('stroke') for x in child if x.get('stroke', 'none') != 'none'), None)
            objects.append([int(match.group(1)), kind, box, text[:76] or None, fill or stroke])
        background = root[0].get('fill') if len(root) and root[0].tag == f'{{{SVG}}}rect' else None
        result.append({'source': index, 'canvas': [width, height], 'background': background, 'objects': objects,
                       'tableColors': source_table_colors(root), 'pageColors': source_page_colors(root, background)})
    print(json.dumps(result, ensure_ascii=False))


def items(page):
    values = {'t': page['title']}
    values.update({f'b{i}': x['text'] for i, x in enumerate(page.get('blocks', []), 1)})
    for i, series in enumerate(page.get('series', []), 1):
        values.update({f's{i}h{j}': v for j, v in enumerate(series['columns'], 1)})
        for row, cells in enumerate(series['rows'], 1):
            values.update({f's{i}r{row}c{j}': v for j, v in enumerate(cells, 1)})
    return values


def add(parent, tag, **attrs):
    return ET.SubElement(parent, f'{{{SVG}}}{tag}', {k.replace('_','-'): str(v) for k,v in attrs.items()})


def number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError('坐标、字号与尺寸必须是有限数字')
    return value


def box(x, y, w, h, canvas):
    x, y, w, h = map(number, (x, y, w, h))
    if x < 0 or y < 0 or w <= 0 or h <= 0 or x + w > canvas[0] + .1 or y + h > canvas[1] + .1:
        raise ValueError('对象超出画布')
    return (x,y,w,h)


def color(value):
    if not SHADE.fullmatch(str(value)):
        raise ValueError('颜色须为 #RRGGBB')
    return value.upper()


def text_width(text, size, bold=False):
    if estimate_single_line_text_frame_width:
        return estimate_single_line_text_frame_width([
            {'text': text, 'font_size': size, 'font_weight': '700' if bold else '400'},
        ], include_headroom=False)
    return size * sum(.36 if char.isspace() else 1.09 if ord(char)>0x2ff else .68 for char in text)


def relative_luminance(value):
    channels = [int(value[i:i+2], 16) / 255 for i in (1, 3, 5)]
    linear = [c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4 for c in channels]
    return sum(weight*channel for weight,channel in zip((.2126,.7152,.0722),linear))


def contrast_ratio(ink, background):
    low, high = sorted((relative_luminance(ink), relative_luminance(background)))
    return (high+.05)/(low+.05)


def readable_ink(ink, background, size, bold):
    target=3 if size>=24 or (bold and size>=19) else 4.5
    before=contrast_ratio(ink,background)
    if before>=target:
        return ink,None
    goal=max(('#202224','#FFFFFF','#000000'),key=lambda candidate:contrast_ratio(candidate,background))
    rgb=lambda value:[int(value[i:i+2],16) for i in (1,3,5)]
    start,end=rgb(ink),rgb(goal)
    for step in range(1,11):
        tone='#'+''.join(f'{round(a+(b-a)*step/10):02X}' for a,b in zip(start,end))
        after=contrast_ratio(tone,background)
        if after>=target:
            return tone,{'ink':ink,'background':background,'replacement':tone,'ratio':round(before,2),'newRatio':round(after,2)}
    return ink,None


def overlaps(a,b):
    return min(a[0]+a[2],b[0]+b[2])>max(a[0],b[0]) and min(a[1]+a[3],b[1]+b[3])>max(a[1],b[1])


def contains(a,b):
    return a[0]<=b[0] and a[1]<=b[1] and a[0]+a[2]>=b[0]+b[2] and a[1]+a[3]>=b[1]+b[3]


def painted_region(node, canvas):
    """Resolve only certain solid SVG backgrounds. Unresolved art remains for the render check."""
    tag=node.tag.rsplit('}',1)[-1]
    if tag in ('metadata','defs','line','circle','text'):
        return None
    raw=node.get('data-pptx-frame')
    if tag=='rect':
        raw=' '.join(node.get(key,'0') for key in ('x','y','width','height'))
    try:
        frame=tuple(map(float,raw.split())) if raw else (0,0,*canvas)
        if len(frame)!=4 or min(frame[2:])<=0:
            return None
    except ValueError:
        return (0,0,*canvas),None
    figure=node
    if tag=='g' and node.get('data-pptx-prst')=='rect' and len(node)==1:
        figure=node[0]
    elif tag!='rect':
        return frame,None
    fill=figure.get('fill','none')
    if fill=='none':
        return None
    opaque=all(obj.get(key,'1')=='1' for obj in (node,figure) for key in ('opacity','fill-opacity'))
    regular=all(not obj.get(key) for obj in (node,figure) for key in ('transform','clip-path','mask','filter','style'))
    rounded=tag=='rect' and any(node.get(key,'0') not in ('0','0.0','0px') for key in ('rx','ry'))
    return frame,fill.upper() if opaque and regular and not rounded and SHADE.fullmatch(fill) else None


def overlap_size(a,b):
    return (min(a[0]+a[2],b[0]+b[2])-max(a[0],b[0]),
        min(a[1]+a[3],b[1]+b[3])-max(a[1],b[1]))


def collision_issues(objects):
    """Compare painted footprints in horizontal order, retaining their paint order."""
    candidates=sorted(enumerate(objects),key=lambda item:item[1]['box'][0])
    found={}
    for i,(order,item) in enumerate(candidates):
        bounds=item['box']
        for rank in range(i+1,len(candidates)):
            other_order,other=candidates[rank]
            opposite=other['box']
            if opposite[0]>=bounds[0]+bounds[2]:
                break
            if other['object']==item['object']:
                continue
            a,b=(item,other) if order<other_order else (other,item)
            if a['kind']!='text':
                continue
            shared_w,shared_h=overlap_size(bounds,opposite)
            if shared_w<=0 or shared_h<=0:
                continue
            smaller=min(a['box'][2]*a['box'][3],b['box'][2]*b['box'][3])
            text_area=a['box'][2]*a['box'][3]
            if b['kind']=='text':
                if shared_w<2 or shared_h<min(bounds[3],opposite[3])*.28 or shared_w*shared_h<smaller*.09:
                    continue
                type_='object-text-collision'
                right,left=(other,item)
                spacing=math.ceil(left['box'][0]+left['box'][2]-right['box'][0]+8)
                advice=f'将右侧对象 {right["object"]} 向右移至少 {spacing}px，或将两个对象上下错开。保留两处原文。'
            else:
                if shared_w*shared_h<text_area*.18 or shared_h<2:
                    continue
                type_='object-text-covered'
                bottom=math.ceil(a['box'][1]+a['box'][3]+8)
                kind='表格' if b['kind']=='table' else '色块'
                advice=f'把{kind}对象 {b["object"]} 上边移到 y≥{bottom}px，或将文字对象 {a["object"]} 上移、在{kind}上方排完。'
            key=a['object'],b['object']
            if key not in found or type_=='object-text-covered':
                found[key]={'type':type_,'object':a['object'],'withObject':b['object'],
                    'text':a.get('text'),'withText':b.get('text'),
                    'field':a.get('field'),'withField':b.get('field'),
                    'withKind':b['kind'],'bounds':[round(x,1) for x in a['box']],
                    'withBounds':[round(x,1) for x in b['box']],
                    'overlapPx':[round(shared_w,1),round(shared_h,1)],'issue':advice}
    return list(found.values())


def check_painted_page(root, group, canvas, brand=()):
    layers=[region for node in root if node is not group if (region:=painted_region(node,canvas))]
    issues=[]
    changes=[]
    footprints=[]
    def inspect(parent):
        for node in parent:
            tag=node.tag.rsplit('}',1)[-1]
            if tag=='g':
                frame=node.get('data-dsh-table-box') or node.get('data-dsh-chart-box')
                if frame:
                    footprints.append({'object':int(node.get('data-dsh-object')),'kind':'table',
                        'box':tuple(map(float,frame.split()))})
                inspect(node)
            elif tag=='text':
                text=node.text or ''
                x,y,size=map(float,(node.get('x'),node.get('y'),node.get('font-size')))
                bold=node.get('font-weight')=='700'
                width=text_width(text,size,bold)
                available=float(node.get('data-pptx-frame').split()[2])
                info={'object':int(node.get('data-dsh-object')),'text':text[:96]}
                if node.get('data-dsh-field'):
                    info['field']=node.get('data-dsh-field')
                if node.get('data-dsh-row'):
                    info.update(row=int(node.get('data-dsh-row')),column=int(node.get('data-dsh-column')))
                if width>available+max(1,available*.02):
                    issues.append({**info,'type':'component-width','availablePx':round(available,1),
                        'requiredPx':round(width,1),'issue':'实际组件文字框过窄。请加宽字段所在组件、分行或换成合适的组件。'})
                    continue
                if not text.strip():
                    continue
                align=node.get('text-anchor')
                left=x-width if align=='end' else x-width/2 if align=='middle' else x
                footprints.append({**info,'kind':'text','box':(left,y-size*.78,width,size*.9)})
                if node.get('data-dsh-row'):
                    continue
                glyphs=(left,y-size*.92,width,size*1.12)
                for frame,fill in reversed(layers):
                    if not overlaps(frame,glyphs):
                        continue
                    if fill and contains(frame,glyphs):
                        tone,adjustment=readable_ink(node.get('fill'),fill,size,bold)
                        if adjustment:
                            node.set('fill',tone)
                            changes.append({**info,**adjustment})
                    break
            elif region:=painted_region(node,canvas):
                layers.append(region)
                frame,fill=region
                if node.get('data-dsh-object') and fill:
                    footprints.append({'object':int(node.get('data-dsh-object')),'kind':'rect','box':frame})
    inspect(group)
    collisions=collision_issues(footprints)
    for item in footprints:
        for protected in brand:
            # Thin boundaries may touch, but glyphs, tables and opaque fills
            # may not cross the protected interior.
            if min(overlap_size(item['box'],protected))>1:
                collisions.append({'type':'brand-covered','object':item['object'],
                    'brandBox':protected,'objectBox':item['box'],
                    'issue':'新增组件侵入品牌保护区，请移开组件或换用合适的源页。'})
                break
    return issues+collisions,changes


def add_text(group, value, x, y, w, size, paint, bold, align, canvas):
    # y is the first baseline. Give both Office and the SVG checker a real frame.
    y, size, w = map(number, (y, size, w))
    if not 10 <= size <= 108:
        raise ValueError('字号范围 10 到 108 px')
    if align not in ('start', 'middle', 'end'):
        raise ValueError('文字对齐必须为 start/middle/end')
    left = x - w if align == 'end' else x - w / 2 if align == 'middle' else x
    top = max(0, y - size * 1.4)
    height = min(size * 2.1, canvas[1] - top)
    box(left, top, w, height, canvas)
    if len(value) > 800 or '<' in value and value.startswith('<svg'):
        raise ValueError('单块文案过长')
    el = add(group, 'text', x=x, y=y, font_size=size, font_family='Arial, Microsoft YaHei',
             fill=color(paint), font_weight=700 if bold else 400, text_anchor=align,
             data_pptx_frame=f'{left} {top} {w} {height}', data_pptx_text_baseline='metrics-v1')
    el.text = value
    return el


def parse_value(raw):
    if not re.fullmatch(r'\d+(?:\.\d+)?%?', raw.strip()):
        raise ValueError(f'柱形数据不是明确可比数值: {raw}')
    return float(raw.rstrip('%'))


def add_bars(root, fields, obj, canvas):
    x,y,w,h = box(*obj['box'], canvas)
    labels, refs = obj['labels'], obj['values']
    if len(labels) != len(refs) or not 2 <= len(refs) <= 12:
        raise ValueError('条形图须提供对应的标签、数值引用')
    if any(re.fullmatch(r's\d+r\d+c1', label) is None or
           re.fullmatch(label[:-1]+r'[2-8]', ref) is None for label,ref in zip(labels,refs)):
        raise ValueError('条形图的标签和数值须引用同一行，避免把数值配给其他类别')
    values = [parse_value(fields[k]) for k in refs]
    units = {fields[k].strip().endswith('%') for k in refs}
    if len(units) != 1:
        raise ValueError('同一条形图的单位不一致')
    maxval = 100 if True in units else max(values)
    if maxval <= 0 or any(v > maxval for v in values):
        raise ValueError('条形图比例无效')
    step = h / len(refs)
    size = min(22, max(12, step * .40))
    label_w, value_w = max(60,w*.23), max(48,w*.17)
    track_x, track_w = x + label_w + 10, w-label_w-value_w-20
    if track_w < 30:
        raise ValueError('条形图区太窄')
    for i,(label,ref,val) in enumerate(zip(labels,refs,values)):
        top = y+i*step+step*.25
        bar_h = max(3,min(step*.36,24))
        add(root,'rect',x=track_x,y=top,width=track_w,height=bar_h,fill=color(obj.get('track','#E6E3DE')))
        if val > 0:
            add(root,'rect',x=track_x,y=top,width=track_w*val/maxval,height=bar_h,fill=color(obj['accent' if i==0 else 'ink']))
        baseline = top + max(bar_h*.75,size*.74)
        add_text(root,fields[label],x,baseline,label_w,size,obj['ink'],True,'start',canvas).set('data-dsh-field',label)
        add_text(root,fields[ref],x+w,baseline,value_w,size,obj['ink'],True,'end',canvas).set('data-dsh-field',ref)
    return set(labels+refs)


def trend_rows(fields, obj):
    if len(obj['series'])!=1:
        raise ValueError('趋势图绑定一张数据矩阵')
    prefix=f"s{obj['series'][0]}"
    count=sum(key.startswith(prefix+'h') for key in fields)
    data=[]
    i=1
    while prefix+f'r{i}c1' in fields:
        data.append([prefix+f'r{i}c{j}' for j in range(1,count+1)])
        i+=1
    if count not in (2,3) or not 2<=len(data)<=12 or ('inks' in obj and len(obj['inks'])!=count-1):
        raise ValueError('趋势图需要2–12期、最多2个百分比系列')
    return [prefix+f'h{j}' for j in range(1,count+1)], data


def trend_value(label):
    if label in ('—','–','-'):
        return None
    if not label.endswith('%'):
        raise ValueError('趋势值必须使用同一百分比口径')
    value=parse_value(label)
    if value>100:
        raise ValueError('趋势值超出百分比区间')
    return value


def add_trend(root, fields, obj, canvas):
    x,y,w,h=box(*obj['box'],canvas)
    if w<380 or h<245:
        raise ValueError('趋势图区至少 380×245 px')
    headers,data=trend_rows(fields,obj)
    count=len(headers)
    ink=color(obj.get('ink','#111111'))
    tones=list(map(color,obj['inks']))
    grid=color(obj.get('grid','#CBC8C0'))
    spaced=obj.get('labelLayout')=='spaced'
    left=x+42
    right=x+w-26
    top=y+57
    bottom=y+h-62
    step=(right-left)/(len(data)-1)
    for value in (0,25,50,75,100):
        tick=bottom-(bottom-top)*value/100
        add(root,'line',x1=left-10,y1=tick,x2=right+9,y2=tick,stroke=grid,stroke_width=1)
        add_text(root,str(value),left-(23 if spaced else 13),tick+4,30,11,ink,False,'end',canvas)
    # Keep the axis title below both the year labels and the missing-value marks.
    if spaced:
        add_text(root,fields[headers[0]],(left+right)/2,bottom+59,90,12,ink,False,'middle',canvas)
    else:
        add_text(root,fields[headers[0]],left-15,bottom+23,36,12,ink,False,'end',canvas)
    covered=set(headers)
    for n,row in enumerate(data):
        add_text(root,fields[row[0]],left+step*n,bottom+23,48,13,ink,True,'middle',canvas)
        covered.update(row)
    for j, tone in enumerate(tones,1):
        label_x=left+(j-1)*min(224,w*.43)
        add(root,'line',x1=label_x,y1=y+17,x2=label_x+24,y2=y+17,stroke=tone,stroke_width=3)
        add_text(root,fields[headers[j]],label_x+30,y+22,min(198,w*.35),15,ink,True,'start',canvas)
        points=[]
        last=None
        for n,row in enumerate(data):
            label=fields[row[j]]
            px=left+step*n
            value=trend_value(label)
            if value is None:
                add_text(root,label,px,bottom+43,28,12,ink,False,'middle',canvas)
                last=None
                continue
            py=bottom-(bottom-top)*value/100
            if last:
                el=add(root,'line',x1=last[0],y1=last[1],x2=px,y2=py,stroke=tone,stroke_width=3)
                if j>1:el.set('stroke-dasharray','6 4')
            points.append((px,py,label))
            last=(px,py)
        for px,py,label in points:
            add(root,'circle',cx=px,cy=py,r=3.8,fill=tone)
            label_x=px
            if spaced:
                if px==left:
                    label_x+=min(16,step/3)
                elif px>=right-.1:
                    label_x-=min(10,step/3)
            add_text(root,label,label_x,py-10 if j==1 else py+19,52,13,tone,True,'middle',canvas)
    return covered


def native_trend_data(fields,obj):
    headers,rows=trend_rows(fields,obj)
    categories=[fields[row[0]] for row in rows]
    series=[]
    labels=[]
    for column,header in enumerate(headers[1:],1):
        literal=[fields[row[column]] for row in rows]
        values=[trend_value(value) for value in literal]
        if all(value is None for value in values):
            raise ValueError('原生趋势图的每个系列至少需要一个有效数据点')
        places=max((len(value[:-1].partition('.')[2]) for value in literal if value.endswith('%')),default=0)
        series.append({'name':fields[header],
            'values':[value/100 if value is not None else None for value in values]})
        labels.append('0'+('.'+'0'*places if places else '')+'%')
    return headers,rows,categories,series,labels


def chart_background(root, obj, canvas=None):
    cbox = obj.get('box')
    if cbox and len(cbox) == 4:
        cx, cy, cw, ch = map(float, cbox)
        carea = cw * ch
        authored_bg = None
        for idx, child in enumerate(root):
            if idx == 0 or child.get('data-pptx-source-ref') or child.get('data-icon'):
                continue
            for rect in child.iter(f'{{{SVG}}}rect'):
                fill = svg_rgb(rect.get('fill'))
                if not fill:
                    continue
                try:
                    op = float(rect.get('fill-opacity', rect.get('opacity', '1')))
                    rx, ry, rw, rh = (float(rect.get(k, '0')) for k in ('x', 'y', 'width', 'height'))
                except ValueError:
                    continue
                if op < 0.7 or rw <= 0 or rh <= 0:
                    continue
                inter = max(0.0, min(cx+cw, rx+rw) - max(cx, rx)) * max(0.0, min(cy+ch, ry+rh) - max(cy, ry))
                if carea > 0 and inter >= carea * 0.6:
                    authored_bg = fill
        if authored_bg:
            return authored_bg
    explicit = svg_rgb(obj.get('chartBackground'))
    if explicit:
        return explicit
    if len(root) and root[0].tag == f'{{{SVG}}}rect':
        bg = svg_rgb(root[0].get('fill'))
        if bg:
            return bg
    return '#FFFFFF'


def resolve_chart_colors(obj, background, default_ink, default_grid, adjustments=None):
    base = color(background)
    req_ink = color(obj.get('ink') or default_ink)
    ink, ink_change = readable_ink(req_ink, base, 12, False)
    if ink_change and adjustments is not None:
        adjustments.append({'object': obj['id'], 'part': 'chart-ink', **ink_change})

    req_grid = color(obj.get('grid') or default_grid)
    grid = req_grid
    grid_ratio = contrast_ratio(req_grid, base)
    if grid_ratio < 1.3 or grid_ratio > 3.0:
        grid = next(
            (tone for amt in (0.18, 0.24, 0.30, 0.36)
             if 1.3 <= contrast_ratio(tone := color_mix(base, ink, amt), base) <= 2.6),
            color_mix(base, ink, 0.25),
        )
        if adjustments is not None:
            adjustments.append({
                'object': obj['id'], 'part': 'chart-grid', 'ink': req_grid, 'background': base,
                'replacement': grid, 'ratio': round(grid_ratio, 2),
                'newRatio': round(contrast_ratio(grid, base), 2),
            })

    goal = max(('#202224', '#FFFFFF', '#000000'), key=lambda c: contrast_ratio(c, base))
    accent = svg_rgb(obj.get('templateAccent'))
    tones = []
    for index, raw_tone in enumerate(obj['inks']):
        tone = color(raw_tone)
        before = contrast_ratio(tone, base)
        if before < 3.0:
            replacement = None
            if accent and accent not in tones and contrast_ratio(accent, base) >= 3.0:
                replacement = accent
            else:
                rgb = lambda v: [int(v[i:i+2], 16) for i in (1, 3, 5)]
                start, end = rgb(tone), rgb(goal)
                for step in range(1, 11):
                    cand = '#' + ''.join(f'{round(a + (b - a) * step / 10):02X}' for a, b in zip(start, end))
                    if contrast_ratio(cand, base) >= 3.5:
                        replacement = cand
                        break
                if replacement is None:
                    replacement = '#5BC0EB' if goal == '#FFFFFF' else '#1D688A'
            if adjustments is not None:
                adjustments.append({
                    'object': obj['id'], 'part': f'chart-series-{index+1}', 'ink': tone,
                    'background': base, 'replacement': replacement,
                    'ratio': round(before, 2), 'newRatio': round(contrast_ratio(replacement, base), 2),
                })
            tone = replacement
        tones.append(tone)
    return ink, grid, tones


def add_native_trend(root,fields,obj,canvas,adjustments=None):
    x,y,w,h=box(*obj['box'],canvas)
    if w<380 or h<245:
        raise ValueError('原生趋势图区至少 380×245 px')
    headers,rows,categories,series,labels=native_trend_data(fields,obj)
    background=chart_background(root,obj)
    ink,grid,tones=resolve_chart_colors(obj,background,'#111111','#CBC8C0',adjustments)
    for index,(line,tone,fmt) in enumerate(zip(series,tones,labels)):
        label_color=tone if contrast_ratio(tone,background)>=4.5 else ink
        data_labels={'show_value':True,'position':'above' if index==0 else 'best_fit',
                     'number_format':fmt,'font_size':12,'color':label_color}
        if obj.get('endpointLabels'):
            points=[i for i,value in enumerate(line['values']) if value is not None]
            data_labels.pop('show_value')
            data_labels['points']=[{'idx':i} for i in sorted({points[0],points[-1]})]
        line.update(color=tone,line_width=2.4,data_labels=data_labels)
    marker=add(root,'g',data_pptx_replace_with='chart',data_pptx_native_authority='json',
               data_dsh_chart_box=f'{x} {y} {w} {h}')
    meta=add(marker,'metadata',type='application/json')
    all_vals=[v for line in series for v in line['values'] if v is not None]
    y_min, y_max, major_unit = 0, 1, .25
    if all_vals:
        lo, hi = min(all_vals), max(all_vals)
        if lo >= 0.50 and (hi - lo) <= 0.25:
            y_min = max(0.0, math.floor((lo - 0.04) * 20) / 20)
            y_max = min(1.0, math.ceil((hi + 0.03) * 20) / 20)
            if y_max - y_min < 0.10:
                y_min = max(0.0, round(y_max - 0.15, 2))
            major_unit = 0.05 if (y_max - y_min) <= 0.25 else 0.10
    meta.text=json.dumps({
        'name':obj['id'],'type':'line','x':x,'y':y,'width':w,'height':h,
        'categories':categories,'series':series,'line_style':'lineMarker','marker_size':6,
        'show_legend':True,'legend_position':'top',
        'axes':{'value':{'minimum':y_min,'maximum':y_max,'major_unit':major_unit,'number_format':'0%','major_gridlines':True}},
        'axis_titles':{'category':fields[headers[0]]},
        'style':{'colors':tones,'text_color':ink,
                 'grid_color':grid,'axis_font_size':12,'legend_font_size':13}
    },ensure_ascii=False)
    return set(headers).union(*(set(row) for row in rows))


def native_category_data(fields, obj):
    headers, rows = trend_rows(fields, obj)
    literals = [fields[key].strip() for row in rows for key in row[1:] if fields[key].strip() not in ('—', '–', '-')]
    is_percent = literals[0].endswith('%')
    places = max(len(value.rstrip('%').partition('.')[2]) for value in literals)
    number_format = '#,##0' + ('.' + '0'*places if places else '') + ('%' if is_percent else '')
    series = []
    for index, header in enumerate(headers[1:], 1):
        values = []
        for row in rows:
            raw = fields[row[index]].strip()
            if raw in ('—', '–', '-'):
                values.append(None)
            else:
                value = float(raw.replace(',', '').replace('−', '-').rstrip('%'))
                values.append(value/100 if is_percent else value)
        series.append({'name': fields[header], 'values': values})
    return headers, rows, [fields[row[0]] for row in rows], series, number_format


def add_native_category_chart(root, fields, obj, canvas, adjustments=None):
    x,y,w,h=box(*obj['box'],canvas)
    headers, rows, categories, series, number_format = native_category_data(fields,obj)
    is_bar=obj['chartType']=='bar'
    if w<300 or h<195 or (is_bar and h<120+22*len(rows)) or (not is_bar and w<110+40*len(rows)):
        raise ValueError('图表净区不足，请扩大图幅或换版，保持类目和数值可读')
    background=chart_background(root,obj)
    ink,grid,tones=resolve_chart_colors(obj,background,'#172E46','#D1D5DB',adjustments)
    for values,tone in zip(series,tones):
        values.update(color=tone, number_format=number_format)
    all_values=[v for s in series for v in s['values'] if v is not None]
    val_axis={'number_format':number_format,'major_gridlines':True}
    if all_values and min(all_values)>=0:
        val_axis['minimum']=0
    marker=add(root,'g',data_pptx_replace_with='chart',data_pptx_native_authority='json',
               data_dsh_chart_box=f'{x} {y} {w} {h}')
    meta=add(marker,'metadata',type='application/json')
    meta.text=json.dumps({
        'name':obj['id'],'type':obj['chartType'],'x':x,'y':y,'width':w,'height':h,
        'categories':categories,'series':series,'grouping':'clustered',
        'show_legend':len(series)>1,'legend_position':'top',
        'axes':{'value':val_axis},
        'axis_titles':{'category':fields[headers[0]],'value':obj['axisTitle']},
        'data_labels':{'show_value':True,'position':'outside_end','number_format':number_format,'font_size':13,'color':ink},
        'style':{'colors':tones,'text_color':ink,
                 'grid_color':grid,'axis_font_size':13,'legend_font_size':13}
    },ensure_ascii=False)
    return set(headers).union(*(set(row) for row in rows))


def add_cards(root,fields,obj,canvas):
    x,y,w,h=box(*obj['box'],canvas)
    index=obj['series']
    prefix=f's{index}'
    columns=[key for key in fields if key.startswith(prefix+'h')]
    rows=[]
    while prefix+f'r{len(rows)+1}c1' in fields:
        rows.append([prefix+f'r{len(rows)+1}c{col}' for col in range(1,len(columns)+1)])
    count=obj['columns']
    size=number(obj.get('size',16))
    if count not in (2,3,4) or not 2<=len(rows)<=8 or not 13<=size<=26:
        raise ValueError('卡片支持 2–8 项、2–4 列，正文至少 13 px')
    gap=12
    card_w=(w-gap*(count-1))/count
    row_count=math.ceil(len(rows)/count)
    card_h=(h-gap*(row_count-1))/row_count
    ink,_=readable_ink(color(obj['ink']),color(obj['background']),size,False)
    header_ink,_=readable_ink(color(obj['header_ink']),color(obj['header']),size,True)
    for i,row in enumerate(rows):
        cx,cy=x+(i%count)*(card_w+gap),y+(i//count)*(card_h+gap)
        add(root,'rect',x=cx,y=cy,width=card_w,height=card_h,fill=color(obj['background']))
        lines=wrap_cell(fields[row[0]],card_w-20,size,True)
        bar_h=len(lines)*size*1.25+12
        add(root,'rect',x=cx,y=cy,width=card_w,height=bar_h,fill=color(obj['header']))
        for j,line in enumerate(lines):
            add_text(root,line,cx+10,cy+size+4+j*size*1.25,card_w-20,size,header_ink,True,'start',canvas)
        baseline=cy+bar_h+size+5
        for header,ref in zip(columns[1:],row[1:]):
            for key in (header,ref):
                for line in wrap_cell(fields[key],card_w-20,size,key==header):
                    if baseline>cy+card_h-5:
                        raise LayoutIssue('卡片容量不足，请换较宽布局、减少列数或选择更适合内容的组件',type='component-width',field=ref)
                    add_text(root,line,cx+10,baseline,card_w-20,size,ink,key==header,'start',canvas).set('data-dsh-field',key)
                    baseline+=size*1.2
            baseline+=3
    # A single visible first-column label carries the series header.
    caption=fields[columns[0]]
    if text_width(caption,size)>w:
        raise ValueError('卡片表头过宽')
    add_text(root,caption,x,y-6,w,size,ink,True,'start',canvas)
    return set(columns).union(*(set(row) for row in rows))


def wrap_cell(value, width, font_size, bold=False, protected=()):
    def measure(char):
        if char.isspace():return .36 * font_size
        return font_size * (1.09 if ord(char)>0x2ff else .68)
    result=[]
    rest=value
    offset=0
    while rest:
        used=0
        cut=0
        breakable=0
        for i,char in enumerate(rest):
            used+=measure(char)
            if used>width:break
            cut=i+1
            if char.isspace() or char in '，。；、：,;':
                breakable=cut
        if cut==len(rest) and text_width(rest,font_size,bold)<=width:
            result.append(rest)
            break
        if not cut:
            if text_width(rest[0],font_size,bold)>width:
                raise ValueError('换行后的文字框连一个字符也放不下。')
            cut=1
        if breakable > cut*.61:
            cut=breakable
        if len(rest)-cut == 1 and cut>2 and HAN.fullmatch(rest[-1]) and HAN.fullmatch(rest[cut-1]):
            # Prefer a phrase boundary when both lines fit. Otherwise move one
            # Han character with the final glyph without changing the source text.
            if 2 <= breakable < cut and sum(map(measure,rest[breakable:])) <= width:
                cut=breakable
            else:
                cut-=1
        while cut>1 and text_width(rest[:cut],font_size,bold)>width:
            cut-=1
        for start, end in protected:
            if start < offset+cut < end:
                if start == offset:
                    raise ValueError('数字与单位需要保留在同一行，请加宽列或缩小字号。')
                cut=start-offset
                break
        result.append(rest[:cut])
        rest=rest[cut:]
        offset+=cut
    return result


COMPARISON_COLUMN = re.compile(r'较早|最新|基期|本期|上期|当前|实际|目标|预测|金额|数量|比例|增幅|占比|earlier|latest|current|previous|actual|target|forecast|amount|volume|growth|rate', re.I)
PRIMARY_COLUMN = re.compile(r'最新|本期|当前|实际|latest|current|actual', re.I)
QUANTITY = re.compile(
    r'(?:人民币|美元|US\$|[$€£¥￥])?\s*[+−-]?\d[\d,]*(?:\.\d+)?'
    r'(?:[ \t]*(?:%|％|‰|个百分点|美元|人民币|欧元|英镑|万亿元|亿元|万元|元|万人|人|倍|天|月|年|'
    r'USD|CNY|EUR|GBP|million|billion|ms|kg|km|GB|bps)(?![A-Za-z])'
    r'(?:[ \t]*[/／][ \t]*(?:(?:万|百万|千|每)?[ \t]*(?:tokens?\b|字符|次|年|月|天|小时)|[A-Za-z]+\b))?'
    r'|(?<=[\d])(?=\s*$))', re.I
)
NUMERIC_CELL = re.compile(r'^(?:(?:约|约为|近|≈|~|[<>≤≥])\s*)?(?:[$€£¥￥]\s*)?[+−-]?\d[\d,.]*(?:\s*(?:%|％|‰|[万亿倍元]|USD|EUR|CNY))+\s*$|^[+−-]?\d[\d,.]*$', re.I)


def quantity_spans(value):
    return [match.span() for match in QUANTITY.finditer(value)]


def table_column_roles(values):
    roles = []
    for column in zip(*values):
        title, *body = column
        present = [value for value in body if value.strip() not in ('', '—', '-', '–', 'N/A')]
        numeric = (bool(COMPARISON_COLUMN.search(title)) and any(re.search(r'\d', value) for value in present)
                   or bool(present) and sum(bool(NUMERIC_CELL.fullmatch(value.strip())) for value in present)*2 > len(present))
        roles.append(('r' if numeric else 'l', numeric and bool(PRIMARY_COLUMN.search(title))))
    return roles


def adaptive_table_cells(grid, fields, obj, width, height):
    values = [[fields[key] for key in row] for row in grid]
    roles = table_column_roles(values)
    count = len(roles)
    hints = obj.get('widths') or [1]*count
    padding = 9
    last = (0, 0)
    for size in range(round(obj.get('size') or 14), 9, -1):
        minimums, preferences = [], []
        for col, (align, primary) in enumerate(roles):
            column = [row[col] for row in values]
            measured = [text_width(value, size, i == 0 or primary) for i, value in enumerate(column)]
            protected_width = max((text_width(value[a:b],size,primary)
                                   for value in column for a,b in quantity_spans(value)),default=0)
            floor = max(width/count*(.54 if align=='r' else .72), protected_width+2*padding+5,
                        min(measured[0]+2*padding+10,width*(.34 if count>=4 else .44)))
            minimums.append(floor)
            demand = max(floor, min(width*.46, max(measured[0]*1.05+2*padding+6, max(measured)*(.84 if align=='r' else .92)+2*padding)))
            preferences.append(max(0,demand-floor))
        surplus = width-sum(minimums)
        if surplus < 0:
            continue
        cell_widths = [
            minimum + surplus*(.86*((preference+1)/(sum(preferences)+count))+.14*hint/sum(hints))
            for minimum, preference, hint in zip(minimums, preferences, hints)
        ]
        rows, row_heights = [], []
        try:
            for i,row in enumerate(values):
                laid_out = []
                for j,value in enumerate(row):
                    last=(i,j)
                    align, primary=roles[j]
                    highlight=i>0 and primary and bool(re.search(r'\d',value))
                    bold=i==0 or highlight or j==0 and align=='l'
                    font=size if i else max(10,size-1)
                    lines=wrap_cell(value,cell_widths[j]-2*padding-5,font,bold,quantity_spans(value))
                    laid_out.append((lines,font,align,bold,highlight))
                rows.append(laid_out)
                row_heights.append(max(len(lines)*font*(1.26 if i else 1.32) for lines,font,_,_,_ in laid_out)+(11 if i else 16))
        except ValueError:
            continue
        room = height-sum(row_heights)
        if room >= -.01:
            if len(rows)>1:
                body_extra = room/(len(rows)-1)
                row_heights=[row_heights[0],*(h+body_extra for h in row_heights[1:])]
            else:
                row_heights=[height]
            return cell_widths, row_heights, rows, padding
        last=max(((i,j) for i,row in enumerate(rows) for j in range(count)),
                 key=lambda ij:len(rows[ij[0]][ij[1]][0]))
    i,j=last
    raise LayoutIssue('表格宽高不足，无法完整摆放长内容与数字单位。请增加表格净区或改用容量更高的版式。',
                      type='table-cell-capacity',row=i+1,column=j+1,field=grid[i][j],text=values[i][j][:96])


def table_context(root, obj, fields, canvas, frame):
    x,y,w,h=frame
    context=obj.get('tableContext', {})
    if not context:
        return frame, set()
    covered=set()
    fs=max(12,min(16,round(canvas[0]/82)))
    gap=max(9,round(fs*.8))
    header=color(obj['header'])
    ink=color(obj['ink'])
    if intro:=context.get('intro'):
        lines=wrap_cell(intro,w-8,fs,True)
        intro_height=fs*1.36*len(lines)+4
        group=add(root,'g',id=obj['id']+'-intro')
        for i,line in enumerate(lines):
            add_text(group,line,x,y+fs+i*fs*1.36,w,fs,ink,True,'start',canvas)
        y+=intro_height+gap
        h-=intro_height+gap
    if ref:=context.get('conclusion'):
        lines=wrap_cell(fields[ref],w-28,fs,True,quantity_spans(fields[ref]))
        footer_height=fs*1.36*len(lines)+15
        footer_y=y+h-footer_height
        group=add(root,'g',id=obj['id']+'-conclusion')
        fill=color_mix(color(obj['background']),header,.09)
        paint=readable_ink(ink,fill,fs,True)[0]
        add(group,'rect',x=x,y=footer_y,width=w,height=footer_height,fill=fill)
        add(group,'rect',x=x,y=footer_y,width=3,height=footer_height,fill=header)
        for i,line in enumerate(lines):
            add_text(group,line,x+13,footer_y+fs+6+i*fs*1.36,w-26,fs,paint,True,'start',canvas)
        h-=footer_height+gap
        covered.add(ref)
    return (x,y,w,h),covered


def table_cell_fill(obj, row):
    if row == 0:
        return obj['header']
    return obj.get('alternate', obj['background']) if row % 2 == 0 else obj['background']


def add_matrix(root, fields, obj, canvas, changes):
    x,y,w,h = box(*obj['box'], canvas)
    grid = obj['cells']
    if not grid or not grid[0] or len(grid)>16 or len(grid[0])>8 or any(len(row)!=len(grid[0]) for row in grid):
        raise ValueError('表格行列不一致')
    sizes = obj.get('widths',[1]*len(grid[0]))
    if len(sizes) != len(grid[0]) or any(number(x)<=0 for x in sizes):
        raise ValueError('表格列宽不一致')
    fs = number(obj.get('size') or 18)
    adaptive = obj.get('adaptiveTable')
    covered = set()
    if adaptive:
        (x,y,w,h),covered = table_context(root,obj,fields,canvas,(x,y,w,h))
        sizes, heights, layouts, padding = adaptive_table_cells(grid, fields, obj, w, h)
    else:
        row_h = h/len(grid)
        if row_h < fs*1.6:
            raise ValueError('表格行高不够')
        heights = [row_h]*len(grid)
        padding = 8
    group = add(root,'g',id=obj['id'],data_pptx_replace_with='table',
        data_dsh_table_box=' '.join(map(str,(x,y,w,h))))
    payload = {
        'schema':'ppt-master.semantic-table.v2','name':obj['id'],'x':x,'y':y,'width':w,'height':h,
        'column_widths':sizes,'header_rows':1,'row_heights':heights,
        'defaults':{'run':{'font_size':fs,'font_family':'Microsoft YaHei','lang':'zh-CN'},
                    'cell':{'padding_left':padding,'padding_right':padding,'valign':'middle'}},
        'rows':[]}
    borders = obj.get('borders', {})
    top=y
    for i,row in enumerate(grid):
        row_h=heights[i]
        cells=[]
        left=x
        for j,(key,weight) in enumerate(zip(row,sizes),1):
            width=w*weight/sum(sizes)
            fill=color(table_cell_fill(obj, i))
            ink=color(obj['header_ink'] if i==0 else obj['ink'])
            if adaptive:
                lines,cell_font,align,bold,highlight=layouts[i][j-1]
                if highlight:
                    ink=color(obj['header'])
            else:
                align,bold='l',i==0
                value=fields[key]
                cell_font=fs
                try:
                    lines=wrap_cell(value,width-18,cell_font,i==0)
                except ValueError as error:
                    raise LayoutIssue(str(error),type='table-cell-capacity',row=i+1,column=j,field=key,text=value[:96]) from error
                while len(lines)*cell_font*1.25+12>row_h and cell_font>10:
                    cell_font=max(10,cell_font-1)
                    lines=wrap_cell(value,width-18,cell_font,i==0)
                if len(lines)*cell_font*1.25+12>row_h:
                    raise LayoutIssue('表格单元格过密，请增加行高或列宽。',type='table-cell-capacity',
                        row=i+1,column=j,field=key,text=value[:96],availableWidthPx=round(width-18,1),availableHeightPx=round(row_h,1))
            ink,adjustment=readable_ink(ink,fill,cell_font,bold)
            if adjustment:
                changes.append({'object':obj['object'],'row':i+1,'column':j,'field':key,**adjustment})
            style={'fill':fill,'color':ink,'align':align,'bold':bold,'font_size':cell_font}
            if borders:
                style['borders'] = borders
            cells.append({**style,'text':lines[0]} if len(lines)==1 else {**style,'paragraphs':lines})
            add(group,'rect',x=left,y=top,width=width,height=row_h,fill=fill)
            leading=cell_font*1.25
            first=top+(row_h-leading*len(lines))/2+cell_font
            # One preview text node per native paragraph keeps exact boundaries
            # through the upstream parity validator, including mixed CJK/Latin.
            for line_idx, line in enumerate(lines):
                anchor='end' if align=='r' else 'start'
                line_x=left+width-padding if align=='r' else left+padding
                cell_text=add_text(group,line,line_x,first+line_idx*leading,width-2*padding,cell_font,ink,bold,anchor,canvas)
                cell_text.set('data-dsh-row',str(i+1))
                cell_text.set('data-dsh-column',str(j))
                cell_text.set('data-dsh-field',key)
            left+=width
        payload['rows'].append(cells)
        top+=row_h
    add(group,'metadata',type='application/json').text=json.dumps(payload,ensure_ascii=False)
    return covered | {key for row in grid for key in row}


def author(workspace, mother_path, plans_path):
    plans = read_json(plans_path)
    pages = read_json(mother_path)['pages']
    source_paths = svg_paths(workspace)
    out_dir = workspace / 'pristine'
    out_dir.mkdir(exist_ok=True)
    plan_rows=[]
    issues=[]
    reflow=[]
    contrast=[]
    for plan in plans:
        page = plan['page']
        n = None
        try:
            source = plan['source']
            if not 1 <= page <= len(pages) or not 1 <= source <= len(source_paths):
                raise ValueError('无效输出页或源页')
            target_file = f'dsh_page_{page:03d}.svg'
            pristine = out_dir / source_paths[source-1].name
            if not pristine.exists():
                pristine.write_bytes(source_paths[source-1].read_bytes())
            template = ET.parse(pristine)
            root = template.getroot()
            canvas = [float(root.get(k)) for k in ('width','height')]
            fields = items(pages[page-1])
            children={}
            for child in root:
                m=SLOT.match(child.get('data-pptx-source-ref',''))
                if m:
                    children[int(m.group(1))]=child
            covered=set()
            if plan.get('mode')=='strict':
                for idx,key in plan['replace']:
                    slot=children[idx]
                    text_nodes=list(slot.iter(f'{{{SVG}}}text'))
                    if len(text_nodes)!=1 or len(text_nodes[0])!=0:
                        raise ValueError(f'严格模式对象 {idx} 需要可替换的单行文本')
                    text_nodes[0].text=fields[key]
                    covered.add(key)
            else:
                keep=set(plan.get('keep',[]))|set(plan.get('brandKeep',[]))
                if keep-children.keys():
                    raise ValueError('原样保留对象 ID 不属于该源页')
                for idx,child in children.items():
                    if idx not in keep:
                        root.remove(child)
                    elif any(''.join(text.itertext()).strip() for text in child.iter(f'{{{SVG}}}text')) or child.get('data-pptx-semantic-object') in ('table','chart') or child.get('data-pptx-source-proxy'):
                        raise ValueError(f'样例数据或不可编辑代理对象 {idx} 不可作为装饰保留')
                group = add(root,'g',id=f'dsh-authoring-{page}')
                page_contrast=[]
                for n,obj in enumerate(plan['objects'], 1):
                    previous=len(group)
                    kind=obj['kind']
                    if kind=='text':
                        value=fields[obj['ref']] if 'ref' in obj else obj['text']
                        if 'ref' in obj:
                            covered.add(obj['ref'])
                        splits=obj.get('lines')
                        if splits and norm(''.join(splits)) != norm(value):
                            raise ValueError('文字换行前后必须保留原文')
                        x,y,w=map(number,obj['at'])
                        size=number(obj['size'])
                        if splits is None and not re.fullmatch(r'[+−-]?\d+(?:[,.]\d+)*%?', value.strip()):
                            try:
                                splits=wrap_cell(value,max(1,w-5),size,obj.get('bold',False))
                            except ValueError as error:
                                raise LayoutIssue(str(error),type='component-width',field=obj.get('ref'),
                                    text=value[:96],availablePx=round(w,1),
                                    requiredPx=round(text_width(value,size,obj.get('bold',False)),1)) from error
                            if len(splits)>1:
                                reflow.append({'page':page,'field':obj.get('ref'),'lines':len(splits)})
                        for i,text in enumerate(splits or [value]):
                            label=add_text(group,text,x,y+i*size*1.30,w,size,obj['color'],
                                     obj.get('bold',False),obj.get('align','start'),canvas)
                            if 'ref' in obj:
                                label.set('data-dsh-field',obj['ref'])
                    elif kind=='rect':
                        x,y,w,h=box(*obj['box'],canvas)
                        add(group,'rect',x=x,y=y,width=w,height=h,fill=color(obj['color']))
                    elif kind=='line':
                        x,y,a,b=map(number,obj['points'])
                        if min(x,a,y,b)<0 or max(x,a)>canvas[0] or max(y,b)>canvas[1]:
                            raise ValueError('线段越界')
                        add(group,'line',x1=x,y1=y,x2=a,y2=b,stroke=color(obj['color']),stroke_width=number(obj.get('width',1)))
                    elif kind=='bars':
                        covered.update(add_bars(group,fields,obj,canvas))
                    elif kind=='trend':
                        covered.update(add_trend(group,fields,obj,canvas))
                    elif kind=='nativeTrend':
                        covered.update(add_native_trend(group,fields,{**obj,'id':f'dsh-trend-{page}-{n}'},canvas))
                    elif kind=='cards':
                        covered.update(add_cards(group,fields,obj,canvas))
                    elif kind=='table':
                        covered.update(add_matrix(group,fields,{**obj,'id':f'matrix-{page}-{n}','object':n},canvas,page_contrast))
                    else:
                        raise ValueError(f'不支持的组件 {kind}')
                    for child in list(group)[previous:]:
                        child.set('data-dsh-object',str(n))
                        for label in child.iter(f'{{{SVG}}}text'):
                            label.set('data-dsh-object',str(n))
                page_issues, ink_changes=check_painted_page(root,group,canvas,plan.get('brandRects',[]))
                if page_issues:
                    issues.extend({'page':page,**issue} for issue in page_issues)
                contrast.extend({'page':page,**adjustment} for adjustment in page_contrast+ink_changes)
            absent=set(fields)-covered
            if absent:
                issues.append({'page':page,'type':'frozen-coverage','fields':sorted(absent),
                    'issue':'补充缺失的冻结引用，包括表头、单位和说明。'})
            template.write(workspace/'authoring-svg-flat'/target_file, encoding='UTF-8', xml_declaration=True)
            plan_rows.append({'source_slide':source,'svg':target_file})
        except LayoutIssue as error:
            issues.append({'page':page,'object':n,'issue':str(error),**error.details})
        except (KeyError, ValueError, TypeError, IndexError) as error:
            issues.append({'page':page,'issue':str(error)})
    if issues:
        failed={issue['page'] for issue in issues}
        print(json.dumps({'status':'needs_revision','issues':issues,
            'contrastAdjustments':[c for c in contrast if c['page'] not in failed]},ensure_ascii=False))
        return
    save(workspace/'page_plan.json',{'schema':'ppt-master.roundtrip-page-plan.v1','pages':plan_rows})
    print(json.dumps({'status':'authored','pages':len(plan_rows),'autoReflow':reflow,'contrastAdjustments':contrast}))


def prune_sample_objects(body, plan):
    document = minidom.parseString(body)
    tree = document.getElementsByTagNameNS(P, 'spTree')[0]
    sample_ids = set(map(str, plan.get('sampleFragments', [])))
    authoring_name = f'dsh-authoring-{plan["page"]}'
    retained_ids = set()
    has_authoring = False
    changed = False
    for child in list(tree.childNodes):
        if child.nodeType != child.ELEMENT_NODE or child.localName in ('nvGrpSpPr', 'grpSpPr', 'extLst'):
            continue
        nodes = child.getElementsByTagNameNS(P, 'cNvPr')
        if child.namespaceURI == P and child.localName == 'grpSp' and nodes and nodes[0].getAttribute('name') == authoring_name:
            has_authoring = True
        elif nodes:
            shape_id = nodes[0].getAttribute('id')
            if shape_id in sample_ids:
                tree.removeChild(child)
                changed = True
            else:
                retained_ids.add(shape_id)
    if not has_authoring or set(map(str, plan.get('brandKeep', []))) - retained_ids:
        raise ValueError(f'第 {plan["page"]} 页的新增内容组或品牌对象未完整导出')
    return document.toxml(encoding='utf-8') if changed else body


def relationship_ids(body):
    return {value for node in ET.fromstring(body).iter() for key,value in node.attrib.items()
            if key.startswith(f'{{{R}}}')}


def strip_relationships(body, ids):
    document = minidom.parseString(body)
    for child in list(document.documentElement.childNodes):
        if child.nodeType == child.ELEMENT_NODE and child.getAttribute('Id') in ids:
            document.documentElement.removeChild(child)
    return document.toxml(encoding='utf-8')


def compatible(source, target, plans_path=None):
    adaptive = {f'ppt/slides/slide{plan["page"]}.xml':plan
                for plan in (read_json(plans_path) if plans_path else []) if plan.get('mode') == 'adaptive'}
    with ZipFile(source) as src, ZipFile(target, 'w',ZIP_DEFLATED) as dst:
        updates = {}
        for name,plan in adaptive.items():
            original = src.read(name)
            pruned = prune_sample_objects(original,plan)
            if pruned == original:
                continue
            updates[name] = pruned
            unused = relationship_ids(original) - relationship_ids(pruned)
            rels = name.replace('/slides/','/slides/_rels/') + '.rels'
            if unused and rels in src.namelist():
                updates[rels] = strip_relationships(src.read(rels),unused)
        for item in src.infolist():
            body = updates.get(item.filename)
            if body is None:
                body = src.read(item)
            if item.filename == '[Content_Types].xml':
                # LibreOffice rejects the prefixed manifest emitted by v6.10.0 --no-notes.
                root=ET.fromstring(body)
                namespace=root.tag.split('}')[0][1:]
                ET.register_namespace('',namespace)
                body=ET.tostring(root,encoding='utf-8',xml_declaration=True)
            dst.writestr(item,body)


def related_parts(package,owner):
    folder,part=posixpath.split(owner)
    name=posixpath.join(folder,'_rels',part+'.rels')
    if name not in package.namelist():
        return {}
    return {rel.get('Id'):posixpath.normpath(posixpath.join(folder,rel.get('Target',''))).lstrip('/')
            for rel in ET.fromstring(package.read(name)) if rel.get('TargetMode')!='External'}


def workbook_cells(package,part):
    with ZipFile(BytesIO(package.read(part))) as workbook:
        names=workbook.namelist()
        strings=[]
        if 'xl/sharedStrings.xml' in names:
            strings=[''.join(t.text or '' for t in row.findall('.//{*}t'))
                     for row in ET.fromstring(workbook.read('xl/sharedStrings.xml'))]
        sheet=ET.fromstring(workbook.read('xl/worksheets/sheet1.xml'))
        cells={}
        for cell in sheet.findall('.//{*}c'):
            value=cell.findtext('{*}v')
            kind=cell.get('t')
            if kind=='s':
                value=strings[int(value)]
            elif kind=='inlineStr':
                value=''.join(t.text or '' for t in cell.findall('.//{*}t'))
            cells[cell.get('r')]=value
        return cells


def require_chart(condition,message):
    if not condition:
        raise ValueError(message)


def check_native_trends(package,slide,owner,fields,objects):
    plan=[obj for obj in objects if obj['kind'] in ('nativeTrend','nativeCategoryChart')]
    if not plan:
        return set(),[]
    parts=related_parts(package,owner)
    charts=[]
    for frame in slide.iter(f'{{{P}}}graphicFrame'):
        chart=frame.find(f'.//{{{C}}}chart')
        name=frame.find(f'.//{{{P}}}cNvPr')
        if chart is not None and name is not None:
            charts.append((name.get('name'),parts.get(chart.get(f'{{{R}}}id'))))
    covered=set()
    errors=[]
    for index,obj in enumerate(plan):
        try:
            bound=obj.get('id','').startswith('dsh-data-')
            matching=[part for name,part in charts if name==obj['id']] if bound else (
                [charts[index][1]] if len(charts)==len(plan) else [])
            require_chart(len(matching)==1 and matching[0] is not None,'缺少唯一对应母稿矩阵的原生图表')
            part=matching[0]
            is_line=obj['kind']=='nativeTrend'
            if is_line:
                headers,rows,categories,series,labels=native_trend_data(fields,obj)
            else:
                headers,rows,categories,series,number_format=native_category_data(fields,obj)
                labels=[number_format]*len(series)
            xml=ET.fromstring(package.read(part))
            blanks=xml.find(f'.//{{{C}}}dispBlanksAs')
            require_chart(blanks is not None and blanks.get('val')=='gap', '空值未按断点导出')
            plot=xml.find(f'.//{{{C}}}'+('lineChart' if is_line else 'barChart'))
            require_chart(plot is not None, '原生图表类型不匹配')
            if not is_line:
                require_chart(plot.find(f'{{{C}}}barDir').get('val')==('bar' if obj['chartType']=='bar' else 'col'),
                              '横条图或柱状图方向不匹配')
            chart_series=plot.findall(f'{{{C}}}ser')
            require_chart(len(chart_series)==len(series), '原生图表系列数量不匹配')
            external=xml.find(f'.//{{{C}}}externalData')
            require_chart(external is not None, '缺少可编辑数据工作簿')
            cells=workbook_cells(package,related_parts(package,part)[external.get(f'{{{R}}}id')])
            require_chart([cells.get(f'A{i}') for i in range(2,len(categories)+2)]==categories, '工作簿类目顺序不匹配')
            titles=[node.text for node in xml.findall(f'.//{{{C}}}title//{{{A}}}t')]
            require_chart(fields[headers[0]] in titles, '缺少类目轴口径')
            if not is_line:
                require_chart(obj['axisTitle'] in titles, '缺少数值轴单位和口径')
                axis_fmt=xml.find(f'.//{{{C}}}valAx/{{{C}}}numFmt')
                require_chart(axis_fmt is not None and axis_fmt.get('formatCode')==number_format, '图表数字口径不匹配')
            for i,(actual,expected,fmt) in enumerate(zip(chart_series,series,labels)):
                require_chart(actual.findtext(f'{{{C}}}tx//{{{C}}}pt/{{{C}}}v')==expected['name'], '图表系列名称不匹配')
                category=actual.find(f'{{{C}}}cat')
                require_chart([v.text for v in category.findall(f'.//{{{C}}}pt/{{{C}}}v')]==categories, '图表类目顺序不匹配')
                points={int(point.get('idx')):float(point.findtext(f'{{{C}}}v'))
                        for point in actual.findall(f'{{{C}}}val//{{{C}}}pt')}
                column=chr(ord('B')+i)
                require_chart(cells.get(column+'1')==expected['name'], '工作簿系列名称不匹配')
                numfmt=actual.find(f'{{{C}}}dLbls/{{{C}}}numFmt')
                if is_line and numfmt is None and obj.get('labelsOptional'):
                    axis_fmt=xml.find(f'.//{{{C}}}valAx/{{{C}}}numFmt')
                    require_chart(axis_fmt is not None and '%' in (axis_fmt.get('formatCode') or ''), '图表坐标轴缺少百分比口径')
                elif is_line:
                    require_chart(numfmt is not None and numfmt.get('formatCode')==fmt, '数据标签百分比口径不匹配')
                for j,value in enumerate(expected['values']):
                    cell=cells.get(f'{column}{j+2}')
                    if value is None:
                        require_chart(j not in points and cell is None, '缺报数据被写成了数值')
                    else:
                        require_chart(math.isclose(points[j],value) and math.isclose(float(cell),value), '图表和工作簿数据不匹配')
            covered.update(headers)
            for row in rows:
                covered.update(row)
        except (KeyError,TypeError,ValueError,AttributeError) as error:
            errors.append(str(error) or '图表结构或工作簿错误')
    return covered,errors


def native_text_contains(value, segments):
    stripped = norm(value)
    if re.fullmatch(r'[+−-]?[0-9]+(?:[.,][0-9]+)*%?|[A-Za-z]+[0-9]+', stripped):
        match = re.compile(r'(?<![0-9A-Za-z.%])'+re.escape(stripped)+r'(?![0-9A-Za-z.%])')
        return any(match.search(segment) for segment in segments)
    if stripped in ('—', '–', '-'):
        return stripped in segments
    return any(stripped in segment for segment in segments)


def check_bound_tables(slide, fields, objects):
    tables=[]
    for node in slide.iter(f'{{{A}}}tbl'):
        rows = [[cell for cell in row.findall(f'{{{A}}}tc')] for row in node.findall(f'{{{A}}}tr')]
        values = [[norm(''.join(text.text or '' for text in cell.iter(f'{{{A}}}t')))
                   for cell in row] for row in rows]
        tables.append((values, rows))
    covered=set()
    errors=[]
    for obj in objects:
        if obj['kind']!='table' or 'matrix' not in obj:
            continue
        expected=[[norm(fields[key]) for key in row] for row in obj['cells']]
        match = next((entry for entry in tables if entry[0] == expected), None)
        if match is None:
            errors.append(f'矩阵 s{obj["matrix"]} 未生成与母稿逐格一致的原生表格')
            continue
        tables.remove(match)
        covered.update(key for row in obj['cells'] for key in row)
        if obj.get('paletteSource'):
            for index, row in enumerate(match[1]):
                expected_fill = table_cell_fill(obj, index).upper()
                actual_fills = [paint.get('val') if paint is not None else None for paint in
                                (cell.find(f'{{{A}}}tcPr/{{{A}}}solidFill/{{{A}}}srgbClr') for cell in row)]
                if any(fill != expected_fill[1:] for fill in actual_fills):
                    errors.append(f'矩阵 s{obj["matrix"]} 第 {index+1} 行未保留模板表格底色')
    return covered,errors


def detect_sample_residue(workspace, plan, expected, segments):
    source = plan.get('source')
    if not workspace or not source or plan.get('mode') != 'native':
        return []
    original = Path(workspace) / 'authoring-svg-flat' / f'slide_{source:02d}.svg'
    if not original.is_file():
        return []
    root = ET.parse(original).getroot()
    brand = set(plan.get('brandKeep', []))
    kept = set(plan.get('keep', []))
    mother_norms = [norm(v).lower() for v in expected.values() if v]
    page_num = re.compile(r'^(?:[-–—·•/|\s]*\d{1,3}(?:\s*[-–—·•/|]\s*\d{1,3})?[-–—·•/|\s]*|(?:page|p\.?|slide)\s*\d{1,3}(?:\s*[-–—/]\s*\d{1,3})?)$', re.I)
    has_word = re.compile(r'[\w\u4e00-\u9fff]')
    seg_norms = [s.lower() for s in segments if s]
    residue = []
    seen = set()
    for node in root:
        ref = node.get('data-pptx-source-ref', '')
        match = SLOT.match(ref)
        icon = node.get('data-icon')
        key = icon if icon and icon.startswith('imported/') else (node.get('id') if match else None)
        if not key or key in kept:
            continue
        if match and int(match.group(1)) in brand:
            continue
        raw_text = ' '.join(''.join(t.itertext()).strip() for t in node.iter(f'{{{SVG}}}text') if ''.join(t.itertext()).strip())
        if not raw_text or not has_word.search(raw_text) or page_num.fullmatch(raw_text):
            continue
        src_norm = norm(raw_text).lower()
        if not src_norm or any(src_norm == m or src_norm in m for m in mother_norms):
            continue
        if any(src_norm == seg or (len(src_norm) >= 4 and src_norm in seg) for seg in seg_norms):
            if key not in seen:
                seen.add(key)
                residue.append({'id': key, 'text': raw_text[:80]})
    return residue


def verify(file, mother_path, plans_path=None, workspace_path=None):
    locked=read_json(mother_path)['pages']
    plans={p['page']:p for p in read_json(plans_path)} if plans_path else {}
    results=[]
    with ZipFile(file) as z:
        slide_count=sum(re.fullmatch(r'ppt/slides/slide\d+\.xml',n) is not None for n in z.namelist())
        if slide_count!=len(locked):
            raise ValueError(f'需要 {len(locked)} 页，成品实际 {slide_count} 页')
        for n,page in enumerate(locked,1):
            owner=f'ppt/slides/slide{n}.xml'
            root=ET.fromstring(z.read(owner))
            text=[norm(t.text or '') for t in root.iter(f'{{{A}}}t')]
            visible=set(text)
            visible.update(''.join(text[i:i+k]) for k in range(2,9) for i in range(len(text)-k+1))
            expected=items(page)
            plan=plans.get(n,{})
            objects=plan.get('objects',[])
            covered,errors=check_native_trends(z,root,owner,expected,objects)
            table_covered,table_errors=check_bound_tables(root,expected,objects) if plan.get('projectData') else (set(),[])
            covered.update(table_covered)
            segments=[]
            if plan.get('mode')=='native':
                # Original round-trip edits can combine labels with values in
                # a single native text body, and can author a logical phrase
                # as multiple editable paragraphs. Never join unrelated objects.
                segments=[norm(''.join(t.text or '' for t in body.iter(f'{{{A}}}t')))
                          for body in root.iter() if body.tag in (f'{{{P}}}txBody',f'{{{A}}}txBody')]
            missing=[key for key,value in expected.items() if key not in covered and norm(value) not in visible
                     and not native_text_contains(value,segments)]
            residue=detect_sample_residue(workspace_path,plan,expected,segments) if workspace_path else []
            results.append({'page':n,'fields':len(expected),'missing':missing,
                            **({'chartErrors':errors} if errors else {}),
                            **({'tableErrors':table_errors} if table_errors else {}),
                            **({'sampleResidue':residue} if residue else {})})
    print(json.dumps(results,ensure_ascii=False))


def main():
    mode, *args=sys.argv[1:]
    if mode=='normalize':
        normal_copy(*args)
    elif mode=='roster':
        read_roster(Path(args[0]))
    elif mode=='author':
        author(Path(args[0]),*args[1:])
    elif mode=='compatibility':
        compatible(*args)
    elif mode=='verify':
        verify(*args)
    else:
        raise ValueError('unknown mode')


if __name__=='__main__':
    main()
