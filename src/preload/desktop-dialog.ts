import { ipcRenderer } from 'electron'
import { mountDesktopUpdateUi } from './desktop-update-ui'

const mount = (): void => {
  mountDesktopUpdateUi({ surface: 'dialog' })
  ipcRenderer.send('desktop:dialog-ready')
}

if (document.documentElement) mount()
else document.addEventListener('DOMContentLoaded', mount, { once: true })
