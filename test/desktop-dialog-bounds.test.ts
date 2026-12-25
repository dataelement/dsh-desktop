import { describe, expect, it } from 'vitest'
import { getDesktopDialogBounds, MACOS_DIALOG_TOP_INSET } from '../src/main/shell/desktop-dialog-bounds'
import { WINDOWS_TITLEBAR_HEIGHT } from '../src/shared/desktop-menu'

describe('desktop dialog bounds', () => {
  it('insets only the Windows caption and keeps the full content width', () => {
    expect(getDesktopDialogBounds({
      width: 1280,
      height: 800,
      platform: 'win32',
      fullscreen: false
    })).toEqual({
      x: 0,
      y: WINDOWS_TITLEBAR_HEIGHT,
      width: 1280,
      height: 800 - WINDOWS_TITLEBAR_HEIGHT
    })
  })

  it('insets the macOS traffic-light band and uses the full content width', () => {
    expect(getDesktopDialogBounds({
      width: 1100,
      height: 720,
      platform: 'darwin',
      fullscreen: false
    })).toEqual({
      x: 0,
      y: MACOS_DIALOG_TOP_INSET,
      width: 1100,
      height: 720 - MACOS_DIALOG_TOP_INSET
    })
  })

  it('uses the full window in fullscreen so hidden controls are not reserved', () => {
    expect(getDesktopDialogBounds({
      width: 1440,
      height: 900,
      platform: 'darwin',
      fullscreen: true
    })).toEqual({ x: 0, y: 0, width: 1440, height: 900 })
  })
})
