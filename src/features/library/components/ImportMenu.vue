<template>
  <div class="import-menu">
    <button class="import-trigger" :class="ghost ? 'ghost' : 'btn-primary'" type="button" :popovertarget="menuId">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3v12m-5-5 5 5 5-5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />
      </svg>
      {{ t('library.import') }}
      <svg class="chevron" viewBox="0 0 16 16" aria-hidden="true">
        <path d="m3.5 6 4.5 4.5L12.5 6" />
      </svg>
    </button>
    <div :id="menuId" ref="popup" class="import-popup" popover="auto"
      role="group" :aria-label="t('library.import')">
      <button type="button" @click="choose('files')">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M9 12h6m-6 4h4" />
        </svg>
        {{ t('library.importFiles') }}
      </button>
      <button type="button" @click="choose('folder')">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18" />
        </svg>
        {{ t('library.importFolder') }}
      </button>
      <button v-if="showFromHome" type="button" @click="choose('fromHome')">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m3 10 9-7 9 7M5 9v11h14V9M12 11v6m-3-3h6" />
        </svg>
        {{ t('library.collection.addFromHome') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, useId } from 'vue'
import { t } from '../../../shared/i18n/index'

const menuId = useId()
const popup = ref<HTMLElement | null>(null)
defineProps<{ showFromHome?: boolean; ghost?: boolean }>()
type ImportAction = 'files' | 'folder' | 'fromHome'
const emit = defineEmits<(event: ImportAction) => void>()

function choose(action: ImportAction) {
  popup.value?.hidePopover()
  emit(action)
}
</script>

<style scoped>
.import-menu { display: flex; }
.import-menu button { display: flex; align-items: center; gap: 7px; white-space: nowrap; }
.import-menu svg {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.import-menu .chevron { width: 12px; height: 12px; }
.import-menu:has(:popover-open) .chevron { transform: rotate(180deg); }

/* 原生弹层以触发按钮为锚点，避免被文库滚动容器裁切。 */
.import-popup {
  position: fixed;
  inset: auto;
  position-area: bottom;
  position-try-fallbacks: flip-block;
  margin: 6px 0;
  min-width: 150px;
  width: max-content;
  padding: 5px;
  background: var(--surface-alpha);
  backdrop-filter: blur(30px) saturate(180%);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--menu-shadow);
}
.import-popup button {
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
}
.import-popup button:hover:not(:disabled),
.import-popup button:focus-visible {
  background: var(--brand-soft);
  color: var(--brand);
  outline: none;
}
</style>
