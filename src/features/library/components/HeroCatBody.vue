<!-- 每格都是一张完整的透明原画。以趴姿前爪和侧身脚底为基准对齐书沿。 -->
<template>
  <svg viewBox="0 0 500 430" aria-hidden="true" :class="pose">
    <defs>
      <image id="kitten-tap" :href="tapArt" width="1254" height="1254" />
      <image id="kitten-lift" :href="liftArt" width="1254" height="1254" />
      <image id="kitten-read" :href="readArt" width="1254" height="1254" />
      <image id="kitten-drowsy" :href="drowsyArt" width="1254" height="1254" />
      <image id="kitten-sleep" :href="sleepArt" width="1254" height="1254" />
      <image id="kitten-step" :href="stepArt" width="1254" height="1254" />
      <image id="kitten-turn" :href="turnArt" width="1254" height="1254" />
      <image id="kitten-walk" :href="walkArt" width="1254" height="1254" />
      <clipPath id="kitten-cell"><rect width="627" height="627" /></clipPath>
      <clipPath id="kitten-left"><ellipse cx="215" cy="314" rx="50" ry="42" /></clipPath>
      <clipPath id="kitten-eyes">
        <ellipse cx="215" cy="314" rx="50" ry="42" />
        <ellipse cx="380" cy="302" rx="49" ry="42" />
      </clipPath>
    </defs>

    <g v-if="walk" :transform="`translate(250 0) scale(${walk.direction} 1)`">
      <ellipse cy="353" rx="157" ry="13" fill="#302548" opacity=".16" />
      <g v-if="walk.turn !== null" transform="translate(-216 -46) scale(.73)" clip-path="url(#kitten-cell)">
        <use href="#kitten-turn" :x="walk.turn % 2 ? -626 : 0" :y="walk.turn >= 2 ? -624 : 0" />
      </g>
      <g v-else :transform="`rotate(${walk.tilt} 0 353) translate(-243 ${walk.ground}) scale(.75)`" clip-path="url(#kitten-cell)">
        <use :href="walk.step % 2 ? '#kitten-step' : '#kitten-walk'"
          :x="walk.step % 4 >= 2 ? -602 : 0" :y="walk.step >= 4 ? -625 : 0" />
      </g>
    </g>
    <!-- 趴姿按站立正面的头宽定标，双爪中点固定在书脊。 -->
    <g v-else transform="translate(250 328) scale(.52) translate(-303 -542)">
      <g class="kitten" clip-path="url(#kitten-cell)">
        <Transition name="settle">
          <g v-if="pose === 'read'" key="read">
            <use href="#kitten-read" />
            <use class="scan" href="#kitten-read" x="-627" />
            <use class="page-paw" href="#kitten-read" y="-627" />
          </g>
          <g v-else-if="pose === 'sleep'" key="sleep" class="nap">
            <g v-for="layer in sleepLayers" :key="layer.index" :opacity="layer.weight">
              <use :href="layer.art" :x="layer.x" :y="layer.y" />
            </g>
          </g>
          <use v-else-if="pose === 'high-five'" key="tap" :href="tap.art"
            :x="tap.cell % 2 ? -627 : 0" :y="tap.cell >= 2 ? -627 : 0" />
          <g v-else key="rest">
            <use href="#kitten-tap" />
            <g clip-path="url(#kitten-eyes)">
              <use href="#kitten-tap" class="gaze" />
            </g>
            <!-- 只取眨眼原画的镜片内部，保留原有的镜框和鼻梁。 -->
            <g class="blink" clip-path="url(#kitten-eyes)">
              <use href="#kitten-tap" x="-627" y="-627" />
              <g clip-path="url(#kitten-left)">
                <use href="#kitten-tap" transform="translate(594 12) scale(-1 1) translate(-627 -627)" />
              </g>
            </g>
          </g>
        </Transition>
      </g>
    </g>

    <g transform="translate(250 328) scale(.8) translate(-250 -328)">
      <g v-if="pose === 'high-five'" class="spark" fill="#ffd971" stroke="#b76836" stroke-width="2">
        <path d="M418 123q1 20 17 22-16 3-17 21-4-18-18-21 14-2 18-22Z" />
        <path d="M450 177q1 12 11 13-10 1-11 13-2-12-11-13 9-1 11-13Z" />
      </g>
      <g v-if="pose === 'pet'" class="hearts" fill="#ff738a" stroke="#933443" stroke-width="3">
        <path d="M232 58C178 33 219 2 232 24c15-22 52 7 0 34Z" />
        <path d="M419 127c-44-16-16-44-4-26 8-20 40-4 4 26Z" />
      </g>
      <g v-if="pose === 'sleep'" class="sleep-sign" :class="{ asleep: sleepProgress === 1 }">
        <path class="zzz" d="M227 89h17l-17 20h18m12-48h24l-24 26h26m12-65h30l-30 35h31"
          fill="none" stroke="var(--text)" stroke-width="7" stroke-linejoin="round" />
      </g>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { CatPose, CatWalkFrame } from '../services/heroCat'
