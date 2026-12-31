<template>
  <div class="library-shell" :class="{ 'spaces-open': spacesVisible }" @click.capture="onLibraryClick">
    <div class="sidebar-slot" :inert="!spacesVisible">
      <SpaceSidebar
        class="home-glass"
        :spaces="library.spaces" :active-id="library.activeSpaceId"
        @select="library.activeSpaceId = $event"
      />
    </div>
    <div class="library-view">
    <header v-if="!activeCollection" class="home-head">
      <div class="home-heading">
        <h1>
          <button
            class="space-trigger" type="button" :aria-expanded="spacesVisible"
            aria-controls="library-spaces" @click="spacesOpen = !spacesOpen"
          >
            {{ t('library.title') }}
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="m8 5 5 5-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
        </h1>
        <span v-if="activeSpaceTitle" class="active-space" :title="activeSpaceTitle">{{ activeSpaceTitle }}</span>
      </div>
    </header>

    <!-- 合集工具栏：返回、添加书籍与合集管理 -->
    <header v-else class="collection-head">
      <div class="collection-head-info">
        <button class="ghost collection-back" @click="backHome">{{ t('common.back') }}</button>
        <h1 class="collection-title" :title="activeCollection.title">{{ activeCollection.title }}</h1>
        <span class="collection-meta">{{ tp('common.bookCount', collectionBooks.length) }}</span>
      </div>
      <div class="collection-head-actions">
        <LibraryViewSwitch v-model="library.shelfMode" />
        <ImportMenu ghost show-from-home @files="onImportFiles" @folder="onImportFolder" @from-home="addFromHome = true" />
        <div ref="collectionActions" class="collection-actions" @focusout="onCollectionActionsFocusOut"
          @keydown.esc="onCollectionActionsEscape">
          <button ref="collectionActionsTrigger" type="button" class="ghost collection-more"
            :aria-label="t('library.collection.more')"
            :aria-expanded="collectionActionsOpen"
            :aria-controls="collectionActionsOpen ? 'collection-actions-popup' : undefined"
            @click="collectionActionsOpen ? closeCollectionActions() : collectionActionsOpen = true">
            <span aria-hidden="true">···</span>
          </button>
          <div v-if="collectionActionsOpen" id="collection-actions-popup" class="collection-actions-popup">
            <button type="button" @click="renameFromCollectionActions">{{ t('library.collection.rename') }}</button>
            <button type="button" class="danger-text" @click="askDissolve">
              {{ dissolveArmed ? t('library.collection.dissolveConfirm') : t('library.collection.dissolve') }}
            </button>
          </div>
        </div>
      </div>
    </header>

    <RecentReadingHero v-if="!activeCollection && !library.loading && recentBook"
      :key="library.activeSpaceId ?? 'all'" :book="recentBook" @open="openBook($event, 'recent')" />

    <!-- 首页工具栏：搜索、排序与书库操作 -->
    <div v-if="!activeCollection" class="toolbar home-toolbar home-glass">
      <div class="home-search">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" stroke-width="1.7" />
          <path d="m16 16 4.2 4.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
        </svg>
        <input
          v-model="library.keyword"
          class="search-input"
          type="search"
          :aria-label="t('library.search.placeholder')"
          :placeholder="t('library.search.placeholder')"
        />
      </div>
      <span v-if="library.keyword" class="result-count">{{ resultSummary }}</span>
      <div class="toolbar-group home-sort-group">
        <LibraryViewSwitch v-model="library.shelfMode" />
        <SelectMenu
          v-model="library.sortBy"
          class="sort-select"
          :options="SORT_OPTIONS"
          :label="t('library.sort.label')"
        />
        <button class="order-btn" :aria-label="library.sortOrder === 'asc' ? t('library.order.asc') : t('library.order.desc')" @click="toggleOrder">
          {{ library.sortOrder === 'asc' ? t('library.order.asc') : t('library.order.desc') }}
        </button>
      </div>
      <div class="home-actions">
        <button class="ghost home-create" @click="creatingCollection = true">
          {{ t('library.newCollection') }}
        </button>
        <ImportMenu ghost @files="onImportFiles" @folder="onImportFolder" />
        <RouterLink class="settings-link" to="/journal" :aria-label="t('journal.title')" :title="t('journal.title')">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
            <rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 3v18M11 8h6m-6 4h4"/>
          </svg>
          <span>{{ t('journal.title') }}</span>
        </RouterLink>
        <RouterLink class="settings-link" to="/settings" :aria-label="t('library.settings')" :title="t('library.settings')">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 3.5 14 5l2.5-.3 1 2.3 2.3 1-.3 2.5 1.5 1.5-1.5 2 .3 2.5-2.3 1-1 2.3-2.5-.3-2 1.5-2-1.5-2.5.3-1-2.3-2.3-1 .3-2.5-1.5-2 1.5-1.5-.3-2.5 2.3-1 1-2.3L10 5z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" />
            <circle cx="12" cy="12" r="2.6" stroke="currentColor" stroke-width="1.45" />
          </svg>
          <span>{{ t('library.settings') }}</span>
        </RouterLink>
      </div>
    </div>

    <section v-if="library.loading" class="state-tip">{{ t('library.loading') }}</section>

    <!-- 合集视图：左侧集内书（名称升序，× = 移出合集）+ 右侧“继续阅读”栏 -->
    <div v-else-if="activeCollection" class="collection-body">
      <div class="collection-main" :class="{ 'shelf-scroll': library.shelfMode }">
        <section :key="library.shelfMode ? 'shelf' : 'cards'"
          class="book-grid" :class="{ 'shelf-grid': library.shelfMode }">
          <BookCard
            v-for="book in collectionBooks"
            :key="book.id"
            :book="book"
            :shelf="library.shelfMode"
            :remove-label="t('library.collection.removeLabel')"
            @open="openBook"
            @remove="removeFromCollection"
            @rename="askRename"
            @move="askMove"
          />
          <p v-if="!collectionBooks.length" class="empty-inline">
            {{ t('library.collection.empty') }}
          </p>
        </section>
      </div>

      <aside class="collection-side home-glass">
        <h2 class="side-title">{{ t('library.collection.sideTitle') }}</h2>
        <div class="side-center">
          <ContinueReadingBook
            v-if="sideBook"
            :book="sideBook"
            :phase="sidePhase"
            @open="openBook"
          />
          <p v-else class="side-empty">{{ t('library.collection.noBooks') }}</p>
        </div>
        <div v-if="sideBook" class="side-nav">
          <button :disabled="sideSwitching || sideIndex <= 0" @click="shiftSideBook(-1)">
            {{ t('library.collection.prev') }}
          </button>
          <button
            :disabled="sideSwitching || sideIndex >= collectionBooks.length - 1"
            @click="shiftSideBook(1)"
          >
            {{ t('library.collection.next') }}
          </button>
        </div>
      </aside>
    </div>

    <template v-else>
      <div class="home-content" :key="library.activeSpaceId ?? 'all'" :class="{ 'shelf-scroll': library.shelfMode }">
        <!-- 主页：合集卡片始终排在图书卡片之前，两类各自走当前排序偏好 -->
        <section
          v-if="ungroupedBooks.length || library.sortedCollections.length"
          :key="library.shelfMode ? 'shelf' : 'cards'"
          class="book-grid" :class="{ 'shelf-grid': library.shelfMode }"
        >
          <CollectionCard
            v-for="c in library.sortedCollections"
            :key="'c' + c.id"
            :collection="c"
            :shelf="library.shelfMode"
            :books="booksInCollection(c.id)"
            @open="openCollection"
          />
          <BookCard
            v-for="book in ungroupedBooks"
            :shelf="library.shelfMode"
            :key="book.id"
            :book="book"
            @open="openBook"
            @remove="askRemove"
            @rename="askRename"
            @move="askMove"
          />
        </section>

        <section v-else class="state-tip empty" :key="'empty-' + library.activeSpaceId">
          <p>{{ library.keyword ? t('library.empty.noMatch') : t(library.activeSpaceId === null ? 'library.empty.title' : 'space.empty') }}</p>
          <div v-if="!library.keyword && library.activeSpaceId === null" class="empty-actions">
            <ImportMenu @files="onImportFiles" @folder="onImportFolder" />
          </div>
        </section>
      </div>
    </template>

    <footer v-if="coverQueueState.pending > 0" class="cover-progress">
      {{
        t('library.coverGenerating', {
          done: coverQueueState.done + 1,
          total: coverQueueState.total,
          title: coverQueueState.currentTitle ?? '',
        })
      }}
    </footer>

    <transition name="toast-fade">
      <div v-if="toast" class="toast">{{ toast }}</div>
    </transition>

    <RemoveConfirmDialog
      v-if="pendingRemoveBook"
      :book="pendingRemoveBook"
      @cancel="pendingRemoveBook = null"
      @confirm="confirmRemove"
    />

    <MissingFileDialog
      v-if="missingBook"
      :book="missingBook"
      @cancel="missingBook = null"
      @relink="relinkMissing"
      @remove="removeMissing"
    />

    <TextPromptDialog
      v-if="renamingBook"
      :title="t('library.rename.title')"
      :initial-value="renamingBook.title"
      :placeholder="t('library.rename.placeholder')"
      @cancel="renamingBook = null"
      @confirm="confirmRename"
    />

    <!-- 新建合集 -->
    <TextPromptDialog
      v-if="creatingCollection"
      :title="t('library.newCollection.title')"
      initial-value=""
      :placeholder="t('library.newCollection.placeholder')"
      @cancel="creatingCollection = false"
      @confirm="confirmCreateCollection"
    />

    <!-- 重命名合集：复用文本输入对话框，与新建合集同一交互 -->
    <TextPromptDialog
      v-if="renamingCollection"
      :title="t('library.collection.renameTitle')"
      :initial-value="renamingCollection.title"
      :placeholder="t('library.collection.renamePlaceholder')"
      @cancel="renamingCollection = null"
      @confirm="confirmRenameCollection"
    />

    <!-- 移入合集 -->
    <CollectionPickerDialog
      v-if="movingBook"
      :book="movingBook"
      :collections="library.collections"
      :books="library.books"
      @close="movingBook = null"
      @select="confirmMove"
      @create="confirmCreateAndMove"
    />

    <!-- 从主页多选添加到当前合集 -->
    <AddBooksDialog
      v-if="activeCollection && addFromHome"
      :books="library.books.filter((book) => book.collectionId === null)"
      :collection-title="activeCollection.title"
      @close="addFromHome = false"
      @confirm="confirmAddFromHome"
    />
    </div>
  </div>
