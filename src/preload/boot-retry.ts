import type { IpcRenderer } from 'electron'
import type { DesktopBootPayload } from '../main/shell/backend/boot-session'
import { DESKTOP_IPC } from '../main/shell/window/ipc'

// DSH Button (md, primary). The UI plugin and its tokens load after the boot gate.
const retryCss = `
  /* Before theme injection the boot wordmark and spinner default to light-mode ink. */
  [data-dsh-boot] {
    --dsh-boot-label-primary:light-dark(#0f1115,#f9fafb);
    --dsh-boot-label-tertiary:light-dark(#81858c,#adb2b8);
    --dsh-boot-brand:var(--dsh-boot-label-primary);
  }
  #dsh-boot-retry {
    display:flex; flex-direction:column; align-items:center; gap:16px;
    font-size:14px; line-height:22px; color:var(--dsw-alias-label-secondary,light-dark(#61666b,#cfd3d6));
  }
  #dsh-boot-retry button {
    display:inline-flex; align-items:center; justify-content:center; box-sizing:border-box;
    height:36px; padding:0 14px; border:none; border-radius:var(--dsw-radius-md,12px);
    font:inherit; cursor:pointer; -webkit-app-region:no-drag;
    background:var(--dsw-alias-button-primary-fill,light-dark(#0f1115,#f9fafb));
    color:var(--dsw-alias-label-primary-foreground,light-dark(white,#0f1115));
  }
  @media (hover:hover) {
    #dsh-boot-retry button:hover { background:var(--dsw-alias-button-primary-hover,light-dark(#43454a,#ebeef2)) }
  }
`

/** Keep the frontend boot gate pending so a retry can resume the same document. */
export async function readDesktopBoot(ipc: Pick<IpcRenderer, 'invoke'>): Promise<DesktopBootPayload> {
  const style = document.createElement('style')
  style.textContent = retryCss
  document.head.append(style)
  try {
    for (;;) {
      const result = await ipc.invoke(DESKTOP_IPC.boot) as DesktopBootPayload | { retryRefresh: true }
      if ('injections' in result) return result
      await waitForRetry()
    }
  } finally {
    style.remove()
  }
}

async function waitForRetry(): Promise<void> {
  const chinese = navigator.language.toLowerCase().startsWith('zh')
  const root = document.querySelector<HTMLElement>('[data-dsh-boot]')
  const spinner = root?.querySelector<HTMLElement>('[data-dsh-boot-spinner]')
  const hint = spinner?.nextElementSibling
  const retry = document.createElement('div')
  retry.id = 'dsh-boot-retry'
  const message = document.createElement('span')
  message.setAttribute('role', 'alert')
  message.textContent = chinese ? '加载失败' : 'Unable to load the page'
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = chinese ? '重试' : 'Retry'
  retry.append(message, button)
  if (spinner) spinner.hidden = true
  if (hint instanceof HTMLElement) hint.hidden = true
  const container = spinner?.parentElement ?? root ?? document.body
  container.append(retry)
  try {
    await new Promise<void>(resolve => button.addEventListener('click', () => resolve(), { once: true }))
  } finally {
    retry.remove()
    if (spinner) spinner.hidden = false
    if (hint instanceof HTMLElement) hint.hidden = false
  }
}
