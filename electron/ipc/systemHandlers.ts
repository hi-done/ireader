import { ipcMain } from 'electron'
import { aiService } from '../services/aiService'
import { settingsService } from '../services/settingsService'
import { settingsRepo } from '../db/repos/settingsRepo'
import { statsService } from '../services/statsService'
import { updaterService } from '../services/updaterService'
import { wrap, wrapAsync } from './handlerResult'
import {
  AI_PROTOCOLS,
  AI_TARGET_LANGS,
  LOCALE_PREFERENCES,
  type AiProviderConfig,
  type AiSettings,
  type AiTargetLang,
  type AiTranslatePayload,
  type AiTranslationInput,
  type AppError,
  type Settings,
} from '../../shared/types'

/** Validate provider settings before normalization and persistence. */
function assertAiPartial(raw: unknown): void {
  const ai = (raw && typeof raw === 'object' ? raw : {}) as Partial<AiSettings>
  if (typeof ai.enabled !== 'boolean') {
    throw { code: 'INVALID_PARAMS', message: 'ai.enabled 取值无效' } as AppError
  }
  if (!AI_TARGET_LANGS.includes(ai.targetLang as AiTargetLang)) {
    throw { code: 'INVALID_PARAMS', message: 'ai.targetLang 取值无效' } as AppError
  }
  if (!Array.isArray(ai.providers)) {
    throw { code: 'INVALID_PARAMS', message: 'ai.providers 取值无效' } as AppError
  }
  for (const item of ai.providers) {
    const provider = (item && typeof item === 'object' ? item : {}) as Partial<AiProviderConfig>
    if (typeof provider.baseUrl !== 'string' || !/^https?:\/\//.test(provider.baseUrl)) {
      throw { code: 'INVALID_PARAMS', message: '配置地址必须以 http:// 或 https:// 开头' } as AppError
    }
    if (!(AI_PROTOCOLS as readonly string[]).includes(provider.protocol as string)) {
      throw { code: 'INVALID_PARAMS', message: '配置接口协议取值无效' } as AppError
    }
    if (typeof provider.apiKey !== 'string') {
      throw { code: 'INVALID_PARAMS', message: '配置 API Key 必须是字符串' } as AppError
    }
    if (typeof provider.model !== 'string') {
      throw { code: 'INVALID_PARAMS', message: '配置模型名必须是字符串' } as AppError
    }
    if (typeof provider.name !== 'string') {
      throw { code: 'INVALID_PARAMS', message: '配置名称必须是字符串' } as AppError
    }
  }
}

export function registerSystemHandlers(): void {
  ipcMain.handle('settings:all', wrap(() => settingsRepo.getAll()))

  ipcMain.handle(
    'settings:patch',
    wrap((partial: Partial<Settings>) => {
      if (partial.locale !== undefined && !LOCALE_PREFERENCES.includes(partial.locale)) {
        throw { code: 'INVALID_PARAMS', message: 'locale 取值无效' } as AppError
      }
      if (
        partial.defaultDirection !== undefined &&
        !['ltr', 'rtl', 'ttb'].includes(partial.defaultDirection)
      ) {
        throw { code: 'INVALID_PARAMS', message: 'defaultDirection 取值无效' } as AppError
      }
      if (partial.ai !== undefined) assertAiPartial(partial.ai)
      return settingsService.patch(partial)
    })
  )

  ipcMain.handle('ai:translate', wrapAsync((payload: AiTranslatePayload) => aiService.translate(payload)))
  ipcMain.handle(
    'ai:test',
    wrapAsync(({ provider }: { provider: AiProviderConfig }) => aiService.test(provider))
  )
  ipcMain.handle('ai:list', wrap(({ bookId }: { bookId: number }) => aiService.list(bookId)))
  ipcMain.handle('ai:save', wrap((input: AiTranslationInput) => aiService.save(input)))
  ipcMain.handle('ai:remove', wrap(({ id }: { id: number }) => aiService.remove(id)))

  ipcMain.handle(
    'stats:addTime',
    wrap((payload: { bookId: number; day: string; deltaMs: number }) => {
      statsService.addTime(payload)
    })
  )
  ipcMain.handle('stats:summary', wrap(({ days }: { days: number }) => statsService.summary(days)))

  ipcMain.handle('updater:status', wrap(() => updaterService.getStatus()))
  ipcMain.handle('updater:check', wrapAsync(() => updaterService.checkForUpdates()))
  ipcMain.handle('updater:download', wrapAsync(() => updaterService.downloadUpdate()))
  ipcMain.handle('updater:install', wrap(() => updaterService.quitAndInstall()))
}
