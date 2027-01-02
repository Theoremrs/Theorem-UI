// SOURCING: lib/theorem/client's mutation account guard, with components/connections/personal-context-api's ownerOf, readFor and unchecked naming and confirming the person
import {
  AccountChanged,
  NotSent,
  ownerOf,
  readFor,
  unchecked,
} from '@/components/connections/personal-context-api'
import {
  SessionOwnerChangedError,
  StaleRequestError,
  bootstrap,
} from '@/lib/theorem/client'
import type { MutationGuard } from '@/lib/theorem/client'

export { readFor }

/**
 * Sends one change only while `owner`, whose things are on screen, is the
 * person signed in. Asks past the shared cache before sending so a switch made
 * in another tab cannot dispatch a write under the wrong cookie.
 */
export async function asOwner<T>(
  owner: string,
  send: (guard: MutationGuard) => Promise<T>,
): Promise<T> {
  const session = await bootstrap(true).catch((error: unknown) => {
    throw unchecked(error)
  })
  if (ownerOf(session) !== owner) throw new AccountChanged()
  try {
    // Leaving the screen does not withdraw a change the person asked for.
    return await send({ owner: session, isCurrent: () => true })
  } catch (error) {
    if (
      !(error instanceof SessionOwnerChangedError) &&
      !(error instanceof StaleRequestError)
    )
      throw error
    const now = await bootstrap(true).catch(() => undefined)
    if (now && ownerOf(now) === owner)
      throw new NotSent('Your sign-in was renewed. Try again.')
    throw new AccountChanged()
  }
}
