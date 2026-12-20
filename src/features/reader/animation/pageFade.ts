// 平滑切换只改变旧页快照的透明度，直接露出已就绪的新页。
import { playCanvasTurn, type PageCurlHandle, type PageCurlOptions } from './pageCurl'

/**
 * 首尾缓动，避免开始和结束时亮度突变。
 * @param t 归一化时间，范围为 0 到 1
 */
export function pageFadeOpacity(t: number): number {
  return 1 - t * t * (3 - 2 * t)
}

/**
 * 复用首帧快照，无需每帧重新合成整页位图。
 * @param options 当前页快照、区域和动画时长
 */
export function playPageFade(options: PageCurlOptions): PageCurlHandle {
  return playCanvasTurn(options, (ctx, _w, _h, t) => {
    ctx.canvas.style.opacity = String(pageFadeOpacity(t))
  })
}
