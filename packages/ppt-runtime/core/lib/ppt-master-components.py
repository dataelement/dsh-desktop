"""Deterministic consulting-grade parametric slide layout compiler for DSH PPT Master."""
from xml.etree import ElementTree as ET
import math
import re

SVG = 'http://www.w3.org/2000/svg'
LEADING_NUM = re.compile(r'^\s*(?:0?\d{1,2})\s*[.、:：\-—)\]]\s*|^\s*0\d\s+')
KPI_PATTERN = re.compile(r'\d+(?:,\d{3})*(?:\.\d+)?\s*(?:%|个百分点|万元|亿元|万|亿|家|条|单|次|天|小时|分钟|秒)')
VALID_LAYOUT_KINDS = frozenset({
    'cover', 'agenda', 'kpi-split', 'cards', 'timeline', 'rules-list', 'closing-decision',
})

DEFAULT_TOKENS = {
    'grid': {'marginX': 52, 'marginTop': 40, 'marginBottom': 32, 'gutter': 20, 'titleGap': 16, 'sectionGap': 18},
    'typography': {
        'kicker': {'size': 14, 'weight': 600, 'lineHeight': 1.25},
        'title': {'size': 32, 'weight': 700, 'lineHeight': 1.20, 'maxLines': 2},
        'subtitle': {'size': 17, 'weight': 400, 'lineHeight': 1.35, 'maxLines': 2},
        'cardHead': {'size': 19, 'weight': 700, 'lineHeight': 1.28},
        'body': {'size': 17, 'weight': 400, 'lineHeight': 1.44},
        'kpiNum': {'size': 56, 'weight': 700, 'lineHeight': 1.05},
        'footnote': {'size': 13, 'weight': 400, 'lineHeight': 1.30},
    },
    'surfaces': {
        'light': {
            'bg': '#F6F4EE', 'cardBg': '#FFFFFF', 'cardBorder': '#D4DAE0',
            'accent': '#193F57', 'accentSoft': '#E7EEF3', 'ink': '#172E46',
            'mutedInk': '#3B4A59', 'onAccent': '#FFFFFF',
        },
        'dark': {
            'bg': '#002C43', 'cardBg': '#0A3D58', 'cardBorder': '#2B5B75',
            'accent': '#38BDF8', 'accentSoft': '#104A68', 'ink': '#F8FAFC',
            'mutedInk': '#CBD5E1', 'onAccent': '#002C43',
        },
    },
    'brandAccent': '#193F57',
    'fontFamily': 'PingFang SC, Microsoft YaHei, Noto Sans CJK SC, Arial, sans-serif',
}


def q(tag):
    return f'{{{SVG}}}{tag}'


def resolve_text(value, fields, used=None):
    if value is None:
        return ''
    if isinstance(value, (list, tuple)):
        parts = [resolve_text(v, fields, used) for v in value]
        return ' '.join(p for p in parts if p)
    key = str(value).strip()
    if key in fields:
        if used is not None:
            used.add(key)
        return fields[key]
    if used is not None and key:
        for fk, fv in fields.items():
            if fv and fv == key:
                used.add(fk)
    return key


def block_keys(fields):
    return sorted((k for k in fields if re.fullmatch(r'b\d+', k)), key=lambda k: int(k[1:]))


def collect_used_refs(obj, fields, used):
    if isinstance(obj, str):
        key = obj.strip()
        if key in fields:
            used.add(key)
        elif key:
            for fk, fv in fields.items():
                if fv and fv in key:
                    used.add(fk)
    elif isinstance(obj, list):
        for item in obj:
            collect_used_refs(item, fields, used)
    elif isinstance(obj, dict):
        for val in obj.values():
            collect_used_refs(val, fields, used)


def remaining_blocks(fields, used):
    return [k for k in block_keys(fields) if k not in used]


def split_heading_body(text):
    """Split 'Role：duty' into ('Role：', 'duty') while preserving separator for exact coverage."""
    for sep in ('：', ':'):
        if sep in text:
            head, rest = text.split(sep, 1)
            if 1 <= len(head.strip()) <= 18 and rest.strip():
                return head.strip() + sep, rest.strip()
    return '', text


def safe_ink(adapter, ink, bg, size, bold=False):
    if adapter is None:
        return ink
    try:
        resolved, _ = adapter.readable_ink(ink, bg, size, bold)
        return resolved
    except Exception:
        return ink


def is_midtone_bg(adapter, hex_bg):
    if not adapter or not hex_bg or not str(hex_bg).startswith('#'):
        return False
    try:
        lum = adapter.relative_luminance(hex_bg)
        return 0.10 <= lum <= 0.72
    except Exception:
        return False


TRAILING_NUM = re.compile(r'^(.*?)(\d+(?:,\d{3})*(?:\.\d+)?)\s*$')
LEADING_UNIT = re.compile(r'^(?:个百分点|万元|亿元|小时|分钟|箱|万|亿|家|条|单|次|天|秒|个|%|％)')


def keep_number_with_unit(lines):
    """Avoid orphan line breaks between a trailing number and its leading unit (e.g. '2,000' / '箱')."""
    if len(lines) < 2:
        return lines
    out = list(lines)
    for i in range(len(out) - 1):
        m = TRAILING_NUM.match(out[i])
        if m and m.group(1).strip() and LEADING_UNIT.match(out[i + 1].lstrip()):
            out[i] = m.group(1).rstrip()
            out[i + 1] = m.group(2) + ' ' + out[i + 1].lstrip()
    return out


def wrap_lines(adapter, text, width, size, bold=False, max_lines=None):
    text = str(text or '').strip()
    if not text:
        return []
    width = max(40.0, float(width))
    if adapter is not None:
        lines = []
        for para in text.splitlines():
            para = para.strip()
            if not para:
                continue
            lines.extend(adapter.wrap_cell(para, width, size, bold))
    else:
        chars = max(4, int(width / max(size * 0.95, 1)))
        lines = [text[i:i + chars] for i in range(0, len(text), chars)]
    lines = keep_number_with_unit(lines)
    if max_lines and len(lines) > max_lines:
        lines = lines[:max_lines]
    return lines


def fit_text(adapter, text, width, size, max_h, bold=False, line_height=1.36, min_size=12.0):
    """Wrap ALL lines of text, shrinking font size only if needed to fit within max_h without dropping text."""
    text = str(text or '').strip()
    if not text:
        return [], size
    cur_size = float(size)
    floor = max(10.0, float(min_size))
    lines = wrap_lines(adapter, text, width, cur_size, bold)
    while len(lines) * cur_size * line_height > max_h and cur_size > floor:
        cur_size = max(floor, round(cur_size * 0.88, 1))
        lines = wrap_lines(adapter, text, width, cur_size, bold)
    return lines, cur_size


def make_group(gid, bounds):
    x, y, w, h = bounds
    return ET.Element(q('g'), {
        'id': gid,
        'data-pptx-bounds': f'{x:.1f} {y:.1f} {w:.1f} {h:.1f}',
    })