</template>

<script setup lang="ts">import { useLibraryBookActions } from './composables/useLibraryBookActions';
import { useCollectionPreview } from './composables/useCollectionPreview';
import { useCollectionActions } from './composables/useCollectionActions';

import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import type { SortBy } from '../../../shared/types';
import { useLibraryStore } from './stores/library';

import { coverQueueState, enqueueCovers } from './services/coverQueue';
import type { SelectOption } from '../../shared/ui/selectMenu';
import SelectMenu from '../../shared/ui/SelectMenu.vue';
import LibraryViewSwitch from './components/LibraryViewSwitch.vue'
import ImportMenu from './components/ImportMenu.vue'
import SpaceSidebar from './components/SpaceSidebar.vue'
import RecentReadingHero from './components/RecentReadingHero.vue'
import BookCard from './components/BookCard.vue';
import ContinueReadingBook from './components/ContinueReadingBook.vue';
import CollectionCard from './components/CollectionCard.vue';
import CollectionPickerDialog from './components/CollectionPickerDialog.vue';
import AddBooksDialog from './components/AddBooksDialog.vue';
import RemoveConfirmDialog from './components/RemoveConfirmDialog.vue';
import MissingFileDialog from './components/MissingFileDialog.vue';
import TextPromptDialog from './components/TextPromptDialog.vue';
import { appLocale, t, tp } from '../../shared/i18n/index';

