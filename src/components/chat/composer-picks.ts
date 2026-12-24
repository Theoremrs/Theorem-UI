// SOURCING: lib/studio/picks.ts holds the picks; composer-events.ts writes in
// the draft; the composer's references are composer-references.tsx's store.
//
// The words are the citation. A pick is in the turn while its chip is in the
// message, so moving, pasting, deleting and undoing words are all that is ever
// needed to reorder, copy, drop and bring back what a message points at. Text
// that only looks like a marker names no pick and carries none.
import { defaultDirectiveFormatter } from '@assistant-ui/react'
import {
  holdPick,
  pickIdOf,
  pickReference,
} from '@/lib/studio/picks'
import type { Pick } from '@/lib/studio/picks'
import { findDirectives } from './composer-directive-text'
import type { ComposerReference } from './composer-references'

const unescaped = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/gu, '$1')

/** The picks `text` names, once each, in its order. An id nobody made is not one. */
export function picksIn(text: string, byId: Readonly<Record<string, Pick>>): Array<Pick> {
  const ids = new Set(
    findDirectives(unescaped(text)).flatMap(({ type, id }) => (type === 'pick' && id ? [id] : [])),
  )
  return [...ids].flatMap((id) => (Object.hasOwn(byId, id) ? [byId[id]!] : []))
}

/** `held` with exactly the picks `text` names, after everything else, in the message's order. */
export function withPicks(
  held: readonly ComposerReference[],
  picks: ReadonlyArray<Pick>,
): readonly ComposerReference[] {
  const others = held.filter((one) => !pickIdOf(one))
  const next = [...others, ...picks.map((one, at) => pickReference(one, at + 1))]
  const same =
    next.length === held.length &&
    next.every(
      (one, at) =>
        one === held[at] ||
        (pickIdOf(one) !== undefined && one.excerpt === held[at]!.excerpt && one.label === held[at]!.label),
    )
  return same ? held : next
}

/** The words a pick is in a message. */
export const pickWords = (pick: Pick) =>
  defaultDirectiveFormatter.serialize({
    id: pick.id,
    type: 'pick',
    label: pick.label,
  })

/** The composer a person can see; the conversation stays mounted, hidden, behind other modes. */
function shownComposer(): Element | undefined {
  return [...document.querySelectorAll('[data-slot="aui_composer-shell"]')].find((shell) =>
    typeof shell.checkVisibility === 'function' ? shell.checkVisibility() : true,
  )
}

/** Puts a pick at the end of the message being written. False when no composer is on screen. */
export async function pointAt(pick: Pick): Promise<boolean> {
  const { insertInComposer } = await import('./composer-events')
  const shell = shownComposer()
  if (!shell) return false
  holdPick(pick)
  insertInComposer(shell, `${pickWords(pick)} `)
  return true
}
