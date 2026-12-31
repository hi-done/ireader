// 将一次性发送授权绑定到发起预览的窗口。
import { handle } from './register'
import { wrap, wrapAsync } from './handlerResult'
import { journalRepo } from '../db/repos/journalRepo'
import { journalService } from '../services/journalService'

export function registerJournalHandlers() {
  journalRepo.recover()
  handle('journal:listEntries', wrap(journalRepo.listEntries))
  handle('journal:getRecord', wrap(journalRepo.getRecord))
  handle('journal:saveEntry', wrap(journalRepo.saveEntry))
  handle('journal:createSession', wrap(journalRepo.createSession))
  handle('journal:listSessions', wrap(journalRepo.listSessions))
  handle('journal:getThread', wrap(journalRepo.getThread))
  handle('journal:listMemories', wrap(journalRepo.listMemories))
  handle('journal:editMemory', wrap(journalRepo.editMemory))
  handle('journal:impact', wrap(journalRepo.impact))
  handle('journal:remove', wrap(journalRepo.remove))
  handle('journal:setAllowed', wrap(journalRepo.setAllowed))
  handle('journal:prepare', (e, p) => wrap(journalService.prepare)(e, e.sender, p))
  handle('journal:confirm', (e, id) => wrapAsync(journalService.confirm)(e, e.sender, id))
  handle('journal:cancel', (e, id) => wrap(journalService.cancel)(e, e.sender, id))
}
