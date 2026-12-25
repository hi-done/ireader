import { ref } from 'vue'
import { useRouter } from 'vue-router'
import type { Book } from '../../../../shared/types'
import { ipc, IpcError } from '../../../shared/ipc/ipc'
import { enqueueCovers, removeFromQueue } from '../services/coverQueue'
import { useLibraryStore } from '../stores/library'

import { localizeError } from '../../../shared/i18n/errors'
import { t, tp } from '../../../shared/i18n/index'

import { type Ref } from 'vue'
export function useLibraryBookActions(activeCollectionId: Ref<number | null>, showToast: (message: string) => void) {
  const library = useLibraryStore()
  const router = useRouter()

  // —— 导入（主页导入到未分组；合集视图内导入直接归属当前合集） ——
  async function onImportFiles() {
    const collectionId = activeCollectionId.value
    const spaceId = collectionId === null ? library.activeSpaceId : null
    const paths = await ipc.dialog.pickBookFiles()
    if (paths?.length) await importAndReport(paths, collectionId, spaceId)
  }

  async function onImportFolder() {
    const collectionId = activeCollectionId.value
    const spaceId = collectionId === null ? library.activeSpaceId : null
    const dir = await ipc.dialog.pickFolder()
    if (dir) await importAndReport([dir], collectionId, spaceId)
  }

  async function importAndReport(paths: string[], collectionId: number | null, spaceId: number | null) {
    const result = await library.importPaths(paths, collectionId, spaceId).catch((error: unknown) => {
      showToast(error instanceof IpcError ? localizeError(error) : t('error.UNKNOWN'))
      return null
    })
    if (!result) return
    enqueueCovers(result.added)
    if (result.targetUnavailable) {
      showToast(t('space.importInterrupted', { count: result.added.length }))
      return
    }
    const target = collectionId !== null ? library.collections.find((c) => c.id === collectionId) : null
    const count = result.added.length
    // 四组合：是否指定合集 × 是否有跳过
    if (target) {
      showToast(
        result.skipped
          ? tp('library.toast.importedToSkipped', count, { title: target.title, skipped: result.skipped })
          : tp('library.toast.importedTo', count, { title: target.title })
      )
      return
    }
    showToast(
      result.skipped
        ? tp('library.toast.importedSkipped', count, { skipped: result.skipped })
        : tp('library.toast.imported', count)
    )
  }

  // —— 打开（缺失拦截）——
  function openBook(bookId: number, source?: 'recent') {
    const book = library.books.find((b) => b.id === bookId)
    if (book?.missing) {
      missingBook.value = book
      return
    }
    // 最近阅读可以打开合集内的书，但返回时仍应回到首页。
    const query: Record<string, string> = {}
    if (source === 'recent') query.from = 'recent'
    else if (activeCollectionId.value != null) query.cid = String(activeCollectionId.value)
    router.push({
      path: `/reader/${bookId}`,
      query,
    })
  }

  // —— 移除（二次确认，§6.2 deleteFile 需前端确认）——
  const pendingRemoveBook = ref<Book | null>(null)

  function askRemove(bookId: number) {
    pendingRemoveBook.value = library.books.find((b) => b.id === bookId) ?? null
  }

  async function confirmRemove(deleteFile: boolean) {
    const book = pendingRemoveBook.value
    pendingRemoveBook.value = null
    if (!book) return
    removeFromQueue(book.id)
    await library.remove(book.id, deleteFile)
    showToast(t(deleteFile ? 'library.toast.removedWithFile' : 'library.toast.removed', { title: book.title }))
  }

  // —— 缺失重定位（§8.2：重新定位/移除/取消）——
  const missingBook = ref<Book | null>(null)

  async function relinkMissing() {
    const book = missingBook.value
    missingBook.value = null
    if (!book) return
    const paths = await ipc.dialog.pickBookFiles()
    if (!paths?.length) return
    await library.relink(book.id, paths[0])
    showToast(t('library.toast.relinked', { title: book.title }))
  }

  async function removeMissing() {
    const book = missingBook.value
    missingBook.value = null
    if (!book) return
    removeFromQueue(book.id)
    await library.remove(book.id)
    showToast(t('library.toast.removed', { title: book.title }))
  }

  // —— 重命名 ——
  const renamingBook = ref<Book | null>(null)

  function askRename(bookId: number) {
    renamingBook.value = library.books.find((b) => b.id === bookId) ?? null
  }

  async function confirmRename(title: string) {
    const book = renamingBook.value
    renamingBook.value = null
    if (!book) return
    await library.rename(book.id, title)
    showToast(t('library.toast.renamed', { title }))
  }

  return { onImportFiles, onImportFolder, importAndReport, openBook, pendingRemoveBook, askRemove, confirmRemove, missingBook, relinkMissing, removeMissing, renamingBook, askRename, confirmRename }
}
