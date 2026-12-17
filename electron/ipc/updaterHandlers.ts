import { handle } from './register'

import { updaterService } from '../services/updaterService'
import { wrap, wrapAsync } from './handlerResult'

export function registerUpdaterHandlers(): void {

  handle('updater:status', wrap(() => updaterService.getStatus()))

  handle('updater:check', wrapAsync(() => updaterService.checkForUpdates()))

  handle('updater:download', wrapAsync(() => updaterService.downloadUpdate()))

  handle('updater:install', wrapAsync(() => updaterService.quitAndInstall()))
}
