/**
 * Whether closing the main window should hide it instead of ending the app.
 *
 * Linux hides only while a usable tray icon exists to bring the window back;
 * a desktop without one keeps its native close behavior instead of leaving a
 * running process whose window can never be reached again.
 */
export function shouldKeepRunningInBackground(
  platform: NodeJS.Platform,
  quitting: boolean,
  hasTrayIcon = true
): boolean {
  if (quitting) return false
  if (platform === 'linux') return hasTrayIcon
  return platform === 'darwin' || platform === 'win32'
}
