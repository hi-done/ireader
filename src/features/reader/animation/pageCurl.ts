// 将旧页沿斜向圆柱面卷起，在露出静止新页时绘出纸张正反面与投影。

export interface PageCurlOptions {
  /** 定位参考（overlay 的 offsetParent，需有 position） */
  container: HTMLElement
  /** 被动画覆盖的内容区域（翻页发生在它的 bbox 内） */
  target: HTMLElement
  /** 漫画按实际纸面翻动，排除阅读区黑边。 */
  targetRect?: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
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

export const SINGLE_TURN_DURATION_MS = 320

/**
 * 画布翻页动画共享快照定位、首帧交接及取消逻辑。
 * @param opts 动画区域与起点快照
 * @param draw 按逻辑尺寸和归一化时间绘制一帧
 */
export function playCanvasTurn(
  opts: PageCurlOptions,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void
): PageCurlHandle {
  const { container, target, from, zIndex = 5, onDone } = opts
  const duration = opts.duration ?? 450
  const dpr = window.devicePixelRatio || 1

  const containerRect = container.getBoundingClientRect()
  const targetRect = opts.targetRect ?? target.getBoundingClientRect()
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
  ctx.scale(overlay.width / w, overlay.height / h)

  let raf = 0
  let finished = false

  const finish = () => {
    if (finished) return
    finished = true
    cancelAnimationFrame(raf)
    overlay.remove()
    onDone?.()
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

    draw(ctx, w, h, t)
    raf = requestAnimationFrame(frame)
  }

  raf = requestAnimationFrame(frame)

  return {
    cancel: finish,
  }
}

/** 播放卷曲并在自然结束或取消时揭除覆盖层。 */
export function playPageCurl(opts: PageCurlOptions): PageCurlHandle {
  const { from, to, fromRight } = opts
  const dpr = window.devicePixelRatio || 1
  return playCanvasTurn(opts, (ctx, w, h, t) => {
    // 先按从右往左计算折面，只镜像几何，让左右翻的纸角动作一致。
    const direction = fromRight ? 1 : -1
    const x = (position: number) => fromRight ? position : w - position

    // 上侧纸角先离开，随后折线带着下侧边缘越过页面。
    const progress = 1 - (1 - t) ** 2 * (1 + 0.65 * t)
    const lift = Math.sin(Math.PI * progress)
    const center = w * (1 - progress)
    const tilt = Math.min(w * 0.36, h * 0.56) * lift
    const top = center - tilt * 0.85
    const bottom = center + tilt * 0.45
    const slope = (bottom - top) / h
    const radius = Math.min(w * 0.10, h * 0.20) * lift
    const showCurl = radius * dpr >= 0.5

    // 每个条带都与卷轴平行，画布剪裁同时限制超出阅读区的纸张。
    const clipStrip = (left: number, right: number) => {
      ctx.beginPath()
      ctx.moveTo(x(top + left), 0)
      ctx.lineTo(x(top + right), 0)
      ctx.lineTo(x(bottom + right), h)
      ctx.lineTo(x(bottom + left), h)
      ctx.closePath()
      ctx.clip()
    }

    ctx.clearRect(0, 0, w, h)
    if (to) ctx.drawImage(to, 0, 0, w, h)

    if (showCurl) {
      // 阴影落在静止的新页上，EPUB 的透明区由下方实时页面承接。
      const shadowWidth = Math.min(90, w * 0.14) * lift
      const shadowStart = (top + bottom) / 2 + radius * 0.45
      const shadow = ctx.createLinearGradient(
        x(shadowStart), h / 2,
        x(shadowStart + shadowWidth), h / 2 - slope * shadowWidth
      )
      shadow.addColorStop(0, `rgba(0,0,0,${0.38 * lift})`)
      shadow.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.save()
      clipStrip(0, radius + shadowWidth + tilt)
      ctx.fillStyle = shadow
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    }

    // 折线以内是尚未掀起的旧页，保持原来的位置和比例。
    ctx.save()
    clipStrip(-w, 0)
    ctx.drawImage(from, 0, 0, w, h)
    ctx.restore()

    if (showCurl) {
      const overlap = w / ctx.canvas.width * 0.55
      const projectStrip = (
        sourceStart: number, sourceEnd: number,
        projectedStart: number, projectedEnd: number,
        tint: string
      ) => {
        if (top + sourceStart >= w) return
        const scale = (projectedEnd - projectedStart) / (sourceEnd - sourceStart)
        const offset = (1 - scale) * top + projectedStart - scale * sourceStart
        ctx.save()
        clipStrip(Math.min(projectedStart, projectedEnd) - overlap, Math.max(projectedStart, projectedEnd) + overlap)
        ctx.transform(scale, 0, direction * (1 - scale) * slope, 1, x(offset) - scale * x(0), 0)
        ctx.drawImage(from, 0, 0, w, h)
        ctx.fillStyle = tint
        ctx.fillRect(0, 0, w, h)
        ctx.restore()
      }

      // 圆柱投影 x = r·sin(θ)。过 π/2 后投影方向反转，露出同一纸张的背面。
      // 限定条带数以控制全屏重绘成本，条带微量重叠以消除子像素裂缝。
      const stripCount = 12
      const step = Math.PI / stripCount
      const arcLength = Math.PI * radius
      for (let strip = 0; strip < stripCount; strip++) {
        const angle = strip * step
        const nextAngle = angle + step
        const normal = Math.cos(angle + step / 2)
        const light = Math.round(246 - 62 * Math.abs(normal))
        const tint = normal >= 0
          ? `rgba(26,20,15,${(1 - normal) * 0.25})`
          : `rgba(${light},${light - 3},${light - 9},0.82)`
        projectStrip(
          angle * radius, nextAngle * radius,
          Math.sin(angle) * radius, Math.sin(nextAngle) * radius,
          tint
        )
      }

      // 离开卷轴的纸尾继续反向展开。浅色叠层下保留一层淡淡的旧页透印。
      const tail = w - arcLength
      projectStrip(arcLength, w, 0, -tail * 0.82, 'rgba(228,224,214,0.83)')
    }
  })
}
