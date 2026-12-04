import { describe, expect, it, vi } from 'vitest'
import { createBookSession } from './bookSession'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

describe('book session lifecycle', () => {
  it('将路由中的字符串书籍 ID 转为数字后打开', async () => {
    const open = vi.fn(async (_id: number) => {})
    const session = createBookSession({ resource: {}, open, close: vi.fn(), onError: vi.fn() })
    await session.open('11')
    expect(open).toHaveBeenCalledWith(11, expect.any(Function))
    session.dispose()
  })

  it('opens the next book after an earlier open fails', async () => {
    const onError = vi.fn()
    const open = vi.fn(async (id: number) => {
      if (id === 1) throw new Error('broken book')
    })
    const close = vi.fn()
    const session = createBookSession({ resource: {}, open, close, onError })
    await session.open(1)
    await session.open(2)
    expect(open.mock.calls.map(([id]) => id)).toEqual([1, 2])
    expect(onError).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    session.dispose()
  })

  it('skips superseded queued books and invalidates the in-flight result', async () => {
    const gate = deferred()
    const visited: number[] = []
    const presented: number[] = []
    const session = createBookSession({
      resource: {}, close: vi.fn(), onError: vi.fn(),
      open: async (id, isCurrent) => {
        visited.push(id)
        if (id === 1) await gate.promise
        if (isCurrent()) presented.push(id)
      },
    })
    const first = session.open(1)
    await Promise.resolve()
    const second = session.open(2)
    const third = session.open(3)
    gate.resolve()
    await Promise.all([first, second, third])
    expect(visited).toEqual([1, 3])
    expect(presented).toEqual([3])
    session.dispose()
  })

  it('cleans up a late open before a remounted reader acquires the same store', async () => {
    const resource = {}
    const gate = deferred()
    let active: number | null = null
    const presented: number[] = []
    const close = () => { active = null }
    const old = createBookSession({
      resource, close, onError: vi.fn(),
      open: async (id, isCurrent) => {
        await gate.promise
        active = id
        if (isCurrent()) presented.push(id)
      },
    })
    const pending = old.open(1)
    await Promise.resolve()
    old.dispose()
    const next = createBookSession({
      resource, close, onError: vi.fn(),
      open: async (id) => {
        expect(active).toBeNull()
        active = id
        presented.push(id)
      },
    })
    const nextOpen = next.open(2)
    gate.resolve()
    await Promise.all([pending, nextOpen])
    expect(active).toBe(2)
    expect(presented).toEqual([2])
    next.dispose()
  })

  it('ignores requests after disposal and reports no stale failure to the view', async () => {
    const gate = deferred()
    const onError = vi.fn()
    const open = vi.fn(async () => { await gate.promise; throw new Error('late failure') })
    const session = createBookSession({ resource: {}, open, close: vi.fn(), onError })
    const pending = session.open(1)
    await Promise.resolve()
    session.dispose()
    await session.open(2)
    gate.resolve()
    await pending
    expect(onError).not.toHaveBeenCalled()
    expect(open).toHaveBeenCalledOnce()
  })
})
