<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch, nextTick } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { ipc } from '../../shared/ipc/ipc'
import { localizeError } from '../../shared/i18n/errors'
import { t } from '../../shared/i18n'
import { useSettingsStore } from '../settings/stores/settings'
import { useJournalStore } from './stores/journal'
import type {
  JournalRecord,
  JournalSession,
  JournalMemory,
  JournalTarget,
  JournalPreview,
  JournalQuestion,
} from '../../../shared/types'

const api = ipc.journal,
  store = useJournalStore(),
  settings = useSettingsStore()
const providers = computed(() => settings.settings.ai.providers)
const provider = ref(settings.settings.ai.activeProviderId ?? providers.value[0]?.id)
const tabs = ['title', 'chat', 'memory'] as const
const tab = ref<(typeof tabs)[number]>('title')
const entries = ref<JournalRecord[]>([]),
  sessions = ref<JournalSession[]>([]),
  thread = ref<JournalRecord[]>([])
const notes = ref<JournalMemory[]>([]),
  sessionNotes = ref<JournalMemory[]>([])
const search = ref(''),
  date = ref(''),
  page = ref(0),
  session = ref(0),
  threadOffset = ref(0)
const question = ref(''),
  error = ref(''),
  busy = ref(false),
  panel = ref<HTMLElement>()
const preview = ref<JournalPreview>(),
  source = ref<JournalRecord>(),
  editing = ref<JournalMemory>()
const modal = ref<HTMLDialogElement>(),
  picker = ref(false),
  picks = ref<number[]>([]),
  options = ref<JournalRecord[]>([]),
  keyword = ref('')
const optionPage = ref(0)
let plan: JournalQuestion,
  seq = 0,
  turnSeq = 0,
  pickSeq = 0
