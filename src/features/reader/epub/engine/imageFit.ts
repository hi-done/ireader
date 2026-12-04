import { Contents as EpubContents, Rendition as EpubRendition } from 'epubjs'

import { pushEpubDiag } from './diagnostics'
import type { EpubSpread } from './types'

/** 水平对齐：center 居中（单页）/ left、right 贴左、贴右（双页贴中线用） */
export type EpubFitAlign = 'center' | 'left' | 'right'

/**
 * 把一页内容缩放到视口（pre-paginated 图片型书专用）。
 * epub.js 官方 fit() 用书的 <meta viewport> 计算 scale，无 viewport 的书（如
 * 每页一张大图的漫画）会得到 NaN → transform 失效，图片按原始尺寸溢出视口。
 *
 * 实现：以图片固有尺寸计算 fit 尺寸后，**直接以视觉尺寸渲染主体元素**（不缩放
 * 外层容器），再用 CSS flex 对齐（单页居中；双页左容器贴右、右容器贴左）。
 * 不用 transform：transform 的 translate 会被 scale 乘算，与布局盒不一致时产生
 * 黑缝/偏移且随窗口漂移；直接设置渲染尺寸则所见即所得，无换算误差。
 */
export function fitPrePaginatedContents(
  contents: EpubContents,
  viewWidth: number,
  viewHeight: number,
  zoomPercent: number,
  align: EpubFitAlign = 'center'
): {
  naturalW: number
  naturalH: number
  scale: number
  fittedW: number
  fittedH: number
} | null {
  const doc = contents.document
  const body = doc?.body
  const html = doc?.documentElement
  if (!html || !body) return null
  // 以首图固有尺寸为基准：scrollWidth/scrollHeight 会被 iframe 视口尺寸污染
  // （图窄于视口时 clientWidth 顶掉真实内容宽），导致缩放与居中偏移。
  // 图片未加载（naturalWidth=0）或 svg 封面无 img 时回退 viewBox / body 包围盒。
  const img = doc.querySelector('img') as HTMLImageElement | null
  const svg = doc.querySelector('svg') as SVGSVGElement | null
  let naturalW = img?.naturalWidth || 0
  let naturalH = img?.naturalHeight || 0
  if (!naturalW || !naturalH) {
    const vb = svg?.viewBox?.baseVal
    if (vb && vb.width > 0 && vb.height > 0) {
      naturalW = vb.width
      naturalH = vb.height
    }
  }
  if (!naturalW) naturalW = Math.max(1, body.scrollWidth || 1)
  if (!naturalH) naturalH = Math.max(1, body.scrollHeight || 1)
  const zoom = Math.min(3, Math.max(0.1, zoomPercent / 100))
  const scale = Math.min(viewWidth / naturalW, viewHeight / naturalH) * zoom
  const fittedW = Math.max(1, Math.round(naturalW * scale))
  const fittedH = Math.max(1, Math.round(naturalH * scale))

  // 布局：html/body 铺满 iframe，flex 对齐主体（div 包 img 时同步透传对齐）
  html.style.width = '100%'
  html.style.height = '100%'
  html.style.margin = '0'
  html.style.padding = '0'
  body.style.width = '100%'
  body.style.height = '100%'
  body.style.margin = '0'
  body.style.padding = '0'
  body.style.display = 'flex'
  body.style.flexDirection = 'column'
  body.style.overflow = 'hidden'
  body.style.transform = 'none'
  const cross = align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center'
  body.style.justifyContent = 'center'
  body.style.alignItems = cross

  const target = (img ?? svg ?? null) as HTMLElement | null
  if (target) {
    const wrap = target.parentElement
    if (wrap && wrap !== body && wrap !== html) {
      wrap.style.width = '100%'
      wrap.style.height = '100%'
      wrap.style.margin = '0'
      wrap.style.padding = '0'
      wrap.style.display = 'flex'
      wrap.style.flexDirection = 'column'
      wrap.style.justifyContent = 'center'
      wrap.style.alignItems = cross
    }
    target.style.width = fittedW + 'px'
    target.style.height = fittedH + 'px'
    target.style.maxWidth = 'none'
    target.style.maxHeight = 'none'
  }

  return { naturalW, naturalH, scale, fittedW, fittedH }
}

/**
 * 每次视图渲染后执行自适应缩放（pre-paginated 图片型书）。
 * 双页模式下两页分别贴向中线（消除中间空隙），单页模式居中。
 * 图片异步加载完成后内容尺寸会变化，因此对每张图挂 load 监听重 fit 一次。
 *
 * prev 翻页是 prepend 模式：先渲染的 view 当时是容器中唯一元素（offsetLeft=0，
 * 按左容器对齐），随后更早的 view 插入把它挤到右侧，其对齐已不再正确。因此
 * 每次渲染后对所有仍挂载在 DOM 中的视图按最终几何位置重对齐。
 */
