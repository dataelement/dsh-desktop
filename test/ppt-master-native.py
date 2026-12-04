import json
import runpy
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest.mock import patch


adapter = Path(__file__).resolve().parents[1] / 'packages/ppt-runtime/core/lib/ppt-master-native.py'
native = runpy.run_path(str(adapter))
wrap_cell = native['wrap_cell']


class NativeRoundTripTest(unittest.TestCase):
    def test_palette_reads_resolved_table_metadata_and_body_title_colors(self):
        svg = native['SVG']
        root = ET.fromstring(f'''<svg xmlns="{svg}">
            <g><text fill="#BC1E16" font-size="24">Title</text>
            <text fill="#625751" font-size="14">Body</text></g>
            <metadata /></svg>''')
        self.assertIsNone(native['source_table_colors'](root))
        derived = native['source_page_colors'](root, '#FFFFFF')
        self.assertEqual((derived['header'], derived['ink'], derived['alternate']),
                         ('#BC1E16', '#625751', '#FFFFFF'))
        border = {'style': 'solid', 'color': '#94A1AF', 'width': .75}
        root.find(f'{{{svg}}}metadata').text = json.dumps({
            'schema': 'ppt-master.semantic-table.v2',
            'defaults': {'cell': {'fill': '#F0ECE8', 'borders': {'top': border}},
                         'run': {'color': '#243039'}},
            'rows': [[{'fill': '#223A55', 'paragraphs': [{'runs': [{'color': '#FEFEFE'}]}]}],
                     [{}], [{'fill': '#FFFFFF'}], [{}]],
        })
        palette = native['source_table_colors'](root)
        self.assertEqual(palette, {'header': '#223A55', 'header_ink': '#FEFEFE',
                                  'background': '#F0ECE8', 'alternate': '#FFFFFF',
                                  'ink': '#243039', 'borders': {'top': border}})
        self.assertEqual([native['table_cell_fill'](palette, row) for row in range(4)],
                         ['#223A55', '#F0ECE8', '#FFFFFF', '#F0ECE8'])

    def test_adaptive_cleanup_preserves_brand_and_generated_group(self):
        p = native['P']
        slide = f'''<p:sld xmlns:p="{p}"><p:cSld><p:spTree>
          <p:nvGrpSpPr><p:cNvPr id="1" name=""/></p:nvGrpSpPr><p:grpSpPr/>
          <p:sp><p:nvSpPr><p:cNvPr id="14" name="unrepresented sample"/> </p:nvSpPr></p:sp>
          <p:sp><p:nvSpPr><p:cNvPr id="42" name="unrepresented decoration"/></p:nvSpPr></p:sp>
          <p:pic><p:nvPicPr><p:cNvPr id="26" name="logo"/></p:nvPicPr></p:pic>
          <p:grpSp><p:nvGrpSpPr><p:cNvPr id="23" name="dsh-authoring-2"/></p:nvGrpSpPr></p:grpSp>
        </p:spTree></p:cSld></p:sld>'''.encode()
        filtered = native['prune_sample_objects'](slide, {'page':2,'sampleFragments':[14],'brandKeep':[26]})
        ids = [node.get('id') for node in ET.fromstring(filtered).iter(f'{{{p}}}cNvPr')]
        self.assertEqual(ids,['1','42','26','23'])
        with self.assertRaises(ValueError):
            native['prune_sample_objects'](slide, {'page':2,'keep':[],'brandKeep':[99]})


