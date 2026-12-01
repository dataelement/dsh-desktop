from pathlib import Path
from tempfile import TemporaryDirectory
import json
import runpy
import unittest
from xml.etree import ElementTree as ET

workflow = runpy.run_path(str(Path(__file__).resolve().parents[1] /
                              'packages/ppt-runtime/core/lib/ppt-master-workflow.py'))
components = runpy.run_path(str(Path(__file__).resolve().parents[1] /
                                'packages/ppt-runtime/core/lib/ppt-master-components.py'))
amend = workflow['amend']
adapter = workflow['native_adapter']()

SOURCE = '''<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
<rect width="960" height="540" fill="#F8F9FA"/>
<g id="shape-8" data-pptx-source-ref="slide:8"><rect x="800" y="10" width="140" height="60" fill="#C21807"/></g>
<g id="shape-10" data-pptx-source-ref="slide:10"><text x="100" y="100"><tspan>旧示例</tspan></text></g>
</svg>'''


class ComponentLayoutTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        flat = self.root / 'authoring-svg-flat'
        flat.mkdir()
        (flat / 'slide_01.svg').write_text(SOURCE, encoding='utf-8')
        self.base_plan = {
            'page': 1, 'source': 1, 'remove': ['shape-10'],
            'brandKeep': [8], 'protected': [[800, 10, 140, 60]],
            'primaryClearBox': [56, 44, 848, 460], 'surfaceMode': 'light',
        }

    def test_compiles_all_seven_component_kinds_within_bounds_and_disjoint_from_logo(self):
        mother = {
            'title': '季度运营复盘与决策',
            'blocks': [
                {'text': '第一阶段隔离异常队列并暂停批量重试'},
                {'text': '第二阶段按门店分批补同步并核对时间戳'},
                {'text': '第三阶段确认看板归零后解除延迟提示'},
                {'text': '以值班记录和门店抽查为准'},
            ],
            'series': [],
        }
        cases = [
            {'kind': 'cover', 'title': 't', 'subtitle': 'b1'},
            {'kind': 'agenda', 'title': 't', 'items': [{'num': '01', 'ref': 'b1'}, {'num': '02', 'ref': 'b2'}, {'num': '03', 'ref': 'b3'}]},
            {'kind': 'cards', 'title': 't', 'items': [
                {'badge': '01', 'heading': '隔离重试', 'body_ref': 'b1'},
                {'badge': '02', 'heading': '分批同步', 'body_ref': 'b2'},
                {'badge': '03', 'heading': '确认恢复', 'body_ref': 'b3'},
            ], 'footer': 'b4'},
            {'kind': 'timeline', 'title': 't', 'steps': [
                {'time': '次日', 'action_ref': 'b1', 'check_ref': 'b4'},
                {'time': '3天内', 'action_ref': 'b2', 'check_ref': 'b4'},
                {'time': '1周内', 'action_ref': 'b3', 'check_ref': 'b4'},
            ]},
            {'kind': 'rules-list', 'title': 't', 'highlight_index': 1, 'items': [
                {'tag': '边界', 'ref': 'b1'}, {'tag': '退出条件', 'ref': 'b2'}, {'tag': '复核', 'ref': 'b3'},
            ], 'footer': 'b4'},
            {'kind': 'closing-decision', 'title': 't', 'callout_ref': 'b1', 'owners': [
                {'role': '运营', 'ref': 'b2'}, {'role': '研发', 'ref': 'b3'},
            ], 'footer': 'b4'},
        ]
        for layout in cases:
            svg_bytes = amend(self.root, {**self.base_plan, 'layout': layout}, mother, adapter)
            tree = ET.fromstring(svg_bytes)
            comp_groups = [g for g in tree if (g.get('id') or '').startswith('dsh-comp-')]
            self.assertTrue(comp_groups, f'Expected compiled groups for {layout["kind"]}')
            for g in comp_groups:
                gx, gy, gw, gh = map(float, g.attrib['data-pptx-bounds'].split())
                self.assertGreaterEqual(gx, 0)
                self.assertLessEqual(gx + gw, 960.5)
                self.assertLessEqual(gy + gh, 540.5)
                # Verify disjoint from protected Logo box [800, 10, 140, 60]
                ox = min(gx + gw, 940) - max(gx, 800)
                oy = min(gy + gh, 70) - max(gy, 10)
                self.assertFalse(ox > 1 and oy > 1, f'{layout["kind"]} overlapped logo: {g.attrib["data-pptx-bounds"]}')

    def test_kpi_split_allocates_chart_box_automatically_and_passes_project_coverage(self):
        mother = {
            'title': '建议分流准确率已到 94.6%',
            'blocks': [{'text': '第 4 周比现行规则高 3.4 个百分点，且高于 94.0% 的试点门槛。'}],
            'series': [{'columns': ['周次', '模型建议'], 'rows': [['第1周', '92.1%'], ['第4周', '94.6%']]}],
        }
        plan = {
            **self.base_plan,
            'projectData': True,
            'surfaceMode': 'dark',
            'layout': {
                'kind': 'kpi-split', 'title': 't',
                'kpi': {'value': '94.6%', 'label': '第 4 周模型建议', 'note_ref': 'b1'},
            },
            'objects': [{
                'kind': 'nativeTrend', 'id': 'dsh-data-1-1', 'series': [1],
                'box': 'auto', 'inks': ['#38BDF8'], 'endpointLabels': True,
                'chartBackground': '#002C43',
            }],
        }
        svg_bytes = amend(self.root, plan, mother, adapter)
        tree = ET.fromstring(svg_bytes)
        marker = tree.find(".//*[@data-pptx-replace-with='chart']")
        self.assertIsNotNone(marker)
        payload = json.loads(marker[0].text)
        self.assertGreater(payload['width'], 380)
        self.assertGreater(payload['height'], 245)
        self.assertGreaterEqual(adapter.contrast_ratio(payload['style']['text_color'], '#002C43'), 4.5)

    def test_auto_populates_agenda_without_double_numbering_and_adapts_header_to_red_background(self):
        mother = {
            'title': '请批 2,000 箱试供与备车演练',
            'blocks': [
                {'text': '本次评审覆盖四个核心议题'},
                {'text': '01 多长时间恢复同步'},
                {'text': '02 这次实际影响是什么'},
            ],
            'series': [],
        }
        svg_bytes = amend(self.root, {**self.base_plan, 'layout': {'kind': 'agenda'}, 'headerBackground': '#C21807'}, mother, adapter)
        tree = ET.fromstring(svg_bytes)
        header = tree.find(".//*[@id='dsh-comp-p1-header']")
        backdrop = header.find('.//{http://www.w3.org/2000/svg}rect')
        self.assertIsNotNone(backdrop)
        title_text = header.find('.//{http://www.w3.org/2000/svg}text')
        self.assertGreaterEqual(adapter.contrast_ratio(title_text.get('fill'), backdrop.get('fill')), 4.5)
        all_texts = [''.join(t.itertext()) for t in tree.iter('{http://www.w3.org/2000/svg}text')]
        self.assertIn('本次评审覆盖四个核心议题', all_texts)
        self.assertNotIn('01 01 多长时间恢复同步', ' '.join(all_texts))
        self.assertIn('多长时间恢复同步', all_texts)

    def test_kpi_split_and_closing_decision_auto_cover_all_blocks_and_busy_body_backdrop(self):
        # Regression: Customer P3/P4 kpi-split with b2 methodology footnote & Customer P8 closing with 3 colon-separated owners
        kpi_mother = {
            'title': 'B 年度成本最低，比 A 少 6 万元',
            'blocks': [
                {'text': '按 20 万箱折算，A 184 万元、B 178 万元、C 186 万元人民币。'},
                {'text': '年度成本 = 20 万箱 × 每箱运费 + 年度固定费。含税，未计异常赔付与旺季临时加车。'},
            ],
            'series': [{'columns': ['方案', '年度成本（万元）'], 'rows': [['A', '184'], ['B', '178'], ['C', '186']]}],
        }
        kpi_plan = {
            **self.base_plan,
            'projectData': True,
            'layout': {'kind': 'kpi-split'},
            'objects': [{
                'kind': 'nativeCategoryChart', 'chartType': 'column', 'id': 'dsh-data-1-1', 'series': [1],
                'box': 'auto', 'axisTitle': '年度成本（万元）', 'inks': ['#C21807'],
                'chartBackground': '#FFFFFF',
            }],
        }
        amend(self.root, kpi_plan, kpi_mother, adapter)

        closing_mother = {
            'title': '请批 2,000 箱试供与备车演练',
            'blocks': [
                {'text': '建议主供 B，同时保留 A 备选资格。'},
                {'text': '采购部：周五前发出授标通知并锁定阶梯运价。'},
                {'text': '仓配部：下周二完成 2,000 箱试供与冷链温控抽检。'},
                {'text': '品控部：试供结束后 48 小时内出具验收结论。'},
            ],
            'series': [],
        }
        amend(self.root, {**self.base_plan, 'projectData': True, 'objects': [], 'layout': {'kind': 'closing-decision'}}, closing_mother, adapter)
        # Narrow split-photo closing box (Customer Source 4: 376x357) must fit all 3 stacked owner rows without clipping b4
        narrow_closing = {
            **self.base_plan, 'projectData': True, 'objects': [],
            'primaryClearBox': [559, 158, 376, 357], 'protected': [[678, 62, 228, 88]],
            'layout': {'kind': 'closing-decision'},
        }
        amend(self.root, narrow_closing, closing_mother, adapter)

        # Busy body background (e.g. Customer Source 2 photo + red teardrop) gets translucent backdrop; solid background stays borderless
        agenda_mother = {
            'title': '目录',
            'blocks': [{'text': '01 方案对比'}, {'text': '02 风险与备选'}],
            'series': [],
        }
        busy_tree = ET.fromstring(amend(self.root, {**self.base_plan, 'layout': {'kind': 'agenda'}, 'bodyBusy': True}, agenda_mother, adapter))
        busy_agenda = busy_tree.find(".//*[@id='dsh-comp-p1-agenda']")
        self.assertIsNotNone(busy_agenda.find('.//{http://www.w3.org/2000/svg}rect'))
        clean_tree = ET.fromstring(amend(self.root, {**self.base_plan, 'layout': {'kind': 'agenda'}, 'bodyBusy': False}, agenda_mother, adapter))
        clean_agenda = clean_tree.find(".//*[@id='dsh-comp-p1-agenda']")
        self.assertIsNone(clean_agenda.find('.//{http://www.w3.org/2000/svg}rect'))


if __name__ == '__main__':
    unittest.main()
