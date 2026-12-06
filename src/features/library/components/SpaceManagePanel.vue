<template>
  <section class="space-manage">
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <section class="space-column" aria-labelledby="space-settings-heading">
      <div class="section-head">
        <h2 id="space-settings-heading">{{ t('space.settings') }}</h2>
        <button type="button" class="primary" :disabled="busy" @click="editing = 'new'">
          {{ t('space.add') }}
        </button>
      </div>
      <ul class="space-list">
        <li class="row">{{ t('space.all') }}</li>
        <li v-for="space in library.spaces" :key="space.id" class="row">
          <span class="name">{{ space.title }}</span>
          <div class="space-actions" @focusout="onActionsFocusOut" @keydown.esc.stop="closeActions($event)">
            <button
              type="button" class="space-more" :disabled="busy" :aria-label="t('space.more', { title: space.title })"
              :aria-expanded="openActionsId === space.id" :aria-controls="openActionsId === space.id ? 'space-actions-' + space.id : undefined"
              @click="openActionsId = openActionsId === space.id ? null : space.id"
            >
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 3.5 14 5l2.5-.3 1 2.3 2.3 1-.3 2.5 1.5 2-1.5 2 .3 2.5-2.3 1-1 2.3-2.5-.3-2 1.5-2-1.5-2.5.3-1-2.3-2.3-1 .3-2.5-1.5-2 1.5-2-.3-2.5 2.3-1 1-2.3L10 5z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" />
                <circle cx="12" cy="12" r="2.6" stroke="currentColor" stroke-width="1.45" />
              </svg>
            </button>
            <div v-if="openActionsId === space.id" :id="'space-actions-' + space.id" class="space-actions-popup">
              <button type="button" @click="openActionsId = null; editing = space">{{ t('space.rename') }}</button>
              <button type="button" class="danger-text" @click="openActionsId = null; removing = space">{{ t('space.remove') }}</button>
            </div>
          </div>
        </li>
      </ul>
    </section>

    <section class="space-column" aria-labelledby="space-assignment-heading">
      <div class="section-head">
        <h2 id="space-assignment-heading">{{ t('space.assignment') }}</h2>
      </div>
      <p v-if="!items.length">{{ t('space.emptyLibrary') }}</p>
      <template v-else>
        <div class="assignment-toolbar">
          <input v-model="keyword" type="search" :placeholder="t('space.search')" :aria-label="t('space.search')" />
          <label class="select-current">
            <input type="checkbox" :checked="allVisibleSelected" :indeterminate="someVisibleSelected" :disabled="busy || !visibleItems.length" @change="toggleVisible" />
            {{ t('manage.selectAll') }}
          </label>
        </div>
        <p v-if="!visibleItems.length">{{ t('manage.empty.noMatch') }}</p>
        <ul v-else class="space-list assignment-list">
          <li v-for="item in visibleItems" :key="item.key">
            <label class="row assignment-row">
              <input type="checkbox" :checked="selected.has(item.key)" :disabled="busy" @change="toggleItem(item.key)" />
              <span class="kind">{{ t(item.target === 'collection' ? 'space.collection' : 'space.file') }}</span>
              <span class="name" :title="item.title">{{ item.title }}</span>
              <span class="space-location">{{ spaceTitles.get(item.spaceId) ?? t('space.onlyAll') }}</span>
            </label>
          </li>
        </ul>
        <div v-if="selectedItems.length" class="selection-bar assignment-selection-bar">
          <span class="selection-count" aria-live="polite">{{ t('space.selected', { count: selectedItems.length }) }}
            <em v-if="hiddenSelectedCount">{{ t('space.hiddenSelected', { count: hiddenSelectedCount }) }}</em>
          </span>
          <div class="selection-actions assignment-selection-actions">
            <button type="button" :disabled="busy" @click="selected = new Set()">{{ t('manage.clearSelection') }}</button>
            <SelectMenu
              v-model="destination"
              :options="options"
              :label="t('space.destination')"
              :disabled="busy"
            />
            <button type="button" class="primary" :disabled="busy || destination === 'choose'" @click="assignSelected">
              {{ t(destination === 'all' ? 'space.clearAssignment' : 'space.moveSelected') }}
            </button>
          </div>
        </div>
        <p v-if="assignmentStatus" class="kind" role="status">{{ assignmentStatus }}</p>
      </template>
    </section>

    <Teleport to="body">
      <TextPromptDialog
        v-if="editing"
        :title="t(editing === 'new' ? 'space.add' : 'space.rename')"
        :initial-value="editing === 'new' ? '' : editing.title"
        @cancel="editing = null"
        @confirm="save"
      />
      <div v-if="removing" class="confirm-mask" @click.self="removing = null" @keydown.esc="removing = null">
        <div class="confirm-card" role="dialog" aria-modal="true" aria-labelledby="remove-space-title">
          <h2 id="remove-space-title">{{ t('space.remove') }}</h2>
          <p>{{ t('space.removePrompt', { title: removing.title }) }}</p>
          <div class="confirm-actions">
            <button v-focus type="button" @click="removing = null">{{ t('common.cancel') }}</button>
            <button type="button" @click="remove">{{ t('common.confirm') }}</button>
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Space } from '../../../../shared/types'
import { t } from '../../../shared/i18n/index'
import { localizeError } from '../../../shared/i18n/errors'
import { IpcError } from '../../../shared/ipc/ipc'
import SelectMenu from '../../../shared/ui/SelectMenu.vue'
import type { SelectOption } from '../../../shared/ui/selectMenu'
import { useLibraryStore } from '../stores/library'
import TextPromptDialog from './TextPromptDialog.vue'

