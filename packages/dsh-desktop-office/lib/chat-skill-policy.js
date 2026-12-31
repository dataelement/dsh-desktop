import { BUSINESS_SKILL_NAMES } from './business-skills.js'

const CHAT_HIDDEN_SKILLS = new Set(['office', ...BUSINESS_SKILL_NAMES])

function readService(ctx, name) {
  return typeof ctx.get === 'function' ? ctx.get(name) : undefined
}

function presetOfAgent(presets, agent) {
  if (!presets || !agent?.session) return undefined
  const recorded = typeof presets.presetForSession === 'function' ? presets.presetForSession(agent.session) : null
  const composed = typeof presets.composedPreset === 'function' ? presets.composedPreset(agent.ctx) : undefined
  return recorded ?? composed
}

async function presetOfSession(ctx, sessionId) {
  const query = readService(ctx, 'sessionQuery')
  if (!sessionId || typeof query?.observeSession !== 'function') return undefined
  let observation
  try {
    observation = await query.observeSession(sessionId)
    return observation?.projections?.values?.agentPreset
  } catch (error) {
    // Catalog listing already observed this session; a second lookup failure must not empty the slash menu.
    ctx.logger?.warn?.(`desktop-office: chat skill policy could not read session preset ${sessionId}: ${error?.message || error}`)
    return undefined
  } finally {
    observation?.[Symbol.dispose]?.()
  }
}

async function chatSkillView(ctx, options) {
  const presets = readService(ctx, 'agentPresets')
  const agents = readService(ctx, 'agents')
  const sessionId = typeof options?.sessionId === 'string' ? options.sessionId : undefined
  const scoped = options?.scope
  const live = (sessionId && typeof agents?.get === 'function' ? agents.get(sessionId) : undefined)
    ?? (scoped?.session && scoped?.ctx ? scoped : undefined)
  const preset = presetOfAgent(presets, live) ?? await presetOfSession(ctx, sessionId ?? live?.id)
  return preset === 'chat'
}

/** Hide Office authoring skills from chat sessions without changing other presets. */
export function registerChatOfficeSkillPolicy(ctx) {
  ctx.on('skills/invocation', async (policy, skill, options, next) => {
    const current = await next()
    if (!CHAT_HIDDEN_SKILLS.has(skill?.name)) return current
    try {
      if (!(await chatSkillView(ctx, options))) return current
    } catch (error) {
      ctx.logger?.warn?.(`desktop-office: chat skill policy could not resolve session preset: ${error?.message || error}`)
      return current
    }
    return { ...current, modelInvocable: false, userInvocable: false }
  })
}
