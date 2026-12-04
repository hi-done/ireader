<template>
  <div
    ref="rootEl"
    class="reader-view"
    @wheel="onWheel"
    @mousemove="onMouseMove"
    @mousedown="onMouseDown"
    @mouseup="onMouseUp"
  >
    <ReaderTopBar
      :visible="barsVisible"
      :title="bookTitle"
      :previous-book-disabled="prevBookId == null"
      :next-book-disabled="nextBookId == null"
      :back-label="t('common.back')"
      :previous-book-label="t('reader.prevBook')"
      :next-book-label="t('reader.nextBook')"
      :previous-book-aria-label="t('reader.prevBookTitle')"
      :next-book-aria-label="t('reader.nextBookTitle')"
      @back="goBack"
      @previous-book="switchBook(-1)"
      @next-book="switchBook(1)"
    >
        <button @click="reader.setMode(reader.mode === 'single' ? 'double' : 'single')">
          {{ reader.mode === 'single' ? t('reader.single') : t('reader.double') }}
        </button>
        <!-- 单本封面单独成页：单页模式该值无视觉效果，故仅双页渲染；文字即当前生效态 -->
        <button
          v-if="reader.mode === 'double'"
          class="cover-single"
          @click="reader.setCoverSinglePage(!reader.coverSinglePage)"
        >
          {{ reader.coverSinglePage ? t('reader.coverSolo') : t('reader.coverPair') }}
        </button>
        <SelectMenu
          class="direction-select"
          :model-value="reader.direction"
          :options="DIRECTION_OPTIONS"
          :label="t('reader.direction')"
          @change="onDirectionSelect"
          @open="pinBars"
          @close="unpinBars"
          @trigger-enter="openDirectionTip"
          @trigger-leave="closeTip"
        />
        <SelectMenu
          class="zoom-select"
          :model-value="reader.zoomMode"
          :options="ZOOM_MODE_OPTIONS"
          :label="t('reader.zoom')"
          @change="onZoomSelect"
          @open="pinBars"
          @close="unpinBars"
          @trigger-enter="openZoomTip"
          @trigger-leave="closeTip"
        />
        <!-- AI 框选翻译：按钮 + 动作下拉（全部隐藏 / 全部折叠 / 全部展开） -->
        <AiReaderMenu
          ref="aiMenuRef"
          :ready="aiReady"
          :active="ai.selecting"
          :has-records="hasAiRecords"
          :hidden-all="ai.hiddenAll"
          @toggle="onAiButton"
          @hide-all="onAiHideAll"
          @collapse-all="onAiCollapseAll"
          @expand-all="onAiExpandAll"
          @open="onAiMenuOpen"
          @close="onAiMenuClose"
          @trigger-enter="openAiTip"
          @trigger-leave="closeTip"
        />
        <button
          :aria-label="t('reader.fullscreen')"
          @click="toggleFullscreen"
          @pointerenter="openFullscreenTip"
          @pointerleave="closeTip"
          @focus="openFullscreenTip"
          @blur="closeTip"
        >⛶</button>
    </ReaderTopBar>

    <div ref="pageAreaEl" class="page-area" :class="{ 'is-vertical': isVertical }">
      <div v-if="loadError" class="state-tip">
        <p>{{ t('reader.loadFailed', { message: loadError }) }}</p>
        <button @click="goBack">{{ t('reader.backToLibrary') }}</button>
      </div>
      <div v-else-if="!reader.doc" class="state-tip">{{ t('reader.loading') }}</div>
      <!-- 上→下：纵向连续滚动，不播翻页动画，行间固定间隙 -->
      <VerticalScrollView
        v-else-if="isVertical && verticalSource"
        ref="verticalRef"
        :rows="verticalRows"
        :initial-page="initialVerticalPage"
        :sizing="verticalSizing"
        :source="verticalSource"
        :ai-book-title="aiBookTitle"
        :ai-selectable="ai.selecting"
        :ai-visible="!aiOverlayHidden"
        :ai-page-offset="0"
        @page-change="onVerticalPageChange"
        @turn="verticalStep"
      />
      <template v-else>
        <!-- margin:auto：内容小于视口时居中，超出视口时可滚动到边缘 -->
        <div ref="pageContentEl" class="page-content">
          <div
            v-for="(page, i) in currentDisplayPages"
            :key="i"
            class="page-wrap"
          >
            <!-- key 用索引：单双页切换时同位置 canvas 复用同一 DOM，配合 pdf 层的自动取消正确工作 -->
            <canvas :ref="(el) => setCanvasRef(i, el)" />
            <!-- AI 译文覆盖层：与页盒同尺寸，按真实页码命中本页记录 -->
            <AiTranslationLayer
              :page="page"
              :book-title="bookTitle"
              :selectable="ai.selecting"
              :visible="!aiOverlayHidden"
            />
          </div>
        </div>
        <div class="hotzone hotzone-left" @click="onHotzoneClick('left')" />
        <div class="hotzone hotzone-right" @click="onHotzoneClick('right')" />
      </template>
    </div>

    <!-- DEV 诊断面板：Ctrl+Alt+Shift+D 采样后显示（正式构建不渲染；同一份文本已写入主进程日志） -->
    <pre v-if="isDev && sharpnessReport" class="debug-panel">{{ sharpnessReport }}</pre>

    <ReaderPageControls
      :visible="barsVisible"
      :label="`${currentPageLabel} / ${reader.numPages}`"
      :value="reader.currentIndex"
      :max="Math.max(0, reader.spreads.length - 1)"
      :previous-disabled="reader.currentIndex <= 0"
      :next-disabled="reader.currentIndex >= reader.spreads.length - 1"
      :previous-label="t('reader.prevPage')"
      :next-label="t('reader.nextPage')"
      @previous="onNavStep(-1)"
      @next="onNavStep(1)"
      @slide-input="onSlide"
      @slide-change="onSlideEnd"
    />

    <!-- 选词 / 未启用提示：底部上方居中胶囊，自动淡出 -->
    <div v-if="aiNotice" class="ai-notice">{{ aiNotice }}</div>

    <!-- 提示浮层：Teleport 到 body，顶栏毛玻璃的固定包含块不影响坐标；同一视图只挂一个实例 -->
    <CardTip
      :visible="tipAnchor !== null"
      :anchor="tipAnchor"
      :text="tipText"
      :placement="tipPlacement"
      :align="tipAlign"
      @dismiss="closeTip"
    />
  </div>
