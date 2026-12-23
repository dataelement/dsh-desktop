import { contextBridge, ipcRenderer } from 'electron'
import { DESKTOP_IPC } from '../main/shell/window/ipc'
import { readPluginStartupFailureList } from '../shared/plugin-startup-failure'

// The UI needs the owner and a reason category, never the loader paths, stack or raw diagnostic.
export function pluginFailureNotices(value: unknown) {
  return (readPluginStartupFailureList(value) ?? []).flatMap(failure => {
    const name = failure.owner?.packageName ?? failure.packageName
    if (!name || (failure.stage === 'prepare' && failure.message?.includes('supports Host platforms'))) return []
    const status = failure.stage === 'restart-required' ? 'restartRequired' : failure.stage === 'skipped'
      ? failure.message === 'skipped for this launch' ? 'once' : 'skipped'
      : failure.stage === 'hang' || /^(fiber state \d+|pending|startup timed out)$/u.test(failure.message ?? '') ? 'timeout' : 'failed'
    return [{
      name, status, version: failure.pluginVersion ?? failure.owner?.version,
      ...(failure.shipped || !failure.entryId ? {} : { entryId: failure.entryId }),
      thirdParty: !failure.shipped && !name.startsWith('@deepseek-ai/'),
      affectsChat: /(?:^|[:/])(?:llm|credentials|authorization)$/u.test(failure.entryId ?? name)
    }]
  })
}

/** Normal desktop app documents only. Plugin operations stay on the authenticated Client Remote. */
export function mountPluginFailureNotice(): void {
  contextBridge.exposeInMainWorld('dshDesktopPluginFailures', {
    subscribe(listener: (rows: ReturnType<typeof pluginFailureNotices>) => void) {
      let active = true
      let received = false
      const deliver = (_event: unknown, value: unknown): void => {
        received = true
        if (active) listener(pluginFailureNotices(value))
      }
      ipcRenderer.on(DESKTOP_IPC.pluginFailuresChanged, deliver)
      void ipcRenderer.invoke(DESKTOP_IPC.pluginFailures).then(value => {
        if (!received) deliver(undefined, value)
      }).catch(() => {
        // A late status event can still populate the notice after the initial read failed.
      })
      return () => {
        active = false
        ipcRenderer.off(DESKTOP_IPC.pluginFailuresChanged, deliver)
      }
    },
    retry: (name: string, version: string, entryId?: string) => ipcRenderer.invoke(DESKTOP_IPC.pluginRetry, name, version, entryId),
    openLog: () => ipcRenderer.invoke(DESKTOP_IPC.pluginOpenLog)
  })
}