async function run(fn: () => Promise<void>) {
  error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = localizeError(e)
  }
}
async function refresh() {
  const n = ++seq
  const f = { offset: page.value * 50 }
  if (tab.value === 'title') {
    const rows = await api.listEntries({ ...f, search: search.value, day: date.value })
    if (n === seq) entries.value = rows
  } else if (tab.value === 'chat') {
    const rows = await api.listSessions(f)
    if (n === seq) sessions.value = rows
  } else {
    const rows = await api.listMemories(f)
    if (n === seq) notes.value = rows
  }
}
const count = computed(() =>
  tab.value === 'title'
    ? entries.value.length
    : tab.value === 'chat'
      ? sessions.value.length
      : notes.value.length
)
async function loadThread(id: number, offset = 0) {
  session.value = id
  const n = ++turnSeq
  if (!id) {
    threadOffset.value = 0
    thread.value = []
    sessionNotes.value = []
    return
  }
  const [messages, summary] = await Promise.all([
    api.getThread({ sessionId: id, offset }),
    api.listMemories({ sessionId: id }),
  ])
  if (n !== turnSeq) return
  threadOffset.value = offset
  thread.value = messages
  sessionNotes.value = summary.reverse()
  await nextTick()
  if (panel.value) panel.value.scrollTop = offset ? 0 : panel.value.scrollHeight
}
async function leaveDraft() {
  if (await store.flush()) return true
  if (!window.confirm(t('journal.discard'))) return false
  store.open()
  return true
}
function switchTab(next: (typeof tabs)[number]) {
  void run(async () => {
    if (busy.value || !(await leaveDraft())) return
    tab.value = next
    page.value = 0
    await refresh()
    if (next === 'chat') await loadThread(session.value || sessions.value[0]?.id || 0)
  })
}
function openEntry(id?: number) {
  void run(async () => {
    if (await leaveDraft()) store.open(id ? await api.getRecord(id) : undefined)
  })
}
function startChat(entry = false, id = 0) {
  if (busy.value) return
  void run(async () => {
    if (!(await leaveDraft())) return
    if (entry && !store.draft.id) return
    picks.value = entry ? [store.draft.id!] : []
    question.value = ''
    tab.value = 'chat'
    page.value = 0
    await loadThread(id)
    await refresh()
  })
}
function show() {
  if (!modal.value?.open) modal.value?.showModal()
}
function close() {
  if (preview.value) void api.cancel(preview.value.previewId)
  preview.value = undefined
  editing.value = undefined
  source.value = undefined
  picker.value = false
  modal.value?.close()
}
function showSource(id: number) {
  if (busy.value) return
  void run(async () => {
    source.value = await api.getRecord(id)
    show()
  })
}
async function updateOptions() {
  const n = ++pickSeq
  const result = await api.listEntries({
    search: keyword.value,
    sourcesOnly: true,
    offset: optionPage.value * 50,
  })
  if (n === pickSeq) options.value = result.filter((r) => r.allowed)
}
function selectSources() {
  void run(async () => {
    keyword.value = ''
    optionPage.value = 0
    await updateOptions()
    picker.value = true
    show()
  })
}
async function prepare() {
  preview.value = await api.prepare(plan)
  show()
}
function ask(turn?: JournalRecord) {
  if (busy.value || !provider.value) return
  void run(async () => {
    busy.value = true
    try {
      if (!session.value) {
        session.value = (await api.createSession()).id
        await refresh()
      }
      plan = {
        sessionId: session.value,
        providerId: provider.value!,
        text: turn?.body ?? question.value.trim(),
        selectedIds: [...picks.value],
        excludedIds: [],
        mode: turn ? (turn.state === 'interrupted' ? 'retry' : 'summarize') : 'ask',
        turnId: turn?.id,
      }
      await prepare()
    } finally {
      busy.value = false
    }
  })
}
function exclude(ids: number[]) {
  void run(async () => {
    busy.value = true
    try {
      plan.narrowFrom = preview.value?.previewId
      plan.excludedIds.push(...ids)
      plan.selectedIds = plan.selectedIds.filter((n) => !ids.includes(n))
      await prepare()
    } catch (e) {
      close()
      throw e
    } finally {
      busy.value = false
    }
  })
}
async function send() {
  const token = preview.value?.previewId
  if (!token || busy.value) return
  busy.value = true
  modal.value?.close()
  await run(async () => {
    try {
      await api.confirm(token)
      if (plan.mode === 'ask') question.value = ''
      picks.value = []
    } finally {
      preview.value = undefined
      busy.value = false
      await refresh()
      await loadThread(session.value)
    }
  })
}
function remove(target: JournalTarget) {
  void run(async () => {
    if (!(await store.flush())) return
    if (target.kind === 'entry') target.rev = store.draft.rev
    const impact = await api.impact(target)
    const warning = target.kind === 'memory' ? t('journal.forgetInfo') + impact.sources.join(', ') + '\n' : ''
    if (!window.confirm(warning + t('journal.impact', { m: impact.memories, a: impact.answers }))) return
    await api.remove({ ...target, token: impact.token })
    if (target.kind === 'entry') store.open()
    if (target.kind === 'session') await loadThread(0)
    picks.value = []
    if (store.draft.id) store.open(await api.getRecord(store.draft.id))
    await refresh()
  })
}
function toggle(r?: JournalRecord) {
  void run(async () => {
    if (!(await store.flush())) return
    const current = r ?? (await api.getRecord(store.draft.id!))
    if (current.allowed && !window.confirm(t('journal.exclude'))) return
    await api.setAllowed({ id: current.id, rev: current.rev, allowed: !current.allowed })
    if (store.draft.id === current.id) store.open(await api.getRecord(current.id))
    picks.value = picks.value.filter((id) => id !== current.id)
    close()
    await refresh()
    await loadThread(session.value)
  })
}
function editNote(m: JournalMemory) {
  editing.value = { ...m }
  show()
}
function correct() {
  const m = editing.value
  if (!m) return
  void run(async () => {
    if (!window.confirm(t('journal.correctInfo'))) return
    await api.editMemory({ id: m.id, rev: m.rev, body: m.body })
    close()
    await refresh()
  })
}
function beforeUnload(e: BeforeUnloadEvent) {
  if (store.dirty) {
    e.preventDefault()
    e.returnValue = false
    void leaveDraft().then((ok) => {
      if (ok) window.close()
    })
  }
}
onBeforeRouteLeave(async () => {
  if (!(await leaveDraft())) return false
  close()
  return true
})
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload)
  void run(async () => {
    await refresh()
    if (entries.value.length && !store.dirty && !store.draft.id) {
      const entry = await api.getRecord(entries.value[0].id)
      if (!store.dirty && !store.draft.id) store.open(entry)
    }
  })
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', beforeUnload)
  close()
})
watch([search, date], () => {
  page.value = 0
  void run(refresh)
})
watch([page, () => store.saved], () => void run(refresh))
watch(keyword, () => {
  optionPage.value = 0
  void run(updateOptions)
})
watch(optionPage, () => void run(updateOptions))
</script>

