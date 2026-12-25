import { computed, type ComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Book } from '../../../../shared/types'
import { appLocale } from '../../../shared/i18n/index'
import { compareTitles, sortBooks } from '../../library/services/libraryList'
import { useLibraryStore } from '../../library/stores/library'

/** 各阅读器共用的切书范围和返回路径。 */
export function useReaderBookNavigation(bookId: ComputedRef<number | null>) {
  const route = useRoute()
  const router = useRouter()
  const library = useLibraryStore()

  const contextBooks = computed<Book[]>(() => {
    const recent = route.query.from === 'recent'
    const cid = recent
      ? library.books.find((book) => book.id === bookId.value)?.collectionId
      : Number(route.query.cid)
    if (cid) {
      return library.books
        .filter((book) => book.collectionId === cid)
        .sort((a, b) => compareTitles(a.title, b.title, appLocale.value))
    }
    // 最近阅读栏独立于首页搜索，切书时也不应被搜索词排除。
    if (recent && library.keyword.trim()) {
      const books = library.spaceLibrary.books.filter((book) => !book.collectionId)
      return sortBooks(books, library.sortBy, library.sortOrder, appLocale.value)
    }
    return library.filteredBooks.filter((book) => !book.collectionId)
  })

  const contextIndex = computed(() =>
    bookId.value == null ? -1 : contextBooks.value.findIndex((book) => book.id === bookId.value)
  )
  const prevBookId = computed(() => {
    const index = contextIndex.value
    return index > 0 ? contextBooks.value[index - 1].id : null
  })
  const nextBookId = computed(() => {
    const index = contextIndex.value
    return index >= 0 && index < contextBooks.value.length - 1
      ? contextBooks.value[index + 1].id
      : null
  })

  function switchBook(delta: 1 | -1): void {
    const id = delta === 1 ? nextBookId.value : prevBookId.value
    if (id == null) return
    void router.push({ name: 'reader', params: { bookId: id }, query: { ...route.query } })
  }

  function goBack(): void {
    const cid = route.query.cid
    if (typeof cid === 'string' && cid) {
      void router.push({ path: '/', query: { collection: cid } })
    } else {
      void router.push('/')
    }
  }

  return { prevBookId, nextBookId, switchBook, goBack }
}
