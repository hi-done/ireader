<!-- 最近阅读区的陪读猫。书和操作入口固定在原位，只有猫能在书名右侧走动。 -->
<template>
  <div ref="stage" class="stage">
    <div ref="home" class="home">
      <svg class="book" viewBox="0 0 500 430" aria-hidden="true" fill="none"
        stroke="#30345a" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
        <ellipse cx="250" cy="390" rx="216" ry="16" fill="#332b54" opacity=".16" stroke="none" />
        <path d="M85 304q90-18 165 23 75-41 165-23l46 80q5 15-10 12-92-17-182 0-19 25-38 0-78-18-182 0-15 3-10-12Z" fill="#8176bc" />
        <path d="M86 311l-42 76q110-24 193 4 13 13 26 0 92-26 193-4l-42-76" stroke="#ccbef1" stroke-width="6" />
        <g v-for="side in [1, -1]" :key="side" :transform="`translate(250 0) scale(${side} 1)`">
          <path d="M0 389q-59-41-190-15l38-73q70-21 152 25Z" fill="#e1d3d3" />
          <path v-if="side === 1" d="M-117 354h38l-11 56-19-15-23 15Z" fill="#fa8580" stroke="#683341" />
          <path d="M0 385q-58-54-187-18l36-69q86-24 151 28Z" fill="#fff9f4" stroke="#8a6561" stroke-width="2.4" />
        </g>
      </svg>
      <button ref="cat" type="button" class="cat" :class="pose" :aria-label="hint"
        :style="{ translate: walk ? `${-100 * walk.travel}%` : undefined }"
        @pointerenter="scheduleWake" @pointerleave="cancelWake" @pointercancel="cancelWake"
        @focus="onFocus" @click="play">
        <span v-if="pose === 'idle'" class="hint" aria-hidden="true">{{ hint }}</span>
        <HeroCatBody :pose="pose" :walk="walk" :elapsed="elapsed" :sleep-progress="sleepProgress" />
      </button>
      <!-- 翻起的纸角从爪子前面划过，不遮挡小猫的点击区域。 -->
      <svg v-if="pose === 'read'" class="page" viewBox="0 0 500 430" aria-hidden="true">
        <defs>
          <linearGradient id="paper-light" x1="0" x2="1">
            <stop stop-color="#f3d8cb" />
            <stop offset=".35" stop-color="#fffcf3" />
            <stop offset=".8" stop-color="#fff5ed" />
            <stop offset="1" stop-color="#ddbec0" />
          </linearGradient>
        </defs>
        <path fill="url(#paper-light)" stroke="#b18683" stroke-width="2" stroke-linejoin="round" />
      </svg>
      <div class="actions" role="group" :aria-label="t('library.hero.cat.actions')">
        <button v-for="action in actions" :key="action" type="button" :class="action"
          :aria-label="t(`library.hero.cat.${action}`)" :title="t(`library.hero.cat.${action}`)"
          :aria-pressed="pose === action" @click="changePose(pose === action ? 'idle' : action)">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
            stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <g v-if="action === 'walk'" fill="currentColor" stroke="none">
              <ellipse v-for="x in [4, 9, 15, 20]" :key="x" :cx="x" :cy="x === 4 || x === 20 ? 10 : 5.5" rx="2.1" ry="3" />
              <path d="M5 17q7-14 14 0c2 6-4 4-7 3s-9 3-7-3" />
            </g>
            <path v-else-if="action === 'read'" d="M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14" />
            <path v-else d="M20.5 14a9 9 0 0 1-11-11 9 9 0 1 0 11 11ZM17 3v5m-2.5-2.5h5" />
          </svg>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { t } from '../../../shared/i18n/index'
import { catWalkDistance, catWalkFrame, nextCatPose, type CatPose } from '../services/heroCat'
import HeroCatBody from './HeroCatBody.vue'

const props = defineProps<{ preview?: boolean }>()

const actions = ['walk', 'read', 'sleep'] as const
const stage = ref<HTMLDivElement | null>(null)
const home = ref<HTMLDivElement | null>(null)
const cat = ref<HTMLButtonElement | null>(null)
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const pose = ref<CatPose>('idle')
const elapsed = ref(0)
const distance = ref(0)
const walk = computed(() => pose.value === 'walk' ? catWalkFrame(elapsed.value, distance.value) : null)
const nextTrick = ref<'pet' | 'high-five'>('pet')
const hint = computed(() => t(nextTrick.value === 'pet' ? 'library.hero.cat.pet' : 'library.hero.cat.highFive'))

const sleepProgress = ref(0)
let wakeTimer: number
let afterWake: CatPose | null = null

