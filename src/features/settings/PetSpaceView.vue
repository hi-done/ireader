<template>
  <div class="pets">
    <header class="page-head">
      <button class="ghost" @click="router.push('/settings')">{{ t('common.back') }}</button>
      <h1>{{ t('settings.pets.title') }}</h1>
    </header>
    <main>
      <button class="panel summon" role="switch" :aria-checked="store.settings.petVisible"
        :disabled="busy" @click="save({ petVisible: !store.settings.petVisible })">
        <span>{{ t('settings.pets.summon') }}<small>{{ t('settings.pets.description') }}</small></span>
        <span class="track" aria-hidden="true"></span>
      </button>
      <h2>{{ t('settings.pets.choose') }}</h2>
      <div class="cards">
        <article v-for="id in PET_IDS" :key="id" class="panel card" :class="{ selected: current === id }">
          <button class="details" aria-haspopup="dialog" @click="openPreview(id)">
            <svg viewBox="0 0 627 627" aria-hidden="true">
              <image :href="portrait" width="1254" height="1254" />
            </svg>
            <span :title="nameOf(id)">{{ nameOf(id) }}</span>
          </button>
          <button class="select" :disabled="busy || current === id" @click="save({ activePet: id })">
            {{ current === id ? t('settings.pets.current') : t('settings.pets.switch') }}
          </button>
        </article>
      </div>
      <p v-if="error && !preview" role="alert">{{ error }}</p>
    </main>

    <dialog ref="dialog" @click.self="dialog?.close()" :aria-label="preview ? nameOf(preview) : undefined"
      @keydown.esc.stop="!$event.isComposing && dialog?.close()" @close="preview = null">
      <div v-if="preview" class="glass">
        <div v-if="!editing" class="title-row">
          <h2 id="pet-title">
            {{ nameOf(preview) }}
            <button ref="editButton" class="edit" :aria-label="t('settings.pets.rename')"
              :title="t('settings.pets.rename')" @click="startEditing(preview)">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M15 5l4 4M4 16l-1 5 5-1L21 7a2.83 2.83 0 0 0-4-4Z" />
              </svg>
            </button>
          </h2>
        </div>
        <form v-else @submit.prevent="rename(preview)" @keydown.esc.stop.prevent="!$event.isComposing && finishEditing()">
          <input ref="nameInput" v-model="draft" :aria-label="t('settings.pets.name')" maxlength="24" :disabled="busy" />
          <button class="primary" :disabled="busy || !draft.trim() || draft.trim() === nameOf(preview)">
            {{ t('settings.pets.save') }}
          </button>
          <button type="button" class="ghost" :disabled="busy" @click="finishEditing">{{ t('common.cancel') }}</button>
        </form>
        <div class="stage-wrap">
          <HeroCat preview />
        </div>
        <p v-if="error" role="alert">{{ error }}</p>
      </div>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useRouter } from 'vue-router'
import { PET_IDS, type PetId, type Settings } from '../../../shared/types'
import { t } from '../../shared/i18n/index'
import { localizeError } from '../../shared/i18n/errors'
import portrait from '../library/assets/kitten-tap.png'
import HeroCat from '../library/components/HeroCat.vue'
import { useSettingsStore } from './stores/settings'

const router = useRouter()
const store = useSettingsStore()
const current = computed(() => store.settings.activePet)
const dialog = ref<HTMLDialogElement | null>(null)
const preview = ref<PetId | null>(null)
const editing = ref(false)
const editButton = ref<HTMLButtonElement | null>(null)
const nameInput = ref<HTMLInputElement | null>(null)
const draft = ref('')
const busy = ref(false)
const error = ref('')

function nameOf(id: PetId) {
  return store.settings.petNames[id] || t(`settings.pets.${id}`)
}

async function openPreview(id: PetId) {
  error.value = ''
  preview.value = id
  editing.value = false
  await nextTick()
  dialog.value?.showModal()
}

async function save(change: Partial<Settings>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await store.patch(change)
  } catch (e) {
    error.value = localizeError(e)
  } finally {
    busy.value = false
  }
}

async function startEditing(id: PetId) {
  draft.value = nameOf(id)
  editing.value = true
  await nextTick()
  nameInput.value?.focus()
  nameInput.value?.select()
}

