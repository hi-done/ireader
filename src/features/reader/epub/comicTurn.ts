// 图片型 EPUB 翻页快照。直接读取已排版的图片，避免截到冻结层或工具栏。
import type { Contents, Rendition } from 'epubjs'

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
type Layer = { image: HTMLImageElement | SVGImageElement; rect: Box; frame: Box }

/**
 * 将画面裁在阅读区内，双页左右等宽以保持书脊位置。
 * @param area 阅读区
 * @param pages 新旧页在窗口内的可见范围
 * @param single 单页模式
 */
export function comicBounds(area: Box, pages: Box[], single: boolean): Box | null {
  if (!pages.length) return null
  let left = Math.max(area.left, Math.min(...pages.map(p => p.left)))
  let right = Math.min(area.left + area.width, Math.max(...pages.map(p => p.left + p.width)))
  const top = Math.max(area.top, Math.min(...pages.map(p => p.top)))
  const bottom = Math.min(area.top + area.height, Math.max(...pages.map(p => p.top + p.height)))
  if (left >= right || top >= bottom) return null
  if (!single) {
    const center = area.left + area.width / 2
    const half = Math.max(center - left, right - center)
    left = center - half
    right = center + half
  }
  return { left, top, width: right - left, height: bottom - top }
}

function visibleLayers(rendition: Rendition, area: Box): Layer[] | null {
  const raw = rendition.getContents() as Contents | Contents[]
  const layers: Layer[] = []
  for (const view of Array.isArray(raw) ? raw : [raw]) {
    const frame = view?.window?.frameElement?.getBoundingClientRect()
    if (!frame || !comicBounds(area, [frame], true)) continue
    const doc = view.document
    const images = doc.querySelectorAll<HTMLImageElement | SVGImageElement>('img, svg image')
    // 图文混排、拼图或未加载的页面保留原有窗口截图路径。
    if (images.length !== 1 || doc.body?.innerText?.trim()) return null
    const image = images[0]
    if ('naturalWidth' in image && !image.naturalWidth) return null
    const r = image.getBoundingClientRect()
    const rect = { left: frame.left + r.left, top: frame.top + r.top, width: r.width, height: r.height }
    if (!comicBounds(frame, [rect], true)) return null
    layers.push({ image, frame, rect })
  }
  return layers.length ? layers : null
}

function paint(box: Box, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(box.width * window.devicePixelRatio))
  canvas.height = Math.max(1, Math.round(box.height * window.devicePixelRatio))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.scale(canvas.width / box.width, canvas.height / box.height)
  ctx.translate(-box.left, -box.top)
  ctx.fillStyle = '#000'
  ctx.fillRect(box.left, box.top, box.width, box.height)
  draw(ctx)
  return canvas
}

function renderLayers(box: Box, layers: Layer[]) {
  return paint(box, ctx => {
    for (const { image, frame, rect } of layers) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(frame.left, frame.top, frame.width, frame.height)
      ctx.clip()
      ctx.drawImage(image, rect.left, rect.top, rect.width, rect.height)
      ctx.restore()
    }
  })
}

// 冻结层必须铺满阅读区。仅保存数值，翻页后不持有已卸载的文档。
const bounds = new WeakMap<HTMLCanvasElement, Box[]>()

/** 在导航前生成整幅冻结帧，无法绘制时交给窗口截图。 */
export function captureComic(rendition: Rendition, area: Box) {
  try {
    const layers = visibleLayers(rendition, area)
    if (!layers) return null
    const canvas = renderLayers(area, layers)
    if (canvas) bounds.set(canvas, layers.map(layer => layer.rect))
    return canvas
  } catch {
    return null
  }
}

/** 在冻结层下读取目标页，按同一范围裁出正反面。 */
export function comicTurn(rendition: Rendition, area: Box, source: HTMLCanvasElement, single: boolean) {
  try {
    const layers = visibleLayers(rendition, area)
    if (!layers) return null
    const old = bounds.get(source)
    // 双页设置下，独占整行的封面和末页仍应整张掀起。
    const center = area.left + area.width / 2
    const singlePage = single || (old?.length === 1 && old[0].left < center - 1 &&
      old[0].left + old[0].width > center + 1)
    const rect = old ? comicBounds(area, [...old, ...layers.map(layer => layer.rect)], singlePage) : area
    if (!rect) return null
    const from = rect.width === area.width && rect.height === area.height ? source :
      paint(rect, ctx => ctx.drawImage(source, area.left, area.top, area.width, area.height))
    if (!from) return null
    return { from, singlePage, to: singlePage ? null : renderLayers(rect, layers), targetRect: rect }
  } catch {
    return null
  }
}
