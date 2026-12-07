// SOURCING: none upstream — execution overlays of SPEC-THEOREM-SIMULATION-STUDIO-0.1 §9 and §11. Derived from ./run-view state (the run owner's last word) plus the per-element events the provider reports, each carrying run identity and sequence. A pulse exists only for an observed event; its duration is a presentation choice; with reduced motion or animation off the same state is conveyed with `pulse: false`. Nothing here changes the definition. REAL OWNER REQUIRED: per-node/edge run events come from a domain provider's event stream; ./run-view carries run lifecycle and frames only.

import type { GraphDefinition } from './graph'
import type { PresentationClock, RunViewState } from './run-view'

/** What a provider observed about one element of one run. */
export interface ElementEvent {
  runId: string
  /** The owner's sequence for this event; the identity a pulse is tied to. */
  seq: number
  /** A node id or an edge id of the definition the run is bound to. */
  element: string
  kind: 'started' | 'finished' | 'failed' | 'data'
  tick?: string
}

export interface ElementOverlay {
  element: string
  /** Last observed state of the element. */
  state: 'idle' | 'running' | 'done' | 'failed'
  /** The latest observed event, so a viewer can name the evidence. */
  last?: { runId: string; seq: number; kind: ElementEvent['kind'] }
  /** True only for an edge or node whose newest event is a data movement/transition and motion is allowed. */
  pulse: boolean
  /** Text identical with or without motion. */
  label: string
}

export interface OverlayView {
  runId: string
  /** Whether the run owner's stream is current; an overlay on a stale stream says so. */
  observation: RunViewState['observation']
  elements: readonly ElementOverlay[]
  /** Events not shown: another run, or an element the bound definition does not have. */
  ignored: readonly { seq: number; reason: string }[]
}

export function deriveOverlay(input: {
  definition: GraphDefinition
  run: Pick<RunViewState, 'runId' | 'observation'>
  events: readonly ElementEvent[]
  clock: Pick<PresentationClock, 'animation' | 'reducedMotion'>
}): OverlayView {
  const ids = new Set([
    ...input.definition.nodes.map((n) => n.id),
    ...input.definition.edges.map((e) => e.id),
  ])
  const latest = new Map<string, ElementEvent>()
  const ignored: { seq: number; reason: string }[] = []
  for (const e of [...input.events].sort((a, b) => a.seq - b.seq)) {
    if (e.runId !== input.run.runId) {
      ignored.push({ seq: e.seq, reason: `belongs to run ${e.runId}` })
    } else if (!ids.has(e.element)) {
      ignored.push({
        seq: e.seq,
        reason: `no element ${e.element} in the bound definition`,
      })
    } else latest.set(e.element, e)
  }
  const motion = input.clock.animation === 'on' && !input.clock.reducedMotion
  const elements: ElementOverlay[] = [...ids].sort().map((element) => {
    const e = latest.get(element)
    if (!e)
      return {
        element,
        state: 'idle',
        pulse: false,
        label: `${element}: no event observed`,
      }
    const state: ElementOverlay['state'] =
      e.kind === 'started' ? 'running' : e.kind === 'failed' ? 'failed' : 'done'
    return {
      element,
      state,
      last: { runId: e.runId, seq: e.seq, kind: e.kind },
      pulse: motion && e.kind === 'data',
      label: `${element}: ${e.kind} (run ${e.runId}, event ${e.seq})`,
    }
  })
  return {
    runId: input.run.runId,
    observation: input.run.observation,
    elements,
    ignored,
  }
}