def add_rect(parent, x, y, w, h, fill, rx=0, stroke=None, stroke_width=1, opacity=None):
    attrs = {
        'x': f'{x:.1f}', 'y': f'{y:.1f}', 'width': f'{max(1.0, w):.1f}', 'height': f'{max(1.0, h):.1f}',
        'fill': fill,
    }
    if rx:
        attrs['rx'] = f'{rx:.1f}'
    if stroke:
        attrs['stroke'] = stroke
        attrs['stroke-width'] = f'{stroke_width:g}'
    if opacity is not None and opacity < 1:
        attrs['fill-opacity'] = f'{opacity:.2f}'
    ET.SubElement(parent, q('rect'), attrs)


def add_circle(parent, cx, cy, r, fill, stroke=None, stroke_width=1):
    attrs = {'cx': f'{cx:.1f}', 'cy': f'{cy:.1f}', 'r': f'{r:.1f}', 'fill': fill}
    if stroke:
        attrs['stroke'] = stroke
        attrs['stroke-width'] = f'{stroke_width:g}'
    ET.SubElement(parent, q('circle'), attrs)


def add_line(parent, x1, y1, x2, y2, stroke, width=1.5):
    ET.SubElement(parent, q('line'), {
        'x1': f'{x1:.1f}', 'y1': f'{y1:.1f}', 'x2': f'{x2:.1f}', 'y2': f'{y2:.1f}',
        'stroke': stroke, 'stroke-width': f'{width:g}',
    })


def add_text_block(parent, lines, x, y, w, size, fill, font_family, bold=False, line_height=1.38, align='start', clip_bottom=None):
    if not lines:
        return y
    step = size * line_height
    cur_y = y
    anchor_x = x if align == 'start' else (x + w / 2 if align == 'middle' else x + w)
    for line in lines:
        box_h = max(size * 1.24, step)
        if clip_bottom is not None and cur_y + box_h > clip_bottom + 1.5:
            # Squeeze remaining box height instead of dropping frozen text lines
            rem = clip_bottom - cur_y
            if rem < size * 0.9:
                break
            box_h = rem
        baseline = cur_y + min(size * 0.90, box_h * 0.82)
        node = ET.SubElement(parent, q('text'), {
            'x': f'{anchor_x:.1f}',
            'y': f'{baseline:.1f}',
            'font-size': f'{size:g}',
            'font-weight': '700' if bold else '400',
            'fill': fill,
            'font-family': font_family,
            'text-anchor': align,
            'data-pptx-frame': f'{x:.1f} {cur_y:.1f} {w:.1f} {box_h:.1f}',
            'data-pptx-text-baseline': 'metrics-v1',
        })
        node.text = line
        cur_y += min(step, box_h)
    return cur_y


def clamp_box(box, canvas):
    cw, ch = float(canvas[0]), float(canvas[1])
    x = max(0.0, min(cw - 40.0, float(box[0])))
    y = max(0.0, min(ch - 40.0, float(box[1])))
    w = max(40.0, min(cw - x, float(box[2])))
    h = max(40.0, min(ch - y, float(box[3])))
    return (x, y, w, h)


def shrink_from_protected(box, protected):
    x, y, w, h = box
    for region in protected:
        rx, ry, rw, rh = map(float, region)
        ox = min(x + w, rx + rw) - max(x, rx)
        oy = min(y + h, ry + rh) - max(y, ry)
        if ox <= 1 or oy <= 1:
            continue
        options = []
        if rx > x + 120:
            options.append((x, y, rx - x - 12, h))
        if rx + rw < x + w - 120:
            options.append((rx + rw + 12, y, (x + w) - (rx + rw + 12), h))
        if ry > y + 80:
            options.append((x, y, w, ry - y - 12))
        if ry + rh < y + h - 80:
            options.append((x, ry + rh + 12, w, (y + h) - (ry + rh + 12)))
        valid = [opt for opt in options if opt[2] >= 120 and opt[3] >= 80]
        if valid:
            x, y, w, h = max(valid, key=lambda o: o[2] * o[3])
    return (x, y, w, h)


def resolve_canvas_area(plan, canvas, tokens):
    grid = tokens['grid']
    cw, ch = float(canvas[0]), float(canvas[1])
    raw = plan.get('primaryClearBox')
    if isinstance(raw, (list, tuple)) and len(raw) == 4:
        area = clamp_box(raw, canvas)
    else:
        area = (grid['marginX'], grid['marginTop'], cw - 2 * grid['marginX'], ch - grid['marginTop'] - grid['marginBottom'])
    return shrink_from_protected(area, plan.get('protected', []))


def scaled_typo(tokens, scale):
    base = tokens.get('typography') or DEFAULT_TOKENS['typography']
    factor = 1.0 if tokens.get('scale') else scale
    return {
        k: {**v, 'size': round(v['size'] * factor)}
        for k, v in base.items()
    }


def has_auto_data_object(plan):
    return any(obj.get('box') == 'auto' for obj in plan.get('objects', []))


def render_header(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg=None, header_busy=False, used=None):
    x, y, w, h = area
    groups = []
    kicker = resolve_text(layout.get('kicker'), fields, used)
    title = resolve_text(layout.get('title', 't'), fields, used)
    subtitle = resolve_text(layout.get('subtitle'), fields, used)
    bg = header_bg or surface['bg']
    need_backdrop = bool(header_busy or (header_bg and is_midtone_bg(adapter, header_bg)))
    pad_x = 16.0 * scale if need_backdrop else 0.0
    pad_y = 12.0 * scale if need_backdrop else 0.0
    eff_bg = surface['cardBg'] if need_backdrop else bg
    tx = x + pad_x
    tw = max(80.0, w - 2 * pad_x)
    header_top = y
    cur_y = y + pad_y
    g = make_group(f'dsh-comp-p{page_num}-header', (x, header_top, w, 10))
    pending = []
    if kicker:
        ks = typo['kicker']['size']
        k_ink = safe_ink(adapter, surface['accent'], eff_bg, 12, False)
        pending.append(([kicker], cur_y, ks, k_ink, True, typo['kicker']['lineHeight']))
        cur_y += ks * typo['kicker']['lineHeight'] + 5 * scale
    if title:
        t_lines, ts = fit_text(adapter, title, tw, typo['title']['size'], min(h * 0.28, 120 * scale),
                               bold=True, line_height=typo['title']['lineHeight'], min_size=18 * scale)
        t_ink = safe_ink(adapter, surface['ink'], eff_bg, 12, False)
        pending.append((t_lines, cur_y, ts, t_ink, True, typo['title']['lineHeight']))
        cur_y += len(t_lines) * ts * typo['title']['lineHeight'] + 8 * scale
    if subtitle:
        s_lines, ss = fit_text(adapter, subtitle, tw, typo['subtitle']['size'], min(h * 0.18, 84 * scale),
                               bold=False, line_height=typo['subtitle']['lineHeight'], min_size=13 * scale)
        s_ink = safe_ink(adapter, surface['mutedInk'], eff_bg, 12, False)
        pending.append((s_lines, cur_y, ss, s_ink, False, typo['subtitle']['lineHeight']))
        cur_y += len(s_lines) * ss * typo['subtitle']['lineHeight'] + 4 * scale
    header_h = max(32.0 * scale, cur_y - header_top + pad_y + 2 * scale)
    g.set('data-pptx-bounds', f'{x:.1f} {header_top:.1f} {w:.1f} {header_h:.1f}')
    if need_backdrop and pending:
        add_rect(g, x, header_top, w, header_h, surface['cardBg'], rx=8 * scale, opacity=0.97)
    for lines, ly, lsize, lcolor, lbold, llh in pending:
        add_text_block(g, lines, tx, ly, tw, lsize, lcolor, font_family, lbold, llh, clip_bottom=header_top + header_h)
    if len(g):
        groups.append(g)
    return groups, header_top + header_h + 16 * scale


