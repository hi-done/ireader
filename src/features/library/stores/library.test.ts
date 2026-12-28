import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLibraryStore } from './library'

const listSpaces = vi.hoisted(() => vi.fn())

vi.mock('../../../shared/ipc/ipc', () => ({
  ipc: {
    library: { list: async () => [] },
    collection: { list: async () => [] },
    space: { list: listSpaces },
  },
}))

beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  listSpaces.mockResolvedValue([{ id: 1, title: '漫画', createdAt: 0 }])
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('恢复上次选中的空间', () => {
  it('切换空间后立即保存，启动时恢复存在的空间', async () => {
    useLibraryStore(createPinia()).activeSpaceId = 1

    const restored = useLibraryStore(createPinia())
    await restored.refresh()

    expect(restored.activeSpaceId).toBe(1)
  })

  it('切回全部文件后，下次启动仍选中全部文件', () => {
    const library = useLibraryStore(createPinia())
    library.activeSpaceId = 1
    library.activeSpaceId = null

    expect(useLibraryStore(createPinia()).activeSpaceId).toBeNull()
  })

  it('已删除的空间回退到全部文件并清除保存的选择', async () => {
    useLibraryStore(createPinia()).activeSpaceId = 1
    listSpaces.mockResolvedValue([])

    const restored = useLibraryStore(createPinia())
    await restored.refresh()

    expect(restored.activeSpaceId).toBeNull()
    expect(useLibraryStore(createPinia()).activeSpaceId).toBeNull()
  })
})

describe('恢复文库展示方式', () => {
  it('默认使用卡片，切换到杂志架或切回卡片后重启均保留选择', () => {
    const library = useLibraryStore(createPinia())
    expect(library.shelfMode).toBe(false)

    library.shelfMode = true
    const restored = useLibraryStore(createPinia())
    expect(restored.shelfMode).toBe(true)

    restored.shelfMode = false
    expect(useLibraryStore(createPinia()).shelfMode).toBe(false)
  })

  it('本地存储不可用时默认使用卡片，仍可切换到杂志架', () => {
    vi.stubGlobal('localStorage', undefined)
    const library = useLibraryStore(createPinia())
    expect(library.shelfMode).toBe(false)
    library.shelfMode = true
    expect(library.shelfMode).toBe(true)
  })
})