import { compareTitles, findRecentBook } from './services/libraryList';


const library = useLibraryStore()
const recentBook = computed(() => findRecentBook(library.spaceLibrary.books))
const route = useRoute()
const routeCollection = route.query.collection
const activeCollectionId = ref<number | null>(
  typeof routeCollection === 'string' && routeCollection && Number.isFinite(Number(routeCollection))
    ? Number(routeCollection)
    : null
)

// 排序下拉选项：value 与 SortBy 对齐，SelectMenu 泛型据此推断
const SORT_OPTIONS = computed<SelectOption<SortBy>[]>(() => [
  { value: 'lastOpenedAt', label: t('library.sort.recent') },
  { value: 'addedAt', label: t('library.sort.added') },
  { value: 'title', label: t('library.sort.title') },
])

// —— 通知条 ——
const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null
function showToast(message: string) {
  toast.value = message
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = ''), 3500)
}

/** 刷新后把待生成封面的书加入队列（同时覆盖启动时上次未完成的生成） */
async function refreshAndQueueCovers() {
  await library.refresh()
  enqueueCovers(library.books)
}

onMounted(() => {
  void refreshAndQueueCovers()
  library.subscribeChanges()
})

onUnmounted(() => {
  library.unsubscribeChanges()
})

// —— 排序方向 ——
function toggleOrder() {
  library.sortOrder = library.sortOrder === 'asc' ? 'desc' : 'asc'
}

// —— 合集视图与主页派生数据 ——
const activeCollection = computed(
  () => library.collections.find((c) => c.id === activeCollectionId.value) ?? null
)