const library = useLibraryStore()
const busy = ref(false)
const error = ref('')
const openActionsId = ref<number | null>(null)
const editing = ref<Space | 'new' | null>(null)
const removing = ref<Space | null>(null)
const vFocus = { mounted: (element: HTMLButtonElement) => element.focus() }
const keyword = ref('')
const selected = ref(new Set<string>())
const destination = ref<number | 'choose' | 'all'>('choose')
const assignmentStatus = ref('')

const items = computed(() => [
  ...library.collections.map((item) => ({ ...item, target: 'collection' as const, key: 'collection-' + item.id })),
  ...library.books.filter((item) => item.collectionId === null).map((item) => ({ ...item, target: 'book' as const, key: 'book-' + item.id })),
])

const visibleItems = computed(() => {
  const words = keyword.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return items.value.filter((item) => words.every((word) => item.title.toLowerCase().includes(word)))
})
const selectedItems = computed(() => items.value.filter((item) => selected.value.has(item.key)))
const visibleSelectedCount = computed(() => visibleItems.value.filter((item) => selected.value.has(item.key)).length)
const hiddenSelectedCount = computed(() => selectedItems.value.length - visibleSelectedCount.value)
const allVisibleSelected = computed(() => visibleItems.value.length > 0 && visibleSelectedCount.value === visibleItems.value.length)
const someVisibleSelected = computed(() => visibleSelectedCount.value > 0 && !allVisibleSelected.value)

const spaceTitles = computed(() => new Map<number | null, string>(library.spaces.map((space) => [space.id, space.title])))
const options = computed<SelectOption<number | 'choose' | 'all'>[]>(() => [
  { value: 'choose', label: t('space.destination') },
  { value: 'all', label: t('space.onlyAll') },
  ...library.spaces.map((space) => ({ value: space.id, label: space.title })),
])

watch(spaceTitles, (titles) => {
  if (typeof destination.value === 'number' && !titles.has(destination.value)) destination.value = 'choose'
})

function toggleItem(key: string) {
  assignmentStatus.value = ''
  if (selected.value.has(key)) selected.value.delete(key)
  else selected.value.add(key)
}

function toggleVisible() {
  assignmentStatus.value = ''
  const clear = allVisibleSelected.value
  for (const item of visibleItems.value) {
    if (clear) selected.value.delete(item.key)
    else selected.value.add(item.key)
  }
}

function onActionsFocusOut(event: FocusEvent) {
  const group = event.currentTarget as HTMLElement
  if (!group.contains(event.relatedTarget as Node | null)) openActionsId.value = null
}

function closeActions(event: KeyboardEvent) {
  openActionsId.value = null
  const group = event.currentTarget as HTMLElement
  group.querySelector('button')?.focus()
}

async function run(operation: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await operation()
  } catch (cause) {
    error.value = cause instanceof IpcError ? localizeError(cause) : t('error.UNKNOWN')
  } finally {
    busy.value = false
  }
}

