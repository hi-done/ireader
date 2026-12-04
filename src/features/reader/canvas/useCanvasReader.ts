import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useCanvasNavigation } from './useCanvasNavigation'
import { useCanvasRendering } from './useCanvasRendering'

import type { Direction, ZoomMode } from '../../../../shared/types'
import { useLibraryStore } from '../../library/stores/library'
import { useReaderStore } from '../stores/reader'

import type { SelectOption } from '../../../shared/ui/selectMenu'
import { useHoverTip } from '../../../shared/ui/useHoverTip'
import VerticalScrollView from '../components/VerticalScrollView.vue'
import { findSpreadIndexByPage } from '../model/spread'
import { clearCache } from './pageCache'

import { localizeError } from '../../../shared/i18n/errors'
import { t } from '../../../shared/i18n/index'
import { ipc } from '../../../shared/ipc/ipc'
import { exitedFullscreenRecently, exitFullscreen, isFullscreen, toggleFullscreen } from '../../../shared/platform/fullscreen'
import { useAiTranslationStore } from '../../ai/stores/aiTranslation'
import { cancelTurnCurl, playTurnCurl } from '../animation/turnAnimator'
import { doubleRaf } from '../animation/turnCover'
import { useAiReaderControls } from '../composables/useAiReaderControls'
import { useBookSession } from '../composables/useBookSession'
import { useReaderBookNavigation } from '../composables/useReaderBookNavigation'
import { runPixelProbe, styleVariant, type PixelVariant } from '../diagnostics/pixelProbe'
import { sampleReaderSharpness } from '../diagnostics/sharpnessProbe'
import { resolveReaderEsc } from '../model/readerEsc'
import type { VerticalPageSource, VerticalRow, VerticalSizing } from '../model/verticalLayout'
import { createPageDocumentSource } from '../model/verticalSource'
import { normalizeWheelDelta, stepShiftWheelScroll, stepWheelScroll, type WheelScrollState } from '../model/wheelScroll'
import { forceRepaint, SHARPNESS_FIX, watchDevicePixelRatio } from './renderGeometry'

