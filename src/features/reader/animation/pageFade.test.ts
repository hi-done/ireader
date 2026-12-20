// 验证平滑切换的首尾画面及过渡方向。
import { describe, expect, it } from 'vitest'
import { pageFadeOpacity } from './pageFade'

describe('平滑切换', () => {
  it('从完整旧页过渡到完整新页，中点两页等比例混合', () => {
    expect([0, 0.5, 1].map(pageFadeOpacity)).toEqual([1, 0.5, 0])
  })

  it('旧页透明度单调下降，首尾变化慢于中段', () => {
    const frames = [0, 0.25, 0.5, 0.75, 1].map(pageFadeOpacity)
    expect(frames).toEqual([1, 0.84375, 0.5, 0.15625, 0])
  })
})