import liftArt from '../assets/kitten-lift.png'
import tapArt from '../assets/kitten-tap.png'
import readArt from '../assets/kitten-read.png'
import drowsyArt from '../assets/kitten-drowsy.png'
import sleepArt from '../assets/kitten-sleep.png'
import stepArt from '../assets/kitten-step.png'
import turnArt from '../assets/kitten-turn.png'
import walkArt from '../assets/kitten-walk.png'

const props = defineProps<{ pose: CatPose; walk: CatWalkFrame | null; elapsed: number; sleepProgress: number }>()

// 两套原画按眼皮开合程度交错排列，闭眼后再枕上前爪。
const sleepFrames = [
  { art: '#kitten-drowsy', x: 0, y: 0 },
  { art: '#kitten-sleep', x: 0, y: 0 },
  { art: '#kitten-sleep', x: -627, y: 0 },
  { art: '#kitten-drowsy', x: -627, y: 0 },
  { art: '#kitten-drowsy', x: 0, y: -627 },
  { art: '#kitten-sleep', x: 0, y: -627 },
  { art: '#kitten-read', x: -627, y: -624 },
  { art: '#kitten-drowsy', x: -627, y: -624 },
  { art: '#kitten-sleep', x: -627, y: -624 },
]

// 前爪保持在书沿。低头时镜片位置变化最大，缩短两幅画的重叠时间。
const sleepLayers = computed(() => {
  const position = props.sleepProgress * (sleepFrames.length - 1)
  const index = Math.floor(position)
  const current = sleepFrames[index]
  const next = sleepFrames[index + 1]
  if (!next) return [{ ...current, index, weight: 1 }]
  const fraction = position - index
  const phase = index === 5 ? Math.min(1, Math.max(0, (fraction - .36) / .28)) : fraction
  const weight = phase ** 2 * (3 - 2 * phase)
  return [
    { ...current, index, weight: 1 - weight },
    { ...next, index: index + 1, weight },
  ]
})

// 抬爪先慢后快，触掌时停留，再用相反顺序放回书上。
const tapFrames = [
  { at: 0, art: '#kitten-tap', cell: 0 },
  { at: 115, art: '#kitten-lift', cell: 0 },
  { at: 204, art: '#kitten-tap', cell: 1 },
  { at: 282, art: '#kitten-lift', cell: 1 },
  { at: 354, art: '#kitten-tap', cell: 2 },
  { at: 432, art: '#kitten-lift', cell: 2 },
  { at: 508, art: '#kitten-tap', cell: 3 },
]
const tap = computed(() => {
  const time = Math.min(props.elapsed, (1500 - props.elapsed) * .88)
  return tapFrames.reduce((current, frame) => time >= frame.at ? frame : current)
})
</script>

