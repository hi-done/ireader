// IPC 通道集中注册
// 对应设计文档 §6.2 / §6.3

import { BrowserWindow, dialog, ipcMain, screen, shell } from 'electron'
import { libraryService } from '../services/libraryService'
import { collectionsRepo, toCollection } from '../db/repos/collectionsRepo'
import { getCoverUrl, saveCover, removeCover } from '../services/coverService'
import { computeShotSize } from '../services/captureShot'
import * as logger from '../services/logger'
import { booksRepo } from '../db/repos/booksRepo'
import { progressRepo } from '../db/repos/progressRepo'
import { getBookFilesFilterName } from '../services/appLocale'
import fs from 'node:fs'
import { wrap, wrapAsync } from './handlerResult'
import { registerSystemHandlers } from './systemHandlers'
import {
  ok,
  type AppError,
  type CaptureRegionRect,
  type LibraryChangedPayload,
  type LibraryRemoveResult,
  type ReadingProgress,
} from '../../shared/types'

function notifyLibraryChanged(win: BrowserWindow | null, payload: LibraryChangedPayload) {
  win?.webContents.send('library:changed', payload)
}

export function registerIpcHandlers(getWin: () => BrowserWindow | null): void {
  registerSystemHandlers()
  ipcMain.handle('dialog:pickBookFiles', async () => {
    const win = getWin()
    if (!win) return ok(null)
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: getBookFilesFilterName(), extensions: ['pdf', 'epub', 'zip', 'cbz', 'mobi'] }],
    })
    return ok(canceled ? null : filePaths)
  })

  ipcMain.handle('dialog:pickFolder', async () => {
    const win = getWin()
    if (!win) return ok(null)
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
    })
    return ok(canceled ? null : filePaths[0] ?? null)
  })

  ipcMain.handle(
    'library:import',
    wrapAsync(async (payload: { paths: string[]; collectionId?: number | null }) => {
      const result = await libraryService.importPaths(payload.paths, payload.collectionId ?? null)
      if (result.added.length) {
        notifyLibraryChanged(
          getWin(),
          { type: 'added', bookIds: result.added.map((b) => b.id) }
        )
      }
      return result
    })
  )

  ipcMain.handle('library:list', wrap(() => libraryService.list()))

  ipcMain.handle('collection:create', wrap((title: string) => {
    const trimmed = title.trim()
    if (!trimmed) throw { code: 'INVALID_PARAMS', message: '合集名不能为空' }
    return toCollection(collectionsRepo.create(trimmed, Date.now()))
  }))

  ipcMain.handle('collection:list', wrap(() => collectionsRepo.list().map(toCollection)))

  ipcMain.handle(
    'collection:remove',
    wrap(({ id }: { id: number }) => {
      collectionsRepo.remove(id) // 成员书事务内移回未分组
    })
  )

  ipcMain.handle(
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

  ipcMain.handle(
    'library:moveToCollection',
    wrap(({ bookIds, collectionId }: { bookIds: number[]; collectionId: number | null }) => {
      libraryService.moveToCollection(bookIds, collectionId)
    })
  )

  ipcMain.handle(
    'library:remove',
    wrap(({ bookId, deleteFile }: { bookId: number; deleteFile?: boolean }) => {
      libraryService.remove(bookId, Boolean(deleteFile))
      removeCover(bookId)
      notifyLibraryChanged(getWin(), { type: 'removed', bookIds: [bookId] })
    })
  )

  ipcMain.handle(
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

  ipcMain.handle(
    'library:relink',
    wrap(({ bookId, newPath }: { bookId: number; newPath: string }) => {
      const book = libraryService.relink(bookId, newPath)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      return book
    })
  )

  ipcMain.handle(
    'library:rename',
    wrap(({ bookId, title }: { bookId: number; title: string }) => {
      const book = libraryService.rename(bookId, title)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      return book
    })
  )

  ipcMain.handle(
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

  ipcMain.handle(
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

  ipcMain.handle(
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

  ipcMain.handle(
    'log:write',
    wrap(({ level, message }: { level: 'info' | 'warn' | 'error'; message: string }) => {
      // 渲染层日志：限长防刷屏
      const truncated = message.length > 2000 ? `${message.slice(0, 2000)}…` : message
      if (level === 'error') logger.error(`[renderer] ${truncated}`)
      else if (level === 'warn') logger.warn(`[renderer] ${truncated}`)
      else logger.info(`[renderer] ${truncated}`)
    })
  )

  ipcMain.handle(
    'window:setFullscreen',
    wrap(({ fullscreen }: { fullscreen: boolean }) => {
      const win = getWin()
      if (!win) return
      win.setFullScreen(fullscreen)
      // 回显请求值：部分平台不保证派发 enter/leave-full-screen，渲染层收不到回传就会
      // 停在旧值（表现为 F 键退不出全屏、Esc 被误判成「返回文库」）。事件回传随后幂等校正。
      if (!win.webContents.isDestroyed()) {
        win.webContents.send('window:fullscreenChanged', { fullscreen })
      }
      logger.info(`[window] setFullscreen ${fullscreen} → isFullScreen=${win.isFullScreen()}`)
    })
  )

  // 全屏状态查询：渲染层启动时同步一次（窗口不存在按非全屏处理，不抛错）
  ipcMain.handle(
    'window:getFullscreen',
    wrap(() => getWin()?.isFullScreen() ?? false)
  )

  // 页面缩放复位（清晰度兜底）：全屏切换后浏览器可能残留视觉缩放与旧尺寸栅格，
  // 表现为整页内容被缩放后发虚。三步均为幂等操作，失败不影响阅读。
  ipcMain.handle(
    'window:resetPageScale',
    wrap(() => {
      const win = getWin()
      if (!win || win.webContents.isDestroyed()) return
      const contents = win.webContents
      contents.setZoomFactor(1)
      void contents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)
      contents.invalidate() // 请求整幅重绘：丢弃按旧尺寸栅格化的中间结果
      logger.info(`[window] resetPageScale zoom=${contents.getZoomFactor()}`)
    })
  )

  ipcMain.handle(
    'window:captureRegion',
    wrapAsync(async (rect: CaptureRegionRect) => {
      const win = getWin()
      if (!win || win.webContents.isDestroyed()) {
        throw { code: 'UNKNOWN', message: '窗口不可用，无法截图' }
      }
      if (!rect || [rect.x, rect.y, rect.width, rect.height].some((n) => !Number.isFinite(n))) {
        throw { code: 'INVALID_PARAMS', message: '截图区域参数无效' }
      }
      // capturePage 捕获合成输出（含 iframe 内容），rect 为 DIP 像素相对内容区左上角，
      // 与渲染层 getBoundingClientRect 同坐标系；越界会返回空图，先钳制到内容区
      const [cw, ch] = win.getContentSize()
      const x = Math.max(0, Math.min(Math.round(rect.x), cw - 1))
      const y = Math.max(0, Math.min(Math.round(rect.y), ch - 1))
      const width = Math.max(1, Math.min(Math.round(rect.width), cw - x))
      const height = Math.max(1, Math.min(Math.round(rect.height), ch - y))
      const image = await win.webContents.capturePage({ x, y, width, height })
      if (image.isEmpty()) {
        throw { code: 'UNKNOWN', message: '截图失败：未取到画面' }
      }
      // 大面积截图（全屏/高 DPI 窗口）先降采样再编码：PNG 编码 + IPC 传输 + 渲染层解码
      // 是 EPUB 全屏翻页动画超出启动预算的主因；快照在卷曲中会被归一化拉伸回目标尺寸
      // DPR 取显示器实际缩放因子而非 NativeImage.getScaleFactors()：
      // capturePage 返回的 NativeImage 不可假定携带与屏幕一致的缩放标记，用它换算会低估物理像素面积
      const size = image.getSize()
      const dpr = screen.getDisplayMatching(win.getBounds()).scaleFactor || 1
      const target = computeShotSize(size.width, size.height, dpr)
      const shot = target
        ? image.resize({ width: target.width, height: target.height, quality: 'best' })
        : image
      // 极端内存紧张时 resize 可能返回空图：回退原图，不阻断翻页
      return (shot.isEmpty() ? image : shot).toPNG()
    })
  )

  ipcMain.handle(
    'shell:showInFolder',
    wrap(({ path }: { path: string }) => {
      shell.showItemInFolder(path)
    })
  )

  ipcMain.handle(
    'shell:openExternal',
    wrap(({ url }: { url: string }) => {
      // 白名单：只放行本项目 GitHub Releases 页，防渲染层被注入后借通道打开任意 URL
      if (!url.startsWith('https://github.com/hi-done/ireader/releases')) {
        throw { code: 'INVALID_PARAMS', message: '不允许打开该链接' }
      }
      shell.openExternal(url)
    })
  )
}