export function useCanvasReader(props: { readonly bookId: number }, emit: (event: 'load-error', failed: boolean) => void) {

  const reader = useReaderStore()
  const library = useLibraryStore()
  const ai = useAiTranslationStore()
  const { prevBookId, nextBookId, switchBook, goBack } = useReaderBookNavigation(
    computed(() => reader.bookId)
  )

  /** DEV 构建标记：清晰度诊断面板只在开发模式渲染（正式构建只写主进程日志） */
  const isDev = import.meta.env?.DEV === true
  /** 最近一次清晰度采样文本（DEV 面板展示，30s 后自动隐藏） */
  const sharpnessReport = ref('')
  let sharpnessReportTimer: ReturnType<typeof setTimeout> | null = null
  /** 像素比对进行中：比对要多次截图，期间忽略重复触发 */
  let pixelProbeBusy = false

  // 顶栏缩放下拉：custom 档位仅在生效时出现，标签带上实际百分比
  const ZOOM_MODE_OPTIONS = computed<SelectOption<ZoomMode>[]>(() => {
    const options: SelectOption<ZoomMode>[] = [
      { value: 'fitWidth', label: t('reader.fitWidth') },
      { value: 'fitHeight', label: t('reader.fitHeight') },
      { value: 'original', label: t('reader.original') },
    ]
    if (reader.zoomMode === 'custom') {
      options.push({
        value: 'custom',
        label: t('reader.customZoom', { percent: Math.round(reader.zoomScale * 100) }),
      })
    }
    return options
  })

  // 阅读方向：三档（左→右 / 右→左 / 上→下），二态按钮无法表达三态
  const DIRECTION_OPTIONS = computed<SelectOption<Direction>[]>(() => [
    { value: 'ltr', label: t('reader.dirLtr') },
    { value: 'rtl', label: t('reader.dirRtl') },
    { value: 'ttb', label: t('reader.dirTtb') },
  ])

  /** r 键循环顺序：ltr → rtl → ttb */
  const DIRECTION_CYCLE: Direction[] = ['ltr', 'rtl', 'ttb']

  const barsVisible = ref(false)
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  /** 顶栏下拉展开期间锁定可见：鼠标在触发器上移动会反复触发 showBarsTemporarily，只清一次计时器不够 */
  let barsPinned = false
  /** AI 选词期间抑制工具栏：框选需要完整画面，这段时间任何唤出请求都丢弃 */
  let barsSuppressedByAi = false

  // —— 顶栏悬停提示：复用书卡的 CardTip 浮层，浮层 Teleport 到 body 不受顶栏毛玻璃包含块影响 ——
  const { tipAnchor, tipText, tipPlacement, tipAlign, openTip, openTipAt, closeTip } = useHoverTip()

  /** 顶栏图标按钮提示：向下展开、水平居中（上一本 / 下一本自带文字，不做提示） */
  function openFullscreenTip(event: PointerEvent | FocusEvent) {
    openTip(event, t('reader.fullscreen'))
  }

  /** 下拉触发器提示：锚点由 SelectMenu 透出（组件内部已过滤触屏与不可见焦点） */
  function openZoomTip(anchor: HTMLElement) {
    openTipAt(anchor, t('reader.zoom'))
  }

  function openDirectionTip(anchor: HTMLElement) {
    openTipAt(anchor, t('reader.direction'))
  }

  /** AI 按钮提示：锚点由 AiReaderMenu 透出（不随顶栏按钮文字长度变化） */
  function openAiTip(anchor: HTMLElement) {
    openTipAt(anchor, t('ai.readerHint'))
  }

  // 顶栏淡出后按钮已不可见：提示框同步收起，不悬浮在空处
  watch(barsVisible, (visible) => {
    if (!visible) closeTip()
  })

  // —— AI 框选翻译：共享入口与生命周期；翻页中的覆盖层门控仍由本视图管理 ——
  const {
    aiReady,
    hasAiRecords,
    aiMenuRef,
    aiNotice,
    showAiNotice,
    clearAiNotice,
    toggleAiSelect,
    onAiButton,
    onAiHideAll,
    onAiCollapseAll,
    onAiExpandAll,
  } = useAiReaderControls({
    enterSelectionUi: () => enterAiSelectUi(),
    exitSelectionUi: () => exitAiSelectUi(),
  })

  // —— 动作下拉：弹层与关闭路径由 AiReaderMenu 自管，视图只接动作与顶栏 pin ——
  /** 展开期间顶栏常显：鼠标在触发器上移动会反复触发 showBarsTemporarily，只清计时器不够 */
  function onAiMenuOpen(): void {
    pinBars()
  }

  /** 所有关闭路径（选动作 / 点外部 / Esc）都汇到这里，解除 pin 并恢复自动隐藏 */
  function onAiMenuClose(): void {
    unpinBars()
  }

  /**
   * 译文覆盖层门控（单点）：渲染中与卷曲动画中一律不显示，之后当前页还要再停留
   * AI_OVERLAY_SETTLE_MS 才恢复显示——连翻时每轮渲染/动画都会重置计时，
   * 只有真正停手 20ms 才让译文框出现，避免框随动画在页面上闪现抖动。
   */
  const AI_OVERLAY_SETTLE_MS = 20
  /** 门控持有数：渲染与动画可能交错，计数归零才开始停留计时 */
  let aiOverlayHolds = 0
  /** 停留计时器：非空 = 仍在等当前页「稳住」 */
  let aiOverlayTimer: ReturnType<typeof setTimeout> | null = null
  /** 门控结果（响应式）：为真时译文框根本不渲染——只靠 opacity 淡出会留下「先渲染一帧再消失」的闪烁 */
  const aiOverlayHidden = ref(false)

  function syncAiOverlayFading(): void {
    const hidden = aiOverlayHolds > 0 || aiOverlayTimer !== null
    aiOverlayHidden.value = hidden
    rootEl.value?.classList.toggle('ai-overlay-fading', hidden)
  }

  function clearAiOverlaySettle(): void {
    if (aiOverlayTimer === null) return
    clearTimeout(aiOverlayTimer)
    aiOverlayTimer = null
  }

  /** 开始 / 重置停留计时：门控未撤时不计时（撤出时会重新起算） */
  function startAiOverlaySettle(): void {
    clearAiOverlaySettle()
    if (aiOverlayHolds > 0) return
    aiOverlayTimer = setTimeout(() => {
      aiOverlayTimer = null
      syncAiOverlayFading()
    }, AI_OVERLAY_SETTLE_MS)
  }

  /** 进入门控：立刻淡出，并作废尚未到期的停留计时（新画面即将上屏） */
  function holdAiOverlay(): void {
    aiOverlayHolds++
    clearAiOverlaySettle()
    syncAiOverlayFading()
  }

  /** 退出门控：计数归零后重新开始 100ms 停留计时 */
  function releaseAiOverlay(): void {
    aiOverlayHolds = Math.max(0, aiOverlayHolds - 1)
    startAiOverlaySettle()
    syncAiOverlayFading()
  }

  /** 兜底：门控持有数意外失衡时直接撤掉门控，避免译文框永久隐身 */
  function resetAiOverlayGate(): void {
    aiOverlayHolds = 0
    clearAiOverlaySettle()
    syncAiOverlayFading()
  }

  /** 播卷曲并把译文覆盖层一并门控：动画落定后才允许进入 100ms 停留计时 */
  function playTurnCurlHoldingAi(options: Parameters<typeof playTurnCurl>[0]): void {
    holdAiOverlay()
    const curl = playTurnCurl(options)
    void curl.done.then(() => releaseAiOverlay())
  }

  const loadError = ref('')
  /** 与 currentDisplayPages 按索引一一对应的 canvas 引用 */
  const canvasEls = ref<(HTMLCanvasElement | null)[]>([])
  const pageAreaEl = ref<HTMLElement | null>(null)
  /** 滚轮手势状态：纵向与 Shift 共用；横向纯移动不写入该状态 */
  let wheelScrollState: WheelScrollState = {
    edgeAccum: 0,
    turnedInGesture: false,
    lastEventAt: 0,
    lastDir: 0,
  }
  const rootEl = ref<HTMLElement | null>(null)
  const pageContentEl = ref<HTMLElement | null>(null)

  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const bookTitle = computed(
    () => library.books.find((b) => b.id === reader.bookId)?.title ?? ''
  )

  /** 纵向覆盖层书名：AI 未启用时传空（不挂覆盖层），避免每页白挂一个组件 */
  const aiBookTitle = computed(() => (aiReady.value ? bookTitle.value : ''))

  const currentDisplayPages = computed(
    () => reader.spreads[reader.currentIndex]?.displayOrder ?? []
  )

  const currentPageLabel = computed(
    () => reader.spreads[reader.currentIndex]?.firstPage ?? 0
  )

  // —— 上→下（ttb）：纵向连续滚动，全部交由 VerticalScrollView 接管 ——
  const isVertical = computed(() => reader.direction === 'ttb')
  const verticalRef = ref<InstanceType<typeof VerticalScrollView> | null>(null)
  const rendering = useCanvasRendering({
    pageAreaEl, canvasEls, isVertical, currentDisplayPages,
    isSliding: () => navigation.sliderActive,
    onShown: (frame) => { navigation.shown = frame },
  })
  const { renderCurrentSpread, cancelPrefetch } = rendering
  const navigation = useCanvasNavigation({
    rootEl, pageAreaEl, pageContentEl, canvasEls, currentDisplayPages, isVertical,
    rendering, reducedMotion, holdAiOverlay, releaseAiOverlay, playTurnCurlHoldingAi,
    isVerticallyScrollable, resetPageScroll, verticalRef,
  })
  const { runTurnPass, clearBurstSession, onSlide, onSlideEnd } = navigation

  /** 行 = 页组（已按左→右排序），与横向共用 buildSpreads */
  const verticalRows = computed<VerticalRow[]>(() =>
    reader.spreads.map((s) => ({ firstPage: s.firstPage, pages: s.displayOrder }))
  )

  /** 初始定位页：取当前绘组首页（重开后恢复进度） */
  const initialVerticalPage = computed(
    () => reader.spreads[reader.currentIndex]?.firstPage ?? 1
  )

  /** 缩放口径映射：适宽 = 满行宽；适高/自定义 = 按视口高；原尺寸 = 自然尺寸 */
  const verticalSizing = computed<VerticalSizing>(() => {
    switch (reader.zoomMode) {
      case 'fitWidth':
        return { mode: 'widthScale', scale: 1 }
      case 'custom':
        return { mode: 'custom', scale: reader.zoomScale }
      case 'original':
        return { mode: 'original' }
      case 'fitHeight':
      default:
        return { mode: 'fitHeight' }
    }
  })

  const verticalSource = computed<VerticalPageSource | null>(() =>
    reader.doc ? createPageDocumentSource(reader.doc) : null
  )

  /** 纵向顶部行变化 → 同步 currentIndex（goTo 内防抖落盘） */
  function onVerticalPageChange(page: number): void {
    const index = findSpreadIndexByPage(reader.spreads, page)
    if (index !== reader.currentIndex) reader.goTo(index)
    // 纵向屏内可同时有多页：按「已挂载行包含的页」裁剪临时框，不能只看顶行首页
    ai.prunePending(verticalRef.value?.visibleAiPages() ?? [page])
  }

  /** 纵向翻一「页」= 滚到上/下一行顶部（无动画）；越界由组件夹取 */
  function verticalStep(delta: number): void {
    verticalRef.value?.step(delta)
  }

  /** 底栏上一页/下一页：纵向改为滚动一行 */
  function onNavStep(delta: 1 | -1): void {
    if (isVertical.value) {
      verticalStep(delta)
      return
    }
    if (delta > 0) reader.next()
    else reader.prev()
  }

  function onDirectionSelect(value: Direction): void {
    reader.setDirection(value)
  }

  /** r 键三态循环：ltr → rtl → ttb */
  function cycleDirection(): void {
    const index = DIRECTION_CYCLE.indexOf(reader.direction)
    reader.setDirection(DIRECTION_CYCLE[(index + 1) % DIRECTION_CYCLE.length])
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('resize', onResize)
    stopDprWatch = watchDevicePixelRatio(() => { void rerenderAfterGeometryChange() })
    void openBook(props.bookId)
  })
  watch(() => props.bookId, (id) => { void openBook(id) })
  watch(loadError, (error) => emit('load-error', Boolean(error)))

  /** 按 bookId 打开（可重入：上一本/下一本切换走同一路由不同参数）。首调时 close 为空操作 */
  async function doOpen(id: number) {
    loadError.value = ''
    navigation.bookReady = false
    navigation.shown = null
    navigation.turnGen++ // 作废在飞轮次
    navigation.policy.reset()
    clearBurstSession()
    cancelPrefetch()
    cancelTurnCurl()
    rendering.invalidate()
    reader.close() // 落盘上一本进度（flushProgress）并销毁旧 PDF 文档
    clearCache() // 位图缓存属于上一本书
    void ai.load(id) // 译文记录按书隔离：换书即换一批覆盖层内容（store 内部丢弃过期结果）
    await reader.open(id)
  }

  const session = useBookSession({
    resource: reader,
    open: async (id, isCurrent) => {
      await doOpen(id)
      if (!isCurrent()) return
      await nextTick()
      await renderCurrentSpread()
      if (!isCurrent()) return
      resetPageScroll('top')
      navigation.bookReady = true
      showBarsTemporarily()
    },
    close: () => { reader.close(); clearCache() },
    onError: (error) => { loadError.value = localizeError(error) },
  })
  const openBook = session.open

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown)
    window.removeEventListener('resize', onResize)
    stopDprWatch?.()
    stopDprWatch = null
    if (sharpnessReportTimer) clearTimeout(sharpnessReportTimer)
    if (hideTimer) clearTimeout(hideTimer)
    navigation.bookReady = false
    navigation.shown = null
    navigation.policy.reset()
    clearBurstSession()
    cancelPrefetch()
    cancelTurnCurl()
    resetAiOverlayGate() // 门控计数与计时一并归零：卸载后不应再有残留的隐藏状态
    clearCache()
    clearAiNotice()
    ai.reset(null) // 作废在途翻译：离开阅读页后返回的结果不再渲染
    rendering.invalidate()
    if (resizeTimer) clearTimeout(resizeTimer)
    document.body.classList.remove('panning')
    session.dispose()
  })

  // 监听显示页序列而非 currentIndex：模式/方向切换可能保持索引不变，但 displayOrder 已变；
  // 是否翻页以 store 的 navCount 判定（仅 goTo 递增），避免把页组重排误判为翻页
  watch(currentDisplayPages, (pages) => {
    // 离开当前显示页的临时框（兜底 / 错误 / 在途）一律丢弃：翻页后不应再出现。
    // 纵向屏内可同时有多页，裁剪口径改由 onVerticalPageChange 按可见行集合处理
    if (!isVertical.value) ai.prunePending(pages)
    void runTurnPass()
  })

  // 切到上→下：揭除在播卷曲、清连翻会话、作废预取（纵向不参与动画管线）
  watch(isVertical, (vertical) => {
    if (vertical) {
      // 纵向同样支持框选翻译，选词态与工具栏抑制照旧保留，只需清动画管线
      clearBurstSession()
      cancelTurnCurl()
      cancelPrefetch()
      navigation.policy.reset()
      unpinBars()
      return
    }
    // 回到横向：纵向屏内的其它页不再可见，临时框只保留当前显示页
    ai.prunePending(currentDisplayPages.value)
    unpinBars()
  })

  // 缩放变化（含 Ctrl+滚轮/快捷键步进）不改变页组，需要独立触发重渲染
  watch(
    () => [reader.zoomMode, reader.zoomScale] as const,
    async () => {
      // 几何已变：旧覆盖层按旧尺寸合成必须立即揭除，预取作废
      cancelTurnCurl()
      cancelPrefetch()
      // 纵向由组件的 sizing 监听自行重排重渲
      if (isVertical.value) return
      // 缩放重排：译文框按百分比自动跟随，重渲期间不显示（同步进入门控，避免旧像素与新尺寸同帧出现）
      holdAiOverlay()
      try {
        await nextTick()
        await renderCurrentSpread()
      } finally {
        releaseAiOverlay()
      }
    }
  )

  function setCanvasRef(i: number, el: unknown) {
    canvasEls.value[i] = el as HTMLCanvasElement | null
  }

  /**
   * 几何口径变化（视口尺寸 / dpr / 全屏态）后的统一重渲：
   * 清翻页会话 → 等两帧让布局落定 → 按实测尺寸重渲当前页组。
   * 纵向无显示 canvas，由 VerticalScrollView 的 ResizeObserver 重排，这里只补一次滚动定位。
   */
  async function rerenderAfterGeometryChange(): Promise<void> {
    cancelTurnCurl()
    cancelPrefetch()
    clearBurstSession()
    await doubleRaf()
    if (isVertical.value) {
      const page = reader.spreads[reader.currentIndex]?.firstPage
      if (page != null) verticalRef.value?.scrollToPage(page)
      return
    }
    holdAiOverlay()
    try {
      await renderCurrentSpread()
    } finally {
      releaseAiOverlay()
    }
  }

  function showSharpnessReport(text: string): void {
    if (!isDev) return
    sharpnessReport.value = text
    if (sharpnessReportTimer) clearTimeout(sharpnessReportTimer)
    sharpnessReportTimer = setTimeout(() => (sharpnessReport.value = ''), 30000)
  }

  /** 像素比对的对照变体：首项为当前状态，其后每项多关掉一处可能让上屏重采样的环节 */
  function pixelVariants(): PixelVariant[] {
    const content = pageContentEl.value
    const area = pageAreaEl.value
    const overlays = Array.from(
      rootEl.value?.querySelectorAll<HTMLElement>('.ai-layer, .hotzone') ?? []
    )
    return [
      styleVariant('now', []),
      styleVariant('noSnap', [[content, 'transform', 'none']]),
      styleVariant('noScroll', [
        [content, 'transform', 'none'],
        [area, 'overflow', 'hidden'],
      ]),
      styleVariant('bare', [
        [content, 'transform', 'none'],
        [area, 'overflow', 'hidden'],
        ...overlays.map((el): [HTMLElement, string, string] => [el, 'display', 'none']),
      ]),
    ]
  }

  /** 采样当前画面并上报（诊断入口：视图只取容器与对照变体，判定与上报在 sharpnessProbe / pixelProbe） */
  async function sampleSharpnessNow(): Promise<void> {
    const report = sampleReaderSharpness({
      container: pageAreaEl.value,
      zoomMode: isVertical.value ? 'vertical' : reader.zoomMode,
      doublePage: reader.mode === 'double',
      zoomScale: reader.zoomScale,
    })
    if (!report) return
    showSharpnessReport(report)
    // 几何读数只证明尺寸与落位合格；上屏是否被重采样要拿合成输出与位图逐像素对照
    const canvas = canvasEls.value.find(
      (c): c is HTMLCanvasElement => !!c && c.isConnected && c.width > 0
    )
    if (!canvas || pixelProbeBusy) return
    pixelProbeBusy = true
    try {
      // 面板自身会盖住页面：截图前先收起，比对完连同结果一起展示
      sharpnessReport.value = ''
      await nextTick()
      const pixels = await runPixelProbe(canvas, pixelVariants())
      showSharpnessReport(`${report}\n${pixels}`)
    } finally {
      pixelProbeBusy = false
    }
  }

  /**
   * Esc 唯一优先级（选词 > 全屏 > 返回文库）：横向与纵向共用同一判定，
   * 选词态只退选词——绝不连带退全屏或跳回文库。
   */
  function onReaderEscape(): void {
    switch (
    resolveReaderEsc({
      selecting: ai.selecting,
      fullscreen: isFullscreen.value,
      justExitedFullscreen: exitedFullscreenRecently(),
    })
    ) {
      case 'exitAiSelect':
        ai.endSelect() // 工具栏抑制由 watch(ai.selecting) 统一收尾
        return
      case 'exitFullscreen':
        void exitFullscreen()
        return
      case 'backToLibrary':
        goBack()
    }
  }

  function onHotzoneClick(side: 'left' | 'right') {
    if (suppressClick) {
      suppressClick = false
      return
    }
    // 纵向：右=下一行、左=上一行
    if (isVertical.value) {
      verticalStep(side === 'right' ? 1 : -1)
      return
    }
    const forward = reader.direction === 'ltr' ? side === 'right' : side === 'left'
    forward ? reader.next() : reader.prev()
  }

  let wheelLock = false
  function onWheel(e: WheelEvent) {
    // 选词模式：只保留 Ctrl/Cmd 缩放与原生滚动，绝不翻页（拖框与滚轮翻页会互相干扰）
    if (ai.selecting && !e.ctrlKey && !e.metaKey) return
    // 纵向：交给滚动容器原生滚动，仅保留 Ctrl/Cmd 缩放
    if (isVertical.value) {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        stepZoom(e.deltaY < 0 ? 0.1 : -0.1)
      }
      return
    }
    if (e.ctrlKey || e.metaKey) {
      // Ctrl/Cmd+滚轮：缩放步进（阻止浏览器页缩放）
      e.preventDefault()
      stepZoom(e.deltaY < 0 ? 0.1 : -0.1)
      return
    }
    const target = e.target as HTMLElement
    if (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') {
      return // 滑块、缩放下拉等控件保留自己的滚轮行为
    }

    const area = pageAreaEl.value
    if (!area) return
    const delta = normalizeWheelDelta(e, area.clientHeight)
    if (Math.abs(delta) < 0.5) return // 触控板噪声

    const hScrollable = isHorizontallyScrollable()
    const vScrollable = isVerticallyScrollable()

    // Shift+滚轮：横向优先，到左/右缘后转为上/下移动；横向无溢出时等同普通滚轮
    if (e.shiftKey && (hScrollable || vScrollable)) {
      e.preventDefault()
      const r = stepShiftWheelScroll(wheelScrollState, {
        delta,
        scrollLeft: area.scrollLeft,
        scrollWidth: area.scrollWidth,
        clientWidth: area.clientWidth,
        scrollTop: area.scrollTop,
        scrollHeight: area.scrollHeight,
        clientHeight: area.clientHeight,
        now: performance.now(),
      })
      wheelScrollState = r.state
      area.scrollLeft = r.scrollLeft
      area.scrollTop = r.scrollTop
      if (r.turn === 'next') reader.next()
      else if (r.turn === 'prev') reader.prev()
      return
    }

    // 无 Shift 的横向滚轮/触控板横滑：保留原生横向滚动
    if (!e.shiftKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return

    if (vScrollable) {
      e.preventDefault()
      const r = stepWheelScroll(wheelScrollState, {
        deltaY: delta,
        scrollTop: area.scrollTop,
        scrollHeight: area.scrollHeight,
        clientHeight: area.clientHeight,
        now: performance.now(),
      })
      wheelScrollState = r.state
      area.scrollTop = r.scrollTop
      if (r.turn === 'next') reader.next()
      else if (r.turn === 'prev') reader.prev()
      return
    }

    // 页面无可滚动内容：保留原翻页逻辑（20px 阈值 + 250ms 冷却）
    if (wheelLock || Math.abs(delta) < 20) return
    wheelLock = true
    setTimeout(() => (wheelLock = false), 250)
    delta > 0 ? reader.next() : reader.prev()
  }

  /** 纵向是否有可滚动余量（1px 内视为舍入误差） */
  function isVerticallyScrollable(): boolean {
    const area = pageAreaEl.value
    return !!area && area.scrollHeight > area.clientHeight + 1
  }

  function isHorizontallyScrollable(): boolean {
    const area = pageAreaEl.value
    return !!area && area.scrollWidth > area.clientWidth + 1
  }

  /** 翻页后的落点：前进置顶、后退置底；横向统一回左缘，避免残留旧平移 */
  function resetPageScroll(anchor: 'top' | 'bottom'): void {
    const area = pageAreaEl.value
    if (!area) return
    area.scrollTop = anchor === 'bottom' ? area.scrollHeight : 0 // 浏览器自动夹取到最大值
    area.scrollLeft = 0
  }

  function stepZoom(delta: number) {
    const next = Math.min(4, Math.max(0.25, Math.round((reader.zoomScale + delta) * 10) / 10))
    if (next !== reader.zoomScale) reader.setZoom('custom', next)
  }

  function onZoomSelect(mode: ZoomMode) {
    reader.setZoom(mode, 1)
  }

  function showBarsTemporarily(ms = 3000) {
    // AI 选词期间唯一门控：鼠标移边 / 菜单回调的唤出请求在这里统一失效
    if (barsSuppressedByAi) return
    barsVisible.value = true
    if (hideTimer) clearTimeout(hideTimer)
    hideTimer = null
    // 下拉展开期间只保持可见、不启动隐藏计时：鼠标在触发器附近移动会反复调用本函数
    if (barsPinned) return
    hideTimer = setTimeout(() => (barsVisible.value = false), ms)
  }

  /** 立即隐藏并清掉隐藏计时（选词进/出共用，避免残留计时把工具栏提前收起） */
  function hideBarsNow(): void {
    if (hideTimer) clearTimeout(hideTimer)
    hideTimer = null
    barsVisible.value = false
  }

  /** 进入 AI 选词：立即淡出顶/底栏并接管抑制（替代原先的 pinBars 常显） */
  function enterAiSelectUi(): void {
    aiMenuRef.value?.closeMenu()
    closeTip()
    barsPinned = false
    barsSuppressedByAi = true
    hideBarsNow()
    // 选词要拖框：结束拖拽平移（原 pinBars 的职责挪到这里）
    panning = false
    panMoved = false
    document.body.classList.remove('panning')
  }

  /** 退出 AI 选词：解除抑制但保持隐藏，鼠标移到上/下边缘时唤出照旧 */
  function exitAiSelectUi(): void {
    barsSuppressedByAi = false
    barsPinned = false
    hideBarsNow()
  }

  /** 下拉展开：锁定顶栏 + 结束拖拽平移（弹层在 body 下，菜单内 mouseup 不回阅读区） */
  function pinBars() {
    barsPinned = true
    showBarsTemporarily()
    panning = false
    panMoved = false
    document.body.classList.remove('panning')
  }

  /** 下拉收起：解除锁定，重新开始自动隐藏 */
  function unpinBars() {
    barsPinned = false
    showBarsTemporarily()
  }

  function onMouseMove(e: MouseEvent) {
    const edge = 64
    if (e.clientY < edge || e.clientY > window.innerHeight - edge) {
      showBarsTemporarily(1500)
    }
    if (panning && pageAreaEl.value) {
      const dx = e.clientX - panStartX
      const dy = e.clientY - panStartY
      if (!panMoved && Math.abs(dx) + Math.abs(dy) > 4) {
        panMoved = true
        document.body.classList.add('panning')
      }
      if (panMoved) {
        pageAreaEl.value.scrollLeft = scrollStartX - dx
        pageAreaEl.value.scrollTop = scrollStartY - dy
      }
    }
  }

  // —— 拖拽平移（缩放超出可视区时容器可滚动，按住拖动即可平移）——
  let panning = false
  let panMoved = false
  let panStartX = 0
  let panStartY = 0
  let scrollStartX = 0
  let scrollStartY = 0
  /** 拖拽结束后的首次 click 不应触发热区翻页 */
  let suppressClick = false

  function onMouseDown(e: MouseEvent) {
    if (e.button !== 0 || !pageAreaEl.value) return
    // 选词模式：拖拽用于框选，不做平移
    if (ai.selecting) return
    // 覆盖层内（译文框 / 折叠球 / 缩放手柄）的按下属于框内交互：不发起平移，否则拖拽改尺寸会连带滚动页面
    if ((e.target as HTMLElement | null)?.closest('.ai-layer')) return
    // 纵向：禁拖拽平移（滚动容器自己承接滚动与横向滚动条）
    if (isVertical.value) return
    const area = pageAreaEl.value
    if (area.scrollWidth <= area.clientWidth && area.scrollHeight <= area.clientHeight) return
    panning = true
    panMoved = false
    panStartX = e.clientX
    panStartY = e.clientY
    scrollStartX = area.scrollLeft
    scrollStartY = area.scrollTop
  }

  function onMouseUp() {
    if (!panning) return
    panning = false
    document.body.classList.remove('panning')
    if (panMoved) suppressClick = true
  }

  let resizeTimer: ReturnType<typeof setTimeout> | null = null
  /** dpr 监听解绑函数（换显示器 / 改系统缩放时重渲） */
  let stopDprWatch: (() => void) | null = null
  function onResize() {
    // 纵向由 VerticalScrollView 的 ResizeObserver 自行重排重渲；EPUB 尺寸由 EpubReaderView 自己处理
    if (isVertical.value) return
    if (resizeTimer) clearTimeout(resizeTimer)
    // 防抖：连续拖拽窗口只重渲最后一帧；缓存签名含视口尺寸，旧位图与旧覆盖层自动失效
    resizeTimer = setTimeout(() => {
      clearBurstSession()
      cancelTurnCurl()
      cancelPrefetch()
      // 重排期间淡出译文框，避免旧位置停留的框浮在新页面尺寸上
      holdAiOverlay()
      void renderCurrentSpread().finally(() => releaseAiOverlay())
    }, 200)
  }

  /**
   * 全屏切换后修复画面：先请主进程复位页面缩放（消除整层被缩放），
   * 再按新尺寸重渲当前页组。EPUB 由 EpubReaderView 自己处理。
   */
  watch(isFullscreen, async () => {
    if (SHARPNESS_FIX.fullscreenRepaint) {
      await doubleRaf() // 等窗口合成器把新尺寸提交给渲染进程
      void ipc.window.resetPageScale().catch(() => undefined)
      if (SHARPNESS_FIX.layerRebuild) forceRepaint(pageAreaEl.value)
    }
    await rerenderAfterGeometryChange()
  })

  /** 表单控件（底栏滑块等）聚焦时仍需让给控件的按键；其余快捷键照常生效 */
  const FORM_NAV_KEYS = new Set([
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'PageUp',
    'PageDown',
    ' ',
    'Enter',
  ])

  function onKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement
    // 只让位导航键：拖过滑块后焦点留在 input 上时，A / F 等快捷键仍应生效
    const inField =
      target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA'
    if (inField && FORM_NAV_KEYS.has(e.key)) {
      return // 滑块等控件聚焦时让方向键留给控件自身
    }
    // 清晰度采样：Ctrl+Alt+Shift+D（生产可用；DEV 下面板展示，正式构建只写主进程日志）
    if (e.ctrlKey && e.altKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
      e.preventDefault()
      void sampleSharpnessNow()
      return
    }
    // 上→下：上下键 / 翻页键滚动一行，绝不进入翻页动画管线
    if (isVertical.value) {
      switch (e.key) {
        case 'ArrowDown':
        case 'ArrowRight':
        case 'PageDown':
          verticalStep(1)
          return
        case 'ArrowUp':
        case 'ArrowLeft':
        case 'PageUp':
          verticalStep(-1)
          return
        case ' ':
          verticalStep(e.shiftKey ? -1 : 1)
          return
        case 'Home':
          verticalRef.value?.scrollToPage(reader.spreads[0]?.firstPage ?? 1)
          return
        case 'End':
          verticalRef.value?.scrollToPage(
            reader.spreads[reader.spreads.length - 1]?.firstPage ?? 1
          )
          return
        case 'd':
        case 'D':
          reader.setMode(reader.mode === 'single' ? 'double' : 'single')
          return
        case 'r':
        case 'R':
          cycleDirection()
          return
        case 'f':
        case 'F':
          toggleFullscreen()
          return
        case 'a':
        case 'A':
          // 纵向同样进出选词：选词期间滚轮保留原生滚动（onWheel 早退不 preventDefault）
          if (!aiReady.value) showAiNotice(t('ai.disabledTip'))
          else toggleAiSelect()
          return
        case 'Escape':
          onReaderEscape()
          return
        case '=':
        case '+':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            stepZoom(0.1)
          }
          return
        case '-':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            stepZoom(-0.1)
          }
          return
      }
      return
    }

    // 左右键固定语义（左=上一页、右=下一页），不随 RTL 翻转：
    // 通用操作习惯优先于阅读方向的几何隐喻
    switch (e.key) {
      case 'ArrowRight':
        reader.next()
        break
      case 'ArrowLeft':
        reader.prev()
        break
      case 'ArrowDown':
        // 上下方向键同样翻页（阅读器为页组制，无垂直浏览滚动冲突）
        reader.next()
        break
      case 'ArrowUp':
        reader.prev()
        break
      case ' ':
        e.shiftKey ? reader.prev() : reader.next()
        break
      case 'PageDown':
        reader.next()
        break
      case 'PageUp':
        reader.prev()
        break
      case 'Home':
        reader.goTo(0)
        break
      case 'End':
        reader.goTo(reader.spreads.length - 1)
        break
      case '=':
      case '+':
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          stepZoom(0.1)
        }
        break
      case '-':
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          stepZoom(-0.1)
        }
        break
      case 'd':
      case 'D':
        reader.setMode(reader.mode === 'single' ? 'double' : 'single')
        break
      case 'r':
      case 'R':
        cycleDirection()
        break
      case 'f':
      case 'F':
        toggleFullscreen()
        break
      case 'a':
      case 'A':
        // 未启用时只提示，不进选词态
        if (!aiReady.value) showAiNotice(t('ai.disabledTip'))
        else toggleAiSelect()
        break
      case 'Escape':
        onReaderEscape()
        break
    }
  }

  return { t, toggleFullscreen, reader, ai, prevBookId, nextBookId, switchBook, goBack, isDev, sharpnessReport, ZOOM_MODE_OPTIONS, DIRECTION_OPTIONS, barsVisible, tipAnchor, tipText, tipPlacement, tipAlign, closeTip, openFullscreenTip, openZoomTip, openDirectionTip, openAiTip, aiReady, hasAiRecords, aiMenuRef, aiNotice, onAiButton, onAiHideAll, onAiCollapseAll, onAiExpandAll, onAiMenuOpen, onAiMenuClose, aiOverlayHidden, loadError, pageAreaEl, rootEl, pageContentEl, bookTitle, aiBookTitle, currentDisplayPages, currentPageLabel, isVertical, verticalRef, verticalRows, initialVerticalPage, verticalSizing, verticalSource, onVerticalPageChange, verticalStep, onNavStep, onDirectionSelect, setCanvasRef, onHotzoneClick, onSlide, onSlideEnd, onWheel, onZoomSelect, pinBars, unpinBars, onMouseMove, onMouseDown, onMouseUp }
}