</template>

<script setup lang="ts">
import SelectMenu from '../../../shared/ui/SelectMenu.vue'
import CardTip from '../../../shared/ui/CardTip.vue'
import VerticalScrollView from '../components/VerticalScrollView.vue'
import AiReaderMenu from '../components/AiReaderMenu.vue'
import AiTranslationLayer from '../components/AiTranslationLayer.vue'
import ReaderTopBar from '../components/ReaderTopBar.vue'
import ReaderPageControls from '../components/ReaderPageControls.vue'
import { useCanvasReader } from './useCanvasReader';
const props = defineProps<{ bookId: number }>()
const emit = defineEmits<{ 'load-error': [failed: boolean] }>()
const {
  t,
  toggleFullscreen,
  reader,
  ai,
  prevBookId,
  nextBookId,
  switchBook,
  goBack,
  isDev,
  sharpnessReport,
  ZOOM_MODE_OPTIONS,
  DIRECTION_OPTIONS,
  barsVisible,
  tipAnchor,
  tipText,
  tipPlacement,
  tipAlign,
  closeTip,
  openFullscreenTip,
  openZoomTip,
  openDirectionTip,
  openAiTip,
  aiReady,
  hasAiRecords,
  aiMenuRef,
  aiNotice,
  onAiButton,
  onAiHideAll,
  onAiCollapseAll,
  onAiExpandAll,
  onAiMenuOpen,
  onAiMenuClose,
  aiOverlayHidden,
  loadError,
  pageAreaEl,
  rootEl,
  pageContentEl,
  bookTitle,
  aiBookTitle,
  currentDisplayPages,
  currentPageLabel,
  isVertical,
  verticalRef,
  verticalRows,
  initialVerticalPage,
  verticalSizing,
  verticalSource,
  onVerticalPageChange,
  verticalStep,
  onNavStep,
  onDirectionSelect,
  setCanvasRef,
  onHotzoneClick,
  onSlide,
  onSlideEnd,
  onWheel,
  onZoomSelect,
  pinBars,
  unpinBars,
  onMouseMove,
  onMouseDown,
  onMouseUp,
} = useCanvasReader(props, emit)
</script>

