<template>
  <section
    class="recent-hero" :class="{ 'has-art': imageUrl, 'is-loading-art': isLoadingArt }"
    aria-labelledby="recent-reading-label"
    @pointermove="cat?.lookAt($event)" @pointerleave="cat?.lookAhead()" @pointercancel="cat?.lookAhead()"
  >
    <div v-if="imageUrl" :key="imageUrl" class="hero-art" aria-hidden="true">
      <img :src="imageUrl" alt="" class="hero-blur" />
      <img :src="imageUrl" alt="" class="hero-sharp" @error="onImageError" />
    </div>
    <div class="hero-content">
      <p id="recent-reading-label" class="hero-label">{{ t('library.hero.recent') }}</p>
      <h2 :title="book.title">{{ book.title }}</h2>
      <div class="hero-progress">
        <progress v-if="percent !== null" :value="percent" max="100" :aria-label="t('library.hero.progress')" />
        <span v-if="finished">{{ t('library.hero.finished') }} · 100%</span>
        <span v-else-if="percent !== null">{{ percent }}%</span>
        <span v-else-if="book.progress">{{ t('library.hero.position', { page }) }}</span>
        <span v-else>{{ t('library.hero.noProgress') }}</span>
      </div>
      <button class="btn-primary" @click="emit('open', book.id)">
        {{ t(book.progress && !finished ? 'library.hero.resume' : 'library.hero.open') }}
      </button>
    </div>
    <HeroCat v-if="settingsStore.settings.petVisible" ref="cat" class="hero-cat"
      :title="settingsStore.settings.petNames[settingsStore.settings.activePet]" />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Book } from '../../../../shared/types'
import { t } from '../../../shared/i18n/index'
import { isReadingComplete, progressPercentOf, thumbPageOf } from '../../reader/model/bookProgress'
import { getPdfPageThumb, resolveCurrentPageThumb } from '../services/pageThumbnail'
import { useSettingsStore } from '../../settings/stores/settings'
import HeroCat from './HeroCat.vue'

const props = defineProps<{ book: Book }>()
const emit = defineEmits<{ open: [bookId: number] }>()
const settingsStore = useSettingsStore()
const cat = ref<InstanceType<typeof HeroCat> | null>(null)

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
  --hero-surface: color-mix(in srgb, var(--surface) 91%, var(--brand));
  container-type: inline-size;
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
  display: grid;
  grid-template-columns: minmax(0, 1fr);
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

.has-art .hero-content h2 {
  -webkit-text-stroke: 3px var(--surface);
  paint-order: stroke fill;
}

.hero-label {
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 600;
}

.hero-content h2 {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
  font-size: clamp(21px, 3vw, 32px);
  line-height: 1.2;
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

.hero-content button { margin-top: 4px; }

.hero-cat {
  /* 剩余宽度作为散步范围，右侧给动作按钮留出空间。 */
  flex: 1 0 min(35%, 274px);
  margin-inline: 6px clamp(44px, 20% - 110px, 14%);
}

@container (max-width: 520px) {
  .hero-cat { margin-right: 8px; }
}

@media (max-width: 600px) {
  .recent-hero { margin-inline: 20px; }
  .hero-content { max-width: 76%; margin-left: 10px; }
  .hero-art {
    mask-image: linear-gradient(to right, black 18%, transparent 54%);
  }
}
</style>

