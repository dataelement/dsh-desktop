import { readFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { projectRoot } from '../patch-path'

export const settingsModelsClient = path.join(projectRoot, 'node_modules', '@deepseek-ai', 'dsh-client-ui-settings-models', 'lib', 'client.js')
export type Model = Record<string, unknown>
interface Node {
  type: unknown
  props: {
    children?: unknown
    label?: string
    value?: string
    checked?: boolean
    disabled?: boolean
    'aria-label'?: string
    'aria-invalid'?: boolean
    onChange?: (value: unknown) => void
    onClick?: () => void
    onBlur?: () => void
  }
}
interface NativeControls {
  ModelReasoningEfforts: (props: Model) => unknown
  ModelInputTypes: (props: Model) => unknown
  validateReasoningEfforts: (models: Model[], only?: string[]) => unknown
  en: Record<string, string>
  zh: Record<string, string>
}

export async function modelControls(initial: Model, options: { levels?: string[]; levelsOnly?: boolean; disabled?: boolean } = {}) {
  const source = (await readFile(settingsModelsClient, 'utf8')).replace(/exports\.apply\s*=\s*apply;/, 'exports.controls = { ModelReasoningEfforts, ModelInputTypes, validateReasoningEfforts, en, zh }; exports.apply = apply;')
  let controls: NativeControls | undefined
  let typing: unknown
  const jsx = (type: unknown, props: Node['props']) => typeof type === 'function'
    ? (type as (props: Node['props']) => unknown)(props)
    : { type, props }
  const modules = {
    react: { useState: () => [typing, (value: unknown) => { typing = value }], useCallback: (fn: unknown) => fn },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
    '@deepseek-ai/dsh-client-ui-primitives/client': { Switch: 'switch', Checkbox: 'checkbox', Tooltip: 'tooltip', IconTrashOutlineRegular: 'svg', IconPlusOutlineRegular: 'svg' },
    '@deepseek-ai/dsh-client-store': {}
  }
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load({ factory }: { factory: (require: (id: string) => unknown) => { controls: NativeControls } }) {
    controls = factory(id => modules[id as keyof typeof modules]).controls
  } } } })
  if (!controls) throw new Error('Native model controls were not exported')
  const native = controls
  let model = initial
  const levels = options.levels ?? ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
  const props = () => ({ ...options, model, levels, position: 1, t: (key: string) => key, onChange: (next: Model) => { model = next } })
  const flatten = (value: unknown): Node[] => {
    if (Array.isArray(value)) return value.flatMap(flatten)
    if (!value || typeof value !== 'object' || !('props' in value)) return []
    const node = value as Node
    return [node, ...flatten(node.props.children)]
  }
  const nodes = () => flatten(native.ModelReasoningEfforts(props()))
  const find = (label: string) => {
    const all = nodes()
    const node = all.find(node => node.props.label === label) ?? all.find(node => node.props['aria-label'] === label || node.props.children === label || Array.isArray(node.props.children) && node.props.children.includes(label))
    if (!node) throw new Error('Missing native control: ' + label)
    return node
  }
  return {
    model: () => model, nodes, find, native,
    change(label: string, value: string | boolean) {
      const handler = find(label).props.onChange
      if (!handler) throw new Error('Missing onChange: ' + label)
      handler(typeof value === 'boolean' ? value : { target: { value } })
    },
    click(label: string) {
      const handler = find(label).props.onClick
      if (!handler) throw new Error('Missing onClick: ' + label)
      handler()
    },
    blur(label: string) { find(label).props.onBlur?.() },
    validate: () => native.validateReasoningEfforts([model], options.levelsOnly ? levels : undefined),
    image(field: string, fallback?: string[]) {
      return flatten(native.ModelInputTypes({ ...props(), field, fallback })).find(node => node.props.label === 'modelInputImage')
    }
  }
}
