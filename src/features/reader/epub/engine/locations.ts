import { Book as EpubBook, Rendition as EpubRendition } from 'epubjs'

import type { EpubLocationLike, EpubPosition } from './types'

/** 生成全部页定位点（CFI 列表），返回数组；length = 总页数 */
export function generateLocations(book: EpubBook): Promise<string[]> {
  return book.locations.generate(1024)
}

export function positionFromLocation(location: EpubLocationLike): EpubPosition {
  const loc = location.location
  const index =
    typeof loc === 'number' && loc >= 0
      ? loc
      : Math.max(0, (location.displayed?.page ?? 1) - 1)
  return {
    index,
    cfi: location.cfi,
    percentage: Math.round((location.percentage ?? 0) * 1000) / 10,
  }
}

/** 跳转到指定页索引（0 起；要求 locations 已生成） */
export async function displayPageIndex(
  book: EpubBook,
  rendition: EpubRendition,
  index: number
): Promise<void> {
  const total = book.locations.length()
  if (index < 0 || index >= total) return
  const cfi = book.locations.cfiFromLocation(index)
  await rendition.display(cfi)
}