class NativeTextWrapTest(unittest.TestCase):
    def test_native_trend_derives_blank_points_and_percent_units_from_locked_fields(self):
        fields={'s1h1':'年份','s1h2':'采用率','s1h3':'生成式 AI',
                's1r1c1':'2024','s1r1c2':'78%','s1r1c3':'—',
                's1r2c1':'2025','s1r2c2':'88%','s1r2c3':'70.1%'}
        plan={'id':'trend-test','box':[40,80,700,300],'series':[1],'inks':['#C8102E','#0A2342']}
        root=ET.Element('g')
        self.assertEqual(native['add_native_trend'](root,fields,plan,[1000,600]), set(fields))
        chart=root[0]
        self.assertEqual(chart.get('data-pptx-replace-with'),'chart')
        data=json.loads(chart[0].text)
        self.assertEqual(data['categories'],['2024','2025'])
        self.assertEqual(data['series'][1]['values'],[None,.701])
        self.assertEqual(data['series'][1]['data_labels']['number_format'],'0.0%')

    def test_opaque_panel_cannot_intersect_brand_box(self):
        root=ET.Element('svg')
        group=ET.SubElement(root,'g')
        native['add'](group,'rect',x=680,y=52,width=300,height=240,fill='#FFFFFF',data_dsh_object=1)
        issues,_=native['check_painted_page'](root,group,[1000,600],[[750,40,140,65]])
        self.assertEqual([issue['type'] for issue in issues],['brand-covered'])

    def test_spaced_trend_repositions_labels_with_same_points_and_text(self):
        fields={'s1h1':'年份','s1h2':'使用 AI','s1h3':'使用生成式 AI',
            's1r1c1':'2017','s1r1c2':'20%','s1r1c3':'—',
            's1r2c1':'2024','s1r2c2':'78%','s1r2c3':'71%',
            's1r3c1':'2025','s1r3c2':'88%','s1r3c3':'70%'}
        old, spaced = (ET.Element('g') for _ in range(2))
        trend={'box':[467,225,715,320],'series':[1],'inks':['#FFD400','#202224']}
        for group, plan in ((old, trend), (spaced, {**trend, 'labelLayout':'spaced'})):
            self.assertEqual(native['add_trend'](group, fields, plan, [1280,720]), set(fields))
        labels=lambda group: {node.text: node for node in group.findall(f'{{{native["SVG"]}}}text')}
        self.assertEqual(list(labels(old)), list(labels(spaced)))
        self.assertEqual([node.attrib for node in old if node.tag.endswith('}circle')],
            [node.attrib for node in spaced if node.tag.endswith('}circle')])
        self.assertLess(float(labels(spaced)['25'].get('x')), float(labels(old)['25'].get('x')))
        self.assertGreater(float(labels(spaced)['20%'].get('x')), float(labels(old)['20%'].get('x')))
        self.assertGreater(float(labels(spaced)['年份'].get('y')), float(labels(spaced)['—'].get('y')))

    def test_final_han_character_moves_with_its_phrase(self):
        self.assertEqual(
            wrap_cell('初筛、整理历史记录', 88, 10),
            ['初筛、', '整理历史记录'],
        )

    def test_keeps_two_characters_together_without_punctuation(self):
        self.assertEqual(wrap_cell('客户交付验收', 55, 10), ['客户交付', '验收'])

    def test_preserves_a_line_that_fits(self):
        self.assertEqual(wrap_cell('回款周期 21 天', 125, 10), ['回款周期 21 天'])

    def test_measured_symbol_can_fit_where_the_fast_estimate_does_not(self):
        with patch.dict(wrap_cell.__globals__, {'text_width':lambda _text,_size,_bold:24}):
            self.assertEqual(wrap_cell('→',25,24),['→'])

    def test_detects_narrow_bar_labels_and_uses_retained_backing(self):
        root=ET.fromstring(f'''<svg xmlns="{native['SVG']}" width="1000" height="600">
            <rect x="0" y="0" width="1000" height="600" fill="#FFFFFF"/>
            <g data-pptx-prst="rect" data-pptx-frame="490 100 460 400">
              <path fill="#202224"/>
            </g></svg>''')
        layer=native['add'](root,'g')
        small=native['add_text'](layer,'监管不确定性',60,200,63,22,'#202224',True,'start',[1000,600])
        small.set('data-dsh-object','1')
        small.set('data-dsh-field','s3r3c1')
        for obj,label,x,ink in ((2,'深底标题',510,'#202224'),(3,'浅底标签',60,'#FFFFFF')):
            node=native['add_text'](layer,label,x,250,160,22,ink,True,'start',[1000,600])
            node.set('data-dsh-object',str(obj))
        issues, changes=native['check_painted_page'](root,layer,[1000,600])
        self.assertEqual([(x['object'],x['field'],x['type']) for x in issues],[(1,'s3r3c1','component-width')])
        self.assertEqual([(x['object'],x['background']) for x in changes],[(2,'#202224'),(3,'#FFFFFF')])
        self.assertTrue(all(x['newRatio']>=3 for x in changes))

    def test_adaptive_table_aligns_comparisons_and_keeps_quantities_with_units(self):
        root=ET.Element(f"{{{native['SVG']}}}svg")
        grid=[['h1','h2','h3','h4'],['r1c1','r1c2','r1c3','r1c4'],['r2c1','r2c2','r2c3','r2c4']]
        cells=[['指标','较早值','最新值','口径/期间'],
               ['推理成本','2022-11：20 美元/百万 token','2024-10：0.07 美元/百万 token',
                '包含长说明与对比口径，较短数字列不需要占用同等空间'],
               ['通过率','2.7%','66.3%','同一数据集']]
        fields=dict(zip(sum(grid,[]),sum(cells,[])))
        fields['b1']='建议：按实际任务与环境设置上线门槛。'
        obj={'id':'comparison','object':1,'box':[40,110,780,330],'cells':grid,
             'size':15,'adaptiveTable':True,'header':'#AB2219','header_ink':'#FFFFFF',
             'background':'#F7F7F7','ink':'#333333','tableContext':{'intro':'同口径对比','conclusion':'b1'}}
        self.assertEqual(native['add_matrix'](root,fields,obj,[960,540],[]),set(fields))
        self.assertEqual([g.get('id') for g in root],['comparison-intro','comparison-conclusion','comparison'])
        table=json.loads(root[-1][-1].text)
        self.assertNotEqual(table['row_heights'][1],table['row_heights'][2])
        self.assertGreater(table['column_widths'][3],table['column_widths'][0])
        self.assertEqual(table['rows'][1][1]['align'],'r')
        latest=table['rows'][1][2]
        self.assertTrue(latest['bold'])
        self.assertEqual(latest['color'],'#AB2219')
        paragraphs=latest.get('paragraphs', [latest.get('text')])
        self.assertTrue(any('0.07 美元/百万 token' in line for line in paragraphs))
        self.assertEqual(''.join(paragraphs),fields['r1c3'])
        self.assertLess(table['y']+table['height'],440)

    def test_table_fallback_uses_one_preview_text_per_metadata_line(self):
        root=ET.Element(f"{{{native['SVG']}}}g")
        fields={'s1h1':'指标','s1h2':'较早值','s1r1c1':'推理价格','s1r1c2':'2022-11：20 美元/百万 token'}
        table={'id':'matrix-5-8','object':8,'box':[20,20,290,160],'widths':[2,1],
            'cells':[['s1h1','s1h2'],['s1r1c1','s1r1c2']],'size':14,'header':'#202224',
            'header_ink':'#FFFFFF','background':'#F5F3EE','ink':'#202224'}
        native['add_matrix'](root,fields,table,[1000,600],[])
        group=root[0]
        metadata=json.loads(group[-1].text)
        lines=[node.text for node in group if node.get('data-dsh-field')=='s1r1c2']
        self.assertGreater(len(lines),1)
        self.assertEqual(lines,metadata['rows'][1][1]['paragraphs'])
        self.assertEqual(''.join(lines),fields['s1r1c2'])

    def test_colliding_percentages_report_both_fields_and_minimum_separation(self):
        root=ET.Element(f"{{{native['SVG']}}}svg")
        layer=native['add'](root,'g')
        for index,text,x,field in ((9,'24%',770,'s2r1c2'),(11,'11%',818,'s2r1c3')):
            label=native['add_text'](layer,text,x,316,90,30,'#202224',True,'start',[1280,720])
            label.set('data-dsh-object',str(index))
            label.set('data-dsh-field',field)
        checks,_=native['check_painted_page'](root,layer,[1280,720])
        issue=checks[0]
        self.assertEqual((issue['type'],issue['object'],issue['withObject']),('object-text-collision',9,11))
        self.assertEqual((issue['field'],issue['withField']),('s2r1c2','s2r1c3'))
        self.assertIn('向右移至少',issue['issue'])
        label.set('x','845')
        self.assertEqual(native['check_painted_page'](root,layer,[1280,720])[0],[])

    def test_a_later_table_hides_title_but_a_background_can_be_overlaid(self):
        root=ET.Element(f"{{{native['SVG']}}}svg")
        group=native['add'](root,'g')
        title=native['add_text'](group,'动作',115,231.8,720,56,'#202224',True,'start',[1280,720])
        title.set('data-dsh-object','1')
        title.set('data-dsh-field','t')
        table=native['add'](group,'g',data_dsh_object=2,data_dsh_table_box='104 215 690 330')
        checks,_=native['check_painted_page'](root,group,[1280,720])
        self.assertEqual((checks[0]['type'],checks[0]['object'],checks[0]['withObject']),('object-text-covered',1,2))
        self.assertIn('y≥247px',checks[0]['issue'])
        group.remove(table)
        group.insert(0,table)
        self.assertEqual(native['check_painted_page'](root,group,[1280,720])[0],[])

    def test_detect_sample_residue_catches_unremoved_source_text_and_respects_keep_and_brand(self):
        from tempfile import TemporaryDirectory
        svg = native['SVG']
        with TemporaryDirectory() as tmp:
            root_dir = Path(tmp)
            flat = root_dir / 'authoring-svg-flat'
            flat.mkdir()
            (flat / 'slide_02.svg').write_text(f'''<svg xmlns="{svg}" width="960" height="540">
                <g id="shape-1" data-pptx-source-ref="slide:1"><text><tspan>Brand Logo</tspan></text></g>
                <g id="shape-2" data-pptx-source-ref="slide:2"><text><tspan>Export destinations</tspan></text></g>
                <g id="shape-3" data-pptx-source-ref="slide:3"><text><tspan>Section Tag</tspan></text></g>
                <g id="shape-4" data-pptx-source-ref="slide:4"><text><tspan>02</tspan></text></g>
            </svg>''', encoding='utf-8')
            plan = {'source': 2, 'mode': 'native', 'brandKeep': [1], 'keep': ['shape-3']}
            expected = {'t': '目录'}
            segments = ['brandlogo', 'exportdestinations', 'sectiontag', '02', '目录']
            residue = native['detect_sample_residue'](root_dir, plan, expected, segments)
            self.assertEqual([item['id'] for item in residue], ['shape-2'])
            # Clean output without exportdestinations passes.
            clean = native['detect_sample_residue'](root_dir, plan, expected, ['brandlogo', 'sectiontag', '02', '目录'])
            self.assertEqual(clean, [])

    def test_native_charts_adapt_colors_to_dark_background_and_set_zero_baseline(self):
        fields = {'s1h1': '供应商', 's1h2': '成本（万元）',
                  's1r1c1': 'A 方案', 's1r1c2': '178',
                  's1r2c1': 'B 方案', 's1r2c2': '184'}
        dark_bg = '#002C43'
        root = ET.Element(f'{{{native["SVG"]}}}svg')
        adjustments = []
        plan = {'id': 'dsh-data-4-1', 'chartType': 'bar', 'box': [40, 120, 520, 260],
                'series': [1], 'axisTitle': '成本（万元）', 'inks': ['#172E46'],
                'ink': '#0F2537', 'chartBackground': dark_bg, 'templateAccent': '#38BDF8'}
        native['add_native_category_chart'](root, fields, plan, [960, 540], adjustments)
        payload = json.loads(root[0][0].text)
        self.assertEqual(payload['axes']['value']['minimum'], 0)
        self.assertGreaterEqual(native['contrast_ratio'](payload['style']['text_color'], dark_bg), 4.5)
        self.assertGreaterEqual(native['contrast_ratio'](payload['data_labels']['color'], dark_bg), 4.5)
        self.assertGreaterEqual(native['contrast_ratio'](payload['style']['colors'][0], dark_bg), 3.0)
        grid_ratio = native['contrast_ratio'](payload['style']['grid_color'], dark_bg)
        self.assertGreaterEqual(grid_ratio, 1.3)
        self.assertLessEqual(grid_ratio, 3.0)
        self.assertEqual({item['part'] for item in adjustments}, {'chart-ink', 'chart-grid', 'chart-series-1'})
        # Negative values keep automatic axis minimum.
        neg_fields = {**fields, 's1r1c2': '-10'}
        neg_root = ET.Element(f'{{{native["SVG"]}}}svg')
        native['add_native_category_chart'](neg_root, neg_fields, {**plan, 'chartBackground': '#FFFFFF', 'ink': '#172E46'}, [960, 540])
        neg_payload = json.loads(neg_root[0][0].text)
        self.assertNotIn('minimum', neg_payload['axes']['value'])
        # Authored light card behind chart overrides dark source preview background.
        authored_root = ET.fromstring(f'''<svg xmlns="{native['SVG']}" width="960" height="540">
            <rect x="0" y="0" width="960" height="540" fill="#002C43"/>
            <g id="chart-card" data-pptx-bounds="30 110 540 280"><rect x="30" y="110" width="540" height="280" fill="#F8FAFC"/></g>
        </svg>''')
        native['add_native_category_chart'](authored_root, fields, {**plan, 'chartBackground': dark_bg, 'ink': '#E2E8F0'}, [960, 540])
        authored_payload = json.loads(authored_root[-1][0].text)
        self.assertGreaterEqual(native['contrast_ratio'](authored_payload['style']['text_color'], '#F8FAFC'), 4.5)


if __name__ == '__main__':
    unittest.main()
