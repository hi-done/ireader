import { defineStore } from 'pinia';
import { computed,ref,watch } from 'vue';
import type { Book,Collection,SortBy,SortOrder,Space,SpaceBatchAssignment } from '../../../../shared/types';
import { appLocale } from '../../../shared/i18n/index';
import { ipc } from '../../../shared/ipc/ipc';
import { filterCollectionsByKeyword,filterLibraryBySpace,sortBooks,sortCollections } from '../services/libraryList';

const SORT_PREF_KEY = 'ireader.sort'
const VIEW_MODE_KEY = 'ireader.libraryViewMode'
const ACTIVE_SPACE_KEY = 'ireader.activeSpaceId'
const SORT_BY_VALUES: SortBy[] = ['lastOpenedAt', 'addedAt', 'title']

/** 从 localStorage 恢复上次排序设置（损坏/缺失时回退默认） */
function loadSortPref(): { sortBy: SortBy; sortOrder: SortOrder } {
  try {
    const raw = localStorage.getItem(SORT_PREF_KEY)
    if (raw) {
      const p = JSON.parse(raw) as { sortBy?: SortBy; sortOrder?: SortOrder }
      return {
        sortBy: SORT_BY_VALUES.includes(p.sortBy as SortBy)
          ? (p.sortBy as SortBy)
          : 'lastOpenedAt',
        sortOrder: p.sortOrder === 'asc' ? 'asc' : 'desc',
      }
    }
  } catch {
    // 解析失败回退默认
  }
  return { sortBy: 'lastOpenedAt', sortOrder: 'desc' }
}

function loadShelfMode(): boolean {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === 'shelf'
  } catch {
    return false
  }
}

