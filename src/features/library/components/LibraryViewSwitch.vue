<template>
  <div class="view-switch">
    <button v-for="mode in ['cards', 'shelf'] as const" :key="mode"
      :aria-label="t(`library.view.${mode}`)" :title="t(`library.view.${mode}`)"
      :aria-pressed="shelfMode === (mode === 'shelf')"
      @click="shelfMode = mode === 'shelf'">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
        <path v-if="mode === 'cards'" d="M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z"/>
        <path v-else d="M2 4h4v15H2z M9 4h4v15H9z M15 5l4-1 3 14-4 1z M2 15h4 M9 15h4"/>
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
import { t } from '../../../shared/i18n/index'

const shelfMode = defineModel<boolean>({ required: true })
</script>

<style scoped>
.view-switch svg { width: 17px; height: 17px; flex: none; }

.view-switch {
  display: flex;
  padding: 2px;
  background: var(--toolbar-control);
  border: 1px solid var(--toolbar-line);
  border-radius: 11px;
}

.view-switch button {
  display: grid;
  place-items: center;
  width: 34px;
  height: 30px;
  padding: 0;
  border: none;
  border-radius: 8px;
  color: var(--toolbar-secondary, var(--text-secondary));
  background: transparent;
}

.view-switch button:hover { background: var(--toolbar-tint); }
.view-switch button[aria-pressed="true"] {
  color: var(--home-dark-accent, var(--brand));
  background: var(--toolbar-selected, var(--surface));
  box-shadow: 0 1px 4px #0002, inset 0 0 0 1px var(--toolbar-selected-line, transparent);
}
</style>
