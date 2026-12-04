// pdf.js 封装：文档加载、按页渲染、封面缩略图渲染
// 对应设计文档 §3.3 / §4.2

// 锁定 pdfjs-dist v4.x：v6 要求 Chromium ≥ 126（URL.parse 等），Electron 30 内置 Chromium 124 不兼容
// pdf.js 封装：文档加载、按页渲染、封面缩略图渲染
// 对应设计文档 §3.3 / §4.2
// 锁定 pdfjs-dist v4.x：v6 要求 Chromium ≥ 126（URL.parse 等），Electron 30 内置 Chromium 124 不兼容
// pdf.js 封装：文档加载、按页渲染、封面缩略图渲染
// 对应设计文档 §3.3 / §4.2
// 锁定 pdfjs-dist v4.x：v6 要求 Chromium ≥ 126（URL.parse 等），Electron 30 内置 Chromium 124 不兼容
// pdf.js 封装：文档加载、按页渲染、封面缩略图渲染
// 对应设计文档 §3.3 / §4.2
// 锁定 pdfjs-dist v4.x：v6 要求 Chromium ≥ 126（URL.parse 等），Electron 30 内置 Chromium 124 不兼容
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { currentDpr,fitRenderBox,SHARPNESS_FIX } from './renderGeometry';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

export type PdfDocument = pdfjsLib.PDFDocumentProxy
export type PdfLoadingTask = pdfjsLib.PDFDocumentLoadingTask
export type PdfRenderTask = pdfjsLib.RenderTask

// pdf.js 运行时资源地址：由主进程 ireader:// 协议从 node_modules/pdfjs-dist 供给。
// 必须显式提供——中文等 CJK 文档中 Identity-H + Adobe-GB1 的复合字体若无 ToUnicode，
// 字体构建阶段必须加载内置 CMap（如 Adobe-GB1-UCS2.bcmap），缺失会导致整段中文不渲染
const CMAP_URL = 'ireader://pdfjs/cmaps/'
const STANDARD_FONT_DATA_URL = 'ireader://pdfjs/standard_fonts/'

/**
 * CMap 数据加载工厂（pdf.js CMapReaderFactory 约定，在主线程执行）。
 * pdf.js 官方工厂对非 http(s) 地址会退回 XMLHttpRequest，这里显式用 fetch
 * 走与书籍文件相同的 ireader:// 通道，保证开发与打包环境行为一致
 */
class IreaderCmapReaderFactory {
  private readonly baseUrl: string
  private readonly isCompressed: boolean

  constructor({ baseUrl, isCompressed }: { baseUrl: string | null; isCompressed?: boolean }) {
    this.baseUrl = baseUrl ?? CMAP_URL
    this.isCompressed = isCompressed !== false
  }

  async fetch({ name }: { name: string }): Promise<{ cMapData: Uint8Array; isCompressed: boolean }> {
    if (!name) throw new Error('CMap name must be specified.')
    const url = `${this.baseUrl}${name}${this.isCompressed ? '.bcmap' : ''}`
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(res.statusText)
      return { cMapData: new Uint8Array(await res.arrayBuffer()), isCompressed: this.isCompressed }
    } catch {
      throw new Error(`Unable to load ${this.isCompressed ? 'binary ' : ''}CMap at: ${url}`)
    }
  }
}

/** 标准字体数据加载工厂（pdf.js StandardFontDataFactory 约定）：Symbol / ZapfDingbats 等回退字形数据 */
class IreaderStandardFontDataFactory {
  private readonly baseUrl: string

  constructor({ baseUrl }: { baseUrl: string | null }) {
    this.baseUrl = baseUrl ?? STANDARD_FONT_DATA_URL
  }

  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    if (!filename) throw new Error('Font filename must be specified.')
    const url = `${this.baseUrl}${filename}`
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(res.statusText)
      return new Uint8Array(await res.arrayBuffer())
    } catch {
      throw new Error(`Unable to load font data at: ${url}`)
    }
  }
}

/** 加载文档并保留 loadingTask（销毁文档需经 task.destroy()） */
export async function loadPdfWithTask(
  url: string
): Promise<{ doc: PdfDocument; task: PdfLoadingTask }> {
  const task = pdfjsLib.getDocument({
    url,
    // CJK 内置 CMap 与标准字体数据必须提供，缺失会导致中文整段不渲染（见 project-study Q2-20261015）
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_DATA_URL,
    // 用自定义工厂接管加载：不依赖 pdf.js 对非 http(s) 地址的 XHR 回退
    CMapReaderFactory: IreaderCmapReaderFactory,
    StandardFontDataFactory: IreaderStandardFontDataFactory,
  })
  return { doc: await task.promise, task }
}

