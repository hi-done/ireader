// 从外侧书角掀页，沿移动的斜折线反射纸面，落页时折线回到书脊。
import type { BookFlipOptions } from './bookFlip'
import { playCanvasTurn, type PageCurlHandle } from './pageCurl'

/**
 * 计算折线与纸边的交点及关于该直线的反射矩阵。
 * @param w 阅读区宽度
 * @param h 阅读区高度
 * @param progress 从掀角到落页的进度
 * @param singlePage 单页折到对侧边缘，双页折到中缝
 * @param fromRight 从右侧掀起时折线向左移动
 */
export function foldGeometry(w: number, h: number, progress: number, singlePage: boolean, fromRight: boolean) {
  const span = singlePage ? w : w / 2
  const edge = fromRight ? w : 0
  const sign = fromRight ? 1 : -1
  const top = edge - sign * span * progress
  // 折线先与外侧边相交，随后扫过底边。高宽比极端时限制斜率，避免折角飞出画面。
  const tilt = Math.min(h * 0.62, span * 0.85) * Math.sin(Math.PI * progress) * (1 - progress)
  const slope = sign * tilt / h
  const endY = tilt > 0 ? h * Math.min(1, span * progress / tilt) : h
  const endX = top + slope * endY
  // 折线方程 x - slope * y = top，沿单位法线反射，保持纸面长度和文字比例。
  const k = 2 / (1 + slope * slope)
  const matrix: [number, number, number, number, number, number] = [
    1 - k, k * slope, k * slope, k - 1, k * top, -k * slope * top,
  ]
  return { edge, top, endX, endY, slope, matrix }
}

/**
 * 播放折线翻页，双页背面在落下时与目标页严丝合缝。
 * @param options 当前页、目标页、阅读模式和翻页方向
 */
export function playPageFold(options: BookFlipOptions): PageCurlHandle {
  const { from, to, singlePage, fromRight } = options
  return playCanvasTurn(options, (ctx, w, h, t) => {
    const progress = t * t * (3 - 2 * t)
    const lift = Math.sin(Math.PI * progress)
    const { edge, top, endX, endY, slope, matrix } = foldGeometry(w, h, progress, singlePage, fromRight)
    const folded = new Path2D()
    folded.moveTo(top, 0)
    folded.lineTo(edge, 0)
    folded.lineTo(edge, endY)
    folded.lineTo(endX, endY)
    folded.closePath()

    ctx.clearRect(0, 0, w, h)
    if (to) ctx.drawImage(to, 0, 0, w, h)
    // EPUB 只有起点快照，落页前逐渐露出下方已经排版好的实时页面。
    const fade = Math.min(1, (1 - progress) * 5)
    const stationary = new Path2D(folded)
    stationary.rect(0, 0, w, h)
    ctx.save()
    ctx.clip(stationary, 'evenodd')
    if (!to && !singlePage) ctx.globalAlpha = fade
    ctx.drawImage(from, 0, 0, w, h)
    ctx.restore()

    ctx.save()
    ctx.transform(...matrix)
    // 先绘制投影再裁切，阴影才能越过纸边落到静止页上。
    ctx.shadowColor = `rgba(0,0,0,${0.42 * lift})`
    ctx.shadowBlur = 22 * lift
    ctx.shadowOffsetX = (fromRight ? 1 : -1) * 12 * lift
    ctx.shadowOffsetY = 6 * lift
    ctx.fillStyle = `rgba(0,0,0,${lift})`
    ctx.fill(folded)
    ctx.shadowColor = 'transparent'
    ctx.clip(folded)
    if (to && !singlePage) {
      // 先左右对调目标页，再沿折线反射，落页时文字方向即为正向。
      ctx.save()
      ctx.translate(w, 0)
      ctx.scale(-1, 1)
      ctx.drawImage(to, 0, 0, w, h)
      ctx.restore()
    } else {
      // 单页背面没有对应的新页，使用浅色纸面和微弱透印。
      ctx.globalAlpha = singlePage ? 1 : fade
      ctx.drawImage(from, 0, 0, w, h)
      ctx.fillStyle = 'rgba(237,233,223,0.86)'
      ctx.fillRect(0, 0, w, h)
    }
    const depth = (fromRight ? 1 : -1) * Math.min(58, w * 0.1)
    const shade = ctx.createLinearGradient(top, 0, top + depth, -slope * depth)
    shade.addColorStop(0, `rgba(32,23,12,${0.26 * lift})`)
    shade.addColorStop(0.32, `rgba(255,255,255,${0.22 * lift})`)
    shade.addColorStop(1, 'transparent')
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
  })
}
