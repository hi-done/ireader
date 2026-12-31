import type { AiProviderConfig, AiTestResult, AiTranslatePayload, AiTranslateResult, AiTranslationInput, AiTranslationRecord, Book, CaptureRegionRect, Collection, LibraryImportResult, LibraryRemoveResult, ReaderOpenResult, ReadingProgress, ReadingStatsSummary, Result, Settings, UpdateCheckResult, UpdateStatus } from './types'

/** Invoke channels shared by the main process and preload bridge. */
import type { Space, SpaceAssignment, SpaceBatchAssignment } from './types'

import type { JournalFilter, JournalRecord, JournalEntryInput, JournalSession, JournalMemory, JournalTarget, JournalImpact, JournalQuestion, JournalPreview } from './types'

export interface IpcContract {
  'journal:listEntries': { args: [payload: JournalFilter]; result: JournalRecord[] }
  'journal:getRecord': { args: [payload: number]; result: JournalRecord }
  'journal:saveEntry': { args: [payload: JournalEntryInput]; result: JournalRecord }
  'journal:createSession': { args: [payload: void]; result: JournalSession }
  'journal:listSessions': { args: [payload: JournalFilter]; result: JournalSession[] }
  'journal:getThread': { args: [payload: JournalFilter]; result: JournalRecord[] }
  'journal:listMemories': { args: [payload: JournalFilter]; result: JournalMemory[] }
  'journal:editMemory': { args: [payload: { id: number; rev: number; body: string }]; result: void }
  'journal:impact': { args: [payload: JournalTarget]; result: JournalImpact }
  'journal:remove': { args: [payload: JournalTarget & { token: string }]; result: void }
  'journal:setAllowed': { args: [payload: { id: number; rev: number; allowed: boolean }]; result: void }
  'journal:prepare': { args: [payload: JournalQuestion]; result: JournalPreview }
  'journal:confirm': { args: [payload: string]; result: void }
  'journal:cancel': { args: [payload: string]; result: void }
  'space:list': { args: []; result: Space[] }
  'space:create': { args: [payload: { title: string }]; result: Space }
  'space:rename': { args: [payload: { id: number; title: string }]; result: Space }
  'space:remove': { args: [payload: { id: number }]; result: void }
  'space:assignMany': { args: [payload: SpaceBatchAssignment]; result: void }
  'space:assign': { args: [payload: SpaceAssignment]; result: void }
  'dialog:pickBookFiles': { args: []; result: string[] | null }
  'dialog:pickFolder': { args: []; result: string | null }
  'library:import': { args: [payload: { paths: string[]; collectionId?: number | null; spaceId?: number | null }]; result: LibraryImportResult }
  'library:list': { args: []; result: Book[] }
  'library:remove': { args: [payload: { bookId: number; deleteFile?: boolean }]; result: void }
  'library:removeMany': { args: [payload: { bookIds: number[]; deleteFile?: boolean }]; result: LibraryRemoveResult }
  'library:relink': { args: [payload: { bookId: number; newPath: string }]; result: Book }
  'library:rename': { args: [payload: { bookId: number; title: string }]; result: Book }
  'library:moveToCollection': { args: [payload: { bookIds: number[]; collectionId: number | null }]; result: void }
  'reader:open': { args: [payload: { bookId: number }]; result: ReaderOpenResult }
  'reader:saveProgress': { args: [payload: { bookId: number; progress: ReadingProgress }]; result: void }
  'collection:create': { args: [title: string, spaceId?: number | null]; result: Collection }
  'collection:list': { args: []; result: Collection[] }
  'collection:remove': { args: [payload: { id: number }]; result: void }
  'collection:rename': { args: [payload: { id: number; title: string }]; result: Collection }
  'cover:submit': { args: [payload: { bookId: number; image: ArrayBuffer; numPages: number }]; result: void }
  'settings:all': { args: []; result: Settings }
  'settings:patch': { args: [payload: Partial<Settings>]; result: Settings }
  'stats:addTime': { args: [payload: { bookId: number; day: string; deltaMs: number }]; result: void }
  'stats:summary': { args: [payload: { days: number }]; result: ReadingStatsSummary }
  'ai:translate': { args: [payload: AiTranslatePayload]; result: AiTranslateResult }
  'ai:test': { args: [payload: { provider: AiProviderConfig }]; result: AiTestResult }
  'ai:list': { args: [payload: { bookId: number }]; result: AiTranslationRecord[] }
  'ai:save': { args: [payload: AiTranslationInput]; result: AiTranslationRecord }
  'ai:remove': { args: [payload: { id: number }]; result: void }
  'updater:status': { args: []; result: UpdateStatus }
  'updater:check': { args: []; result: UpdateCheckResult }
  'updater:download': { args: []; result: void }
  'updater:install': { args: []; result: void }
  'log:write': { args: [payload: { level: 'info' | 'warn' | 'error'; message: string }]; result: void }
  'window:setFullscreen': { args: [payload: { fullscreen: boolean }]; result: void }
  'window:getFullscreen': { args: []; result: boolean }
  'window:captureRegion': { args: [payload: CaptureRegionRect]; result: Uint8Array }
  'window:resetPageScale': { args: []; result: void }
  'shell:showInFolder': { args: [payload: { path: string }]; result: void }
  'shell:openExternal': { args: [payload: { url: string }]; result: void }
}
export type IpcChannel = keyof IpcContract
export type IpcArgs<C extends IpcChannel> = IpcContract[C]['args']
export type IpcReply<C extends IpcChannel> = Result<IpcContract[C]['result']>
