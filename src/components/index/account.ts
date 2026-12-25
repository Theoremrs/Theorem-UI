// SOURCING: lib/theorem/client's mutation account guard, with components/connections/personal-context-api's ownerOf naming the person
import {
  AccountChanged,
  NotSent,
  ownerOf,
} from '@/components/connections/personal-context-api'
import { MutationNotCurrent, bootstrap } from '@/lib/theorem/client'
import type { MutationGuard } from '@/lib/theorem/client'

/**
 * Sends one change only while `owner`, whose things are on screen, is the
 * person signed in. A retry after a refresh is refused for anyone else.
 */
export async function asOwner<T>(
  owner: string,
  send: (guard: MutationGuard) => Promise<T>,
): Promise<T> {
  const session = await bootstrap()
  if (ownerOf(session) !== owner) throw new AccountChanged()
  try {
    // Leaving the screen does not withdraw a change the person asked for.
    return await send({ owner: session, isCurrent: () => true })
  } catch (error) {
    if (!(error instanceof MutationNotCurrent)) throw error
    const now = await bootstrap().catch(() => undefined)
    if (now && ownerOf(now) === owner)
      throw new NotSent('Your sign-in was renewed. Try again.')
    throw new AccountChanged()
  }
}
