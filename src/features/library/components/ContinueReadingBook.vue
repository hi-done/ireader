<template>
  <!-- 整块 stage 是 hover 命中区：书体翻开后会右移并缩小，命中区必须保持不动，
       否则指针瞬间离开元素会导致翻开 / 合上反复抖动 -->
  <div class="book-stage" :class="`is-${phase}`">
    <div
      class="book-book"
      :class="{ mirrored: source.order === 'rtl' }"
      role="button"
      tabindex="0"
      :aria-label="t('library.openBook', { title: book.title })"
      @click="emit('open', book.id)"
      @keydown.enter.prevent="emit('open', book.id)"
      @keydown.space.prevent="emit('open', book.id)"
    >
      <!-- 结构参考 demos/CodePen Home CSS Animated books：硬壳封面（正面 + 内侧）、
           5 张纸页、硬壳封底、书脊。合上时封面斜 34° 压在纸页堆上，右缘露出层叠的纸页边 -->
      <figure :key="book.id" class="book">
        <ul class="hardcover_front">
          <li class="cover-face">
            <img v-if="hasCover" :src="book.coverUrl!" :alt="book.title" @error="coverFailed = true" />
            <span v-else class="cover-placeholder">{{ t('common.noCover') }}</span>
            <!-- 降级出口：减弱动效 / 无 hover 时内页永远不可见，进度改叠在封面 -->
            <span v-if="percent !== null" class="cover-progress">{{ percent }}%</span>
          </li>
          <li class="cover-inside" aria-hidden="true">
            <span class="paper-face detail">
              <img v-if="fallback" :src="fallback" alt="" />
              <span v-else>{{ book.title }}</span>
            </span>
          </li>
        </ul>

        <!-- 第 2 张留在原侧，第 3 张翻过去后朝向读者。镜像整本书时两者自然换侧。 -->
        <ul class="page" aria-hidden="true">
          <li></li>
          <li>
            <span v-if="source.next" class="paper-face stationary">
              <img v-if="nextUrl || fallback" :src="nextUrl || fallback" alt="" />
              <span v-else>{{ book.title }}</span>
            </span>
          </li>
          <!-- 第 5 张最先翻过，第 4 张紧随其后，第 3 张背面最终显示当前页。 -->
          <li v-for="(sheet, index) in sheets" :key="index">
            <span class="paper-face turning" :class="{ detail: !sheet.front }">
              <img v-if="sheet.front || fallback" :src="sheet.front || fallback" alt="" />
              <span v-else>{{ book.title }}</span>
            </span>
            <span class="paper-face reverse" :class="{ detail: !sheet.back }">
              <img v-if="sheet.back || fallback" :src="sheet.back || fallback" alt="" />
              <span v-else>{{ book.title }}</span>
            </span>
          </li>
        </ul>

        <ul class="hardcover_back">
          <li></li>
          <li></li>
        </ul>
        <ul class="book_spine">
          <li></li>
          <li></li>
        </ul>
      </figure>
    </div>
    <p class="book-name" :title="book.title">{{ book.title }}</p>
  </div>
</template>

<script setup lang="ts">
// 合集侧栏硬皮书：按书籍阅读方向展开，前两页过渡到当前双页。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Book } from '../../../../shared/types';
import { t } from '../../../shared/i18n/index';
import { progressPercentOf } from '../../reader/model/bookProgress';
import { getPdfPageThumb, resolvePageThumb, resolvePreviousThumbs, type PageThumb } from '../services/pageThumbnail';
import type { SideBookPhase } from '../services/sideBookTransition';
import { useSettingsStore } from '../../settings/stores/settings';

const props = defineProps<{ book: Book; /** 换书过渡阶段，由父级状态机推进 */ phase: SideBookPhase }>()
const emit = defineEmits<{ open: [bookId: number] }>()

const percent = computed(() => progressPercentOf(props.book))

const settingsStore = useSettingsStore()
const source = computed(() => resolvePageThumb(props.book, settingsStore.settings.defaultDirection))
const coverFailed = ref(false)
const hasCover = computed(() => Boolean(props.book.coverUrl) && !coverFailed.value)
const currentUrl = ref<string>()
const nextUrl = ref<string>()
const earlierUrl = ref<string>()
const previousUrl = ref<string>()
const fallback = computed(() => (hasCover.value ? props.book.coverUrl : null)
  ?? currentUrl.value ?? nextUrl.value ?? previousUrl.value ?? earlierUrl.value)

// 纸张按从底到顶排列，最后翻过的那张先露出近页细节，再露出当前页。
const sheets = computed(() => [
  { front: previousUrl.value, back: currentUrl.value },
  { front: previousUrl.value, back: previousUrl.value },
  { front: earlierUrl.value, back: earlierUrl.value },
])

