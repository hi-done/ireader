<template>
  <section class="recent-hero" :class="{ 'has-art': imageUrl, 'is-loading-art': isLoadingArt }" aria-labelledby="recent-reading-label">
    <div v-if="imageUrl" :key="imageUrl" class="hero-art" aria-hidden="true">
      <img :src="imageUrl" alt="" class="hero-blur" />
      <img :src="imageUrl" alt="" class="hero-sharp" @error="onImageError" />
    </div>
    <div class="hero-content">
      <p class="hero-label">
        <span id="recent-reading-label">{{ t('library.hero.recent') }}</span>
        <span class="resume-hint" aria-hidden="true">
          {{ t('library.hero.resume') }}
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
            <path d="M3 8h10m-4-4 4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
      </p>
      <h2>
        <button type="button" class="hero-title"
          :aria-label="book.title + ' · ' + t('library.hero.resume')" @click="emit('open', book.id)">
          <span>{{ book.title }}</span>
        </button>
      </h2>
      <div class="hero-progress">
        <progress v-if="percent !== null" :value="percent" max="100" :aria-label="t('library.hero.progress')" />
        <span v-if="finished">{{ t('library.hero.finished') }} · 100%</span>
        <span v-else-if="percent !== null">{{ percent }}%</span>
        <span v-else-if="book.progress">{{ t('library.hero.position', { page }) }}</span>
        <span v-else>{{ t('library.hero.noProgress') }}</span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Book } from '../../../../shared/types'
import { t } from '../../../shared/i18n/index'
import { isReadingComplete, progressPercentOf, thumbPageOf } from '../../reader/model/bookProgress'
import { getPdfPageThumb, resolveCurrentPageThumb } from '../services/pageThumbnail'

const props = defineProps<{ book: Book }>()
const emit = defineEmits<{ open: [bookId: number] }>()

const page = computed(() => thumbPageOf(props.book))
const finished = computed(() => isReadingComplete(props.book))
const percent = computed(() => {
  const value = progressPercentOf(props.book)
  if (value === null || !Number.isFinite(value)) return null
  return finished.value ? 100 : Math.max(0, Math.min(99, value))
})
const currentThumb = computed(() => resolveCurrentPageThumb(props.book))
const imageUrl = ref<string | null>(null)
const isLoadingArt = ref(false)

watch(
  [() => props.book.id, () => props.book.format, page, () => props.book.coverUrl],
  async (_, __, onCleanup) => {
    const thumb = currentThumb.value
    if (thumb.kind !== 'pdf') {
      isLoadingArt.value = false
      imageUrl.value = thumb.url
      return
    }

    let active = true
    onCleanup(() => { active = false })
    isLoadingArt.value = true
    imageUrl.value = null
    try {
      const url = await getPdfPageThumb(thumb.bookId, thumb.page, 800)
      if (active) imageUrl.value = url
    } catch {
      if (active) imageUrl.value = props.book.coverUrl
    } finally {
      if (active) isLoadingArt.value = false
    }
  },
  { immediate: true }
)

function onImageError(event: Event) {
  const image = event.currentTarget as HTMLImageElement
  if (image.getAttribute('src') !== imageUrl.value) return
  const cover = props.book.coverUrl
  imageUrl.value = imageUrl.value === cover ? null : cover
}
</script>

<style scoped>
.recent-hero {
  --resume-accent: color-mix(in srgb, var(--text) 35%, #8977e5);
  --hero-surface: color-mix(in srgb, var(--surface) 91%, var(--brand));
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  flex: none;
  min-height: 196px;
  margin: 0 40px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 20px;
  background: var(--hero-surface);
}

.recent-hero.has-art,
.recent-hero.is-loading-art { background: transparent; }

.hero-art {
  position: absolute;
  z-index: -1;
  inset: 0;
  pointer-events: none;
  mask-image: linear-gradient(to right, black 30%, transparent 70%);
}

.hero-art img {
  position: absolute;
  inset: 0 auto 0 0;
  width: 76%;
  height: 100%;
  object-fit: cover;
  object-position: center;
  /* 两层沿同一中心放大，裁掉漫画内页的常见白边。 */
  transform: scale(1.10);
}

.hero-art .hero-blur {
  filter: blur(18px);
}

.hero-art .hero-sharp {
  mask-image: linear-gradient(to right, black 26%, transparent 63%);
}

.hero-content {
  position: relative;
  display: grid;
  justify-items: start;
  gap: 8px;
  min-width: 0;
  box-sizing: border-box;
  width: fit-content;
  max-width: min(58%, 520px);
  margin: 14px 0 14px 14px;
  padding: 12px 16px;
}

.has-art .hero-label,
.has-art .hero-progress span {
  color: var(--text);
  -webkit-text-stroke: 2px var(--surface);
  paint-order: stroke fill;
}

.has-art .hero-title span {
  -webkit-text-stroke: 3px var(--surface);
  paint-order: stroke fill;
}

.hero-label {
  display: grid;
  place-items: center start;
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 600;
}

/* 两种提示共用一个网格位置，切换时保持书名和进度条不动。 */
.hero-label > span {
  grid-area: 1 / 1;
}

.resume-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px 3px 10px;
  border: 1px solid color-mix(in srgb, var(--resume-accent) 16%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--surface) 91%, var(--resume-accent));
  color: var(--resume-accent);
  -webkit-text-stroke: 0;
  font-size: 12px;
  line-height: 16px;
  pointer-events: none;
  opacity: 0;
}

@media (prefers-reduced-motion: no-preference) {
  .hero-label > span { transition: opacity 120ms ease; }
}

.hero-content:is(:hover, :focus-within) #recent-reading-label {
  opacity: 0;
}

.hero-content:is(:hover, :focus-within) .resume-hint {
  opacity: 1;
}

.hero-content h2 {
  min-width: 0;
  margin: 0;
  font-family: var(--library-title-font);
  font-weight: 400;
  font-size: clamp(21px, 3vw, 32px);
  line-height: 1.2;
}

.hero-title {
  display: block;
  max-width: 100%;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  font: inherit;
  text-align: start;
}

/* 将书名按钮的点击范围扩展到整个信息区，覆盖提示与书名之间的间隙。 */
.hero-title::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
}

/* 按下时避免全局按钮位移改变伪元素的定位基准。 */
.hero-title:active { transform: none; }

.hero-content:is(:hover, :focus-within) .hero-title {
  background: transparent;
  color: color-mix(in srgb, var(--text) 55%, var(--resume-accent));
}

.hero-title span {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.hero-progress {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 13px;
}

.hero-progress progress {
  width: 90px;
  height: 6px;
  accent-color: var(--brand);
}

@media (max-width: 600px) {
  .recent-hero { margin-inline: 20px; }
  .hero-content { max-width: 76%; margin-left: 10px; }
  .hero-art {
    mask-image: linear-gradient(to right, black 18%, transparent 54%);
  }
}
</style>

