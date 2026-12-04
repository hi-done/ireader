import { Book as EpubBook, Contents as EpubContents, Location as EpubLocation, Rendition as EpubRendition } from 'epubjs'
import type { Direction } from '../../../../../shared/types'

export type { EpubBook, EpubContents, EpubLocation, EpubRendition }

/** 单页 none / 双页 always（强制双页，与 PDF 双页语义一致） */
export type EpubSpread = 'none' | 'always'

/** 阅读方向：与 PDF/CBZ 共用三态；ttb 走连续滚动的 scrolled 流 */
export type EpubDirection = Direction

/** 分页流 / 连续流（ttb 纵向） */
export type EpubFlow = 'paginated' | 'scrolled'

/**
 * 布局：reflowable 文字流（同一 section 内分页）/ pre-paginated 固定页。
 * 图片型书（每 section 一张图）必须用 pre-paginated：epub.js 的 reflowable
 * spread 是同一 section 内分双列，图片型书会得到「一列图 + 一列空白」。
 */
export type EpubLayout = 'reflowable' | 'pre-paginated'

export interface EpubRenderOptions {
  /** 渲染区 CSS 像素宽（分页基准） */
  width: number
  /** 渲染区 CSS 像素高 */
  height: number
  /** 字号百分比（100 = 默认；仅 reflowable 生效） */
  fontSize: number
  /** 单页 / 双页 */
  spread: EpubSpread
  /** 翻页方向 */
  direction: EpubDirection
  /** 布局（图片型书用 pre-paginated） */
  layout: EpubLayout
  /** 缩放百分比（100 = 整页适合视口；仅 pre-paginated 生效） */
  zoom: number
  /** 渲染流：默认分页；ttb 用 scrolled（连续滚动） */
  flow?: EpubFlow
}

/** 当前阅读位置（供 UI 指示与进度落盘） */
export interface EpubPosition {
  /** 当前 spine 页索引，从 0 起（与单/双页模式无关；locations 就绪后由 CFI 反查得到） */
  index: number
  /** 当前页 CFI 定位 */
  cfi: string
  /** 阅读进度百分比 0-100 */
  percentage: number
}

/** epub.js 默认管理器的最小结构（仅声明封面策略 patch 用到的成员） */
export type EpubManagerLike = {
  layout?: { name?: string; divisor?: number; delta?: number } | null
  settings?: { direction?: string; axis?: string; rtlScrollType?: string } | null
  container?: { scrollWidth?: number; scrollLeft?: number; offsetWidth?: number } | null
  views?: {
    length?: number
    first(): { section?: { index?: number; prev?: () => unknown; next?: () => unknown } | null } | null
    last(): { section?: { index?: number; prev?: () => unknown; next?: () => unknown } | null } | null
    show(): void
  } | null
  clear?(): void
  updateLayout?(): void
  append?(section: unknown): Promise<unknown>
  prepend?(section: unknown): Promise<unknown>
  scrollTo?(x: number, y: number, immediate?: boolean): void
  isPaginated?: boolean
  next?: () => unknown
  handleNextPrePaginated?: (
    forceRight?: boolean,
    section?: { index?: number; next?: () => ({ properties?: string[]; index?: number } | null) },
    action?: (next?: unknown) => unknown
  ) => unknown
  prev?: () => unknown
}

/** 从 relocated 事件提取归一化位置。
 *  index 优先用 CFI 反查的 spine 页索引（与单/双页模式无关）；
 *  locations 未就绪时该值缺失（-1），回退到 displayed 屏序号 */
export interface EpubLocationLike {
  cfi: string
  percentage: number
  /** spine 页索引（epub.js 由 CFI 反查；locations 未生成时为 -1） */
  location?: number | null
  displayed?: { page?: number; total?: number } | null
}
