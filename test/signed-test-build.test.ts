import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)

describe('signed test builds', () => {
  it('uploads only selected installers and never notifies after upload or download failures', () => {
    const output = execFileSync('python3', ['-c', String.raw`
import sys, tempfile, types, os, json
from pathlib import Path
from unittest.mock import patch, MagicMock
sys.path.insert(0, '.github/scripts')
import signed_test_build as build

with tempfile.TemporaryDirectory() as work:
    directory = Path(work)
    for names in build.INSTALLERS.values():
        for _, name in names:
            (directory / name).write_bytes(b'installer')
    for suffix, platform, arch in [('mac-arm64', 'darwin', 'arm64'), ('mac-x64', 'darwin', 'x64'), ('windows-x64', 'win32', 'x64')]:
        (directory / f'dsh-desktop-{suffix}.runtime.json').write_text(json.dumps(dict(schemaVersion=1, stage='signed', release='1.0.0-test.1', platform=platform, arch=arch, files=[], packages=[])))
    (directory / 'latest.yml').write_text('not an installer')
    (directory / 'qualification-diagnostic.json').write_text('must not upload')
    for target, count in [('all', 3), ('macos', 2), ('windows', 1)]:
        sidecars = build.runtime_paths(directory, target, '1.0.0-test.1')
        assert len(sidecars) == count
        if target == 'macos': assert all('windows' not in file.name for _, file in sidecars)
        if target == 'windows': assert all('-mac-' not in file.name for _, file in sidecars)
    for target, count in [('all', 3), ('macos', 2), ('windows', 1)]:
        files = build.installer_paths(directory, target)
        assert len(files) == count
        notes = build.build_notification('1.0.0-test.1', files, 'example/desktop', 'test/1.0.0-test.1/42', 'https://github.com/example/desktop/actions/runs/42')
        assert notes.count('/resolve/master/test/') == count
        assert '测试建议' in notes
        assert '本次为签名测试安装包' not in notes
        assert '已通过签名' not in notes
        assert '客户端中更新' not in notes
    assert build.test_prefix('1.0.0-test.1', '42') == 'test/1.0.0-test.1/42'
    for version in ['../latest', 'v1.0.0', '1.0.0/test']:
        try:
            build.test_prefix(version, '42')
        except ValueError:
            pass
        else:
            raise AssertionError('invalid path accepted')
    (directory / 'dsh-desktop-mac-arm64.dmg').unlink()
    try:
        build.installer_paths(directory, 'all')
    except ValueError:
        pass
    else:
        raise AssertionError('missing installer accepted')
    # A Windows-only run does not need the omitted macOS installer.
    assert len(build.installer_paths(directory, 'windows')) == 1

    events = []
    api = MagicMock()
    api.upload_file.side_effect = lambda **kw: events.append(('upload', kw['path_in_repo']))
    sdk = types.ModuleType('modelscope.hub.api')
    sdk.HubApi = lambda: api
    env = dict(MODELSCOPE_REPO_ID='example/desktop', MODELSCOPE_TOKEN='fixture', FEISHU_RELEASE_WEBHOOK='fixture', GITHUB_SERVER_URL='https://github.com', GITHUB_REPOSITORY='example/desktop', GITHUB_STEP_SUMMARY=str(directory / 'summary'))
    argv = ['signed_test_build.py', '--directory', work, '--target', 'windows', '--version', '1.0.0-test.1', '--run-id', '42']
    with patch.dict(sys.modules, {'modelscope': types.ModuleType('modelscope'), 'modelscope.hub': types.ModuleType('modelscope.hub'), 'modelscope.hub.api': sdk}), patch.dict(os.environ, env), patch.object(sys, 'argv', argv), patch.object(build, 'summarize_test_changes', return_value='**功能**\n- 改善办公文档的预览体验。\n**问题修复**\n- 改善应用启动后的显示异常。'), patch.object(build, 'build_test_changes', return_value='feat: New Office preview\nDescription of preview') as changes, patch.object(build, 'verify_download', side_effect=lambda *args: events.append(('verify', args[0]))) as verify, patch.object(build, 'send_feishu_notification', side_effect=lambda *args, **kw: events.append(('notify', kw))) as notify:
        build.main()
        assert [e[0] for e in events] == ['upload', 'verify', 'upload', 'verify', 'upload', 'verify', 'notify']
        assert events[0][1] == 'test/1.0.0-test.1/42/dsh-desktop-windows-x64-setup.exe'
        assert events[2][1] == 'test/1.0.0-test.1/42/dsh-desktop-windows-x64.runtime.json'
        assert events[4][1] == 'test/1.0.0-test.1/42/test-changes.md'
        assert events[6][1] == {'test_build': True}
        assert not any('diagnostic' in str(event) or '-mac-' in str(event) for event in events)
        assert '改善办公文档' in notify.call_args.args[2]
        assert 'Description of preview' not in notify.call_args.args[2]
        assert 'Description of preview' in (directory / 'test-changes.md').read_text(encoding='utf-8')
        assert 'Windows x64' in (directory / 'summary').read_text(encoding='utf-8')
        notify.reset_mock()
        for suffix in ['mac-arm64', 'mac-x64']:
            (directory / f'dsh-desktop-{suffix}.runtime.json').unlink()
        assert len(build.runtime_paths(directory, 'windows', '1.0.0-test.1')) == 1
        sidecar = directory / 'dsh-desktop-windows-x64.runtime.json'
        original = json.loads(sidecar.read_text())
        for mutation in [dict(stage='assembled'), dict(platform='darwin'), dict(arch='arm64'), dict(release='1.0.0-test.2'), dict(files=None)]:
            sidecar.write_text(json.dumps({**original, **mutation}))
            api.upload_file.reset_mock()
            try: build.main()
            except ValueError: pass
            else: raise AssertionError('invalid final runtime accepted')
            api.upload_file.assert_not_called()
            notify.assert_not_called()
        sidecar.unlink()
        try: build.main()
        except ValueError: pass
        else: raise AssertionError('missing runtime accepted')
        api.upload_file.assert_not_called()
        notify.assert_not_called()
        sidecar.write_text(json.dumps(original))
        api.upload_file.side_effect = RuntimeError('upload failed')
        try:
            build.main()
        except RuntimeError:
            pass
        else:
            raise AssertionError('upload failure swallowed')
        notify.assert_not_called()
        verify.side_effect = None
        changes.side_effect = RuntimeError('git history unavailable')
        api.upload_file.reset_mock()
        try:
            build.main()
        except RuntimeError:
            pass
        else:
            raise AssertionError('missing change evidence accepted')
        api.upload_file.assert_not_called()
        notify.assert_not_called()
        changes.side_effect = None
        api.upload_file.side_effect = None
        verify.side_effect = RuntimeError('public download failed')
        try:
            build.main()
        except RuntimeError:
            pass
        else:
            raise AssertionError('download failure swallowed')
        notify.assert_not_called()

response = MagicMock()
response.status = 206
response.headers = {'Content-Range': 'bytes 0-0/9'}
response.read.return_value = b'i'
response.__enter__.return_value = response
with patch.object(build.urllib.request, 'urlopen', return_value=response), patch.object(build.time, 'sleep'):
    build.verify_download('https://example.com/installer', 9)
    response.status = 200
    build.verify_download('https://example.com/installer', 9)
    response.headers = {'Content-Range': 'bytes 0-0/8'}
    try:
        build.verify_download('https://example.com/installer', 9)
    except RuntimeError:
        pass
    else:
        raise AssertionError('wrong public size accepted')

import feishu_release_notes as feishu
response.read.return_value = b'{"code": 0}'
with patch.object(feishu.urllib.request, 'urlopen', return_value=response) as send:
    feishu.send_feishu_notification('https://example.com/webhook', '1.0.0-test.1', 'download links', test_build=True)
    import json
    card = json.loads(send.call_args.args[0].data)['card']
    assert card['header']['title']['content'].endswith('测试打包完成')
    assert card['header']['template'] == 'orange'
    assert card['elements'][0]['text']['content'] == 'download links'
print('signed test build behavior passed')
`], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
    expect(output).toContain('signed test build behavior passed')
  })

  it('uses the configured model and keeps every failure fallback concise and Chinese', () => {
    const output = execFileSync('python3', ['-c', String.raw`
import os, sys, subprocess, json
from unittest.mock import patch
sys.path.insert(0, '.github/scripts')
import signed_test_build as build
import test_change_summary as summary
payload = {"功能": ["改善工作台列表过长时的滚动体验。"], "问题修复": []}
notes = summary.render_summary(json.dumps(payload))
for count in [0, 1, 8]:
    data = {"功能": [f"改善第{index}个工作台的滚动体验。" for index in range(count)], "问题修复": []}
    assert summary.render_summary(json.dumps(data)).startswith('**功能**')

evidence = '上一个 tag：' + chr(96) + 'v0.12.1' + chr(96) + '\nfeat: raw English commit\nCo-authored-by: fixture'
env = {'COPILOT_GITHUB_TOKEN': 'fixture', 'RELEASE_NOTES_MODEL': 'configured-model'}
with patch.dict(os.environ, env), patch.object(build, 'git', return_value='fixture diff'), patch.object(summary.subprocess, 'run') as run:
    run.return_value.stdout = json.dumps(payload)
    assert build.summarize_test_changes(evidence) == notes
    args = run.call_args.args[0]
    assert args[args.index('--model') + 1] == 'configured-model'
    assert 'fixture diff' in args[args.index('-p') + 1]
    assert run.call_args.kwargs['timeout'] == 180
    for invalid in ['raw English commits', json.dumps({'功能': ['Co-authored-by: fixture'], '问题修复': []}), json.dumps({'功能': ['中文' * 60], '问题修复': []}), json.dumps({'功能': ['相同的中文条目', '相同的中文条目'], '问题修复': []})]:
        run.return_value.stdout = invalid
        assert build.summarize_test_changes(evidence) == build.SUMMARY_FALLBACK
    for failure in [FileNotFoundError(), subprocess.TimeoutExpired('copilot', 180), subprocess.CalledProcessError(1, 'copilot')]:
        run.side_effect = failure
        assert build.summarize_test_changes(evidence) == build.SUMMARY_FALLBACK
with patch.dict(os.environ, {'COPILOT_GITHUB_TOKEN': ''}), patch.object(build, 'git', return_value='fixture diff'), patch.object(summary.subprocess, 'run') as run:
    assert build.summarize_test_changes(evidence) == build.SUMMARY_FALLBACK
    run.assert_not_called()
assert 'raw English' not in build.SUMMARY_FALLBACK
notification = build.build_notification('1.0.0-test.1', [], 'example/desktop', 'test/42', 'https://example.com/run', notes)
assert '**功能**' in notification and '**问题修复**' in notification
assert '测试建议' in notification and '完整提测说明' in notification
print('model summary behavior passed')
`], { encoding: 'utf8' })
    expect(output).toContain('model summary behavior passed')
  })

  it('waits for the selected platform verification gates in signed mode', () => {
    const yaml = require('js-yaml') as { load(source: string): { jobs: Record<string, { needs: string[]; if: string }> } }
    const workflow = yaml.load(readFileSync('.github/workflows/release.yml', 'utf8'))
    const job = workflow.jobs['publish-signed-test']
    expect(job?.needs).toEqual(['macos', 'sign-windows', 'update-qualification'])
    if (!job) throw new Error('Missing signed test publication job')
    const expression = job.if.replace(/needs[.]([a-z]+(?:-[a-z]+)+)/g, (_, name: string) => "needs['" + name + "']")
    const enabled = (target: string, results: Record<string, string>, mode = 'signed') => runInNewContext(expression, {
      github: { event_name: 'workflow_dispatch' },
      inputs: { mode, target },
      needs: Object.fromEntries(job.needs.map(name => [name, { result: results[name] ?? 'success' }])),
      always: () => true
    })
    expect(enabled('all', {})).toBe(true)
    expect(enabled('windows', { macos: 'skipped' })).toBe(true)
    expect(enabled('macos', { 'sign-windows': 'skipped', 'update-qualification': 'skipped' })).toBe(true)
    for (const result of ['failure', 'cancelled', 'skipped']) {
      expect(enabled('all', { macos: result })).toBe(false)
      expect(enabled('macos', { macos: result })).toBe(false)
      for (const target of ['all', 'windows']) {
        expect(enabled(target, { 'sign-windows': result })).toBe(false)
        expect(enabled(target, { 'update-qualification': result })).toBe(false)
      }
    }
    for (const mode of ['development', 'publish', 'prerelease', 'resign']) {
      expect(enabled('all', {}, mode)).toBe(false)
    }
  })

  it('lists features and descriptions since the nearest reachable tag using real git history', () => {
    const output = execFileSync('python3', ['-c', String.raw`
import contextlib, os, sys, tempfile, subprocess
from pathlib import Path
sys.path.insert(0, str(Path('.github/scripts').resolve()))
import signed_test_build as build
original_directory = Path.cwd()
# Restore cwd before TemporaryDirectory cleanup: Windows locks the current directory.
with tempfile.TemporaryDirectory() as work, contextlib.chdir(work):
    os.environ.update(GIT_AUTHOR_NAME='Test', GIT_COMMITTER_NAME='Test', GIT_AUTHOR_EMAIL='test@example.com', GIT_COMMITTER_EMAIL='test@example.com')
    def git(*args):
        return subprocess.check_output(['git', *args], text=True).strip()
    git('init', '-q')
    def commit(title, body=''):
        git('commit', '--allow-empty', '-qm', title, '-m', body)
    commit('feat: Historical feature')
    git('tag', 'v1.0.0')
    commit('feat(office): Per-page preview', 'Shows each completed page before the batch ends.')
    commit('fix: Keep old versions', 'Retains archive history after release.')
    # An unrelated newer tag must not become the baseline.
    git('checkout', '-qb', 'unrelated', 'v1.0.0')
    commit('feat: Unrelated branch')
    git('tag', 'v9.0.0')
    git('checkout', '-q', '-')
    notes = build.build_test_changes('https://github.com/example/desktop')
    assert '上一个 tag：'+chr(96)+'v1.0.0' in notes
    assert '**功能**' in notes and '**修复**' in notes
    assert 'Per-page preview' in notes and 'Shows each completed page' in notes
    assert 'Retains archive history' in notes
    assert 'Historical feature' not in notes and 'Unrelated branch' not in notes
    assert '/compare/' not in notes
    assert '完整代码比较' not in notes
    git('tag', 'V1.1.0')
    assert 'Per-page preview' in build.build_test_changes('https://github.com/example/desktop')
    commit('perf: Faster conversion')
    notes = build.build_test_changes('https://github.com/example/desktop')
    assert 'V1.1.0' in notes and 'Faster conversion' in notes
    assert 'Per-page preview' not in notes
    git('tag', '-d', 'v1.0.0', 'V1.1.0', 'v9.0.0')
    notes = build.build_test_changes('https://github.com/example/desktop')
    assert '无历史版本 tag' in notes and 'Historical feature' in notes
assert Path.cwd() == original_directory
assert not Path(work).exists()
print('tag range behavior passed')
`], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
    expect(output).toContain('tag range behavior passed')
  })
})
