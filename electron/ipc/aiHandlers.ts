import { handle } from './register'

import { aiService } from '../services/aiService'

import { type AiProviderConfig, type AiTranslatePayload, type AiTranslationInput } from '../../shared/types'
import { wrap, wrapAsync } from './handlerResult'

export function registerAiHandlers(): void {

  handle('ai:translate', wrapAsync((payload: AiTranslatePayload) => aiService.translate(payload)))

  handle(
    'ai:test',
    wrapAsync(({ provider }: { provider: AiProviderConfig }) => aiService.test(provider))
  )

  handle('ai:list', wrap(({ bookId }: { bookId: number }) => aiService.list(bookId)))

  handle('ai:save', wrap((input: AiTranslationInput) => aiService.save(input)))

  handle('ai:remove', wrap(({ id }: { id: number }) => aiService.remove(id)))
}