<template>
  <div class="journal">
    <header class="page-head">
      <RouterLink to="/">‹ {{ t('journal.back') }}</RouterLink>
      <nav>
        <button
          v-for="key in tabs"
          :key="key"
          :class="{ active: tab === key }"
          :disabled="busy"
          @click="switchTab(key)"
        >
          {{ t(`journal.${key}`) }}
        </button>
      </nav>
      <button v-if="tab === 'title'" class="main" @click="openEntry()">＋ {{ t('journal.new') }}</button>
      <button v-else class="main" :disabled="busy" @click="startChat()">＋ {{ t('journal.newChat') }}</button>
    </header>
    <div v-if="error || store.error" role="alert">
      {{ error || store.error }}
      <button v-if="store.error" @click="store.copy">{{ t('journal.copy') }}</button>
    </div>
    <div class="workspace" :class="{ wide: tab === 'memory' }">
      <aside v-if="tab !== 'memory'">
        <template v-if="tab === 'title'">
          <input type="search" v-model="search" maxlength="200" :placeholder="t('journal.search')" />
          <input type="date" v-model="date" />
          <button
            v-for="r in entries"
            :key="r.id"
            class="row"
            :class="{ active: r.id === store.draft.id }"
            @click="openEntry(r.id)"
          >
            <small>{{ r.day }}</small
            ><b>{{ r.title || r.body.split('\n')[0] }}</b
            ><small>{{ r.title ? r.body : r.body.split('\n').slice(1).join(' ') }}</small>
          </button>
        </template>
        <template v-else>
          <button
            v-for="s in sessions"
            :key="s.id"
            class="row"
            :disabled="busy"
            :class="{ active: s.id === session }"
            @click="startChat(false, s.id)"
          >
            {{ s.title || t('journal.newChat') }}
          </button>
        </template>
        <p v-if="!count">
          {{ tab === 'title' && !date && !search ? t('journal.empty') : t('journal.none') }}
        </p>
      </aside>
      <main v-if="tab === 'title'" class="editor">
        <div class="tools">
          <input type="date" v-model="store.draft.day" @input="store.changed" />
          <small>{{ store.dirty ? t('journal.dirty') : store.draft.id ? t('journal.saved') : '' }}</small>
          <button :disabled="!store.dirty" @click="store.flush">{{ t('journal.save') }}</button>
          <button v-if="store.draft.id" class="danger" @click="remove({ kind: 'entry', id: store.draft.id })">
            {{ t('journal.delete') }}
          </button>
        </div>
        <input
          class="headline"
          :placeholder="t('journal.headline')"
          maxlength="120"
          v-model="store.draft.title"
          @input="store.changed"
        />
        <textarea
          class="paper"
          :placeholder="t('journal.write')"
          maxlength="100000"
          v-model="store.draft.body"
          @input="store.changed"
          @keydown.ctrl.s.prevent="store.flush"
        ></textarea>
        <div class="tools">
          <label v-if="store.draft.id"
            ><input type="checkbox" :checked="store.allowed" @click.prevent="toggle()" />
            {{ t('journal.allow') }}</label
          >
          <small>{{ store.draft.body.length }} / 100000</small>
          <button
            class="main"
            :disabled="!store.allowed || !store.draft.body.trim()"
            @click="startChat(true)"
          >
            {{ t('journal.ask') }} ↗
          </button>
        </div>
        <small>{{ t('journal.private') }} {{ t('journal.edited') }}</small>
      </main>
      <main v-else-if="tab === 'chat'">
        <div class="tools">
          <select v-if="providers.length" v-model="provider" :disabled="busy">
            <option v-for="p in providers" :key="p.id" :value="p.id">{{ p.name || p.model }}</option>
          </select>
          <RouterLink to="/ai-config">{{ t('journal.config') }}</RouterLink>
          <button
            v-if="session"
            class="danger"
            :disabled="busy"
            @click="remove({ kind: 'session', id: session })"
          >
            {{ t('journal.delete') }}
          </button>
        </div>
        <details v-if="sessionNotes.length">
          <summary>{{ t('journal.sessionNotes') }}</summary>
          <p v-for="m in sessionNotes" :key="m.id">{{ m.body }}</p>
        </details>
        <div ref="panel" class="thread">
          <button v-if="thread.length === 50" @click="loadThread(session, threadOffset + 50)">
            {{ t('journal.prev') }}
          </button>
          <div v-if="!thread.length && !threadOffset" class="empty">
            <h2>{{ t('journal.emptyChat') }}</h2>
            {{ t('journal.tip') }}
          </div>
          <article v-for="r in thread" :key="r.id" :class="r.kind">
            <small>{{ r.kind === 'user' ? t('journal.user') : t('journal.assistant') }} · {{ r.day }}</small>
            <p>{{ r.state === 'invalid' ? t('journal.invalid') : r.body }}</p>
            <small v-if="r.state === 'unverified'">{{ t('journal.unverified') }}</small>
            <button v-for="id in r.sources" :key="id" @click="showSource(id)">
              {{ t('journal.source') }} #{{ id }}
            </button>
            <template v-if="r.kind === 'user'">
              <button @click="showSource(r.id)">{{ t('journal.source') }} #{{ r.id }}</button>
              <button
                v-if="r.allowed && ['unverified', 'interrupted'].includes(r.state)"
                :disabled="busy || !provider"
                @click="ask(r)"
              >
                {{ r.state === 'interrupted' ? t('journal.retry') : t('journal.summarize') }}
              </button>
            </template>
          </article>
          <button v-if="threadOffset" @click="loadThread(session, threadOffset - 50)">
            {{ t('journal.next') }}
          </button>
        </div>
        <textarea
          v-model="question"
          maxlength="2000"
          rows="3"
          :disabled="busy"
          :placeholder="t('journal.question')"
          @keydown.ctrl.enter.prevent="ask()"
        ></textarea>
        <div class="tools">
          <button :disabled="busy" @click="selectSources">
            {{ t('journal.pick') }} · {{ picks.length }}
          </button>
          <template v-if="busy"
            >{{ t('journal.waiting')
            }}<button v-if="preview" @click="api.cancel(preview.previewId)">
              {{ t('journal.stop') }}
            </button></template
          >
          <button v-else class="main" :disabled="!provider || !question.trim()" @click="ask()">
            {{ t('journal.preview') }} →
          </button>
        </div>
      </main>
      <main v-else class="memories">
        <div v-if="!notes.length" class="empty">{{ t('journal.emptyMemory') }}</div>
        <article v-for="m in notes" :key="m.id">
          <small
            >{{ m.day }} · {{ m.kind === 'open' ? t('journal.open') : t('journal.summary') }} ·
            {{ m.status === 'confirmed' ? t('journal.confirmed') : t('journal.draft') }}</small
          >
          <p>{{ m.body }}</p>
          <button v-for="id in m.sources" :key="id" @click="showSource(id)">
            {{ t('journal.source') }} #{{ id }}
          </button>
          <div class="tools">
            <button @click="startChat(false, m.sessionId)">{{ t('journal.chat') }}</button>
            <button @click="editNote(m)">
              {{ t('journal.correct') }}
            </button>
            <button class="danger" @click="remove({ kind: 'memory', id: m.id, rev: m.rev })">
              {{ t('journal.forget') }}
            </button>
          </div>
        </article>
      </main>
      <div class="paging" v-if="page || count === 50">
        <button :disabled="!page" @click="page--">‹ {{ t('journal.prev') }}</button>
        <button :disabled="count < 50" @click="page++">{{ t('journal.next') }} ›</button>
      </div>
    </div>
    <dialog ref="modal" @cancel.prevent="close">
      <div role="alert" v-if="error">{{ error }}</div>
      <template v-if="preview">
        <h2>{{ t('journal.preview') }}</h2>
        <b>{{ preview.model }} · {{ preview.protocol }}</b>
        <p>{{ preview.endpoint }}</p>
        <small>{{ t('journal.remote') }}</small>
        <article v-for="s in preview.snippets" :key="s.ref">
          <small>{{ s.ref }} · #{{ s.sourceIds.join(', #') }}</small>
          <p>{{ s.text }}</p>
          <button :disabled="busy" @click="exclude(s.sourceIds)">{{ t('journal.remove') }}</button>
        </article>
        <p v-if="!preview.snippets.length">{{ t('journal.none') }}</p>
        <p>{{ plan.text }}</p>
        <details>
          <summary>{{ t('journal.payload') }}</summary>
          <p>{{ preview.prompt }}</p>
        </details>
        <footer>
          <button autofocus @click="close">{{ t('journal.cancel') }}</button>
          <button :disabled="busy" class="main" @click="send">{{ t('journal.send') }}</button>
        </footer>
      </template>
      <template v-else-if="source">
        <small>#{{ source.id }} · {{ source.day }}</small>
        <h2>{{ source.title }}</h2>
        <p>{{ source.body }}</p>
        <footer>
          <label
            ><input type="checkbox" :checked="!!source.allowed" @click.prevent="toggle(source)" />{{
              t('journal.allow')
            }}</label
          >
          <button @click="close">{{ t('journal.close') }}</button>
        </footer>
      </template>
      <template v-else-if="editing">
        <textarea v-model="editing.body" rows="6" maxlength="2000"></textarea>
        <footer>
          <button @click="close">{{ t('journal.cancel') }}</button
          ><button class="main" :disabled="!editing.body.trim()" @click="correct">
            {{ t('journal.correct') }}
          </button>
        </footer>
      </template>
      <template v-else-if="picker">
        <input type="search" v-model="keyword" maxlength="200" :placeholder="t('journal.searchSources')" />
        <p>{{ t('journal.limit') }}</p>
        <label v-for="r in options" :key="r.id" class="row">
          <input
            type="checkbox"
            v-model="picks"
            :value="r.id"
            :disabled="picks.length >= 8 && !picks.includes(r.id)"
          />
          {{ r.day }} · {{ r.kind === 'user' ? t('journal.user') : t('journal.title') }} ·
          {{ r.title || r.body }}
        </label>
        <div class="tools" v-if="optionPage || options.length === 50">
          <button :disabled="!optionPage" @click="optionPage--">{{ t('journal.prev') }}</button>
          <button :disabled="options.length < 50" @click="optionPage++">{{ t('journal.next') }}</button>
        </div>
        <footer>
          <button @click="picks = []">{{ t('journal.clear') }}</button
          ><button class="main" @click="close">{{ t('journal.close') }}</button>
        </footer>
      </template>
    </dialog>
  </div>