def render_footer(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, body_busy=False, used=None):
    footer_text = resolve_text(layout.get('footer'), fields, used)
    if not footer_text:
        return None, 0.0
    x, y, w, h = area
    # Reserve right-corner clearance so footnotes never collide with bottom-right slide page numbers (e.g. 16—03).
    fw = max(120.0, w - 92.0 * scale)
    pad_x = 12.0 * scale if body_busy else 0.0
    pad_y = 6.0 * scale if body_busy else 2.0 * scale
    f_lines, fs = fit_text(adapter, footer_text, max(80.0, fw - 2 * pad_x), typo['footnote']['size'],
                           min(h * 0.18, 68 * scale), bold=False, line_height=typo['footnote']['lineHeight'], min_size=11 * scale)
    fh = len(f_lines) * fs * typo['footnote']['lineHeight'] + pad_y * 2 + 4 * scale
    fy = y + h - fh - 12.0 * scale
    g = make_group(f'dsh-comp-p{page_num}-footer', (x, fy, fw, fh))
    eff_bg = surface['cardBg'] if body_busy else surface['bg']
    if body_busy:
        add_rect(g, x, fy, fw, fh, surface['cardBg'], rx=6 * scale, opacity=0.97)
    f_ink = safe_ink(adapter, surface['mutedInk'], eff_bg, 12, False)
    add_text_block(g, f_lines, x + pad_x, fy + pad_y, max(80.0, fw - 2 * pad_x), fs, f_ink, font_family, False,
                   typo['footnote']['lineHeight'], clip_bottom=fy + fh)
    return g, fh + 22.0 * scale


def compile_cover(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg=None, header_busy=False, body_busy=False):
    x, y, w, h = area
    used = set()
    bkeys = block_keys(fields)
    title = resolve_text(layout.get('title', 't'), fields, used)
    subtitle = resolve_text(layout.get('subtitle') or (bkeys[0] if bkeys else None), fields, used)
    meta = resolve_text(layout.get('meta') or (bkeys[1] if len(bkeys) > 1 else None), fields, used)
    extra = [fields[k] for k in remaining_blocks(fields, used)]
    if extra:
        meta = '  ·  '.join([p for p in [meta, *extra] if p])
    # If cover freezes both main title and subtitle into a single 't' string separated by newline, split for visual hierarchy
    # while keeping exact adjacent text order so content-coverage still matches 100%.
    if not subtitle and '\n' in title:
        parts = [p.strip() for p in title.splitlines() if p.strip()]
        if len(parts) >= 2:
            title = parts[0]
            subtitle = '\n'.join(parts[1:])
    # Covers never slap an opaque white backdrop box over template artwork; render clean typography directly.
    bg = header_bg or surface['bg']
    tw = max(100.0, w * 0.90)
    t_lines, ts = fit_text(adapter, title, tw, round(typo['title']['size'] * 1.52), h * 0.48, bold=True, line_height=1.18, min_size=24 * scale)
    s_lines, ss = fit_text(adapter, subtitle, tw * 0.94, round(typo['subtitle']['size'] * 1.14), h * 0.24, bold=False, line_height=1.35, min_size=15 * scale) if subtitle else ([], typo['subtitle']['size'])
    m_lines, ms = fit_text(adapter, meta, tw * 0.92, round(typo['footnote']['size'] * 1.08), h * 0.20, bold=False, line_height=1.35, min_size=12 * scale) if meta else ([], typo['footnote']['size'])
    total_h = (len(t_lines) * ts * 1.18
               + (14 * scale + len(s_lines) * ss * 1.35 if s_lines else 0)
               + (12 * scale + len(m_lines) * ms * 1.35 if m_lines else 0)
               + 24 * scale)
    top = y + max(12.0 * scale, (h - total_h) * 0.40)
    box_h = min(h - (top - y), total_h + 12 * scale)
    g = make_group(f'dsh-comp-p{page_num}-cover', (x, top, w, box_h))
    add_rect(g, x, top, 64 * scale, 5 * scale, surface['accent'], rx=2.5 * scale)
    cur = top + 18 * scale
    accent_ok = adapter.contrast_ratio(surface['accent'], bg) >= 4.5 if hasattr(adapter, 'contrast_ratio') else False
    t_ink = surface['accent'] if accent_ok else safe_ink(adapter, surface['ink'], bg, 12, False)
    cur = add_text_block(g, t_lines, x, cur, tw, ts, t_ink, font_family, True, 1.18, clip_bottom=top + box_h)
    if s_lines:
        cur += 12 * scale
        s_ink = safe_ink(adapter, surface['mutedInk'], bg, 12, False)
        cur = add_text_block(g, s_lines, x, cur, tw * 0.94, ss, s_ink, font_family, False, 1.35, clip_bottom=top + box_h)
    if m_lines:
        cur += 10 * scale
        m_ink = safe_ink(adapter, surface['mutedInk'], bg, 12, False)
        add_text_block(g, m_lines, x, cur, tw * 0.92, ms, m_ink, font_family, False, 1.35, clip_bottom=top + box_h)
    return [g], {}


