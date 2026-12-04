import { Contents as EpubContents, Rendition as EpubRendition } from 'epubjs'

import { pushCoverDiag } from './diagnostics'
import type { EpubManagerLike } from './types'

/**
 * 给 epub.js 的渲染队列打韧性补丁。
 * epub.js 0.3 的 Queue.run 中 `this.dequeue().then(...)` 没有失败回调：
 * 任一渲染任务 reject 后队列永久停摆，翻页/跳页/滑块全部静默失效。
 * 在实例级包装 dequeue：任务失败记日志并继续，避免死锁。
 */
export function hardenRenditionQueue(rendition: EpubRendition): void {
  const q = (rendition as unknown as { q?: { dequeue: () => Promise<unknown> } }).q
  if (!q || typeof q.dequeue !== 'function') return
  const origDequeue = q.dequeue.bind(q)
  q.dequeue = () =>
    origDequeue().catch((e) => {
      console.error('[epub] 渲染任务失败（已跳过，避免队列停摆）', e)
      return undefined
    })
}

/**
 * 等待当前视图稳定：视口内全部 <img> 加载/失败 + 双 rAF；超时兜底不阻断。
 * 注意：epubjs 类型声明把 getContents() 标成单个 Contents（运行时实际是数组），用 Array.isArray 兼容收窄。
 * @param rendition 当前渲染实例
 * @param timeoutMs 图片等待上限（毫秒），超时后仅等双 rAF
 */
export async function waitViewsSettled(rendition: EpubRendition, timeoutMs = 800): Promise<void> {
  const raw = rendition.getContents() as unknown as EpubContents | EpubContents[] | null
  const contentsList = raw == null ? [] : Array.isArray(raw) ? raw : [raw]
  const waits: Promise<void>[] = []
  for (const contents of contentsList) {
    const doc = contents?.document
    if (!doc) continue
    for (const img of Array.from(doc.querySelectorAll('img'))) {
      if (img.complete) continue
      waits.push(
        new Promise((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true })
          img.addEventListener('error', () => resolve(), { once: true })
        })
      )
    }
  }
  await Promise.race([
    Promise.allSettled(waits),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ])
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

/** 已装过封面策略补丁的 manager：补丁只能包一次，否则 prev 会被层层套娃 */
const coverPatched = new WeakSet<object>()

/**
 * 安装「双页模式封面单独成页」策略（仅 pre-paginated 图片型书）。
 * epub.js 对 pre-paginated 硬编码「spine 第 0 项（封面）单独显示」；关闭该设置时
 * 封面与第 1 页按普通跨页并排，需 patch 两条路径：
 * - handleNextPrePaginated：display/下一页时不再对 index===0 特判
 * - prev：上一页到封面时不再 forceRight 单页，改为 append [封面, 第1页] 并排
 *
 * 补丁常驻、每次调用时通过 getCoverSingle() 读当前生效值：开启时原样委托给
 * 原生实现（与原行为等价），关闭时走映射逻辑。这样阅读页切换「封面单页/并排」
 * 只需改值 + 重渲当前屏，不必销毁重建 rendition。
 */
export async function applyCoverSinglePage(
  rendition: EpubRendition,
  getCoverSingle: () => boolean
): Promise<void> {
  // rendition.manager 由 start() 创建，而 start() 排在渲染队列（requestAnimationFrame）
  // 中异步执行：renderTo 返回时 manager 尚未创建，直接同步取会得到 undefined，
  // 导致 patch 静默未安装。先等 started 完成再 patch。
  await (rendition as unknown as { started?: Promise<unknown> }).started
  const manager = (rendition as unknown as { manager?: EpubManagerLike | null }).manager
  if (!manager) {
    pushCoverDiag('[cover] manager missing after started')
    return
  }

  const layout = manager.layout
  // 不能在此检查 divisor：open 阶段 layout.calculate 尚未执行，divisor 还是构造默认值 1，
  // 检查会误判导致 patch 永不生效。divisor 的判断放在 patch 函数体内（调用时已计算）。
  pushCoverDiag(
    `[cover] install cover=${getCoverSingle()} layout=${layout?.name} divisor=${layout?.divisor}`
  )
  if (layout?.name !== 'pre-paginated') return
  if (coverPatched.has(manager)) return
  coverPatched.add(manager)

  const origNextPrePaginated =
    typeof manager.handleNextPrePaginated === 'function'
      ? manager.handleNextPrePaginated.bind(manager)
      : null
  if (origNextPrePaginated) {
    manager.handleNextPrePaginated = (forceRight, section, action) => {
      const l = manager.layout
      pushCoverDiag(
        `[cover] next enter idx=${section?.index} name=${l?.name} divisor=${l?.divisor} ` +
        `cover=${getCoverSingle()}`
      )
      if (getCoverSingle()) {
        // 封面单独成页：交回原生（index===0 特判、page-spread-left 判定都不变）
        return origNextPrePaginated(forceRight, section, action)
      }
      if (!(l?.name === 'pre-paginated' && l.divisor! > 1)) return
      // 用户关闭「封面单独成页」：无条件与下一页并排——无视 forceRight 与
      // page-spread-left（很多固定布局书第 1 页 itemref 带 page-spread-left，
      // 命中即不并排，表现为设置无效）。设置优先于 EPUB 元数据声明。
      const next = section?.next?.()
      pushCoverDiag(`[cover] next append idx=${section?.index} next=${next?.index ?? 'none'}`)
      if (next) {
        return action?.call(manager, next)
      }
      return undefined
    }
  }

  if (typeof manager.prev === 'function') {
    const origPrev = manager.prev.bind(manager)
    manager.prev = () => {
      if (getCoverSingle()) return origPrev()
      const l = manager.layout
      const first = manager.views?.first()
      const section = first?.section
      const prev = section?.prev?.() as {
        index?: number
        prev?: () => unknown
        next?: () => unknown
      } | null | undefined
      // 封面是 spine 第 0 项，其 prev() 返回 null（Section.prev 方法本身总是函数，
      // 不能用 typeof 判断）。原生 prev 到此会把封面单独 prepend；关闭设置时改为
      // [封面, 第1页] 并排（append 顺序即 DOM 顺序）。
      const prevPrev = (prev && typeof prev.prev === 'function' ? prev.prev() : undefined) as
        | { index?: number }
        | null
        | undefined
      pushCoverDiag(
        `[cover] prev enter firstIdx=${section?.index} prev=${prev?.index ?? 'none'} ` +
        `prevPrev=${prevPrev?.index ?? 'none'} name=${l?.name} divisor=${l?.divisor}`
      )
      if (l?.name === 'pre-paginated' && l.divisor! > 1 && prev && !prevPrev) {
        pushCoverDiag(`[cover] prev trigger firstIdx=${section?.index} -> cover`)
        // 上一页到封面：与第 1 页并排显示 [封面, 第1页]（append 顺序即 DOM 顺序）
        manager.clear?.()
        manager.updateLayout?.()
        const firstAppend = manager.append?.(prev) ?? Promise.resolve()
        return firstAppend
          .then(() => {
            const next = prev.next?.()
            if (next) return manager.append?.(next) ?? Promise.resolve()
            return undefined
          })
          .then(() => {
            if (manager.isPaginated && manager.settings?.axis === 'horizontal') {
              if (manager.settings.direction === 'rtl') {
                if (manager.settings.rtlScrollType === 'default') {
                  manager.scrollTo?.(0, 0, true)
                } else {
                  manager.scrollTo?.((manager.container?.scrollWidth ?? 0) * -1 + (l.delta ?? 0), 0, true)
                }
              } else {
                manager.scrollTo?.((manager.container?.scrollWidth ?? 0) - (l.delta ?? 0), 0, true)
              }
            }
            manager.views?.show()
          })
      }
      return origPrev()
    }
  }
}

