import { computed, ref } from 'vue'

import type { Book } from '../../../../shared/types'

import { onScopeDispose, type ComputedRef } from 'vue'
import { SIDE_CLOSE_MS, SIDE_ENTER_MS, type SideBookPhase } from '../services/sideBookTransition'
export function useCollectionPreview(collectionBooks: ComputedRef<Book[]>) {

  // —— 右侧“继续阅读”栏：默认显示合集内最近阅读的一本，
  //    可用上一本/下一本在名称升序书单中移动焦点 ——
  const sideCursor = ref<number | null>(null)
  // null = 跟随「最近阅读」

  const sideDefaultIndex = computed(() => {
    let best = 0
    let bestAt = -1
    collectionBooks.value.forEach((b, i) => {
      if (b.lastOpenedAt != null && b.lastOpenedAt > bestAt) {
        bestAt = b.lastOpenedAt
        best = i
      }
    })
    return best
  })

  const sideIndex = computed(() => sideCursor.value ?? sideDefaultIndex.value)

  const sideBook = computed(() => collectionBooks.value[sideIndex.value] ?? null)

  // —— 换书过渡：旧书合上下沉 → 换焦点 → 新书上浮入场（组件只消费阶段） ——
  const sidePhase = ref<SideBookPhase>('idle')

  const sideSwitching = ref(false)

  /** 一次性判定：与 CardTilt / StatCard / ReaderView 一致，不监听媒体变化 */
  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  /** 过渡计时器：卸载时统一清空，避免销毁后仍写 ref */
  const sideTimers = new Map<ReturnType<typeof setTimeout>, (completed: boolean) => void>()

  function wait(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        sideTimers.delete(timer)
        resolve(true)
      }, ms)
      sideTimers.set(timer, resolve)
    })
  }

  function clearSideTimers(): void {
    for (const [timer, resolve] of sideTimers) { clearTimeout(timer); resolve(false) }
    sideTimers.clear()
  }

  async function shiftSideBook(delta: 1 | -1) {
    if (sideSwitching.value) return // 连点合并，避免动画堆叠
    const next = sideIndex.value + delta
    if (next < 0 || next >= collectionBooks.value.length) return
    if (reducedMotion) {
      sideCursor.value = next
      return
    }
    sideSwitching.value = true
    sidePhase.value = 'closing'
    if (!await wait(SIDE_CLOSE_MS)) return
    sideCursor.value = next
    sidePhase.value = 'entering'
    if (!await wait(SIDE_ENTER_MS)) return
    sidePhase.value = 'idle'
    sideSwitching.value = false
  }
  onScopeDispose(clearSideTimers)
  return { sideCursor, sideIndex, sideBook, sidePhase, sideSwitching, shiftSideBook }
}