def compile_agenda(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg=None, header_busy=False, body_busy=False):
    bkeys = block_keys(fields)
    used = set()
    effective_layout = dict(layout)
    items = list(effective_layout.get('items') or [])
    if not items and bkeys:
        if (not effective_layout.get('subtitle') and len(bkeys) >= 3
                and not LEADING_NUM.match(fields[bkeys[0]])
                and (LEADING_NUM.match(fields[bkeys[1]]) or len(bkeys) >= 5)):
            effective_layout['subtitle'] = bkeys[0]
            item_keys = bkeys[1:]
        else:
            item_keys = bkeys
        items = [{'num': f'{i:02d}', 'ref': k} for i, k in enumerate(item_keys, 1)]
    else:
        collect_used_refs(effective_layout, fields, used)
        for extra_k in remaining_blocks(fields, used):
            if not effective_layout.get('subtitle') and not LEADING_NUM.match(fields[extra_k]) and len(items) >= 3:
                effective_layout['subtitle'] = extra_k
            else:
                items.append({'num': f'{len(items) + 1:02d}', 'ref': extra_k})
            used.add(extra_k)
    groups, body_y = render_header(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, used)
    footer_g, footer_h = render_footer(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, body_busy, used)
    x, y, w, h = area
    body_h = max(100.0 * scale, (y + h - footer_h) - body_y)
    n = max(1, len(items))
    pad_x = 20.0 * scale if body_busy else 0.0
    pad_y = 14.0 * scale if body_busy else 0.0
    inner_h = max(80.0 * scale, body_h - 2 * pad_y)
    row_h = min(76.0 * scale, inner_h / n)
    used_h = row_h * n + 2 * pad_y
    start_y = body_y + max(0.0, (body_h - used_h) * 0.16)
    g = make_group(f'dsh-comp-p{page_num}-agenda', (x, start_y, w, used_h))
    bg = surface['cardBg'] if body_busy else surface['bg']
    if body_busy:
        add_rect(g, x, start_y, w, used_h, surface['cardBg'], rx=10 * scale, opacity=0.97)
    num_size = round(typo['cardHead']['size'] * 1.20)
    lbl_size = round(typo['cardHead']['size'] * 1.02)
    num_w = 64.0 * scale
    iw = max(80.0, w - 2 * pad_x)
    for idx, item in enumerate(items):
        ry = start_y + pad_y + idx * row_h
        if idx > 0:
            add_line(g, x + pad_x, ry, x + pad_x + iw, ry, surface['cardBorder'], 1.0 * scale)
        num_text = str(item.get('num') or f'{idx + 1:02d}')
        num_ink = safe_ink(adapter, surface['accent'], bg, 12, False)
        add_text_block(g, [num_text], x + pad_x + 4 * scale, ry + max(6 * scale, (row_h - num_size * 1.2) / 2),
                       num_w, num_size, num_ink, font_family, True, 1.2, clip_bottom=ry + row_h)
        raw_label = resolve_text(item.get('ref', item.get('text', '')), fields, used)
        stripped = LEADING_NUM.sub('', raw_label).strip()
        label = stripped if (stripped and raw_label.startswith(num_text)) else raw_label
        b_ink = safe_ink(adapter, surface['ink'], bg, 12, False)
        lines, eff_size = fit_text(adapter, label, iw - num_w - 20 * scale, lbl_size, max(24 * scale, row_h - 10 * scale),
                                   bold=False, line_height=1.28, min_size=13 * scale)
        text_h = len(lines) * eff_size * 1.28
        add_text_block(g, lines, x + pad_x + num_w + 12 * scale, ry + max(6 * scale, (row_h - text_h) / 2),
                       iw - num_w - 20 * scale, eff_size, b_ink, font_family, False, 1.28, clip_bottom=ry + row_h)
    groups.append(g)
    if footer_g is not None:
        groups.append(footer_g)
    return groups, {}


def compile_kpi_split(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg=None, header_busy=False, body_busy=False):
    bkeys = block_keys(fields)
    used = set()
    effective_layout = dict(layout)
    kpi = dict(effective_layout.get('kpi') or {})
    if not kpi.get('value'):
        m = KPI_PATTERN.search(fields.get('t', '')) or (KPI_PATTERN.search(fields[bkeys[0]]) if bkeys else None)
        if m:
            kpi['value'] = m.group(0)
    if not kpi.get('note_ref') and not kpi.get('note') and bkeys:
        kpi['note_ref'] = bkeys[0]
    effective_layout['kpi'] = kpi
    collect_used_refs(effective_layout, fields, used)
    # Auto-consume all remaining bN blocks (e.g. b2 methodology/source footnote) so coverage never fails.
    rem = remaining_blocks(fields, used)
    extra_notes = []
    if rem:
        if not effective_layout.get('footer'):
            effective_layout['footer'] = rem[-1]
            used.add(rem[-1])
            rem = rem[:-1]
        extra_notes = rem
        used.update(extra_notes)

    groups, body_y = render_header(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, used)
    footer_g, footer_h = render_footer(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, body_busy, used)
    x, y, w, h = area
    body_h = max(160.0 * scale, (y + h - footer_h) - body_y)
    side = effective_layout.get('side', 'left')
    gutter = 26.0 * scale
    kpi_w = round(w * 0.31)
    chart_w = w - kpi_w - gutter
    kpi_x = x if side == 'left' else x + chart_w + gutter
    chart_x = x + kpi_w + gutter if side == 'left' else x

    val_text = resolve_text(kpi.get('value', ''), fields)
    lbl_text = resolve_text(kpi.get('label', ''), fields)
    note_parts = [resolve_text(kpi.get('note_ref', kpi.get('note', '')), fields)] + [fields[k] for k in extra_notes]
    note_text = '\n'.join(p for p in note_parts if p)

    pad = 16.0 * scale if body_busy else 0.0
    bg = surface['cardBg'] if body_busy else surface['bg']
    iw = max(80.0, kpi_w - 2 * pad)
    ks = typo['kpiNum']['size']
    ls = typo['cardHead']['size']
    bs = typo['body']['size']
    val_lines, eff_ks = fit_text(adapter, val_text, iw, ks, body_h * 0.28, bold=True, line_height=1.08, min_size=28 * scale) if val_text else ([], ks)
    lbl_lines, eff_ls = fit_text(adapter, lbl_text, iw, ls, body_h * 0.20, bold=True, line_height=1.28, min_size=14 * scale) if lbl_text else ([], ls)
    avail_note_h = max(60.0 * scale, body_h - 2 * pad - len(val_lines) * eff_ks * 1.08 - len(lbl_lines) * eff_ls * 1.28 - 44 * scale)
    note_lines, eff_bs = fit_text(adapter, note_text, iw, bs, avail_note_h, bold=False, line_height=1.40, min_size=13 * scale) if note_text else ([], bs)

    content_h = (len(val_lines) * eff_ks * 1.08 + (8 * scale if val_lines else 0)
                 + 18 * scale
                 + len(lbl_lines) * eff_ls * 1.28 + (10 * scale if lbl_lines else 0)
                 + len(note_lines) * eff_bs * 1.40 + 2 * pad)
    start_y = body_y + max(4.0 * scale, (body_h - content_h) * 0.22)
    box_h = min(body_h - (start_y - body_y), content_h + 14 * scale)
    g = make_group(f'dsh-comp-p{page_num}-kpi', (kpi_x, start_y, kpi_w, box_h))
    if body_busy:
        add_rect(g, kpi_x, start_y, kpi_w, box_h, surface['cardBg'], rx=10 * scale, opacity=0.93)
    cur = start_y + pad
    if val_lines:
        k_ink = safe_ink(adapter, surface['accent'], bg, 12, False)
        cur = add_text_block(g, val_lines, kpi_x + pad, cur, iw, eff_ks, k_ink, font_family, True, 1.08, clip_bottom=start_y + box_h - pad * 0.5)
        cur += 8 * scale
    add_rect(g, kpi_x + pad, cur, 48 * scale, 4 * scale, surface['accent'], rx=2 * scale)
    cur += 14 * scale
    if lbl_lines:
        l_ink = safe_ink(adapter, surface['ink'], bg, 12, False)
        cur = add_text_block(g, lbl_lines, kpi_x + pad, cur, iw, eff_ls, l_ink, font_family, True, 1.28, clip_bottom=start_y + box_h - pad * 0.5)
        cur += 8 * scale
    if note_lines:
        b_ink = safe_ink(adapter, surface['mutedInk'], bg, 12, False)
        add_text_block(g, note_lines, kpi_x + pad, cur, iw, eff_bs, b_ink, font_family, False, 1.40, clip_bottom=start_y + box_h - pad * 0.5)
    groups.append(g)
    if footer_g is not None:
        groups.append(footer_g)
    allocated = {'primary': [round(chart_x), round(body_y), round(chart_w), round(body_h)]}
    return groups, allocated


