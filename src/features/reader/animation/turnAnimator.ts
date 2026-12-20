// 翻页覆盖层单例，统一各类效果的播放、取消和清理。
import type { Settings } from '../../../../shared/types'
import { useSettingsStore } from '../../settings/stores/settings'
import { playPageFold } from './pageFold'
import { playPageCurl } from './pageCurl'
import { playBookFlip, type BookFlipOptions } from './bookFlip'
import { playPageFade } from './pageFade'

const players: Record<Settings['pageTurnEffect'], typeof playBookFlip> = {
  curl: playPageCurl,
  flip3d: playBookFlip,
  fold3d: playPageFold,
  fade: playPageFade,
}

export interface TurnCurlHandle {
  cancel: () => void
  /** 正常结束或被取消时兑现一次 */
  done: Promise<void>
}

/** 当前在播的翻页动画；null = 无 */
interface ActiveTurn {
  cancel: () => void
  /** 兑现 done 并回调调用方 onDone（幂等） */
  settle: () => void
}
let active: ActiveTurn | null = null

/**
 * 播放翻页动画（先揭除上一条）。`options.onDone` 在自然结束或取消时调用一次。
 * 无 2D 上下文时底层会同步结束，此时不登记为「在播」。
 */
export function playTurnCurl(options: BookFlipOptions): TurnCurlHandle {
  cancelTurnCurl() // 单例：新动画必须从干净覆盖层开始

  let ended = false
  let settle!: () => void
  const done = new Promise<void>((resolve) => {
    settle = () => {
      if (ended) return
      ended = true
      resolve()
      options.onDone?.()
    }
  })

  let entry: ActiveTurn | null = null
  const effect = useSettingsStore().settings.pageTurnEffect
  const play = Object.prototype.hasOwnProperty.call(players, effect) ? players[effect] : playPageCurl
  const handle = play({
    ...options,
    onDone: () => {
      if (active === entry) active = null
      settle()
    },
  })

  entry = { cancel: handle.cancel, settle }
  if (!ended) active = entry // 同步结束时（无 2D 上下文）不登记

  return {
    cancel: () => {
      if (active === entry) active = null
      handle.cancel()
    },
    done,
  }
}

/** 立即揭除当前翻页动画（幂等）；底层页面已是动画终点 */
export function cancelTurnCurl(): void {
  const current = active
  if (!current) return
  active = null
  current.cancel()
}

/** 是否有翻页动画在播 */
export function isTurnCurlActive(): boolean {
  return active !== null
}
