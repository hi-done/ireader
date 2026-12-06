import { ref } from 'vue'
import { useRouter } from 'vue-router'
import type { Book, Collection } from '../../../../shared/types'
import { IpcError } from '../../../shared/ipc/ipc'
import { useLibraryStore } from '../stores/library'

import { localizeError } from '../../../shared/i18n/errors'
import { t, tp } from '../../../shared/i18n/index'

import { onScopeDispose, type ComputedRef, type Ref } from 'vue'
export function useCollectionActions(activeCollectionId: Ref<number | null>, activeCollection: ComputedRef<Collection | null>, sideCursor: Ref<number | null>, showToast: (message: string) => void) {
  const library = useLibraryStore()
  const router = useRouter()

  // —— 从主页多选添加到当前合集 ——
  const addFromHome = ref(false)

  async function confirmAddFromHome(bookIds: number[]) {
    addFromHome.value = false
    const collection = activeCollection.value
    if (!collection || !bookIds.length) return
    await library.moveToCollection(bookIds, collection.id)
    showToast(tp('library.toast.addedToCollection', bookIds.length, { title: collection.title }))
  }

  function booksInCollection(collectionId: number): Book[] {
    return library.books.filter((b) => b.collectionId === collectionId)
  }

  function openCollection(collectionId: number) {
    activeCollectionId.value = collectionId
    cancelDissolve()
    sideCursor.value = null // 回到「最近阅读」焦点
    router.push({ query: { collection: String(collectionId) } })
  }

  function backHome() {
    activeCollectionId.value = null
    cancelDissolve()
    router.push({ query: {} })
  }

  // —— 新建合集 ——
  const creatingCollection = ref(false)

  async function confirmCreateCollection(title: string) {
    creatingCollection.value = false
    await library.createCollection(title)
    showToast(t('library.toast.collectionCreated', { title }))
  }

  // —— 重命名合集（只改名称，成员与封面不受影响） ——
  const renamingCollection = ref<Collection | null>(null)

  function askRenameCollection() {
    renamingCollection.value = activeCollection.value
  }

  async function confirmRenameCollection(title: string) {
    const collection = renamingCollection.value
    renamingCollection.value = null
    if (!collection) return
    try {
      await library.renameCollection(collection.id, title)
      showToast(t('library.toast.collectionRenamed', { title }))
    } catch (e) {
      // 极端场景：对话框打开期间合集已在别处被解散，主进程回 INVALID_PARAMS
      showToast(e instanceof IpcError ? localizeError(e) : t('error.UNKNOWN'))
    }
  }

  // —— 移入合集 ——
  const movingBook = ref<Book | null>(null)

  function askMove(bookId: number) {
    movingBook.value = library.books.find((b) => b.id === bookId) ?? null
  }

  async function confirmMove(collectionId: number | null) {
    const book = movingBook.value
    movingBook.value = null
    if (!book) return
    await library.moveToCollection([book.id], collectionId)
    if (collectionId === null) {
      showToast(t('library.toast.movedToUngrouped', { title: book.title }))
      return
    }
    const target = library.collections.find((c) => c.id === collectionId)
    showToast(t('library.toast.movedToCollection', { title: book.title, collection: target?.title ?? '' }))
  }

  /** 对话框内“新建并移入”：先建合集再移动，一步完成 */
  async function confirmCreateAndMove(title: string) {
    const book = movingBook.value
    movingBook.value = null
    if (!book) return
    const created = await library.createCollection(title, book.collectionId === null
      ? book.spaceId
      : library.collections.find((collection) => collection.id === book.collectionId)?.spaceId ?? null)
    await library.moveToCollection([book.id], created.id)
    showToast(t('library.toast.createdAndMoved', { title, book: book.title }))
  }

  // —— 合集视图内移出（轻操作，不弹确认） ——
  async function removeFromCollection(bookId: number) {
    const book = library.books.find((b) => b.id === bookId)
    if (!book) return
    await library.moveToCollection([bookId], null)
    showToast(t('library.toast.movedToUngrouped', { title: book.title }))
  }

  // —— 解散合集（成员回未分组；二次点击确认防误触） ——
  const dissolveArmed = ref(false)

  let dissolveTimer: ReturnType<typeof setTimeout> | null = null

  function cancelDissolve() {
    dissolveArmed.value = false
    if (dissolveTimer) clearTimeout(dissolveTimer)
    dissolveTimer = null
  }
  function askDissolve() {
    if (!dissolveArmed.value) {
      dissolveArmed.value = true
      dissolveTimer = setTimeout(cancelDissolve, 3000)
      return
    }
    const collection = activeCollection.value
    const id = activeCollectionId.value
    cancelDissolve()
    activeCollectionId.value = null
    router.push({ query: {} })
    if (collection && id !== null) {
      void library.dissolveCollection(id)
      showToast(t('library.toast.dissolved', { title: collection.title }))
    }
  }
  onScopeDispose(cancelDissolve)
  return { addFromHome, confirmAddFromHome, booksInCollection, openCollection, backHome, creatingCollection, confirmCreateCollection, renamingCollection, askRenameCollection, confirmRenameCollection, movingBook, askMove, confirmMove, confirmCreateAndMove, removeFromCollection, dissolveArmed, askDissolve, cancelDissolve }
}