def compile_cards(layout, fields, area, surface, typo, font_family, adapter, page_num, plan, scale, header_bg=None, header_busy=False, body_busy=False):
    bkeys = block_keys(fields)
    used = set()
    effective_layout = dict(layout)
    items = list(effective_layout.get('items') or [])
    if not items and bkeys:
        for idx, k in enumerate(bkeys[:4], 1):
            head, body = split_heading_body(fields[k])
            items.append({'badge': f'{idx:02d}', 'heading': head, 'body_ref': k if not head else body})
            used.add(k)
        if len(bkeys) > 4 and not effective_layout.get('footer'):
            effective_layout['footer'] = bkeys[4:]
            used.update(bkeys[4:])
    else:
        collect_used_refs(effective_layout, fields, used)
        rem = remaining_blocks(fields, used)
        if rem:
            if not effective_layout.get('footer'):
                effective_layout['footer'] = rem
            else:
                for k in rem:
                    head, body = split_heading_body(fields[k])
                    items.append({'badge': f'{len(items) + 1:02d}', 'heading': head, 'body_ref': k if not head else body})
            used.update(rem)

    groups, body_y = render_header(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, used)
    footer_g, footer_h = render_footer(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, body_busy, used)
    x, y, w, h = area
    avail_h = max(120.0 * scale, (y + h - footer_h) - body_y)
    allocated = {}
    if has_auto_data_object(plan):
        # Reserve bottom 58% for native table/chart, keep cards compact on top 38%
        cards_h = max(100.0 * scale, avail_h * 0.36)
        data_y = body_y + cards_h + 16 * scale
        data_h = max(120.0 * scale, avail_h - cards_h - 16 * scale)
        allocated['primary'] = [round(x), round(data_y), round(w), round(data_h)]
        body_h = cards_h
    else:
        body_h = avail_h

    n = max(1, len(items))
    gutter = 18.0 * scale
    panels = plan.get('reusablePanels') or []
    use_panels = bool(effective_layout.get('reuse_panels') and len(panels) >= n and not allocated)
    card_w = (w - gutter * (n - 1)) / n
    pad = 18.0 * scale
    est_iw = max(60.0, card_w - 2 * pad)
    max_est_h = 0.0
    for item in items:
        h_est = 36.0 * scale
        if resolve_text(item.get('badge'), fields):
            h_est += round(typo['cardHead']['size'] * 0.90) * 1.2 + 8 * scale
        hd = resolve_text(item.get('heading'), fields)
        if hd:
            h_est += len(wrap_lines(adapter, hd, est_iw, typo['cardHead']['size'], True)) * typo['cardHead']['size'] * 1.26 + 10 * scale
        bd = resolve_text(item.get('body_ref', item.get('body', '')), fields)
        if bd:
            h_est += len(wrap_lines(adapter, bd, est_iw, typo['body']['size'], False)) * typo['body']['size'] * 1.38 + 8 * scale
        max_est_h = max(max_est_h, h_est)
    card_h = min(body_h, max(160.0 * scale, max_est_h + 24.0 * scale)) if not allocated else body_h
    card_top = body_y + max(0.0, (body_h - card_h) * 0.22)
    g = make_group(f'dsh-comp-p{page_num}-cards', (x, card_top, w, card_h))
    min_x, min_y, max_r, max_b = x, card_top, x + w, card_top + card_h
    for idx, item in enumerate(items):
        if use_panels:
            _, pbox, pfill = panels[idx][:3]
            cx, cy, cw, ch = map(float, pbox)
            cbg = pfill if isinstance(pfill, str) and pfill.startswith('#') else surface['cardBg']
            min_x, min_y = min(min_x, cx), min(min_y, cy)
            max_r, max_b = max(max_r, cx + cw), max(max_b, cy + ch)
        else:
            cx = x + idx * (card_w + gutter)
            cy, cw, ch = card_top, card_w, card_h
            cbg = surface['cardBg']
            stroke = surface['cardBorder'] if cbg.upper() == surface['bg'].upper() else None
            add_rect(g, cx, cy, cw, ch, cbg, rx=8 * scale, stroke=stroke, stroke_width=1, opacity=0.95 if body_busy else None)
            add_rect(g, cx, cy, cw, 5 * scale, surface['accent'], rx=2 * scale)
        iw = max(60.0, cw - 2 * pad)
        cur = cy + 18 * scale
        bottom_limit = cy + ch - pad * 0.5
        badge = resolve_text(item.get('badge'), fields)
        heading = resolve_text(item.get('heading'), fields)
        body = resolve_text(item.get('body_ref', item.get('body', '')), fields)
        if badge:
            bs_num = round(typo['cardHead']['size'] * 0.90)
            b_ink = safe_ink(adapter, surface['accent'], cbg, 12, False)
            cur = add_text_block(g, [badge], cx + pad, cur, iw, bs_num, b_ink, font_family, True, 1.2, clip_bottom=bottom_limit)
            cur += 6 * scale
        if heading:
            h_lines, hs = fit_text(adapter, heading, iw, typo['cardHead']['size'], max(26 * scale, (bottom_limit - cur) * 0.42),
                                   bold=True, line_height=1.26, min_size=13 * scale)
            h_ink = safe_ink(adapter, surface['ink'], cbg, 12, False)
            cur = add_text_block(g, h_lines, cx + pad, cur, iw, hs, h_ink, font_family, True, 1.26, clip_bottom=bottom_limit)
            cur += 8 * scale
        if body:
            b_lines, bs = fit_text(adapter, body, iw, typo['body']['size'], max(28 * scale, bottom_limit - cur),
                                   bold=False, line_height=1.38, min_size=12 * scale)
            t_ink = safe_ink(adapter, surface['mutedInk'] if not use_panels else surface['ink'], cbg, 12, False)
            add_text_block(g, b_lines, cx + pad, cur, iw, bs, t_ink, font_family, False, 1.38, clip_bottom=bottom_limit)
    g.set('data-pptx-bounds', f'{min_x:.1f} {min_y:.1f} {max_r - min_x:.1f} {max_b - min_y:.1f}')
    groups.append(g)
    if footer_g is not None:
        groups.append(footer_g)
    return groups, allocated


