// SOURCING: hand-roll, an extension of ./presence (the one placement model: its `Box` and its `avoid` regions). SPEC-THEOREM-IDE-0.1 §1.3 and SPEC-THEOREM-APPLICATION-SDK-0.1 §11: what an agent points at is a resource, the revision it was read at and a place in it (a source range, a graph node, a parameter, a recorded moment), never screen coordinates. Geometry is worked out from that each time something is drawn, through the view's own scroll, zoom and pan, so a target whose revision has moved, or whose pane is gone or hidden, is withdrawn rather than drawn where it used to be. Nothing here draws, takes focus or moves a view.
import type { Box } from './presence'

export type Position = { line: number; character: number }

/** The place in a resource a target names, in the resource's own terms. */
export type Locator =
  | { kind: 'range'; start: Position; end: Position }
  | { kind: 'node'; id: string }
  | { kind: 'parameter'; node: string; param: string }
  /** An exact recorded moment of a run; `tick` is the owner's integer text. */
  | { kind: 'moment'; run: string; tick: string }

/** The goal, task and criteria an agent says it is working for, when its owner has them. Carried, never inferred. */
export interface TaskRefs {
  goal?: string
  task?: string
  criteria?: readonly string[]
}

/** What an agent points at: semantic, so it survives scrolling and resizing and dies with its revision. */
export interface PresenceTarget {
  agentId: string
  /** The agent session that pointed. */
  session: string
  /** The view the target is for. */
  view: string
  resource: { type: string; id: string }
  /** The revision of the resource the locator was computed against. */
  revision: number
  locator: Locator
  refs?: TaskRefs
}

/**
 * A view as it is now, handed in each time the target is resolved. It owns its geometry: `locate`
 * answers in the view's content space and `transform` takes that to the screen.
 */
export interface PresenceView {
  id: string
  /** The pane is drawn and visible. A pane that is folded, tabbed away or collapsed is not. */
  shown: boolean
  /** Where the content is visible on screen. */
  viewport: Box
  /** Content to screen: `screen = content * scale + (x, y)`. Scroll is a negative offset; zoom and pan are the graph's. */
  transform: { scale: number; x: number; y: number }
  /** The resource's revision now, or undefined when the view no longer holds it. */
  revisionOf: (resource: PresenceTarget['resource']) => number | undefined
  /** The locator's box in content space, or undefined when it cannot be placed (folded away, no such node). */
  locate: (
    resource: PresenceTarget['resource'],
    locator: Locator,
  ) => Box | undefined
}

export type WithdrawnReason =
  | 'view_missing'
  | 'view_hidden'
  | 'resource_gone'
  | 'stale_revision'
  | 'unplaceable'

/**
 * Where a target is now. Only `placed` has screen geometry. `offscreen` keeps the semantic reference
 * (and the task references) but invents no position and asks nothing of the view; `protected` is
 * what would have covered something the person is typing into.
 */
export type Resolution =
  | {
      status: 'placed'
      /** On screen, clipped to the viewport. */
      box: Box
      contentBox: Box
      revision: number
      refs?: TaskRefs
    }
  | {
      status: 'offscreen'
      contentBox: Box
      revision: number
      refs?: TaskRefs
    }
  | {
      status: 'protected'
      revision: number
      refs?: TaskRefs
    }
  | {
      status: 'withdrawn'
      reason: WithdrawnReason
      refs?: TaskRefs
    }

const intersect = (a: Box, b: Box): Box | undefined => {
  const box = {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  }
  return box.left < box.right && box.top < box.bottom ? box : undefined
}

const overlaps = (a: Box, b: Box) => intersect(a, b) !== undefined

/** The screen box of a content box under a view's transform. */
export function toScreen(box: Box, t: PresenceView['transform']): Box {
  return {
    left: box.left * t.scale + t.x,
    top: box.top * t.scale + t.y,
    right: box.right * t.scale + t.x,
    bottom: box.bottom * t.scale + t.y,
  }
}

/**
 * The places a person is typing or choosing in, as boxes on screen: the caret and its line's input
 * cells, a selection, the IME's preedit, a completion or hover popup, a drag or resize handle, the
 * Git commit field. The set ./presence's `avoid` already takes; one list for the face and for a highlight.
 */
export interface ProtectedRegions {
  caret?: Box
  selection?: readonly Box[]
  preedit?: Box
  popups?: readonly Box[]
  handles?: readonly Box[]
  fields?: readonly Box[]
}

export function protectedBoxes(regions: ProtectedRegions): Box[] {
  return [
    ...(regions.caret ? [regions.caret] : []),
    ...(regions.selection ?? []),
    ...(regions.preedit ? [regions.preedit] : []),
    ...(regions.popups ?? []),
    ...(regions.handles ?? []),
    ...(regions.fields ?? []),
  ]
}

/**
 * Resolves a target against the views as they are now. Called whenever something is drawn, never
 * cached across a scroll, resize or edit: a result is good for the frame it was made for.
 */
export function resolveTarget(
  target: PresenceTarget,
  views: (id: string) => PresenceView | undefined,
  regions: ProtectedRegions = {},
): Resolution {
  const refs = target.refs ? { refs: target.refs } : {}
  const view = views(target.view)
  if (!view) return { status: 'withdrawn', reason: 'view_missing', ...refs }
  if (!view.shown)
    return { status: 'withdrawn', reason: 'view_hidden', ...refs }
  const now = view.revisionOf(target.resource)
  if (now === undefined)
    return { status: 'withdrawn', reason: 'resource_gone', ...refs }
  // A revision that is not the target's is a different text or graph: its coordinates mean nothing there.
  if (now !== target.revision)
    return { status: 'withdrawn', reason: 'stale_revision', ...refs }
  const content = view.locate(target.resource, target.locator)
  if (!content) return { status: 'withdrawn', reason: 'unplaceable', ...refs }
  const visible = intersect(toScreen(content, view.transform), view.viewport)
  if (!visible)
    return {
      status: 'offscreen',
      contentBox: content,
      revision: now,
      ...refs,
    }
  if (protectedBoxes(regions).some((region) => overlaps(visible, region)))
    return { status: 'protected', revision: now, ...refs }
  return {
    status: 'placed',
    box: visible,
    contentBox: content,
    revision: now,
    ...refs,
  }
}

/**
 * What is drawn for a placed target: a decoration over the content. It takes no pointer events and
 * no focus, adds nothing to the layout and grants nothing; the person's input, the source and the
 * agent's authority are where they were.
 */
export interface Overlay {
  box: Box
  pointerEvents: 'none'
  focusable: false
  reservesLayout: false
  authority: 'unchanged'
}

export function overlayOf(
  resolution: Resolution,
  view?: Pick<PresenceView, 'viewport'>,
): Overlay | undefined {
  if (resolution.status !== 'placed') return undefined
  // A highlight never extends past the pane it is a decoration of.
  const box = view
    ? (intersect(resolution.box, view.viewport) ?? undefined)
    : resolution.box
  if (!box) return undefined
  return {
    box,
    pointerEvents: 'none',
    focusable: false,
    reservesLayout: false,
    authority: 'unchanged',
  }
}
