import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { BUNDLED_SKILL_RANK } from '@deepseek-ai/dsh-skill'

const provider = 'dsh-desktop-office-business'
const definitions = [
  { name: 'gov-doc-writing', description: '公文写作：按单位、文种、角色和当前材料生成通知、报告、请示等文稿，配合 office 制作可编辑 Word。' },
  { name: 'data-viz-gen', description: '数据图表：按数据类型和业务问题选择图表与标注，配合 office 保留原生公式和图表。' }
]
export const BUSINESS_SKILL_NAMES = definitions.map(item => item.name)

/** Business methods share the official file-authoring skills and runtime. */
export function registerBusinessSkills(ctx, root = fileURLToPath(new URL('../business-skills/', import.meta.url))) {
  const candidates = definitions.map(item => ({ ...item, provider, source: 'bundled', rank: BUNDLED_SKILL_RANK,
    invocation: { modelInvocable: true, userInvocable: true },
    resourceBase: { kind: 'directory', path: join(root, item.name) },
    locator: join(root, item.name, 'SKILL.md') }))
  ctx.skills.registerProvider(() => ({ name: provider, list: async () => candidates,
    async get(candidate, options = {}) {
      const item = candidates.find(value => value.name === candidate.name)
      if (!item) return undefined
      const body = await readFile(item.locator, { encoding: 'utf8', signal: options.signal })
      return { ...item, content: body.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '').trim()
        + '\n\n## Desktop 文件交付\n\n当前用户材料提供事实，所选案例提供结构和版式。先调用 skill(name="office") 加载官方文件指南，使用 load_workspace_dependencies 返回的安装级 Python。Word 用 python-docx，Excel 用 openpyxl 或 XlsxWriter；选中 Word 模板时用 office_template_write 保留版式。根据已有材料直接完成可确定的内容，未知字段标为待确认。Excel 修改后用官方 Kit 重算并核对关键数值。用 present 交付最终文件。' }
    }
  }))
}
