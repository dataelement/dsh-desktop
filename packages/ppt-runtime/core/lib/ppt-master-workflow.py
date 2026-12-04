"""Stage bounded edits in PPT Master's native round-trip workspace."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from xml.etree import ElementTree as ET
import json
import math
import re
import sys

SVG = 'http://www.w3.org/2000/svg'
XML_SPACE = '{http://www.w3.org/XML/1998/namespace}space'
ET.register_namespace('', SVG)
TAGS = set('g text tspan rect line path circle ellipse polygon polyline defs linearGradient radialGradient stop metadata'.split())
NATIVE_ATTRIBUTES = {'data-pptx-bounds', 'data-pptx-replace-with', 'data-pptx-native-authority',
                     'data-pptx-role', 'data-pptx-x', 'data-pptx-y', 'data-pptx-width', 'data-pptx-height',
                     'data-pptx-frame'}
ID = re.compile(r'[A-Za-z_][\w.-]{0,100}\Z', re.ASCII)
ICON = re.compile(r'imported/[\w.-]+\Z', re.ASCII)
LOCAL_PAINT = re.compile(r'url\(#[A-Za-z_][\w.-]*\)\Z', re.ASCII)
SOURCE = re.compile(r'slide:(\d+)\Z')
PAGE_NUMBER = re.compile(r'^(?:[-–—·•/|\s]*\d{1,3}(?:\s*[-–—·•/|]\s*\d{1,3})?[-–—·•/|\s]*|(?:page|p\.?|slide)\s*\d{1,3}(?:\s*[-–—/]\s*\d{1,3})?)$', re.I)
HAS_WORD_CHAR = re.compile(r'[\w\u4e00-\u9fff]')


class WorkflowIssue(ValueError):
    def __init__(self, message, **details):
        super().__init__(message)
        self.details = details


def is_exempt_sample_text(text, mother_norms=()):
    stripped = text.strip()
    if not stripped or not HAS_WORD_CHAR.search(stripped) or PAGE_NUMBER.fullmatch(stripped):
        return True
    compact = re.sub(r'\s+', '', stripped)
    return bool(compact and mother_norms and any(compact == item or compact in item for item in mother_norms))


def qualified(tag):
    return f'{{{SVG}}}{tag}'


def local_id(node):
    icon = node.get('data-icon')
    if icon and ICON.fullmatch(icon):
        return icon
    if SOURCE.fullmatch(node.get('data-pptx-source-ref', '')):
        return node.get('id')
    return None


def source_ids(node, workspace):
    own = SOURCE.fullmatch(node.get('data-pptx-source-ref', ''))
    if own:
        return {int(own[1])}
    icon = node.get('data-icon', '')
    if ICON.fullmatch(icon):
        path = workspace / 'icons' / (icon + '.svg')
        return {int(ref[1]) for child in ET.parse(path).iter()
                if (ref := SOURCE.fullmatch(child.get('data-pptx-source-ref', '')))}
    return set()


def overlap(bounds, protected):
    x, y, w, h = bounds
    a, b, c, d = protected
    return min(x+w, a+c)-max(x, a) > 1 and min(y+h, b+d)-max(y, b) > 1


def fragment(xml, root, plan):
    if len(xml.encode()) > 110_000 or re.search(r'<[!?]', xml):
        raise ValueError('新 SVG 必须是简单 SVG 片段，禁止 XML 声明、DOCTYPE 和注释')
    parsed = ET.fromstring(f'<svg xmlns="{SVG}">{xml}</svg>')
    nodes = list(parsed.iter())[1:]
    if len(nodes) > 1800:
        raise ValueError('单页对象太多，请合并表达相同信息的对象')
    asset_ids = {node.get('id') for node in root.iter() if node.get('id')}
    seen_ids = set()
    for node in nodes:
        if not node.tag.startswith(f'{{{SVG}}}') or node.tag.split('}', 1)[-1] not in TAGS:
            raise ValueError(f'不支持的 SVG 节点 {node.tag}')
        if plan.get('role') == 'cover' and node.tag.split('}', 1)[-1] not in {'g', 'text', 'tspan', 'line'}:
            raise ValueError('封面只允许新增标题文字和分隔线；请沿用原图与装饰')
        for key, val in node.attrib.items():
            if key == XML_SPACE and node.tag in {qualified('text'), qualified('tspan')} and val in {'default', 'preserve'}:
                continue
            if key == 'data-pptx-text-baseline':
                if node.tag == qualified('text') and val == 'metrics-v1' and 'data-pptx-frame' in node.attrib:
                    continue
                raise ValueError('data-pptx-text-baseline 由宿主自动添加，请删除该属性；只在需要显式文字框的 <text> 上写 data-pptx-frame')
            if (key.startswith('{') or key.lower().startswith('on') or key in {'style', 'href', 'src', 'transform'}
                    or (key.startswith('data-') and key not in NATIVE_ATTRIBUTES)):
                raise ValueError(f'不支持的 SVG 属性 {key}')
            if key != 'font-family' and ('url' in val.lower() or '://' in val or 'data:' in val.lower()):
                if key not in {'fill', 'stroke'} or not LOCAL_PAINT.fullmatch(val):
                    raise ValueError('SVG 只允许引用本页定义的渐变，不读取外部资源')
        if key := node.get('id'):
            if not ID.fullmatch(key) or key in asset_ids or key in seen_ids:
                raise ValueError(f'SVG 对象 ID 无效或重复 {key}')
            seen_ids.add(key)
    for node in nodes:
        for attribute in ('fill', 'stroke'):
            val = node.get(attribute, '')
            if LOCAL_PAINT.fullmatch(val) and val[5:-1] not in seen_ids:
                raise ValueError(f'找不到本页新定义的渐变 {val}')
    width = float(root.get('width'))
    height = float(root.get('height'))
    for child in parsed:
        if child.tag == qualified('defs'):
            continue
        if child.tag != qualified('g') or not child.get('id'):
            raise ValueError('每个顶层可见模块须为带 id 和 data-pptx-bounds 的 <g>')
        try:
            bounds = tuple(map(float, child.attrib['data-pptx-bounds'].split()))
        except (ValueError, KeyError):
            raise ValueError(f'{child.get("id")} 的 data-pptx-bounds 无效') from None
        if len(bounds) != 4 or not all(map(math.isfinite, bounds)):
            raise ValueError('模块边界必须有四个有限数字')
        x, y, w, h = bounds
        if x < 0 or y < 0 or w <= 0 or h <= 0 or x+w > width+0.5 or y+h > height+0.5:
            raise ValueError(f'{child.get("id")} 超出源页画布 {width:g} × {height:g}')
        for region in plan.get('protected', []):
            if overlap(bounds, region):
                raise ValueError(f'{child.get("id")} 与原模板保护区 {region} 重叠，请移动或缩小模块边界')
        for node in child.iter():
            if (frame := node.get('data-pptx-frame')) is None:
                continue
            if node.tag != qualified('text'):
                tag_name = node.tag.rsplit('}', 1)[-1]
                raise ValueError(f'{child.get("id")} 的 data-pptx-frame 只能写在 <text> 节点上，不能写在 <{tag_name}> 上；模块边界用 data-pptx-bounds')
            try:
                fx, fy, fw, fh = map(float, frame.split())
            except ValueError:
                raise ValueError(f'{child.get("id")} 的文字框需要 x y w h') from None
            if (not all(map(math.isfinite, (fx, fy, fw, fh)))
                    or fw <= 0 or fh <= 0 or fx < x or fy < y or fx+fw > x+w or fy+fh > y+h):
                raise ValueError(f'{child.get("id")} 的文字框必须在模块边界内（文字框 [{fx:g} {fy:g} {fw:g} {fh:g}]，模块 [{x:g} {y:g} {w:g} {h:g}]）')
            node.set('data-pptx-text-baseline', 'metrics-v1')
    return list(parsed)


def native_adapter():
    spec=spec_from_file_location('dsh_ppt_native',Path(__file__).with_name('ppt-master-native.py'))
    adapter=module_from_spec(spec)
    spec.loader.exec_module(adapter)
    return adapter


def component_compiler():
    spec=spec_from_file_location('dsh_ppt_components',Path(__file__).with_name('ppt-master-components.py'))
    compiler=module_from_spec(spec)
    spec.loader.exec_module(compiler)
    return compiler


def replacement_frames(plan, canvas, adapter):
    objects=plan.get('objects', []) if plan.get('projectData') else []
    frames={}
    for obj in objects:
        frame=adapter.box(*obj['box'], canvas)
        region=next((region for region in plan.get('protected', []) if overlap(frame,region)),None)
        if region:
            raise adapter.LayoutIssue('图表或表格与原模板保护区重叠，请重新定位',
                                      type='protected-region',object=obj['id'],box=frame,protected=region)
        frames[obj['id']]=('table' if obj['kind']=='table' else 'chart',frame)
    return frames


def parse_frame_str(raw):
    if not raw:
        return None
    try:
        vals = tuple(map(float, raw.split()))
    except ValueError:
        return None
    if len(vals) != 4 or not all(map(math.isfinite, vals)) or vals[2] <= 0 or vals[3] <= 0:
        return None
    return vals


def parse_frame(node, workspace=None):
    direct = parse_frame_str(node.get('data-pptx-frame') or node.get('data-pptx-bounds') or '')
    if direct:
        return direct
    icon = node.get('data-icon', '')
    if workspace and ICON.fullmatch(icon):
        path = workspace / 'icons' / (icon + '.svg')
        if path.is_file():
            boxes = []
            try:
                for child in ET.parse(path).iter():
                    box = parse_frame_str(child.get('data-pptx-frame') or child.get('data-pptx-bounds') or '')
                    if box:
                        boxes.append(box)
                    elif child.tag == qualified('image'):
                        try:
                            ix, iy, iw, ih = (float(child.get(k, '0')) for k in ('x', 'y', 'width', 'height'))
                            if all(map(math.isfinite, (ix, iy, iw, ih))) and iw > 0 and ih > 0:
                                boxes.append((ix, iy, iw, ih))
                        except ValueError:
                            pass
            except (ET.ParseError, OSError):
                return None
            if boxes:
                left = min(b[0] for b in boxes)
                top = min(b[1] for b in boxes)
                right = max(b[0] + b[2] for b in boxes)
                bottom = max(b[1] + b[3] for b in boxes)
                if right > left and bottom > top:
                    return (left, top, right - left, bottom - top)
    return None


def overlap_area(a, b):
    return max(0.0, min(a[0]+a[2], b[0]+b[2]) - max(a[0], b[0])) * max(0.0, min(a[1]+a[3], b[1]+b[3]) - max(a[1], b[1]))


def replaceable_data_object(node, frames):
    kind=node.get('data-pptx-semantic-object') or node.get('data-pptx-replace-with')
    if kind not in {'table', 'chart'}:
        return False
    frame=tuple(map(float,node.get('data-pptx-frame','').split()))
    if len(frame)!=4 or not all(map(math.isfinite,frame)) or min(frame[2:])<=0:
        return False
    x,y,w,h=frame
    return any(
        max(0,min(x+w,a+c)-max(x,a))*max(0,min(y+h,b+d)-max(y,b)) >= min(w*h,c*d)*.20
        for object_kind,(a,b,c,d) in frames.values() if object_kind==kind
    )


def append_project_data(root, plan, fields, canvas, adapter, adjustments=None):
    covered=set()
    for obj in plan['objects']:
        if obj['kind']=='nativeTrend':
            covered.update(adapter.add_native_trend(root,fields,obj,canvas,adjustments))
        elif obj['kind']=='nativeCategoryChart':
            covered.update(adapter.add_native_category_chart(root,fields,obj,canvas,adjustments))
        else:
            covered.update(adapter.add_matrix(root,fields,obj,canvas,[]))
    return covered


def project_text_issues(root, fields, covered, adapter):
    texts=[adapter.norm(''.join(node.itertext())) for node in root.iter(qualified('text'))]
    text_values=set(texts)
    text_values.update(''.join(texts[i:i+k]) for k in range(2,9) for i in range(len(texts)-k+1))
    return [key for key,value in fields.items() if key not in covered
            and adapter.norm(value) not in text_values and not adapter.native_text_contains(value,texts)]


def amend(workspace, plan, mother_page=None, adapter=None, adjustments=None):
    directory = workspace / 'authoring-svg-flat'
    original = directory / f'slide_{plan["source"]:02d}.svg'
    root = ET.parse(original).getroot()
    canvas=[float(root.get('width')),float(root.get('height'))]
    compiled_groups = []
    if plan.get('layout'):
        compiler = component_compiler()
        compiled_groups, allocated_boxes = compiler.compile_layout(plan, mother_page, canvas, adapter)
        if allocated_boxes.get('primary'):
            for obj in plan.get('objects', []):
                if obj.get('box') == 'auto':
                    obj['box'] = allocated_boxes['primary']
    frames=replacement_frames(plan,canvas,adapter) if plan.get('projectData') else {}
    editable = {key: node for node in root if (key := local_id(node))}
    removal = set(plan.get('remove', []))
    kept = set(plan.get('keep', []))
    brand = set(plan.get('brandKeep', []))
    samples = set(plan.get('sampleFragments', []))
    replacements = plan.get('replace', {})
    if ((removal & replacements.keys()) or (removal & kept) or (replacements.keys() & kept)
            or (removal | replacements.keys() | kept) - editable.keys()):
        dups = sorted((removal & replacements.keys()) | (removal & kept) | (replacements.keys() & kept))
        unknown = sorted((removal | replacements.keys() | kept) - editable.keys())
        detail = []
        if dups:
            detail.append('重复: ' + ', '.join(dups[:10]))
        if unknown:
            detail.append('不存在于本源页: ' + ', '.join(unknown[:10]))
        raise ValueError('移除、保留和替换对象须来自这一张源页，且不得重复' + (f'（{"；".join(detail)}）' if detail else ''))
    mother_norms = ()
    if mother_page and adapter:
        mother_norms = tuple(re.sub(r'\s+', '', adapter.norm(v)) for v in adapter.items(mother_page).values() if v)
    retained_samples = []
    retained_graphics = []
    canvas_area = canvas[0] * canvas[1]
    for key, node in editable.items():
        ids = source_ids(node, workspace)
        if key in removal or (ids and ids <= samples) or (frames and replaceable_data_object(node, frames)):
            if ids & brand or (node.get('data-pptx-source-proxy') and node.get('data-pptx-unmaterialized-relation')):
                raise ValueError(f'{key} 是原模板保护对象，不能移除')
            root.remove(node)
        elif key in replacements:
            texts = list(node.iter(qualified('text')))
            if ids & brand or not texts:
                raise ValueError(f'{key} 不是可原位替换的文本对象，请保留对象或改为独立文字模块')
            paragraphs = []
            for tnode in texts:
                direct_tspans = [child for child in tnode if child.tag == qualified('tspan')]
                if direct_tspans and (tnode.get('data-pptx-text-model') == 'paragraphs' or any(len(ts) > 0 for ts in direct_tspans)):
                    for para in direct_tspans:
                        leaves = [leaf for leaf in para.iter(qualified('tspan')) if len(leaf) == 0]
                        if leaves:
                            paragraphs.append(leaves)
                elif direct_tspans:
                    leaves = [leaf for leaf in tnode.iter(qualified('tspan')) if len(leaf) == 0]
                    if leaves:
                        paragraphs.append(leaves)
                elif len(tnode) == 0:
                    paragraphs.append([tnode])
            if not paragraphs:
                raise ValueError(f'{key} 含不支持原位替换的富文本结构，请保留对象或改为独立文字模块')
            new_lines = replacements[key].splitlines() or [replacements[key]]
            if len(paragraphs) == 1:
                paragraphs[0][0].text = ' '.join(new_lines)
                for extra in paragraphs[0][1:]:
                    extra.text = ''
            else:
                # Set explicit line-break positioning on subsequent paragraph <tspan>s and gently scale font-size to fit frame width.
                frame_box = parse_frame(node, workspace)
                max_w = frame_box[2] * 0.94 if frame_box else None
                for idx, runs in enumerate(paragraphs):
                    if idx < len(new_lines) - 1:
                        line_txt = new_lines[idx]
                    elif idx == len(new_lines) - 1:
                        line_txt = new_lines[idx] if idx < len(paragraphs) - 1 else ' '.join(new_lines[idx:])
                    else:
                        line_txt = ''
                    runs[0].text = line_txt
                    for extra in runs[1:]:
                        extra.text = ''
                if len(texts) == 1 and max_w:
                    tnode = texts[0]
                    direct_tspans = [child for child in tnode if child.tag == qualified('tspan')]
                    tx = tnode.get('x', '0')
                    lh = tnode.get('data-paragraph-line-height')
                    base_fs = float(tnode.get('font-size', '24') or 24)
                    # Estimate widest paragraph and scale font-size down only if it would overflow the shape frame.
                    est_max = 0.0
                    for idx, para in enumerate(direct_tspans):
                        p_txt = ''.join(para.itertext())
                        p_fs = float(para.get('font-size') or base_fs)
                        p_w = sum(p_fs * (1.02 if ord(ch) > 127 else 0.58) for ch in p_txt)
                        est_max = max(est_max, p_w)
                        if idx > 0 and p_txt:
                            para.set('x', tx)
                            para.set('dy', lh or f'{p_fs * 1.25:.1f}')
                    if est_max > max_w and est_max > 0:
                        ratio = max(0.45, max_w / est_max)
                        tnode.set('font-size', f'{base_fs * ratio:.2f}')
                        for para in direct_tspans:
                            if para.get('font-size'):
                                para.set('font-size', f'{float(para.get("font-size")) * ratio:.2f}')
        elif not (ids & brand) and key not in kept:
            semantic = node.get('data-pptx-semantic-object') or node.get('data-pptx-replace-with')
            raw_text = ' '.join(''.join(t.itertext()).strip() for t in node.iter(qualified('text')) if ''.join(t.itertext()).strip())
            if semantic in {'table', 'chart'}:
                entry = {'id': key, 'kind': semantic, 'text': raw_text[:80]}
                if frame := node.get('data-pptx-frame'):
                    entry['frame'] = frame
                retained_samples.append(entry)
            elif raw_text:
                if not is_exempt_sample_text(raw_text, mother_norms):
                    entry = {'id': key, 'kind': 'text', 'text': raw_text[:80]}
                    if frame := node.get('data-pptx-frame'):
                        entry['frame'] = frame
                    retained_samples.append(entry)
            elif not (node.get('data-pptx-source-proxy') and node.get('data-pptx-unmaterialized-relation')):
                box = parse_frame(node, workspace)
                if box and box[2] * box[3] < canvas_area * 0.55:
                    frame_str = node.get('data-pptx-frame') or f'{box[0]:g} {box[1]:g} {box[2]:g} {box[3]:g}'
                    if frames:
                        retained_graphics.append((key, box, frame_str))
                    icon = node.get('data-icon', '')
                    area = box[2] * box[3]
                    interior = (box[0] > canvas[0] * 0.03 and box[1] > canvas[1] * 0.05
                                and box[0] + box[2] < canvas[0] * 0.97 and box[1] + box[3] < canvas[1] * 0.95)
                    if icon and ICON.fullmatch(icon) and interior and area < canvas_area * 0.06 and removal:
                        retained_samples.append({
                            'id': key, 'kind': 'sample-icon',
                            'text': '正文区非品牌小图标（可能为旧主题样例图标），请加入 remove_ids 移除或用 keep_ids 显式保留',
                            'frame': frame_str,
                        })
    if frames and retained_graphics:
        data_boxes = [frame for _, frame in frames.values()]
        flagged_cards = []
        flagged_ids = {item['id'] for item in retained_samples}
        for key, box, frame_str in retained_graphics:
            area = box[2] * box[3]
            if any(overlap_area(box, db) >= min(area, db[2] * db[3]) * 0.15 for db in data_boxes):
                flagged_cards.append(box)
                if key not in flagged_ids:
                    flagged_ids.add(key)
                    entry = {'id': key, 'kind': 'graphic-under-data', 'text': '位于原生图表或表格下方的源页卡片/图形'}
                    if frame_str:
                        entry['frame'] = frame_str
                    retained_samples.append(entry)
        if flagged_cards:
            for key, box, frame_str in retained_graphics:
                if key in flagged_ids:
                    continue
                area = box[2] * box[3]
                if area < canvas_area * 0.08 and any(overlap_area(box, card) >= area * 0.20 for card in flagged_cards):
                    flagged_ids.add(key)
                    entry = {'id': key, 'kind': 'graphic-under-data', 'text': '附属在底层样例卡片上的源页图标/碎片'}
                    if frame_str:
                        entry['frame'] = frame_str
                    retained_samples.append(entry)
    authored = [*compiled_groups, *fragment(plan.get('svg', ''), root, plan)]
    for obj in plan.get('objects', []):
        if not obj.get('tableContext'):
            continue
        for node in authored:
            if node.tag != qualified('g'):
                continue
            bounds=tuple(map(float,node.attrib['data-pptx-bounds'].split()))
            if overlap(bounds,frames[obj['id']][1]):
                raise adapter.LayoutIssue('表格及其导读结论与自定义模块相交，请调整共同净区',
                                          type='table-context-overlap',object=obj['id'],conflict=node.get('id'))
    root.extend(authored)
    if plan.get('projectData'):
        fields=adapter.items(mother_page)
        covered=append_project_data(root,plan,fields,canvas,adapter,adjustments)
        missing=project_text_issues(root,fields,covered,adapter)
        if missing:
            raise adapter.LayoutIssue('本页母稿字段未在 SVG 或原生数据对象中找到',type='content-coverage',
                                      fields=[{'ref':key,'text':fields[key]} for key in missing])
    if retained_samples:
        raise WorkflowIssue('源页仍有未清理的模板样例对象，请加入 remove_ids 移除，或确认需保留时加入 keep_ids',
                            type='template-sample-retained', samples=retained_samples[:20])
    return ET.tostring(root, encoding='utf-8')


def main():
    mode, working, plan_file, *args = sys.argv[1:]
    workspace = Path(working)
    plans = json.loads(Path(plan_file).read_text(encoding='utf-8'))
    mother=json.loads(Path(args[0]).read_text(encoding='utf-8'))['pages'] if args else None
    adapter=native_adapter() if mother is not None else None
    rows = []
    errors = []
    contrast_adjustments = []
    for plan in plans:
        name = f'dsh_native_{plan["page"]:03d}.svg'
        page_adjustments = []
        try:
            data = amend(workspace, plan, mother[plan['page']-1] if mother else None, adapter, page_adjustments)
            if mode in {'stage', 'preflight'}:
                (workspace / 'authoring-svg-flat' / name).write_bytes(data)
            rows.append({'source_slide': plan['source'], 'svg': name})
            contrast_adjustments.extend({'page': plan['page'], **item} for item in page_adjustments)
        except (ValueError, KeyError, ET.ParseError, OSError) as error:
            errors.append({'page': plan['page'], 'issue': str(error), **getattr(error,'details',{})})
    if rows and (mode == 'preflight' or mode == 'stage' and not errors):
        (workspace / 'page_plan.json').write_text(json.dumps(
            {'schema': 'ppt-master.roundtrip-page-plan.v1', 'pages': rows}), encoding='utf-8')
    print(json.dumps({'status': 'needs_revision' if errors else 'authored', 'issues': errors,
                      **({'contrastAdjustments': contrast_adjustments} if contrast_adjustments else {})}, ensure_ascii=False))


if __name__ == '__main__':
    main()
