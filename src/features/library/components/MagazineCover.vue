<template>
  <button class="magazine" :aria-label="label" @focus="emit('showTip', $event)" @blur="emit('hideTip')">
    <span class="stand">
      <span class="volume" :style="{ '--ratio': ratio, '--layers': backBooks?.length ?? 0 }">
        <span v-for="(book, index) in backBooks" :key="book.id" class="back-book"
          :style="{ '--depth': index + 1 }" aria-hidden="true">
          <img v-if="book.coverUrl && failedCovers.get(book.id) !== book.coverUrl"
            :key="book.coverUrl" :src="book.coverUrl" alt="" @error="failedCovers.set(book.id, book.coverUrl)" />
          <span v-else class="spine-title">{{ book.title }}</span>
        </span>
        <span class="front">
          <img v-if="cover && !failed" :key="cover" :src="cover" alt="" @load="onLoad" @error="failed = true" />
          <span v-else class="fallback">{{ title }}</span>
        </span>
        <span v-if="missing" class="missing cover-badge">{{ t('library.book.missingBadge') }}</span>
      </span>
    </span>
    <span class="caption" @pointerenter="emit('showTip', $event)" @pointerleave="emit('hideTip')">
      <span class="name">{{ title }}</span>
      <span v-if="count != null">· {{ tp('common.bookCount', count) }}</span>
    </span>
    <span v-if="progress != null && progress > 0" class="track">
      <span :style="{ width: progress + '%' }" />
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { Book } from '../../../../shared/types'
import { t, tp } from '../../../shared/i18n/index'

const props = defineProps<{
  title: string
  cover?: string | null
  count?: number
  backBooks?: Book[]
  progress?: number | null
  missing?: boolean
}>()
const emit = defineEmits<{ showTip: [event: PointerEvent | FocusEvent]; hideTip: [] }>()
const failedCovers = reactive(new Map<number, string>())
const label = computed(() => [
  props.title,
  props.count != null && tp('common.bookCount', props.count),
  props.progress != null && t('library.book.progress', { percent: props.progress }),
  props.missing && t('library.book.missingBadge'),
].filter(Boolean).join(' · '))

const ratio = ref(0.69)
const failed = ref(false)
watch(() => props.cover, () => {
  failed.value = false
  ratio.value = 0.69
})

function onLoad(event: Event) {
  const image = event.currentTarget as HTMLImageElement
  if (image.naturalHeight) ratio.value = image.naturalWidth / image.naturalHeight
}
</script>

<style scoped>
/* 书位高度由列宽决定，横版、竖版和占位书共用同一底线。 */
button.magazine,
button.magazine:hover:not(:disabled) {
  /* 以收起侧栏时的书位为基准，封面、留白与叠册间距同步缩放。 */
  --scale: calc(100cqw / var(--shelf-slot));
  --height: var(--shelf-height, calc(min(320px, (var(--shelf-slot) - 28px) * 1.45) * var(--scale)));
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  height: calc(var(--height) + var(--caption-space));
  padding: 0 var(--shelf-inset, calc(14px * var(--scale)));
  background: transparent;
  border: 0;
  transform: none;
}

.magazine:focus-visible { outline-offset: -2px; }

.stand {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  width: 100%;
  height: var(--height);
}

.volume {
  --step: min(9cqw, 22px * var(--scale));
  --offset: calc(var(--layers) * var(--step));
  position: relative;
  isolation: isolate;
  margin-left: var(--offset);
  width: min(220px * var(--scale), 100% - var(--offset), var(--height) * var(--ratio));
  aspect-ratio: var(--ratio);
  border-radius: 3px 1px 1px 3px;
  box-shadow: -3px 5px 9px var(--book-shadow), 0 2px 3px var(--book-shadow);
  transition: transform 180ms ease, box-shadow 180ms ease;
}

/* 纸页和折痕分别在封面外侧和内侧绘制，原图不裁切。 */
.volume::after {
  content: '';
  position: absolute;
  left: 100%;
  inset-block: 3px 0;
  width: 6px;
  transform: skewY(22deg);
  transform-origin: left bottom;
  background: repeating-linear-gradient(90deg, light-dark(#c1b9ad, #625f66), light-dark(#fffcf0, #beb9b5) 2px);
  box-shadow: 2px 2px 4px #0002;
}

.front, .front::after, .back-book::after, img, .fallback {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border-radius: inherit;
}

.front {
  overflow: hidden;
  background: var(--surface);
}

.front::after, .back-book::after {
  content: '';
  background: linear-gradient(90deg, #0005, #fff4 2px, #0001 5px, #0003 7px, #fff2 9px, transparent 14px),
    linear-gradient(115deg, light-dark(#fff2, #fff1), transparent 38%, #0001);
  box-shadow: inset 0 0 0 1px light-dark(#0002, #ffffff30);
}

.back-book {
  position: absolute;
  z-index: calc(-1 * var(--depth));
  left: calc(-1 * var(--step) * var(--depth));
  top: min(30%, 8px * var(--depth));
  bottom: 0;
  width: 100%;
  overflow: hidden;
  border-radius: inherit;
  background: linear-gradient(var(--brand-soft), var(--surface-2));
  box-shadow: -3px 3px 6px var(--book-shadow);
}

.back-book img { object-fit: cover; }
.back-book::after { box-shadow: inset -3px 0 8px #0004; }
.spine-title {
  display: block;
  writing-mode: vertical-rl;
  line-height: var(--step);
  margin-top: 12px;
  font-size: 12px;
  white-space: nowrap;
}
.fallback {
  display: grid;
  place-items: center;
  box-sizing: border-box;
  padding: 12%;
  overflow-wrap: anywhere;
  font: bold 19px/1.5 serif;
  background: linear-gradient(145deg, var(--brand-soft), var(--surface-2));
}
.missing { position: absolute; bottom: 8px; left: 10px; }

.caption {
  display: flex;
  color: var(--text);
  gap: 5px;
  max-width: 100%;
  box-sizing: border-box;
  margin-top: 16px;
  padding: 2px 9px;
  border-radius: 8px;
  background: light-dark(#ffffffa6, #211f2ce6);
  font-size: 13px;
  font-weight: 400;
  line-height: 22px;
  white-space: nowrap;
}
.name { overflow: hidden; text-overflow: ellipsis; }
.track {
  margin-top: 4px;
  width: min(70%, 130px);
  height: 3px;
  border-radius: 3px;
  overflow: hidden;
  background: light-dark(#1d1d1f24, #625e76);
}
.track span { display: block; height: 100%; background: var(--home-dark-accent, var(--brand)); }

@media (prefers-reduced-motion: no-preference) {
  .magazine:is(:hover, :focus-visible) .volume {
    transform: translateY(-4px);
    box-shadow: -4px 8px 14px var(--book-shadow), 0 3px 4px var(--book-shadow);
  }
}
</style>
