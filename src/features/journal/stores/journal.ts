// 串行写入草稿，保存期间的键入合并到下一次写入。
import { ref } from 'vue'
import { defineStore } from 'pinia'
import { ipc } from '../../../shared/ipc/ipc'
import { localizeError } from '../../../shared/i18n/errors'
import type { JournalEntryInput, JournalRecord } from '../../../../shared/types'

export const today = () =>
  new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const blank = (): JournalEntryInput => ({ day: today(), title: '', body: '' })
export const useJournalStore = defineStore('journal', () => {
  const draft = ref(blank()),
    dirty = ref(false),
    allowed = ref(true),
    error = ref('')
  const saved = ref(0)
  let timer: ReturnType<typeof setTimeout>
  let pending: Promise<boolean> | undefined
  function open(r?: JournalRecord) {
    draft.value = r ? { id: r.id, rev: r.rev, title: r.title, body: r.body, day: r.day } : blank()
    allowed.value = r?.allowed !== 0
    error.value = ''
    dirty.value = false
  }
  function changed() {
    dirty.value = true
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (draft.value.body.trim()) void flush()
    }, 600)
  }
  async function persist() {
    try {
      while (dirty.value) {
        const snapshot = { ...draft.value }
        if (!snapshot.id && !snapshot.title.trim() && !snapshot.body.trim()) {
          dirty.value = false
          break
        }
        const r = await ipc.journal.saveEntry(snapshot)
        const latest = draft.value
        latest.id = r.id
        latest.rev = r.rev
        dirty.value =
          latest.title !== snapshot.title || latest.body !== snapshot.body || latest.day !== snapshot.day
        error.value = ''
        saved.value++
      }
      return true
    } catch (e) {
      error.value = localizeError(e)
      return false
    }
  }
  function flush() {
    clearTimeout(timer)
    if (!pending)
      pending = persist().finally(() => {
        pending = undefined
      })
    return pending
  }
  function copy() {
    draft.value.id = undefined
    draft.value.rev = undefined
    allowed.value = true
    changed()
  }
  return { draft, dirty, allowed, error, saved, open, changed, flush, copy }
})
