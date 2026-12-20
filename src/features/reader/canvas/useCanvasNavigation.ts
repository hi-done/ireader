import { nextTick } from 'vue'

import { useReaderStore } from '../stores/reader'

import { getFromCache } from './pageCache'

import { SINGLE_TURN_DURATION_MS } from '../animation/pageCurl'
import { BURST_SETTLE_MS, canReplayBurst, PDF_ANIM_BUDGET_MS, TurnPolicy } from '../animation/turnPolicy'

import { cancelTurnCurl, isTurnCurlActive, playTurnCurl } from '../animation/turnAnimator'
import { attachTurnCover, doubleRaf, isTurnCoverActive, removeTurnCover } from '../animation/turnCover'

import { onScopeDispose, type ComputedRef, type Ref } from 'vue'
import type VerticalScrollView from '../components/VerticalScrollView.vue'
import type { useCanvasRendering } from './useCanvasRendering'
export function useCanvasNavigation(options: {
  rootEl: Ref<HTMLElement | null>
  pageAreaEl: Ref<HTMLElement | null>
  pageContentEl: Ref<HTMLElement | null>
  canvasEls: Ref<(HTMLCanvasElement | null)[]>
  currentDisplayPages: ComputedRef<number[]>
  isVertical: ComputedRef<boolean>
  rendering: ReturnType<typeof useCanvasRendering>
  reducedMotion: boolean
  holdAiOverlay: () => void
  releaseAiOverlay: () => void
  playTurnCurlHoldingAi: (options: Parameters<typeof playTurnCurl>[0]) => void
  isVerticallyScrollable: () => boolean
  resetPageScroll: (anchor: 'top' | 'bottom') => void
  verticalRef: Ref<InstanceType<typeof VerticalScrollView> | null>
}) {
  const reader = useReaderStore()
  const { rootEl, pageAreaEl, pageContentEl, canvasEls, currentDisplayPages, isVertical, rendering,
    reducedMotion, holdAiOverlay, releaseAiOverlay, playTurnCurlHoldingAi, isVerticallyScrollable,
    resetPageScroll, verticalRef } = options
  const { cacheSignature, blit, renderCurrentSpread, cancelPrefetch } = rendering

  // —— 翻页动画（仿真纸张卷曲，turnAnimator 单例）——
  /** 屏幕当前已绘制页组（动画基准）；null = 尚未绘制 */
  let shown: { index: number; firstPage: number; navCount: number } | null = null

  /** 请求世代号：新请求到达即递增，旧轮次在检查点退出 */
  let turnGen = 0

  /** 书本已打开并完成首帧渲染 */
  let bookReady = false

  const policy = new TurnPolicy()

  // 连翻补播会话：连翻首帧快照 + 起点页，停手后补播唯一一次卷曲（与滑块松手补播同构）。
  // 首帧快照同时充当「补播遮罩」：连翻期把阅读区冻结在起点画面，避免先闪目标页再播旧页卷曲
  let burstFromSnap: HTMLCanvasElement | null = null

  let burstFromViewport: boolean | null = null

  let burstStartIndex: number | null = null

  let burstSettleTimer: ReturnType<typeof setTimeout> | null = null

  /** 会话级译文框门控是否已持有（遮罩期译文框不得浮在冻结画面上） */
  let burstAiHeld = false

  /** 拖动中零渲染：整组缓存命中才贴图（邻页微调仍实时跟随），否则保持当前画面。
   *  跨多页拖动时每轮目标组全缓存 miss，若照常渲染会堆积大量无法取消的
   *  pdf.js 渲染任务（每次都用新建离屏 canvas，重入取消永不触发），导致长时间卡顿 */
  function renderSliderFrame(): void {
    const bookId = reader.bookId
    if (bookId == null) return
    const sig = cacheSignature()
    const snaps = currentDisplayPages.value.map((p) => getFromCache(bookId, p, sig))
    if (!snaps.every(Boolean)) return
    snaps.forEach((s, i) => {
      const d = canvasEls.value[i]
      if (d && s) blit(s, d, false)
    })
  }

  /**
   * 翻页入口：门控必须【同步】进入。本函数由 currentDisplayPages 的 pre-watch 调用，
   * 早于新页 DOM 更新——若等到渲染完再淡出，新页的框会先完整画一帧再消失（闪烁）。
   * 整轮过程持有门控，卷曲动画由 playTurnCurlHoldingAi 另行加持有，
   * 因此计数归零 = 「渲染落定且动画结束」，此时才开始 100ms 停留计时。
   */
  async function runTurnPass(): Promise<void> {
    if (isVertical.value || !bookReady) return
    holdAiOverlay()
    try {
      await runTurnPassInner()
    } finally {
      releaseAiOverlay()
    }
  }

  /** 单轮翻页：世代号保证「最新请求胜出」，旧轮次在每个 await 检查点静默退出 */
  async function runTurnPassInner(): Promise<void> {
    // 上→下：纵向连续滚动由 VerticalScrollView 接管，不进入 policy / 快照 / 卷曲管线
    if (isVertical.value) return
    const gen = ++turnGen
    if (!bookReady) return // 开书首帧由 openBook 负责
    const startedAt = performance.now()
    const index = reader.currentIndex
    if (!reader.spreads[index]) {
      // 页组不存在 = 不会再有连翻轮次来重新计时：遮罩必须就地揭除，否则画面永久冻结
      clearBurstSession()
      return
    }

    cancelPrefetch() // 连翻时不给预取抢主线程

    // 滑块兜底：change 丢失时 1s 后自动退出拖动态（现有 sliderUntil 只在旧判定里读过，实际未生效）
    if (sliderActive && Date.now() > sliderUntil) sliderActive = false
    if (sliderActive) {
      renderSliderFrame()
      return
    }

    // 任何轮次（翻页、模式/方向切换、缩放重排）都先揭除旧覆盖层：
    // 旧卷曲的几何与像素已过期，绝不允许跨轮次残留
    const wasAnimating = isTurnCurlActive() // 揭除前取样，供策略判定「连翻」
    cancelTurnCurl()

    const isPageTurn = !!shown && reader.navCount !== shown.navCount
    const indexDelta = shown ? index - shown.index : 0
    const decision = policy.decide({
      now: startedAt,
      isPageTurn,
      indexDelta,
      animating: wasAnimating,
      reducedMotion,
      dragging: false,
    })

    const viewport = decision.mode === 'animate' ? isVerticallyScrollable() : false
    // 恢复正常单次翻页 / 非翻页轮次（模式切换、方向切换、缩放重排）：上一段连翻序列已结束，
    // 残留会话与遮罩不得跨段生效——这些轮次不会再 scheduleBurstSettle，遮罩会永久停留
    if (decision.mode === 'animate' || !decision.burst) clearBurstSession()
    // 瞬切路径不做任何全屏快照：连翻卡顿主要来自每轮两张全屏合成
    const fromSnap = decision.mode === 'animate' ? snapshotForTurn(viewport) : null
    // 连翻首帧：瞬切路径仅此一次合成快照（10~30ms），供停手后补播唯一一次卷曲
    if (decision.mode === 'snap' && decision.burst && burstStartIndex == null) {
      const burstViewport = isVerticallyScrollable()
      burstFromSnap = snapshotForTurn(burstViewport)
      burstFromViewport = burstViewport
      burstStartIndex = shown?.index ?? reader.currentIndex
      // 先遮后渲染：起点画面贴到阅读区上，瞬切结果在遮罩之下更新，目标页不会提前露出
      coverBurstStart(burstViewport, burstFromSnap)
    }

    await nextTick()
    // 渲染闸门：等上一轮真实渲染结束再按世代号判定。连点期间被更新的轮次直接退出，
    // 不再渲染中间页——pdf.js 任务不可取消，串行后真正执行的只有首、末两页
    await rendering.waitForIdle()
    if (gen !== turnGen) return // 更新请求已接管：不做任何收尾动作
    // 新页即将上屏：入口已在门控中，这里只负责渲染（隐藏由 runTurnPass 的 finally 收口）
    const painted = await renderCurrentSpread({ fade: !decision.burst })
    if (gen !== turnGen || !painted) return

    // 每轮连翻渲染完成后重置停手计时；到期且无新轮次才补播
    if (decision.burst) scheduleBurstSettle(gen)
    // 翻页落点：前进置顶、后退置底；模式/方向切换不改变当前滚动位置
    if (isPageTurn) resetPageScroll(indexDelta > 0 ? 'top' : 'bottom')
    // 目标页就绪超预算：迟到的动画与输入脱节，直接显示更跟手
    if (!fromSnap || performance.now() - startedAt > PDF_ANIM_BUDGET_MS) return

    const target = viewport ? pageAreaEl.value : pageContentEl.value
    const toSnap = target ? snapshotForTurn(viewport) : null
    if (!toSnap || !target || !rootEl.value) return

    playTurnCurlHoldingAi({
      singlePage: reader.mode === 'single',
      container: rootEl.value,
      target,
      from: fromSnap,
      to: toSnap,
      fromRight: (indexDelta > 0) === (reader.direction === 'ltr'),
      duration: SINGLE_TURN_DURATION_MS,
      zIndex: 1, // 低于控制栏（z3）：翻页动画不遮挡顶部/底部工具栏
    })
  }

  /** 连翻补播遮罩上屏 + 译文框会话级门控：起点画面盖住阅读区，瞬切渲染在遮罩之下更新 */
  function coverBurstStart(viewport: boolean, fromSnap: HTMLCanvasElement | null): void {
    const root = rootEl.value
    const target = viewport ? pageAreaEl.value : pageContentEl.value
    if (!root || !target || !fromSnap) return // 合成失败：无遮罩 → 闸门拒绝补播，退化为纯瞬切
    attachTurnCover({ container: root, target, canvas: fromSnap, owner: 'burst' })
    if (!burstAiHeld) {
      burstAiHeld = true
      holdAiOverlay() // 遮罩下 DOM 已是新页，译文框浮上来会与新底图错位
    }
  }

  /** 释放会话级译文框门控（幂等）：遮罩揭除后才允许译文框重新淡入 */
  function releaseBurstAiHold(): void {
    if (!burstAiHeld) return
    burstAiHeld = false
    releaseAiOverlay()
  }

  /** 停手计时：每轮连翻渲染完成后重置；到期且无新轮次才补播（新输入会再次重置） */
  function scheduleBurstSettle(gen: number): void {
    if (burstSettleTimer) clearTimeout(burstSettleTimer)
    burstSettleTimer = setTimeout(() => {
      burstSettleTimer = null
      if (gen !== turnGen) return // 新轮次接管：由它重新计时，不清会话
      // 最后一轮渲染未落定 / 已退出拖动态：放弃，避免用旧画面卷曲
      if (!bookReady || sliderActive || shown?.index !== reader.currentIndex) {
        clearBurstSession()
        return
      }
      finishBurstCurl()
    }, BURST_SETTLE_MS)
  }

  /** 停手补播：用连翻首帧卷到最终页（不导航；页面已由瞬切轮次渲染到位） */
  function finishBurstCurl(): void {
    // 先读走会话快照并清字段：遮罩要留到卷曲首帧画出后才揭，不能走带揭罩的会话清理
    const fromSnap = burstFromSnap
    const startIndex = burstStartIndex
    const viewport = burstFromViewport
    burstFromSnap = null
    burstFromViewport = null
    burstStartIndex = null
    if (startIndex == null || viewport == null) {
      clearBurstSession()
      return
    }
    const finalIndex = reader.currentIndex
    const target = viewport ? pageAreaEl.value : pageContentEl.value
    const toSnap = viewport != null ? snapshotForTurn(viewport) : null
    if (
      !rootEl.value ||
      !target ||
      !toSnap ||
      !fromSnap ||
      !canReplayBurst({
        tokenValid: true, // 新轮次已由 scheduleBurstSettle 的 gen 校验拦截
        reducedMotion,
        hasSnapshot: true,
        covered: isTurnCoverActive(),
        startIndex,
        finalIndex,
        startCfi: null, // PDF 以页组索引判重
        finalCfi: null,
        queueBusy: false, // PDF 无队列，新轮次由 gen 拦截
        pendingDelta: 0,
        curlActive: isTurnCurlActive(),
        dragging: sliderActive,
      })
    ) {
      // 拒绝补播：立即揭罩（遮罩内容即当前页，揭除无视觉跳变）
      removeTurnCover('burst', fromSnap ?? undefined)
      releaseBurstAiHold()
      return
    }
    const dir: 'forward' | 'back' = finalIndex > startIndex ? 'forward' : 'back'
    playTurnCurlHoldingAi({
      singlePage: reader.mode === 'single',
      container: rootEl.value,
      target,
      from: fromSnap,
      to: toSnap,
      fromRight: (dir === 'forward') === (reader.direction === 'ltr'),
      zIndex: 1, // 低于控制栏 z3，与主翻页 / 滑块补播一致
    })
    // 卷曲首帧已画出起点全幅 → 双 rAF 后揭罩（带画布身份校验，绝不揭后续新会话的遮罩）
    void doubleRaf().then(() => {
      removeTurnCover('burst', fromSnap)
      releaseBurstAiHold()
    })
  }

  /** 清空连翻补播会话（换书 / 窗口尺寸变化 / 滑块接管 / 卸载）：会话结束必揭罩，否则画面永久冻结 */
  function clearBurstSession(): void {
    if (burstSettleTimer) {
      clearTimeout(burstSettleTimer)
      burstSettleTimer = null
    }
    burstFromSnap = null
    burstFromViewport = null
    burstStartIndex = null
    removeTurnCover('burst')
    releaseBurstAiHold()
  }

  /** 将当前显示画面合成为一张快照。
   *  viewport=true：以 .page-area 可视区为裁剪框，只保留当前可见切片（含滚动偏移），黑底填充；
   *  viewport=false：沿用 .page-content 显示盒坐标系（双页含两页，含 dpr 物理像素）。
   *  几何取自各 canvas 的实际显示矩形（getBoundingClientRect）而非 style 尺寸——
   *  快照必须复刻“用户实际看到的画面”，CSS 居中/滚动等布局结果都被如实包含 */
  function snapshotForTurn(viewport: boolean): HTMLCanvasElement | null {
    const frame = viewport ? pageAreaEl.value : pageContentEl.value
    if (!frame) return null
    // 遍历当前仍挂载的 canvas，而不是按新页组长度索引：页组数量变化时旧 DOM 仍在
    const list = canvasEls.value.filter(
      (c): c is HTMLCanvasElement => !!c && c.isConnected && c.width > 0
    )
    if (!list.length) return null

    const dpr = window.devicePixelRatio || 1
    const frameRect = frame.getBoundingClientRect()
    const cssW = frameRect.width
    const cssH = frameRect.height

    const snap = document.createElement('canvas')
    snap.width = Math.max(1, Math.round(cssW * dpr))
    snap.height = Math.max(1, Math.round(cssH * dpr))
    snap.style.width = `${cssW}px`
    snap.style.height = `${cssH}px`
    const sctx = snap.getContext('2d')
    if (!sctx) return null

    if (viewport) {
      // 阅读区背景为黑色：横向留白不透出新页内容
      sctx.fillStyle = '#000'
      sctx.fillRect(0, 0, snap.width, snap.height)
    }

    // 每页按其实际显示矩形贴入（相对裁剪框坐标）：越界部分由画布自动裁剪
    for (const c of list) {
      const rect = c.getBoundingClientRect()
      sctx.drawImage(
        c,
        (rect.left - frameRect.left) * dpr,
        (rect.top - frameRect.top) * dpr,
        rect.width * dpr,
        rect.height * dpr
      )
    }
    return snap
  }

  // 滑块拖动状态（声明在 blit 之前供其读取）：拖动期间贴图跳过淡入，避免高频闪烁
  let sliderActive = false

  let sliderUntil = 0

  let slideFromSnap: HTMLCanvasElement | null = null

  let slideDir: 'forward' | 'back' | null = null

  /** 起点快照是否用了视口裁剪：决定松手后 to 快照与卷曲目标 */
  let slideFromViewport = false

  // 滑块交互：拖动期间（input）无条件瞬切跟随，不叠动画；松手（change）后重演一次
  // 从最后瞬切前画面到目标画面的翻页动画——全程只有松手这一次动画。
  // 状态声明在 blit 之前；sliderActive 是精确状态而非时间窗：慢速拖动间隔再长也不会漏出动画；
  // sliderUntil 仅作 change 意外丢失时的兜底恢复
  function onSlide(e: Event) {
    const idx = Number((e.target as HTMLInputElement).value)
    if (idx === reader.currentIndex) return
    // 纵向：拖动即滚到目标行顶部，不截快照、不进入动画
    if (isVertical.value) {
      const spread = reader.spreads[idx]
      if (spread) verticalRef.value?.scrollToPage(spread.firstPage)
      return
    }
    // 拖动接管：连翻补播会话作废，松手只补播滑块自己的那一次
    clearBurstSession()
    // 记录瞬切前画面、方向与快照模式，供松手时播放唯一一次动画
    slideDir = idx > reader.currentIndex ? 'forward' : 'back'
    const viewport = isVerticallyScrollable()
    const snap = snapshotForTurn(viewport)
    if (snap) {
      slideFromSnap = snap
      slideFromViewport = viewport
    }
    cancelTurnCurl() // 拖动即揭除在播卷曲，避免覆盖层遮住跟随画面
    sliderActive = true
    sliderUntil = Date.now() + 1000 // 兜底：change 丢失时 1s 后恢复动画
    reader.goTo(idx)
  }

  function onSlideEnd() {
    // 纵向无松手补播
    if (isVertical.value) return
    const fromSnap = slideFromSnap
    const dir = slideDir
    const viewport = slideFromViewport
    slideFromSnap = null
    slideDir = null
    if (!sliderActive) return
    void finishSlide(fromSnap, dir, viewport)
  }

  /** 松手收尾：先等目标组渲染完成（仍处拖动态、贴图无淡入），再复位落点并播唯一一次卷曲。
   *  即使没有起点快照或系统减弱动态效果，也必须完成渲染与复位，不能停留在旧页/旧滚动位置 */
  async function finishSlide(
    fromSnap: HTMLCanvasElement | null,
    dir: 'forward' | 'back' | null,
    viewport: boolean
  ) {
    const idx = reader.currentIndex
    await renderCurrentSpread({ fade: false }) // 序号机制会作废拖动中遗留的旧渲染循环
    if (reader.currentIndex !== idx) return // 期间用户又拖动，交给新一轮流程
    sliderActive = false
    sliderUntil = 0
    resetPageScroll(dir === 'back' ? 'bottom' : 'top')
    if (!fromSnap || !dir || reducedMotion || !rootEl.value) return
    const target = viewport ? pageAreaEl.value : pageContentEl.value
    if (!target) return
    const toSnap = snapshotForTurn(viewport)
    if (!toSnap) return
    const fromRight = (dir === 'forward') === (reader.direction === 'ltr')
    playTurnCurlHoldingAi({
      singlePage: reader.mode === 'single',
      container: rootEl.value,
      target,
      from: fromSnap,
      to: toSnap,
      fromRight,
      zIndex: 1, // 低于控制栏（z3）：翻页动画不遮挡顶部/底部工具栏
    })
  }
  onScopeDispose(() => { turnGen++; bookReady = false; clearBurstSession(); cancelTurnCurl() })
  return {
    get shown() { return shown }, set shown(value: typeof shown) { shown = value },
    get turnGen() { return turnGen }, set turnGen(value: typeof turnGen) { turnGen = value },
    get bookReady() { return bookReady }, set bookReady(value: typeof bookReady) { bookReady = value },
    get sliderActive() { return sliderActive }, set sliderActive(value: typeof sliderActive) { sliderActive = value },
    policy, runTurnPass, clearBurstSession, onSlide, onSlideEnd,
  }
}
