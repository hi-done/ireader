import { registerJournalHandlers } from './journalHandlers'
import type { BrowserWindow } from 'electron'
import { registerAiHandlers } from './aiHandlers'
import { registerDialogHandlers } from './dialogHandlers'
import { registerLibraryHandlers } from './libraryHandlers'
import { registerSettingsHandlers } from './settingsHandlers'
import { registerShellHandlers } from './shellHandlers'
import { registerStatsHandlers } from './statsHandlers'
import { registerUpdaterHandlers } from './updaterHandlers'
import { registerWindowHandlers } from './windowHandlers'

export function registerIpcHandlers(getWin: () => BrowserWindow | null): void {
  registerDialogHandlers(getWin)
  registerLibraryHandlers(getWin)
  registerSettingsHandlers()
  registerJournalHandlers()
  registerAiHandlers()
  registerStatsHandlers()
  registerUpdaterHandlers()
  registerWindowHandlers(getWin)
  registerShellHandlers()
}
