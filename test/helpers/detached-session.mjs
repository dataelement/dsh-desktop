import { buildSessionHeader, checkSessionLog } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

/** In-memory data has no State Map. Reads fail instead of touching storage. */
const detachedSessionDataService = {
  getState() {
    throw new Error('detached session has no sessionData service')
  },
  getStates() {
    throw new Error('detached session has no sessionData service')
  }
}

/** Detached Session over in-memory data. Callers that enter the store use sessionData instead. */
export function detachedSession(id, seed, meta) {
  const header = buildSessionHeader(id, meta)
  const log = checkSessionLog(id, header, seed, undefined, 'snapshot')
  return Session.fromData(new ArraySessionData(log, detachedSessionDataService), { mode: 'create' })
}
