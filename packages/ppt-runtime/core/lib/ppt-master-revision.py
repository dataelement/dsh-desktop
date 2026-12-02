"""Inspect, stage and read back explicit edits to an existing PowerPoint."""
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import json
import math
import re
import sys

# The adjacent workflow is also a standalone entry point, with a hyphen in its name.
from runpy import run_path

workflow = run_path(str(Path(__file__).with_name('ppt-master-workflow.py')))
adapter = workflow['native_adapter']()
SVG, A, P, R, C = (getattr(adapter, key) for key in ('SVG', 'A', 'P', 'R', 'C'))
ET.register_namespace('', SVG)


def ordered_slides(package):
    owner = 'ppt/presentation.xml'
    parts = adapter.related_parts(package, owner)
    root = ET.fromstring(package.read(owner))
    return [parts[node.attrib[f'{{{R}}}id']] for node in root.findall(f'{{{P}}}sldIdLst/{{{P}}}sldId')]


def notes_for(package, owner):
    for part in adapter.related_parts(package, owner).values():
        if not part.startswith('ppt/notesSlides/') or not part.endswith('.xml'):
            continue
        root = ET.fromstring(package.read(part))
        for shape in root.iter(f'{{{P}}}sp'):
            placeholder = shape.find(f'.//{{{P}}}ph')
            if placeholder is not None and placeholder.get('type') == 'body':
                return '\n'.join(''.join(t.text or '' for t in para.iter(f'{{{A}}}t'))
                                 for para in shape.iter(f'{{{A}}}p'))
    return ''


def note_lines(text):
    return [line.strip() for line in text.splitlines() if line.strip()]


def verify_notes(package, slides, notes, exact):
    expected = {row['page']: note_lines(row['text']) for row in notes}
    for page, owner in enumerate(slides, 1):
        if page in expected or exact:
            if expected.get(page, []) != note_lines(notes_for(package, owner)):
                raise ValueError(f'第 {page} 页演讲者备注回读不一致')


def authoring_page(workspace, number):
    return workspace / 'authoring-svg-flat' / f'slide_{number:02d}.svg'


def edit_info(node):
    if node.get('data-pptx-source-proxy') or not node.get('data-pptx-source-ref', '').startswith('slide:'):
        return {}
    info = {'id': node.attrib['id']}
    kind = node.get('data-pptx-replace-with')
    metadata = node.find(f'{{{SVG}}}metadata')
    if kind in ('chart', 'table') and metadata is not None and metadata.text:
        data = json.loads(metadata.text)
        if kind == 'chart' and data.get('type') in ('line', 'bar', 'column') and data.get('categories'):
            return {**info, 'kind': kind, 'name': data.get('name'), 'categories': data['categories'],
                    'series': [{key: series.get(key) for key in ('name', 'values')} for series in data['series']]}
        if kind == 'table' and isinstance(data.get('rows'), list):
            rows = [row if isinstance(row, list) else row['cells'] for row in data['rows']]
            return {**info, 'kind': kind, 'rows': [[cell_text(cell) for cell in row] for row in rows]}
        return {}
    images = list(node.iter(f'{{{SVG}}}image'))
    if len(images) == 1:
        return {**info, 'kind': 'image'}
    texts = text_segments(node)
    if texts:
        return {**info, 'kind': 'text', 'text': [value for _, _, value in texts]}
    return {}


def text_segments(node):
    segments = []
    for text in node.iter(f'{{{SVG}}}text'):
        for part in text.iter():
            if part.text and part.text.strip():
                segments.append((part, 'text', part.text))
            if part is not text and part.tail and part.tail.strip():
                segments.append((part, 'tail', part.tail))
    return segments


def cell_runs(cell):
    if isinstance(cell, dict):
        return [run for para in cell.get('paragraphs', []) for run in para.get('runs', [])]
    return []


def cell_text(cell):
    if isinstance(cell, str):
        return cell
    return ''.join(run.get('text', '') for run in cell_runs(cell)) or cell.get('text', '')


def replace_chart_value(data, edit):
    index = edit['column']-1
    row = edit['row']-1
    if index >= len(data['series']) or row >= len(data['categories']):
        raise ValueError('未找到图表系列或类目')
    values = data['series'][index]['values']
    value = edit['value']
    if values[row] != edit['before'] or (value is not None and not math.isfinite(value)):
        raise ValueError('图表原值已变化或新值无效，请重新核对图表')
    values[row] = value


