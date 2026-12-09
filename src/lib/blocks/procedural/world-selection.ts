// SOURCING: hand-rolled. A world shown through several stage views still has
// one person selection, and React refs are per component; nothing in this tree
// keys state by a world object. A WeakMap does, and lets the world go.

/** The output the person picked: the node, and the frame it was picked in. */
export type ProbeSelection = Record<string, unknown> & { readonly stateDigest: string }

const selections = new WeakMap<object, ProbeSelection>()

/** The person's current pick in this world, whichever view it was made in. */
export function selectionOf(world: object): ProbeSelection | null {
  return selections.get(world) ?? null
}

/** Record or clear the person's pick in this world, for every view of it. */
export function setSelection(world: object, selection: ProbeSelection | null): void {
  if (selection) selections.set(world, selection)
  else selections.delete(world)
}