def compile_timeline(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg=None, header_busy=False, body_busy=False):
    bkeys = block_keys(fields)
    used = set()
    effective_layout = dict(layout)
    steps = list(effective_layout.get('steps') or [])
    if not steps and bkeys:
        parsed = [(k, *split_heading_body(fields[k])) for k in bkeys[:5]]
        trailing_footer = None
        if len(parsed) >= 3 and not effective_layout.get('footer') and not parsed[-1][1] and all(h for _, h, _ in parsed[:-1]):
            trailing_footer = [parsed.pop()[0]]
        for idx, (k, head, body) in enumerate(parsed, 1):
            steps.append({'time': head or f'阶段 {idx}', 'action_ref': k if not head else body})
            used.add(k)
        rest_footer = [*(trailing_footer or []), *bkeys[5:]]
        if rest_footer and not effective_layout.get('footer'):
            effective_layout['footer'] = rest_footer
            used.update(rest_footer)
    else:
        collect_used_refs(effective_layout, fields, used)
        rem = remaining_blocks(fields, used)
        if rem:
            if not effective_layout.get('footer'):
                effective_layout['footer'] = rem
            else:
                for k in rem:
                    head, body = split_heading_body(fields[k])
                    steps.append({'time': head or f'阶段 {len(steps) + 1}', 'action_ref': k if not head else body})
            used.update(rem)

    groups, body_y = render_header(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, used)
    footer_g, footer_h = render_footer(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, body_busy, used)
    x, y, w, h = area
    body_h = max(120.0 * scale, (y + h - footer_h) - body_y)
    n = max(1, len(steps))
    direction = effective_layout.get('direction', 'auto')
    if direction == 'auto':
        direction = 'horizontal' if n <= 4 and w >= 580 * scale else 'vertical'
    pad = 16.0 * scale if body_busy else 0.0
    bg = surface['cardBg'] if body_busy else surface['bg']
    g = make_group(f'dsh-comp-p{page_num}-timeline', (x, body_y, w, body_h))
    if body_busy:
        add_rect(g, x, body_y, w, body_h, surface['cardBg'], rx=10 * scale, opacity=0.93)
    ix, iy, iw, ih = x + pad, body_y + pad, max(100.0, w - 2 * pad), max(80.0, body_h - 2 * pad)
    if direction == 'horizontal':
        gutter = 18.0 * scale
        col_w = (iw - gutter * (n - 1)) / n
        top_offset = iy + max(8 * scale, ih * 0.08)
        rail_y = top_offset + 12 * scale
        add_line(g, ix + 12 * scale, rail_y, ix + iw - 12 * scale, rail_y, surface['cardBorder'], 2.0 * scale)
        bottom_limit = iy + ih - 6 * scale
        for idx, step in enumerate(steps):
            cx = ix + idx * (col_w + gutter)
            time_txt = resolve_text(step.get('time', ''), fields)
            act_txt = resolve_text(step.get('action_ref', step.get('action', '')), fields)
            chk_txt = resolve_text(step.get('check_ref', step.get('check', '')), fields)
            add_circle(g, cx + 10 * scale, rail_y, 7 * scale, surface['accent'])
            if idx > 0:
                add_line(g, cx - gutter / 2, rail_y + 24 * scale, cx - gutter / 2, bottom_limit, surface['cardBorder'], 1.0 * scale)
            cur = rail_y + 24 * scale
            t_lines, ts = fit_text(adapter, time_txt, col_w, typo['cardHead']['size'], 52 * scale, bold=True, line_height=1.24, min_size=13 * scale)
            cur = add_text_block(g, t_lines, cx, cur, col_w, ts,
                                 safe_ink(adapter, surface['accent'], bg, 12, False), font_family, True, 1.24, clip_bottom=bottom_limit)
            cur += 8 * scale
            if act_txt:
                a_max = (bottom_limit - cur) * (0.55 if chk_txt else 0.96)
                a_lines, hs = fit_text(adapter, act_txt, col_w, typo['cardHead']['size'], max(28 * scale, a_max), bold=True, line_height=1.30, min_size=12 * scale)
                cur = add_text_block(g, a_lines, cx, cur, col_w, hs,
                                     safe_ink(adapter, surface['ink'], bg, 12, False), font_family, True, 1.30, clip_bottom=bottom_limit)
                cur += 8 * scale
            if chk_txt:
                c_lines, bs = fit_text(adapter, chk_txt, col_w, typo['body']['size'], max(24 * scale, bottom_limit - cur), bold=False, line_height=1.38, min_size=12 * scale)
                add_text_block(g, c_lines, cx, cur, col_w, bs,
                               safe_ink(adapter, surface['mutedInk'], bg, 12, False), font_family, False, 1.38, clip_bottom=bottom_limit)
    else:
        gap = 10.0 * scale
        row_h = max(44.0 * scale, (ih - gap * (n - 1)) / n)
        tag_w = min(155.0 * scale, iw * 0.24)
        for idx, step in enumerate(steps):
            ry = iy + idx * (row_h + gap)
            if idx > 0:
                add_line(g, ix, ry - gap / 2, ix + iw, ry - gap / 2, surface['cardBorder'], 1.0 * scale)
            time_txt = resolve_text(step.get('time', ''), fields)
            act_txt = resolve_text(step.get('action_ref', step.get('action', '')), fields)
            chk_txt = resolve_text(step.get('check_ref', step.get('check', '')), fields)
            t_lines, ts = fit_text(adapter, time_txt, tag_w, typo['cardHead']['size'], max(22 * scale, row_h - 10 * scale), bold=True, line_height=1.24, min_size=12 * scale)
            add_text_block(g, t_lines, ix, ry + 6 * scale, tag_w, ts,
                           safe_ink(adapter, surface['accent'], bg, 12, False), font_family, True, 1.24, clip_bottom=ry + row_h)
            rx = ix + tag_w + 14 * scale
            rw = iw - tag_w - 14 * scale
            combined = f'{act_txt}  |  {chk_txt}' if act_txt and chk_txt else (act_txt or chk_txt)
            c_lines, bs = fit_text(adapter, combined, rw, typo['body']['size'], max(22 * scale, row_h - 10 * scale), bold=False, line_height=1.34, min_size=12 * scale)
            add_text_block(g, c_lines, rx, ry + 6 * scale, rw, bs,
                           safe_ink(adapter, surface['ink'], bg, 12, False), font_family, False, 1.34, clip_bottom=ry + row_h)
    groups.append(g)
    if footer_g is not None:
        groups.append(footer_g)
    return groups, {}