// 与侧栏和动画的媒体查询一致，不可展开时只显示封面。
const media = window.matchMedia('(width > 860px) and (hover: hover) and (prefers-reduced-motion: no-preference)')
const canExpand = ref(media.matches)
function updateVisibility() {
  canExpand.value = media.matches
}
media.addEventListener('change', updateVisibility)
onBeforeUnmount(() => media.removeEventListener('change', updateVisibility))

/** 在替换纸面前确认图片能解码，协议缺图或 PDF 渲染失败时保留衬底。 */
async function decodeThumb(thumb: PageThumb | null): Promise<string | undefined> {
  if (!thumb) return
  try {
    const url = thumb.kind === 'pdf' ? await getPdfPageThumb(thumb.bookId, thumb.page) : thumb.url
    if (!url) return
    const image = new Image()
    image.src = url
    await image.decode()
    return url
  } catch {
    return undefined
  }
}

watch(() => props.book.coverUrl, () => { coverFailed.value = false })

// 同一本书的元数据刷新时不重绘。切书、隐藏、切换方向或卸载后停止后续任务。
watch(
  [canExpand, () => props.book.id, () => props.book.format, () => props.book.totalPages,
    () => props.book.progress?.page, () => source.value.order],
  async ([visible], _, onCleanup) => {
    let cancelled = false
    onCleanup(() => { cancelled = true })
    currentUrl.value = nextUrl.value = earlierUrl.value = previousUrl.value = undefined
    if (!visible) return

    const { current, next } = source.value
    const [earlier, previous] = resolvePreviousThumbs(props.book)
    // 主双页优先，依次渲染以限制 PDF 解码峰值。
    for (const [thumb, target] of [
      [current, currentUrl], [next, nextUrl], [earlier, earlierUrl], [previous, previousUrl],
    ] as const) {
      const url = await decodeThumb(thumb)
      if (cancelled) return
      target.value = url
    }
  },
  { immediate: true }
)
</script>

<style scoped>
/* —— 几何：书 138×190，是 demos/CodePen Home CSS Animated books（160×220）的 0.8625 倍，
      下面所有 translateZ / 偏移量都按同一系数换算过。合上时封面斜视 34°、右缘与下方露出层叠的
      纸页边；翻开时封面扇到 145°、右页翻到 35°，后三张纸页 -118°/-130°/-140° 扇成左页，
      整本右移 53px、缩到 0.9「后退」一档，半开姿态 222px 宽稳落在 260px 的侧栏内容里 —— */
.book-stage {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
}

.book-book {
  flex: 0 0 auto;
  cursor: pointer;
}

/* 鼠标点击不留焦点环，键盘 Tab 过来才显形 */
.book-book:focus-visible .book {
  outline: 2px solid var(--text-muted);
  outline-offset: 6px;
  border-radius: 4px;
}

/* 透视挂在书上：合上与翻开共用同一台相机，缩小就等于后退 */
.book {
  position: relative;
  width: 138px;
  height: 190px;
  margin: 0;
  padding: 0;
  perspective: 860px;
  transform-style: preserve-3d;
  /* +5px：斜视下书体偏左、纸页边在右，合起来才是视觉居中 */
  transform: translateX(5px);
  /* 合上时的接地投影；翻开时换成更铺开的一档（见文件末尾 hover 块） */
  --book-lift: 7px 2px 34px 10px var(--book-shadow);
  transition: transform 0.75s cubic-bezier(0.45, 0.15, 0.25, 1);
}

