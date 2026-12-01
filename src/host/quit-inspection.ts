/** Read-only quit inspection. Adapters keep version-sensitive Context calls outside this module. */
export interface DesktopQuitInspection {
  readonly activeTasks: boolean
  readonly scheduledTasks: boolean
}

export interface QuitInspectionHost {
  loadedAgents(): readonly {
    readonly id: string
    readonly status: string
    readonly inbox: { readonly nextTurn: readonly unknown[]; readonly nextStep: readonly unknown[] }
  }[] | undefined
  jobs(sessionId?: string): readonly { readonly status: string }[] | undefined
  activity(sessionId: string): Promise<readonly { readonly kind: string }[]>
  onDispose(dispose: () => void): void
}

/** Inspect loaded sessions only; never load persisted sessions or stop work to answer a quit request. */
export function installDesktopQuitInspection(host: QuitInspectionHost): () => Promise<DesktopQuitInspection> {
  let stopped = false
  host.onDispose(() => { stopped = true })
  return async () => {
    if (stopped) throw new Error('desktop quit: Host is stopping')
    const agents = host.loadedAgents()
    if (agents === undefined) throw new Error('desktop quit: agents unavailable')
    let activeTasks = agents.some(agent => agent.status === 'running'
      || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0)
    for (const id of [undefined, ...agents.map(agent => agent.id)]) {
      const jobs = host.jobs(id)
      if (jobs === undefined) throw new Error('desktop quit: jobs unavailable')
      activeTasks ||= jobs.some(job => job.status === 'running' || job.status === 'stopping')
    }
    let scheduledTasks = false
    for (const agent of agents) {
      const activity = await host.activity(agent.id)
      if (stopped) throw new Error('desktop quit: Host is stopping')
      if (activity.some(entry => entry.kind === 'schedule')) {
        scheduledTasks = true
        break
      }
    }
    return { activeTasks, scheduledTasks }
  }
}