<style scoped>
.kitten { transform-origin: 301px 541px; isolation: isolate; }
.idle .blink, .scan, .page-paw { opacity: 0; }
.spark { transform-origin: 366px 212px; }
.sleep-sign { opacity: 0; }
.sleep-sign.asleep { opacity: 1; }
.zzz { transform: translate(144px, 46px) scale(.75); transform-origin: 280px 60px; }
@media (prefers-reduced-motion: no-preference) {
  /* 在小猫内部叠加新旧姿势的覆盖率，避免过渡时书页轮廓透过前爪。 */
  .settle-enter-active, .settle-leave-active {
    mix-blend-mode: plus-lighter;
    transition: opacity 100ms ease-in-out;
  }
  .settle-enter-from, .settle-leave-to { opacity: 0; }
  .kitten { transition: rotate 260ms ease-out; }
  .gaze { transition: transform 140ms ease-out; }
  .idle .gaze {
    transform: translate(calc(4px * var(--x, 0)), calc(4px * var(--y, 0)));
  }
  .idle .kitten {
    rotate: calc(2.5deg * var(--x, 0));
    animation: rest 3.8s ease-in-out infinite;
  }
  .idle .blink { animation: blink 5.3s ease-in-out infinite; }
  .pet .blink { animation: squint 1.5s ease-in-out both; }
  .pet .kitten { animation: nuzzle 1.5s ease-in-out; }
  .hearts { animation: rise 1.5s ease-out; }
  .sleep .kitten { animation: breathe 3.8s ease-in-out infinite; }
  .nap { isolation: isolate; }
  .nap > g { mix-blend-mode: plus-lighter; }
  .sleep-sign { transition: opacity 200ms ease; }
  .sleep .zzz { animation: doze 3.8s ease-in-out infinite; }
  .high-five .kitten { animation: lean 1.5s ease-in-out; }
  .spark { animation: sparkle 1.5s ease-out both; }
  .read .kitten { animation: follow var(--reading-cycle) ease-in-out infinite; }
  .scan { animation: scan var(--reading-cycle) ease-in-out infinite; }
  .page-paw { animation: lift var(--reading-cycle) ease-in-out infinite; }
}
@keyframes follow {
  0%, 100% { transform: none; }
  13%, 46%, 71%, 95% { transform: rotate(1.4deg) translateY(3px); }
  22% { transform: translateY(-5px); }
  32%, 58%, 83% { transform: rotate(-1.6deg) translateY(2px); }
}
@keyframes scan {
  0%, 9%, 23%, 41%, 55%, 66%, 79%, 90%, 100% { opacity: 0; }
  11%, 21%, 43%, 53%, 68%, 77%, 92%, 98% { opacity: 1; }
}
@keyframes lift {
  0%, 16%, 31%, 100% { opacity: 0; }
  17.5%, 29.5% { opacity: 1; }
}
@keyframes blink {
  0%, 45%, 49%, 100% { opacity: 0; }
  46.5%, 47.5% { opacity: 1; }
}
@keyframes squint {
  0%, 100% { opacity: 0; }
  9%, 86% { opacity: 1; }
}
@keyframes rest {
  50% { transform: translateY(-2px) scaleY(1.006); }
}
@keyframes breathe {
  45% { transform: scaleY(1.019); }
}
@keyframes doze {
  0%, 100% { opacity: 0; transform: translate(144px, 46px) scale(.75); }
  40%, 72% { opacity: .8; }
  95% { opacity: 0; transform: translate(155px, 4px) scale(.85); }
}
@keyframes lean {
  0%, 100% { transform: none; }
  10% { transform: translateY(5px); }
  33%, 63% { transform: rotate(-3deg); }
  40% { transform: rotate(-2deg) translateY(-7px); }
}
@keyframes sparkle {
  0%, 33% { opacity: 0; transform: scale(.65); }
  42%, 48% { opacity: 1; transform: scale(1); }
  63%, 100% { opacity: 0; transform: scale(1.24); }
}
@keyframes nuzzle {
  0%, 100% { transform: none; }
  23% { transform: rotate(3deg) translateY(3px); }
  78% { transform: rotate(1.6deg); }
  51% { transform: rotate(-3.6deg) translateY(-5px); }
}
@keyframes rise {
  0% { transform: translateY(32px); opacity: 0; }
  20%, 76% { opacity: 1; }
  100% { transform: translateY(-20px); opacity: 0; }
}
</style>