function save(title: string) {
  const target = editing.value
  editing.value = null
  if (target === 'new') void run(() => library.createSpace(title))
  else if (target) void run(() => library.renameSpace(target.id, title))
}

function remove() {
  const target = removing.value
  removing.value = null
  if (target) void run(() => library.removeSpace(target.id))
}

function assignSelected() {
  const targetSpace = destination.value
  const targets = selectedItems.value.map(({ target, id }) => ({ target, id }))
  if (targetSpace === 'choose' || !targets.length) return
  void run(async () => {
    assignmentStatus.value = ''
    await library.assignSpaces({ targets, spaceId: targetSpace === 'all' ? null : targetSpace })
    selected.value = new Set()
    assignmentStatus.value = t('space.assignmentDone', { count: targets.length })
  })
}
</script>

<style scoped>
.space-manage {
  display: grid;
  grid-template-columns: minmax(200px, 1fr) minmax(0, 2.2fr);
  align-items: start;
  column-gap: 24px;
  row-gap: 12px;
  animation: space-enter 180ms ease-out;
}
.space-column { min-width: 0; }
.space-manage > .error { grid-column: 1 / -1; margin: 0; }
@media (max-width: 720px) {
  .space-manage { grid-template-columns: minmax(0, 1fr); }
}
.section-head, .row, .confirm-actions { display: flex; align-items: center; gap: 8px; }
.section-head { justify-content: space-between; flex-wrap: wrap; min-height: 36px; margin-bottom: 8px; }
.space-manage h2 { margin: 0; font-size: 1.1rem; }
.space-list { padding: 0; list-style: none; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
.space-list:empty { display: none; }
.row { flex-wrap: wrap; padding: 10px 14px; }
.row + .row { border-top: 1px solid var(--border); }
.name { flex: 1 1 10ch; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kind { font-size: .8rem; color: var(--text-muted); }
.error { color: var(--danger); }
.space-actions { position: relative; flex: none; }
.space-more { display: grid; place-items: center; min-width: 34px; min-height: 32px; padding: 0 8px; font-weight: 700; }
.space-more svg { width: 17px; height: 17px; }
@media (hover: hover) {
  .space-more {
    opacity: 0;
    pointer-events: none;
    transition: opacity 160ms ease;
  }
  .row:hover .space-more,
  .space-actions:focus-within .space-more,
  .space-more[aria-expanded='true'] {
    opacity: 1;
    pointer-events: auto;
  }
}
.assignment-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.assignment-selection-bar, .assignment-selection-actions { flex-wrap: wrap; }
.assignment-selection-bar { z-index: 1; }
.assignment-toolbar input[type='search'] {
  flex: 1 1 180px; min-width: 0; padding: 8px 10px;
  border: 1px solid var(--border); border-radius: 9px; background: var(--surface); color: var(--text);
}
.select-current { display: inline-flex; align-items: center; gap: 6px; }
.assignment-list li + li { border-top: 1px solid var(--border); }
.assignment-row { cursor: pointer; }
.assignment-row:hover, .assignment-row:has(input:checked) { background: var(--brand-soft); }
.assignment-row input, .select-current input { accent-color: var(--brand); }
.space-location { max-width: 35%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); }
.space-actions-popup {
  position: absolute; inset-block-start: calc(100% + 6px); inset-inline-end: 0;
  z-index: 2; display: grid; gap: 2px; min-width: max-content; padding: 4px;
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow-md);
}
.space-actions-popup button { text-align: start; border-color: transparent; }
.space-actions-popup .danger-text { color: var(--danger); }
.space-actions-popup .danger-text:hover { color: var(--danger-hover); }
.confirm-mask {
  position: fixed; inset: 0; z-index: 1000; display: grid; place-items: center;
  padding: 16px; background: rgb(0 0 0 / 40%);
}
.confirm-card {
  max-width: 420px; padding: 20px; border-radius: 14px;
  background: var(--surface); color: var(--text);
  border: 1px solid var(--border);
}
.confirm-card h2 { margin-top: 0; font-size: 1.2rem; }
.confirm-actions { justify-content: flex-end; }
@keyframes space-enter { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .space-manage { animation: none; }
  .space-more { transition: none; }
}
</style>
