// 检查折线交点、纸张反射和单页与双页的落点。
import { describe, expect, it } from 'vitest'
import { foldGeometry } from './pageFold'

describe('折线翻转', () => {
  it('从上角掀起，折线先触及外侧边再触及底边', () => {
    const start = foldGeometry(800, 600, 0.1, false, true)
    expect(start.endX).toBeCloseTo(800)
    expect(start.endY).toBeLessThan(600)
    const late = foldGeometry(800, 600, 0.85, false, true)
    expect(late.endX).toBeLessThan(800)
    expect(late.endY).toBe(600)
  })
  it.each([true, false])('反射保持折线上两端点和纸张比例（从右侧掀起 %s）', (right) => {
    const { top, endX, endY, matrix } = foldGeometry(800, 600, 0.45, false, right)
    const [a, b, c, d, e, f] = matrix
    for (const [x, y] of [[top, 0], [endX, endY]]) {
      expect(a * x + c * y + e).toBeCloseTo(x)
      expect(b * x + d * y + f).toBeCloseTo(y)
    }
    expect(a * d - b * c).toBeCloseTo(-1)
  })
  it.each([true, false])('双页落在中缝且单页翻出阅读区（从右侧掀起 %s）', (right) => {
    const spread = foldGeometry(800, 600, 1, false, right)
    expect(spread.top).toBe(400)
    expect(spread.matrix[0] * spread.edge + spread.matrix[4]).toBeCloseTo(right ? 0 : 800)
    const single = foldGeometry(800, 600, 1, true, right)
    expect(single.top).toBe(right ? 0 : 800)
    expect(single.matrix[0] * single.edge + single.matrix[4]).toBeCloseTo(right ? -800 : 1600)
  })
})