def revise_object(root, edit):
    identifier, kind = edit['id'], edit['kind']
    node = next((item for item in root if item.get('id') == identifier), None)
    if node is None or edit_info(node).get('kind') != kind:
        raise ValueError(f'找不到可编辑的 {kind} 对象 {identifier}')
    if kind == 'text':
        segments = [(part, attr) for part, attr, value in text_segments(node) if value == edit['before']]
        if len(segments) != 1:
            raise ValueError('原文字须准确匹配该对象内唯一的文本段')
        part, attr = segments[0]
        setattr(part, attr, edit['value'])
        return
    if kind == 'image':
        image = next(node.iter(f'{{{SVG}}}image'))
        image.attrib.pop('{http://www.w3.org/1999/xlink}href', None)
        image.set('href', '../images/' + edit['asset'])
        return
    metadata = node.find(f'{{{SVG}}}metadata')
    data = json.loads(metadata.text)
    if kind == 'chart':
        replace_chart_value(data, edit)
    else:
        row = data['rows'][edit['row']-1]
        cells = row if isinstance(row, list) else row['cells']
        index = edit['column']-1
        cell = cells[index]
        if cell_text(cell) != edit['before']:
            raise ValueError('表格原值已变化，请重新核对单元格')
        runs = cell_runs(cell)
        if len(runs) == 1:
            runs[0]['text'] = edit['value']
        elif runs and len({json.dumps({k: v for k, v in run.items() if k not in ('text', 'lang')},
                                      sort_keys=True) for run in runs}) == 1:
            paragraphs = cell['paragraphs']
            if len({json.dumps({k: v for k, v in para.items() if k != 'runs'},
                               sort_keys=True) for para in paragraphs}) != 1:
                raise ValueError('该单元格的多段内容采用不同样式')
            runs[0]['text'] = edit['value']
            runs[0].pop('lang', None)
            paragraphs[0]['runs'] = runs[:1]
            cell['paragraphs'] = paragraphs[:1]
        elif isinstance(cell, dict) and not runs:
            cell['text'] = edit['value']
        elif isinstance(cell, str):
            cells[index] = edit['value']
        else:
            raise ValueError('该单元格有复杂富文本，无法直接替换并保留样式')
    metadata.text = json.dumps(data, ensure_ascii=False)


def stage(workspace, plan):
    rows = []
    for number, page in enumerate(plan['pages'], 1):
        source = authoring_page(workspace, page['source'])
        stem = source.stem
        if page['edits']:
            root = ET.parse(source).getroot()
            for edit in page['edits']:
                try:
                    revise_object(root, edit)
                except (ValueError, IndexError, KeyError, TypeError) as error:
                    raise ValueError(f'输出第 {number} 页对象 {edit["id"]}：{error}') from error
            stem = f'dsh_revision_{number:03d}'
            (source.parent / (stem+'.svg')).write_bytes(ET.tostring(root, encoding='utf-8'))
        if 'note' in page:
            # A notes-only page gets its own filename without altering visible SVG bytes.
            if not page['edits']:
                stem = f'dsh_revision_{number:03d}'
                (source.parent / (stem+'.svg')).write_bytes(source.read_bytes())
            (workspace / 'notes').mkdir(exist_ok=True)
            (workspace / 'notes' / (stem+'.md')).write_text(page['note'], encoding='utf-8')
        rows.append({'source_slide': page['source'], 'svg': stem+'.svg'})
    (workspace / 'page_plan.json').write_text(json.dumps(
        {'schema': 'ppt-master.roundtrip-page-plan.v1', 'pages': rows}), encoding='utf-8')
    print(json.dumps({'pages': len(rows)}))


def verify_chart_edit(package, owner, slide, name, expected):
    parts = adapter.related_parts(package, owner)
    for frame in slide.iter(f'{{{P}}}graphicFrame'):
        named = frame.find(f'.//{{{P}}}cNvPr')
        relation = frame.find(f'.//{{{C}}}chart')
        if relation is not None and named is not None and named.get('name') == name:
            break
    else:
        raise ValueError('更新后的 PPTX 缺少对应图表')
    chart_part = parts[relation.attrib[f'{{{R}}}id']]
    root = ET.fromstring(package.read(chart_part))
    external = root.find(f'.//{{{C}}}externalData')
    workbook = adapter.related_parts(package, chart_part)[external.attrib[f'{{{R}}}id']]
    cells = adapter.workbook_cells(package, workbook)
    series = root.findall(f'.//{{{C}}}ser')
    if len(series) != len(expected['series']):
        raise ValueError('更新后的图表系列数不一致')
    categories = expected['categories']
    if [cells.get(f'A{row+2}') for row in range(len(categories))] != categories:
        raise ValueError('更新后的工作簿类目不一致')
    for index, (actual, target) in enumerate(zip(series, expected['series'])):
        column = chr(ord('B')+index)
        if cells.get(column+'1') != target['name']:
            raise ValueError('更新后的工作簿系列名称不一致')
        points = {int(point.get('idx')): float(point.findtext(f'{{{C}}}v'))
                  for point in actual.findall(f'{{{C}}}val//{{{C}}}pt')}
        for row, value in enumerate(target['values']):
            cell = cells.get(f'{column}{row+2}')
            if value is None:
                if cell is not None or row in points:
                    raise ValueError('缺报数据被写成了数值')
            elif cell is None or row not in points or not (
                    math.isclose(float(cell), value) and math.isclose(points[row], value)):
                raise ValueError(f'图表和工作簿的值不一致（系列 {index+1}，类目 {row+1}）')


