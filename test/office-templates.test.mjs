import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, realpath, cp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { afterEach, expect, it } from 'vitest'
import { createTemplateLibrary, digest } from '../packages/dsh-desktop-office/lib/templates.js'
import { materialize } from '../packages/dsh-desktop-office/lib/template-writer.js'
import { workspacePolicy, templateTool } from '../packages/dsh-desktop-office/lib/template-tool.js'
import { registerOfficeContext, registerOfficeRoutes } from '../packages/dsh-desktop-office/lib/modes.js'
import { registerBusinessSkills } from '../packages/dsh-desktop-office/lib/business-skills.js'
import { apply as applyPpt } from 'dsh-ppt'
import { electronExecutable } from '../scripts/verify/electron-node-loader.mjs'
import { officeCliCommand, runOfficeCli } from '../scripts/office-runtime/prepare-templates.mjs'

const scratch = []
afterEach(async () => { for (const directory of scratch.splice(0)) await rm(directory, { recursive: true, force: true }) })
async function temporary() { const root = await realpath(await mkdtemp(join(tmpdir(), 'office-template-'))); scratch.push(root); return root }
const resources = resolve('.build/office-runtime/templates')
const library = await createTemplateLibrary(resources)

it('produces the same workbook semantics across repeated official Kit recalculations', async () => {
  const directory = await temporary()
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  const input = join(resources, 'annual-business/example.xlsx')
  const outputs = []
  for (const filename of ['first.xlsx', 'second.xlsx']) {
    const output = join(directory, filename)
    outputs.push(output)
    // Electron starts before the Kit timer. macOS CI sometimes blocks inside LibreOffice;
    // packaging retries that hang in a fresh process instead of failing the workbook.
    await runOfficeCli('recalculate', async () => {
      await rm(output, { force: true })
      const command = officeCliCommand(electronExecutable(resolve('.')), resolve('build/office-cli.mjs'), ['recalculate', '--input', input, '--output', output])
      await promisify(execFile)(command.file, command.args, {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: command.timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true
      })
    })
    await promisify(execFile)(python, ['-I', '-B', resolve('scripts/office-runtime/normalize-package.py'), output])
  }
  await promisify(execFile)(python, ['-I', '-B', '-c', `
import sys
from openpyxl import load_workbook
from zipfile import ZipFile

def snapshot(path, data_only):
    workbook = load_workbook(path, data_only=data_only)
    return [(
        sheet.title, sheet.max_row, sheet.max_column, str(sheet.freeze_panes),
        tuple(str(region) for region in sheet.merged_cells.ranges),
        tuple((cell.coordinate, cell.data_type, cell.value) for row in sheet for cell in row if cell.value is not None),
        len(sheet._charts),
    ) for sheet in workbook]

for path in sys.argv[1:]:
    with ZipFile(path) as archive:
        assert archive.testzip() is None
assert snapshot(sys.argv[1], False) == snapshot(sys.argv[2], False)
assert snapshot(sys.argv[1], True) == snapshot(sys.argv[2], True)
`, ...outputs])
}, 300_000)

it('normalizes platform-specific chart-axis ID serialization', async () => {
  const directory = await temporary()
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  const hashes = []
  for (const [filename, chart] of [
    ['first.xlsx', '<chart><axId val="101"/><axId val="202"/><crossAx val="202"/><crossAx val="101"/></chart>'],
    ['second.xlsx', "<chart><axId val = '303'/><axId val = '404'/><crossAx val = '404'/><crossAx val = '303'/></chart>"]
  ]) {
    const output = join(directory, filename)
    await promisify(execFile)(python, ['-I', '-B', '-c', `
import sys
from zipfile import ZipFile
with ZipFile(sys.argv[1], 'w') as archive:
    archive.writestr('xl/charts/chart1.xml', sys.argv[2])
`, output, chart])
    await promisify(execFile)(python, ['-I', '-B', resolve('scripts/office-runtime/normalize-package.py'), output])
    hashes.push(digest(await readFile(output)))
  }
  expect(hashes[0]).toBe(hashes[1])
})