const spacesOpen = ref(false)
const spacesVisible = computed(() => spacesOpen.value && !activeCollection.value)
const activeSpaceTitle = computed(() => library.spaces.find((space) => space.id === library.activeSpaceId)?.title)

// 等点击落到目标后再收起，避免按下时布局移动导致书卡或工具栏按钮漏点。
function onLibraryClick(event: MouseEvent) {
  if (!spacesVisible.value || !(event.target instanceof Element)) return
  if (!event.target.closest('#library-spaces, .space-trigger')) spacesOpen.value = false
}

/** 主页网格中的书：仅未分组，走用户排序偏好（filteredBooks 已排序） */
const ungroupedBooks = computed(() => library.filteredBooks.filter((b) => !b.collectionId))

/** 搜索态结果提示：合集数 + 全库命中书数（含合集内），为零的侧不显示 */
const resultSummary = computed(() => {
  const parts: string[] = []
  const collectionCount = library.sortedCollections.length
  const bookCount = library.filteredBooks.length
  if (collectionCount) parts.push(tp('common.collectionCount', collectionCount))
  if (bookCount) parts.push(tp('common.bookCount', bookCount))
  return parts.length ? parts.join(' · ') : t('library.result.none')
})

/** 合集视图内的书：固定名称升序（与封面取书规则一致） */
const collectionBooks = computed(() =>
  library.books
    .filter((b) => b.collectionId === activeCollectionId.value)
    .sort((a, b) => compareTitles(a.title, b.title, appLocale.value))
)

const {
  onImportFiles,
  onImportFolder,
  openBook,
  pendingRemoveBook,
  askRemove,
  confirmRemove,
  missingBook,
  relinkMissing,
  removeMissing,
  renamingBook,
  askRename,
  confirmRename,
} = useLibraryBookActions(activeCollectionId, showToast)
const { sideCursor, sideIndex, sideBook, sidePhase, sideSwitching, shiftSideBook } = useCollectionPreview(collectionBooks)
const {
  addFromHome,
  confirmAddFromHome,
  booksInCollection,
  openCollection,
  backHome,
  creatingCollection,
  confirmCreateCollection,
  renamingCollection,
  askRenameCollection,
  confirmRenameCollection,
  movingBook,
  askMove,
  confirmMove,
  confirmCreateAndMove,
  removeFromCollection,
  dissolveArmed,
  askDissolve,
  cancelDissolve,
} = useCollectionActions(activeCollectionId, activeCollection, sideCursor, showToast)
const collectionActions = ref<HTMLElement | null>(null)
const collectionActionsTrigger = ref<HTMLButtonElement | null>(null)
const collectionActionsOpen = ref(false)

function closeCollectionActions() {
  collectionActionsOpen.value = false
  cancelDissolve()
}

function renameFromCollectionActions() {
  closeCollectionActions()
  collectionActionsTrigger.value?.focus()
  askRenameCollection()
}

function onCollectionActionsEscape(event: KeyboardEvent) {
  if (!collectionActionsOpen.value) return
  event.stopPropagation()
  closeCollectionActions()
  collectionActionsTrigger.value?.focus()
}

function onCollectionActionsFocusOut(event: FocusEvent) {
  if (!collectionActions.value?.contains(event.relatedTarget as Node | null)) closeCollectionActions()
}

function onCollectionActionsOutsidePointer(event: PointerEvent) {
  if (collectionActionsOpen.value && !collectionActions.value?.contains(event.target as Node)) {
    closeCollectionActions()
  }
}

