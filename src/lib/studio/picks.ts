// SOURCING: assistant-ui's directive syntax, which the composer already keeps
// whole as chips (components/chat/composer-directives.ts); @theoremharness/sdk's
// context reference, whose `canvas` kind the engine admits for a saved graph at
// the revision it names, passing the excerpt on as the selection. Zustand holds
// the picks, by id.
//
// A pick says what the person pointed at. It never says they may change it: the
// owner decides that again, for each operation, from its own state.
import type { TheoremContextReference } from '@theoremharness/sdk'
import { create } from 'zustand'

export const PICK_SCHEMA = 'theorem.pick/1'

/** What was pointed at, by its owner's own address. */
export type PickPlace =
  | { kind: 'control'; control: string }
  | { kind: 'layer'; layer: string }
  | { kind: 'node'; node: string; port?: string }
  | {
      /** A part of the view. It names what lay in it and is no address to write to. */
      kind: 'area'
      /** Fractions of the view, so a zoom or another width does not move it. */
      box: { x: number; y: number; width: number; height: number }
      view: { width: number; height: number }
      layers: Array<string>
    }

/** How far a change may reach. Narrow until the person widens it. */
export const PICK_SCOPES = ['here', 'interface', 'graph'] as const
export type PickScope = (typeof PICK_SCOPES)[number]
export const SCOPE_WORDS: Record<PickScope, string> = {
  here: 'Only this placement',
  interface: 'Everywhere this interface is used',
  graph: 'The graph itself',
}

export interface PickOwner {
  /** The saved graph, and the definition on screen when it was picked. */
  program: { record: string; content: string }
  interface?: { id: string; digest: string }
  /** The page component that shows it. */
  placement?: { page: string; revision: string; component: string }
}

export interface Pick {
  id: string
  label: string
  owner: PickOwner
  place: PickPlace
  scope: PickScope
  /** The open view it was made in: temporary, and refused once that view is gone. */
  view: string
  note?: string
}

const PICK_ID = /^pick-[0-9a-f]{12}$/

export const newPick = (over: Omit<Pick, 'id' | 'scope'> & { scope?: PickScope }): Pick => ({
  scope: 'here',
  ...over,
  // The chip's syntax holds these characters only quoted, which Markdown then escapes again.
  label: over.label.replace(/[[\]{}"\\\s]+/g, ' ').trim().slice(0, 80) || 'Selection',
  id: `pick-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`,
})

/** The pick a reference carries. Its excerpt opens with the id, and only {@link pickReference} writes one. */
export function pickIdOf(reference: { excerpt?: string | null }): string | undefined {
  return /^\{"pick":"(pick-[0-9a-f]{12})"/.exec(reference.excerpt ?? '')?.[1]
}

/** A pick as the turn carries it, numbered by its place in the message. */
export function pickReference(pick: Pick, number: number): TheoremContextReference {
  const { id, label, owner, place, scope, view, note } = pick
  return {
    label: `${number} ${label}`,
    location: {
      resource: {
        kind: 'canvas',
        objectId: owner.program.record,
        objectType: 'theorem.program',
      },
      // The engine refuses the turn when the graph is no longer this one.
      revision: owner.program.content,
    },
    excerpt: JSON.stringify({
      pick: id,
      schema: PICK_SCHEMA,
      number,
      label,
      place,
      owner,
      scope,
      ...(note && { note }),
      evidence: { view },
    }),
  } as unknown as TheoremContextReference
}

const KEPT = 'theorem.studio.picks'
const MOST_KEPT = 80

function restored(): Record<string, Pick> {
  try {
    const held = JSON.parse(localStorage.getItem(KEPT) ?? '[]') as Array<Pick>
    return Object.fromEntries(
      held.filter((one) => PICK_ID.test(one.id)).map((one) => [one.id, one]),
    )
  } catch {
    return {}
  }
}

interface Picks {
  byId: Readonly<Record<string, Pick>>
  /** The picks the message names now, in its order. */
  named: ReadonlyArray<string>
  /** The pick whose chip or marker is under the pointer or has focus. */
  lit?: string
}

export const usePicks = create<Picks>()(() => ({
  byId: typeof localStorage === 'undefined' ? {} : restored(),
  named: [],
}))

function keep(byId: Record<string, Pick>) {
  const held = Object.values(byId).slice(-MOST_KEPT)
  usePicks.setState({ byId: Object.fromEntries(held.map((one) => [one.id, one])) })
  try {
    // A draft outlives a reload, so what its chips name does too.
    localStorage.setItem(KEPT, JSON.stringify(held))
  } catch {
    // Without storage they last as long as the page.
  }
}

export const holdPick = (pick: Pick) => keep({ ...usePicks.getState().byId, [pick.id]: pick })

export function patchPick(
  id: string,
  patch: Partial<Omit<Pick, 'id' | 'owner' | 'place' | 'view'>>,
) {
  const held = usePicks.getState().byId[id]
  if (held) holdPick({ ...held, ...patch })
}

export const lightPick = (id: string | undefined) => {
  if (usePicks.getState().lit !== id) usePicks.setState({ lit: id })
}
