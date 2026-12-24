// SOURCING: none that fits: OP's own merge works on whole documents inside its
// editor. This one says which property of which layer or control each candidate
// changed from one baseline, so a person can take the type from one and the
// spacing from another, and is told where two of them disagree.
import { isEqual } from 'lodash-es'
import type { Control } from './contract'
import type { Layer } from './design'
import { editLayer, findLayer, layers } from './design'
import type { StudioInterface } from './interface'
import { patchControl } from './interface'

/** What kind of thing a change is, to take or leave together. */
export type ChangeGroup = 'words' | 'type' | 'colour' | 'layout' | 'control' | 'structure'

export const GROUP_WORDS: Record<ChangeGroup, string> = {
  words: 'Wording',
  type: 'Type',
  colour: 'Colour',
  layout: 'Layout',
  control: 'Control settings',
  structure: 'Layers added or removed',
}

export interface Change {
  /** `increment-label.fontSize`: the same place in every candidate. */
  key: string
  group: ChangeGroup
  /** The layer or control it is on, by id, and what a person calls it. */
  on: { layer?: string; control?: string; name: string }
  property: string
  before: unknown
  after: unknown
}

const GROUP_OF: Readonly<Record<string, ChangeGroup>> = {
  content: 'words',
  name: 'words',
  fontFamily: 'type',
  fontSize: 'type',
  fontWeight: 'type',
  lineHeight: 'type',
  letterSpacing: 'type',
  textAlign: 'type',
  fill: 'colour',
  stroke: 'colour',
  opacity: 'colour',
  effects: 'colour',
}

const ORDER = 'children'

const nameOf = (layer: Layer) => layer.name || layer.type

/** The children's ids, which is where a layer's place among its siblings is kept. */
const orderOf = (layer: Layer) => (layer.children ?? []).map(({ id }) => id)

/** What `candidate` changed from `base`. A layer keeps its identity by its id alone. */
export function changesFrom(base: StudioInterface, candidate: StudioInterface): Array<Change> {
  const changes: Array<Change> = []
  const was = new Map([...layers(base.design)].map(({ layer }) => [layer.id, layer]))
  const now = new Map([...layers(candidate.design)].map(({ layer }) => [layer.id, layer]))
  for (const [id, after] of now) {
    const before = was.get(id)
    if (!before) continue
    for (const property of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (property === ORDER || property === 'id') continue
      if (isEqual(before[property], after[property])) continue
      changes.push({
        key: `${id}.${property}`,
        group: GROUP_OF[property] ?? 'layout',
        on: { layer: id, name: nameOf(before) },
        property,
        before: before[property],
        after: after[property],
      })
    }
    const [from, to] = [orderOf(before), orderOf(after)]
    if (isEqual(from, to)) continue
    const moved = isEqual(from.toSorted(), to.toSorted())
    changes.push({
      key: `${id}.${ORDER}`,
      group: moved ? 'layout' : 'structure',
      on: { layer: id, name: nameOf(before) },
      property: moved ? 'order' : 'layers',
      before: before.children ?? [],
      after: after.children ?? [],
    })
  }
  const controls = new Map(base.controls.map((one) => [one.id, one]))
  for (const after of candidate.controls) {
    const before = controls.get(after.id)
    if (!before) {
      changes.push({
        key: `control:${after.id}`,
        group: 'structure',
        on: { control: after.id, name: after.id },
        property: 'control',
        before: undefined,
        after,
      })
      continue
    }
    for (const property of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof Control>)
      if (property !== 'id' && !isEqual(before[property], after[property]))
        changes.push({
          key: `control:${after.id}.${property}`,
          group: 'control',
          on: { control: after.id, name: after.id },
          property,
          before: before[property],
          after: after[property],
        })
  }
  const kept = new Set(candidate.controls.map(({ id }) => id))
  for (const before of base.controls)
    if (!kept.has(before.id))
      changes.push({
        key: `control:${before.id}`,
        group: 'structure',
        on: { control: before.id, name: before.id },
        property: 'control',
        before,
        after: undefined,
      })
  if (base.title !== candidate.title)
    changes.push({
      key: 'title',
      group: 'words',
      on: { name: 'Interface' },
      property: 'title',
      before: base.title,
      after: candidate.title,
    })
  return changes
}

