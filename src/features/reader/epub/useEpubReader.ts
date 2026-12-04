import type { Contents } from 'epubjs'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { captureRegionToCanvas } from '../../../shared/platform/capture'
import type { SelectOption } from '../../../shared/ui/selectMenu'
import { useHoverTip } from '../../../shared/ui/useHoverTip'
import { useLibraryStore } from '../../library/stores/library'
import { useBookSession } from '../composables/useBookSession'
import { useEpubReaderStore } from '../stores/epubReader'
import { getEpubDiag } from './epub'
import { useEpubNavigation } from './useEpubNavigation'

import type { Direction } from '../../../../shared/types'
import { localizeError } from '../../../shared/i18n/errors'
import { t } from '../../../shared/i18n/index'
import { ipc } from '../../../shared/ipc/ipc'
import { exitedFullscreenRecently, exitFullscreen, isFullscreen, toggleFullscreen } from '../../../shared/platform/fullscreen'
import { useAiTranslationStore } from '../../ai/stores/aiTranslation'
import { isTurnCurlActive } from '../animation/turnAnimator'
import { doubleRaf } from '../animation/turnCover'
import { forceRepaint, SHARPNESS_FIX } from '../canvas/renderGeometry'
import VerticalScrollView from '../components/VerticalScrollView.vue'
import { useAiReaderControls } from '../composables/useAiReaderControls'
import { useReaderBookNavigation } from '../composables/useReaderBookNavigation'
import { getSharpnessDiag, sampleReaderSharpness } from '../diagnostics/sharpnessProbe'
import { resolveReaderEsc } from '../model/readerEsc'
import type { VerticalPageSource, VerticalSizing } from '../model/verticalLayout'
import { normalizeWheelDelta } from '../model/wheelScroll'
import { createEpubImageSource } from './epubVertical'