it('independently verifies recalculated values, charts, original frozen panes and native package integrity', async () => {
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  const { stdout } = await promisify(execFile)(python, ['-I', '-B', resolve('scripts/office-runtime/check-templates.py'), resources, resolve('packages/dsh-desktop-office/sources')])
  const result = JSON.parse(stdout)
  expect(result.templates).toBe(7); expect(result.preview_pages).toBe(52)
  expect(result.numeric_checks).toBe(9)
  expect(result.preview_visual_checks).toBe(1)
  expect(result.excel_error_cells).toBe(0)
})

it('accepts only the renamed notice subset and rejects a commercial font name', async () => {
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  const directory = await temporary()
  await promisify(execFile)(python, ['-I', '-B', '-c', `
import importlib.util, json, shutil, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location('check_templates', sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
source = Path(sys.argv[2])
approved = module.audit_docx(source / 'example.docx', source, 'government-notice')
assert approved['family'] == 'DSH Gov Song' and 0 < approved['embedded_fonts'] <= 10 * 1024 * 1024
mutated = Path(sys.argv[3])
shutil.copytree(source, mutated)
import zipfile
package = mutated / 'example.docx'
with zipfile.ZipFile(package) as archive:
    parts = {name: archive.read(name) for name in archive.namelist()}
parts['word/fontTable.xml'] = parts['word/fontTable.xml'].replace(b'DSH Gov Song', b'FangS-SC')
with zipfile.ZipFile(package, 'w') as archive:
    for name, data in parts.items():
        archive.writestr(name, data)
try:
    module.audit_docx(package, mutated, 'government-notice')
except AssertionError as error:
    if 'FangS-SC' not in str(error):
        raise SystemExit(f'unexpected rejection: {error}')
    print(json.dumps({'rejected': True}))
else:
    raise SystemExit('commercial font name was accepted')
`, resolve('scripts/office-runtime/check-templates.py'), resolve('packages/dsh-desktop-office/sources/curated/government-notice'), join(directory, 'mutated')])
})

it('pins the approved notice font independently of its editable manifest', async () => {
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  const directory = await temporary()
  await promisify(execFile)(python, ['-I', '-B', '-c', `
import hashlib, importlib.util, json, shutil, sys, zipfile
from pathlib import Path
from lxml import etree
spec = importlib.util.spec_from_file_location('check_templates', sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
source, root = Path(sys.argv[2]), Path(sys.argv[3])

def reject(directory):
    try:
        module.audit_docx(directory / 'example.docx', directory, 'government-notice')
    except AssertionError as error:
        if 'manifest does not match the approved notice font' not in str(error):
            raise SystemExit(f'unexpected rejection: {error}')
    else:
        raise SystemExit('unapproved font manifest was accepted')

manifest_only = root / 'manifest-only'
shutil.copytree(source, manifest_only)
manifest = json.loads((manifest_only / 'font-source.json').read_text(encoding='utf-8'))
manifest['subsetSha256'] = '0' * 64
(manifest_only / 'font-source.json').write_text(json.dumps(manifest), encoding='utf-8')
reject(manifest_only)

synchronized = root / 'font-and-manifest'
shutil.copytree(source, synchronized)
package = synchronized / 'example.docx'
with zipfile.ZipFile(package) as archive:
    parts = {name: archive.read(name) for name in archive.namelist()}
font_table = etree.fromstring(parts['word/fontTable.xml'])
embed = font_table.xpath('//w:embedRegular', namespaces=module.W_NS)[0]
font_key = embed.get('{%s}fontKey' % module.W_NS['w'])
font_name = next(name for name in parts if name.startswith('word/fonts/'))
payload = bytearray(module.deobfuscate_font(parts[font_name], font_key))
payload[-1] ^= 1
parts[font_name] = module.deobfuscate_font(bytes(payload), font_key)
with zipfile.ZipFile(package, 'w') as archive:
    for name, data in parts.items():
        archive.writestr(name, data)
manifest = json.loads((synchronized / 'font-source.json').read_text(encoding='utf-8'))
manifest['subsetSha256'] = hashlib.sha256(payload).hexdigest()
(synchronized / 'font-source.json').write_text(json.dumps(manifest), encoding='utf-8')
reject(synchronized)
`, resolve('scripts/office-runtime/check-templates.py'), resolve('packages/dsh-desktop-office/sources/curated/government-notice'), directory])
})

