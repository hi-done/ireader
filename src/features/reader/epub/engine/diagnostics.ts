import { Rendition as EpubRendition } from 'epubjs'

import type { EpubManagerLike } from './types'

// —— DEV 诊断缓冲（阅读界面 debug 面板读取；仅开发模式收集）——
const diagBuffer: string[] = []

// 封面策略相关日志单独持久化：渲染日志量大，混在共用缓冲会被快速冲掉
const coverDiagBuffer: string[] = []

// 导航（next/prev）链路日志单独持久化：翻页无反应时无渲染日志，但需跨多秒保留
const navDiagBuffer: string[] = []

export function getEpubDiag(): string[] {
  return [...coverDiagBuffer, ...navDiagBuffer, ...diagBuffer.slice(-10)]
}

export function pushEpubDiag(msg: string) {
  if (import.meta.env?.DEV !== true) return
  diagBuffer.push(msg)
  if (diagBuffer.length > 120) diagBuffer.splice(0, diagBuffer.length - 120)
}

export function pushCoverDiag(msg: string) {
  if (import.meta.env?.DEV !== true) return
  coverDiagBuffer.push(msg)
  if (coverDiagBuffer.length > 30) coverDiagBuffer.splice(0, coverDiagBuffer.length - 30)
}

export function pushNavDiag(msg: string) {
  if (import.meta.env?.DEV !== true) return
  navDiagBuffer.push(msg)
  if (navDiagBuffer.length > 60) navDiagBuffer.splice(0, navDiagBuffer.length - 60)
}

/**
 * DEV 导航链路插桩：包装 manager.next/prev，在调用前后记录内部状态快照
 * （视图数、容器滚动状态、布局 delta/divisor），用于定位「翻页无反应但跳页正常」。
 * 须等 rendition.started（manager 异步创建）后再安装；仅开发模式收集。
 */
export async function instrumentNavigation(rendition: EpubRendition): Promise<void> {
  if (import.meta.env?.DEV !== true) return
  await (rendition as unknown as { started?: Promise<unknown> }).started
  const manager = (rendition as unknown as { manager?: EpubManagerLike | null }).manager
  if (!manager) return

  function snap(action: string): string {
    const l = manager!.layout
    const c = manager!.container as HTMLElement | null | undefined
    return (
      `[nav] ${action} views=${manager!.views?.length ?? '?'} ` +
      `scrollL=${c?.scrollLeft ?? '?'} scrollW=${c?.scrollWidth ?? '?'} ` +
      `offW=${c?.offsetWidth ?? '?'} delta=${l?.delta ?? '?'} ` +
      `divisor=${l?.divisor ?? '?'} name=${l?.name ?? '?'} paginated=${manager!.isPaginated ?? '?'}`
    )
  }

  for (const name of ['next', 'prev'] as const) {
    const orig = manager[name]
    if (typeof orig !== 'function') continue
      ; (manager as unknown as Record<string, unknown>)[name] = function(this: unknown) {
        pushNavDiag(snap(`${name} enter`))
        let result: unknown
        try {
          result = orig.call(this)
        } catch (e) {
          pushNavDiag(`[nav] ${name} throw ${e instanceof Error ? e.message : String(e)}`)
          throw e
        }
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          ; (result as Promise<unknown>).then(
            () => pushNavDiag(snap(`${name} done`)),
            (e: unknown) =>
              pushNavDiag(`[nav] ${name} reject ${e instanceof Error ? e.message : String(e)}`)
          )
        } else {
          pushNavDiag(snap(`${name} done sync`))
        }
        return result
      }
  }

  // 原生 next/prev 的 then 错误回调是 `(err) => { return err; }`，会把 append/render
  // 失败吞掉：翻页静默无反应、页面不变。包装 append 单独记录失败原因。
  const origAppend = manager.append
  if (typeof origAppend === 'function') {
    manager.append = function(this: unknown, section: unknown): Promise<unknown> {
      const idx = (section as { index?: number } | null)?.index
      pushNavDiag(`[nav] append enter idx=${idx ?? '?'} views=${manager!.views?.length ?? '?'}`)
      let result: unknown
      try {
        result = origAppend.call(this, section)
      } catch (e) {
        pushNavDiag(`[nav] append throw idx=${idx ?? '?'} ${e instanceof Error ? e.message : String(e)}`)
        return Promise.reject(e)
      }
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        return (result as Promise<unknown>).then(
          (v) => {
            pushNavDiag(`[nav] append done idx=${idx ?? '?'}`)
            return v
          },
          (e: unknown) => {
            pushNavDiag(`[nav] append reject idx=${idx ?? '?'} ${e instanceof Error ? e.message : String(e)}`)
            throw e
          }
        )
      }
      return Promise.resolve(result)
    }
  }
  pushNavDiag('[nav] instrument installed')
}
