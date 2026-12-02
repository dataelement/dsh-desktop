from pathlib import Path
from tempfile import TemporaryDirectory
import json
import runpy
import unittest
from xml.etree import ElementTree as ET

module = runpy.run_path(str(Path(__file__).resolve().parents[1] /
                            'packages/ppt-runtime/core/lib/ppt-master-workflow.py'))
amend = module['amend']
source = '''<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
<rect width="960" height="540" fill="#FFFFFF"/>
<g id="shape-8" data-pptx-source-ref="slide:8"><rect width="80" height="50"/></g>
<g id="shape-10" data-pptx-source-ref="slide:10"><text x="100" y="100"><tspan>旧示例</tspan></text></g>
</svg>'''


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        authoring = self.root / 'authoring-svg-flat'
        authoring.mkdir()
        (authoring / 'slide_01.svg').write_text(source, encoding='utf-8')
        self.plan = {'page': 1, 'source': 1, 'brandKeep': [8], 'protected': [[800, 0, 160, 100]]}

    def test_replaces_imported_slot_without_changing_identity(self):
        svg = amend(self.root, {**self.plan, 'replace': {'shape-10': '真实标题'}})
        tree = ET.fromstring(svg)
        self.assertIsNotNone(tree.find(".//*[@id='shape-8']"))
        self.assertEqual(''.join(tree.find(".//*[@id='shape-10']").itertext()), '真实标题')
        # Multi-line rich text shape (e.g. cover main title + subtitle) supports \n in-place replacement.
        multi = source.replace(
            '<g id="shape-10" data-pptx-source-ref="slide:10"><text x="100" y="100"><tspan>旧示例</tspan></text></g>',
            '<g id="shape-10" data-pptx-source-ref="slide:10"><text x="100" y="100"><tspan>旧主标题</tspan></text><text x="100" y="140"><tspan>旧副标题</tspan></text></g>'
        )
        (self.root / 'authoring-svg-flat' / 'slide_01.svg').write_text(multi, encoding='utf-8')
        multi_svg = amend(self.root, {**self.plan, 'replace': {'shape-10': '新主标题\n新副标题'}})
        mtree = ET.fromstring(multi_svg)
        texts = [''.join(t.itertext()) for t in mtree.find(".//*[@id='shape-10']").iter('{http://www.w3.org/2000/svg}text')]
        self.assertEqual(texts, ['新主标题', '新副标题'])
        # Nested paragraph <tspan><tspan>...</tspan></tspan> (e.g. Customer cover shape-45).
        nested = source.replace(
            '<g id="shape-10" data-pptx-source-ref="slide:10"><text x="100" y="100"><tspan>旧示例</tspan></text></g>',
            '<g id="shape-10" data-pptx-source-ref="slide:10"><text x="82" y="389" data-pptx-text-model="paragraphs"><tspan><tspan>项目名称大标题</tspan></tspan><tspan font-size="43"><tspan>项目副标题</tspan></tspan></text></g>'
        )
        (self.root / 'authoring-svg-flat' / 'slide_01.svg').write_text(nested, encoding='utf-8')
        nested_svg = amend(self.root, {**self.plan, 'replace': {'shape-10': '华东冷链采购评审\n旺季锁量与试供分配'}})
        ntree = ET.fromstring(nested_svg)
        paras = [''.join(ts.itertext()) for ts in ntree.find(".//*[@id='shape-10']/{http://www.w3.org/2000/svg}text")]
        self.assertEqual(paras, ['华东冷链采购评审', '旺季锁量与试供分配'])

    def test_rejects_brand_removal_and_layering_over_it(self):
        with self.assertRaisesRegex(ValueError, '保护对象'):
            amend(self.root, {**self.plan, 'remove': ['shape-8']})
        with self.assertRaisesRegex(ValueError, '保护区'):
            amend(self.root, {**self.plan, 'svg':'<g id="panel" data-pptx-bounds="804 36 90 47"><rect width="9" height="9"/></g>'})

    def test_text_frame_is_bounded_and_keeps_authored_baseline(self):
        svg = '<g id="title" data-pptx-bounds="10 20 410 100"><text x="10" y="64" data-pptx-frame="10 20 410 60" xml:space="preserve">中文标题</text></g>'
        output = amend(self.root, {**self.plan, 'remove': ['shape-10'], 'svg': svg})
        self.assertIn(b'data-pptx-text-baseline="metrics-v1"', output)
        with self.assertRaisesRegex(ValueError, '文字框必须在模块边界内'):
            amend(self.root, {**self.plan, 'remove': ['shape-10'], 'svg': svg.replace('410 60', '900 60')})

    def test_project_chart_binds_real_data_and_replaces_sample_chart(self):
        previous=source.replace('</svg>',
            '<g id="old-chart" data-pptx-source-ref="slide:12" data-pptx-semantic-object="chart" '
            'data-pptx-frame="40 160 500 270"/></svg>')
        (self.root/'authoring-svg-flat'/'slide_01.svg').write_text(previous,encoding='utf-8')
        mother={'title':'真实标题','series':[{'columns':['年份','A','B'],
            'rows':[['2022','30%','—'],['2023','50%','20%']]}]}
        plan={**self.plan,'projectData':True,'replace':{'shape-10':'真实标题'},
              'objects':[{'kind':'nativeTrend','id':'dsh-data-1-1','series':[1],
                          'box':[50,160,500,270],'inks':['#1D688A','#172E46'],'endpointLabels':True}]}
        adapter=module['native_adapter']()
        tree=ET.fromstring(amend(self.root,plan,mother,adapter))
        self.assertIsNone(tree.find(".//*[@id='old-chart']"))
        self.assertIsNotNone(tree.find(".//*[@id='shape-8']"))
        marker=tree.find(".//*[@data-pptx-replace-with='chart']")
        payload=json.loads(marker[0].text)
        self.assertEqual(payload['series'][1]['values'],[None,.2])
        self.assertEqual(payload['categories'],['2022','2023'])
        with self.assertRaisesRegex(ValueError,'未在 SVG'):
            amend(self.root,{**plan,'replace':{}},mother,adapter)

    def test_rejects_new_external_assets_and_forbidden_cover_backing(self):
        with self.assertRaisesRegex(ValueError, 'SVG 节点'):
            amend(self.root, {**self.plan, 'svg':'<image href="file:///unrelated"/>'})
        with self.assertRaisesRegex(ValueError, '封面'):
            amend(self.root, {**self.plan, 'role':'cover', 'svg':'<g id="panel" data-pptx-bounds="20 40 90 70"><rect width="9" height="9"/></g>'})

    def test_blocks_retained_template_sample_and_allows_explicit_keep_or_page_number(self):
        with_footer = source.replace('</svg>',
            '<g id="shape-11" data-pptx-source-ref="slide:11"><text x="900" y="520"><tspan>16—05</tspan></text></g>'
            '<g id="shape-12" data-pptx-source-ref="slide:12" data-pptx-semantic-object="table" data-pptx-frame="40 160 400 200"/>'
            '</svg>')
        (self.root / 'authoring-svg-flat' / 'slide_01.svg').write_text(with_footer, encoding='utf-8')
        with self.assertRaises(ValueError) as ctx:
            amend(self.root, self.plan)
        details = getattr(ctx.exception, 'details', {})
        self.assertEqual(details.get('type'), 'template-sample-retained')
        self.assertEqual({item['id'] for item in details.get('samples', [])}, {'shape-10', 'shape-12'})
        # Removing shape-12 and explicitly keeping shape-10 passes; compound page number shape-11 is exempt.
        output = amend(self.root, {**self.plan, 'remove': ['shape-12'], 'keep': ['shape-10']})
        tree = ET.fromstring(output)
        self.assertIsNotNone(tree.find(".//*[@id='shape-10']"))
        self.assertIsNotNone(tree.find(".//*[@id='shape-11']"))
        self.assertIsNone(tree.find(".//*[@id='shape-12']"))

    def test_reports_specific_node_error_for_frame_on_group_and_unframed_baseline(self):
        with self.assertRaisesRegex(ValueError, '只能写在 <text> 节点上，不能写在 <g> 上'):
            amend(self.root, {**self.plan, 'remove': ['shape-10'],
                              'svg': '<g id="card" data-pptx-bounds="10 20 400 100" data-pptx-frame="10 20 400 100"><rect width="10" height="10"/></g>'})
        with self.assertRaisesRegex(ValueError, 'data-pptx-text-baseline 由宿主自动添加'):
            amend(self.root, {**self.plan, 'remove': ['shape-10'],
                              'svg': '<g id="card" data-pptx-bounds="10 20 400 100"><text x="10" y="60" data-pptx-text-baseline="metrics-v1">标题</text></g>'})

    def test_flags_template_cards_and_icons_left_under_native_data_object(self):
        with_cards = source.replace('</svg>',
            '<g id="bg-full" data-pptx-source-ref="slide:2" data-pptx-frame="0 0 960 540"><rect width="960" height="540" fill="#EEF3FA"/></g>'
            '<g id="card-1" data-pptx-source-ref="slide:11" data-pptx-frame="60 150 260 220"><rect x="60" y="150" width="260" height="220" fill="#1D4ED8"/></g>'
            '<g id="icon-1" data-pptx-source-ref="slide:13" data-pptx-frame="270 170 36 36"><rect x="270" y="170" width="36" height="36" fill="#FFFFFF"/></g>'
            '</svg>')
        (self.root / 'authoring-svg-flat' / 'slide_01.svg').write_text(with_cards, encoding='utf-8')
        mother = {'title': '真实标题', 'series': [{'columns': ['项', '值'], 'rows': [['甲', '10'], ['乙', '20']]}]}
        plan = {**self.plan, 'projectData': True, 'replace': {'shape-10': '真实标题'},
                'objects': [{'kind': 'table', 'id': 'dsh-data-1-1', 'object': 'dsh-data-1-1', 'matrix': 1,
                             'box': [50, 140, 240, 200], 'cells': [['s1h1', 's1h2'], ['s1r1c1', 's1r1c2'], ['s1r2c1', 's1r2c2']],
                             'header': '#193F57', 'header_ink': '#FFFFFF', 'background': '#F4F8FA', 'ink': '#172E46'}]}
        adapter = module['native_adapter']()
        with self.assertRaises(ValueError) as ctx:
            amend(self.root, plan, mother, adapter)
        details = getattr(ctx.exception, 'details', {})
        self.assertEqual(details.get('type'), 'template-sample-retained')
        self.assertEqual({item['id'] for item in details.get('samples', [])}, {'card-1', 'icon-1'})
        # Removing both passes while full-slide bg-full is untouched.
        tree = ET.fromstring(amend(self.root, {**plan, 'remove': ['card-1', 'icon-1']}, mother, adapter))
        self.assertIsNotNone(tree.find(".//*[@id='bg-full']"))
        self.assertIsNone(tree.find(".//*[@id='card-1']"))
        self.assertIsNone(tree.find(".//*[@id='icon-1']"))

    def test_flags_imported_use_sample_icons_without_top_level_frame(self):
        icons_dir = self.root / 'icons' / 'imported'
        icons_dir.mkdir(parents=True)
        (icons_dir / 'flat_slide_08_icon1.svg').write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540">'
            '<g data-pptx-source-ref="slide:13" data-pptx-frame="200 220 40 40"><rect x="200" y="220" width="40" height="40"/></g></svg>',
            encoding='utf-8')
        with_use = source.replace('</svg>',
            '<g id="card-bg" data-pptx-source-ref="slide:11" data-pptx-frame="120 180 220 260"><rect x="120" y="180" width="220" height="260" fill="#1D4ED8"/></g>'
            '<g data-icon="imported/flat_slide_08_icon1"/>'
            '</svg>')
        (self.root / 'authoring-svg-flat' / 'slide_01.svg').write_text(with_use, encoding='utf-8')
        with self.assertRaises(ValueError) as ctx:
            amend(self.root, {**self.plan, 'remove': ['shape-10']})
        details = getattr(ctx.exception, 'details', {})
        self.assertEqual(details.get('type'), 'template-sample-retained')
        self.assertEqual({item['id'] for item in details.get('samples', [])}, {'imported/flat_slide_08_icon1'})
        # Card background is preserved when the sample icon is removed.
        tree = ET.fromstring(amend(self.root, {**self.plan, 'remove': ['shape-10', 'imported/flat_slide_08_icon1']}))
        self.assertIsNotNone(tree.find(".//*[@id='card-bg']"))
        self.assertIsNone(tree.find(".//*[@data-icon='imported/flat_slide_08_icon1']"))


if __name__ == '__main__':
    unittest.main()