/**
 * pre-paginated 翻页直通补丁：每 section 一页，不存在页内滚动，next/prev 直接换
 * section。原生 next/prev 依赖容器滚动位置判定（scrollLeft/scrollWidth 与
 * ltr/rtl 语义），会被外部布局干预（撑宽、margin 清理等）与 RTL 滚动实现差异
 * 污染，出现「滑块有效、翻页无反应」的静默失效，故完全绕开。
 * 封面场景（prev 的 prevPrev 为空）与书末（next 为空）仍回退原生/封面 patch。
 */
export async function installPaginatedNavigation(rendition: EpubRendition): Promise<void> {
  await (rendition as unknown as { started?: Promise<unknown> }).started
  const manager = (rendition as unknown as { manager?: EpubManagerLike | null }).manager
  if (!manager) return
  if (manager.layout?.name !== 'pre-paginated') return

  const origNext = manager.next
  if (typeof origNext === 'function') {
    manager.next = function(this: unknown) {
      const last = manager!.views?.last()?.section as
        | { index?: number; next?: () => ({ index?: number } | null) | null }
        | null
        | undefined
      const next = last?.next?.()
      if (!next) return origNext.call(this) // 书末：走原生（触发 atEnd 等）
      manager!.clear?.()
      manager!.updateLayout?.()
      return Promise.resolve(manager!.append?.(next))
        .then(() => manager!.handleNextPrePaginated?.(false, next, manager!.append))
        .then(() => manager!.views?.show())
    }
  }

  const origPrev = manager.prev
  if (typeof origPrev === 'function') {
    manager.prev = function(this: unknown) {
      const first = manager!.views?.first()?.section as
        | {
          index?: number
          prev?: () => ({ index?: number; prev?: () => unknown } | null) | null
        }
        | null
        | undefined
      const prev = first?.prev?.()
      if (!prev) return origPrev.call(this) // 已在第一页
      const prevPrev = prev.prev?.()
      // 封面场景（prev 的前一页为空）：交给封面单独成页 patch/原生处理
      if (!prevPrev) return origPrev.call(this)
      manager!.clear?.()
      manager!.updateLayout?.()
      // prepend 是 insertBefore(容器首子元素)，因此必须「先后页再前页」：
      // 先 prepend(prev) 得 [prev]，再 prepend(prevPrev) 得 [prevPrev, prev]，
      // 视觉顺序才是 prevPrev 左、prev 右（与原生 prev 一致）。顺序颠倒会得
      // [prev, prevPrev]，scrollTo 滚到末尾只露出右半边一页——症状即「上一页只翻一页」。
      return Promise.resolve(manager!.prepend?.(prev))
        .then(() => manager!.prepend?.(prevPrev))
        .then(() => {
          if (manager!.isPaginated && manager!.settings?.axis === 'horizontal') {
            if (manager!.settings.direction === 'rtl') {
              if (manager!.settings.rtlScrollType === 'default') {
                manager!.scrollTo?.(0, 0, true)
              } else {
                manager!.scrollTo?.(
                  (manager!.container?.scrollWidth ?? 0) * -1 + (manager!.layout?.delta ?? 0),
                  0,
                  true
                )
              }
            } else {
              manager!.scrollTo?.(
                (manager!.container?.scrollWidth ?? 0) - (manager!.layout?.delta ?? 0),
                0,
                true
              )
            }
          }
          manager!.views?.show()
        })
    }
  }
  pushCoverDiag('[cover] paginated nav installed')
}
