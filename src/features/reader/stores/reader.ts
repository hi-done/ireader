import { defineStore } from 'pinia';
import { markRaw,ref,shallowRef } from 'vue';
import type { Direction,ReadingMode,RowOrder,ZoomMode } from '../../../../shared/types';
import { t } from '../../../shared/i18n/index';
import { ipc } from '../../../shared/ipc/ipc';
import { useSettingsStore } from '../../settings/stores/settings';
import type { PageDocument } from '../canvas/pageRenderer';
import { loadPdfWithTask,type PdfLoadingTask } from '../canvas/pdf';
import { buildSpreads,findSpreadIndexByPage,type Spread } from '../model/spread';

export const useReaderStore = defineStore('reader', () => {
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const bookId = ref<number | null>(null)
  // shallowRef：ref 的 UnwrapRef 会深度展开 pdf 文档对象并丢失类私有字段，_value 与 PageDocument 不再兼容
  const doc = shallowRef<PageDocument | null>(null)
  /** PDF 文档配套的 loadingTask，close 时销毁以释放 pdf.js worker 资源；CBZ 无长生命周期句柄故恒为 null */
  let loadingTask: PdfLoadingTask | null = null
  const numPages = ref(0)
  const mode = ref<ReadingMode>('single')
  const direction = ref<Direction>('rtl')
  /** 纵向双页行内页序：切入 ttb 时取当时的横向方向；默认左→右 */
  const rowOrder = ref<RowOrder>('ltr')
  const coverSinglePage = ref(true)
  /** 本书的单本封面设置：null = 跟随全局设置；非 null 为用户在阅读页显式指定，随进度落盘 */
  const coverSingleOverride = ref<boolean | null>(null)
  const zoomMode = ref<ZoomMode>('fitHeight')
  const zoomScale = ref(1)
  const spreads = ref<Spread[]>([])
  const currentIndex = ref(0)
  /** 翻页导航序号：仅 goTo 递增；模式/方向切换直接改 currentIndex，不递增 */
  const navCount = ref(0)

  function rebuildSpreads(keepPage?: number) {
    spreads.value = buildSpreads(numPages.value, {
      mode: mode.value,
      direction: direction.value,
      coverSinglePage: coverSinglePage.value,
      rowOrder: rowOrder.value,
    })
    if (keepPage !== undefined) {
      currentIndex.value = findSpreadIndexByPage(spreads.value, keepPage)
    }
  }

  async function open(id: number) {
    const settingsStore = useSettingsStore()
    if (!settingsStore.loaded) await settingsStore.load()

    const result = await ipc.reader.open(id)
    bookId.value = id
    if (result.format === 'cbz' || result.format === 'mobi') {
      // 页数来自导入时的页表统计；为 0 说明无可用图片（文字型 / 加密 / 损坏），与 PDF 加载失败同样进错误页
      if (result.numPages <= 0) {
        throw new Error(t(result.format === 'mobi' ? 'reader.mobiNoImages' : 'reader.zipNoImages'))
      }
      doc.value = markRaw({ kind: 'image' as const, format: result.format, bookId: id })
      numPages.value = result.numPages
    } else {
      const loaded = await loadPdfWithTask(result.fileUrl)
      loadingTask = loaded.task
      doc.value = markRaw({ kind: 'pdf' as const, pdf: loaded.doc })
      numPages.value = result.numPages || loaded.doc.numPages
    }

    const progress = result.progress
    mode.value = progress?.mode ?? settingsStore.settings.defaultMode
    direction.value = progress?.direction ?? settingsStore.settings.defaultDirection
    // 纵向行内页序：仅在进度里保存过（上次就是 ttb）时存在，否则保持默认左→右
    rowOrder.value = progress?.rowOrder ?? 'ltr'
    // 单本封面：进度里有值（用户在本节点过按钮）优先，否则跟随全局设置
    coverSingleOverride.value = progress?.coverSinglePage ?? null
    coverSinglePage.value = coverSingleOverride.value ?? settingsStore.settings.coverSinglePage
    zoomMode.value = progress?.zoom.mode ?? 'fitHeight'
    zoomScale.value = progress?.zoom.scale ?? 1

    rebuildSpreads(progress?.page ?? 1)
  }

  function setMode(next: ReadingMode) {
    const page = spreads.value[currentIndex.value]?.firstPage ?? 1
    mode.value = next
    rebuildSpreads(page)
    scheduleSave()
  }

  function setDirection(next: Direction) {
    const page = spreads.value[currentIndex.value]?.firstPage ?? 1
    // 切入纵向时记住当前横向方向作为行内页序（ltr → 左↔右，rtl → 右↔左）；
    // 已在纵向时再切换不动 rowOrder
    if (next === 'ttb' && direction.value !== 'ttb') {
      rowOrder.value = direction.value === 'rtl' ? 'rtl' : 'ltr'
    }
    direction.value = next
    rebuildSpreads(page) // displayOrder 依赖方向镜像，切换后必须重建
    scheduleSave()
  }

  function setZoom(nextMode: ZoomMode, scale = 1) {
    zoomMode.value = nextMode
    zoomScale.value = scale
    scheduleSave()
  }

  /**
   * 单本「双页封面单独成页」：写入本书覆盖值并立即重建页组。
   * 页码按当前页重新定位（与 setMode 同口径），避免组边界变化导致跳页。
   * @param next true = 封面单独成页；false = 封面与第 1 页并排
   */
  function setCoverSinglePage(next: boolean) {
    const page = spreads.value[currentIndex.value]?.firstPage ?? 1
    coverSingleOverride.value = next
    coverSinglePage.value = next
    rebuildSpreads(page)
    scheduleSave()
  }

  function goTo(index: number) {
    if (index < 0 || index >= spreads.value.length) return
    currentIndex.value = index
    navCount.value++
    scheduleSave()
  }

  function next() {
    goTo(currentIndex.value + 1)
  }

  function prev() {
    goTo(currentIndex.value - 1)
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(flushProgress, 1000)
  }

  function flushProgress() {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    if (bookId.value == null) return
    const page = spreads.value[currentIndex.value]?.firstPage ?? 1
    ipc.reader.saveProgress(bookId.value, {
      page,
      mode: mode.value,
      direction: direction.value,
      rowOrder: rowOrder.value,
      // null = 跟随全局：未点过按钮的书不固化全局值，设置页改全局后它仍跟随
      coverSinglePage: coverSingleOverride.value,
      zoom: { mode: zoomMode.value, scale: zoomScale.value },
      updatedAt: Date.now(),
    })
  }

  function close() {
    flushProgress()
    void loadingTask?.destroy().catch(() => undefined)
    loadingTask = null
    doc.value = null
    bookId.value = null
    spreads.value = []
    currentIndex.value = 0
  }

  return {
    bookId,
    doc,
    numPages,
    mode,
    direction,
    rowOrder,
    coverSinglePage,
    coverSingleOverride,
    zoomMode,
    zoomScale,
    spreads,
    currentIndex,
    navCount,
    open,
    setMode,
    setDirection,
    setZoom,
    setCoverSinglePage,
    goTo,
    next,
    prev,
    flushProgress,
    close,
  }
})
