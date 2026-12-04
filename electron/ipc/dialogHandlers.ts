import { BrowserWindow, dialog } from 'electron'
import { handle } from './register'

import { getBookFilesFilterName } from '../services/appLocale'

import { ok } from '../../shared/types'

export function registerDialogHandlers(getWin: () => BrowserWindow | null): void {

  handle('dialog:pickBookFiles', async () => {
    const win = getWin()
    if (!win) return ok(null)
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: getBookFilesFilterName(), extensions: ['pdf', 'epub', 'zip', 'cbz', 'mobi'] }],
    })
    return ok(canceled ? null : filePaths)
  })

  handle('dialog:pickFolder', async () => {
    const win = getWin()
    if (!win) return ok(null)
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
    })
    return ok(canceled ? null : filePaths[0] ?? null)
  })
}
