// SOURCING: lib/studio/picks.ts holds the picks; composer-events.ts writes in
// the draft; the composer's references are composer-references.tsx's store.
//
// The words are the citation. A pick is in the turn while its chip is in the
// message, so moving, pasting, deleting and undoing words are all that is ever
// needed to reorder, copy, drop and bring back what a message points at. Text
// that only looks like a marker names no pick and carries none.
import {
  holdPick,
  pickIdOf,
  pickReference,
  pickWords,
} from '@/lib/studio/picks'
import type { Pick } from '@/lib/studio/picks'
import { findDirectives, unescaped } from './composer-directive-text'
import type { ComposerReference } from './composer-references'

/** The picks `text` names in their exact words, once each, in its order. */
export function picksIn(text: string, byId: Readonly<Record<string, Pick>>): Array<Pick> {
  const plain = unescaped(text)
  const named = findDirectives(plain).flatMap(({ type, id, from, to }) => {
    const pick = type === 'pick' && id && Object.hasOwn(byId, id) ? byId[id] : undefined
    return pick && plain.slice(from, to) === pickWords(pick) ? [pick] : []
  })
  return [...new Set(named)]
}

/**
 * `held` with exactly the picks the message names, after everything else, in its
 * order. Picks a message was `sent` with stay until its turn takes them, unless
 * the next message has picks of its own: two would then share a number.
 */
export function withPicks(
  held: readonly ComposerReference[],
  picks: ReadonlyArray<Pick>,
  sent?: ReadonlySet<string>,
): readonly ComposerReference[] {
  const others = held.filter((one) => {
    const id = pickIdOf(one)
    return !id || (picks.length === 0 && sent?.has(id))
  })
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
