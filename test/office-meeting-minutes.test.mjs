import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')

it('renders the government notice from editable text and keeps the curated source', async () => {
  const { stdout } = await promisify(execFile)(python, ['-I', '-B', '-c', `
import json
import zipfile
from pathlib import Path
from PIL import Image
root = Path('.build/office-runtime/templates')
image = Image.open(root / 'government-notice/pages/1.webp').convert('RGB')
source = Path('packages/dsh-desktop-office/sources/curated/government-notice/example.docx')
with zipfile.ZipFile(root / 'government-notice/example.docx') as archive:
    media = [name for name in archive.namelist() if name.startswith('word/media/')]
red_page = sum(1 for pixel in image.getdata() if pixel[0] > 160 and pixel[1] < 100 and pixel[2] < 100)
print(json.dumps({'redPage': red_page, 'media': media, 'originalSource': (root / 'government-notice/example.docx').read_bytes() == source.read_bytes()}))
`])
  const result = JSON.parse(stdout)
  expect(result.originalSource).toBe(true)
  expect(result.media).toEqual([])
  expect(result.redPage).toBeGreaterThan(1000)
})

it('keeps the approved meeting editable with native headings, fifteen actions and preserved relative deadlines', async () => {
  const { stdout } = await promisify(execFile)(python, ['-I', '-B', '-c', `
import json
from pathlib import Path
from docx import Document
from docx.oxml.ns import qn
source = Path('packages/dsh-desktop-office/sources/curated/meeting-minutes/example.docx')
sample = Path('.build/office-runtime/templates/meeting-minutes/example.docx')
document = Document(sample)
table = document.tables[0]
title = next(p for p in document.paragraphs if p.style.name == 'Title')
text = '\\n'.join(cell.text for row in table.rows for cell in row.cells)
grid = [int(col.get(qn('w:w'))) for col in table._tbl.find(qn('w:tblGrid'))]
result = {'sameSource':source.read_bytes()==sample.read_bytes(), 'actions':len(table.rows)-1,
          'columns':len(table.columns), 'grid':grid, 'todayCount':text.count('今天下班前'),
          'reviewTime':'明天下午对齐' in text, 'marketPolish':'市场润色话术' in text,
          'absoluteDeadline':'2024-07-23' in text or '2024-07-22' in text,
          'titleBorder':title._p.find('./'+qn('w:pPr')+'/'+qn('w:pBdr')) is not None,
          'styleBorder':document.styles['Title']._element.find('./'+qn('w:pPr')+'/'+qn('w:pBdr')) is not None,
          'headingStyles':sorted({p.style.name for p in document.paragraphs if p.style.name.startswith('Heading')})}
print(json.dumps(result))
`])
  expect(JSON.parse(stdout)).toEqual({ sameSource: true, actions: 15, columns: 3,
    grid: [5783, 1757, 2097], todayCount: 2, reviewTime: true, marketPolish: true,
    absoluteDeadline: false, titleBorder: false, styleBorder: false, headingStyles: ['Heading 1', 'Heading 2'] })
})

it('renders complete meeting title glyphs using the explicit Chinese font family', async () => {
  const { stdout } = await promisify(execFile)(python, ['-I', '-B', '-c', `
import json
import zipfile
from pathlib import Path
from lxml import etree
from PIL import Image
root = Path('.build/office-runtime/templates/meeting-minutes')
ns = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
with zipfile.ZipFile(root / 'example.docx') as archive:
    families = {font for name in ('word/document.xml', 'word/styles.xml', 'word/footer1.xml')
                for font in etree.fromstring(archive.read(name)).xpath('//w:rFonts/@w:eastAsia', namespaces=ns)}
proof = json.loads((root / 'preview-checks.json').read_text(encoding='utf-8'))['checks'][0]
image = Image.open(root / proof['image']).convert('RGB')
x0, y0, x1, y1 = proof['region']
region = image.crop((int(image.width*x0), int(image.height*y0), int(image.width*x1), int(image.height*y1)))
coverage = sum(max(pixel) < proof['darkMax'] for pixel in region.getdata()) / (region.width * region.height)
print(json.dumps({'families':sorted(families), 'coverage':coverage, 'minimum':proof['minInkCoverage']}))
`])
  const result = JSON.parse(stdout)
  expect(result.families).toContain('Hiragino Sans GB W3')
  expect(result.families).not.toContain('Hiragino Sans GB')
  expect(result.minimum).toBe(0.14)
  expect(result.coverage).toBeGreaterThanOrEqual(result.minimum)
})
