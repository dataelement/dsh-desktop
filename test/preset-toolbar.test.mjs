import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

const source = readFileSync('node_modules/@deepseek-ai/dsh-client-ui-agent-preset/lib/client.js', 'utf8')
const ast = ts.createSourceFile('client.js', source, ts.ScriptTarget.Latest, true)
let section
let helpButtons
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'AgentPresetSection') section = node.getText(ast)
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'PresetHelpButtons') helpButtons = node.getText(ast)
  ts.forEachChild(node, visit)
}
visit(ast)

function renderPresetSection({ lang, rows = [], fetch = vi.fn() }) {
  const Button = () => {}
  const open = vi.fn()
  const setSearch = vi.fn()
  const styles = { helpButton: 'preset-help-button' }
  let stateIndex = 0
  const jsx = (type, props) => typeof type === 'function' && type.name === 'PresetHelpButtons'
    ? type(props)
    : { type, props }
  const scope = {
    react: {
      useState: initial => [initial, stateIndex++ === 0 ? setSearch : () => {}],
      useRef: current => ({ current }),
      useEffect() {},
      useLayoutEffect() {},
      useCallback: fn => fn,
      useMemo: fn => fn(),
      useId: () => 'preset-id'
    },
    react_jsx_runtime: { jsx, jsxs: jsx },
    _deepseek_ai_dsh_client_ui_primitives_client: { Button },
    AgentPresetSection_module_css_default: styles,
    document: { documentElement: { lang } },
    window: { open },
    fetch,
    isBuiltInPreset: row => row.id === 'standard',
    presetDisplayText: row => row,
    requiresCodingTools: () => false,
    presetGuide: id => id === 'standard' ? {} : undefined,
    CardDescription: () => {}
  }
  const render = new Function(...Object.keys(scope), `${helpButtons}\n${section}; return AgentPresetSection`)(...Object.values(scope))
  const tree = render({
    useAgentPresetSection: fn => fn({ rows, view: null, error: null }),
    useDeveloperTools: fn => fn(false),
    usePresetSettings: fn => fn({}),
    t: key => key
  })
  const nodes = []
  function walk(node) {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object') return
    nodes.push(node)
    walk(node.props.children)
  }
  walk(tree)
  return { nodes, Button, open, setSearch }
}

it.each(['en', 'zh'])('keeps preset actions beside the heading with working search/import/browse (%s)', lang => {
  const { nodes, Button, open, setSearch } = renderPresetSection({ lang })
  const heading = nodes.find(n => n.props?.['data-dsh-preset-heading'] === '')
  const actions = heading.props.children[1].props.children
  expect(actions.every(n => n.type === Button && n.props.variant === 'outline')).toBe(true)
  const input = nodes.find(n => n.props?.type === 'file')
  const click = vi.fn(); input.props.ref.current = { click }
  actions[0].props.onClick(); expect(click).toHaveBeenCalledOnce()
  actions[1].props.onClick(); expect(open).toHaveBeenCalledWith('https://www.dshdesktop.com/preset/', '_blank', 'noopener,noreferrer')
  nodes.find(n => n.props?.type === 'search').props.onChange({ target: { value: 'test' } })
  expect(setSearch).toHaveBeenCalledWith('test')
})

it.each(['modeExplanation', 'howToUse'])('uses a compact native button for %s', action => {
  const { nodes, Button } = renderPresetSection({
    lang: 'en',
    rows: [{ id: 'standard', name: 'Standard mode' }]
  })
  const button = nodes.find(node => node.props.children === action)
  expect(button.type).toBe(Button)
  expect(button.props).toMatchObject({ variant: 'ghost', size: 'sm' })
})

it('uses a compact native card action to export custom presets', () => {
  const fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'Test response' }) })
  const { nodes, Button } = renderPresetSection({
    lang: 'en',
    rows: [{ id: 'standard', name: 'Standard mode' }, { id: 'custom', name: 'Custom mode' }],
    fetch
  })
  const guideAction = nodes.find(node => node.props.children === 'modeExplanation')
  const exportActions = nodes.filter(node => node.props.children === 'Export preset')
  expect(exportActions).toHaveLength(1)
  const [exportAction] = exportActions
  expect(exportAction.type).toBe(Button)
  expect(exportAction.props).toMatchObject({
    variant: guideAction.props.variant,
    size: 'sm',
    className: guideAction.props.className,
    'aria-label': 'Export preset: Custom mode'
  })
  exportAction.props.onClick()
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/agent-preset.export?agentPreset=custom')
})
