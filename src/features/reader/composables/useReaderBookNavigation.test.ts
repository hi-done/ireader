import { createPinia, setActivePinia } from 'pinia'
import { computed, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { Book } from '../../../../shared/types'
import { useLibraryBookActions } from '../../library/composables/useLibraryBookActions'
import { useLibraryStore } from '../../library/stores/library'
import { useReaderBookNavigation } from './useReaderBookNavigation'

const push = vi.fn()
const route = { query: {} }
vi.mock('vue-router', () => ({
  useRouter: () => ({ push }),
  useRoute: () => route,
}))

function book(id: number, title: string, collectionId: number | null = null): Book {
  return {
    id, title, collectionId, spaceId: null, filePath: title, format: 'cbz',
    fileSize: 0, totalPages: 10, coverUrl: null, addedAt: id,
    lastOpenedAt: null, missing: false, progress: null,
  }
}

function open(books: Book[], source?: 'recent', collectionId: number | null = null) {
  setActivePinia(createPinia())
  const library = useLibraryStore()
  library.books = books
  library.keyword = 'B'
  library.sortBy = 'title'
  library.sortOrder = 'asc'
  const current = ref(2)
  const actions = useLibraryBookActions(ref(collectionId), vi.fn())
  actions.openBook(current.value, source)
  route.query = push.mock.lastCall![0].query
  return { current, ...useReaderBookNavigation(computed(() => current.value)) }
}

describe('阅读器切书范围', () => {
  it('最近阅读按合集书名切换，切书后仍返回首页', () => {
    const nav = open([book(3, 'C', 7), book(2, 'B', 7), book(1, 'A', 7), book(4, 'BB', 8)], 'recent')
    expect(nav.prevBookId.value).toBe(1)
    expect(nav.nextBookId.value).toBe(3)
    nav.switchBook(1)
    expect(push).toHaveBeenLastCalledWith({ name: 'reader', params: { bookId: 3 }, query: { from: 'recent' } })
    nav.current.value = 3
    expect(nav.prevBookId.value).toBe(2)
    expect(nav.nextBookId.value).toBeNull()
    nav.goBack()
    expect(push).toHaveBeenLastCalledWith('/')
  })

  it('最近阅读中的独立书不受搜索限制，首页书卡仍按搜索结果切换', () => {
    const books = [book(1, 'A'), book(2, 'B'), book(3, 'C'), book(4, 'BA', 7)]
    const recent = open(books, 'recent')
    expect(recent.prevBookId.value).toBe(1)
    expect(recent.nextBookId.value).toBe(3)
    const grid = open(books)
    expect(grid.prevBookId.value).toBeNull()
    expect(grid.nextBookId.value).toBeNull()
  })

  it('从合集直接打开仍返回原合集', () => {
    const nav = open([book(1, 'A', 7), book(2, 'B', 7)], undefined, 7)
    expect(nav.prevBookId.value).toBe(1)
    nav.goBack()
    expect(push).toHaveBeenLastCalledWith({ path: '/', query: { collection: '7' } })
  })
})
