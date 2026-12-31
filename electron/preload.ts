import { contextBridge,ipcRenderer } from 'electron';
import type { AiProviderConfig,AiTestResult,AiTranslatePayload,AiTranslateResult,AiTranslationInput,AiTranslationRecord,Book,CaptureRegionRect,Collection,LibraryChangedPayload,LibraryImportResult,LibraryRemoveResult,ReaderOpenResult,ReadingProgress,ReadingStatsSummary,Result,Settings,UpdateCheckResult,UpdateProgress,UpdateStatus,WindowFullscreenState } from '../shared/types';

import type { SpaceAssignment, SpaceBatchAssignment } from '../shared/types'
import type { IpcArgs,IpcChannel,IpcReply } from '../shared/ipcContract';

function invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcReply<C>> {
  return ipcRenderer.invoke(channel, ...args)
}

/** 渲染进程通过 window.ireader 访问的类型安全 API，对应设计文档 §6.2/§6.3 */
const ireaderApi = {
  /** 宿主平台（darwin/win32…）：渲染层据此为无标题栏窗口做红绿灯避让 */
  platform: process.platform,
  journal: {
    listEntries: (p: IpcArgs<'journal:listEntries'>[0]) => invoke('journal:listEntries', p),
    getRecord: (p: IpcArgs<'journal:getRecord'>[0]) => invoke('journal:getRecord', p),
    saveEntry: (p: IpcArgs<'journal:saveEntry'>[0]) => invoke('journal:saveEntry', p),
    createSession: (p: IpcArgs<'journal:createSession'>[0]) => invoke('journal:createSession', p),
    listSessions: (p: IpcArgs<'journal:listSessions'>[0]) => invoke('journal:listSessions', p),
    getThread: (p: IpcArgs<'journal:getThread'>[0]) => invoke('journal:getThread', p),
    listMemories: (p: IpcArgs<'journal:listMemories'>[0]) => invoke('journal:listMemories', p),
    editMemory: (p: IpcArgs<'journal:editMemory'>[0]) => invoke('journal:editMemory', p),
    impact: (p: IpcArgs<'journal:impact'>[0]) => invoke('journal:impact', p),
    remove: (p: IpcArgs<'journal:remove'>[0]) => invoke('journal:remove', p),
    setAllowed: (p: IpcArgs<'journal:setAllowed'>[0]) => invoke('journal:setAllowed', p),
    prepare: (p: IpcArgs<'journal:prepare'>[0]) => invoke('journal:prepare', p),
    confirm: (p: IpcArgs<'journal:confirm'>[0]) => invoke('journal:confirm', p),
    cancel: (p: IpcArgs<'journal:cancel'>[0]) => invoke('journal:cancel', p),
  },
  dialog: {
    pickBookFiles: (): Promise<Result<string[] | null>> =>
      invoke('dialog:pickBookFiles'),
    pickFolder: (): Promise<Result<string | null>> => invoke('dialog:pickFolder'),
  },
  library: {
    import: (
      paths: string[],
      collectionId?: number | null,
      spaceId?: number | null
    ): Promise<Result<LibraryImportResult>> =>
      invoke('library:import', { paths, collectionId, spaceId }),
    list: (): Promise<Result<Book[]>> => invoke('library:list'),
    remove: (bookId: number, deleteFile?: boolean): Promise<Result<void>> =>
      invoke('library:remove', { bookId, deleteFile }),
    removeMany: (bookIds: number[], deleteFile?: boolean): Promise<Result<LibraryRemoveResult>> =>
      invoke('library:removeMany', { bookIds, deleteFile }),
    relink: (bookId: number, newPath: string): Promise<Result<Book>> =>
      invoke('library:relink', { bookId, newPath }),
    rename: (bookId: number, title: string): Promise<Result<Book>> =>
      invoke('library:rename', { bookId, title }),
    moveToCollection: (
      bookIds: number[],
      collectionId: number | null
    ): Promise<Result<void>> =>
      invoke('library:moveToCollection', { bookIds, collectionId }),
    onChanged: (listener: (payload: LibraryChangedPayload) => void) => {
      const handler = (_event: unknown, payload: LibraryChangedPayload) => listener(payload)
      ipcRenderer.on('library:changed', handler)
      return () => ipcRenderer.off('library:changed', handler)
    },
  },
  reader: {
    open: (bookId: number): Promise<Result<ReaderOpenResult>> =>
      invoke('reader:open', { bookId }),
    saveProgress: (bookId: number, progress: ReadingProgress): Promise<Result<void>> =>
      invoke('reader:saveProgress', { bookId, progress }),
  },
  space: {
    list: () => invoke('space:list'),
    create: (title: string) => invoke('space:create', { title }),
    rename: (id: number, title: string) => invoke('space:rename', { id, title }),
    remove: (id: number) => invoke('space:remove', { id }),
    assignMany: (assignment: SpaceBatchAssignment) => invoke('space:assignMany', assignment),
    assign: (assignment: SpaceAssignment) => invoke('space:assign', assignment),
  },
  collection: {
    create: (title: string, spaceId?: number | null): Promise<Result<Collection>> =>
      invoke('collection:create', title, spaceId),
    list: (): Promise<Result<Collection[]>> => invoke('collection:list'),
    remove: (id: number): Promise<Result<void>> => invoke('collection:remove', { id }),
    rename: (id: number, title: string): Promise<Result<Collection>> =>
      invoke('collection:rename', { id, title }),
  },
  cover: {
    submit: (bookId: number, image: ArrayBuffer, numPages: number): Promise<Result<void>> =>
      invoke('cover:submit', { bookId, image, numPages }),
  },
  settings: {
    all: (): Promise<Result<Settings>> => invoke('settings:all'),
    patch: (partial: Partial<Settings>): Promise<Result<Settings>> =>
      invoke('settings:patch', partial),
  },
  stats: {
    /** 阅读时长心跳累加（fire-and-forget 场景由调用方静默失败） */
    addTime: (bookId: number, day: string, deltaMs: number): Promise<Result<void>> =>
      invoke('stats:addTime', { bookId, day, deltaMs }),
    summary: (days: number): Promise<Result<ReadingStatsSummary>> =>
      invoke('stats:summary', { days }),
  },
  ai: {
    /** 框选翻译（唯一外发图片的入口，由用户拖框触发） */
    translate: (payload: AiTranslatePayload): Promise<Result<AiTranslateResult>> =>
      invoke('ai:translate', payload),
    /** 配置页测试连接：用尚未保存的草稿配置发一条最小请求 */
    test: (provider: AiProviderConfig): Promise<Result<AiTestResult>> =>
      invoke('ai:test', { provider }),
    list: (bookId: number): Promise<Result<AiTranslationRecord[]>> =>
      invoke('ai:list', { bookId }),
    save: (input: AiTranslationInput): Promise<Result<AiTranslationRecord>> =>
      invoke('ai:save', input),
    remove: (id: number): Promise<Result<void>> => invoke('ai:remove', { id }),
  },
  updater: {
    /** 更新器状态（纯本地，设置页进入时恢复 UI 用） */
    status: (): Promise<Result<UpdateStatus>> => invoke('updater:status'),
    /** 手动检查更新（用户点击触发，唯一网络入口之一） */
    check: (): Promise<Result<UpdateCheckResult>> => invoke('updater:check'),
    /** 触发下载；resolve 即下载完成（进度经 onProgress 事件推送） */
    download: (): Promise<Result<void>> => invoke('updater:download'),
    /** 退出并静默安装重启；调用后应用随即退出，返回值无消费方 */
    install: (): Promise<Result<void>> => invoke('updater:install'),
    /** 订阅下载进度广播（返回取消函数，仿 library.onChanged） */
    onProgress: (listener: (payload: UpdateProgress) => void) => {
      const handler = (_event: unknown, payload: UpdateProgress) => listener(payload)
      ipcRenderer.on('updater:progress', handler)
      return () => ipcRenderer.off('updater:progress', handler)
    },
  },
  log: {
    write: (level: 'info' | 'warn' | 'error', message: string): Promise<Result<void>> =>
      invoke('log:write', { level, message }),
  },
  window: {
    setFullscreen: (fullscreen: boolean): Promise<Result<void>> =>
      invoke('window:setFullscreen', { fullscreen }),
    /** 读取窗口当前全屏态（渲染层启动时同步一次） */
    getFullscreen: (): Promise<Result<boolean>> => invoke('window:getFullscreen'),
    /** 订阅窗口全屏变化（返回取消函数，仿 library.onChanged） */
    onFullscreenChanged: (listener: (payload: WindowFullscreenState) => void) => {
      const handler = (_event: unknown, payload: WindowFullscreenState) => listener(payload)
      ipcRenderer.on('window:fullscreenChanged', handler)
      return () => ipcRenderer.off('window:fullscreenChanged', handler)
    },
    /** 截取窗口内容区指定矩形（含 iframe 合成输出）；EPUB 翻页冻结帧用，纯本地能力 */
    captureRegion: (rect: CaptureRegionRect): Promise<Result<Uint8Array>> =>
      invoke('window:captureRegion', rect),
    /** 复位页面缩放并请求整幅重绘（全屏切换后清晰度兜底，幂等） */
    resetPageScale: (): Promise<Result<void>> => invoke('window:resetPageScale'),
  },
  shell: {
    showInFolder: (path: string): Promise<Result<void>> =>
      invoke('shell:showInFolder', { path }),
    /** 在系统浏览器打开链接（主进程仅放行本项目 GitHub Releases 页白名单） */
    openExternal: (url: string): Promise<Result<void>> =>
      invoke('shell:openExternal', { url }),
  },
}

contextBridge.exposeInMainWorld('ireader', ireaderApi)

export type IreaderApi = typeof ireaderApi