/** 恢复上次使用的空间，实际是否存在由首次文库刷新校验。 */
function loadActiveSpaceId(): number | null {
  try {
    const id = Number(localStorage.getItem(ACTIVE_SPACE_KEY))
    return Number.isSafeInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

export const useLibraryStore = defineStore('library', () => {
  const books = ref<Book[]>([])
  const collections = ref<Collection[]>([])
  const spaces = ref<Space[]>([])
  const activeSpaceId = ref<number | null>(loadActiveSpaceId())
  const shelfMode = ref(loadShelfMode())
  const keyword = ref('')
  let refreshSequence = 0
  let pendingForeground = 0
  const sortPref = loadSortPref()
  const sortBy = ref<SortBy>(sortPref.sortBy)
  const sortOrder = ref<SortOrder>(sortPref.sortOrder)
  const loading = ref(false)
  let unsubscribe: (() => void) | null = null

  // 切换后立即保存，避免选中空间后马上关闭窗口时丢失偏好。
  watch(activeSpaceId, (id) => {
    try {
      if (id === null) localStorage.removeItem(ACTIVE_SPACE_KEY)
      else localStorage.setItem(ACTIVE_SPACE_KEY, String(id))
    } catch {
      // 保存失败时，本次会话仍可切换空间。
    }
  }, { flush: 'sync' })

  watch(shelfMode, (shelf) => {
    try {
      localStorage.setItem(VIEW_MODE_KEY, shelf ? 'shelf' : 'cards')
    } catch {
      // 本地存储不可用时，仍允许在本次会话中切换视图。
    }
  }, { flush: 'sync' })

  // 排序设置变化时持久化，下次启动恢复（v-model 直改 store ref 也走这里）
  watch([sortBy, sortOrder], () => {
    try {
      localStorage.setItem(
        SORT_PREF_KEY,
        JSON.stringify({ sortBy: sortBy.value, sortOrder: sortOrder.value })
      )
    } catch {
      // 写入失败不影响功能
    }
  })

  const spaceLibrary = computed(() => filterLibraryBySpace(books.value, collections.value, activeSpaceId.value))

  const filteredBooks = computed(() => {
    const kw = keyword.value.trim().toLowerCase()
    const source = spaceLibrary.value.books
    const list = kw ? source.filter((b) => b.title.toLowerCase().includes(kw)) : source
    // 传界面语言：切语言时 computed 自动重排为对应 collation
    return sortBooks(list, sortBy.value, sortOrder.value, appLocale.value)
  })

  /** 主页合集卡：关键字命中合集名或集内书名时保留，并按当前排序偏好排列 */
  const sortedCollections = computed(() =>
    sortCollections(
      filterCollectionsByKeyword(spaceLibrary.value.collections, spaceLibrary.value.books, keyword.value),
      spaceLibrary.value.books,
      sortBy.value,
      sortOrder.value,
      appLocale.value
    )
  )

  /** silent=true 时不触发整页 loading（用于后台事件驱动的刷新） */
  async function refresh(options: { silent?: boolean } = {}) {
    const sequence = ++refreshSequence
    if (!options.silent) {
      pendingForeground++
      loading.value = true
    }
    try {
      const [nextBooks, nextCollections, nextSpaces] = await Promise.all([
        ipc.library.list(), ipc.collection.list(), ipc.space.list(),
      ])
      if (sequence !== refreshSequence) return
      books.value = nextBooks
      collections.value = nextCollections
      spaces.value = nextSpaces
      if (activeSpaceId.value !== null && !nextSpaces.some((space) => space.id === activeSpaceId.value)) {
        activeSpaceId.value = null
      }
    } finally {
      if (!options.silent) loading.value = --pendingForeground > 0
    }
  }

  // —— 合集 ——
  async function createCollection(title: string, spaceId: number | null = activeSpaceId.value): Promise<Collection> {
    const created = await ipc.collection.create(title, spaceId)
    await refresh({ silent: true })
    return created
  }

  async function createSpace(title: string) {
    await ipc.space.create(title)
    await refresh({ silent: true })
  }

  async function renameSpace(id: number, title: string) {
    await ipc.space.rename(id, title)
    await refresh({ silent: true })
  }

  async function removeSpace(id: number) {
    await ipc.space.remove(id)
    await refresh({ silent: true })
  }

  async function assignSpaces(assignment: SpaceBatchAssignment) {
    await ipc.space.assignMany(assignment)
    await refresh({ silent: true })
  }

  /** 重命名合集：只 patch 命中的标题，保留对象既有字段（collection:list 返回 DB 行，整条替换会丢结构） */
  async function renameCollection(id: number, title: string) {
    const updated = await ipc.collection.rename(id, title)
    collections.value = collections.value.map((c) =>
      c.id === id ? { ...c, title: updated.title } : c
    )
  }

  /** 解散合集：成员书移回未分组，本地同步更新书的归属 */
  async function dissolveCollection(id: number) {
    await ipc.collection.remove(id)
    await refresh({ silent: true })
  }

  /** 移动书至合集（collectionId = null 移回未分组），本地同步 */
  async function moveToCollection(bookIds: number[], collectionId: number | null) {
    await ipc.library.moveToCollection(bookIds, collectionId)
    await refresh({ silent: true })
  }

  async function importPaths(paths: string[], collectionId?: number | null, spaceId?: number | null) {
    const result = await ipc.library.import(paths, collectionId, spaceId)
    await refresh()
    return result
  }

  async function remove(bookId: number, deleteFile = false) {
    await ipc.library.remove(bookId, deleteFile)
    books.value = books.value.filter((b) => b.id !== bookId)
  }

  /**
   * 批量移除：本地只做集合过滤；library:changed 仍会驱动其他视图 silent refresh。
   * @returns 实际移除的书 id（部分书可能已被别处删除）
   */
  async function removeMany(bookIds: number[], deleteFile = false): Promise<number[]> {
    const { removed } = await ipc.library.removeMany(bookIds, deleteFile)
    const idSet = new Set(removed)
    books.value = books.value.filter((b) => !idSet.has(b.id))
    return removed
  }

  async function rename(bookId: number, title: string) {
    const updated = await ipc.library.rename(bookId, title)
    const idx = books.value.findIndex((b) => b.id === bookId)
    if (idx !== -1) books.value[idx] = updated
  }

  async function relink(bookId: number, newPath: string) {
    const updated = await ipc.library.relink(bookId, newPath)
    const idx = books.value.findIndex((b) => b.id === bookId)
    if (idx !== -1) books.value[idx] = updated
  }

  function subscribeChanges() {
    if (unsubscribe) return
    unsubscribe = ipc.library.onChanged(() => {
      void refresh({ silent: true }).catch(() => undefined)
    })
  }

  function unsubscribeChanges() {
    unsubscribe?.()
    unsubscribe = null
  }

  return {
    books,
    collections,
    spaces,
    activeSpaceId,
    spaceLibrary,
    createSpace,
    renameSpace,
    removeSpace,
    assignSpaces,
    shelfMode,
    keyword,
    sortBy,
    sortOrder,
    loading,
    filteredBooks,
    sortedCollections,
    refresh,
    importPaths,
    remove,
    removeMany,
    rename,
    relink,
    createCollection,
    renameCollection,
    dissolveCollection,
    moveToCollection,
    subscribeChanges,
    unsubscribeChanges,
  }
})
