import { BrowserWindow, screen } from 'electron'
import { handle } from './register'

import { computeShotSize } from '../services/captureShot'
import * as logger from '../services/logger'

import { type CaptureRegionRect } from '../../shared/types'
import { wrap, wrapAsync } from './handlerResult'

export function registerWindowHandlers(getWin: () => BrowserWindow | null): void {

  handle(
    'log:write',
    wrap(({ level, message }: { level: 'info' | 'warn' | 'error'; message: string }) => {
      // 渲染层日志：限长防刷屏
      const truncated = message.length > 2000 ? `${message.slice(0, 2000)}…` : message
      if (level === 'error') logger.error(`[renderer] ${truncated}`)
      else if (level === 'warn') logger.warn(`[renderer] ${truncated}`)
      else logger.info(`[renderer] ${truncated}`)
    })
  )

  handle(
    'window:setFullscreen',
    wrap(({ fullscreen }: { fullscreen: boolean }) => {
      const win = getWin()
      if (!win) return
      win.setFullScreen(fullscreen)
      // 回显请求值：部分平台不保证派发 enter/leave-full-screen，渲染层收不到回传就会
      // 停在旧值（表现为 F 键退不出全屏、Esc 被误判成「返回文库」）。事件回传随后幂等校正。
      if (!win.webContents.isDestroyed()) {
        win.webContents.send('window:fullscreenChanged', { fullscreen })
      }
      logger.info(`[window] setFullscreen ${fullscreen} → isFullScreen=${win.isFullScreen()}`)
    })
  )

  // 全屏状态查询：渲染层启动时同步一次（窗口不存在按非全屏处理，不抛错）
  handle(
    'window:getFullscreen',
    wrap(() => getWin()?.isFullScreen() ?? false)
  )

  // 页面缩放复位（清晰度兜底）：全屏切换后浏览器可能残留视觉缩放与旧尺寸栅格，
  // 表现为整页内容被缩放后发虚。三步均为幂等操作，失败不影响阅读。
  handle(
    'window:resetPageScale',
    wrap(() => {
      const win = getWin()
      if (!win || win.webContents.isDestroyed()) return
      const contents = win.webContents
      contents.setZoomFactor(1)
      void contents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)
      contents.invalidate() // 请求整幅重绘：丢弃按旧尺寸栅格化的中间结果
      logger.info(`[window] resetPageScale zoom=${contents.getZoomFactor()}`)
    })
  )

  handle(
    'window:captureRegion',
    wrapAsync(async (rect: CaptureRegionRect) => {
      const win = getWin()
      if (!win || win.webContents.isDestroyed()) {
        throw { code: 'UNKNOWN', message: '窗口不可用，无法截图' }
      }
      if (!rect || [rect.x, rect.y, rect.width, rect.height].some((n) => !Number.isFinite(n))) {
        throw { code: 'INVALID_PARAMS', message: '截图区域参数无效' }
      }
      // capturePage 捕获合成输出（含 iframe 内容），rect 为 DIP 像素相对内容区左上角，
      // 与渲染层 getBoundingClientRect 同坐标系；越界会返回空图，先钳制到内容区
      const [cw, ch] = win.getContentSize()
      const x = Math.max(0, Math.min(Math.round(rect.x), cw - 1))
      const y = Math.max(0, Math.min(Math.round(rect.y), ch - 1))
      const width = Math.max(1, Math.min(Math.round(rect.width), cw - x))
      const height = Math.max(1, Math.min(Math.round(rect.height), ch - y))
      const image = await win.webContents.capturePage({ x, y, width, height })
      if (image.isEmpty()) {
        throw { code: 'UNKNOWN', message: '截图失败：未取到画面' }
      }
      // 大面积截图（全屏/高 DPI 窗口）先降采样再编码：PNG 编码 + IPC 传输 + 渲染层解码
      // 是 EPUB 全屏翻页动画超出启动预算的主因；快照在卷曲中会被归一化拉伸回目标尺寸
      // DPR 取显示器实际缩放因子而非 NativeImage.getScaleFactors()：
      // capturePage 返回的 NativeImage 不可假定携带与屏幕一致的缩放标记，用它换算会低估物理像素面积
      const size = image.getSize()
      const dpr = screen.getDisplayMatching(win.getBounds()).scaleFactor || 1
      const target = computeShotSize(size.width, size.height, dpr)
      const shot = target
        ? image.resize({ width: target.width, height: target.height, quality: 'best' })
        : image
      // 极端内存紧张时 resize 可能返回空图：回退原图，不阻断翻页
      return (shot.isEmpty() ? image : shot).toPNG()
    })
  )
}
