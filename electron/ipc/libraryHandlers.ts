import { BrowserWindow } from 'electron'
import { collectionsRepo, toCollection } from '../db/repos/collectionsRepo'
import { getCoverUrl, removeCover, saveCover } from '../services/coverService'
import { libraryService } from '../services/libraryService'
import { spaceService } from '../services/spaceService'
import type { SpaceAssignment, SpaceBatchAssignment } from '../../shared/types'
import { handle } from './register'

import { booksRepo } from '../db/repos/booksRepo'
import { progressRepo } from '../db/repos/progressRepo'

import fs from 'node:fs'
import { type AppError, type LibraryChangedPayload, type LibraryRemoveResult, type ReadingProgress } from '../../shared/types'
import { wrap, wrapAsync } from './handlerResult'

function notifyLibraryChanged(win: BrowserWindow | null, payload: LibraryChangedPayload) {
  win?.webContents.send('library:changed', payload)
}
export function registerLibraryHandlers(getWin: () => BrowserWindow | null): void {

  const notifySpaceChanged = () => notifyLibraryChanged(getWin(), { type: 'spaceChanged' })
  handle('space:list', wrap(() => spaceService.list()))
  handle('space:create', wrap(({ title }: { title: string }) => {
    const space = spaceService.create(title)
    notifySpaceChanged()
    return space
  }))
  handle('space:rename', wrap(({ id, title }: { id: number; title: string }) => {
    const space = spaceService.rename(id, title)
    notifySpaceChanged()
    return space
  }))
  handle('space:remove', wrap(({ id }: { id: number }) => {
    spaceService.remove(id)
    notifySpaceChanged()
  }))
  handle('space:assignMany', wrap((assignment: SpaceBatchAssignment) => {
    spaceService.assignMany(assignment)
    notifySpaceChanged()
  }))
  handle('space:assign', wrap((assignment: SpaceAssignment) => {
    spaceService.assign(assignment)
    notifySpaceChanged()
  }))

  handle(
    'library:import',
    wrapAsync(async (payload: { paths: string[]; collectionId?: number | null; spaceId?: number | null }) => {
      const result = await libraryService.importPaths(payload.paths, payload.collectionId ?? null, payload.spaceId ?? null)
      if (result.added.length) {
        notifyLibraryChanged(
          getWin(),
          { type: 'added', bookIds: result.added.map((b) => b.id) }
        )
      }
      return result
    })
  )

  handle('library:list', wrap(() => libraryService.list()))

  handle('collection:create', wrap((title: string, spaceId: number | null = null) => {
    const trimmed = title.trim()
    if (!trimmed) throw { code: 'INVALID_PARAMS', message: '合集名不能为空' }
    spaceService.validateSelection(spaceId)
    const collection = toCollection(collectionsRepo.create(trimmed, Date.now(), spaceId))
    if (spaceId !== null) notifySpaceChanged()
    return collection
  }))

  handle('collection:list', wrap(() => collectionsRepo.list().map(toCollection)))

  handle(
    'collection:remove',
    wrap(({ id }: { id: number }) => {
      collectionsRepo.remove(id)
      notifySpaceChanged()
    })
  )

  handle(
    'collection:rename',
    wrap(({ id, title }: { id: number; title: string }) => {
      const trimmed = String(title ?? '').trim()
      if (!trimmed) throw { code: 'INVALID_PARAMS', message: '合集名不能为空' }
      const updated = collectionsRepo.rename(id, trimmed)
      // 合集可能已被别处解散：命中 0 行时明确报错，避免前端静默当成成功
      if (!updated) throw { code: 'INVALID_PARAMS', message: '合集不存在' }
      return toCollection(updated)
    })
  )

  handle(
    'library:moveToCollection',
    wrap(({ bookIds, collectionId }: { bookIds: number[]; collectionId: number | null }) => {
      if (libraryService.moveToCollection(bookIds, collectionId)) notifySpaceChanged()
    })
  )

  handle(
    'library:remove',
    wrap(({ bookId, deleteFile }: { bookId: number; deleteFile?: boolean }) => {
      libraryService.remove(bookId, Boolean(deleteFile))
      removeCover(bookId)
      notifyLibraryChanged(getWin(), { type: 'removed', bookIds: [bookId] })
    })
  )

  handle(
    'library:removeMany',
    wrap(({ bookIds, deleteFile }: { bookIds: number[]; deleteFile?: boolean }) => {
      // 校验与文件处置在 service，handler 只编排与广播；零变化不打扰其他视图 refresh
      const removed = libraryService.removeMany(Array.isArray(bookIds) ? bookIds : [], Boolean(deleteFile))
      if (removed.length) {
        for (const id of removed) removeCover(id)
        notifyLibraryChanged(getWin(), { type: 'removed', bookIds: removed })
      }
      return { removed } satisfies LibraryRemoveResult
    })
  )

  handle(
    'library:relink',
    wrap(({ bookId, newPath }: { bookId: number; newPath: string }) => {
      const book = libraryService.relink(bookId, newPath)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      return book
    })
  )

  handle(
    'library:rename',
    wrap(({ bookId, title }: { bookId: number; title: string }) => {
      const book = libraryService.rename(bookId, title)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      return book
    })
  )

  handle(
    'reader:open',
    wrap(({ bookId }: { bookId: number }) => {
      const book = libraryService.getById(bookId)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      if (!fs.existsSync(book.filePath)) {
        throw { code: 'FILE_NOT_FOUND', message: 'file missing on disk' } as AppError
      }
      libraryService.markOpened(bookId)
      return {
        format: book.format,
        fileUrl: `ireader://${book.format}/${bookId}`,
        numPages: book.totalPages,
        progress: book.progress,
      }
    })
  )

  handle(
    'reader:saveProgress',
    wrap(({ bookId, progress }: { bookId: number; progress: ReadingProgress }) => {
      // 单本封面为三态（true / false / null = 跟随全局），非布尔的脏值写库后无法还原语义
      const coverSinglePage = progress?.coverSinglePage
      if (
        coverSinglePage !== undefined &&
        coverSinglePage !== null &&
        typeof coverSinglePage !== 'boolean'
      ) {
        throw { code: 'INVALID_PARAMS', message: 'coverSinglePage 取值无效' } as AppError
      }
      progressRepo.upsert(bookId, progress)
    })
  )

  handle(
    'cover:submit',
    wrap(
      ({
        bookId,
        image,
        numPages,
      }: {
        bookId: number
        image: ArrayBuffer
        numPages: number
      }) => {
        const book = libraryService.getById(bookId)
        if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
        saveCover(bookId, Buffer.from(image))
        booksRepo.updateCover(bookId, getCoverUrl(bookId), numPages)
        notifyLibraryChanged(getWin(), { type: 'coverReady', bookIds: [bookId] })
      }
    )
  )
}
