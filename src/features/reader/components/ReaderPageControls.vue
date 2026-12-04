<template>
  <footer class="bottom-bar" :class="{ visible }" :style="{ zIndex }">
    <span class="page-indicator">{{ label }}</span>
    <button class="nav-btn" :disabled="previousDisabled" @click="$emit('previous')">
      {{ previousLabel }}
    </button>
    <input
      class="page-slider"
      type="range"
      min="0"
      :max="max"
      :value="value"
      :disabled="sliderDisabled"
      :aria-label="sliderLabel"
      @input="$emit('slide-input', $event)"
      @change="$emit('slide-change', $event)"
      @pointerenter="$emit('pointerenter', $event)"
      @pointerleave="$emit('pointerleave', $event)"
      @focus="$emit('focus', $event)"
      @blur="$emit('blur', $event)"
      @pointerdown="$emit('pointerdown', $event)"
    />
    <button class="nav-btn" :disabled="nextDisabled" @click="$emit('next')">
      {{ nextLabel }}
    </button>
  </footer>
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    visible: boolean
    label: string
    value: number
    max: number
    previousDisabled: boolean
    nextDisabled: boolean
    sliderDisabled?: boolean
    sliderLabel?: string
    previousLabel: string
    nextLabel: string
    zIndex?: number
  }>(),
  { sliderDisabled: false, sliderLabel: '', zIndex: 3 }
)

defineEmits<{
  previous: []
  next: []
  'slide-input': [event: Event]
  'slide-change': [event: Event]
  pointerenter: [event: PointerEvent]
  pointerleave: [event: PointerEvent]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
  pointerdown: [event: PointerEvent]
}>()
</script>

<style scoped>
.bottom-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 16px;
  background: rgba(28, 28, 30, 0.6);
  backdrop-filter: blur(20px) saturate(180%);
  color: #fff;
  opacity: 0;
  transition: opacity 0.2s;
}

.bottom-bar.visible {
  opacity: 1;
}

.bottom-bar:not(.visible) {
  pointer-events: none;
}

.page-indicator {
  min-width: 80px;
}

.nav-btn {
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.4);
  color: #fff;
  cursor: pointer;
  padding: 4px 10px;
  border-radius: 4px;
  white-space: nowrap;
}

.nav-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.15);
}

.nav-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.page-slider {
  flex: 1;
}
</style>
