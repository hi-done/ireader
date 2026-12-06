<template>
  <aside id="library-spaces" class="space-sidebar" :aria-label="t('space.title')">
    <header>
      <h2>{{ t('space.title') }}</h2>
      <button type="button" class="collapse" :aria-label="t('space.collapse')" :title="t('space.collapse')" @click="$emit('close')">
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path d="m12 5-5 5 5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </header>
    <nav :aria-label="t('space.title')">
      <button type="button" :aria-current="activeId === null" :title="t('space.all')" @click="$emit('select', null)">
        <span>{{ t('space.all') }}</span>
        <span v-if="activeId === null" class="selected-mark" aria-hidden="true"></span>
      </button>
      <button
        v-for="space in spaces" :key="space.id" type="button"
        :aria-current="activeId === space.id" :title="space.title"
        @click="$emit('select', space.id)"
      >
        <span>{{ space.title }}</span>
        <span v-if="activeId === space.id" class="selected-mark" aria-hidden="true"></span>
      </button>
    </nav>
  </aside>
</template>

<script setup lang="ts">
import type { Space } from '../../../../shared/types'
import { t } from '../../../shared/i18n/index'

defineProps<{ spaces: Space[]; activeId: number | null }>()
defineEmits<{ close: []; select: [id: number | null] }>()
</script>

<style scoped>
.space-sidebar {
  display: flex;
  flex-direction: column;
  flex: none;
  min-height: 0;
  box-sizing: border-box;
  margin: 20px 6px 20px 10px;
  padding: 12px 8px;
}

/* 与文库页头共用红绿灯避让距离。 */
:global(.platform-mac .space-sidebar) {
  margin-top: var(--library-top-inset);
  margin-bottom: 10px;
}

header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
  padding-inline: 4px;
  margin-bottom: 10px;
}
h2 { font-size: .9rem; margin: 0; }
.collapse {
  display: grid; place-items: center;
  flex: none; width: 30px; height: 30px; padding: 0;
  border: 1px solid var(--toolbar-line); border-radius: 10px;
  background: var(--toolbar-control); color: var(--toolbar-secondary, var(--text-muted));
}
.collapse svg { width: 16px; height: 16px; }
nav { display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); gap: 5px; padding: 2px; overflow: auto; }
nav button {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  min-width: 0; min-height: 36px; padding: 6px 8px;
  border: 1px solid transparent; border-radius: 11px;
  text-align: start;
  background: transparent;
}
nav button span:first-child {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.collapse:hover:not(:disabled), nav button:hover:not(:disabled) {
  background: var(--toolbar-tint);
  border-color: var(--toolbar-line);
  color: var(--toolbar-accent);
}
nav button[aria-current="true"], nav button[aria-current="true"]:hover:not(:disabled) {
  background: var(--toolbar-selected, var(--toolbar-tint));
  border-color: var(--toolbar-selected-line, var(--toolbar-line));
  color: var(--toolbar-accent);
  font-weight: 650;
}
.collapse:focus-visible, nav button:focus-visible { outline-color: var(--toolbar-accent); outline-offset: -2px; }
.selected-mark { width: 6px; height: 6px; flex: none; border-radius: 50%; background: currentColor; }
</style>
