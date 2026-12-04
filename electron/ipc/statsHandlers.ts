import { handle } from './register'

import { statsService } from '../services/statsService'

import { wrap } from './handlerResult'

export function registerStatsHandlers(): void {

  handle(
    'stats:addTime',
    wrap((payload: { bookId: number; day: string; deltaMs: number }) => {
      statsService.addTime(payload)
    })
  )

  handle('stats:summary', wrap(({ days }: { days: number }) => statsService.summary(days)))
}