def compile_rules_list(layout, fields, area, surface, typo, font_family, adapter, page_num, plan, scale, header_bg=None, header_busy=False, body_busy=False):
    bkeys = block_keys(fields)
    used = set()
    effective_layout = dict(layout)
    items = list(effective_layout.get('items') or [])
    if not items and bkeys:
        for k in bkeys[:5]:
            tag, body = split_heading_body(fields[k])
            items.append({'tag': tag, 'ref': k if not tag else body})
            used.add(k)
        if len(bkeys) > 5 and not effective_layout.get('footer'):
            effective_layout['footer'] = bkeys[5:]
            used.update(bkeys[5:])
    else:
        collect_used_refs(effective_layout, fields, used)
        rem = remaining_blocks(fields, used)
        if rem:
            if not effective_layout.get('footer'):
                effective_layout['footer'] = rem
            else:
                for k in rem:
                    tag, body = split_heading_body(fields[k])
                    items.append({'tag': tag, 'ref': k if not tag else body})
            used.update(rem)

    groups, body_y = render_header(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, used)
    footer_g, footer_h = render_footer(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, body_busy, used)
    x, y, w, h = area
    avail_h = max(120.0 * scale, (y + h - footer_h) - body_y)
    allocated = {}
    if has_auto_data_object(plan):
        rules_h = max(90.0 * scale, avail_h * 0.34)
        data_y = body_y + rules_h + 14 * scale
        data_h = max(120.0 * scale, avail_h - rules_h - 14 * scale)
        allocated['primary'] = [round(x), round(data_y), round(w), round(data_h)]
        body_h = rules_h
    else:
        body_h = avail_h

    n = max(1, len(items))
    hi = effective_layout.get('highlight_index')
    pad = 16.0 * scale if body_busy else 0.0
    gap = 8.0 * scale
    ih = max(72.0 * scale, body_h - 2 * pad)
    row_h = min(92.0 * scale, (ih - gap * (n - 1)) / n)
    g = make_group(f'dsh-comp-p{page_num}-rules', (x, body_y, w, body_h))
    bg = surface['cardBg'] if body_busy else surface['bg']
    if body_busy:
        add_rect(g, x, body_y, w, body_h, surface['cardBg'], rx=10 * scale, opacity=0.93)
    ix, iy, iw = x + pad, body_y + pad, max(100.0, w - 2 * pad)
    for idx, item in enumerate(items):
        ry = iy + idx * (row_h + gap)
        is_hi = hi is not None and idx == hi
        cbg = surface['accentSoft'] if is_hi else bg
        if is_hi:
            add_rect(g, ix, ry, iw, row_h, cbg, rx=6 * scale)
            add_rect(g, ix, ry, 5 * scale, row_h, surface['accent'], rx=2 * scale)
        elif idx > 0:
            add_line(g, ix, ry - gap / 2, ix + iw, ry - gap / 2, surface['cardBorder'], 1.0 * scale)
        tag = resolve_text(item.get('tag', ''), fields)
        text = resolve_text(item.get('ref', item.get('text', '')), fields)
        cur_x = ix + (16 * scale if is_hi else 4 * scale)
        rem_w = iw - (28 * scale if is_hi else 8 * scale)
        if tag:
            tw = min(160.0 * scale, rem_w * 0.26)
            t_lines, ts = fit_text(adapter, tag, tw, typo['cardHead']['size'], max(22 * scale, row_h - 10 * scale), bold=True, line_height=1.24, min_size=12 * scale)
            add_text_block(g, t_lines, cur_x, ry + 10 * scale, tw, ts,
                           safe_ink(adapter, surface['accent'], cbg, 12, False), font_family, True, 1.24, clip_bottom=ry + row_h - 4 * scale)
            cur_x += tw + 14 * scale
            rem_w -= tw + 14 * scale
        b_lines, bs = fit_text(adapter, text, rem_w, typo['body']['size'], max(22 * scale, row_h - 10 * scale), bold=is_hi, line_height=1.38, min_size=12 * scale)
        add_text_block(g, b_lines, cur_x, ry + 10 * scale, rem_w, bs,
                       safe_ink(adapter, surface['ink'], cbg, 12, False), font_family, is_hi, 1.38, clip_bottom=ry + row_h - 4 * scale)
    groups.append(g)
    if footer_g is not None:
        groups.append(footer_g)
    return groups, allocated