watch(activeCollection, (collection, previous) => {
  if (collection?.id !== previous?.id) closeCollectionActions()
})
onMounted(() => document.addEventListener('pointerdown', onCollectionActionsOutsidePointer))
onUnmounted(() => {
  document.removeEventListener('pointerdown', onCollectionActionsOutsidePointer)
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<style scoped>
.library-shell {
  display: grid;
  grid-template-columns: 0px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  height: 100vh;
  transition: grid-template-columns 220ms ease;
  --sidebar-width: min(220px, 30vw);

  /* 整窗背景：主题纱罩 + bg001.jpg 铺满 + 底色兜底（阅读页不受影响，自覆恒黑） */
  background: var(--page-veil), url('/bg001.jpg') center / cover no-repeat, var(--bg);
  color: var(--text);
}

.library-shell.spaces-open { grid-template-columns: var(--sidebar-width) minmax(0, 1fr); }
.library-shell:not(.spaces-open):not(:has(.shelf-scroll)) { transition: none; }
:global(.platform-mac .library-shell) { --library-top-inset: 36px; }
.library-view {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  container-type: inline-size;
  --caption-space: 58px;
}
.sidebar-slot {
  display: flex;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  opacity: 0;
  transition: opacity 220ms ease;
}
.sidebar-slot > * { width: calc(var(--sidebar-width) - 16px); }
.spaces-open .sidebar-slot { opacity: 1; }
.home-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 6px; min-width: 0; }
.active-space {
  max-width: min(220px, 60cqw);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--text-secondary);
  font-size: 13px;
}
.space-trigger {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 0; font: inherit; color: inherit; background: transparent; border: 0; text-align: start;
}
.space-trigger svg {
  width: 20px; height: 20px; flex: none; color: var(--text-muted); transition: transform 220ms ease;
}
.space-trigger[aria-expanded='true'] svg { transform: rotate(180deg); }
:global(:root[data-theme='dark'] .space-trigger) {
  margin: -4px -8px;
  padding: 4px 8px;
  border-radius: 10px;
}
:global(:root[data-theme='dark'] .space-trigger svg) { color: var(--home-dark-secondary); }
:global(:root[data-theme='dark'] .space-trigger:hover),
:global(:root[data-theme='dark'] .space-trigger:focus-visible),
:global(:root[data-theme='dark'] .space-trigger[aria-expanded='true']) {
  color: var(--home-dark-accent);
  background-color: var(--home-dark-hover);
}
:global(:root[data-theme='dark'] .space-trigger:hover svg),
:global(:root[data-theme='dark'] .space-trigger:focus-visible svg),
:global(:root[data-theme='dark'] .space-trigger[aria-expanded='true'] svg) { color: inherit; }
:global(:root[data-theme='dark'] .space-trigger:focus-visible) { outline-color: var(--home-dark-accent); }
.space-content-enter-active { transition: opacity 180ms ease; }
.space-content-leave-active { transition: opacity 100ms ease; }
.space-content-enter-from { opacity: 0; }
.space-content-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .library-shell, .sidebar-slot, .space-trigger, .space-trigger svg, .space-content-enter-active, .space-content-leave-active { transition: none; }
}

.home-head {
  flex: none;
  padding: 22px 40px 16px;
  padding-block-start: var(--library-top-inset, 22px);
}

.home-content {
  display: flex;
  flex: 1 1 0;
  min-height: 0;
  flex-direction: column;
}

/* 最近阅读书名固定使用完整龙藏体，英、日文字体仅需覆盖对应的空间按钮文案。 */
@font-face {
  font-family: 'Long Cang';
  src: url('/fonts/longcang.ttf') format('truetype');
  font-display: swap;
}

@font-face {
  font-family: 'Allison';
  src: url('/fonts/allison.ttf') format('truetype');
  font-display: swap;
}

@font-face {
  font-family: 'New Tegomin';
  src: url('/fonts/newtegomin.ttf') format('truetype');
  font-display: swap;
}

.home-head h1 {
  margin: 0;
  font-family: var(--library-title-font);
  font-size: 32px;
  font-weight: 400;
}

.library-view { --library-title-font: 'Long Cang', cursive; }
.home-head h1:lang(en) { font-family: 'Allison', cursive; }
.home-head h1:lang(ja) { font-family: 'New Tegomin', serif; }

@property --library-action-indigo {
  syntax: '<color>';
  inherits: false;
  initial-value: #a695f0;
}

@property --library-action-ice {
  syntax: '<color>';
  inherits: false;
  initial-value: #bdeaff;
}

