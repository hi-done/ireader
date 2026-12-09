// 在 Canvas 覆盖层绘制纸张翻页。弧形裁剪和光影描出折边，页图按原显示比例平移。

export interface PageCurlOptions {
  /** 定位参考（overlay 的 offsetParent，需有 position） */
  container: HTMLElement
  /** 被动画覆盖的内容区域（翻页发生在它的 bbox 内） */
  target: HTMLElement
  /** 旧页组合成快照（物理像素 = CSS × dpr，且带有 style.width/height） */
  from: HTMLCanvasElement
  /** 新页组合成快照；省略/null 时不绘底图——覆盖层透明区直接透出下方实时内容（EPUB 冻结帧方案） */
  to?: HTMLCanvasElement | null
  /** 视觉方向：true = 从右往左翻（旧页右缘掀起向左），false = 从左往右 */
  fromRight: boolean
  /** 覆盖层 z-index（默认 5）；传低于控制栏（z2）的值（如 1）可让工具栏叠在动画之上不遮挡 */
  zIndex?: number
  duration?: number
  onDone?: () => void
}

export interface PageCurlHandle {
  cancel: () => void
}

/** 播放卷曲并在自然结束或取消时揭除覆盖层。 */
export function playPageCurl(opts: PageCurlOptions): PageCurlHandle {
  const { container, target, from, to, fromRight, zIndex = 5, onDone } = opts
  const duration = opts.duration ?? 450
  const dpr = window.devicePixelRatio || 1

  const containerRect = container.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  const w = targetRect.width
  const h = targetRect.height
  if (w <= 0 || h <= 0) {
    onDone?.()
    return { cancel: () => undefined }
  }

  const overlay = document.createElement('canvas')
  overlay.width = Math.max(1, Math.round(w * dpr))
  overlay.height = Math.max(1, Math.round(h * dpr))
  overlay.style.position = 'absolute'
  overlay.style.left = `${targetRect.left - containerRect.left}px`
  overlay.style.top = `${targetRect.top - containerRect.top}px`
  overlay.style.width = `${w}px`
  overlay.style.height = `${h}px`
  overlay.style.zIndex = String(zIndex)
  overlay.style.pointerEvents = 'none'
  container.appendChild(overlay)

  const ctx = overlay.getContext('2d')
  if (!ctx) {
    overlay.remove()
    onDone?.()
    return { cancel: () => undefined }
  }
  ctx.scale(dpr, dpr)

  let raf = 0
  let finished = false

  const finish = () => {
    if (finished) return
    finished = true
    cancelAnimationFrame(raf)
    overlay.remove()
    onDone?.()
  }

  // 几何按向左卷曲计算，再映射到屏幕坐标，页图本身始终正向绘制。
  const x = (position: number) => fromRight ? position : w - position
  const drawFold = (edge: number, bow: number) => {
    ctx.moveTo(x(edge), 0)
    ctx.quadraticCurveTo(x(edge + bow), h * 0.35, x(edge), h)
  }

  // 先同步铺好完整旧页，遮罩撤下及新旧画布交接时都有可见画面。
  ctx.drawImage(from, 0, 0, w, h)
  const start = performance.now()
  const frame = (now: number) => {
    if (finished) return
    const t = Math.max(0, (now - start) / duration)
    if (t >= 1) {
      finish()
      return
    }

    // 输入后即开始移动，末段速度逐渐归零。卷曲和阴影在接近末帧时一同收拢。
    const progress = 1 - (1 - t) ** 2 * (1 + 0.65 * t)
    const shift = w * progress
    const fold = w - shift
    const lift = Math.sin(Math.PI * progress)
    const bow = Math.min(30, w * 0.055) * lift
    const freeEdge = fold - shift
    ctx.clearRect(0, 0, w, h)
    if (to) ctx.drawImage(to, 0, 0, w, h)

    // 先画投影，再盖上旧页。投影只留在折边旁露出的新页区域。
    const shadowWidth = Math.min(72, w * 0.12) * lift
    const shadow = ctx.createLinearGradient(x(fold), 0, x(fold + bow + shadowWidth), 0)
    shadow.addColorStop(0, `rgba(0,0,0,${0.27 * lift})`)
    shadow.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = shadow
    ctx.fillRect(Math.min(x(fold), x(fold + bow + shadowWidth)), 0, bow + shadowWidth, h)

    ctx.save()
    ctx.beginPath()
    drawFold(fold, bow)
    ctx.lineTo(x(0), h)
    ctx.lineTo(x(0), 0)
    ctx.closePath()
    ctx.clip()
    ctx.drawImage(from, 0, 0, w, h)

    // 卷起区域沿弧形边缘剪裁。纸面保持原比例，光影集中在折边和纸边。
    ctx.beginPath()
    drawFold(freeEdge, bow)
    ctx.lineTo(x(fold), h)
    ctx.quadraticCurveTo(x(fold + bow), h * 0.35, x(fold), 0)
    ctx.closePath()
    ctx.clip()
    ctx.drawImage(from, fromRight ? -shift : shift, 0, w, h)

    const shade = ctx.createLinearGradient(x(fold), 0, x(fold - Math.min(shift, 80)), 0)
    shade.addColorStop(0, `rgba(0,0,0,${0.23 * lift})`)
    shade.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, w, h)
    ctx.beginPath()
    drawFold(freeEdge, bow)
    ctx.strokeStyle = `rgba(255,255,255,${0.33 * lift})`
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()

    raf = requestAnimationFrame(frame)
  }

  raf = requestAnimationFrame(frame)

  return {
    cancel: finish,
  }
}