def verify_object_edit(package, owner, slide, workspace, node, edit):
    kind = edit['kind']
    if kind == 'text':
        source_id = node.attrib['data-pptx-source-ref'].removeprefix('slide:')
        shapes = slide.find(f'.//{{{P}}}spTree')
        shape = next((shape for shape in shapes if
                      (info := shape.find(f'.//{{{P}}}cNvPr')) is not None and info.get('id') == source_id), None)
        if shape is None or not any(edit['value'] == (t.text or '') for t in shape.iter(f'{{{A}}}t')):
            raise ValueError('修订文字未在原对象中回读')
    elif kind == 'table':
        data = json.loads(node.find(f'{{{SVG}}}metadata').text)
        for frame in slide.iter(f'{{{P}}}graphicFrame'):
            named = frame.find(f'.//{{{P}}}cNvPr')
            table = frame.find(f'.//{{{A}}}tbl')
            if table is not None and named is not None and named.get('name') == data.get('name'):
                break
        else:
            raise ValueError('更新后缺少原生表格')
        row = table.findall(f'{{{A}}}tr')[edit['row']-1]
        cell = row.findall(f'{{{A}}}tc')[edit['column']-1]
        if ''.join(t.text or '' for t in cell.iter(f'{{{A}}}t')) != edit['value']:
            raise ValueError('更新后表格单元格内容不一致')
    elif kind == 'image':
        expected = (workspace / 'images' / edit['asset']).read_bytes()
        parts = adapter.related_parts(package, owner)
        for picture in slide.iter(f'{{{P}}}pic'):
            image = picture.find(f'.//{{{A}}}blip')
            part = parts.get(image.get(f'{{{R}}}embed')) if image is not None else None
            if part and package.read(part) == expected:
                break
        else:
            raise ValueError('替换后的图片未在指定页嵌入')


def verify_revision(workspace, file, plan):
    with ZipFile(workspace / 'sources' / 'source.pptx') as original, ZipFile(file) as output:
        before, after = ordered_slides(original), ordered_slides(output)
        if len(after) != len(plan['pages']):
            raise ValueError('导出页数与编辑计划不一致')
        identity = [page['source'] for page in plan['pages']] == list(range(1, len(before)+1))
        notes = []
        for number, (page, owner) in enumerate(zip(plan['pages'], after), 1):
            original_owner = before[page['source']-1]
            if 'note' in page:
                notes.append({'page': number, 'text': page['note']})
            elif note_lines(notes_for(original, original_owner)) != note_lines(notes_for(output, owner)):
                raise ValueError(f'原稿第 {page["source"]} 页的备注未完整保留')
            if not page['edits']:
                if identity and original.read(original_owner) != output.read(owner):
                    raise ValueError(f'第 {number} 页的可见内容本应原样保留')
                continue
            slide = ET.fromstring(output.read(owner))
            changed = workspace / 'authoring-svg-flat' / f'dsh_revision_{number:03d}.svg'
            edited_tree = ET.parse(changed).getroot()
            checked = set()
            for edit in page['edits']:
                node = next(item for item in edited_tree if item.get('id') == edit['id'])
                if edit['kind'] != 'chart':
                    verify_object_edit(output, owner, slide, workspace, node, edit)
                elif edit['id'] not in checked:
                    checked.add(edit['id'])
                    expected = json.loads(node.find(f'{{{SVG}}}metadata').text)
                    verify_chart_edit(output, owner, slide, expected['name'], expected)
        verify_notes(output, after, notes, exact=False)
    print(json.dumps({'pages': len(after), 'notesPages': [row['page'] for row in notes]}))


def main():
    mode, first, *args = sys.argv[1:]
    if mode == 'verify-notes':
        with ZipFile(first) as package:
            verify_notes(package, ordered_slides(package), adapter.read_json(args[0]), exact=True)
        return
    workspace = Path(first)
    if mode == 'inspect':
        root = ET.parse(authoring_page(workspace, int(args[0]))).getroot()
        print(json.dumps({'page': int(args[0]), 'objects': [info for node in root if (info := edit_info(node))]},
                         ensure_ascii=False))
    elif mode == 'stage':
        stage(workspace, adapter.read_json(args[0]))
    elif mode == 'verify':
        verify_revision(workspace, args[0], adapter.read_json(args[1]))
    else:
        raise ValueError('未知的 PPTX 编辑操作')


if __name__ == '__main__':
    main()