it('rejects partial Chinese glyph coverage even when every resource hash is current', async () => {
  const root = await temporary()
  await cp(join(resources, 'meeting-minutes'), join(root, 'meeting-minutes'), { recursive: true })
  await writeFile(join(root, 'catalog.json'), JSON.stringify([library.entry('meeting-minutes')]))
  const python = resolve('.build/office-runtime/primary-runtime/dependencies/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  await promisify(execFile)(python, ['-I', '-B', '-c', `
from pathlib import Path
from PIL import Image,ImageDraw
import hashlib,json,sys
root=Path(sys.argv[1]); path=root/'meeting-minutes/pages/1.webp'
image=Image.open(path).convert('RGB')
ImageDraw.Draw(image).rectangle((int(image.width*.27),int(image.height*.06),int(image.width*.56),int(image.height*.105)),fill='white')
image.save(path,format='WEBP',quality=86)
catalog=json.loads((root/'catalog.json').read_text(encoding='utf-8'));catalog[0]['files']['pages/1.webp']=hashlib.sha256(path.read_bytes()).hexdigest()
(root/'catalog.json').write_text(json.dumps(catalog),encoding='utf-8')
`, root])
  await expect(promisify(execFile)(python, ['-I', '-B', resolve('scripts/office-runtime/check-templates.py'), root,
    resolve('packages/dsh-desktop-office/sources')])).rejects.toThrow('Generate and verify previews with complete native font access')
})

async function modesFixture() {
  const root = await temporary(), hooks = [], tools = new Map()
  const ctx = { provide(name, service) { this[name] = service }, skills: { registerProvider() {} },
    tools: { register(tool) { tools.set(tool.name, tool) } }, systemPrompt: { section() {} },
    inject() {}, on(name, hook) { hooks.push({ name, hook }) } }
  await applyPpt(ctx, { root })
  return { ctx, modes: ctx.officeModes, root, hooks }
}

it('publishes seven curated native cases with complete preview hashes', async () => {
  const items = await library.list()
  expect(items.filter(item => item.mode === 'word').map(item => item.id)).toEqual(['government-notice', 'meeting-minutes', 'coffee-market', 'equity-research'])
  expect(items.filter(item => item.mode === 'word')).toHaveLength(4)
  expect([...new Set(items.filter(item => item.mode === 'word').map(item => item.category))]).toEqual(['公文写作', '会议纪要', '调研分析'])
  expect(items.filter(item => item.mode === 'excel').map(item => item.id)).toEqual(['annual-business', 'port-cargo', 'bio-assay'])
  for (const id of ['work-summary', 'work-daily', 'project-proposal', 'budget-expenses', 'project-tracker', 'sales-report']) await expect(library.prepare(id)).rejects.toThrow()
  expect(library.entry('meeting-minutes')).toMatchObject({ pages: 3 })
  expect(library.entry('meeting-minutes').businessSkill).toBeUndefined()
  for (const item of items) {
    const entry = library.entry(item.id)
    for (const file of Object.keys(entry.files)) expect(digest(await library.asset(item.id, file))).toBe(entry.files[file])
    const last = await library.preview(item.id, item.pages)
    expect(last.image).toMatch(/^data:image\/webp;base64,/)
  }
  await expect(library.preview('equity-research', 13)).rejects.toThrow('available')
  await expect(library.asset('government-notice', '../example.docx')).rejects.toThrow('registered')
})

it('rejects changed resources and stale selections before copying them', async () => {
  const root = await temporary()
  await cp(resources, root, { recursive: true })
  const changed = await createTemplateLibrary(root)
  await writeFile(join(root, 'government-notice', 'example.docx'), 'tampered')
  await expect(changed.prepare('government-notice', { id: 'government-notice', mode: 'word', revision: library.entry('government-notice').revision })).rejects.toThrow('recorded revision')
  await expect(library.prepare('government-notice', { id: 'government-notice', mode: 'word', revision: 'old' })).rejects.toThrow('selected Office')
})

it('persists a single document format across restarts and preserves historical PPT files', async () => {
  const f = await modesFixture(), id = 'session-state'
  await f.modes.select(id, 'word')
  const item = library.entry('government-notice')
  await f.modes.selectTemplate(id, { id: item.id, mode: item.mode, revision: item.revision })
  const restarted = { provide(name, value) { this[name] = value }, skills: { registerProvider() {} }, tools: { register() {} }, systemPrompt: { section() {} }, on() {}, inject() {} }
  await applyPpt(restarted, { root: f.root })
  expect((await restarted.officeModes.state(id)).selectedDocumentTemplate.id).toBe('government-notice')
  await restarted.officeModes.select(id, 'excel')
  expect((await f.modes.state(id)).selectedDocumentTemplate).toBeUndefined()
  expect((await f.modes.state(id)).documentMode).toBe('excel')
  await f.modes.select(id, null)
  expect((await f.modes.state(id)).documentMode).toBeUndefined()
  expect((await f.modes.state(id)).decks).toEqual([])
  expect(await readFile(join(f.root, 'audit.ndjson'), 'utf8')).toContain('select-document-template')
})

it('routes bounded, versioned choices through the authenticated Connection owner', async () => {
  const f = await modesFixture(); let route
  registerOfficeRoutes({ connection: { fetch: { register(value) { route = value } } } }, library, f.modes)
  expect(route.path).toBe('/api/office-templates')
  const rpc = async (endpoint, payload, signal) => (await (await route.fetch(new Request('http://localhost/api/office-templates', { method: 'POST', headers: { 'content-type': 'application/json' }, signal, body: JSON.stringify({ type: 'client-request', rpcId: 'test-' + endpoint, method: 'office-templates', payload: { endpoint, ...payload } }) }))).json()).result
  const signal = new AbortController().signal
  const item = library.entry('meeting-minutes'), payload = { sessionId: 'session-route', templateId: item.id, revision: item.revision }
  expect((await rpc('select', payload, signal)).ok).toBe(false)
  expect((await rpc('mode', { sessionId: payload.sessionId, mode: 'word' }, signal)).ok).toBe(true)
  expect((await rpc('select', { ...payload, revision: 'old' }, signal)).ok).toBe(false)
  expect((await rpc('select', payload, signal)).value.selectedTemplateId).toBe(item.id)
  expect((await rpc('preview', { ...payload, page: 2 }, signal)).value.page).toBe(2)
  expect((await rpc('preview', { ...payload, page: 0 }, signal)).ok).toBe(false)
  expect((await rpc('mode', { sessionId: payload.sessionId, mode: 'shell' }, signal)).ok).toBe(false)
})

it('keeps business providers separate from the official Office provider', async () => {
  let provider
  registerBusinessSkills({ skills: { registerProvider(factory) { provider = factory() } } })
  expect(provider.name).toBe('dsh-desktop-office-business')
  expect((await provider.list()).map(item => item.name)).toEqual(['gov-doc-writing', 'data-viz-gen'])
  const skill = await provider.get({ name: 'gov-doc-writing' })
  expect(skill.content).toContain('office')
  expect(skill.content).toContain('当前用户材料提供事实')
  expect(await provider.get({ name: 'meeting-recap' })).toBeUndefined()
})

it('expires the prior meeting case revision and lets the session choose the reviewed version', async () => {
  const f = await modesFixture(); let route
  await f.modes.select('retired-case', 'word')
  await f.modes.selectTemplate('retired-case', { id: 'meeting-minutes', mode: 'word', revision: 'a'.repeat(24) })
  registerOfficeRoutes({ connection: { fetch: { register(value) { route = value } } } }, library, f.modes)
  const rpc = async (endpoint, payload = {}) => (await (await route.fetch(new Request('http://localhost/api/office-templates', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: endpoint, method: 'office-templates', payload: { endpoint, sessionId: 'retired-case', ...payload } }) }))).json()).result
  expect((await rpc('state')).value).toMatchObject({ selectedTemplateId: null, selectionExpired: true })
  expect((await rpc('select', { templateId: 'meeting-minutes', revision: 'a'.repeat(24) })).ok).toBe(false)
  const item = library.entry('meeting-minutes')
  expect((await rpc('select', { templateId: item.id, revision: item.revision })).value).toMatchObject({ selectedTemplateId: item.id, selectionExpired: false })
})

it('restores selected Office context after compaction and retires it when switching formats', async () => {
  const f = await modesFixture(), id = 'session-context'; let hook
  const item = library.entry('government-notice')
  await f.modes.select(id, 'word'); await f.modes.selectTemplate(id, { id: item.id, mode: item.mode, revision: item.revision })
  const events = new Map(), surface = { nodes: new Set() }
  const session = { header: { cwd: f.root }, surface, eventAt: seq => events.get(seq), append(type, data, options) {
    const seq = events.size + 1; events.set(seq, { type, data }); surface.nodes.add(seq)
    if (options?.surfaceOp?.op === 'replace') surface.nodes.delete(options.surfaceOp.startSeq)
  } }
  let current = f.root
  const ctx = { workingDirectory: { ensure: async () => current, host: () => undefined }, on(_name, run) { hook = run }, skills: { get: async name => ({ name, provider: 'test', content: `Official or business content: ${name}` }) } }
  registerOfficeContext(ctx, library, f.modes)
  const run = () => hook({ agent: { id, session }, step: 7, signal: new AbortController().signal }, async () => ({ kind: 'enter', messages: [] }))
  const first = await run(); expect(first.messages[0].content[0].text).toContain('office_template')
  session.append('user/message', first.messages[0])
  expect((await run()).messages).toHaveLength(0)
  current = join(f.root, 'worktree')
  const changed = await run()
  expect(changed.messages).toHaveLength(1)
  expect(changed.messages[0].source.cwd).toBe(current)
  session.append('user/message', changed.messages[0])
  expect((await run()).messages).toHaveLength(0)
  ctx.get = name => name === 'agentPresets' ? { presetForSession: () => 'chat', composedPreset: () => 'chat' } : undefined
  const chat = await run()
  expect(chat.messages).toHaveLength(0)
  expect([...surface.nodes].some(seq => events.get(seq)?.data?.source?.plugin === 'dsh-desktop-office-composer')).toBe(false)
  ctx.get = name => name === 'agentPresets' ? { presetForSession: () => 'ptc', composedPreset: () => 'ptc' } : undefined
  expect((await run()).messages[0].content[0].text).toContain('office_template')
  surface.nodes.clear(); expect((await run()).messages).toHaveLength(1)
  surface.nodes.add(1); await f.modes.select(id, 'excel')
  const switched = await run(); expect(switched.messages[0].content[0].text).toContain('Excel XLSX')
  expect(switched.messages[0].content[0].text).toContain('Official or business content: office')
  expect(surface.nodes.has(1)).toBe(false)
})

it('reads chat presets through ctx.get on the injected Office scope', async () => {
  const { Context } = await import('@deepseek-ai/cordis')
  const f = await modesFixture(), id = 'session-cordis-chat'
  await f.modes.select(id, 'word')
  const root = new Context()
  try {
    root.provide('skills', { get: async name => ({ name, provider: 'test', content: `Official or business content: ${name}` }) })
    root.provide('tools', {})
    root.provide('workingDirectory', { ensure: async () => f.root, host: () => undefined })
    let preset = 'ptc'
    await root.plugin({
      name: 'fixture-agent-presets',
      apply(ctx) {
        ctx.provide('agentPresets', { presetForSession: () => preset, composedPreset: () => preset })
      }
    })
    await root.plugin({
      name: 'fixture-office-scope',
      inject: ['skills'],
      apply(ctx) {
        ctx.inject(['tools', 'skills', 'workingDirectory'], scoped => {
          registerOfficeContext(scoped, library, f.modes)
        })
      }
    })
    const session = { header: { cwd: f.root }, surface: { nodes: new Set() }, eventAt: () => undefined, append() {} }
    const agent = { id, session, ctx: root }
    const run = () => root.waterfall('agent/pre-step', { agent, signal: new AbortController().signal }, async () => ({ kind: 'enter', messages: [] }))
    expect((await run()).messages[0].content[0].text).toContain('当前输出格式：Word DOCX')
    preset = 'chat'
    expect((await run()).messages).toHaveLength(0)
    preset = 'ptc'
    expect((await run()).messages[0].content[0].text).toContain('当前输出格式：Word DOCX')
  } finally { await root.fiber.dispose() }
})


it('copies registered editable inputs into a new directory and rejects hashes, collisions and symlink destinations', async () => {
  const root = await temporary(), prepared = await library.prepare('government-notice')
  const directory = `office-templates/government-notice-${randomUUID()}`
  const result = await materialize(root, { directory, files: prepared.files })
  expect(digest(await readFile(join(root, directory, 'example.docx')))).toBe(library.entry('government-notice').files['example.docx'])
  expect(result.files.length).toBe(prepared.files.length)
  await expect(materialize(root, { directory, files: prepared.files })).rejects.toMatchObject({ code: 'EEXIST' })
  await expect(materialize(root, { directory: `office-templates/government-notice-${randomUUID()}`, files: [{ ...prepared.files[0], data: Buffer.from('changed').toString('base64') }] })).rejects.toThrow('identity')
  const linked = await temporary(), outside = await temporary()
  await symlink(outside, join(linked, 'office-templates'), 'dir')
  await expect(materialize(linked, { directory: `office-templates/government-notice-${randomUUID()}`, files: prepared.files })).rejects.toThrow('regular workspace')
})

it('uses the reviewed meeting with the unified Office skill and copies its approved native file', async () => {
  const f = await modesFixture(), item = library.entry('meeting-minutes'), id = 'meeting-session'
  await f.modes.select(id, 'word')
  await f.modes.selectTemplate(id, { id: item.id, mode: item.mode, revision: item.revision })
  let hook; const loaded = []
  const current = join(f.root, 'current')
  await mkdir(current)
  registerOfficeContext({ workingDirectory: { ensure: async () => current, host: () => undefined }, on(_name, callback) { hook = callback }, skills: { get: async (name, options) => {
    expect(options.cwd).toBe(current)
    loaded.push(name); return { name, provider: 'test', content: `Built-in workflow ${name}` }
  } } }, library, f.modes)
  const result = await hook({ agent: { id, session: { header: { cwd: f.root }, surface: { nodes: new Set() } } },
    signal: new AbortController().signal }, async () => ({ kind: 'enter', messages: [] }))
  expect(loaded).toEqual(['office'])
  expect(result.messages[0].content[0].text).toContain('office_template(template_id="meeting-minutes")')
  const prepared = await library.prepare(item.id, { id: item.id, mode: item.mode, revision: item.revision })
  expect(prepared.guide).not.toMatch(/meeting-recap|work-report-writer|research-writer|saas-metrics-coach|dataset-health-audit/)
  const directory = `office-templates/meeting-minutes-${randomUUID()}`
  await materialize(f.root, { directory, files: prepared.files })
  expect(await readFile(join(f.root, directory, 'example.docx'))).toEqual(await readFile(resolve('packages/dsh-desktop-office/sources/curated/meeting-minutes/example.docx')))
})

it('requires the session write policy before starting the sandbox worker', async () => {
  const root = await temporary(), outside = await temporary()
  const exec = { agent: { id: 'policy-session', session: { header: { cwd: root } } }, signal: new AbortController().signal }
  await expect(workspacePolicy({ sandboxPolicy: { resolve: () => ({ mode: 'read-only', workspaceRoot: root }) } }, exec)).rejects.toThrow('write permission')
  await expect(workspacePolicy({ workingDirectory: { ensure: async () => root, host: () => undefined }, sandboxPolicy: { resolve: () => ({ mode: 'workspace-write', workspaceRoot: outside }) } }, exec)).rejects.toThrow('covered')
  const tool = templateTool({}, library, { state: async () => ({ documentMode: 'word' }) })
  await expect(tool.execute({ template_id: 'government-notice' }, exec)).rejects.toThrow('current Word')
})

it('uses the effective Office directory without granting access outside the authorized root', async () => {
  const root = await temporary(), outside = await temporary(), child = join(root, 'worktree')
  await mkdir(child)
  const exec = { agent: { session: { header: { cwd: root } } }, signal: new AbortController().signal }
  let current = child, mode = 'workspace-write'
  const ctx = { workingDirectory: { ensure: async () => current, host: () => undefined }, sandboxPolicy: { resolve: () => ({ mode, workspaceRoot: root }) } }
  expect(await workspacePolicy(ctx, exec)).toMatchObject({ cwd: child, workspaceRoot: root, mode })
  current = outside
  await expect(workspacePolicy(ctx, exec)).rejects.toThrow('covered')
  const link = join(root, 'escape')
  await symlink(outside, link, 'dir')
  current = link
  await expect(workspacePolicy(ctx, exec)).rejects.toThrow('covered')
  current = child; mode = 'read-only'
  await expect(workspacePolicy(ctx, exec)).rejects.toThrow('write permission')
  expect(await workspacePolicy(ctx, exec, false)).toMatchObject({ cwd: child, workspaceRoot: root, mode })
})

it('keeps every catalogued template execution guide on the unified Office workflow', async () => {
  const sourceRoot = resolve('packages/dsh-desktop-office/sources')
  const catalog = JSON.parse(await readFile(join(sourceRoot, 'catalog.json'), 'utf8'))
  const migrated = new Set(['meeting-minutes', 'annual-business', 'bio-assay', 'port-cargo', 'coffee-market'])
  for (const item of catalog) {
    const guide = await readFile(join(sourceRoot, item.source, 'design.md'), 'utf8')
    // The meeting's provenance records the historical authoring stack; it is not an execution instruction.
    const instructions = guide.split('\n').filter(line => !line.startsWith('此案例以用户认可的三页 DOCX 成品为权威模板输入。')).join('\n')
    expect(instructions, item.id).not.toMatch(/meeting-recap|work-report-writer|research-writer|saas-metrics-coach|dataset-health-audit/)
    expect(instructions, item.id).not.toMatch(/office-(?:docx|xlsx|pptx)\b/)
    if (!migrated.has(item.id)) continue
    expect(instructions, item.id).toContain('office')
    expect(instructions, item.id).toContain('load_workspace_dependencies')
    expect(instructions, item.id).toContain('document_render')
    if (item.mode === 'word') {
      expect(instructions, item.id).toContain('office_template_write')
      expect(instructions, item.id).toContain('python-docx')
    } else {
      expect(instructions, item.id).toContain('openpyxl')
      expect(instructions, item.id).toContain('document_recalculate')
    }
  }
})

it('loads the unified installed Office skill for each real Agent scope while keeping format guidance distinct', async () => {
  const { policyRuntime } = await import('./helpers/ppt-policy-agents.mjs')
  const OfficeSkills = await import('@deepseek-ai/dsh-skill-office')
  const { agentEvents } = await import('@deepseek-ai/dsh-agent')
  const dispose = []
  try {
    const f = await policyRuntime(dispose)
    await f.root.plugin(OfficeSkills, {})
    f.root.provide('workingDirectory', { ensure: async () => process.cwd(), host: () => undefined, environment: () => undefined })
    f.root.provide('fs', {})
    await f.root.plugin(await import('@deepseek-ai/dsh-tool-skill'), {})
    await f.root.plugin(await import('@deepseek-ai/dsh-tool-document'), {})
    const word = await f.agent('office-word'), excel = await f.agent('office-excel'), ppt = await f.agent('office-ppt')
    const formats = new Map([[word.id, 'word'], [excel.id, 'excel'], [ppt.id, undefined]])
    registerOfficeContext(f.root, { entry() { throw new Error('No template selected') } }, { state: async id => ({ documentMode: formats.get(id) }) })
    const enter = agent => agentEvents(f.root, agent).waterfall('agent/pre-step', { turn: 1, step: 1, messages: [], signal: new AbortController().signal }, async () => ({ kind: 'enter', messages: [] }))
    const content = decision => decision.messages.map(message => message.content.map(block => block.text ?? '').join('')).join('')
    const wordText = content(await enter(word)), excelText = content(await enter(excel))
    expect(wordText).toContain('Word DOCX')
    expect(wordText).toContain('python-docx')
    expect(wordText).toContain('w:eastAsia')
    expect(excelText).toContain('Excel XLSX')
    expect(excelText).toContain('openpyxl')
    expect(excelText).toContain('document_recalculate')
    for (const text of [wordText, excelText]) {
      expect(text).toContain('skill(name="office")')
      expect(text).toContain('document_render')
      expect(text).not.toContain('office-docx')
      expect(text).not.toContain('office-xlsx')
    }
    expect(content(await enter(ppt))).not.toContain('当前输出格式')
    expect(f.root.tools.get('document_render', word)).toBeUndefined()
    const loaded = await f.root.tools.execute({ agent: word, signal: new AbortController().signal, calls: [{ type: 'tool-call', id: 'load-office', name: 'skill', arguments: JSON.stringify({ name: 'office' }) }] })
    expect(loaded.results[0].result.isError).toBeFalsy()
    for (const name of ['document_render', 'document_convert', 'document_recalculate']) {
      expect(f.root.tools.get(name, word)?.name).toBe(name)
      expect(f.root.tools.get(name, excel)).toBeUndefined()
      expect(f.root.tools.get(name, ppt)).toBeUndefined()
    }
  } finally { for (const close of dispose.reverse()) await close() }
})