/** Two changes a person took that cannot both stand. */
export interface Conflict {
  key: string
  name: string
  why: 'both' | 'removed'
  taken: [Change, Change]
}

/** The layers under and including those a change takes away. */
function removedBy({ property, before, after }: Change): Set<string> {
  if (property !== 'layers') return new Set()
  const ids = (list: unknown): Array<string> =>
    (list as Array<Layer>).flatMap((one) => [one.id, ...ids(one.children ?? [])])
  const left = new Set(ids(after))
  return new Set(ids(before).filter((id) => !left.has(id)))
}

/** Where changes taken from several candidates disagree. */
export function conflictsIn(taken: ReadonlyArray<Change>): Array<Conflict> {
  const found: Array<Conflict> = []
  taken.forEach((one, at) => {
    const gone = removedBy(one)
    for (const [other, two] of taken.entries()) {
      if (other > at && one.key === two.key && !isEqual(one.after, two.after))
        found.push({ key: one.key, name: one.on.name, why: 'both', taken: [one, two] })
      if (other !== at && two.on.layer && gone.has(two.on.layer))
        found.push({ key: two.key, name: two.on.name, why: 'removed', taken: [one, two] })
    }
  })
  return found
}

/** A list of layers in `order`, keeping any it does not name where they were. */
function reordered(list: Array<Layer>, order: Array<string>): Array<Layer> {
  const at = new Map(order.map((id, index) => [id, index]))
  const named = list
    .filter(({ id }) => at.has(id))
    .toSorted((a, b) => at.get(a.id)! - at.get(b.id)!)
  let next = 0
  return list.map((one) => (at.has(one.id) ? named[next++]! : one))
}

/**
 * `base` with the changes taken, each at its own property, so everything else
 * edited since stays. Throws while two of them disagree, or when what one is on
 * is gone.
 */
export function withChanges(base: StudioInterface, taken: ReadonlyArray<Change>): StudioInterface {
  const [conflict] = conflictsIn(taken)
  if (conflict) throw new Error(`Two of the changes disagree about ${conflict.name}.`)
  let next = base
  // Layers come and go before anything is set on them.
  const rank = ({ property }: Change) => (property === 'layers' ? 0 : property === 'control' ? 1 : 2)
  for (const { on, property, after } of taken.toSorted((a, b) => rank(a) - rank(b))) {
    if (on.layer) {
      const held = findLayer(next.design, on.layer)?.layer
      if (!held) throw new Error(`"${on.name}" is no longer in the design.`)
      const value =
        property === 'order'
          ? reordered(held.children ?? [], (after as Array<Layer>).map(({ id }) => id))
          : after
      next = {
        ...next,
        design: editLayer(next.design, on.layer, {
          [property === 'order' || property === 'layers' ? ORDER : property]: value,
        }),
      }
    } else if (property === 'control') {
      const others = next.controls.filter(({ id }) => id !== on.control)
      next = { ...next, controls: after ? [...others, after as Control] : others }
    } else if (on.control) {
      next = patchControl(next, on.control, { [property]: after })
    } else next = { ...next, title: String(after) }
  }
  return next
}

/** The reverse of changes that were taken: what restoring them sets back. */
export const undone = (taken: ReadonlyArray<Change>): Array<Change> =>
  taken.map((one) => ({ ...one, before: one.after, after: one.before }))

/** Which of `taken` were changed again since, so putting them back would lose newer work. */
export function changedSince(now: StudioInterface, taken: ReadonlyArray<Change>): Array<Change> {
  return taken.filter(({ on, property, after }) => {
    if (on.layer) {
      const held = findLayer(now.design, on.layer)?.layer
      if (!held) return true
      if (property === 'order' || property === 'layers')
        return !isEqual(orderOf(held), (after as Array<Layer>).map(({ id }) => id))
      return !isEqual(held[property], after)
    }
    if (on.control) {
      const held = now.controls.find(({ id }) => id === on.control)
      return property === 'control'
        ? !isEqual(held, after)
        : !held || !isEqual(held[property as keyof Control], after)
    }
    return now.title !== after
  })
}
