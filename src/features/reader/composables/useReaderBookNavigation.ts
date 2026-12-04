import { computed, type ComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Book } from '../../../../shared/types'
import { appLocale } from '../../../shared/i18n/index'
import { compareTitles } from '../../library/services/libraryList'
import { useLibraryStore } from '../../library/stores/library'

/** Shared book context, adjacent-book navigation, and return-to-library behavior. */
export function useReaderBookNavigation(bookId: ComputedRef<number | null>) {
  const route = useRoute()
  const router = useRouter()
  const library = useLibraryStore()

  const contextBooks = computed<Book[]>(() => {
    const cid = route.query.cid
    if (typeof cid === 'string' && cid) {
      return [...library.books]
        .filter((book) => book.collectionId === Number(cid))
        .sort((a, b) => compareTitles(a.title, b.title, appLocale.value))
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
