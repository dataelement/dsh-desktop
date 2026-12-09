import { buildSessionHeader, checkSessionLog } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

/** Detached Session over in-memory data. Callers that enter the store use sessionData instead. */
export function detachedSession(id, seed, meta) {
  const header = buildSessionHeader(id, meta)
  const log = checkSessionLog(id, header, seed, undefined, 'snapshot')
  return Session.fromData(new ArraySessionData(log), { mode: 'create' })
}