<style scoped>
.reader-view {
  position: relative;
  width: 100%;
  height: 100%;
  background: #000;
  overflow: hidden;
  outline: none;
}

/* —— AI 框选翻译：入口按钮组的样式随组件（AiReaderMenu）自带 —— */

/* 底部提示胶囊：选词提示 / 未启用提示 */
.ai-notice {
  position: absolute;
  left: 50%;
  bottom: 64px;
  z-index: 4;
  transform: translateX(-50%);
  padding: 8px 14px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(12px) saturate(160%);
  color: #fff;
  font-size: 12px;
  line-height: 1.3;
  pointer-events: none;
  animation: ai-notice-in 160ms ease-out;
}

@keyframes ai-notice-in {
  from {
    opacity: 0;
    transform: translate(-50%, 6px);
  }
  to {
    opacity: 1;
    transform: translate(-50%, 0);
  }
}

/* 翻页 / 重排 / 停留计时期间隐藏译文覆盖层（作用于子组件根节点）：橡皮筋等残留元素一并隐身 */
.reader-view.ai-overlay-fading .ai-layer {
  opacity: 0;
  /* 隐藏必须瞬时：120ms 淡出会与新页首帧叠成「闪一下再消失」 */
  transition: none;
}

/* 隐身期间也不吃指针：否则会点到看不见的框 / 选词热区，连带吞掉热区翻页（子元素各自声明了 auto） */
.reader-view.ai-overlay-fading :deep(.ai-layer),
.reader-view.ai-overlay-fading :deep(.ai-layer *) {
  pointer-events: none;
}

.ai-layer {
  transition: opacity 0.12s ease;
}

.page-area {
  width: 100%;
  height: 100%;
  overflow: auto;
  display: flex;
  /* 隐藏滚动条（双页适高时水平滚动条白色轨道横在底部，影响阅读）：
     滚动能力保留，用拖拽平移 / 滚轮 / 方向键导航 */
  scrollbar-width: none;
}

/* 上→下：纵向视图是唯一滚动容器，外层不参与布局与滚动 */
.page-area.is-vertical {
  display: block;
  overflow: hidden;
}

.page-area::-webkit-scrollbar {
  display: none;
}

.page-wrap {
  /* canvas 是 inline 元素：行内基线的 descender 会在底部留出缝隙，必须块化消除 */
  display: block;
  line-height: 0;
  /* AI 译文覆盖层的定位父级：覆盖层用 inset:0 铺满页盒，坐标全部百分比 */
  position: relative;
}

.page-content {
  margin: auto;
  display: flex;
  align-items: center;
  /* 双页对页紧贴，不留间隙；无内边距，页面贴满视口 */
  gap: 0;
  padding: 0;
}

/* —— 翻页动画：纸张卷曲由 pageCurl.ts 覆盖层绘制，此处仅保留位图上屏的短淡入 —— */
.page-wrap canvas {
  animation: canvas-in 160ms ease-out;
}

@keyframes canvas-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

/* 系统开启“减弱动态效果”时关闭动画 */
@media (prefers-reduced-motion: reduce) {
  .page-wrap canvas {
    animation: none;
  }
}

/* 尺寸完全由渲染层决定（style.width/height 即渲染目标尺寸），不做 CSS 钳制：
   钳制会让静态显示盒小于渲染尺寸，与快照/翻页动画的坐标系不一致，翻页时出现伸缩/缩放感；
   内容超出视口时由 .page-area 滚动 / 拖拽平移承接 */
.page-wrap canvas {
  display: block;
}

.state-tip {
  margin: auto;
  color: #888;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.state-tip button {
  padding: 6px 16px;
  border: 1px solid #555;
  border-radius: 4px;
  background: transparent;
  color: #ccc;
  cursor: pointer;
}

.hotzone {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 33%;
  z-index: 1;
}

.hotzone-left {
  left: 0;
}

.hotzone-right {
  right: 0;
}

</style>

<style>
/* 拖拽平移中的全局反馈（非 scoped，作用于 body） */
body.panning {
  cursor: grabbing !important;
  user-select: none;
}
</style>