.book ul,
.book li {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* ===== 底色与厚度面：整段照搬 demo ===== */
/* 封面正面吃 backface-visibility: hidden，背面朝观众时自动隐身；封面内侧同理，
   所以合上时看不到内页，翻开后它转成朝观众的衬板 */
.hardcover_front li:first-child { background-color: #eee; backface-visibility: hidden; }
.hardcover_front li:last-child { background: #fffbec; backface-visibility: hidden; }
.hardcover_back li:first-child { background: #fffbec; }
.hardcover_back li:last-child { background: #fffbec; }
.book_spine li:first-child { background: #eee; }
.book_spine li:last-child { background: #333; }

/* 12 片 #999 厚度面：硬壳与书脊的断面，合上时它们就是封面四周那圈灰黑硬边 */
.hardcover_front li:first-child::after,
.hardcover_front li:first-child::before,
.hardcover_front li:last-child::after,
.hardcover_front li:last-child::before,
.hardcover_back li:first-child::after,
.hardcover_back li:first-child::before,
.hardcover_back li:last-child::after,
.hardcover_back li:last-child::before,
.book_spine li:first-child::after,
.book_spine li:first-child::before,
.book_spine li:last-child::after,
.book_spine li:last-child::before {
  content: '';
  background: #999;
}

/* 纸页：左缘靠书脊压暗、右缘是切边，所以只有右侧带圆角 */
.page > li {
  background: linear-gradient(to right, #e1ddd8 0%, #fffbf6 100%);
  box-shadow: inset 0 -1px 2px rgba(50, 50, 50, 0.1), inset -1px 0 1px rgba(150, 150, 150, 0.2);
  border-radius: 0 4px 4px 0;
}

/* 合上时封底比最外侧纸页少倾斜 2°，让书口只露出一条窄边。 */
.hardcover_front { transform: rotateY(-34deg) translateZ(7px); z-index: 100; }
.hardcover_back { transform: rotateY(-26deg) translateZ(-7px); }
.page li:nth-child(1) { transform: rotateY(-28deg); }
.page li:nth-child(2) { transform: rotateY(-30deg); }
.page li:nth-child(3) { transform: rotateY(-32deg); }
.page li:nth-child(4) { transform: rotateY(-34deg); }
.page li:nth-child(5) { transform: rotateY(-36deg); }

/* ===== 定位与过渡：合上 / 翻开共用同一套几何，只换角度 ===== */
.hardcover_front,
.hardcover_back,
.book_spine,
.hardcover_front li,
.hardcover_back li,
.book_spine li {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
}

/* 转轴恒在左下角：封面绕它向左扇开，封底原地摊平 */
.hardcover_front,
.hardcover_back {
  transform-origin: 0% 100%;
}

.hardcover_front {
  transition: all 0.8s ease, z-index 0.6s;
}

.hardcover_back {
  transition: all 0.8s ease;
}

/* 封面正面 / 内侧、封底两面各退 1.75px：硬壳才有 3.5px 厚的板 */
.hardcover_front li:first-child { transform: translateZ(1.75px); }
.hardcover_front li:last-child { transform: rotateY(180deg) translateZ(1.75px); }
.hardcover_back li:first-child { transform: translateZ(1.75px); }
.hardcover_back li:last-child { transform: translateZ(-1.75px); }

/* 厚度面：挂到各自板边，合上时它们就是封面四周那圈灰黑硬边 */
.hardcover_front li:first-child::after,
.hardcover_front li:first-child::before,
.hardcover_front li:last-child::after,
.hardcover_front li:last-child::before,
.hardcover_back li:first-child::after,
.hardcover_back li:first-child::before,
.hardcover_back li:last-child::after,
.hardcover_back li:last-child::before,
.book_spine li:first-child::after,
.book_spine li:first-child::before,
.book_spine li:last-child::after,
.book_spine li:last-child::before {
  position: absolute;
  top: 0;
  left: 0;
}

/* 封面：书脊侧 + 书口侧两条竖边 */
.hardcover_front li:first-child::after,
.hardcover_front li:first-child::before {
  width: 3.5px;
  height: 100%;
}

.hardcover_front li:first-child::after {
  transform: rotateY(90deg) translateZ(-1.75px) translateX(1.75px);
}

.hardcover_front li:first-child::before {
  transform: rotateY(90deg) translateZ(136.25px) translateX(1.75px);
}

/* 封面内侧：上下两条横边，长度 = 书宽 138 */
.hardcover_front li:last-child::after,
.hardcover_front li:last-child::before {
  width: 3.5px;
  height: 138px;
}

.hardcover_front li:last-child::after {
  transform: rotateX(90deg) rotateZ(90deg) translateZ(69px) translateX(-1.75px) translateY(-67.25px);
}

.hardcover_front li:last-child::before {
  box-shadow: 0 0 18px 3px rgba(0, 0, 0, 0.3);
  transform: rotateX(90deg) rotateZ(90deg) translateZ(-121px) translateX(-1.75px) translateY(-67.25px);
}

/* 封底：同封面一套，只是左右偏移镜像 */
.hardcover_back li:first-child::after,
.hardcover_back li:first-child::before {
  width: 3.5px;
  height: 100%;
}

.hardcover_back li:first-child::after {
  transform: rotateY(90deg) translateZ(-1.75px) translateX(1.75px);
}

.hardcover_back li:first-child::before {
  transform: rotateY(90deg) translateZ(136.25px) translateX(1.75px);
}

.hardcover_back li:last-child::after,
.hardcover_back li:last-child::before {
  width: 3.5px;
  height: 138px;
}

.hardcover_back li:last-child::after {
  transform: rotateX(90deg) rotateZ(90deg) translateZ(69px) translateX(1.75px) translateY(-67.25px);
}

/* demo 是 10px -1px 80px 20px #666：在纯白侧栏上会铺满 260px 像一道脏带，收窄到 1/3 */
.hardcover_back li:last-child::before {
  box-shadow: var(--book-lift);
  transform: rotateX(90deg) rotateZ(90deg) translateZ(-121px) translateX(1.75px) translateY(-67.25px);
}

/* —— 书脊：14px 宽、斜 60° 藏在封面左侧。合上时是硬壳的左端面，
      翻开后翻到中缝处只剩共面碎条，整体淡出 —— */
.book_spine {
  transform: rotateY(60deg) translateX(-4.3px) translateZ(-10.4px);
  width: 14px;
  z-index: 0;
  transition: opacity 0.35s ease;
}

.book_spine li:first-child { transform: translateZ(1.75px); }
.book_spine li:last-child { transform: translateZ(-1.75px); }

.book_spine li:first-child::after,
.book_spine li:first-child::before {
  width: 3.5px;
  height: 100%;
}

.book_spine li:first-child::after {
  transform: rotateY(90deg) translateZ(-1.75px) translateX(1.75px);
}

.book_spine li:first-child::before {
  transform: rotateY(-90deg) translateZ(-10.4px);
}

.book_spine li:last-child::after,
.book_spine li:last-child::before {
  width: 3.5px;
  height: 14px;
}

.book_spine li:last-child::after {
  transform: rotateX(90deg) rotateZ(90deg) translateZ(7px) translateX(1.75px) translateY(-5.25px);
}

.book_spine li:last-child::before {
  box-shadow: 3px -1px 30px 10px rgba(0, 0, 0, 0.14);
  transform: rotateX(90deg) rotateZ(90deg) translateZ(-181px) translateX(1.75px) translateY(-5.25px);
}

/* —— 纸页：left 必须贴 0，demo 的 3% 会在中缝留一道 4px 裂缝 —— */
.page,
.page > li {
  position: absolute;
  top: 0;
  left: 0;
  transform-style: preserve-3d;
}

.page {
  width: 100%;
  height: 98%;
  top: 1%;
  left: 0;
  z-index: 10;
}

/* 逐页错开时长，翻开时像依次被拨过去，而不是五张纸同时倒 */
.page > li {
  width: 100%;
  height: 100%;
  transform-origin: left center;
  transition-property: transform;
  transition-timing-function: ease;
}

.page > li:nth-child(1) { transition-duration: 0.6s; }
.page > li:nth-child(2) { transition-duration: 0.6s; }
.page > li:nth-child(3) { transition-duration: 0.4s; }
.page > li:nth-child(4) { transition-duration: 0.5s; }
.page > li:nth-child(5) { transition-duration: 0.6s; }

/* —— 封面正面：书皮图 —— */
/* 不能给这两块板加 overflow: hidden —— 挂在它们身上的厚度面伪元素会被一并裁掉 */
.cover-face {
  background-color: #eee;
  /* 右缘小圆角 = 切边，左缘直角 = 书脊侧，硬皮书的固定形制 */
  border-radius: 0 4px 4px 0;
}

.cover-face img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* 整体镜像让书脊、转轴与横移同步换侧，再单独还原图文方向。 */
.book-book.mirrored,
.mirrored .cover-face > *,
.mirrored .paper-face {
  scale: -1 1;
}

.cover-inside { border-radius: 0 4px 4px 0; }
.cover-inside .paper-face { opacity: 0.55; }

/* 正反两面直接贴在保留 3D 的纸上，绕过 90° 时自然交替，不用计时切图。 */
.paper-face {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
  backface-visibility: hidden;
  transform: translateZ(0.5px);
  background: repeating-linear-gradient(#faf7ef 0 7px, #eee9db 7px 8px);
  color: #705e4c;
  font-size: 12px;
}
.paper-face span { padding: 12px; overflow-wrap: anywhere; }
.paper-face img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #f7f4ec;
}
.reverse { transform: rotateY(180deg) translateZ(0.5px); }
.detail img,
.page li:nth-child(3) .turning img {
  object-fit: cover;
  scale: 1.45;
  transform-origin: 25% 30%;
}
.page li:nth-child(4) .detail img { transform-origin: 80% 75%; }
.page li:nth-child(5) .detail img { transform-origin: 20% 85%; }
.stationary, .turning {
  opacity: 0;
  /* 封面合拢耗时 0.8 秒，等它盖住正文后再淡出切边，避免翻回时露出空纸。 */
  transition: opacity 0.16s ease 0.56s;
}

.cover-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  background: var(--placeholder);
  color: var(--text-muted);
  font-size: 11px;
}

/* 降级进度胶囊：仅减弱动效 / 无 hover 时显示 */
.cover-progress {
  position: absolute;
  right: 5px;
  bottom: 5px;
  /* 抬到封面图之上 */
  z-index: 1;
  display: none;
  align-items: center;
  padding: 1px 5px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.42);
  -webkit-backdrop-filter: blur(10px) saturate(180%);
  backdrop-filter: blur(10px) saturate(180%);
  color: #fff;
  font-size: 9px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

/* 书名：底部留白为页缘让位 */
.book-name {
  margin: 20px 0 0;
  max-width: 100%;
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* —— 翻开：照搬 demo —— 封面绕左下角扇到 -145°、右页 -30°/-35°、后三张纸页
      -118°/-130°/-140° 扇成左页（比封面慢，先荡封面再开扇面），封底摊到 -15°。
      整本右移 53px 并缩到 0.9：半开姿态左到封面内板 113px、右到封底 133px，展宽 246px，
      视觉中心比书体中心偏左 59px，右移 59 × 0.9 ≈ 53 才在侧栏里居中；缩完 222px 宽、左右各留 19px —— */
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .book-stage:is(:hover, :focus-within) .book {
    transform: translateX(53px) scale(0.9);
    /* 摊开后书离桌面更近，底影要跟着铺开一点，否则整本像贴在卡片上的纸片 */
    --book-lift: 6px 3px 30px 12px rgba(0, 0, 0, 0.2);
  }

  .book-stage:is(:hover, :focus-within) .hardcover_front {
    transform: rotateY(-145deg) translateZ(0);
  }

  .book-stage:is(:hover, :focus-within) .hardcover_back {
    transform: rotateY(-15deg) translateZ(-7px);
  }

  /* 右页：demo 是 -30° / -35°，只比合上时多翻几度，半开的书口才立得住 */
  .book-stage:is(:hover, :focus-within) .page li:nth-child(1) { transform: rotateY(-30deg); transition-duration: 0.7s; }
  .book-stage:is(:hover, :focus-within) .page li:nth-child(2) { transform: rotateY(-35deg); transition-duration: 0.8s; }
  /* 翻过去那叠（左页）：照 demo 的 -118° / -130° / -140° **正序**分配 —— li:3 翻得最少、
     自由边深度 z = 138·sinθ 最大，也就是扇面里离观众最近、投影最宽的那张（138·cos62° ≈ 65px），
     带缩略图的必须是它。角度从合上时的 -32°/-34°/-36° 单调续下去，三张纸途中不会互换前后。
     时长照 demo 比封面慢一档（0.9~1.2s，demo 是 1.2/1.4/1.6）：封面先荡过去，扇面再跟上，
     纸页若跑得比封面快（之前 0.6~0.8s）会在封面还在立着时就把扇面摊开，看着像穿透封面 —— */
  .book-stage:is(:hover, :focus-within) .page li:nth-child(3) { transform: rotateY(-118deg); transition-duration: 1.2s; }
  .book-stage:is(:hover, :focus-within) .page li:nth-child(4) { transform: rotateY(-130deg); transition-duration: 1.05s; }
  .book-stage:is(:hover, :focus-within) .page li:nth-child(5) { transform: rotateY(-140deg); transition-duration: 0.9s; }

  /* 书脊翻到中缝处只剩几片共面碎条，还带着 30px 的大模糊阴影，整体淡出 */
  .book-stage:is(:hover, :focus-within) .book_spine {
    opacity: 0;
  }

  /* 合上时较宽的纸张会露出切边，起翻后再显图。 */
  .book-stage:is(:hover, :focus-within) :is(.stationary, .turning) {
    opacity: 1;
    transition: opacity 0.12s ease 0.05s;
  }
}

/* —— 换书过渡：closing 淡出，entering 上浮入场 —— */
.book-stage.is-closing .book-book {
  opacity: 0.35;
}

.book-stage.is-entering .book-book {
  animation: book-enter 0.32s ease-out;
}

@keyframes book-enter {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

/* —— 减弱动效 / 无 hover 设备：不翻开，进度改由封面胶囊承担 —— */
@media (prefers-reduced-motion: reduce), (hover: none) {
  .book,
  .hardcover_front,
  .hardcover_back,
  .book_spine,
  .page > li,
  .stationary, .turning {
    transition: none;
  }

  .book-stage.is-entering .book-book {
    animation: none;
  }

  .cover-progress {
    display: inline-flex;
  }
}
</style>
