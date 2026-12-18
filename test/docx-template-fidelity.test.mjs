import { mkdtemp, mkdir, readFile, realpath, rm, writeFile, access, symlink } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID, createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ToolRuntime, defineTool } from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import { LocalSandboxProvider } from '@deepseek-ai/dsh-sandbox-local'
import { LocalSubprocessRuntime } from '@deepseek-ai/dsh-subprocess-local'
import { SessionId } from '@deepseek-ai/dsh-session'
import { detachedSession } from './helpers/detached-session.mjs'
import { createDocxWorkflow, docxWorkerArgv, docxWorkerEnvironment, docxWorkerPython, docxWriteTool, registerDocxDelivery } from '../packages/dsh-desktop-office/lib/docx-workflow.js'
const cleanups = []
afterEach(async () => { for (const fn of cleanups.splice(0).reverse()) await fn() })
const sha = data => createHash('sha256').update(data).digest('hex')

it('treats empty native property containers as inherited while still rejecting new formatting', () => {
  const worker = resolve('packages/dsh-desktop-office/lib/docx-layout.py')
  const program = `import runpy, copy
from lxml import etree as E
w=runpy.run_path(${JSON.stringify(worker)});q=w['Q']
body=b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Inherited</w:t></w:r></w:p><w:p><w:pPr><w:spacing w:line="240"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="20"/></w:rPr><w:t>Explicit</w:t></w:r></w:p></w:body></w:document>'
source={'word/document.xml':body};root=E.fromstring(body)
first=root.find('.//'+q('p'));first.insert(0,E.Element(q('pPr')));first.find(q('r')).insert(0,E.Element(q('rPr')))
candidate={'word/document.xml':E.tostring(root)}
assert 'paragraph-and-run-styles' in w['validate'](source,candidate,None)
for name in ['sz','spacing','rFonts']:
 changed=copy.deepcopy(root)
 if name=='spacing':changed.find('.//'+q('spacing')).set(q('line'),'999')
 elif name=='sz':changed.find('.//'+q('sz')).set(q('val'),'100')
 else:E.SubElement(changed.find('.//'+q('rPr')),q('rFonts')).set(q('ascii'),'Unapproved Font')
 try:w['validate'](source,{'word/document.xml':E.tostring(changed)},None)
 except ValueError:pass
 else:raise AssertionError('format mutation accepted: '+name)
print('inherited-properties-and-format-guards-pass')`
  const result = spawnSync(docxWorkerPython(resolve('.build/office-runtime')), ['-I', '-B', '-c', program], { encoding: 'utf8' })
  expect(result.stderr).toBe(''); expect(result.status).toBe(0)
  expect(result.stdout).toContain('inherited-properties-and-format-guards-pass')
})
async function fixture(templateId = 'government-notice') {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'docx-layout-'))); cleanups.push(() => rm(workspace, { recursive: true, force: true }))
  const ctx = new Context()
  for (const plugin of [SessionStore, PersistedSessionDataService, SessionProjectionRegistry, SystemPrompt, ToolRuntime, NativeToolRegistry, LocalSandboxProvider, LocalSubprocessRuntime]) { const fork = ctx.plugin(plugin, {}); await fork; cleanups.push(() => fork.dispose()) }
  const catalog = JSON.parse(await readFile(resolve('packages/dsh-desktop-office/sources/catalog.json'), 'utf8'))
  const sourceRoot = resolve('packages/dsh-desktop-office/sources', catalog.find(item => item.id === templateId).source)
  const source = await readFile(join(sourceRoot, 'example.docx'))
  const profile = await readFile(join(sourceRoot, 'generation.json')).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  const item = { id: 'notice', mode: 'word', revision: 'a'.repeat(24), sampleFile: 'example.docx', files: { 'example.docx': sha(source), ...(profile ? { 'generation.json': sha(profile) } : {}) } }
  const library = { entry: () => item, asset: async (_id, file) => file === 'example.docx' ? source : profile }
  const id = SessionId(randomUUID()); const agent = { id, session: detachedSession(id, undefined, { cwd: workspace }) }
  let mode = 'workspace-write', selection = { documentMode: 'word', selectedDocumentTemplate: { id: item.id, mode: 'word', revision: item.revision } }
  const modes = { state: async () => selection, record: vi.fn(async () => true) }
  let currentDirectory = workspace
  const services = { sandbox: ctx.sandbox, subprocess: ctx.subprocess, workingDirectory: { ensure: async () => currentDirectory, host: () => undefined }, sandboxPolicy: { resolve: () => ({ mode, workspaceRoot: workspace }) } }
  const workflow = createDocxWorkflow(services, library, modes, resolve('.build/office-runtime'))
  ctx.tools.register(docxWriteTool(workflow)); registerDocxDelivery(ctx, library, modes, workflow)
  const delivered = vi.fn(async () => 'presented')
  ctx.tools.register(defineTool({ name: 'present', description: 'Test delivery side effect', parameters: { files: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { path: { type: 'string', required: true } } } } }, output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] }, execute: delivered }))
  const exec = { agent, signal: new AbortController().signal }
  await writeFile(join(workspace, 'working.docx'), source)
  const prepared = await workflow.run('prepare', { path: 'working.docx' }, exec)
  const title = prepared.paragraphs.find(p => p.text.includes('关于开展公园'))
  const normal = prepared.paragraphs.find(p => p.text.startsWith('为做好公园'))
  const other = prepared.paragraphs.find(p => p.text === '一、服务主题和时间')
  const plan = templateId === 'government-notice' ? { output_path: 'result.docx', replacements: [{ id: 'p0', text: '示例市公园管理局文件' }, { id: title.id, text: '关于公园节假日开放安排的通告' }, { id: normal.id, text: '现将公园节假日开放有关事项通告如下。' }], additions: [{ after: normal.id, source: normal.id, text: '具体开放时间以已确认的安排为准。' }], removals: [other.id] } : { output_path: 'result.docx', replacements: [{ id: prepared.paragraphs.find(p => p.text && p.can_remove).id, text: '当前材料的标题与内容' }] }
  const call = async (name, args) => (await ctx.tools.execute({ ...exec, calls: [{ type: 'tool-call', id: randomUUID(), name, arguments: JSON.stringify(args) }] })).results[0].result
  return { ctx, workflow, prepared, plan, call, delivered, workspace, modes, exec, setDirectory: value => { currentDirectory = value }, setMode: value => { mode = value }, clearSelection: () => { selection = {} } }
}
it('writes the real Word worker output in a changed session directory', async () => {
  const f = await fixture()
  const current = join(f.workspace, 'worktree')
  await mkdir(current)
  f.setDirectory(current)
  await f.workflow.run('write', f.plan, f.exec)
  expect((await readFile(join(current, 'result.docx'))).length).toBeGreaterThan(0)
  await expect(access(join(f.workspace, 'result.docx'))).rejects.toMatchObject({ code: 'ENOENT' })
})
it('keeps the Word worker off the Windows confinement command line', () => {
  const script = 'print("段落")\n'
  const argv = docxWorkerArgv('python.exe')
  expect(argv.join('\0')).not.toContain(script)
  expect(argv.filter(arg => arg.includes('\n'))).toEqual([])
  const env = docxWorkerEnvironment({ env: { ELECTRON_RUN_AS_NODE: '1', SystemRoot: 'C:\\Windows', SECRET: 'x' }, platform: 'win32', versions: { electron: '39.0.0' } }, script)
  expect(env.DSH_DOCX_LAYOUT_SOURCE).toBe(script)
  expect(env.ELECTRON_RUN_AS_NODE).toBe('1')
  expect(env.SystemRoot).toBe('C:\\Windows')
  expect(env.SECRET).toBeUndefined()
  expect(docxWorkerEnvironment({ env: { SystemRoot: 'C:\\Windows' }, platform: 'win32', versions: {} }).ELECTRON_RUN_AS_NODE).toBeUndefined()
  expect(() => docxWorkerEnvironment({ env: {}, platform: 'win32', versions: {} }, 'x'.repeat(24001))).toThrow('Windows environment limit')
  expect(docxWorkerPython('runtime', 'win32')).toBe(join('runtime', 'primary-runtime/dependencies/python', 'pythonw.exe'))
  expect(docxWorkerPython('runtime', 'darwin')).toBe(join('runtime', 'primary-runtime/dependencies/python', 'bin/python3'))
})
it('returns Chinese layout JSON when the Windows code page is charmap', async () => {
  const { spawn } = await import('node:child_process')
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  const sourceRoot = resolve('packages/dsh-desktop-office/sources/curated/government-notice')
  const source = await readFile(join(sourceRoot, 'example.docx'))
  const profile = JSON.parse(await readFile(join(sourceRoot, 'generation.json'), 'utf8'))
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'docx-encoding-'))); cleanups.push(() => rm(workspace, { recursive: true, force: true }))
  await writeFile(join(workspace, 'working.docx'), source)
  const script = await readFile(resolve('packages/dsh-desktop-office/lib/docx-layout.py'), 'utf8')
  // -I ignores PYTHONIOENCODING, matching the host. Force the charmap code page on the text streams.
  const forced = "import sys,io\nsys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='cp1252')\nsys.stderr=io.TextIOWrapper(sys.stderr.buffer,encoding='cp1252')\n" + script
  const input = JSON.stringify({ command: 'prepare', args: { path: 'working.docx' }, profile, source: source.toString('base64'), sourceSha256: sha(source) })
  const stdout = await new Promise((resolvePromise, reject) => {
    const child = spawn(python, ['-I', '-B', '-c', forced], { cwd: workspace, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] })
    const out = [], err = []
    child.stdout.on('data', chunk => out.push(chunk))
    child.stderr.on('data', chunk => err.push(chunk))
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolvePromise(Buffer.concat(out).toString('utf8')) : reject(new Error(Buffer.concat(err).toString('utf8') || `exit ${code}`)))
    child.stdin.end(input)
  })
  expect(JSON.parse(stdout).paragraphs.find(p => p.id === 'p0').text).toBe('示例市公共服务中心文件')
})
it('edits the native template, retains layout and admits it through the real tools pipeline', async () => {
  const f = await fixture()
  expect(f.prepared.paragraphs.find(p => p.id === 'p0').text).toBe('示例市公共服务中心文件')
  expect(f.prepared.paragraphs.find(p => p.id === 'p0').can_remove).toBe(false)
  const created = await f.call('office_template_write', f.plan)
  expect(created.isError).toBe(false)
  expect((await f.workflow.run('validate', { path: 'result.docx' }, f.exec)).checks).toContain('template-font-assignments')
  f.setMode('read-only')
  const delivery = await f.call('present', { files: [{ path: 'result.docx' }] })
  expect(delivery.isError).toBe(false); expect(f.delivered).toHaveBeenCalledOnce()
  expect(f.modes.record).toHaveBeenCalledWith(f.exec.agent.id, 'office-docx-ready', expect.objectContaining({ operation: 'validate' }))
})
it('blocks a blank-document recreation before the presentation side effect', async () => {
  const f = await fixture()
  // A fresh python-docx package lacks the fonts/footer/frame parts of this selected template.
  const module = await import('node:child_process'); const { promisify } = await import('node:util')
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  await promisify(module.execFile)(python, ['-I', '-B', '-c', "from docx import Document; import sys; d=Document(); d.add_paragraph('New notice'); d.save(sys.argv[1])", join(f.workspace, 'blank.docx')])
  const result = await f.call('present', { files: [{ path: 'blank.docx' }] })
  expect(result.isError).toBe(true); expect(JSON.stringify(result)).toContain('Word template layout check')
  expect(f.delivered).not.toHaveBeenCalled()
})
it('checks current bytes again after a previously valid output is changed', async () => {
  const f = await fixture(); await f.call('office_template_write', f.plan)
  await writeFile(join(f.workspace, 'result.docx'), 'changed')
  expect((await f.call('present', { files: [{ path: 'result.docx' }] })).isError).toBe(true)
  expect(f.delivered).not.toHaveBeenCalled()
})
it('protects the editable issuer header, the red divider and existing output files', async () => {
  const f = await fixture()
  const invalid = await f.call('office_template_write', { ...f.plan, removals: ['p0'] })
  expect(invalid.isError).toBe(true)
  await expect(access(join(f.workspace, 'result.docx'))).rejects.toThrow()
  expect((await f.call('office_template_write', f.plan)).isError).toBe(false)
  const saved = await readFile(join(f.workspace, 'result.docx'))
  expect((await f.call('office_template_write', f.plan)).isError).toBe(true)
  expect((await readFile(join(f.workspace, 'result.docx'))).equals(saved)).toBe(true)
})
async function tableText(file) {
  const { execFile } = await import('node:child_process'); const { promisify } = await import('node:util')
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  const { stdout } = await promisify(execFile)(python, ['-I', '-B', '-c', `
import json, sys, zipfile
from lxml import etree as E
ns={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
with zipfile.ZipFile(sys.argv[1]) as archive:
    root=E.fromstring(archive.read('word/document.xml'))
    raw=archive.read('word/document.xml')
print(json.dumps({'tables': len(root.findall('.//w:tbl', ns)), 'rows': len(root.findall('.//w:tr', ns)), 'text': ''.join((node.text or '') for node in root.findall('.//w:t', ns)), 'internalMarks': b'dsh.desktop/template' in raw or b'data-dsh-' in raw, 'namespacePrefixes': sorted(prefix for prefix in root.nsmap if prefix)}))
`, file])
  return JSON.parse(stdout)
}
it('rejects an ambiguous removable-table template', async () => {
  const { execFile } = await import('node:child_process'); const { promisify } = await import('node:util')
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  const { stdout } = await promisify(execFile)(python, ['-I', '-B', '-c', `
import copy, importlib.util, json, sys
from pathlib import Path
spec=importlib.util.spec_from_file_location('layout', sys.argv[1]); module=importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
source=Path(sys.argv[2]); profile=json.loads((source/'generation.json').read_text(encoding='utf-8'))
parts=module.package((source/'example.docx').read_bytes()); root=module.document(parts)
table=root.find('.//w:tbl', module.NS); table.addnext(copy.deepcopy(table)); parts['word/document.xml']=module.serialized(root)
try:
    module.inventory(parts, profile)
except ValueError as error:
    print(str(error))
else:
    raise SystemExit('ambiguous removable tables were accepted')
`, resolve('packages/dsh-desktop-office/lib/docx-layout.py'), resolve('packages/dsh-desktop-office/sources/curated/government-notice')])
  expect(stdout.trim()).toBe('The removable table profile requires one uniquely marked template table')
})
it('removes one government notice copy entry and keeps the remaining entry', async () => {
  const f = await fixture()
  const office = f.prepared.paragraphs.find(p => p.text === '示例市公园管理处')
  expect(office.can_remove).toBe(true)
  const additions = [...f.plan.additions, { after: office.id, source: office.id, text: '示例市文化馆' }]
  expect((await f.call('office_template_write', { ...f.plan, additions, removals: [...f.plan.removals, office.id] })).isError).toBe(false)
  const result = await tableText(join(f.workspace, 'result.docx'))
  expect(result.tables).toBe(1)
  expect(result.text).toContain('抄送')
  expect(result.text).toContain('示例市文化馆')
  expect(result.text).not.toContain('示例市公园管理处')
  expect(result.internalMarks).toBe(false)
  expect((await f.call('present', { files: [{ path: 'result.docx' }] })).isError).toBe(false)
})
it.each([
  ['the label', ['抄送']],
  ['the last entry', ['示例市公园管理处']],
  ['every copy paragraph', ['抄送', '示例市公园管理处']]
])('removes the government notice copy table after removing %s', async (_name, texts) => {
  const f = await fixture()
  const ids = texts.map(value => f.prepared.paragraphs.find(p => p.text === value).id)
  expect((await f.call('office_template_write', { ...f.plan, removals: [...f.plan.removals, ...ids] })).isError).toBe(false)
  expect((await tableText(join(f.workspace, 'result.docx'))).tables).toBe(0)
  expect((await f.call('present', { files: [{ path: 'result.docx' }] })).isError).toBe(false)
})
it('refuses to remove one meeting action row', async () => {
  const f = await fixture('meeting-minutes')
  const action = f.prepared.paragraphs.find(p => p.text === '1. 整理预热方案')
  expect(action.can_remove).toBe(false)
  const invalid = await f.call('office_template_write', { ...f.plan, removals: [action.id] })
  expect(invalid.isError).toBe(true)
  expect(JSON.stringify(invalid)).toContain('Keep the template layout paragraphs and table structure')
  await expect(access(join(f.workspace, 'result.docx'))).rejects.toThrow()
})
it('preserves namespace declarations when editing a shared Word template', async () => {
  const f = await fixture('meeting-minutes')
  const before = await tableText(join(f.workspace, 'working.docx'))
  expect((await f.call('office_template_write', f.plan)).isError).toBe(false)
  const after = await tableText(join(f.workspace, 'result.docx'))
  expect(after.namespacePrefixes).toEqual(before.namespacePrefixes)
  expect(after.internalMarks).toBe(false)
})
it('rejects delivery after the meeting action table is removed outside the editor', async () => {
  const f = await fixture('meeting-minutes')
  expect((await f.call('office_template_write', f.plan)).isError).toBe(false)
  const resultPath = join(f.workspace, 'result.docx')
  const { execFile } = await import('node:child_process'); const { promisify } = await import('node:util')
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  await promisify(execFile)(python, ['-I', '-B', '-c', `
import sys, zipfile
from lxml import etree as E
path=sys.argv[1]; ns={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
with zipfile.ZipFile(path) as archive: parts={name:archive.read(name) for name in archive.namelist()}
root=E.fromstring(parts['word/document.xml'])
for table in list(root.findall('.//w:tbl', ns)): table.getparent().remove(table)
parts['word/document.xml']=E.tostring(root)
with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as archive:
    for name,data in parts.items(): archive.writestr(name,data)
`, resultPath])
  const rejected = await f.call('present', { files: [{ path: 'result.docx' }] })
  expect(rejected.isError).toBe(true)
  expect(JSON.stringify(rejected)).toContain('Preserve the template table layout')
  expect(f.delivered).not.toHaveBeenCalled()
})
it('confines paths, applies the current write policy, and keeps generic delivery after deselection', async () => {
  const f = await fixture()
  expect((await f.call('office_template_write', { ...f.plan, output_path: '../outside.docx' })).isError).toBe(true)
  const outside = await mkdtemp(join(tmpdir(), 'docx-outside-')); cleanups.push(() => rm(outside, { recursive: true, force: true }))
  await symlink(outside, join(f.workspace, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  expect((await f.call('office_template_write', { ...f.plan, output_path: 'linked/result.docx' })).isError).toBe(true)
  f.setMode('read-only')
  expect((await f.call('office_template_write', f.plan)).isError).toBe(true)
  f.clearSelection()
  expect((await f.call('present', { files: [{ path: 'existing.txt' }] })).isError).toBe(false)
  expect(f.delivered).toHaveBeenCalledOnce()
})

it.each(['coffee-market', 'equity-research', 'meeting-minutes'])('retains the native layout of the %s Word case', async name => {
  const f = await fixture(name)
  expect((await f.call('office_template_write', f.plan)).isError).toBe(false)
  expect((await f.call('present', { files: [{ path: 'result.docx' }] })).isError).toBe(false)
})
// One fixture plus eight mutations uses 18 sequential Python launches
// (prepare/write, then mutate/validate per case). Budget the batch separately
// from each 45-second worker bound, including contention in the full suite.
it('blocks layout and style mutations before delivery', async () => {
  const f = await fixture(); await f.call('office_template_write', f.plan)
  const resultPath = join(f.workspace, 'result.docx')
  const original = await readFile(resultPath)
  const { execFile } = await import('node:child_process'); const { promisify } = await import('node:util')
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  for (const kind of ['font', 'footer', 'divider', 'text-style', 'page-margins', 'document-grid', 'style-definition', 'table-columns']) {
    await writeFile(resultPath, original)
    await promisify(execFile)(python, ['-I', '-B', '-c', `
import sys,zipfile
from lxml import etree as E
p,kind=sys.argv[1:]; ns={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}; q=lambda x:'{'+ns['w']+'}'+x
with zipfile.ZipFile(p) as z:parts={name:z.read(name) for name in z.namelist()}
if kind=='font':del parts[next(name for name in parts if name.startswith('word/fonts/'))]
elif kind=='footer':del parts['word/footer1.xml']
else:
 d=E.fromstring(parts['word/document.xml'])
 if kind=='divider':
  for e in d.findall('.//w:pBdr',ns):e.getparent().remove(e)
 if kind=='text-style':d.find('.//w:body/w:p/w:r/w:rPr/w:sz',ns).set(q('val'),'100')
 if kind=='page-margins':d.find('.//w:pgMar',ns).set(q('left'),'700')
 if kind=='document-grid':d.find('.//w:docGrid',ns).set(q('linePitch'),'720')
 if kind=='table-columns':d.find('.//w:tblGrid/w:gridCol',ns).set(q('w'),'100')
 if kind=='style-definition':
  styles=E.fromstring(parts['word/styles.xml']);styles.find('.//w:sz',ns).set(q('val'),'100');parts['word/styles.xml']=E.tostring(styles)
 parts['word/document.xml']=E.tostring(d)
with zipfile.ZipFile(p,'w',zipfile.ZIP_DEFLATED) as z:
 for name,data in parts.items():z.writestr(name,data)
`, resultPath, kind], { timeout: 45_000 })
    expect((await f.call('present', { files: [{ path: 'result.docx' }] })).isError).toBe(true)
    expect(f.delivered).not.toHaveBeenCalled()
  }
}, 120_000)

it('retains mixed heading/body typography with explicit native run references', async () => {
  const f = await fixture()
  const heading = f.prepared.paragraphs.find(p => p.text.startsWith('（一）')), body = f.prepared.paragraphs.find(p => p.text.startsWith('为做好公园'))
  const text = '（一）预约安排。当前材料中的开放安排。'
  f.plan.additions = [{ after: heading.id, source: heading.id, text, runs: [{ source: heading.runs.find(r => r.text).id, text: '（一）预约安排。' }, { source: body.runs.find(r => r.text).id, text: '当前材料中的开放安排。' }] }]
  expect((await f.call('office_template_write', f.plan)).isError).toBe(false)
  expect((await f.call('present', { files: [{ path: 'result.docx' }] })).isError).toBe(false)
})