export function installPrePaginatedFit(
  rendition: EpubRendition,
  getters: {
    getZoom: () => number
    getSpread: () => EpubSpread
    /** spine 页总数（用于真单页判定） */
    getTotalPages: () => number
    /** 全局设置：双页模式封面是否单独成页 */
    getCoverSingle: () => boolean
  }
): void {
  interface ViewLike {
    element?: HTMLElement | null
    width: () => number
    height: () => number
    contents?: EpubContents | null
  }
  const fitted = new Map<number, ViewLike>()

  rendition.on('rendered', (_section: unknown, view: ViewLike) => {
    const index = (_section as { index?: number } | null)?.index
    if (index != null) fitted.set(index, view)
    refitAll()
    pushEpubDiag(
      `rendered idx=${index} views=${fitted.size} spread=${getters.getSpread()} ` +
      `left=${view.element?.offsetLeft} w=${view.element?.offsetWidth}`
    )
    const doc = view?.contents?.document
    if (doc) {
      Array.from(doc.querySelectorAll('img')).forEach((img) => {
        img.addEventListener('load', refitAll, { once: true })
      })
    }
  })

  function refitAll() {
    // 先统一清理已移出 DOM 的视图（翻页销毁），避免残留条目干扰单页判定
    for (const [index, view] of Array.from(fitted.entries())) {
      if (!view.element?.isConnected) fitted.delete(index)
    }
    const lastIdx = fitted.size > 0 ? Math.max(...Array.from(fitted.keys())) : -1
    // 双页模式下「真单页」仅两种：封面（设置开启时）或奇数页数的尾页。
    // 双页翻页是 clear 后先 append 第 1 页、再异步 append 第 2 页的两段式：
    // 第一个 view 完成时视口确实只有一页，但那只是渲染中转瞬态——若按单页
    // 撑宽，随后插入的相邻页会被挤出容器，视图位置错乱、容器滚动宽度异常。
    const total = getters.getTotalPages()
    const coverSingle = getters.getCoverSingle()
    const trueSingle =
      lastIdx >= 0 && ((lastIdx === 0 && coverSingle) || (total % 2 === 1 && lastIdx === total - 1))
    const singlePage = getters.getSpread() === 'always' && fitted.size === 1 && trueSingle
    // 对照值：epubjs 当前实际挂载的视图数（诊断用）
    const liveViews =
      (rendition as unknown as { manager?: { views?: { length?: number } | null } | null })
        .manager?.views?.length ?? -1
    for (const [index, view] of Array.from(fitted.entries())) {
      if (!view.contents) continue
      const containerW = view.element?.parentElement?.clientWidth ?? 0
      const doubleW = view.width() * 2
      const full = singlePage && doubleW <= containerW
      if (view.element) {
        // 单页时把 view 撑到全宽：epub.js 把封面放在左容器（半屏宽）且 iframe 宽
        // 固定 = columnWidth，内容（body 100%）跟随 iframe 视口，仅撑外层 element
        // 无效；须同时撑 iframe 宽，居中对齐才能以整屏为基准。
        // 双页时必须显式写半宽而不能清空内联（''）：element 初始内联宽为 0px，
        // 清空后回落 auto，display:block 会被内容撑开甚至占满容器，把
        // container.scrollWidth 撑到 2528，破坏 next/prev 的滚动判定（翻页无反应）。
        view.element.style.width = full ? `${doubleW}px` : `${view.width()}px`
        // marginLeft 一律清除：epub.js 对带 page-spread-right 的 section 用
        // forceRight 写 marginLeft 推移，而 margin 计入 flex 布局宽度，会把
        // container.scrollWidth 撑大（1264 → 1896+），破坏 next/prev 的滚动
        // 判定（next 永远走 scrollBy 分支换不了 section，页面无反应；prev 先
        // 滚回 0 后才正常，造成「上一页有效、下一页失效」）。pre-paginated 双页
        // 靠 flex 顺序自然排布，marginLeft 无意义。
        view.element.style.marginLeft = '0px'
        const iframeEl = view.element.querySelector('iframe')
        if (iframeEl) {
          iframeEl.style.width = full ? `${doubleW}px` : `${view.width()}px`
        }
      }
      const align = computeFitAlign(view, singlePage)
      // 单页按整屏宽计算 contain 缩放（封面撑大居中）；双页按半屏宽
      const fitWidth = full ? doubleW : view.width()
      const diag = fitPrePaginatedContents(view.contents, fitWidth, view.height(), getters.getZoom(), align)
      pushEpubDiag(
        `fit idx=${index} left=${view.element?.offsetLeft} align=${align} views=${fitted.size} ` +
        `live=${liveViews} single=${singlePage}` +
        (diag ? ` img=${diag.naturalW}x${diag.naturalH}->${diag.fittedW}x${diag.fittedH} scale=${diag.scale.toFixed(3)}` : ' no-img')
      )
      // eslint-disable-next-line no-console
      if (diag && import.meta.env?.DEV) {
        console.log('[epub-fit]', {
          index,
          offsetLeft: view.element?.offsetLeft,
          offsetWidth: view.element?.offsetWidth,
          spread: getters.getSpread(),
          align,
          viewW: view.width(),
          viewH: view.height(),
          ...diag,
        })
      }
    }
  }

  /**
   * 双页：按 view 在 stage 中的几何位置贴中线（与阅读方向无关）；单页居中。
   * offsetLeft=0 的容器靠左 → 贴右边界（中线）；offsetLeft>0 的容器靠右 → 贴左边界（中线）。
   */
  function computeFitAlign(
    view: { element?: HTMLElement | null },
    singlePage: boolean
  ): EpubFitAlign {
    if (getters.getSpread() !== 'always') return 'center'
    // 双页模式下视口中只有一页（封面单独成页、奇数页数的尾页）→ 居中
    if (singlePage) return 'center'
    const left = view?.element?.offsetLeft ?? 0
    return left > 0 ? 'left' : 'right'
  }
}