/* 分别过渡渐变两端的颜色，避免替换整张背景时发生跳变。 */
.library-view :deep(.import-trigger.btn-primary) {
  color: #211939;
  background: linear-gradient(110deg, var(--library-action-indigo, #a695f0), var(--library-action-ice, #bdeaff));
  border: 0;
  padding: 8px 15px;
  box-shadow: 0 2px 6px rgb(77 59 145 / 18%);
  transition: --library-action-indigo 180ms ease, --library-action-ice 180ms ease,
    opacity 150ms ease, transform 100ms ease;
}

.library-view :deep(.import-trigger.btn-primary:hover:not(:disabled)) {
  --library-action-indigo: #9987e7;
  --library-action-ice: #a7e0fa;
  background-color: transparent;
}

.collection-more:focus-visible,
.library-view :deep(.import-trigger:focus-visible) {
  outline: 2px solid var(--brand);
  outline-offset: 3px;
}

@media (max-width: 600px) {
  .home-head { padding-inline: 20px; }
  .library-view > .book-grid { padding-inline: 20px; }
}

/* —— 合集视图两栏布局：左网格 + 右“继续阅读”栏 ——
   book-grid 原先直接是 .library-view 的 flex 子项（flex:1 占满视口剩余并自滚动）；
   插入 body/main 两层后必须把 flex 高度链逐层传下去（flex:1 + min-height:0），
   否则网格的 flex:1 失去参照而坍缩，一本书都看不见 */
.collection-body {
  display: flex;
  flex: 1 1 0;
  min-height: 0;
}

.collection-main {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.collection-side {
  /* 与左侧空间栏镜像留白。 */
  flex: 0 0 300px;
  min-width: 0;
  margin: 20px 10px 20px 6px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
}

.side-title {
  display: flex;
  align-items: center;
  min-height: 30px;
  margin: 0;
  font-size: .9rem;
  flex-shrink: 0;
}

/* 中间区：立体书 + 书名垂直居中 */
.side-center {
  flex: 1 0 auto;
  padding-block: 16px;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

/* 立体书的视觉与交互已迁至 components/library/ContinueReadingBook.vue
   （3D 硬皮封面 + 内页当前阅读页缩略图），此处只保留版式容器 */

.side-nav {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 0;
  flex-shrink: 0;
}

.side-nav button {
  min-height: 30px;
  border: 1px solid var(--toolbar-line);
  border-radius: 10px;
  background: var(--toolbar-control);
  color: var(--toolbar-secondary, var(--text-secondary));
  font-size: 12.5px;
  padding: 5px 12px;
  white-space: nowrap;
}

.side-nav button:hover:not(:disabled) {
  background: var(--toolbar-tint);
  color: var(--toolbar-accent);
}

.side-nav button:focus-visible { outline-color: var(--toolbar-accent); }

.side-nav button:disabled {
  opacity: 0.4;
  cursor: default;
}

.side-empty {
  margin: 8px 0 0;
  font-size: 13px;
  color: var(--text-muted);
}

/* 窄屏让位给书网格 */
@media (max-width: 860px) {
  .collection-side {
    display: none;
  }
}

.collection-head {
  flex: none;
  flex-wrap: nowrap;
  position: relative;
  z-index: 10;
  gap: 12px;
  min-height: 72px;
  box-sizing: border-box;
}

.collection-head-info {
  flex: 1 1 180px;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.collection-back,
.collection-meta {
  flex-shrink: 0;
}

.collection-title {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.collection-meta {
  font-size: 12px;
  color: var(--text-muted);
  white-space: nowrap;
}

.collection-head-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  margin-left: auto;
  max-width: 100%;
  flex: 0 1 auto;
  min-width: 0;
}

@container (max-width: 760px) {
  .collection-head { padding-inline: 20px; }
  .collection-head-info { flex: 1 1 0; gap: 8px; }
  .collection-head-actions { flex: 0 1 auto; gap: 4px; }
}

.collection-actions {
  position: relative;
}

.collection-more {
  min-width: 34px;
  font-weight: 700;
}

.collection-actions-popup {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  display: grid;
  gap: 2px;
  min-width: max-content;
  padding: 4px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow-md);
}

.collection-actions-popup button {
  text-align: start;
  border-color: transparent;
}

.collection-actions-popup .danger-text {
  color: var(--danger);
}

.collection-actions-popup .danger-text:hover {
  color: var(--danger-hover);
}

/* —— 工具行 —— */
.toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px 40px;
  background: var(--surface-alpha);
  backdrop-filter: blur(20px) saturate(180%);
  border-bottom: 1px solid var(--border);
}

.search-input {
  flex: 1;
  max-width: 280px;
}

.toolbar-group {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.sort-select {
  /* 触发器的 min-width 由组件读取该变量（默认 160px），工具栏保持紧凑 */
  --select-min-width: 108px;
}

.order-btn {
  font-size: 12.5px;
  padding: 6px 10px;
  color: var(--text-secondary);
}

.result-count {
  font-size: 12px;
  color: var(--text-muted);
  min-width: 40px;
}

.collection-head-actions,
.home-glass {
  --toolbar-accent: #6257bd;
  --toolbar-tint: rgba(98, 87, 189, 0.08);
  --toolbar-line: rgba(111, 113, 178, 0.2);
  --toolbar-control: rgba(255, 255, 255, 0.38);
}

.home-glass {
  box-sizing: border-box;
  border: 1px solid rgba(255, 255, 255, 0.68);
  border-radius: 20px;
  background:
    linear-gradient(115deg, rgba(232, 226, 255, 0.035), rgba(186, 230, 247, 0.025)),
    rgba(255, 255, 255, 0.045);
  -webkit-backdrop-filter: blur(3px) saturate(135%);
  backdrop-filter: blur(3px) saturate(135%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.95),
    inset 0 -1px 0 rgba(116, 128, 189, 0.1),
    0 12px 30px rgba(59, 70, 126, 0.13),
    0 2px 6px rgba(59, 70, 126, 0.05);
}

:global(:root[data-theme='dark'] .library-shell) {
  --home-dark-accent: #d2c8ff;
  --home-dark-secondary: #b8b7ca;
  --home-dark-hover: #35314b;
  --shelf-glass: linear-gradient(#454458ab, #626076b8 42%, #9592a9cc 48%, #393849e6 58%, #272636eb 90%, #555366);
}

:global(:root[data-theme='dark'] :is(.home-glass, .collection-head-actions)) {
  --toolbar-accent: var(--home-dark-accent);
  --toolbar-tint: var(--home-dark-hover);
  --toolbar-line: #535168;
  --toolbar-control: #272634;
  --toolbar-secondary: var(--home-dark-secondary);
  --toolbar-selected: #42395e;
  --toolbar-selected-line: #796ba4;
}

:global(:root[data-theme='dark'] .home-glass) {
  border-color: #494859;
  background: linear-gradient(135deg, rgb(32 30 45 / 94%), rgb(25 26 36 / 94%));
  backdrop-filter: blur(10px) saturate(115%);
  box-shadow:
    inset 0 1px 0 rgb(241 243 255 / 8%),
    0 10px 24px rgb(0 0 0 / 36%);
}

.home-toolbar {
  flex: none;
  flex-wrap: wrap;
  min-height: 58px;
  margin: 16px 40px 0;
  padding: 8px 14px;
  gap: 12px;
}

.home-search {
  min-width: 180px;
  max-width: 300px;
  flex: 1 1 260px;
  height: 36px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 12px;
  color: var(--toolbar-secondary, var(--text-muted));
  background: var(--toolbar-control);
  border: 1px solid var(--toolbar-line);
  border-radius: 11px;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.24);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.home-search:hover { border-color: var(--toolbar-accent); }
.home-search:focus-within {
  border-color: var(--toolbar-accent);
  box-shadow: 0 0 0 3px var(--toolbar-tint);
}

.home-search svg,
.home-actions svg { width: 17px; height: 17px; flex: none; }

.home-search .search-input {
  min-width: 0;
  max-width: none;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.home-search .search-input:hover,
.home-search .search-input:focus { border: 0; box-shadow: none; }
:global(:root[data-theme='dark'] .home-search .search-input::placeholder) { color: var(--toolbar-secondary); }

.home-toolbar .result-count {
  color: var(--toolbar-secondary, var(--text-muted));
  min-width: 0;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.home-sort-group { flex: none; margin-left: auto; }
.home-sort-group .sort-select {
  --select-min-width: 124px;
  --select-height: 36px;
  --select-radius: 10px;
  --select-bg: var(--toolbar-control);
  --select-hover-bg: var(--toolbar-tint);
  --select-open-bg: var(--toolbar-control);
  --select-border: var(--toolbar-line);
  --select-chevron: var(--toolbar-secondary, var(--text-muted));
  --select-focus-border: var(--toolbar-accent);
  --select-focus-ring: var(--toolbar-tint);
}

.home-sort-group .order-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 11px;
  border-color: var(--toolbar-line);
  border-radius: 10px;
  background: var(--toolbar-control);
}

.home-sort-group .order-btn:hover:not(:disabled) { background: var(--toolbar-tint); }

.home-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-left: 12px;
  border-left: 1px solid var(--toolbar-line);
}

:is(.home-actions, .collection-head-actions) :deep(.import-trigger),
.collection-head-actions .collection-more,
.home-actions .home-create,
.settings-link {
  min-height: 36px;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 10px;
  border-radius: 10px;
  white-space: nowrap;
  color: var(--toolbar-secondary, var(--text-secondary));
  font-size: 13.5px;
}

.settings-link {
  text-decoration: none;
  transition: background-color 0.15s ease, color 0.15s ease;
}

:is(.home-actions, .collection-head-actions) :deep(.import-trigger:hover:not(:disabled)),
:is(.home-actions, .collection-head-actions) :deep(.import-menu:has(:popover-open) .import-trigger),
.collection-head-actions .collection-more:hover:not(:disabled),
.collection-head-actions .collection-more[aria-expanded="true"],
.home-actions .home-create:hover:not(:disabled),
.settings-link:hover {
  background: var(--toolbar-tint);
  color: var(--toolbar-accent);
}

.settings-link:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

@container (max-width: 980px) {
  .settings-link { width: 36px; padding: 0; }
  .settings-link span { display: none; }
}

@container (max-width: 900px) {
  .home-search { max-width: none; flex-basis: 100%; }
  .home-toolbar .result-count { order: 1; max-width: none; }
  .home-sort-group { margin-left: 0; }
  .home-actions { margin-left: auto; }
}

@container (max-width: 720px) {
  .home-sort-group { flex-wrap: wrap; }
  .home-actions { padding-left: 0; border-left: 0; }
}

@media (max-width: 600px) {
  .home-toolbar { margin: 12px 20px 0; }
  .home-toolbar .result-count { flex-basis: 100%; }
}

/* —— 状态与网格 —— */
.state-tip {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  color: var(--text-muted);
  font-size: 14px;
}

.state-tip p {
  margin: 0;
}

.empty-actions {
  display: flex;
  gap: 10px;
}

.book-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 20px;
  padding: 24px 40px;
  /* 卡片按自身内容高度排列，避免同行等高拉伸出底部空白 */
  align-items: start;
  /* 容器被 flex:1 撑满视口高度时，默认 align-content:stretch 会把多余空间
     摊给每条行轨道，行高被拉长、卡片停在行顶，视觉上像行间距巨大；
     改为 start 让行轨道只占内容高度，从顶部紧密排列 */
  align-content: start;
}

.shelf-scroll {
  overflow-y: auto;
  scrollbar-gutter: stable;
}

.book-grid.shelf-grid {
  /* 仅窗口缩放时重新分列，侧栏动画只改变每个书位的实际宽度。 */
  --shelf-margin: 28px;
  --shelf-width: calc(100vw - 2 * var(--shelf-margin));
  --shelf-columns: max(1, round(down, var(--shelf-width) / 200px, 1));
  --shelf-slot: calc(var(--shelf-width) / var(--shelf-columns));
  flex: none;
  overflow: clip;
  margin-inline: var(--shelf-margin);
  grid-template-columns: repeat(var(--shelf-columns), minmax(0, 1fr));
  gap: 34px 0;
  padding: 32px 0;
}

/* 将卡片的 20px 列间距均摊到书位两侧，保持相同列数和中心线，玻璃架仍连续。 */
.collection-main .shelf-grid {
  --shelf-margin: 30px;
  --shelf-slot: 100cqw;
  /* 每侧包含半个列间距、卡片内边距和边框，按卡片封面的 3:4 比例限高。 */
  --shelf-inset: 19px;
  --shelf-height: calc((100cqw - 2 * var(--shelf-inset)) * 4 / 3);
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 180px), 1fr));
}

/* 每个书位铺一段等高玻璃，末项延至滚动容器边缘，空位也有承托。 */
.shelf-grid > :deep(.shelf-item) {
  position: relative;
  min-width: 0;
  container-type: inline-size;
}

.shelf-grid > :deep(.shelf-item::before) {
  content: '';
  position: absolute;
  bottom: calc(var(--caption-space) - 8px);
  inset-inline: 0;
  height: 12px;
  border-block: 1px solid color-mix(in srgb, var(--border), transparent 30%);
  background: var(--shelf-glass, linear-gradient(#ffffff45, #ffffffb0 42%, #ffffffde 48%, #a3abb84d 58%, #78839340 90%, #fff9));
  box-sizing: border-box;
  pointer-events: none;
}

.shelf-grid > :deep(.shelf-item:last-child::before) { right: -100vw; }

.shelf-grid > :deep(.shelf-item::after) {
  content: '';
  position: absolute;
  inset: auto 0 calc(var(--caption-space) - 29px);
  height: 21px;
  background: linear-gradient(light-dark(#14253d24, #0009), transparent);
  pointer-events: none;
}
.shelf-grid > :deep(.shelf-item:last-child::after) { right: -100vw; }

.cover-progress {
  padding: 8px 40px;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--surface);
  border-top: 1px solid var(--border);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.empty-inline {
  grid-column: 1 / -1;
  margin: 0;
  padding: 48px 0;
  text-align: center;
  font-size: 14px;
  color: var(--text-muted);
}

.toast {
  position: fixed;
  top: 20px;
  right: 20px;
  z-index: 200;
  padding: 10px 18px;
  border-radius: var(--radius);
  background: var(--toast-bg);
  color: var(--toast-text);
  font-size: 13px;
  box-shadow: var(--shadow-md);
}

.toast-fade-enter-active,
.toast-fade-leave-active {
  transition: opacity 0.25s ease;
}

.toast-fade-enter-from,
.toast-fade-leave-to {
  opacity: 0;
}
</style>
