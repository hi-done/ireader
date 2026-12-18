<template>
  <header class="top-bar" :class="{ visible, fullscreen: isFullscreen }" :style="{ zIndex }">
    <button class="icon-btn" @click="$emit('back')">{{ backLabel }}</button>
    <span class="title">{{ title }}</span>
    <button
      class="book-nav"
      :disabled="previousBookDisabled"
      :aria-label="previousBookAriaLabel"
      @click="$emit('previous-book')"
    >
      {{ previousBookLabel }}
    </button>
    <button
      class="book-nav"
      :disabled="nextBookDisabled"
      :aria-label="nextBookAriaLabel"
      @click="$emit('next-book')"
    >
      {{ nextBookLabel }}
    </button>
    <div class="controls"><slot /></div>
  </header>
</template>

<script setup lang="ts">
import { isFullscreen } from '../../../shared/platform/fullscreen'

withDefaults(
  defineProps<{
    visible: boolean
    title: string
    previousBookDisabled: boolean
    nextBookDisabled: boolean
    backLabel: string
    previousBookLabel: string
    nextBookLabel: string
    previousBookAriaLabel: string
    nextBookAriaLabel: string
    zIndex?: number
  }>(),
  { zIndex: 3 }
)

defineEmits<{
  back: []
  'previous-book': []
  'next-book': []
}>()
</script>

<style scoped>
.top-bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 40px;
  background: rgba(28, 28, 30, 0.6);
  backdrop-filter: blur(20px) saturate(180%);
  color: #fff;
  opacity: 0;
  transition: opacity 0.2s;
}

.top-bar.visible {
  opacity: 1;
}

.top-bar:not(.visible) {
  pointer-events: none;
}

.icon-btn,
:deep(.controls > button) {
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.4);
  color: #fff;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 4px;
}

:deep(.controls > button:disabled),
.controls :deep(.spread-guard > button:disabled) {
  opacity: 0.35;
  cursor: not-allowed;
  pointer-events: none;
}

.book-nav {
  font-size: 12px;
  padding: 4px 10px;
  white-space: nowrap;
  flex-shrink: 0;
}

.book-nav:disabled {
  opacity: 0.35;
  cursor: default;
}

.title {
  flex: 1;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.controls {
  display: flex;
  gap: 8px;
  align-items: center;
}

.controls :deep(.cover-single) {
  white-space: nowrap;
}

.controls :deep(.spread-guard) {
  display: inline-flex;
}

.controls :deep(.zoom-select),
.controls :deep(.direction-select) {
  --select-height: 26px;
  --select-min-width: 104px;
  --select-radius: 4px;
  --select-padding: 0 6px;
  --select-bg: transparent;
  --select-color: #fff;
  --select-border: rgba(255, 255, 255, 0.4);
  --select-shadow: none;
  --select-hover-bg: rgba(255, 255, 255, 0.1);
  --select-hover-border: rgba(255, 255, 255, 0.65);
  --select-open-bg: rgba(255, 255, 255, 0.1);
  --select-focus-border: rgba(255, 255, 255, 0.85);
  --select-focus-ring: rgba(255, 255, 255, 0.18);
  --select-chevron: rgba(255, 255, 255, 0.7);
  --select-chevron-strong: #fff;
}
</style>
