export interface BookSessionOptions {
  resource: object
  open: (bookId: number, isCurrent: () => boolean) => Promise<void>
  close: () => void
  onError: (error: unknown) => void
}

// Reopened views sharing a Pinia store must wait for the old view's pending open and cleanup.
const queues = new WeakMap<object, Promise<void>>()

export function createBookSession(options: BookSessionOptions) {
  let generation = 0
  let disposed = false

  function enqueue(job: () => Promise<void> | void): Promise<void> {
    const result = (queues.get(options.resource) ?? Promise.resolve()).then(job)
    queues.set(options.resource, result.catch(() => undefined))
    return result
  }

  function open(rawBookId: number | string): Promise<void> {
    // 路由与组件入口都可能传来字符串，统一转换后再校验和入队。
    const bookId = Number(rawBookId)
    if (disposed || !Number.isFinite(bookId)) return Promise.resolve()
    const token = ++generation
    const isCurrent = () => !disposed && token === generation
    return enqueue(async () => {
      if (!isCurrent()) return
      try {
        await options.open(bookId, isCurrent)
      } catch (error) {
        options.close()
        if (isCurrent()) options.onError(error)
      }
    })
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    generation++
    // Close currently available resources now; close again after an in-flight open has settled.
    options.close()
    void enqueue(() => options.close()).catch(() => undefined)
  }

  return { open, dispose }
}