export function useEpubReader(props: { readonly bookId: number }, emit: (event: 'load-error', failed: boolean) => void) {

  const isDev = import.meta.env?.DEV === true

  const store = useEpubReaderStore()
  const library = useLibraryStore()
  const ai = useAiTranslationStore()
  const { prevBookId, nextBookId, switchBook, goBack } = useReaderBookNavigation(
    computed(() => store.bookId)
  )

  const barsVisible = ref(false)
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  /** 顶栏下拉展开期间锁定可见：鼠标在触发器上移动会反复触发 showBarsTemporarily，只清一次计时器不够 */
  let barsPinned = false

  // —— 顶栏 / 底栏悬停提示：复用书卡的 CardTip 浮层，浮层 Teleport 到 body 不受顶栏毛玻璃包含块影响 ——
  const { tipAnchor, tipText, tipPlacement, tipAlign, openTip, openTipAt, closeTip } = useHoverTip()

  /** 顶栏图标按钮提示：向下展开、水平居中（上一本 / 下一本自带文字，不做提示） */
  function openFullscreenTip(event: PointerEvent | FocusEvent) {
    openTip(event, t('reader.fullscreen'))
  }

  /** 下拉触发器提示：锚点由 SelectMenu 透出；图片型 EPUB 是缩放，流式 EPUB 是字号（与 :label 同键） */
  function openZoomTip(anchor: HTMLElement) {
    openTipAt(anchor, isImageLayout.value ? t('reader.zoom') : t('reader.fontSize'))
  }

  /** 底栏滑块提示：向上展开（下方是屏幕边缘），拖动开始即收起 */
  function openSeekTip(event: PointerEvent | FocusEvent) {
    openTip(event, t('reader.dragToSeek'), { placement: 'above' })
  }

  /** 顶栏方向下拉提示 */
  function openDirectionTip(anchor: HTMLElement) {
    openTipAt(anchor, t('reader.direction'))
  }

  /** 双页按钮提示：仅在文字型纵向（禁用态）说明原因 */
  function openSpreadTip(event: PointerEvent | FocusEvent) {
    if (!isVerticalText.value) return
    openTip(event, t('reader.verticalTextSingle'))
  }

  // 顶栏 / 底栏淡出后控件已不可见：提示框同步收起，不悬浮在空处
  watch(barsVisible, (visible) => {
    if (!visible) closeTip()
  })

  const loadError = ref('')
  /** 跨 ttb 方向切换重建引擎期间显示加载态 */
  const switching = ref(false)
  const epubAreaEl = ref<HTMLElement | null>(null)
  /** 阅读区外壳：纵向采样取它——图片型 ttb 不建 rendition，canvas 在 VerticalScrollView 里，epub-area 内无内容 */
  const pageAreaEl = ref<HTMLElement | null>(null)
  /** 根元素 ref：pageCurl 的 container（.reader-view 已是 position: relative） */
  const rootEl = ref<HTMLElement | null>(null)

  /** 跟随系统「减弱动态效果」：命中时翻页直通瞬切（同 ReaderView） */
  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  // DEV 诊断面板数据（每 400ms 拉取 epub.ts 的诊断缓冲）
  const diagLines = ref('')
  const showDiag = ref(false)
  let diagTimer: ReturnType<typeof setInterval> | null = null

  const bookTitle = computed(
    () => library.books.find((b) => b.id === store.bookId)?.title ?? ''
  )

  // —— AI 框选翻译：仅图片型纵向（页边界稳定，可复用 PDF 的归一化坐标与覆盖层） ——
  const {
    aiReady,
    hasAiRecords,
    aiMenuRef,
    aiNotice,
    showAiNotice,
    toggleAiSelect,
    onAiButton,
    onAiHideAll,
    onAiCollapseAll,
    onAiExpandAll,
  } = useAiReaderControls({
    enterSelectionUi: () => enterAiSelectUi(),
    exitSelectionUi: () => exitAiSelectUi(),
  })
  /** 覆盖层书名：AI 未启用时传空（不挂覆盖层） */
  const aiBookTitle = computed(() => (aiReady.value ? bookTitle.value : ''))

  /** AI 选词期间抑制工具栏：框选需要完整画面，这段时间任何唤出请求都丢弃 */
  let barsSuppressedByAi = false

  /** AI 按钮提示：锚点由 AiReaderMenu 透出 */
  function openAiTip(anchor: HTMLElement) {
    openTipAt(anchor, t('ai.readerHint'))
  }

  /** 立即隐藏并清掉隐藏计时（选词进/出共用） */
  function hideBarsNow(): void {
    if (hideTimer) clearTimeout(hideTimer)
    hideTimer = null
    barsVisible.value = false
  }

  /** 进入 AI 选词：立即淡出顶/底栏并接管抑制 */
  function enterAiSelectUi(): void {
    aiMenuRef.value?.closeMenu()
    closeTip()
    barsPinned = false
    barsSuppressedByAi = true
    hideBarsNow()
  }

  /** 退出 AI 选词：解除抑制但保持隐藏，鼠标移到上/下边缘时唤出照旧 */
  function exitAiSelectUi(): void {
    barsSuppressedByAi = false
    barsPinned = false
    hideBarsNow()
  }

  const totalPages = computed(() => store.totalPages())

  const locationLabel = computed(() => {
    const cur = store.current
    if (!cur) return ''
    if (store.locationsReady && totalPages.value > 0) {
      return `${cur.index + 1} / ${totalPages.value}`
    }
    return `${Math.floor(cur.percentage)}%`
  })

  const atEnd = computed(() => {
    if (!store.ready) return true
    // 文字型纵向：连续流滚动到底才派发 relocated，用进度兜底避免末尾「下一屏」失效一次
    if (isVerticalText.value && store.current && store.current.percentage >= 99.9) return true
    if (store.locationsReady && totalPages.value > 0) return store.atEnd
    return false
  })

  // —— 阅读方向 / 纵向视图 ——
  const DIRECTION_OPTIONS = computed<SelectOption<Direction>[]>(() => [
    { value: 'ltr', label: t('reader.dirLtr') },
    { value: 'rtl', label: t('reader.dirRtl') },
    { value: 'ttb', label: t('reader.dirTtb') },
  ])
  /** 方向三态循环顺序（r 键依次切换） */
  const DIRECTION_CYCLE: Direction[] = ['ltr', 'rtl', 'ttb']

  const isVertical = computed(() => store.direction === 'ttb')
  /** 文字型纵向：epub.js 连续流（scrolled + continuous），双页不可用 */
  const isVerticalText = computed(() => isVertical.value && store.layout === 'reflowable')
  /** 图片型纵向：不建 rendition，由 VerticalScrollView 负责绘制与滚动 */
  const isVerticalImage = computed(() => isVertical.value && store.layout === 'pre-paginated')

  const verticalRef = ref<InstanceType<typeof VerticalScrollView> | null>(null)
  /** 图片型纵向页面源：book 就绪后创建（内部按页做 LRU 元数据缓存） */
  const verticalSource = computed<VerticalPageSource | null>(() => {
    if (!isVerticalImage.value || !store.ready) return null
    const book = store.getBook()
    return book ? createEpubImageSource(book) : null
  })
  /** 纵向尺寸：图片型 zoom 100 = 按视口高铺满，其余按比例放大缩小 */
  const verticalSizing = computed<VerticalSizing>(() => ({ mode: 'custom', scale: store.zoom / 100 }))
  /** 纵向首次定位：当前 spine 索引（双页时对齐到组首页） */
  const initialVerticalPage = computed(() => store.current?.index ?? 0)

  /** 纵向顶部行变化 → 回写当前位置（store 内 1s 防抖落盘） */
  const navigation = useEpubNavigation({ rootEl, epubAreaEl, isVertical, totalPages, reducedMotion, isVerticalImage, isVerticalText, verticalRef })
  const { requestTurn, requestJump, sliderIndex, onSlideInput, onSlideChange } = navigation

  function onVerticalPageChange(page: number): void {
    store.setVerticalPosition(page)
    navigation.navIndex = store.current?.index ?? navigation.navIndex
    // 屏内可同时有多页：按「已挂载行包含的页」裁剪临时框（页码已按 +1 换算成真实页）
    ai.prunePending(verticalRef.value?.visibleAiPages() ?? [page + 1])
  }

  /** 纵向视图内热区点击：滚到上/下一行顶部（无动画） */
  function onVerticalStep(delta: number): void {
    verticalRef.value?.step(delta)
  }

  /** 顶栏下拉选方向（值来自 DIRECTION_OPTIONS） */
  function onDirectionSelect(value: Direction): void {
    void applyDirection(value)
  }

  /** r 键三态循环：ltr → rtl → ttb */
  function cycleDirection(): void {
    const index = DIRECTION_CYCLE.indexOf(store.direction)
    void applyDirection(DIRECTION_CYCLE[(index + 1) % DIRECTION_CYCLE.length])
  }

  /**
   * 切换阅读方向：ltr ↔ rtl 只改引擎方向（不重建），跨 ttb 边界必须重建引擎
   * （分页流 ↔ 连续流的 flow / manager 不同），期间作废在飞的翻页编排并显示加载态。
   */
  async function applyDirection(next: Direction): Promise<void> {
    // 打开中 / 上一次重建引擎尚未完成：忽略本次选择，避免并发销毁重建
    if (next === store.direction || !store.ready || switching.value) return
    navigation.openSeq++
    navigation.pendingDelta = 0
    navigation.pendingJump = null
    navigation.clearBurstSession()
    navigation.discardTurn()
    navigation.sliderDragging = false
    navigation.slideStartIndex = null
    navigation.slideStartCfi = null
    navigation.slideFromPromise = null
    navigation.cancelSlide()
    // ltr ↔ rtl：引擎不重建，仅改书写方向，阅读位置不变
    if ((next === 'ttb') === isVertical.value) {
      await store.setDirection(next)
      navigation.navIndex = store.current?.index ?? navigation.navIndex
      sliderIndex.value = navigation.navIndex ?? 0
      return
    }
    switching.value = true
    // 旧引擎即将销毁：先摘 iframe 事件，重建后按新引擎重新绑定
    unbindRenditionEvents()
    try {
      await store.setDirection(next)
      navigation.navIndex = store.current?.index ?? 0
      sliderIndex.value = navigation.navIndex
    } finally {
      await nextTick() // 等纵向视图挂载 / epub 容器重建后再挂事件
      bindRenditionEvents()
      switching.value = false
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('resize', onResize)
    if (isDev) {
      diagTimer = setInterval(() => {
        // 封面策略日志（[cover]/open 行）在前，需全部显示，仅截掉过多的通用渲染日志
        diagLines.value = [...getEpubDiag(), ...getSharpnessDiag()].join('\n')
      }, 400)
    }
    void openBook(props.bookId)
  })

  watch(
    () => props.bookId,
    (id) => {
      void openBook(id)
    }
  )

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown)
    window.removeEventListener('resize', onResize)
    if (diagTimer) clearInterval(diagTimer)
    if (hideTimer) clearTimeout(hideTimer)
    stopAiBoxLoop()
    navigation.openSeq++ // 作废进行中的队列消费与动画编排
    navigation.pendingDelta = 0
    navigation.pendingJump = null
    navigation.clearBurstSession()
    unbindRenditionEvents()
    navigation.discardTurn()
    ai.reset(null) // 作废在途翻译：离开阅读页后返回的结果不再渲染
    if (resizeTimer) clearTimeout(resizeTimer)
    session.dispose()
  })

  const session = useBookSession({
    resource: store,
    open: async (id, isCurrent) => {
      await doOpen(id, isCurrent)
      if (isCurrent()) showBarsTemporarily()
    },
    close: () => { unbindRenditionEvents(); store.close() },
    onError: (error) => { loadError.value = localizeError(error) },
  })
  const openBook = session.open

  watch(loadError, (error) => emit('load-error', Boolean(error)))

  async function doOpen(id: number, isCurrent: () => boolean) {
    switching.value = false
    loadError.value = ''
    // 跨书切换：作废进行中的队列消费与翻页编排并揭除冻结帧，避免旧书画面残留在新书阅读区
    navigation.openSeq++
    navigation.pendingDelta = 0
    navigation.pendingJump = null
    navigation.navIndex = null
    navigation.policy.reset()
    navigation.clearBurstSession()
    navigation.discardTurn()
    navigation.sliderDragging = false
    navigation.slideStartIndex = null
    navigation.slideStartCfi = null
    navigation.slideFromPromise = null
    unbindRenditionEvents()
    store.close() // 落盘上一本进度并销毁旧文档
    await nextTick()
    if (!isCurrent()) return
    if (!epubAreaEl.value) throw new Error(t('reader.viewNotReady'))
    await store.open(id, epubAreaEl.value)
    if (!isCurrent()) return
    // 译文按真实页码存：先载入本书记录，纵向切换后覆盖层直接有数据
    void ai.load(id)
    navigation.navIndex = store.current?.index ?? 0 // 新书权威页索引
    sliderIndex.value = navigation.navIndex
    bindRenditionEvents()
  }

  // —— iframe 内事件转发 ——
  // 键盘：焦点在 iframe 内时父文档收不到 keydown，epub.js 会把 contents 的 keydown
  // re-emit 到 rendition（passEvents）；滚动不在其转发列表，需手动挂到 iframe window 上。
  // 键盘同时直挂 iframe window 兜底：某次视图重建后转发链若断裂，快捷键就整体失效，
  // 两路到达的是同一个事件对象，由 onKeydown 开头的 WeakSet 去重，不会翻两次页。
  /** 已挂事件的 iframe window：连续流同时存在多个视图，按窗口去重避免重复滚动 */
  const frameWindows = new Set<Window>()
  /** 已处理过的按键事件（iframe 直挂与 rendition 转发共用同一对象） */
  const handledKeyEvents = new WeakSet<Event>()

  function onFrameWheel(e: WheelEvent) {
    // 纵向连续流：iframe 内滚轮不冒泡到父文档，手动转发给 epub 容器
    if (isVerticalText.value) {
      scrollEpubByWheel(e)
      return
    }
    onWheel(e)
  }

  function onFrameKeydown(e: KeyboardEvent) {
    onKeydown(e)
  }

  function onFrameMousemove(e: MouseEvent) {
    onMouseMove(e)
  }

  function onFrameRendered(_section: unknown, view: { contents?: Contents } | null | undefined) {
    attachFrameWindow(view?.contents?.window)
  }

  /** 给单个 iframe 挂滚轮与键盘转发（同一窗口只挂一次） */
  function attachFrameWindow(win: Window | null | undefined): void {
    if (!win || frameWindows.has(win)) return
    frameWindows.add(win)
    win.addEventListener('wheel', onFrameWheel, { passive: true })
    win.addEventListener('keydown', onFrameKeydown, true)
  }

  function bindRenditionEvents() {
    const r = store.getRendition()
    if (!r) return
    r.on('keydown', onFrameKeydown)
    r.on('mousemove', onFrameMousemove)
    r.on('rendered', onFrameRendered)
    // 首次 display 的 rendered 可能在绑定前已派发：给已在册的 iframe 补挂转发。
    // 类型声明把返回值写成单个 Contents，运行时为 Contents[]（rendition.js getContents）
    for (const contents of r.getContents() as unknown as Contents[]) {
      attachFrameWindow(contents?.window)
    }
  }

  function unbindRenditionEvents() {
    for (const win of frameWindows) {
      win.removeEventListener('wheel', onFrameWheel)
      win.removeEventListener('keydown', onFrameKeydown, true)
    }
    frameWindows.clear()
    const r = store.getRendition()
    if (!r) return
    r.off('keydown', onFrameKeydown)
    r.off('mousemove', onFrameMousemove)
    r.off('rendered', onFrameRendered)
  }

  function onHotzoneClick(side: 'left' | 'right') {
    // 纵向：左右热区不再镜像（连续流只有上下语义），右 = 下一屏、左 = 上一屏
    if (isVertical.value) {
      requestTurn(side === 'right' ? 'forward' : 'back')
      return
    }
    // 方向感知（同 PDF ReaderView）：LTR 右热区 = 下一页；RTL 左热区 = 下一页
    const forward = store.direction === 'ltr' ? side === 'right' : side === 'left'
    requestTurn(forward ? 'forward' : 'back')
  }

  /** 字号档位（与 PDF 顶栏缩放 select 同位置；Ctrl+滚轮可调出档位外的自定义值） */
  const FONT_SIZE_OPTIONS = [80, 90, 100, 110, 120, 130, 140, 160, 180, 200]
  /** 图片型书缩放档位（100 = 整页适合视口） */
  const ZOOM_OPTIONS = [50, 75, 100, 125, 150, 200]

  /** 图片型书（pre-paginated）顶栏下拉框为缩放，文字型书为字号 */
  const isImageLayout = computed(() => store.layout === 'pre-paginated')
  /** 图片型横向（左右翻页）：epub.js 用 iframe 渲染，页盒与截图需单独换算 */
  const isImageHorizontal = computed(() => isImageLayout.value && !isVertical.value)

  // —— AI 框选翻译（图片型横向）——
  // 没有 canvas：页盒取 iframe 内 img/svg 的矩形（fitPrePaginatedContents 把图片按 fit 尺寸
  // 居中在 iframe 里，直接用 iframe 矩形会让归一化坐标带上留白误差），位图走区域截图。
  interface AiPageBox {
    /** 真实页码：spine 索引 + 1，与图片型纵向共用同一条译文记录 */
    page: number
    /** 相对 .ai-stage 的定位（px） */
    left: number
    top: number
    width: number
    height: number
    /** 窗口坐标：区域截图用 */
    x: number
    y: number
  }

  const aiStageEl = ref<HTMLElement | null>(null)
  const aiPageBoxes = ref<AiPageBox[]>([])
  /** 门控可见性：翻页 / 卷曲动画期间不渲染译文框（与横向 PDF 同口径） */
  const aiOverlayVisible = ref(false)

  /** 页盒是否等价（0.5px 容差）：轮询高频调用，避免无谓重渲染 */
  function sameAiPageBoxes(a: AiPageBox[], b: AiPageBox[]): boolean {
    if (a.length !== b.length) return false
    return a.every((box, i) => {
      const o = b[i]
      return (
        box.page === o.page &&
        Math.abs(box.left - o.left) < 0.5 &&
        Math.abs(box.top - o.top) < 0.5 &&
        Math.abs(box.width - o.width) < 0.5 &&
        Math.abs(box.height - o.height) < 0.5
      )
    })
  }

  /** 从 rendition 的实时 iframe 读出每页图片盒（翻页 / 缩放 / 单双页切换后矩形全变） */
  function refreshAiPageBoxes(): void {
    aiOverlayVisible.value = !switching.value && !isTurnCurlActive()
    const stage = aiStageEl.value
    const rendition = store.getRendition()
    if (!stage || !rendition) {
      if (aiPageBoxes.value.length) aiPageBoxes.value = []
      return
    }
    const stageRect = stage.getBoundingClientRect()
    let contents: Contents[] = []
    try {
      // 类型声明写成单个 Contents，运行时为 Contents[]（同 bindRenditionEvents）
      contents = rendition.getContents() as unknown as Contents[]
    } catch {
      contents = []
    }
    const next: AiPageBox[] = []
    for (const c of contents) {
      const frame = c?.window?.frameElement as HTMLElement | null | undefined
      const el = c?.document?.querySelector('img, svg') as HTMLElement | null
      if (!frame || !el) continue
      const frameRect = frame.getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      if (!(rect.width > 0) || !(rect.height > 0)) continue
      // iframe 内的矩形是自身坐标系：加 iframe 偏移换成窗口坐标
      const x = frameRect.left + rect.left
      const y = frameRect.top + rect.top
      next.push({
        page: (c.sectionIndex ?? 0) + 1,
        left: x - stageRect.left,
        top: y - stageRect.top,
        width: rect.width,
        height: rect.height,
        x,
        y,
      })
    }
    if (!sameAiPageBoxes(aiPageBoxes.value, next)) aiPageBoxes.value = next
    // 翻走的那页不会再显示临时框：按挂载中的页裁剪（只在页集合变化时做，避免轮询里空转）
    const pagesKey = next.map((b) => b.page).join(',')
    if (pagesKey !== lastPrunedKey) {
      lastPrunedKey = pagesKey
      ai.prunePending(next.map((b) => b.page))
    }
  }

  /** 区域截图即该页位图：iframe 内容取不到 DOM 像素，只能由主进程合成 */
  async function captureAiPage(page: number): Promise<HTMLCanvasElement | null> {
    const box = aiPageBoxes.value.find((b) => b.page === page)
    if (!box) return null
    try {
      return await captureRegionToCanvas({ x: box.x, y: box.y, width: box.width, height: box.height })
    } catch {
      return null // 截图失败按「无位图」处理：放弃本次框选，不抛错
    }
  }

  /** 页盒轮询：epub.js 自行重建 iframe，没有可订阅的几何变更事件 */
  const AI_BOX_POLL_MS = 180
  let aiBoxTimer: ReturnType<typeof setInterval> | null = null
  /** 上次裁剪 pending 用的页集合：同一窗口内不重复写 store */
  let lastPrunedKey = ''

  function startAiBoxLoop(): void {
    if (aiBoxTimer) return
    refreshAiPageBoxes()
    aiBoxTimer = setInterval(refreshAiPageBoxes, AI_BOX_POLL_MS)
  }

  function stopAiBoxLoop(): void {
    if (aiBoxTimer) clearInterval(aiBoxTimer)
    aiBoxTimer = null
    lastPrunedKey = ''
    if (aiPageBoxes.value.length) aiPageBoxes.value = []
  }

  watch(
    isImageHorizontal,
    (on) => {
      if (on) startAiBoxLoop()
      else stopAiBoxLoop()
    },
    { immediate: true }
  )

  // 退出图片型（切回文字型书）：覆盖层随视图卸载，退出选词并清掉临时框
  watch(isImageLayout, (on) => {
    if (on) return
    ai.endSelect()
    ai.prunePending([])
  })

  /** 顶栏下拉当前值：图片型书取缩放，文字型书取字号（百分比整数） */
  const zoomValue = computed(() => (isImageLayout.value ? store.zoom : store.fontSize))

  /** 顶栏下拉选项：预置档位 + Ctrl+滚轮调出的档位外自定义值 */
  const zoomOptions = computed<SelectOption<number>[]>(() => {
    const presets = isImageLayout.value ? ZOOM_OPTIONS : FONT_SIZE_OPTIONS
    const options: SelectOption<number>[] = presets.map((value) => ({ value, label: `${value}%` }))
    if (!presets.includes(zoomValue.value)) {
      options.push({ value: zoomValue.value, label: t('reader.customZoom', { percent: zoomValue.value }) })
    }
    return options
  })

  function onZoomSelect(value: number) {
    if (store.layout === 'pre-paginated') store.setZoom(value)
    else store.setFontSize(value)
  }

  let wheelLock = false
  function onWheel(e: WheelEvent) {
    // 选词中不翻页 / 不缩放：拖框时页面跟着跳会取错区域
    if (ai.selecting) return
    if (e.ctrlKey || e.metaKey) {
      // Ctrl/Cmd+滚轮：图片型书缩放 / 文字型书字号步进（阻止浏览器页缩放）
      e.preventDefault()
      const delta = e.deltaY < 0 ? 10 : -10
      if (store.layout === 'pre-paginated') store.setZoom(store.zoom + delta)
      else store.setFontSize(store.fontSize + delta)
      return
    }
    // 纵向：滚动交给容器（文字型经 onFrameWheel / onRootWheel 转发），不做翻页
    if (isVertical.value) return
    if (wheelLock || Math.abs(e.deltaY) < 20) return
    wheelLock = true
    setTimeout(() => (wheelLock = false), 250)
    requestTurn(e.deltaY > 0 ? 'forward' : 'back')
  }

  /** epub.js 的滚动容器（连续流由 manager 创建在 .epub-area 内） */
  function epubScroller(): HTMLElement | null {
    return epubAreaEl.value?.querySelector<HTMLElement>('.epub-container') ?? null
  }

  /** 把滚轮增量转给 epub 容器的 scrollTop：iframe 内与热区覆盖层上都不会原生滚动 */
  function scrollEpubByWheel(e: WheelEvent): void {
    const container = epubScroller()
    if (!container) return
    container.scrollTop += normalizeWheelDelta(e, container.clientHeight)
  }

  /** 容器外的滚轮（两侧热区盖住容器）：文字型纵向下手动转发，否则滚轮在热区上无响应 */
  function onRootWheel(e: WheelEvent): void {
    if (!isVerticalText.value) return
    const target = e.target
    if (target instanceof HTMLElement && target.closest('.top-bar, .bottom-bar')) return
    const container = epubScroller()
    if (!container || (target instanceof Node && container.contains(target))) return
    scrollEpubByWheel(e)
  }

  function showBarsTemporarily(ms = 3000) {
    if (barsSuppressedByAi) return
    barsVisible.value = true
    if (hideTimer) clearTimeout(hideTimer)
    hideTimer = null
    // 下拉展开期间只保持可见、不启动隐藏计时：鼠标在触发器附近移动会反复调用本函数
    if (barsPinned) return
    hideTimer = setTimeout(() => (barsVisible.value = false), ms)
  }

  /** 下拉展开：锁定顶栏可见 */
  function pinBars() {
    barsPinned = true
    showBarsTemporarily()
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
  }

  let resizeTimer: ReturnType<typeof setTimeout> | null = null

  /** 按实测容器尺寸重排分页（resize 防抖后与全屏切换后共用） */
  function applyViewportResize(): void {
    // 尺寸变化令进行中的翻页编排失效（截图/冻结帧按旧尺寸）：作废队列消费并揭除冻结帧
    navigation.openSeq++
    navigation.pendingDelta = 0
    navigation.pendingJump = null
    navigation.clearBurstSession()
    navigation.discardTurn()
    navigation.navIndex = store.current?.index ?? null
    const area = epubAreaEl.value
    if (!area) return
    const rect = area.getBoundingClientRect()
    store.resize(rect.width, rect.height)
  }

  function onResize() {
    if (resizeTimer) clearTimeout(resizeTimer)
    // 防抖后按新视口重排分页
    resizeTimer = setTimeout(applyViewportResize, 200)
  }

  /**
   * 全屏切换后修复画面：请主进程复位页面缩放（消除整层被缩放），再按实测尺寸重建视图。
   * 与 PDF 阅读器同一套口径，见清晰度修复设计方案 §7.3。
   */
  watch(isFullscreen, async () => {
    if (SHARPNESS_FIX.fullscreenRepaint) {
      await doubleRaf() // 等窗口合成器把新尺寸提交给渲染进程
      void ipc.window.resetPageScale().catch(() => undefined)
      if (SHARPNESS_FIX.layerRebuild) forceRepaint(epubAreaEl.value)
    }
    applyViewportResize()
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
    // 去重：iframe window 直挂与 rendition re-emit 可能先后到达同一个事件对象
    if (handledKeyEvents.has(e)) return
    handledKeyEvents.add(e)
    const target = e.target as HTMLElement
    // 只让位导航键：拖过滑块后焦点留在 input 上时，A / F 等快捷键仍应生效
    const inField =
      target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA'
    if (inField && FORM_NAV_KEYS.has(e.key)) {
      return
    }
    // 面板开关必须排除 Alt：Ctrl+Alt+Shift+D 是清晰度采样，否则会被这里先吃掉
    if (e.ctrlKey && e.shiftKey && !e.altKey && (e.key === 'D' || e.key === 'd')) {
      e.preventDefault()
      showDiag.value = !showDiag.value
      return
    }
    // 清晰度采样：Ctrl+Alt+Shift+D（生产可用；结果写主进程日志，DEV 下追加到诊断面板）
    if (e.ctrlKey && e.altKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
      e.preventDefault()
      sampleReaderSharpness({
        // 纵向：canvas 在 .page-area 内的滚动视图里（epub-area 为空壳）；横向：引擎渲染在 epub-area 内
        container: isVertical.value ? pageAreaEl.value : epubAreaEl.value,
        zoomMode: isImageLayout.value ? 'epub-image' : 'epub-text',
        // 纵向强制单列，不存在跨页组
        doublePage: isVertical.value ? false : store.spread === 'always',
      })
      return
    }
    switch (e.key) {
      case 'ArrowRight':
        requestTurn('forward')
        break
      case 'ArrowLeft':
        requestTurn('back')
        break
      case 'ArrowDown':
        requestTurn('forward')
        break
      case 'ArrowUp':
        requestTurn('back')
        break
      case ' ':
        requestTurn(e.shiftKey ? 'back' : 'forward')
        break
      case 'PageDown':
        requestTurn('forward')
        break
      case 'PageUp':
        requestTurn('back')
        break
      case 'Home':
        void requestJump(0)
        break
      case 'End':
        void requestJump(Math.max(0, totalPages.value - 1))
        break
      case '=':
      case '+':
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          if (store.layout === 'pre-paginated') store.setZoom(store.zoom + 10)
          else store.setFontSize(store.fontSize + 10)
        }
        break
      case '-':
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          if (store.layout === 'pre-paginated') store.setZoom(store.zoom - 10)
          else store.setFontSize(store.fontSize - 10)
        }
        break
      case 'd':
      case 'D':
        // 文字型纵向为单列：双页切换无意义（store 内亦为空操作）
        if (!isVerticalText.value) store.toggleSpread()
        break
      case 'r':
      case 'R':
        cycleDirection()
        break
      case 'f':
      case 'F':
        void toggleFullscreen()
        break
      case 'a':
      case 'A':
        // 仅图片型书（横向 / 上→下）挂了覆盖层：文字型没有稳定页边界，按了必须给反馈，
        // 否则与「快捷键失效」无法区分
        if (!isImageLayout.value) {
          showAiNotice(t('ai.textUnsupported'))
          break
        }
        if (!aiReady.value) showAiNotice(t('ai.disabledTip'))
        else toggleAiSelect()
        break
      case 'Escape': {
        // 与 PDF 共用同一优先级：选词 > 全屏 > 返回文库
        const action = resolveReaderEsc({
          selecting: ai.selecting,
          fullscreen: isFullscreen.value,
          justExitedFullscreen: exitedFullscreenRecently(),
        })
        if (action === 'exitAiSelect') ai.endSelect()
        else if (action === 'exitFullscreen') void exitFullscreen()
        else goBack()
        break
      }
    }
  }

  return { t, toggleFullscreen, isDev, store, ai, prevBookId, nextBookId, switchBook, goBack, barsVisible, tipAnchor, tipText, tipPlacement, tipAlign, closeTip, openFullscreenTip, openZoomTip, openSeekTip, openDirectionTip, openSpreadTip, loadError, switching, epubAreaEl, pageAreaEl, rootEl, diagLines, showDiag, bookTitle, aiReady, hasAiRecords, aiMenuRef, aiNotice, onAiButton, onAiHideAll, onAiCollapseAll, onAiExpandAll, aiBookTitle, openAiTip, totalPages, locationLabel, atEnd, DIRECTION_OPTIONS, isVerticalText, isVerticalImage, verticalRef, verticalSource, verticalSizing, initialVerticalPage, requestTurn, sliderIndex, onSlideInput, onSlideChange, onVerticalPageChange, onVerticalStep, onDirectionSelect, onHotzoneClick, isImageLayout, isImageHorizontal, aiStageEl, aiPageBoxes, aiOverlayVisible, captureAiPage, zoomValue, zoomOptions, onZoomSelect, onRootWheel, pinBars, unpinBars, onMouseMove }
}
