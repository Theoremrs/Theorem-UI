// SOURCING: lib/theorem/client mutateThread (the revisioned thread write) calling the @theoremharness/sdk chat.threads.update; lib/theorem/generation holds the override
import { mutateThread, theorem } from './client'
import type { Theorem } from './client'
import { readGeneration, useGenerationOverrides } from './generation'

/**
 * Theorem's copy of a conversation's response override reaches the composer
 * when the thread loads. A change made here and not saved yet stays.
 */
export function takeThreadGeneration(thread: { threadId: string; generation?: unknown }) {
  useGenerationOverrides.getState().take(thread.threadId, readGeneration(thread.generation))
}

/**
 * Writes a changed override onto its thread, before a send reads the thread's
 * revision. A Theorem that refuses it, or cannot be reached, leaves the
 * override waiting: the turn then carries it itself, and the next send tries
 * again.
 */
export async function saveThreadGeneration(threadId: string) {
  const { byThread, unsaved, markSaved } = useGenerationOverrides.getState()
  if (!unsaved[threadId]) return
  // An override that was reset is `{}`, which clears the thread's.
  const generation = byThread[threadId] ?? {}
  try {
    await mutateThread(threadId, (headers) =>
      theorem().chat.threads.update({
        ...headers,
        threadId,
        // `effort` is kept as any level a model lists; Theorem checks it.
        generation: generation as Theorem.GenerationSettings,
      }),
    )
    markSaved(threadId, generation)
  } catch {
    // Still unsaved, so `generationTurnOptions` sends it with the turn.
  }
}
