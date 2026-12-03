import type { IpcMainInvokeEvent } from 'electron'
import { fail, ok, type AppError, type Result } from '../../shared/types'

function toFailure(error: unknown): Result<never> {
  const err = error as (AppError & Error) | null
  if (err && typeof err.code === 'string') return fail(err.code, err.message)
  return fail('UNKNOWN', err?.message ?? String(error))
}

/** Wrap a synchronous IPC operation and normalize its return value to Result. */
export function wrap<Args extends unknown[], T>(
  fn: (...args: Args) => T
): (event: IpcMainInvokeEvent, ...args: Args) => Result<T> {
  return (_event, ...args) => {
    try {
      return ok(fn(...args))
    } catch (error) {
      return toFailure(error) as Result<T>
    }
  }
}

/** Async counterpart used for operations that may await I/O. */
export function wrapAsync<Args extends unknown[], T>(
  fn: (...args: Args) => Promise<T>
): (event: IpcMainInvokeEvent, ...args: Args) => Promise<Result<T>> {
  return async (_event, ...args) => {
    try {
      return ok(await fn(...args))
    } catch (error) {
      return toFailure(error) as Result<T>
    }
  }
}
