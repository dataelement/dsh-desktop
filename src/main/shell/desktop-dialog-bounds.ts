import { usesDesktopCaption, WINDOWS_TITLEBAR_HEIGHT } from '../../shared/desktop-menu'

/** macOS traffic lights sit at y=18; keep the dialog below that drag band. */
export const MACOS_DIALOG_TOP_INSET = 40

export interface DesktopDialogBoundsInput {
  width: number
  height: number
  platform: string
  fullscreen: boolean
}

export interface DesktopDialogBounds {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The dialog view leaves only the native caption strip uncovered and then uses
 * the full remaining content width. Caption button width is not subtracted.
 */
export function getDesktopDialogBounds(input: DesktopDialogBoundsInput): DesktopDialogBounds {
  const width = Math.max(0, input.width)
  const height = Math.max(0, input.height)
  const top = dialogTopInset(input.platform, input.fullscreen)
  return {
    x: 0,
    y: Math.min(top, height),
    width,
    height: Math.max(0, height - top)
  }
}

export function dialogTopInset(platform: string, fullscreen: boolean): number {
  if (fullscreen) return 0
  if (usesDesktopCaption(platform)) return WINDOWS_TITLEBAR_HEIGHT
  if (platform === 'darwin') return MACOS_DIALOG_TOP_INSET
  return 0
}