export async function loadPdf(url: string): Promise<PdfDocument> {
  const { doc } = await loadPdfWithTask(url)
  return doc
}

export interface RenderPageOptions {
  /** 目标 canvas，渲染结果直接绘制到其中 */
  canvas: HTMLCanvasElement
  /** CSS 像素宽度（渲染时会乘以 devicePixelRatio 以保证高清） */
  targetWidth?: number
  /** CSS 像素高度 */
  targetHeight?: number
}

/** 同一 canvas 上进行中的渲染登记（canvas 不可并发 render，重入前必须取消旧任务） */
interface ActiveRender {
  task: PdfRenderTask | null
  cancelled: boolean
}
const activeRenders = new WeakMap<HTMLCanvasElement, ActiveRender>()

/**
 * 按页渲染到 canvas，canvas 尺寸会乘以 devicePixelRatio 保证高清屏清晰度。
 * 同一 canvas 重入时自动取消上一次进行中的渲染（被取消时以 resolve 结束而非 reject）。
 */
export function renderPageToCanvas(
  doc: PdfDocument,
  pageNumber: number,
  options: RenderPageOptions
): Promise<void> {
  const prev = activeRenders.get(options.canvas)
  if (prev) {
    prev.cancelled = true // getPage 的 async 间隙内被取消：醒来后不再启动 render
    prev.task?.cancel()
  }
  const entry: ActiveRender = { task: null, cancelled: false }
  activeRenders.set(options.canvas, entry)
  return doRenderPage(doc, pageNumber, options, entry)
}

/**
 * 取消同一 canvas 上进行中的渲染（翻页预取让路用）。
 * 无进行中任务时为空操作；被取消的渲染以 resolve 结束，不会抛错。
 */
export function cancelPdfRender(canvas: HTMLCanvasElement): void {
  const entry = activeRenders.get(canvas)
  if (!entry) return
  entry.cancelled = true
  entry.task?.cancel()
}

/**
 * 画布尺寸（以整数后备像素为基准）：
 * 像素对齐开 → fitRenderBox 先定整数像素再反推 CSS，保证「后备 : 显示 : dpr」严格为 1；
 * 关 → 旧口径（先按 CSS 目标算 scale 再乘 dpr），仅供 DEV 下二分对照用。
 */
function resolveCanvasSize(
  baseWidth: number,
  baseHeight: number,
  options: RenderPageOptions,
  dpr: number
): { pixelWidth: number; cssWidth: number } {
  if (SHARPNESS_FIX.pixelAlign) {
    const box = fitRenderBox(baseWidth, baseHeight, options, dpr)
    return { pixelWidth: box.pixelWidth, cssWidth: box.cssWidth }
  }
  let scale = 1
  if (options.targetWidth) scale = options.targetWidth / baseWidth
  else if (options.targetHeight) scale = options.targetHeight / baseHeight
  return { pixelWidth: Math.max(1, Math.round(baseWidth * scale * dpr)), cssWidth: baseWidth * scale }
}

async function doRenderPage(
  doc: PdfDocument,
  pageNumber: number,
  options: RenderPageOptions,
  entry: ActiveRender
): Promise<void> {
  const page = await doc.getPage(pageNumber)
  if (entry.cancelled) return
  const baseViewport = page.getViewport({ scale: 1 })

  const dpr = currentDpr()
  const size = resolveCanvasSize(baseViewport.width, baseViewport.height, options, dpr)
  const viewport = page.getViewport({ scale: size.pixelWidth / baseViewport.width })
  const canvas = options.canvas
  canvas.width = size.pixelWidth
  canvas.height = Math.round(viewport.height)
  // CSS 尺寸一律由整数像素除以 dpr 得出（不再独立取整），显示时不会被重采样
  canvas.style.width = `${size.cssWidth}px`
  canvas.style.height = `${canvas.height / dpr}px`

  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D context unavailable')

  const task = page.render({ canvasContext: context, viewport })
  entry.task = task
  try {
    await task.promise
  } catch (e) {
    // 被新渲染取消属正常流程，静默；其余错误（页码越界、文档已销毁等）照常抛出
    if ((e as Error)?.name !== 'RenderingCancelledException') throw e
  } finally {
    if (activeRenders.get(canvas) === entry) activeRenders.delete(canvas)
  }
}

/** 渲染第 1 页为封面缩略图，返回 JPEG 的 ArrayBuffer（供 cover:submit 提交） */
export async function renderCoverThumbnail(
  doc: PdfDocument,
  targetWidth = 480,
  quality = 0.8
): Promise<ArrayBuffer> {
  const canvas = document.createElement('canvas')
  await renderPageToCanvas(doc, 1, { canvas, targetWidth })
  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('toBlob failed'))),
      'image/jpeg',
      quality
    )
  })
  return blob.arrayBuffer()
}