def compile_closing_decision(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg=None, header_busy=False, body_busy=False):
    bkeys = block_keys(fields)
    used = set()
    effective_layout = dict(layout)
    collect_used_refs(effective_layout, fields, used)
    if not effective_layout.get('callout_ref') and not effective_layout.get('callout'):
        rem = remaining_blocks(fields, used)
        if rem:
            effective_layout['callout_ref'] = rem[0]
            used.add(rem[0])
    owners = list(effective_layout.get('owners') or [])
    rem = remaining_blocks(fields, used)
    if not owners and rem:
        for k in rem[:4]:
            role, duty = split_heading_body(fields[k])
            owners.append({'role': role or '负责人', 'ref': k if not role else duty})
            used.add(k)
        rem = remaining_blocks(fields, used)
    if rem:
        if len(owners) < 4 and all('：' in fields[k] or ':' in fields[k] for k in rem):
            for k in rem[:4 - len(owners)]:
                role, duty = split_heading_body(fields[k])
                owners.append({'role': role or '负责人', 'ref': k if not role else duty})
                used.add(k)
            rem = remaining_blocks(fields, used)
        if rem:
            if not effective_layout.get('footer'):
                effective_layout['footer'] = rem
            else:
                for k in rem:
                    role, duty = split_heading_body(fields[k])
                    owners.append({'role': role, 'ref': k if not role else duty})
            used.update(rem)
    effective_layout['owners'] = owners

    groups, body_y = render_header(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, used)
    footer_g, footer_h = render_footer(effective_layout, fields, area, surface, typo, font_family, adapter, page_num, scale, body_busy, used)
    x, y, w, h = area
    body_h = max(120.0 * scale, (y + h - footer_h) - body_y)
    pad = 16.0 * scale if body_busy else 0.0
    bg = surface['cardBg'] if body_busy else surface['bg']
    ix, iw = x + pad, max(100.0, w - 2 * pad)
    callout = resolve_text(effective_layout.get('callout_ref', effective_layout.get('callout', '')), fields)
    is_stacked = bool(owners and len(owners) >= 2 and (iw / len(owners) < 150.0 * scale))

    # Measure compact content height so closing cards never stretch into giant empty white boxes.
    avail_ih = max(80.0, body_h - 2 * pad)
    callout_lines, cs = ([], typo['cardHead']['size'])
    ch = 0.0
    if callout:
        callout_lines, cs = fit_text(adapter, callout, iw - 28 * scale, typo['cardHead']['size'],
                                     min(76.0 * scale, avail_ih * 0.30), bold=True, line_height=1.28, min_size=12 * scale)
        ch = max(40.0 * scale, len(callout_lines) * cs * 1.28 + 18 * scale)
    callout_gap = (16 * scale if is_stacked else 24 * scale) if callout else 0.0
    rem_h = max(64.0 * scale, avail_ih - ch - callout_gap)
    n = len(owners)
    if is_stacked and n:
        gap = 8.0 * scale
        row_h = min(64.0 * scale, max(22.0 * scale, (rem_h - gap * (n - 1)) / n))
        owners_h = row_h * n + gap * (n - 1)
    elif n:
        owners_h = min(rem_h, 150.0 * scale)
    else:
        owners_h = 0.0
    used_h = min(body_h, ch + callout_gap + owners_h + 2 * pad + 8 * scale)
    start_y = body_y + max(0.0, (body_h - used_h) * 0.16)
    g = make_group(f'dsh-comp-p{page_num}-closing', (x, start_y, w, used_h))
    if body_busy:
        add_rect(g, x, start_y, w, used_h, surface['cardBg'], rx=10 * scale, opacity=0.97)
    iy = start_y + pad
    cur_y = iy
    if callout:
        # Editorial left-accent callout bar (clean consulting aesthetic instead of a heavy solid pill button).
        add_rect(g, ix, cur_y, iw, ch, surface['accentSoft'], rx=6 * scale)
        add_rect(g, ix, cur_y, 5 * scale, ch, surface['accent'], rx=2 * scale)
        add_text_block(g, callout_lines, ix + 18 * scale, cur_y + max(6 * scale, (ch - len(callout_lines) * cs * 1.28) / 2),
                       iw - 28 * scale, cs, safe_ink(adapter, surface['ink'], surface['accentSoft'], 12, False),
                       font_family, True, 1.28, clip_bottom=cur_y + ch - 2 * scale)
        cur_y += ch + callout_gap
    if owners:
        bottom_limit = start_y + used_h - pad * 0.5
        if is_stacked:
            gap = 8.0 * scale
            row_h = min(64.0 * scale, max(22.0 * scale, (bottom_limit - cur_y - gap * (n - 1)) / n))
            role_w = min(92.0 * scale, iw * 0.28)
            for idx, owner in enumerate(owners):
                ry = cur_y + idx * (row_h + gap)
                if idx > 0:
                    add_line(g, ix, ry - gap / 2, ix + iw, ry - gap / 2, surface['cardBorder'], 1.0 * scale)
                role = resolve_text(owner.get('role', ''), fields)
                duty = resolve_text(owner.get('ref', owner.get('text', '')), fields)
                if role and duty:
                    base_role = role.rstrip('：:').strip()
                    for sep in ('：', ':'):
                        prefix = base_role + sep
                        if base_role and duty.startswith(prefix):
                            role = prefix
                            duty = duty[len(prefix):].strip()
                            break
                row_bot = min(bottom_limit, ry + row_h)
                if role:
                    r_lines, rs = fit_text(adapter, role, role_w, typo['cardHead']['size'], max(16 * scale, row_h - 4 * scale), bold=True, line_height=1.20, min_size=11 * scale)
                    add_text_block(g, r_lines, ix, ry + 3 * scale, role_w, rs,
                                   safe_ink(adapter, surface['accent'], bg, 12, False), font_family, True, 1.20, clip_bottom=row_bot)
                if duty:
                    dx = ix + (role_w + 8 * scale if role else 0)
                    dw = max(60.0, iw - (role_w + 8 * scale if role else 0))
                    d_lines, bs = fit_text(adapter, duty, dw, typo['body']['size'], max(16 * scale, row_h - 4 * scale), bold=False, line_height=1.28, min_size=11 * scale)
                    add_text_block(g, d_lines, dx, ry + 3 * scale, dw, bs,
                                   safe_ink(adapter, surface['ink'], bg, 12, False), font_family, False, 1.28, clip_bottom=row_bot)
        else:
            gutter = 20.0 * scale
            col_w = (iw - gutter * (n - 1)) / n
            for idx, owner in enumerate(owners):
                ox = ix + idx * (col_w + gutter)
                add_rect(g, ox, cur_y, col_w, 3 * scale, surface['accent'], rx=1.5 * scale)
                role = resolve_text(owner.get('role', ''), fields)
                duty = resolve_text(owner.get('ref', owner.get('text', '')), fields)
                if role and duty:
                    base_role = role.rstrip('：:').strip()
                    for sep in ('：', ':'):
                        prefix = base_role + sep
                        if base_role and duty.startswith(prefix):
                            role = prefix
                            duty = duty[len(prefix):].strip()
                            break
                oy = cur_y + 14 * scale
                if role:
                    r_lines, rs = fit_text(adapter, role, col_w, typo['cardHead']['size'], max(24 * scale, owners_h * 0.36), bold=True, line_height=1.24, min_size=12 * scale)
                    oy = add_text_block(g, r_lines, ox, oy, col_w, rs,
                                        safe_ink(adapter, surface['accent'], bg, 12, False), font_family, True, 1.24, clip_bottom=bottom_limit)
                    oy += 8 * scale
                if duty:
                    d_lines, bs = fit_text(adapter, duty, col_w, typo['body']['size'], max(26 * scale, bottom_limit - oy), bold=False, line_height=1.40, min_size=12 * scale)
                    add_text_block(g, d_lines, ox, oy, col_w, bs,
                                   safe_ink(adapter, surface['ink'], bg, 12, False), font_family, False, 1.40, clip_bottom=bottom_limit)
    groups.append(g)
    if footer_g is not None:
        groups.append(footer_g)
    return groups, {}


def compile_layout(plan, mother_page, canvas, adapter=None):
    """Compile a declarative plan['layout'] into bounded PPT Master SVG groups + optional auto chart boxes."""
    layout = plan.get('layout')
    if not layout:
        return [], {}
    kind = layout.get('kind')
    if kind not in VALID_LAYOUT_KINDS:
        raise ValueError(f'不支持的 layout.kind: {kind}')
    scale = float(canvas[0]) / 960.0
    tokens = plan.get('designTokens') or DEFAULT_TOKENS
    typo = scaled_typo(tokens, scale)
    font_family = tokens.get('fontFamily') or DEFAULT_TOKENS['fontFamily']
    mode = plan.get('surfaceMode', 'light')
    surface = (tokens.get('surfaces') or DEFAULT_TOKENS['surfaces']).get(mode, DEFAULT_TOKENS['surfaces']['light'])
    fields = adapter.items(mother_page) if (mother_page and adapter) else {}
    area = resolve_canvas_area(plan, canvas, tokens)
    page_num = plan.get('page', 1)
    header_bg = plan.get('headerBackground')
    header_busy = bool(plan.get('headerBusy'))
    body_busy = bool(plan.get('bodyBusy'))

    if kind == 'cover':
        return compile_cover(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, body_busy)
    if kind == 'agenda':
        return compile_agenda(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, body_busy)
    if kind == 'kpi-split':
        return compile_kpi_split(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, body_busy)
    if kind == 'cards':
        return compile_cards(layout, fields, area, surface, typo, font_family, adapter, page_num, plan, scale, header_bg, header_busy, body_busy)
    if kind == 'timeline':
        return compile_timeline(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, body_busy)
    if kind == 'rules-list':
        return compile_rules_list(layout, fields, area, surface, typo, font_family, adapter, page_num, plan, scale, header_bg, header_busy, body_busy)
    return compile_closing_decision(layout, fields, area, surface, typo, font_family, adapter, page_num, scale, header_bg, header_busy, body_busy)
