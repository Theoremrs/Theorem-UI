// SOURCING: assistant-ui's message metadata, where lib/theorem/message-history
// puts the references Theorem stored with a message; zustand for the ones a
// message was sent with from this page, until it is read back.
//
// A sent message shows a pick because its turn carried one. What it says in the
// same shape, and was sent without, is what the person wrote.
import type { ThreadMessage } from '@assistant-ui/react'
import { useMemo } from 'react'
import { create } from 'zustand'
import { holdPick, sentPickOf, usePicks } from '@/lib/studio/picks'
import type { SentPick } from '@/lib/studio/picks'
import { CONTEXT_REFERENCES_METADATA } from '@/lib/theorem/message-history'
import { picksIn, withPicks } from './composer-picks'
import type { ComposerReference } from './composer-references'

type Message = {
  id?: string
  content: ThreadMessage['content']
  metadata?: { custom?: Record<string, unknown> }
}

/** The picks each message sent from this page went with, by its id here. */
const useSentHere = create<Readonly<Record<string, ReadonlyArray<SentPick>>>>()(() => ({}))

const NONE: ReadonlyArray<SentPick> = []

const picksOf = (references: ReadonlyArray<ComposerReference>) =>
  references.flatMap((one) => sentPickOf(one) ?? [])

const stored = (message: Message) => {
  const references = message.metadata?.custom?.[CONTEXT_REFERENCES_METADATA]
  return Array.isArray(references) ? picksOf(references as Array<ComposerReference>) : undefined
}

/** The picks a sent message went with: as Theorem has them, or as they left here. */
export const sentPicks = (message: Message): ReadonlyArray<SentPick> =>
  stored(message) ?? useSentHere.getState()[message.id ?? ''] ?? NONE

export function useSentPicks(message: Message): ReadonlyArray<SentPick> {
  const here = useSentHere((all) => all[message.id ?? ''])
  const references = message.metadata?.custom?.[CONTEXT_REFERENCES_METADATA]
  return useMemo(
    () => (Array.isArray(references) ? picksOf(references as Array<ComposerReference>) : (here ?? NONE)),
    [references, here],
  )
}

/**
 * What a turn goes with: `held`, with exactly the picks its own message names.
 * An edited message is not the draft in the composer, and one asked again goes
 * with the picks it had, at the revision they were made on.
 */
export function turnReferences(
  held: readonly ComposerReference[],
  message: Message | undefined,
): readonly ComposerReference[] {
  if (!message) return held
  const text = message.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')
  const before = Object.fromEntries(sentPicks(message).map(({ pick }) => [pick.id, pick]))
  const references = withPicks(held, picksIn(text, { ...usePicks.getState().byId, ...before }))
  const picks = picksOf(references)
  if (message.id && picks.length) useSentHere.setState({ [message.id]: picks })
  return references
}

/** Holds the picks of a message about to be edited, so its words still name them. */
export const holdSentPicks = (message: Message) => {
  for (const { pick } of sentPicks(message)) holdPick(pick)
}
