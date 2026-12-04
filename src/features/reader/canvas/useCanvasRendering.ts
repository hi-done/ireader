import { useReaderStore } from '../stores/reader'

import { useSettingsStore } from '../../settings/stores/settings'

import { getFromCache, putToCache } from './pageCache'

import { cancelPageRender, renderPageToCanvas, type PageDocument, type RenderPageOptions } from './pageRenderer'

import { dprKey, renderTargetSize, SHARPNESS_FIX } from './renderGeometry'

import { onScopeDispose, type ComputedRef, type Ref } from 'vue'
export function useCanvasRendering(context: {
  pageAreaEl: Ref<HTMLElement | null>
  canvasEls: Ref<(HTMLCanvasElement | null)[]>
  isVertical: ComputedRef<boolean>
  currentDisplayPages: ComputedRef<number[]>
  isSliding: () => boolean
  onShown: (frame: { index: number; firstPage: number; navCount: number }) => void
}) {
  const reader = useReaderStore()
  const settingsStore = useSettingsStore()
  const { pageAreaEl, canvasEls, isVertical, currentDisplayPages } = context

  /** 渲染序号：翻页时递增，旧的异步渲染循环据此自我中止 */
  let renderSeq = 0

  /** 渲染闸门：pdf.js 渲染任务不可取消，串行化避免连点时每轮输入都提交整组渲染 */
  let renderChain: Promise<void> = Promise.resolve()

  /** 预取序号：翻页后作废旧的邻组预取循环 */
  let prefetchSeq = 0

  /** 停手后延迟预取：连翻期间主线程优先服务当前页 */
  const PREFETCH_DELAY_MS = 150

  /** 当前在飞预取画布：只作废 token 无法中止已提交的渲染，必须按画布取消 */
  let prefetchCanvas: HTMLCanvasElement | null = null

  /** 停手后延迟启动预取的计时器 */
  let prefetchTimer: ReturnType<typeof setTimeout> | null = null

  /** 当前缩放模式下的渲染目标尺寸（original 返回空对象即 100%）。
   *  不留边距：适高填满视口高度，适宽填满视口宽度，页面贴边 100% 显示 */
  function zoomRenderOptions(): Pick<RenderPageOptions, 'targetWidth' | 'targetHeight'> {
    // 渲染目标取容器实测尺寸：容器视口与窗口视口是两个尺寸真相，全屏切换瞬间必然错位
    const viewport = SHARPNESS_FIX.containerSize
      ? renderTargetSize(pageAreaEl.value)
      : { width: window.innerWidth, height: window.innerHeight }
    const vw = viewport.width
    const vh = viewport.height
    switch (reader.zoomMode) {
      case 'fitWidth':
        // 双页取两页合并宽度平分给每页（对页紧贴，无间隙补偿）
        return {
          targetWidth: reader.mode === 'double' ? Math.floor(vw / 2) : vw,
        }
      case 'original':
        return {}
      case 'custom':
        // 自定义以适高为基准缩放（scale 25%–400%）
        return { targetHeight: Math.round(vh * reader.zoomScale) }
      case 'fitHeight':
      default:
        return { targetHeight: vh }
    }
  }

  /** 缓存签名：视口/模式/缩放任一变化都会使旧位图自然失效。
   *  v3 前缀：签名纳入容器实测尺寸与 dpr（v2 只含窗口视口，dpr 变化时会命中旧分辨率的位图） */
  function cacheSignature(): string {
    const viewport = SHARPNESS_FIX.containerSize
      ? renderTargetSize(pageAreaEl.value)
      : { width: window.innerWidth, height: window.innerHeight }
    return `v3:${viewport.width}x${viewport.height}@${dprKey()}:${reader.mode}:${reader.zoomMode}:${reader.zoomScale}`
  }

  /** 将已渲染好的位图同步贴到显示 canvas；贴图时重播短淡入，柔和化慢路径渲染的突现感。
   *  fade=false（瞬切/拖动）只写位图：跳过强制 reflow 与淡入，避免连翻时反复闪烁 */
  function blit(src: HTMLCanvasElement, dst: HTMLCanvasElement, fade = true): void {
    dst.width = src.width
    dst.height = src.height
    dst.style.width = src.style.width
    dst.style.height = src.style.height
    dst.getContext('2d')?.drawImage(src, 0, 0)
    if (!fade) return
    dst.style.animation = 'none'
    void dst.offsetWidth // 强制 reflow 以重启动画
    dst.style.animation = ''
  }

  /** 渲染单页：缓存命中直接贴图（≤100ms 上屏），未命中渲染到离屏 canvas 后入缓存。
   *  seq 作废检查必须覆盖慢路径贴图：被新渲染循环作废的旧循环，其迟到渲染
   *  只入缓存、不得贴图——否则旧页内容会在松手动画前后覆盖新页，看起来像动画反复播放 */
  async function paintPage(
    doc: PageDocument,
    page: number,
    display: HTMLCanvasElement,
    seq: number,
    fade: boolean
  ): Promise<void> {
    const bookId = reader.bookId
    if (bookId == null) return
    const sig = cacheSignature()
    const cached = getFromCache(bookId, page, sig)
    if (cached) {
      if (seq === renderSeq) blit(cached, display, fade)
      return
    }
    const offscreen = document.createElement('canvas')
    await renderPageToCanvas(doc, page, { canvas: offscreen, ...zoomRenderOptions() })
    if (seq !== renderSeq) return
    putToCache(bookId, page, sig, offscreen)
    if (seq === renderSeq) blit(offscreen, display, fade)
  }

  /**
   * 渲染当前页组；返回 false 表示已被更新的渲染循环作废（此时不更新动画基准 shown）。
   * fade=false 用于瞬切路径：跳过位图淡入，画面即时切换。
   */
  async function renderCurrentSpread(options: { fade?: boolean } = {}): Promise<boolean> {
    // 纵向视图没有显示 canvas：早退，避免无意义的离屏渲染污染 pageCache
    if (isVertical.value) return false
    const doc = reader.doc
    if (!doc) return false
    // 渲染闸门：排队期间若有更新的请求（seq 已前移），本页直接跳过，绝不提交多余渲染；
    // 连点 10 次时只有首、末两页真正执行 pdf.js 渲染，中间轮次在排队处自行退出
    const seq = ++renderSeq
    const previous = renderChain
    const job = (async (): Promise<boolean> => {
      await previous
      if (seq !== renderSeq) return false
      const fade = options.fade ?? !context.isSliding()
      const index = reader.currentIndex
      const firstPage = reader.spreads[index]?.firstPage ?? 0
      const navCount = reader.navCount
      const pages = currentDisplayPages.value.slice()
      // 双页并行渲染：松手后的等待时间近似减半；作废检查在 paintPage 内部按 seq 拦截
      await Promise.all(
        pages.map((page, i) => {
          const display = canvasEls.value[i]
          if (!display) return Promise.resolve()
          return paintPage(doc, page, display, seq, fade).catch((e) => {
            // 单页损坏不拖垮整组
            console.error(`[reader] 渲染第 ${page} 页失败`, e)
          })
        })
      )
      if (seq !== renderSeq) return false
      context.onShown({ index, firstPage, navCount })
      schedulePrefetch(doc)
      return true
    })()
    renderChain = job.then(
      () => undefined,
      () => undefined
    )
    return job
  }

  /** 取消在飞预取（含已提交到 pdf.js 的渲染）：连翻时主线程只服务当前页 */
  function cancelPrefetch(): void {
    if (prefetchTimer) {
      clearTimeout(prefetchTimer)
      prefetchTimer = null
    }
    prefetchSeq++
    if (prefetchCanvas && reader.doc) cancelPageRender(reader.doc, prefetchCanvas)
    prefetchCanvas = null
  }

  /** 停手 150ms 后启动单并发预取；任一翻页 / 缩放 / 开书都会取消重排 */
  function schedulePrefetch(doc: PageDocument): void {
    cancelPrefetch()
    if (isVertical.value) return
    if (settingsStore.settings.preloadSpreads <= 0 || reader.bookId == null) return
    const token = prefetchSeq
    prefetchTimer = setTimeout(() => {
      prefetchTimer = null
      void prefetchNeighbors(doc, token)
    }, PREFETCH_DELAY_MS)
  }

  /** 预取后续页组与前一页组（数量取设置 preloadSpreads，0–4）；token 失效即整体放弃 */
  async function prefetchNeighbors(doc: PageDocument, token: number): Promise<void> {
    const count = settingsStore.settings.preloadSpreads
    if (count <= 0 || reader.bookId == null) return
    const bookId = reader.bookId
    const sig = cacheSignature() // 一次性捕获：循环中视口/缩放变化则整轮结果不写入
    const order: number[] = []
    for (let s = reader.currentIndex + 1; s <= reader.currentIndex + count; s++) {
      order.push(...(reader.spreads[s]?.pages ?? []))
    }
    const prev = reader.spreads[reader.currentIndex - 1]
    if (prev) order.push(...prev.pages)

    for (const page of order) {
      if (token !== prefetchSeq) return // 已翻页，作废旧预取
      if (getFromCache(bookId, page, sig)) continue
      const offscreen = document.createElement('canvas')
      prefetchCanvas = offscreen
      try {
        await renderPageToCanvas(doc, page, { canvas: offscreen, ...zoomRenderOptions() })
      } catch {
        continue // 预取失败静默，翻到时再按未命中处理
      } finally {
        if (prefetchCanvas === offscreen) prefetchCanvas = null
      }
      if (token !== prefetchSeq) return
      putToCache(bookId, page, sig, offscreen)
    }
  }
  function invalidate(): void { renderSeq++; cancelPrefetch() }
  onScopeDispose(invalidate)
  return { cacheSignature, blit, renderCurrentSpread, cancelPrefetch, invalidate, waitForIdle: () => renderChain }
}
