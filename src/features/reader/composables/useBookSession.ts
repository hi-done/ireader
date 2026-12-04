import { onScopeDispose } from 'vue'
import { createBookSession, type BookSessionOptions } from '../model/bookSession'

/** Reader controllers explicitly dispose after cancelling their animation and DOM work. */
export function useBookSession(options: BookSessionOptions) {
  const session = createBookSession(options)
  onScopeDispose(session.dispose)
  return session
}
