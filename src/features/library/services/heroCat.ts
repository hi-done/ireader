// 陪读猫的动作顺序和步幅。自动活动一轮后入睡，避免持续在阅读入口旁走动。
export type CatPose = 'idle' | 'pet' | 'high-five' | 'walk' | 'read' | 'sleep'
const WALK_MS = 6000

/** @param pose 当前动作 @param reduced 是否开启系统减少动态效果 */
export function nextCatPose(pose: CatPose, reduced: boolean): { after: number; pose: CatPose } | null {
  switch (pose) {
    case 'idle': return reduced ? null : { after: 8000, pose: 'walk' }
    case 'walk': return { after: reduced ? 2000 : WALK_MS, pose: 'read' }
    case 'read': return { after: 46000, pose: 'sleep' }
    case 'sleep': return null
    case 'pet':
    case 'high-five': return { after: 1500, pose: 'idle' }
  }
}

/**
 * 每趟最多走一个身位，窄窗缩短行程。
 * @param stageWidth 书名右侧可行走宽度
 * @param catWidth 猫所在画布宽度
 */
export function catWalkDistance(stageWidth: number, catWidth: number): number {
  return Math.max(0, Math.min(catWidth, stageWidth - catWidth))
}

function clamp(value: number) {
  return Math.max(0, Math.min(1, value))
}

// 两张图集的落脚线略有差别，按八帧顺序记录脚底相对本格的纵坐标。
const soles = [534, 531, 534, 531, 533, 530, 535, 533]

// 行程两端以四分之一秒左右起步或减速，中段保持匀速。
function travelProgress(t: number) {
  const ramp = .12
  const edge = Math.min(t, 1 - t)
  const position = edge < ramp ? edge ** 2 / (2 * ramp) : edge - ramp / 2
  const fraction = position / (1 - ramp)
  return t < .5 ? fraction : 1 - fraction
}

/**
 * 走动一趟分成起身、去程、回望、回程和趴下。
 * @param elapsed 已走动的毫秒数
 * @param distance 行程占猫画布宽度的比例
 */
export function catWalkFrame(elapsed: number, distance: number) {
  const t = clamp(elapsed / WALK_MS)
  const out = clamp((t - .06) / .39)
  const back = clamp((t - .55) / .39)
  const progress = t < .5 ? out : back
  const stride = travelProgress(progress)
  // 收脚帧起步，每趟走三个循环，折返时朝读者停顿。
  const cycle = progress * 3
  // 起身和收步各用 360 毫秒，折返点两侧各用 300 毫秒，按相反顺序播放。
  const angle = Math.min(t / .06, Math.abs(t - .5) / .05, (1 - t) / .06)
  const turn = angle < 1 ? Math.floor(angle * 4) : null
  const step = Math.floor(cycle * 8 + 2.5) % 8
  return {
    travel: (t < .5 ? stride : 1 - stride) * distance,
    step, turn,
    direction: turn === 0 || t < .5 ? 1 : -1,
    ground: 353 - soles[step] * .75,
    tilt: turn === null ? Math.sin(cycle * Math.PI * 2) * .65 : 0,
  }
}

export type CatWalkFrame = ReturnType<typeof catWalkFrame>
