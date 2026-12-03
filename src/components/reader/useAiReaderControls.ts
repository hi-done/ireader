import { computed, ref, watch } from 'vue'
import type AiReaderMenu from './AiReaderMenu.vue'
import { t } from '../../i18n'
import { useAiTranslationStore } from '../../stores/aiTranslation'
import { useSettingsStore } from '../../stores/settings'
import { useAiNotice } from './useAiNotice'

/** Shared AI menu, availability, notices, and selection lifecycle for reader views. */
export function useAiReaderControls(options: {
  enterSelectionUi: () => void
  exitSelectionUi: () => void
}) {
  const ai = useAiTranslationStore()
  const settingsStore = useSettingsStore()
  const aiReady = computed(() => {
    const settings = settingsStore.settings.ai
    return settings.enabled && settings.providers.some((p) => p.id === settings.activeProviderId)
  })
  const hasAiRecords = computed(() => ai.records.length > 0)
  const aiMenuRef = ref<InstanceType<typeof AiReaderMenu> | null>(null)
  const { text: aiNotice, show: showAiNotice, clear: clearAiNotice } = useAiNotice()

  watch(
    () => ai.selecting,
    (selecting) => {
      if (selecting) return
      clearAiNotice()
      options.exitSelectionUi()
    }
  )

  function toggleAiSelect(): void {
    if (ai.selecting) {
      ai.endSelect()
      return
    }
    ai.beginSelect()
    options.enterSelectionUi()
    showAiNotice(t('ai.selectHint'))
  }

  function onAiButton(): void {
    if (!aiReady.value) {
      showAiNotice(t('ai.disabledTip'))
      return
    }
    toggleAiSelect()
  }

  function onAiHideAll(): void {
    ai.hideAll()
  }

  function onAiCollapseAll(): void {
    void ai.collapseAll()
  }

  function onAiExpandAll(): void {
    void ai.expandAll()
  }

  return {
    aiReady,
    hasAiRecords,
    aiMenuRef,
    aiNotice,
    showAiNotice,
    clearAiNotice,
    toggleAiSelect,
    onAiButton,
    onAiHideAll,
    onAiCollapseAll,
    onAiExpandAll,
  }
}
