// SOURCING: hand-roll over ./graph (the definition and the layout, which is presentation keyed by element id) and ./run-view (the owner's accepted inputs and ticks), as ../presence-target's views for the Studio. SPEC-THEOREM-SIMULATION-STUDIO-0.1 §13.1: targets are nodes, parameter paths and exact recorded moments derived from acknowledged resources and revisions, resolved through each view's own pan, zoom and viewport, carrying the goal, task and criterion references the agent's task has. It places nothing on screen and moves no camera.
import type { Box } from '../presence'
import type {
  Locator,
  PresenceTarget,
  PresenceView,
  TaskRefs,
} from '../presence-target'
import type { GraphDefinition, GraphLayout } from './graph'
import type { RunViewState } from './run-view'

/** How a node is drawn, in content space: what the layout's positions are positions of. */
export interface NodeGeometry {
  width: number
  /** The title row, above the parameter rows. */
  header: number
  /** One parameter row's height. */
  row: number
}

export const DEFAULT_NODE: NodeGeometry = { width: 160, header: 24, row: 20 }

export const GRAPH_VIEW = 'studio.graph'
export const TIMELINE_VIEW = 'studio.timeline'

const GRAPH = (id: string) => ({ type: 'graph', id })
const RUN = (id: string) => ({ type: 'run', id })

/**
 * The graph canvas. The layout's `viewport` is the pan in screen pixels and its `zoom` the scale,
 * so a node at (x, y) is at `(x, y) * zoom + pan + canvas origin` on screen.
 */
export function graphView(input: {
  graphId: string
  /** The acknowledged revision of the definition. */
  revision: number
  definition: GraphDefinition
  layout: GraphLayout
  /** The canvas on screen. */
  canvas: Box
  shown?: boolean
  node?: NodeGeometry
}): PresenceView {
  const node = input.node ?? DEFAULT_NODE
  const byId = new Map(input.definition.nodes.map((n) => [n.id, n]))
  const { zoom, x, y } = input.layout.viewport
  return {
    id: GRAPH_VIEW,
    shown: input.shown ?? true,
    viewport: input.canvas,
    transform: {
      scale: zoom,
      x: input.canvas.left + x,
      y: input.canvas.top + y,
    },
    revisionOf: (resource) =>
      resource.type === 'graph' && resource.id === input.graphId
        ? input.revision
        : undefined,
    locate: (_resource, locator: Locator): Box | undefined => {
      if (locator.kind !== 'node' && locator.kind !== 'parameter')
        return undefined
      const id = locator.kind === 'node' ? locator.id : locator.node
      const found = byId.get(id)
      const at = input.layout.positions[id]
      if (!found || !at) return undefined
      const params = Object.keys(found.params).sort()
      if (locator.kind === 'node')
        return {
          left: at.x,
          top: at.y,
          right: at.x + node.width,
          bottom: at.y + node.header + params.length * node.row,
        }
      const index = params.indexOf(locator.param)
      // A parameter the node does not have is not somewhere on it.
      if (index < 0) return undefined
      const top = at.y + node.header + index * node.row
      return {
        left: at.x,
        top,
        right: at.x + node.width,
        bottom: top + node.row,
      }
    },
  }
}

/** The run's timeline: ticks laid along a track, `from` at its left edge and `to` at its right. */
export function timelineView(input: {
  run: string
  /** The acknowledged revision of the run's record (its accepted input sequence). */
  revision: number
  from: string
  to: string
  track: Box
  shown?: boolean
}): PresenceView {
  const from = BigInt(input.from)
  const span = BigInt(input.to) - from
  const width = input.track.right - input.track.left
  return {
    id: TIMELINE_VIEW,
    shown: input.shown ?? true,
    viewport: input.track,
    transform: { scale: 1, x: 0, y: 0 },
    revisionOf: (resource) =>
      resource.type === 'run' && resource.id === input.run
        ? input.revision
        : undefined,
    locate: (_resource, locator: Locator): Box | undefined => {
      if (locator.kind !== 'moment' || locator.run !== input.run)
        return undefined
      const tick = BigInt(locator.tick)
      // A moment outside what the track covers is not at either end of it.
      if (tick < from || tick > from + span) return undefined
      const at =
        span === 0n
          ? input.track.left
          : input.track.left + (width * Number(tick - from)) / Number(span)
      return {
        left: at - 1,
        top: input.track.top,
        right: at + 1,
        bottom: input.track.bottom,
      }
    },
  }
}

/** The ticks a run has actually recorded: accepted inputs take effect at one, and the frame and the run sit at one. */
export function recordedTicks(
  run: Pick<RunViewState, 'accepted' | 'tick' | 'frame'>,
): Set<string> {
  const ticks = new Set<string>([run.tick])
  if (run.frame) ticks.add(run.frame.tick)
  for (const input of run.accepted) ticks.add(input.effectiveTick)
  return ticks
}

interface Who {
  agentId: string
  session: string
  refs?: TaskRefs
}

const base = (who: Who) => ({
  agentId: who.agentId,
  session: who.session,
  ...(who.refs ? { refs: who.refs } : {}),
})

export function nodeTarget(
  who: Who,
  graph: { id: string; revision: number },
  node: string,
): PresenceTarget {
  return {
    ...base(who),
    view: GRAPH_VIEW,
    resource: GRAPH(graph.id),
    revision: graph.revision,
    locator: { kind: 'node', id: node },
  }
}

export function parameterTarget(
  who: Who,
  graph: { id: string; revision: number },
  node: string,
  param: string,
): PresenceTarget {
  return {
    ...base(who),
    view: GRAPH_VIEW,
    resource: GRAPH(graph.id),
    revision: graph.revision,
    locator: { kind: 'parameter', node, param },
  }
}

/** A recorded moment, or undefined when the run never recorded that tick: a moment is not invented. */
export function momentTarget(
  who: Who,
  run: Pick<RunViewState, 'runId' | 'accepted' | 'tick' | 'frame'>,
  revision: number,
  tick: string,
): PresenceTarget | undefined {
  if (!recordedTicks(run).has(tick)) return undefined
  return {
    ...base(who),
    view: TIMELINE_VIEW,
    resource: RUN(run.runId),
    revision,
    locator: { kind: 'moment', run: run.runId, tick },
  }
}
