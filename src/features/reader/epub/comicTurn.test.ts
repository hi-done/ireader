// 漫画纸面裁剪与中缝定位。
import { describe, expect, it } from 'vitest'
import { comicBounds } from './comicTurn'

describe('EPUB 漫画翻页范围', () => {
  const area = { left: 20, top: 10, width: 1000, height: 600 }
  const page = { left: 320, top: 10, width: 400, height: 600 }
  it('单页排除两侧黑边，保留新旧页并集', () => {
    expect(comicBounds(area, [page, { ...page, left: 300 }], true)).toEqual({
      ...page, left: 300, width: 420,
    })
  })
  it('双页宽度不同时保持中缝不动，左右翻页对称', () => {
    for (const left of [120, 520]) {
      expect(comicBounds(area, [{ ...page, left }], false)).toEqual({
        ...page, left: 120, width: 800,
      })
    }
  })
  it('放大的画面裁到阅读区边缘', () => {
    expect(comicBounds(area, [{ left: 0, top: -30, width: 1200, height: 820 }], true)).toEqual(area)
  })
  it('空页和视口外的页面不生成快照', () => {
    expect(comicBounds(area, [], false)).toBeNull()
    expect(comicBounds(area, [{ ...page, left: 1020 }], false)).toBeNull()
  })
})
