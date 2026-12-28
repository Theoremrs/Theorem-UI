// SOURCING: subscribeSessionOwner (lib/theorem/client), which publishes who the
// server says is signed in. It publishes on every bootstrap; blocks only care
// when the person changes, so another person never sees the last one's blocks.
import { subscribeSessionOwner } from '@/lib/theorem/client'

let current = ''
const listeners = new Set<() => void>()

subscribeSessionOwner((owner) => {
  const next = owner ? JSON.stringify([owner.tenantId, owner.principalId]) : ''
  if (next === current) return
  current = next
  for (const listener of listeners) listener()
})

/** The signed-in person, as a cache key; empty while nobody is. */
export const blockOwner = () => current

export function onBlockOwnerChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