async function finishEditing() {
  if (busy.value) return
  editing.value = false
  error.value = ''
  await nextTick()
  editButton.value?.focus()
}

async function rename(id: PetId) {
  draft.value = draft.value.trim()
  if (draft.value && draft.value !== nameOf(id)) {
    await save({ petNames: { ...store.settings.petNames, [id]: draft.value } })
    if (!error.value) await finishEditing()
  }
}
</script>

<style scoped>
.pets {
  height: 100vh;
  overflow-y: auto;
  background: var(--page-veil), url('/bg001.jpg') center / cover no-repeat, var(--bg);
}
main { max-width: 640px; padding: 20px 40px 48px; }
.panel {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  margin-bottom: 12px;
}
.summon, form { display: flex; align-items: center; gap: 14px; }
.summon { width: 100%; text-align: left; justify-content: space-between; padding: 18px 20px; font-size: 15px; }
small { display: block; margin-top: 5px; color: var(--text-muted); }
.track { flex: none; width: 42px; padding: 3px; border-radius: 20px; background: var(--text-muted); box-sizing: border-box; }
.track::before { content: ''; display: block; width: 18px; height: 18px; background: white; border-radius: 50%; }
[aria-checked="true"] .track { background: var(--brand); }
[aria-checked="true"] .track::before { transform: translateX(18px); }
h2 { margin: 28px 0 10px; font-size: 14px; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(192px, 100%), 1fr)); gap: 16px; }
.card { position: relative; aspect-ratio: 1; min-width: 0; border-radius: 18px; }
.selected { border-color: var(--brand); }
button.details {
  position: absolute;
  inset: 0;
  width: 100%;
  padding: 0;
  border: none;
  border-radius: inherit;
  background: radial-gradient(ellipse at 50% 38%, var(--brand-soft), transparent 72%);
}
button.details:hover:not(:disabled) { background-color: var(--surface-2); transform: none; }
.details svg { position: absolute; width: 70%; top: 3%; left: 15%; overflow: hidden; }
.details span {
  position: absolute;
  bottom: 15px;
  left: 16px;
  right: 88px;
  line-height: 30px;
  font-size: 15px;
  font-weight: 600;
  text-align: left;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.select { position: absolute; bottom: 14px; right: 14px; padding: 6px 10px; border-radius: 16px; }
.selected .select { color: var(--brand); background: var(--brand-soft); border-color: transparent; opacity: 1; }
dialog {
  width: min(440px, 90vw);
  padding: 0;
  border: 1px solid rgb(255 255 255 / 48%);
  border-radius: 26px;
  color: var(--text);
  background: color-mix(in srgb, var(--surface) 66%, transparent);
  backdrop-filter: blur(24px) saturate(155%);
  box-shadow: inset 0 1px 1px rgb(255 255 255 / 40%), 0 24px 80px rgb(12 18 52 / 28%);
}
dialog::backdrop { background: rgb(16 24 48 / 30%); }
.glass {
  padding: 24px;
  background: linear-gradient(135deg, rgb(255 255 255 / 16%), transparent 48%, rgb(147 160 255 / 18%));
}
.title-row { display: grid; justify-items: center; align-items: center; min-height: 36px; padding-inline: 32px; }
.edit { position: absolute; left: calc(100% + 2px); top: -10px; display: grid; padding: 5px; border: 0; background: transparent; color: var(--text-muted); }
.edit:hover:not(:disabled) { color: var(--brand); background: var(--brand-soft); }
#pet-title { position: relative; min-width: 0; margin: 0; text-align: center; font-size: 16px; overflow-wrap: anywhere; }
.stage-wrap { padding: 8px 0 48px; container-type: inline-size; }
.stage-wrap :deep(.stage) { width: 83%; }
.stage-wrap :deep(.home) { width: 66cqw; max-width: none; }
.stage-wrap :deep(.actions) { opacity: 1; pointer-events: auto; right: 50%; translate: 50% 0; gap: 10px; }
.stage-wrap :deep(.actions button) { width: 34px; height: 34px; }
form { min-height: 36px; gap: 6px; }
form button { padding-inline: 10px; white-space: nowrap; }
input { min-width: 0; flex: 1; }
[role="alert"] { color: var(--danger); }
</style>
