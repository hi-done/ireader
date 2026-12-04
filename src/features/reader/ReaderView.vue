<script setup lang="ts">
import CanvasReaderView from "./canvas/CanvasReaderView.vue"
import EpubReaderView from "./epub/EpubReaderView.vue"
import { t } from '../../shared/i18n/index';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';


import { useLibraryStore } from '../library/stores/library';
import { startTracking, stopTracking, setTrackingPaused } from '../reading-stats/services/readingTracker';
import { localizeError } from '../../shared/i18n/errors';


// 路由参数默认是字符串，显式接收以避免属性透传覆盖子阅读器的数字 ID。
const props = defineProps<{ bookId: string | number }>()
const library = useLibraryStore()
const ready = ref(false)
const error = ref('')
let disposed = false
const bookId = computed(() => Number(props.bookId))
const isEpub = computed(() => library.books.find((book) => book.id === bookId.value)?.format === 'epub')
onMounted(async () => {
  try {
    if (!library.books.length) await library.refresh({ silent: true })
    if (!disposed) ready.value = true
  } catch (reason) {
    if (!disposed) error.value = localizeError(reason)
  }
})
watch([bookId, ready], ([id, loaded]) => {
  if (!loaded || !Number.isFinite(id)) return
  setTrackingPaused(false)
  startTracking(id)
}, { immediate: true })
onBeforeUnmount(() => { disposed = true; stopTracking(); setTrackingPaused(false) })
</script>

<template>
  <div v-if="error" class="reader-entry-state">{{ t('reader.loadFailed', { message: error }) }}</div>
  <div v-else-if="!ready" class="reader-entry-state">{{ t('reader.loading') }}</div>
  <EpubReaderView v-else-if="isEpub" :book-id="bookId" @load-error="setTrackingPaused" />
  <CanvasReaderView v-else :book-id="bookId" @load-error="setTrackingPaused" />
</template>

<style scoped>
.reader-entry-state { display: grid; place-items: center; height: 100%; background: #000; color: #888; }
</style>
