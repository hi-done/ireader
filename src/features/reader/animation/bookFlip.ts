// 单页绕侧边翻动整张纸，双页沿中缝翻动半幅。
import type { PageCurlHandle, PageCurlOptions } from './pageCurl'

export interface BookFlipOptions extends PageCurlOptions {
  singlePage: boolean
}

/**
 * 单页绕外缘旋转，双页的正反面分居中缝两侧。
 * @param singlePage 是否为单页模式
 * @param fromRight 是否从右侧掀起
 */
export function flipLayout(singlePage: boolean, fromRight: boolean) {
  const width = singlePage ? 100 : 50
  const spine = fromRight ? 100 - width : width
  return {
    width,
    frontLeft: fromRight ? spine : spine - width,
    backLeft: singlePage ? null : fromRight ? spine - width : spine,
    spine,
  }
}

/**
 * 以书脊为原点计算正反面的旋转角，背面使用正常朝向的新页，避免文字镜像。
 * @param fromRight 是否从右侧掀起
 * @param progress 已缓动的翻页进度（0 到 1）
 * @param singlePage 单页转到侧立时立即结束，保持原有前半程速度
 */
export function flipAngles(fromRight: boolean, progress: number, singlePage: boolean) {
  if (singlePage && progress >= 0.5) return null
  const angle = fromRight ? -180 : 180
  return { front: angle * progress, back: angle * (progress - 1) }
}

/**
 * 播放立体翻书。只在开始时裁切快照，逐帧透视投影由浏览器合成。
 * @param options 与纸张卷曲共用的快照、方向和生命周期
 */
export function playBookFlip(options: BookFlipOptions): PageCurlHandle {
  const { container, target, from, to, fromRight, singlePage, duration = 450, zIndex = 5, onDone } = options
  const root = container.getBoundingClientRect()
  const rect = options.targetRect ?? target.getBoundingClientRect()
  const overlay = document.createElement('div')
  overlay.setAttribute('aria-hidden', 'true')
  Object.assign(overlay.style, {
    position: 'absolute', pointerEvents: 'none', zIndex: String(zIndex),
    left: `${rect.left - root.left}px`, top: `${rect.top - root.top}px`,
    width: `${rect.width}px`, height: `${rect.height}px`,
  })

  let raf = 0
  let ended = false
  function finish() {
    if (ended) return
    ended = true
    cancelAnimationFrame(raf)
    overlay.remove()
    onDone?.()
  }

  const layout = flipLayout(singlePage, fromRight)
  function position(face: HTMLElement, right: boolean) {
    const left = right === fromRight ? layout.frontLeft : layout.backLeft
    Object.assign(face.style, {
      position: 'absolute', top: '0', left: `${left}%`,
      width: `${layout.width}%`, height: '100%', transformOrigin: right ? 'left center' : 'right center',
      backfaceVisibility: 'hidden',
    })
    overlay.appendChild(face)
    return face
  }

  // 冻结帧可能仍由遮罩持有，不能直接挪用原画布。
  function face(source: HTMLCanvasElement, right: boolean, mirrored = false) {
    const canvas = document.createElement('canvas')
    const width = singlePage ? source.width : source.width / 2
    canvas.width = Math.ceil(width)
    canvas.height = source.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    if (mirrored) {
      ctx.translate(canvas.width, 0)
      ctx.scale(-1, 1)
    }
    const left = !singlePage && right !== mirrored ? width : 0
    ctx.drawImage(source, left, 0, width, source.height, 0, 0, canvas.width, canvas.height)
    if (mirrored) {
      ctx.fillStyle = 'rgba(245,240,228,0.78)'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    return position(canvas, right)
  }

  const fixed = singlePage ? null : face(from, !fromRight)
  const shade = document.createElement('div')
  shade.style.cssText = 'position:absolute;inset:0'
  shade.style.background = `linear-gradient(90deg,transparent ${layout.spine - 38}%,#0006 ${layout.spine}%,transparent ${layout.spine + 38}%)`
  overlay.appendChild(shade)
  const front = face(from, fromRight)
  // 单页不创建背面，避免在转轴另一侧闪白。双页 EPUB 缺少终点截图时沿用透印过渡。
  const back = singlePage ? null : face(to ?? from, !fromRight, !to)
  if ((!singlePage && (!fixed || !back)) || !front || !rect.width || !rect.height || duration <= 0) {
    finish()
    return { cancel: finish }
  }
  const perspective = Math.max(rect.width * (singlePage ? 4.8 : 2.4), rect.height)
  const transform = (angle: number) => `perspective(${perspective}px) rotateY(${angle}deg)`
  const start = performance.now()
  const frame = (now: number) => {
    const t = Math.max(0, (now - start) / duration)
    if (t >= 1) return finish()
    const progress = t * t * (3 - 2 * t)
    const angles = flipAngles(fromRight, progress, singlePage)
    if (!angles) return finish()
    const lift = Math.sin(Math.PI * progress * (singlePage ? 2 : 1))
    front.style.transform = transform(angles.front)
    shade.style.opacity = String(lift)
    const shadow = `0 4px ${32 * lift}px rgba(0,0,0,${0.28 * lift})`
    front.style.boxShadow = shadow
    if (back && fixed) {
      back.style.transform = transform(angles.back)
      back.style.boxShadow = shadow
      if (!to) {
        const opacity = String(Math.min(1, (1 - progress) * 3))
        fixed.style.opacity = back.style.opacity = opacity
      }
    }
    raf = requestAnimationFrame(frame)
  }
  frame(start)
  container.appendChild(overlay)
  return { cancel: finish }
}
