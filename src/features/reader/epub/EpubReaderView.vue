<template>
  <div ref="rootEl" class="reader-view" @mousemove="onMouseMove" @wheel="onRootWheel">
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
      :z-index="2"
      @back="goBack"
      @previous-book="switchBook(-1)"
      @next-book="switchBook(1)"
    >
        <!-- 文字型纵向（连续正文无页边界）不支持双页：置灰并用卡片提示原因；
             禁用按钮不派发指针事件，故提示挂在包裹层 -->
        <span
          class="spread-guard"
          @pointerenter="openSpreadTip"
          @pointerleave="closeTip"
          @focusin="openSpreadTip"
          @blur="closeTip"
        >
          <button :disabled="isVerticalText" @click="store.toggleSpread()">
            {{ store.spread === 'always' ? t('reader.double') : t('reader.single') }}
          </button>
        </span>
        <!-- 单本封面单独成页：仅图片型书双页模式有视觉效果，文字型书该值无意义；
             文字即当前生效态，与相邻「单页/双页」按钮一致 -->
        <button
          v-if="store.layout === 'pre-paginated' && store.spread === 'always'"
          class="cover-single"
          @click="store.setCoverSinglePage(!store.coverSinglePage)"
        >
          {{ store.coverSinglePage ? t('reader.coverSolo') : t('reader.coverPair') }}
        </button>
        <SelectMenu
          class="direction-select"
          :model-value="store.direction"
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
          :model-value="zoomValue"
          :options="zoomOptions"
          :label="isImageLayout ? t('reader.zoom') : t('reader.fontSize')"
          @change="onZoomSelect"
          @open="pinBars"
          @close="unpinBars"
          @trigger-enter="openZoomTip"
          @trigger-leave="closeTip"
        />
        <!-- AI 框选翻译：图片型书（横向 / 上→下）显示；文字型无稳定页边界，不渲染 -->
        <AiReaderMenu
          v-if="isImageLayout"
          ref="aiMenuRef"
          :ready="aiReady"
          :active="ai.selecting"
          :has-records="hasAiRecords"
          :hidden-all="ai.hiddenAll"
          @toggle="onAiButton"
          @hide-all="onAiHideAll"
          @collapse-all="onAiCollapseAll"
          @expand-all="onAiExpandAll"
          @open="pinBars"
          @close="unpinBars"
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

    <div ref="pageAreaEl" class="page-area">
      <!-- epub.js 渲染容器：始终在布局中（打开时必须有确定宽高），加载态用提示层覆盖 -->
      <div
        ref="epubAreaEl"
        class="epub-area"
        :class="{ 'is-vertical': isVerticalText }"
      />
      <div v-if="loadError" class="state-tip">
        <p>{{ t('reader.loadFailed', { message: loadError }) }}</p>
        <button @click="goBack">{{ t('reader.backToLibrary') }}</button>
      </div>
      <div v-else-if="!store.ready || switching" class="state-tip">{{ t('reader.loading') }}</div>
      <div
        v-if="store.ready && !loadError && !isVerticalImage"
        class="hotzone hotzone-left"
        @click="onHotzoneClick('left')"
      />
      <div
        v-if="store.ready && !loadError && !isVerticalImage"
        class="hotzone hotzone-right"
        @click="onHotzoneClick('right')"
      />
      <!-- 图片型 + 上→下：canvas 纵向视图（连续流会强制单列，故不建 rendition） -->
      <VerticalScrollView
        v-if="verticalSource"
        ref="verticalRef"
        class="epub-vertical"
        :rows="store.verticalRows"
        :initial-page="initialVerticalPage"
        :sizing="verticalSizing"
        :source="verticalSource"
        :ai-book-title="aiBookTitle"
        :ai-selectable="ai.selecting"
        :ai-visible="true"
        :ai-page-offset="1"
        @page-change="onVerticalPageChange"
        @turn="onVerticalStep"
      />
      <!-- 图片型横向：epub.js 是 iframe 渲染、无 canvas，按每页图片盒叠覆盖层，裁剪走区域截图 -->
      <div
        v-if="isImageHorizontal && aiBookTitle"
        ref="aiStageEl"
        class="ai-stage"
        :class="{ selecting: ai.selecting }"
      >
        <div
          v-for="box in aiPageBoxes"
          :key="box.page"
          class="ai-stage-page"
          :style="{
            left: `${box.left}px`,
            top: `${box.top}px`,
            width: `${box.width}px`,
            height: `${box.height}px`,
          }"
        >
          <AiTranslationLayer
            :page="box.page"
            :book-title="aiBookTitle"
            :selectable="ai.selecting"
            :visible="aiOverlayVisible"
            :animate-in="false"
            :capture-source="captureAiPage"
          />
        </div>
      </div>
    </div>

    <!-- DEV 诊断面板：Ctrl+Shift+D 切换（默认隐藏，正式构建不渲染） -->
    <pre v-if="isDev && showDiag" class="debug-panel">{{ diagLines }}</pre>

    <ReaderPageControls
      :visible="barsVisible"
      :label="locationLabel"
      :value="sliderIndex"
      :max="Math.max(0, totalPages - 1)"
      :previous-disabled="store.current?.index === 0 || !store.ready"
      :next-disabled="atEnd"
      :slider-disabled="!store.locationsReady"
      :slider-label="t('reader.dragToSeek')"
      :previous-label="t('reader.prevPage')"
      :next-label="t('reader.nextPage')"
      :z-index="2"
      @previous="requestTurn('back')"
      @next="requestTurn('forward')"
      @slide-input="onSlideInput"
      @slide-change="onSlideChange"
      @pointerenter="openSeekTip"
      @pointerleave="closeTip"
      @focus="openSeekTip"
      @blur="closeTip"
      @pointerdown="closeTip"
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
import { useEpubReader } from './useEpubReader';
const props = defineProps<{ bookId: number }>()
const emit = defineEmits<{ 'load-error': [failed: boolean] }>()
const {
  t,
  toggleFullscreen,
  isDev,
  store,
  ai,
  prevBookId,
  nextBookId,
  switchBook,
  goBack,
  barsVisible,
  tipAnchor,
  tipText,
  tipPlacement,
  tipAlign,
  closeTip,
  openFullscreenTip,
  openZoomTip,
  openSeekTip,
  openDirectionTip,
  openSpreadTip,
  loadError,
  switching,
  epubAreaEl,
  pageAreaEl,
  rootEl,
  diagLines,
  showDiag,
  bookTitle,
  aiReady,
  hasAiRecords,
  aiMenuRef,
  aiNotice,
  onAiButton,
  onAiHideAll,
  onAiCollapseAll,
  onAiExpandAll,
  aiBookTitle,
  openAiTip,
  totalPages,
  locationLabel,
  atEnd,
  DIRECTION_OPTIONS,
  isVerticalText,
  isVerticalImage,
  verticalRef,
  verticalSource,
  verticalSizing,
  initialVerticalPage,
  requestTurn,
  sliderIndex,
  onSlideInput,
  onSlideChange,
  onVerticalPageChange,
  onVerticalStep,
  onDirectionSelect,
  onHotzoneClick,
  isImageLayout,
  isImageHorizontal,
  aiStageEl,
  aiPageBoxes,
  aiOverlayVisible,
  captureAiPage,
  zoomValue,
  zoomOptions,
  onZoomSelect,
  onRootWheel,
  pinBars,
  unpinBars,
  onMouseMove,
} = useEpubReader(props, emit)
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