</template>
<style scoped>
.journal {
  height: 100%;
  display: flex;
  flex-direction: column;
  font-size: 14px;
  background: var(--bg);
}
header {
  justify-content: space-between;
}
nav,
.tools,
footer,
.paging {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
nav {
  padding: 4px;
  background: var(--bg);
  border-radius: 12px;
  gap: 3px;
}
.journal button,
.journal input,
.journal select,
.journal textarea {
  font: inherit;
  color: inherit;
  border-radius: 9px;
  padding: 9px 12px;
  background: var(--surface);
  border: 1px solid var(--border);
  box-sizing: border-box;
  max-width: 100%;
}
.journal button {
  cursor: pointer;
  box-shadow: none;
}
.journal button:hover:not(:disabled),
.journal .active {
  color: var(--brand);
  background: var(--brand-soft);
}
.journal button:disabled {
  opacity: 0.45;
  cursor: default;
}
.journal .main {
  color: white;
  background: var(--brand);
  border-color: transparent;
}
.journal nav button {
  border: none;
  background: transparent;
}
.journal nav .active {
  background: var(--surface);
  box-shadow: var(--shadow-sm);
}
.journal a {
  color: var(--brand);
  text-decoration: none;
}
.journal .danger,
[role='alert'] {
  color: var(--danger);
}
[role='alert'] {
  padding: 10px 24px;
}
.workspace {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: clamp(210px, 24vw, 320px) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) auto;
}
.workspace.wide {
  grid-template-columns: 1fr;
}
aside,
.memories,
.thread {
  overflow: auto;
}
aside {
  padding: 20px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-right: 1px solid var(--border);
}
aside > * {
  flex-shrink: 0;
}
.journal .row {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
  line-height: 1.6;
  padding: 12px;
  border: 1px solid transparent;
  background: transparent;
}
.journal .row.active {
  background: var(--brand-soft);
  border-color: var(--brand);
}
.row b,
.row small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
}
main {
  grid-column: 2;
  grid-row: 1 / -1;
  background: var(--surface);
  padding: 24px clamp(24px, 5vw, 110px);
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  overflow: auto;
}
main.memories {
  grid-column: 1;
  grid-row: 1;
  background: transparent;
}
.memories article {
  background: var(--surface);
  width: min(800px, 100%);
  margin: 0 auto;
  box-sizing: border-box;
}
.memories .tools {
  margin-top: 14px;
}
.paging {
  padding: 10px;
  justify-content: center;
}
.tools > :last-child,
footer > :last-child {
  margin-left: auto;
}
small,
.empty {
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.6;
}
.empty {
  margin: 15vh auto;
  text-align: center;
}
h2 {
  font-size: 22px;
  color: var(--text);
}
.journal textarea {
  resize: none;
  line-height: 1.8;
  width: 100%;
  flex-shrink: 0;
}
.journal .paper,
.journal .headline {
  border: 0;
  background: transparent;
  padding: 6px 0;
  outline: none;
}
.journal .paper {
  flex: 1;
  min-height: 140px;
  line-height: 2.05;
  font-size: 17px;
  user-select: text;
}
.journal .headline {
  font-weight: 650;
  font-size: 26px;
}
.thread {
  flex: 1;
  min-height: 120px;
}
article {
  padding: 16px 20px;
  background: var(--bg);
  border-radius: 16px;
  margin: 12px 0;
  overflow-wrap: anywhere;
}
.thread article {
  width: fit-content;
  max-width: 85%;
}
.user {
  margin-left: auto;
  background: var(--brand-soft);
}
article button {
  font-size: 12px !important;
  padding: 5px 9px !important;
  margin: 2px;
}
p {
  white-space: pre-wrap;
  line-height: 1.8;
  user-select: text;
  overflow-wrap: anywhere;
  margin: 10px 0;
}
details {
  overflow: auto;
  max-height: 30vh;
  flex-shrink: 0;
}
summary {
  cursor: pointer;
  color: var(--brand);
}
dialog {
  border: none;
  width: min(640px, 80vw);
  max-height: 78vh;
  border-radius: 18px;
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--menu-shadow);
  padding: 24px 28px 0;
}
dialog::backdrop {
  background: rgba(15, 20, 29, 0.46);
}
footer {
  position: sticky;
  bottom: 0;
  padding: 18px 0;
  background: var(--surface);
  border-top: 1px solid var(--border);
}
@media (max-width: 750px) {
  .page-head {
    gap: 6px;
    padding: 12px;
    flex-wrap: wrap;
  }
  .journal button {
    padding: 7px;
  }
  .workspace:not(.wide) {
    grid-template-columns: 160px minmax(0, 1fr);
  }
  main {
    padding: 14px;
  }
  aside {
    padding: 8px;
  }
}
</style>
