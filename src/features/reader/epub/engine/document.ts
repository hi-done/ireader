import ePub, { Book as EpubBook, Rendition as EpubRendition } from 'epubjs'

import { t } from '../../../../shared/i18n/index'
import { hardenRenditionQueue } from './compatibility'
import type { EpubRenderOptions } from './types'

/**
 * 加载并解包 EPUB（挂起至 ready）。
 * ireader:// URL 没有 .epub 扩展名，epub.js 会按扩展名把输入误判为目录模式，
 * 因此先 fetch 成 ArrayBuffer 再交给它解包（二进制输入直接走解压路径）。
 */
export async function loadEpubBook(url: string): Promise<EpubBook> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(t('reader.epubLoadFailed', { status: res.status }))
  const data = await res.arrayBuffer()
  const book = ePub(data)
  await book.ready
  return book
}

/**
 * 检测是否为图片型 EPUB（前几个 spine section 主体是一张图、几乎无文本）。
 * 图片型书在双页模式下若走 reflowable 布局会「一列图 + 一列空白」，
 * 需改用 pre-paginated 布局才能相邻两页并排（见 EpubLayout 注释）。
 */
export async function detectImageBasedBook(book: EpubBook): Promise<boolean> {
  let checked = 0
  let imageSections = 0
  for (let i = 0; i < 3; i++) {
    const section = book.spine.get(i)
    if (!section) break
    checked++
    try {
      const doc = await Promise.resolve(section.load(book.load.bind(book)))
      const bodyText = (doc.body?.textContent ?? '').replace(/\s+/g, '')
      const images = doc.querySelectorAll('img').length
      if (images >= 1 && bodyText.length < 100) imageSections++
      section.unload()
    } catch {
      // 单个 section 加载失败按非图片页计（保守，避免误切布局）
    }
  }
  if (checked === 0) return false
  return imageSections / checked >= 2 / 3
}

/** 创建渲染（分页或连续流），字号应用到全视图；
 *  方向先走构造参数，再显式调用 direction() 覆盖书籍元数据里的方向 */
export function renderEpub(book: EpubBook, element: HTMLElement, options: EpubRenderOptions): EpubRendition {
  const flow = options.flow ?? 'paginated'
  // 纵向连续流固定 ltr：内容自上而下堆叠，不参与 rtl 的横向镜像
  const dir: 'ltr' | 'rtl' = options.direction === 'rtl' ? 'rtl' : 'ltr'
  const rendition = book.renderTo(element, {
    width: options.width,
    height: options.height,
    flow,
    // continuous 管理器才会在滚动时前后拼接 section；default 只能整屏翻页
    manager: flow === 'scrolled' ? 'continuous' : 'default',
    layout: options.layout,
    spread: flow === 'scrolled' ? 'none' : options.spread,
    defaultDirection: dir,
  })
  rendition.direction(dir)
  if (flow !== 'scrolled') {
    // 显式设置 spread：双页传 min=0 强制生效——epub.js 默认 minSpreadWidth=800，
    // 且构造期 settings.minSpreadWidth || 800 会吞掉 0，只能运行时用 layout.spread(spread, 0) 覆盖
    rendition.spread(options.spread, options.spread === 'always' ? 0 : undefined)
  }
  rendition.themes.fontSize(`${options.fontSize}%`)
  hardenRenditionQueue(rendition)
  return rendition
}
