// 验证正反面绕书脊的方向、交接和落点。
import { describe, expect, it } from 'vitest'
import { flipAngles, flipLayout } from './bookFlip'

describe('整页翻转', () => {
  it('单页从右侧掀起时绕左边缘翻出，反向时绕右边缘翻出', () => {
    expect(flipLayout(true, true)).toEqual({ width: 100, frontLeft: 0, backLeft: null, spine: 0 })
    expect(flipLayout(true, false)).toEqual({ width: 100, frontLeft: 0, backLeft: null, spine: 100 })
  })
  it.each([true, false])('单页到达 90 度即结束，跳帧时也不显示背面（从右侧掀起 %s）', (fromRight) => {
    expect(flipAngles(fromRight, 0.25, true)?.front).toBe(fromRight ? -45 : 45)
    expect(flipAngles(fromRight, 0.5, true)).toBeNull()
    expect(flipAngles(fromRight, 0.53, true)).toBeNull()
  })
  it('双页保持半幅绕中缝翻转', () => {
    expect(flipLayout(false, true)).toEqual({ width: 50, frontLeft: 50, backLeft: 0, spine: 50 })
    expect(flipLayout(false, false)).toEqual({ width: 50, frontLeft: 0, backLeft: 50, spine: 50 })
  })
  it('从右往左翻时旧页正面起步，新页背面平落', () => {
    expect(flipAngles(true, 0, false)?.front).toBeCloseTo(0)
    expect(flipAngles(true, 0.5, false)).toEqual({ front: -90, back: 90 })
    expect(flipAngles(true, 1, false)?.back).toBeCloseTo(0)
  })
  it('反向翻页时镜像旋转，两个纸面始终相差半圈', () => {
    expect(flipAngles(false, 0.25, false)).toEqual({ front: 45, back: -135 })
    expect(flipAngles(false, 0.75, false)).toEqual({ front: 135, back: -45 })
  })
})
