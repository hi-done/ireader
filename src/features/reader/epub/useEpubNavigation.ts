import { useSettingsStore } from '../../settings/stores/settings'
import { captureComic, comicTurn } from './comicTurn'
import { ref, watch } from 'vue'
import type VerticalScrollView from '../components/VerticalScrollView.vue'

import { useEpubReaderStore } from '../stores/epubReader'

import { captureRegionToCanvas } from '../../../shared/platform/capture'
import { pushNavDiag, waitViewsSettled } from './epub'

import { SINGLE_TURN_DURATION_MS } from '../animation/pageCurl'
import { cancelTurnCurl, isTurnCurlActive, playTurnCurl } from '../animation/turnAnimator'
import { attachTurnCover, doubleRaf, removeTurnCover } from '../animation/turnCover'
import { BURST_COVER_TIMEOUT_MS, BURST_SETTLE_MS, canReplayBurst, pickEpubAnimBudget, TurnPolicy } from '../animation/turnPolicy'

import { isFullscreen } from '../../../shared/platform/fullscreen'

import { onScopeDispose, type ComputedRef, type Ref } from 'vue'
export function useEpubNavigation(options: {
  rootEl: Ref<HTMLElement | null>
  epubAreaEl: Ref<HTMLElement | null>
  isVertical: ComputedRef<boolean>
  totalPages: ComputedRef<number>
  reducedMotion: boolean
  isVerticalImage: ComputedRef<boolean>
  isVerticalText: ComputedRef<boolean>
  verticalRef: Ref<InstanceType<typeof VerticalScrollView> | null>
}) {
  const store = useEpubReaderStore()
  const { rootEl, epubAreaEl, isVertical, totalPages, reducedMotion, isVerticalImage, isVerticalText, verticalRef } = options
  const settings = useSettingsStore()

  function comicRendition() {
    const effect = settings.settings.pageTurnEffect
    return store.layout === 'pre-paginated' && (effect === 'flip3d' || effect === 'fold3d')
      ? store.getRendition() : null
  }

  async function captureStart(area: HTMLElement) {
    const rect = area.getBoundingClientRect()
    const rendition = comicRendition()
    const frame = rendition && captureComic(rendition, rect)
    return frame ?? captureRegionToCanvas({ x: rect.left, y: rect.top, width: rect.width, height: rect.height })
  }

  function turnFrames(area: HTMLElement, from: HTMLCanvasElement) {
    const rendition = comicRendition()
    return (rendition && comicTurn(rendition, area.getBoundingClientRect(), from, store.spread === 'none')) ?? { from }
  }

  // —— 翻页动画编排：截图冻结帧遮盖 epub.js 重建过程 + 复用 pageCurl 卷曲层 ——
  // 净位移队列：输入只累加 pendingDelta，由单一消费者串行执行，连翻合并为一次到位
  let pendingDelta = 0
  /**
   * 显式跳转目标（滑块 / Home / End）：与 pendingDelta 量纲分离（目标索引 vs 翻页次数），
   * 优先消费且强制瞬切，避免与连翻净位移相加导致跳错页
   */
  let pendingJump: number | null = null
  /** 进行中的队列消费（串行，杜绝导航重叠）；重入复用同一 Promise */
  let drainPromise: Promise<void> | null = null
  /** 权威页索引：由队列推演，每次导航后以 relocated 校正 */
  let navIndex: number | null = null
  /** 换书 / 尺寸变化 / 卸载时递增，旧流程在检查点退出 */
  let openSeq = 0
  /** 连续翻页判定：连翻瞬切、停手后恢复动画 */
  const policy = new TurnPolicy()
  // 连翻补播会话：记录连翻序列起点与首帧快照，停手后补播唯一一次卷曲（与滑块松手补播同构）。
  // 首帧快照同时充当「补播遮罩」：连翻期把阅读区冻结在起点画面，避免先闪目标页再播旧页卷曲
  let burstStartIndex: number | null = null
  let burstStartCfi: string | null = null
  let burstFrom: HTMLCanvasElement | null = null
  /** 本会话遮罩是否已上屏；false = 截图失败/超时/减弱动态 → 补播闸门拒绝 */
  let burstCovered = false
  let burstSettleTimer: ReturnType<typeof setTimeout> | null = null

  // 外部定位变化（切版式/方向/字号/缩放重分页等）时同步权威页索引；
  // 队列消费期间（drainPromise 非空）由 jumpTo/animatedTurn 自行校正，避免竞态覆盖推演值
  watch(
    () => store.current?.index,
    (idx) => {
      if (idx != null && drainPromise === null) navIndex = idx
    }
  )

  /** 双 rAF 复用 turnCover.doubleRaf（卷曲首帧画出后揭罩，避免露出遮罩下的新页） */

  /**
   * 等一次 relocated 事件（store.current 已刷新后 resolve）；超时兜底不阻断。
   * epubjs 的 next()/prev()/display() Promise 在 reportLocation 的 rAF 回调（emit relocated）
   * 之前就 resolve，await 导航返回时 store.current 仍是旧值，直接做 CFI 比对会把正常翻页
   * 误判为「无位移」而静默跳过动画——位移判定前必须先等此事件
   */
  function waitNextRelocated(timeoutMs = 500): Promise<void> {
    const r = store.getRendition()
    if (!r) return Promise.resolve()
    return new Promise((resolve) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const finish = () => {
        if (settled) return
        settled = true
        r.off('relocated', finish)
        if (timer) clearTimeout(timer)
        resolve()
      }
      timer = setTimeout(finish, timeoutMs)
      r.on('relocated', finish)
    })
  }

  /** 单次动画的冻结帧上屏：遮罩几何 / 层级 / 幂等揭除统一由 turnCover 管理 */
  function attachFreeze(container: HTMLElement, area: HTMLElement, from: HTMLCanvasElement) {
    attachTurnCover({ container, target: area, canvas: from, owner: 'turn' })
  }

  /** 取消进行中的卷曲并揭除单次动画的冻结帧（作废流程后的统一清理）；绝不揭连翻遮罩 */
  function discardTurn() {
    cancelTurnCurl() // 底层页面已是动画终点；内部同步兑现 done，唤醒等待中的队列
    removeTurnCover('turn')
  }

  /** 夹取到有效页范围；总页数未知（locations 未就绪）时只保证非负，边界交给 epub.js */
  function clampPageIndex(index: number): number {
    const total = totalPages.value
    return total > 0 ? Math.min(Math.max(index, 0), total - 1) : Math.max(index, 0)
  }

  /** 翻页入口：只记账，由队列串行消费（连翻净位移合并） */
  function requestTurn(dir: 'forward' | 'back'): void {
    if (!store.ready) return
    // 纵向：无卷曲、无冻结帧，图片型滚一行、文字型翻一屏（连续流按视口高滚动）
    const delta = dir === 'forward' ? 1 : -1
    if (isVerticalImage.value) {
      verticalRef.value?.step(delta)
      return
    }
    if (isVerticalText.value) {
      void (delta > 0 ? store.next() : store.prev())
      return
    }
    pendingDelta += delta
    // 新输入推迟补播：停手计时从最后一次输入重新开始（会话保留，继续累计）
    if (burstSettleTimer) clearTimeout(burstSettleTimer)
    // 卷曲在播：立即揭除（底层已是动画终点），让队列尽快消费本次输入
    if (isTurnCurlActive()) discardTurn()
    void drainTurns()
  }

  /** 显式跳转（滑块节流跳页 / Home / End）：并入队列串行执行且强制瞬切；返回「队列已空闲」 */
  function requestJump(index: number): Promise<void> {
    if (!store.ready) return Promise.resolve()
    // 纵向：滚到目标位置即可，不进入动画队列（无快照 / 无卷曲）
    if (isVerticalImage.value) {
      verticalRef.value?.scrollToPage(store.alignToSpread(clampPageIndex(index)))
      return Promise.resolve()
    }
    if (isVerticalText.value) {
      return store.goTo(clampPageIndex(index)).then(() => {
        navIndex = store.current?.index ?? navIndex
      })
    }
    // 显式跳转不补播：滑块有独立会话，Home / End 直接到位
    clearBurstSession()
    const from = navIndex ?? store.current?.index ?? 0
    // 目标先夹取再对齐组首：双页模式下组内第二页也落到组首，避免 display 后配对错位
    const target = store.alignToSpread(clampPageIndex(index))
    // 显式跳转优先于连翻：清空未消费的翻页次数，避免两个量纲叠加跳错
    pendingDelta = 0
    pendingJump = target !== store.alignToSpread(from) ? target : null
    // 跳转即刻生效：揭除在播卷曲（底层已是动画终点），不等 450ms 播完
    if (isTurnCurlActive()) discardTurn()
    return drainTurns()
  }

  /** 串行消费队列：重入复用同一 Promise，调用方可安全 await「队列空闲」 */
  function drainTurns(): Promise<void> {
    if (!drainPromise) {
      const token = openSeq
      drainPromise = doDrainTurns(token).finally(() => {
        drainPromise = null
        // 换书/尺寸抖动期间的新输入兜底，绝不丢步
        if (pendingJump !== null || pendingDelta !== 0) void drainTurns()
      })
    }
    return drainPromise
  }

  async function doDrainTurns(token: number): Promise<void> {
    while (token === openSeq && (pendingJump !== null || pendingDelta !== 0)) {
      // 显式跳转优先：滑块 / Home / End 直接到位，瞬切且不参与连翻判定
      if (pendingJump !== null) {
        const target = pendingJump
        pendingJump = null
        const from = navIndex ?? store.current?.index ?? 0
        const effective = target - from
        navIndex = target
        if (effective === 0) continue // 已在目标组：不导航、不动画
        try {
          await jumpToIndex(target, token)
        } catch (e) {
          if (token === openSeq) navIndex = store.current?.index ?? navIndex
          console.error('[epub] 跳页失败', e)
        }
        continue
      }

      const delta = pendingDelta
      pendingDelta = 0
      const from = navIndex ?? store.current?.index ?? 0
      // 图片型双页按跨页组推演，其余按页推演（store 内部夹取到有效范围）
      const target = store.turnTarget(from, delta)
      const effective = target - from
      navIndex = target
      if (effective === 0) {
        // 首/尾无位移也须重置停手计时：requestTurn 已清掉计时器，漏掉会让遮罩永久停留
        if (burstStartIndex != null) scheduleBurstSettle(token)
        continue
      }
      pushNavDiag(`[spread] turn from=${from} delta=${delta} target=${target}`)

      const decision = policy.decide({
        now: performance.now(),
        isPageTurn: true,
        // 动画判定用翻页次数：双页一次翻页的 section 位移是 2，
        // 沿用 effective 会被误判为连翻、单次翻页永远瞬切
        indexDelta: delta,
        animating: isTurnCurlActive(),
        reducedMotion,
        dragging: sliderDragging,
      })
      if (decision.mode === 'animate' && Math.abs(delta) === 1) {
        // 恢复正常单次翻页：上一段连翻序列已结束，残留会话不得跨段生效
        clearBurstSession()
        try {
          await animatedTurn(delta, token)
        } catch (e) {
          // 单轮动画/导航异常不拖垮队列：清理覆盖层并以引擎实际落点校正后继续消费
          discardTurn()
          if (token === openSeq) navIndex = store.current?.index ?? navIndex
          console.error('[epub] 动画翻页失败', e)
        }
      } else {
        discardTurn()
        // 非连翻瞬切（减弱动态 / 拖动）：上一段连翻序列已结束，遮罩不得跨段残留
        if (!decision.burst) clearBurstSession()
        // 连翻首帧：先截起点画面并上屏遮罩，再导航——顺序反了就会先露出目标页
        if (decision.burst) {
          const covered = await coverBurstStart(from, token)
          if (!covered) clearBurstSession() // 无遮罩不补播，退化为纯瞬切
        }
        try {
          await jumpTo(target, delta, token)
        } catch (e) {
          if (token === openSeq) navIndex = store.current?.index ?? navIndex
          console.error('[epub] 跳页失败', e)
        }
        // 每轮连翻瞬切后重置停手计时；到期且队列空闲才补播唯一一次卷曲
        if (decision.burst) scheduleBurstSettle(token)
      }
    }
  }

  /**
   * 连翻会话首帧：切断点画面并**先上屏遮罩**，再由调用方导航。
   * 必须「先遮后导」：不等待截图就导航，目标页会先露出，停手补播就成了「先闪目标页再播旧页卷曲」。
   * 等待期屏幕本来就是这张画面，遮罩与之相同，用户不可感。
   * @returns 是否有遮罩在屏；false = 截图失败 / 超时 / 减弱动态 / 会话已作废 → 调用方须放弃补播
   */
  async function coverBurstStart(startIndex: number, token: number): Promise<boolean> {
    if (burstStartIndex != null) return burstCovered // 会话已建立：沿用已有遮罩
    const area = epubAreaEl.value
    const root = rootEl.value
    if (!area || !root || reducedMotion) return false
    burstStartIndex = startIndex
    burstStartCfi = store.current?.cfi ?? null
    const shot = captureStart(area).catch(() => null)
    // 超时即放弃遮罩（宁可这一次不播动画，也不让画面先闪目标页）
    let timer: ReturnType<typeof setTimeout> | null = null
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), BURST_COVER_TIMEOUT_MS)
    })
    const from = await Promise.race([shot, timeout])
    if (timer) clearTimeout(timer)
    if (!from || token !== openSeq) {
      pushNavDiag(`[curl] burst cover fail ${from ? 'stale' : 'shot'}`)
      return false
    }
    attachTurnCover({ container: root, target: area, canvas: from, owner: 'burst' })
    burstFrom = from
    burstCovered = true
    return true
  }

  /** 停手计时：每次连翻瞬切后重置；到期且队列空闲才补播（新输入会再次重置） */
  function scheduleBurstSettle(token: number): void {
    if (burstSettleTimer) clearTimeout(burstSettleTimer)
    burstSettleTimer = setTimeout(() => {
      burstSettleTimer = null
      if (token !== openSeq || burstStartIndex == null) {
        clearBurstSession()
        return
      }
      // 仍在连翻 / 拖动 / 跳转排队：本次不补，等最后一轮消费重新计时
      if (
        pendingJump !== null ||
        pendingDelta !== 0 ||
        drainPromise !== null ||
        isTurnCurlActive() ||
        sliderDragging
      )
        return
      void finishBurstCurl()
    }, BURST_SETTLE_MS)
  }

  /** 停手补播：用连翻首帧卷到最终页（不导航；页面已在瞬切阶段到位） */
  async function finishBurstCurl(): Promise<void> {
    // 先读走会话快照并清字段：遮罩要留到卷曲首帧画出后才揭，不能走带揭罩的会话清理
    const startIndex = burstStartIndex
    const startCfi = burstStartCfi
    const from = burstFrom
    const covered = burstCovered
    const token = openSeq
    burstStartIndex = null
    burstStartCfi = null
    burstFrom = null
    burstCovered = false
    if (startIndex == null || !from) return
    const area = epubAreaEl.value
    const root = rootEl.value
    const finalIndex = navIndex ?? store.current?.index ?? 0
    if (
      !area ||
      !root ||
      !store.current ||
      !canReplayBurst({
        tokenValid: token === openSeq,
        reducedMotion,
        hasSnapshot: true,
        covered,
        startIndex,
        finalIndex,
        startCfi,
        finalCfi: store.current.cfi,
        queueBusy: drainPromise !== null || pendingJump !== null,
        pendingDelta,
        curlActive: isTurnCurlActive(),
        dragging: sliderDragging,
      })
    ) {
      // 拒绝补播：立即揭罩（遮罩内容即当前页，揭除无视觉跳变）
      removeTurnCover('burst', from)
      pushNavDiag(`[curl] burst skip covered=${covered}`)
      return
    }
    const dir: 'forward' | 'back' = finalIndex > startIndex ? 'forward' : 'back'
    const fromRight = (dir === 'forward') === (store.direction === 'ltr')
    pushNavDiag(`[curl] burst play ${dir} from=${startIndex} to=${finalIndex}`)
    // 补播卷曲归单例管理：期间的新输入会揭除它并让队列继续消费
    const handle = playTurnCurl({
      singlePage: store.spread === 'none',
      container: root, target: area, ...turnFrames(area, from), fromRight, zIndex: 1,
    })
    // 卷曲首帧已画出起点全幅 → 双 rAF 后揭罩（无缝）；带画布身份校验，绝不揭后续新会话的遮罩
    void doubleRaf().then(() => removeTurnCover('burst', from))
    await handle.done
  }

  /** 清空连翻补播会话（换书 / 尺寸变化 / 滑块接管 / 卸载）：会话结束必揭罩，否则画面永久冻结 */
  function clearBurstSession(): void {
    if (burstSettleTimer) {
      clearTimeout(burstSettleTimer)
      burstSettleTimer = null
    }
    burstStartIndex = null
    burstStartCfi = null
    burstFrom = null
    burstCovered = false
    removeTurnCover('burst')
  }

  /** 净位移一次到位：图片型走组表推演，文字型 locations 就绪时 goTo；落点以 relocated 为准 */
  async function jumpTo(target: number, delta: number, token: number): Promise<void> {
    // relocated 监听须先于导航挂上：导航 Promise 早于 relocated 事件 resolve（详见 waitNextRelocated）
    const relocated = waitNextRelocated()
    if (store.layout === 'pre-paginated') {
      await store.turnTo(target, delta)
    } else if (store.locationsReady && totalPages.value > 0) {
      await store.goTo(target)
    } else {
      for (let i = 0; i < Math.abs(delta); i++) {
        await (delta > 0 ? store.next() : store.prev())
      }
    }
    await relocated
    // 以引擎实际落点校正推演值（文字型 location 边界）；换书后旧流程不写新书的索引
    if (token === openSeq) navIndex = store.current?.index ?? navIndex
  }

  /** 显式跳转一次到位：直接 goTo 目标组首，不播动画；落点以 relocated 为准 */
  async function jumpToIndex(target: number, token: number): Promise<void> {
    const relocated = waitNextRelocated()
    if (store.layout === 'pre-paginated' || (store.locationsReady && totalPages.value > 0)) {
      await store.goTo(target)
    } else {
      // 文字型 locations 未就绪时无法按下标定位，按索引差逐次翻页（与旧行为一致）
      const from = navIndex ?? store.current?.index ?? target
      const delta = target - from
      for (let i = 0; i < Math.abs(delta); i++) {
        await (delta > 0 ? store.next() : store.prev())
      }
    }
    await relocated
    if (token === openSeq) navIndex = store.current?.index ?? navIndex
  }

  /** 单页动画翻页：截图 → 冻结帧 → 导航 → 等 relocated/图片 → 卷曲；队列有新输入即降级瞬切 */
  async function animatedTurn(delta: number, token: number): Promise<void> {
    const dir: 'forward' | 'back' = delta > 0 ? 'forward' : 'back'
    const area = epubAreaEl.value
    const root = rootEl.value
    const target = navIndex ?? 0
    // 容器缺失 / 减弱动态 / 截图前已有新输入：不截图不占主线程，直接瞬切
    if (!area || !root || reducedMotion || pendingDelta !== 0) {
      discardTurn()
      await jumpTo(target, delta, token)
      return
    }

    const t0 = performance.now() // 分段耗时埋点：cap（截图）/ nav（epubjs 重建）/ img（等图）三段
    // 大面积视口（全屏/高 DPI）截图往返成本显著上升：按面积放宽播前预算，
    // 否则每次翻页都会在播前检查处被整体耗时静默跳过（连翻仍由 pendingDelta 兜底瞬切）
    const dpr = window.devicePixelRatio || 1
    const viewportPixels = window.innerWidth * window.innerHeight * dpr * dpr
    const budget = pickEpubAnimBudget(viewportPixels)
    let from: HTMLCanvasElement | null = null
    try {
      // 1. 截图不隐藏控制栏（与 PDF 一致）：覆盖层 z1 低于工具栏 z2，
      //    快照里的工具栏像素始终被真实工具栏盖住；工具栏全程可见，也省去两帧等待
      if (token !== openSeq) return
      if (pendingDelta !== 0) {
        // 进入本函数后来了新输入：放弃动画，队列接管（此时尚未截图，代价最小）
        discardTurn()
        await jumpTo(target, delta, token)
        return
      }
      // 截图区域取 .epub-area 当前 bbox；重试时重新取，避免尺寸变化后沿用旧矩形
      const shot = () => captureStart(area)
      try {
        from = await shot()
      } catch {
        // 全屏 capturePage 偶发空图/失败：立即重试一次，仍失败才降级为无动画瞬切
        pushNavDiag('[curl] capture fail → 重试一次')
        try {
          from = await shot()
        } catch {
          from = null
          pushNavDiag('[curl] capture fail → 无动画')
        }
      }
      const tCap = performance.now()
      if (token !== openSeq) return
      if (pendingDelta !== 0) {
        // 截图期间来了新输入：此时再上屏冻结帧会拍到旧像素，交给队列瞬切
        discardTurn()
        await jumpTo(target, delta, token)
        return
      }

      // 2. 冻结帧先上屏（实时画面仍是旧页，视觉无缝），再驱动 epub.js 重建视图
      const prevCfi = store.current?.cfi
      if (from) attachFreeze(root, area, from)
      const relocated = waitNextRelocated()
      if (store.layout === 'pre-paginated') {
        // 双页单步交给直通 next/prev（配对由 epubjs 负责）；单页走 goTo
        await store.turnTo(target, delta)
      } else {
        await (delta > 0 ? store.next() : store.prev())
      }
      // 图片等待与 relocated 通报并行（都只依赖导航完成）；限时 250ms：
      // 卷曲透明区从自由边渐进揭示（缓动下前段揭示面小），图片解码与动画前段重叠，
      // 超时即开动画不阻塞——仅慢盘/超大图可能动画中段短暂微露白
      const rendition = store.getRendition()
      // 视图已被销毁时 getContents 可能抛错：吞掉，等图失败不阻断翻页
      const settled = rendition
        ? waitViewsSettled(rendition, 250).catch(() => undefined)
        : Promise.resolve()
      await relocated
      const tNav = performance.now()
      if (token !== openSeq) return // 已被换书/尺寸变化作废（冻结帧已由 discardTurn 揭除）
      navIndex = store.current?.index ?? navIndex

      // 3. 未发生位移（首/尾页）：不播动画，仅揭除冻结帧。
      //    用 CFI 而非 index 判定：文字型书的 index 是 location 块索引，一屏翻页可能仍在同一块内
      if (!from || !store.current || store.current.cfi === prevCfi) {
        pushNavDiag(`[curl] no-move skip from=${from ? 'ok' : 'null'} d=${Math.round(tNav - t0)}ms`)
        removeTurnCover('turn', from ?? undefined)
        return
      }

      // 4. 等新视图稳定（多数情况在等 relocated 期间已就绪）后播放翻页动画
      await settled
      if (token !== openSeq) return
      // 播前再查：期间的新输入 / 正在拖动 / 超预算 → 不播迟到动画（页面已上屏，直接揭除）
      const elapsed = performance.now() - t0
      if (pendingDelta !== 0 || sliderDragging || elapsed > budget) {
        pushNavDiag(
          `[curl] skip play pending=${pendingDelta} drag=${sliderDragging} ` +
          `d=${Math.round(elapsed)}ms budget=${budget}`
        )
        discardTurn()
        return
      }
      const fromRight = (dir === 'forward') === (store.direction === 'ltr') // 同 PDF
      const tPlay = performance.now()
      pushNavDiag(
        `[curl] play ${dir} fromRight=${fromRight} full=${isFullscreen.value ? 1 : 0} ` +
        `shot=${from.width}x${from.height} budget=${budget} d=${Math.round(tPlay - t0)}ms ` +
        `cap=${Math.round(tCap - t0)} nav=${Math.round(tNav - tCap)} img=${Math.round(tPlay - tNav)}`
      )
      const handle = playTurnCurl({
        singlePage: store.spread === 'none',
        container: root,
        target: area,
        ...turnFrames(area, from),
        fromRight,
        duration: SINGLE_TURN_DURATION_MS,
        zIndex: 1, // 低于控制栏 z2：卷曲期间工具栏保持叠在动画之上，不再遮挡
        onDone: () => removeTurnCover('turn', from ?? undefined),
      })
      // 卷曲首帧已画出旧页全幅 → 双 rAF 后揭除冻结帧（无缝）；仅移除本次自己贴上的那份
      void doubleRaf().then(() => removeTurnCover('turn', from ?? undefined))
      await handle.done // 等到卷曲结束或被新输入揭除，队列才继续消费下一轮
    } finally {
      // throw / 提前返回兜底：只揭除本轮贴上的冻结帧，避免误删后续流程的快照
      removeTurnCover('turn', from ?? undefined)
    }
  }

  // —— 滑块 ——
  // 用本地状态驱动 thumb（拖动即时跟手）；store.current 更新时（翻页/跳页后）再同步回来。
  // 若直接绑定 store.current：拖动中任何重渲染（如底栏自动隐藏）都会把 thumb 写回旧值，表现成“拖不动”。
  const sliderIndex = ref(0)
  let sliderDragging = false
  /** 拖动会话语境：起始索引/CFI + 拖动开始画面快照 Promise（松手后补播唯一一次卷曲） */
  let slideStartIndex: number | null = null
  let slideStartCfi: string | null = null
  let slideFromPromise: Promise<HTMLCanvasElement | null> | null = null

  watch(
    () => store.current?.index,
    (idx) => {
      if (idx != null && !sliderDragging) sliderIndex.value = idx
    }
  )

  watch(
    () => store.bookId,
    () => {
      sliderIndex.value = 0
      sliderDragging = false
      slideStartIndex = null
      slideStartCfi = null
      slideFromPromise = null
    }
  )

  let slideReleaseTimer: ReturnType<typeof setTimeout> | null = null
  let slideTimer: ReturnType<typeof setTimeout> | null = null
  function onSlideInput(e: Event) {
    const idx = Number((e.target as HTMLInputElement).value)
    if (isVertical.value) {
      // 纵向：拖动即滚到目标行顶部，不截快照、不排队、不补播
      sliderIndex.value = idx
      if (slideTimer) clearTimeout(slideTimer)
      slideTimer = setTimeout(() => {
        void requestJump(idx)
      }, 200)
      return
    }
    const sessionStart = slideStartIndex == null
    sliderDragging = true
    sliderIndex.value = idx
    // 拖动会话首帧：记录起始索引并异步捕获起始画面（含控制栏；thumb 冻结约 450ms 可接受）
    if (sessionStart) {
      // 拖动接管：连翻补播会话作废，松手只补播滑块自己的那一次
      clearBurstSession()
      slideStartIndex = navIndex ?? store.current?.index ?? idx
      slideStartCfi = store.current?.cfi ?? null
      // 拖动即作废在飞动画，并以当前页为基准重建队列推演（避免继承连翻期间的净位移）
      discardTurn()
      pendingDelta = 0
      pendingJump = null
      navIndex = store.current?.index ?? slideStartIndex
      const area = epubAreaEl.value
      if (area && !reducedMotion) {
        slideFromPromise = captureStart(area).catch(() => null)
      }
    }
    // 拖动过程密集触发 input：节流跳页，队列串行执行且强制瞬切，避免整页重渲染任务积压而“没反应”
    if (slideTimer) clearTimeout(slideTimer)
    slideTimer = setTimeout(() => {
      void requestJump(idx)
    }, 200)
  }

  function onSlideChange(e: Event) {
    const idx = Number((e.target as HTMLInputElement).value)
    if (slideTimer) {
      clearTimeout(slideTimer)
      slideTimer = null
    }
    if (isVertical.value) {
      // 纵向松手：直接滚到目标行，无补播
      void requestJump(idx)
      sliderIndex.value = idx
      return
    }
    void finishSlideCurl(idx) // 松手立即跳到最终位置，并补播唯一一次卷曲
    const generation = openSeq
    if (slideReleaseTimer) clearTimeout(slideReleaseTimer)
    slideReleaseTimer = setTimeout(() => {
      if (generation !== openSeq) return
      sliderDragging = false
      sliderIndex.value = store.current?.index ?? idx
    }, 400)
  }

  /** 滑块松手收尾：等队列把最终页上屏后，用拖动起始快照补播唯一一次卷曲（不再自行导航） */
  async function finishSlideCurl(finalIndex: number): Promise<void> {
    const startIndex = slideStartIndex
    const startCfi = slideStartCfi
    const fromPromise = slideFromPromise
    slideStartIndex = null
    slideStartCfi = null
    slideFromPromise = null
    const token = openSeq
    // 双页模式落点对齐组首：滑块原始索引可能落在组内第二页
    const finalTarget = store.alignToSpread(clampPageIndex(finalIndex))
    await requestJump(finalIndex) // 串行：与在飞导航合并，最终页上屏后才补播
    if (reducedMotion || !store.ready || startIndex == null || !fromPromise || token !== openSeq) return
    // 期间又来了新的翻页/跳页或已有卷曲在播：不再补播，避免用旧快照盖住新页面
    if (
      drainPromise !== null ||
      pendingDelta !== 0 ||
      pendingJump !== null ||
      navIndex !== finalTarget ||
      isTurnCurlActive()
    ) {
      return
    }
    const from = await fromPromise
    if (token !== openSeq) return
    const area = epubAreaEl.value
    const root = rootEl.value
    if (!from || !area || !root || !store.current) return
    // 未发生位移：不播（保留现有 CFI 判重）
    if (store.current.cfi === startCfi) {
      pushNavDiag('[curl] slide no-move skip')
      return
    }
    const dir: 'forward' | 'back' = finalTarget > store.alignToSpread(startIndex) ? 'forward' : 'back'
    const fromRight = (dir === 'forward') === (store.direction === 'ltr') // 同 PDF
    pushNavDiag(`[curl] slide play ${dir}`)
    // 补播卷曲归单例管理：期间的新翻页会揭除它并让队列继续消费
    // zIndex 1 同主翻页：低于控制栏 z2，底栏保持叠在动画之上
    await playTurnCurl({
      singlePage: store.spread === 'none',
      container: root, target: area, ...turnFrames(area, from), fromRight, zIndex: 1,
    }).done
  }

  onScopeDispose(() => {
    openSeq++
    if (slideReleaseTimer) clearTimeout(slideReleaseTimer)
    pendingDelta = 0
    pendingJump = null
    if (slideTimer) clearTimeout(slideTimer)
    clearBurstSession()
    discardTurn()
  })
  return {
    cancelSlide: () => { if (slideTimer) clearTimeout(slideTimer); slideTimer = null },
    get openSeq() { return openSeq }, set openSeq(value: typeof openSeq) { openSeq = value },
    get navIndex() { return navIndex }, set navIndex(value: typeof navIndex) { navIndex = value },
    get pendingDelta() { return pendingDelta }, set pendingDelta(value: typeof pendingDelta) { pendingDelta = value },
    get pendingJump() { return pendingJump }, set pendingJump(value: typeof pendingJump) { pendingJump = value },
    policy,
    clearBurstSession,
    discardTurn,
    requestTurn,
    requestJump,
    sliderIndex,
    get sliderDragging() { return sliderDragging }, set sliderDragging(value: typeof sliderDragging) { sliderDragging = value },
    get slideStartIndex() { return slideStartIndex }, set slideStartIndex(value: typeof slideStartIndex) { slideStartIndex = value },
    get slideStartCfi() { return slideStartCfi }, set slideStartCfi(value: typeof slideStartCfi) { slideStartCfi = value },
    get slideFromPromise() { return slideFromPromise }, set slideFromPromise(value: typeof slideFromPromise) { slideFromPromise = value },
    onSlideInput,
    onSlideChange,
  }
}