/* 底部提示胶囊：选词提示 / 未启用提示（高于顶底栏 z2） */
.ai-notice {
  position: absolute;
  left: 50%;
  bottom: 64px;
  z-index: 3;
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

.page-area {
  position: relative;
  width: 100%;
  height: 100%;
}

.epub-area {
  position: absolute;
  inset: 0;
}

/* 上→下（文字型）：epub.js 连续流的容器自带纵向滚动，章节间用 padding 留固定间隙。
   用 padding 而非 margin：IframeView.bounds() 含 padding，连续流 erase() 会按 bounds
   高度补偿滚动位置，不会产生 16px 漂移 */
.epub-area.is-vertical :deep(.epub-container > .epub-view + .epub-view) {
  padding-top: 16px;
}

.epub-area.is-vertical :deep(.epub-container) {
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.28) transparent;
}

.epub-area.is-vertical :deep(.epub-container)::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.epub-area.is-vertical :deep(.epub-container)::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.28);
  border-radius: 4px;
}

/* 上→下（图片型）：纵向 canvas 视图覆盖在布局占位的 .epub-area 之上；
   后者不可 display:none，否则切回横向时矩形为 0×0 建不了引擎 */
.epub-vertical {
  position: absolute;
  inset: 0;
  z-index: 1;
}

/* 图片型横向：每页一个绝对定位页盒，坐标口径与自适应缩放后的图片盒一致 */
.ai-stage {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}

/* 选词态接管整块阅读区：拖框不穿透到 iframe / 热区触发翻页 */
.ai-stage.selecting {
  pointer-events: auto;
  cursor: crosshair;
}

/* 页盒本身不吃指针：只有内部 .ai-layer 在选词态接管，常态仍由热区翻页 */
.ai-stage-page {
  position: absolute;
  pointer-events: none;
}

.state-tip {
  position: absolute;
  inset: 0;
  z-index: 2;
  color: #888;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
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