// 入睡和唤醒沿同一组画稿往返。中途唤醒从当前帧继续，避免突然睁眼。
function animateSleep(waking: boolean) {
  cancelAnimationFrame(frame)
  const start = performance.now()
  const from = sleepProgress.value
  function advance(now: number) {
    const elapsed = Math.max(0, now - start)
    const progress = waking ? from - elapsed / 390 : from + elapsed / 600
    sleepProgress.value = Math.min(1, Math.max(0, progress))
    if (waking ? progress > 0 : progress < 1) {
      frame = requestAnimationFrame(advance)
    } else if (afterWake !== null) {
      const next = afterWake
      afterWake = null
      startPose(next)
    }
  }
  frame = requestAnimationFrame(advance)
}

let timer: number
let frame: number
let returnHop: Animation | undefined
function changePose(next: CatPose) {
  cancelWake()
  if (pose.value === 'sleep' && next !== 'sleep' && !reducedMotion.matches) {
    const waking = afterWake !== null
    afterWake = next
    if (!waking) animateSleep(true)
    return
  }
  startPose(next)
}

function startPose(next: CatPose) {
  window.clearTimeout(timer)
  cancelAnimationFrame(frame)
  // 散步途中触发互动时，从当前位置轻跳回书前，保留点击的即时反馈。
  if (walk.value && cat.value && !reducedMotion.matches && walk.value.travel > .03) {
    const offset = -100 * walk.value.travel
    returnHop = cat.value.animate([
      { translate: `${offset}% 0` },
      { translate: `${offset * .48}% -6%`, offset: .45 },
      { translate: '0 0' },
    ], { duration: 150 + 175 * walk.value.travel, easing: 'ease-in-out' })
  }
  if (next === 'walk' || reducedMotion.matches) returnHop?.cancel()
  pose.value = next
  if (next === 'sleep') {
    sleepProgress.value = reducedMotion.matches ? 1 : 0
    if (!reducedMotion.matches) animateSleep(false)
    return
  }
  if (next === 'walk' || next === 'high-five') {
    // 脚步和击掌都按实际经过的时间绘制，减少动态效果时停在代表帧。
    elapsed.value = reducedMotion.matches ? (next === 'walk' ? 1200 : 650) : 0
    if (!reducedMotion.matches) {
      const start = performance.now()
      function advance(now: number) {
        elapsed.value = Math.max(0, now - start)
        frame = requestAnimationFrame(advance)
      }
      frame = requestAnimationFrame(advance)
    }
  }
  const following = nextCatPose(next, reducedMotion.matches)
  if (following) timer = window.setTimeout(() => changePose(following.pose), following.after)
}

function cancelWake() {
  window.clearTimeout(wakeTimer)
}

function scheduleWake(event: PointerEvent) {
  if (event.pointerType === 'touch') return
  if (pose.value === 'idle') changePose('idle')
  if (pose.value === 'sleep' && afterWake === null) {
    cancelWake()
    wakeTimer = window.setTimeout(() => changePose('idle'), 400)
  }
}

function onFocus() {
  if (cat.value?.matches(':focus-visible') && afterWake === null &&
      (pose.value === 'sleep' || pose.value === 'idle')) changePose('idle')
}

function play() {
  changePose(nextTrick.value)
  nextTrick.value = nextTrick.value === 'pet' ? 'high-five' : 'pet'
}

// 直接写样式，避免每次移动指针都更新整棵插画。
function lookAt(event: PointerEvent) {
  if (!cat.value || event.pointerType === 'touch' || pose.value !== 'idle' || reducedMotion.matches) return
  const { left, top, width, height } = cat.value.getBoundingClientRect()
  const x = Math.tanh((event.clientX - left - width / 2) / (width / 2))
  const y = Math.tanh((event.clientY - top - height / 2) / (height / 2))
  cat.value.style.setProperty('--x', x.toFixed(3))
  cat.value.style.setProperty('--y', y.toFixed(3))
}

function lookAhead() {
  cat.value?.style.removeProperty('--x')
  cat.value?.style.removeProperty('--y')
}

defineExpose({ lookAt, lookAhead })

// 侧栏开合和书名换行都会改变可用空间，按实际布局更新行程和 SVG 步幅。
const observer = new ResizeObserver(() => {
  if (!home.value || !stage.value || !home.value.clientWidth) return
  const width = home.value.clientWidth
  distance.value = catWalkDistance(stage.value.clientWidth, width) / width
})

function reset() {
  cancelWake()
  afterWake = null
  startPose(props.preview && !reducedMotion.matches ? 'read' : 'idle')
}
onMounted(() => {
  if (stage.value) observer.observe(stage.value)
  if (home.value) observer.observe(home.value)
  reducedMotion.addEventListener('change', reset)
  reset()
})
onUnmounted(() => {
  cancelWake()
  returnHop?.cancel()
  observer.disconnect()
  reducedMotion.removeEventListener('change', reset)
  window.clearTimeout(timer)
  cancelAnimationFrame(frame)
})
</script>

