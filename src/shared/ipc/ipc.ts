// 渲染进程侧对 window.ireader 的类型安全封装：统一解包 Result<T>，失败时抛出 AppError
// 对应设计文档 §6.1

// 渲染进程侧对 window.ireader 的类型安全封装：统一解包 Result<T>，失败时抛出 AppError
// 对应设计文档 §6.1
// 渲染进程侧对 window.ireader 的类型安全封装：统一解包 Result<T>，失败时抛出 AppError
// 对应设计文档 §6.1
// 渲染进程侧对 window.ireader 的类型安全封装：统一解包 Result<T>，失败时抛出 AppError
// 对应设计文档 §6.1
import type { AiProviderConfig,AiTranslatePayload,AiTranslationInput,AppError,CaptureRegionRect,ReadingProgress,Result,Settings } from '../../../shared/types';

import type { SpaceAssignment, SpaceBatchAssignment } from '../../../shared/types'

export class IpcError extends Error {
  code: AppError['code']
  constructor(error: AppError) {
    super(error.message)
    this.code = error.code
  }
}

async function unwrap<T>(promise: Promise<Result<T>>): Promise<T> {
  const result = await promise
  if (result.ok) return result.data
  throw new IpcError(result.error)
}

function api() {
  return window.ireader
}

export const ipc = {
  journal: {
    listEntries: (p: Parameters<typeof window.ireader.journal.listEntries>[0]) => unwrap(api().journal.listEntries(p)),
    getRecord: (p: Parameters<typeof window.ireader.journal.getRecord>[0]) => unwrap(api().journal.getRecord(p)),
    saveEntry: (p: Parameters<typeof window.ireader.journal.saveEntry>[0]) => unwrap(api().journal.saveEntry(p)),
    createSession: (p: Parameters<typeof window.ireader.journal.createSession>[0]) => unwrap(api().journal.createSession(p)),
    listSessions: (p: Parameters<typeof window.ireader.journal.listSessions>[0]) => unwrap(api().journal.listSessions(p)),
    getThread: (p: Parameters<typeof window.ireader.journal.getThread>[0]) => unwrap(api().journal.getThread(p)),
    listMemories: (p: Parameters<typeof window.ireader.journal.listMemories>[0]) => unwrap(api().journal.listMemories(p)),
    editMemory: (p: Parameters<typeof window.ireader.journal.editMemory>[0]) => unwrap(api().journal.editMemory(p)),
    impact: (p: Parameters<typeof window.ireader.journal.impact>[0]) => unwrap(api().journal.impact(p)),
    remove: (p: Parameters<typeof window.ireader.journal.remove>[0]) => unwrap(api().journal.remove(p)),
    setAllowed: (p: Parameters<typeof window.ireader.journal.setAllowed>[0]) => unwrap(api().journal.setAllowed(p)),
    prepare: (p: Parameters<typeof window.ireader.journal.prepare>[0]) => unwrap(api().journal.prepare(p)),
    confirm: (p: Parameters<typeof window.ireader.journal.confirm>[0]) => unwrap(api().journal.confirm(p)),
    cancel: (p: Parameters<typeof window.ireader.journal.cancel>[0]) => unwrap(api().journal.cancel(p)),
  },
  dialog: {
    pickBookFiles: () => unwrap(api().dialog.pickBookFiles()),
    pickFolder: () => unwrap(api().dialog.pickFolder()),
  },
  library: {
    import: (paths: string[], collectionId?: number | null, spaceId?: number | null) =>
      unwrap(api().library.import(paths, collectionId, spaceId)),
    list: () => unwrap(api().library.list()),
    remove: (bookId: number, deleteFile?: boolean) =>
      unwrap(api().library.remove(bookId, deleteFile)),
    removeMany: (bookIds: number[], deleteFile?: boolean) =>
      unwrap(api().library.removeMany(bookIds, deleteFile)),
    relink: (bookId: number, newPath: string) => unwrap(api().library.relink(bookId, newPath)),
    rename: (bookId: number, title: string) => unwrap(api().library.rename(bookId, title)),
    moveToCollection: (bookIds: number[], collectionId: number | null) =>
      unwrap(api().library.moveToCollection(bookIds, collectionId)),
    onChanged: (listener: Parameters<typeof window.ireader.library.onChanged>[0]) =>
      api().library.onChanged(listener),
  },
  reader: {
    open: (bookId: number) => unwrap(api().reader.open(bookId)),
    saveProgress: (bookId: number, progress: ReadingProgress) =>
      unwrap(api().reader.saveProgress(bookId, progress)),
  },
  cover: {
    submit: (bookId: number, image: ArrayBuffer, numPages: number) =>
      unwrap(api().cover.submit(bookId, image, numPages)),
  },
  space: {
    list: () => unwrap(api().space.list()),
    create: (title: string) => unwrap(api().space.create(title)),
    rename: (id: number, title: string) => unwrap(api().space.rename(id, title)),
    remove: (id: number) => unwrap(api().space.remove(id)),
    assignMany: (assignment: SpaceBatchAssignment) => unwrap(api().space.assignMany(assignment)),
    assign: (assignment: SpaceAssignment) => unwrap(api().space.assign(assignment)),
  },
  collection: {
    create: (title: string, spaceId?: number | null) => unwrap(api().collection.create(title, spaceId)),
    list: () => unwrap(api().collection.list()),
    remove: (id: number) => unwrap(api().collection.remove(id)),
    rename: (id: number, title: string) => unwrap(api().collection.rename(id, title)),
  },
  settings: {
    all: () => unwrap(api().settings.all()),
    patch: (partial: Partial<Settings>) => unwrap(api().settings.patch(partial)),
  },
  stats: {
    addTime: (bookId: number, day: string, deltaMs: number) =>
      unwrap(api().stats.addTime(bookId, day, deltaMs)),
    summary: (days: number) => unwrap(api().stats.summary(days)),
  },
  ai: {
    translate: (payload: AiTranslatePayload) => unwrap(api().ai.translate(payload)),
    test: (provider: AiProviderConfig) => unwrap(api().ai.test(provider)),
    list: (bookId: number) => unwrap(api().ai.list(bookId)),
    save: (input: AiTranslationInput) => unwrap(api().ai.save(input)),
    remove: (id: number) => unwrap(api().ai.remove(id)),
  },
  updater: {
    status: () => unwrap(api().updater.status()),
    check: () => unwrap(api().updater.check()),
    download: () => unwrap(api().updater.download()),
    // 安装即退出应用：fire-and-forget，失败仅记日志（返回值无消费方）
    install: (): void => {
      api().updater.install().catch(() => undefined)
    },
    onProgress: (listener: Parameters<typeof window.ireader.updater.onProgress>[0]) =>
      api().updater.onProgress(listener),
  },
  log: {
    // 日志写入 fire-and-forget：失败静默（日志通道自身不能抛错影响业务流）
    write: (level: 'info' | 'warn' | 'error', message: string): void => {
      api().log.write(level, message).catch(() => undefined)
    },
  },
  window: {
    setFullscreen: (fullscreen: boolean) => unwrap(api().window.setFullscreen(fullscreen)),
    getFullscreen: () => unwrap(api().window.getFullscreen()),
    onFullscreenChanged: (listener: Parameters<typeof window.ireader.window.onFullscreenChanged>[0]) =>
      api().window.onFullscreenChanged(listener),
    captureRegion: (rect: CaptureRegionRect) => unwrap(api().window.captureRegion(rect)),
    // 清晰度兜底：全屏切换后复位页面缩放 + 请求整幅重绘（失败静默，不阻断阅读）
    resetPageScale: () => unwrap(api().window.resetPageScale()),
  },
  shell: {
    showInFolder: (path: string) => unwrap(api().shell.showInFolder(path)),
    openExternal: (url: string) => unwrap(api().shell.openExternal(url)),
  },
}
