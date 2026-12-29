import type { IpcRenderer } from 'electron'
import type { DesktopBootPayload } from '../main/shell/backend/boot-session'
import { DESKTOP_IPC } from '../main/shell/window/ipc'

/** Read the boot payload for this preload document. Recovery owns failures. */
export async function readDesktopBoot(ipc: Pick<IpcRenderer, 'invoke'>, documentId: string): Promise<DesktopBootPayload> {
  return await ipc.invoke(DESKTOP_IPC.boot, documentId) as DesktopBootPayload
}