<style scoped>
.home {
  --reading-cycle: 9.2s;
  position: relative;
  width: min(30cqw, 220px);
  margin-left: auto;
}
.book, .cat svg { display: block; width: 100%; overflow: visible; }
.book { filter: drop-shadow(0 2px 2px rgb(60 42 87 / 14%)); }
.page { position: absolute; inset: 0; width: 100%; pointer-events: none; }
.cat {
  position: absolute;
  inset: 0;
  width: 100%;
  padding: 0;
  border: 0;
  border-radius: 22%;
  touch-action: manipulation;
}
.cat, .cat:hover:not(:disabled) { background: transparent; transform: none; }

.hint {
  position: absolute;
  /* 趴姿耳尖在画布顶部约 20% 处，提示始终对准两耳中间。 */
  bottom: calc(80% + 7px);
  left: 50%;
  translate: -50% 0;
  z-index: 1;
  width: max-content;
  padding: 3px 11px;
  background: var(--tip-bg);
  color: var(--tip-text);
  box-shadow: var(--tip-shadow);
  border-radius: 14px;
  font-size: 13px;
  line-height: 18px;
  pointer-events: none;
  visibility: hidden;
}
.hint::after {
  content: '';
  position: absolute;
  top: 100%;
  left: 50%;
  translate: -50% 0;
  border: 4px solid transparent;
  border-top-color: var(--tip-bg);
}
.cat:is(:hover, :focus-visible) .hint { visibility: visible; }

.actions {
  position: absolute;
  left: 100%;
  top: 50%;
  translate: 0 -50%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
}
.home:hover .actions, .home:focus-within .actions {
  opacity: 1;
  pointer-events: auto;
}
.actions button {
  display: grid;
  place-items: center;
  padding: 0;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  box-shadow: var(--shadow-md);
  background: var(--tip-bg);
  color: var(--tip-text);
}
.actions svg { width: 17px; height: 17px; }
.actions button[aria-pressed="true"], .actions button:hover:not(:disabled) {
  background: #d3ceff;
  color: #34266e;
  border-color: #b6abe8;
}

@container (max-width: 660px) {
  .home { max-width: 170px; }
  .hint {
    box-sizing: border-box;
    max-width: 100%;
    padding-inline: 6px;
    text-wrap: balance;
    font-size: 12px;
  }
}
@container (max-width: 520px) {
  .home { max-width: 146px; }
  .actions {
    left: auto;
    right: 0;
    top: 100%;
    /* 用内边距承接从猫移向按钮的指针，避免经过空隙时按钮消失。 */
    padding-top: 3px;
    translate: none;
    flex-direction: row;
  }
  .actions button { width: 28px; height: 28px; }
}

@media (prefers-reduced-motion: no-preference) {
  .actions { transition: opacity 140ms ease-out; }
  .page path { animation: flip var(--reading-cycle) linear infinite; }
  .page { filter: drop-shadow(0 2px 2px rgb(74 49 68 / 16%)); }
}

/* 书脊与静态内页共用上下端点。外沿前后两角依次越过中线，保留纸张卷起的宽度。 */
@keyframes flip {
  0%, 17%, 100% {
    opacity: 0;
    d: path("M250 385Q308 331 437 367Q419 333 401 298Q315 274 250 326Z");
  }
  19% {
    opacity: 1;
    d: path("M250 385Q310 329 431 355Q419 323 400 297Q315 274 250 326Z");
  }
  21% {
    d: path("M250 385Q314 319 414 327Q403 294 377 274Q303 263 250 326Z");
  }
  23% {
    d: path("M250 385Q312 308 367 302Q351 268 319 251Q275 258 250 326Z");
  }
  25% {
    d: path("M250 385Q295 307 305 296Q288 257 250 244Q229 265 250 326Z");
  }
  26.5% {
    d: path("M250 385Q269 312 243 303Q220 264 195 249Q197 280 250 326Z");
  }
  28% {
    d: path("M250 385Q227 326 176 320Q151 288 151 263Q190 264 250 326Z");
  }
  30% {
    d: path("M250 385Q190 330 101 345Q98 306 113 283Q182 267 250 326Z");
  }
  32% {
    opacity: 1;
    d: path("M250 385Q189 329 67 362Q82 329 99 297Q185 274 250 326Z");
  }
  33%, 99% {
    opacity: 0;
    d: path("M250 385Q192 331 63 367Q81 333 99 298Q185 274 250 326Z");
  }
}
</style>
