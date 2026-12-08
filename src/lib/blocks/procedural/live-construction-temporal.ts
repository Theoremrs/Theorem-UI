// SOURCING: none — pure dispatch to existing ProceduralWorld owners; no upstream component applies
/**
 * The temporal and graph-component part of the canonical live construction
 * control (`app.control` `world.*`). The stage view's handler owns inspection,
 * parameter fences and prepared activation; this module answers the actions a
 * stateful graph adds: advancing, seeking and accepting input on the one
 * coordinator clock, and extracting a multi-node graph component.
 *
 * Every action goes through the world's own owners (`seekTick`,
 * `acceptTemporalInput`, `extractGraphComponent`), so an agent has no path
 * around their budgets, revision fences or digest checks.
 */
import { canonicalJson } from '@theorem/runtime'
import type { ComponentExtraction } from './graph-component'
import { materialSha256 } from './material-contract'
import type { ProceduralWorld } from './world'

/**
 * The part of a `world.*` request this module reads. The App library cannot
 * import the host, so this mirrors `LiveConstructionRequest` in
 * sandbox/protocol.ts, which is what the host sends.
 */
export interface TemporalControlRequest {
  readonly action: string
  readonly ticks?: number
  readonly tick?: number
  readonly nodeId?: string
  readonly event?: { readonly id: string; readonly tick: number; readonly value: number }
  readonly expectedRevision?: number
  readonly opType?: string
  readonly name?: string
  readonly version?: string
  readonly nodeIds?: ReadonlyArray<string>
  readonly inputs?: Record<string, unknown>
  readonly outputs?: Record<string, unknown>
  readonly parameters?: Record<string, unknown>
}

/** What the module answers; the shape of `LiveConstructionResult` in sandbox/protocol.ts. */
export interface TemporalControlResult {
  ok: boolean
  status: string
  reason?: string
  worldId?: string
  instanceId?: string
  revision?: number
  activeBindingRevision?: string
  stateDigest?: string
  data?: Record<string, unknown>
}

/** The most ticks one `world.advance` may ask for; larger runs seek instead. */
export const MAX_CONTROL_ADVANCE = 512

/** What `world.inspect` adds for a world with explicit state. */
export interface TemporalInspection {
  readonly tick: number
  readonly playing: boolean
  readonly fps: number
  readonly seed: number
  /** The checkpoint record's digest: it binds this session's revision and epoch. */
  readonly checkpointDigest: string
  /**
   * The committed state alone (graph, seed, tick and delay queues), so a
   * fresh process that reaches the same tick reports the same digest (R15).
   */
  readonly committedStateDigest: string
  readonly acceptedInputs: number
}

/** The temporal summary a stateful world reports, or null for a pure graph. */
export function inspectTemporal(world: ProceduralWorld): TemporalInspection | null {
  const tick = world.currentTick
  if (tick === null) return null
  const timeline = world.getTimeline()
  const checkpoint = world.exportTemporalCheckpoint()
  return {
    tick,
    playing: timeline.playing,
    fps: timeline.fps,
    seed: timeline.seed,
    checkpointDigest: checkpoint.digest,
    committedStateDigest: materialSha256(
      canonicalJson({ graphDigest: checkpoint.graphDigest, seed: checkpoint.seed, tick: checkpoint.tick, queues: checkpoint.queues }),
    ),
    acceptedInputs: checkpoint.inputs.length,
  }
}

const refused = (
  world: ProceduralWorld,
  status: string,
  reason: string,
): TemporalControlResult => ({
  ok: false,
  status,
  reason,
  worldId: world.worldId,
  instanceId: world.instanceId,
  revision: world.revision,
  activeBindingRevision: world.activeBindingRevision,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/**
 * Answers `advance`, `seek`, `input` and graph `extract_component` (one that
 * names `nodeIds`); returns undefined for any other action so the caller's own
 * owner answers it. `rerender` paints the committed frame after a tick moves.
 */
export function operateTemporal(
  world: ProceduralWorld,
  request: TemporalControlRequest,
  rerender: () => unknown,
): TemporalControlResult | undefined {
  switch (request.action) {
    case 'advance':
    case 'seek': {
      const current = world.currentTick
      if (current === null)
        return refused(world, 'invalid', 'This construction has no explicit state to advance.')
      if (
        request.expectedRevision !== undefined &&
        request.expectedRevision !== world.revision
      )
        return refused(
          world,
          'stale',
          `Expected revision ${request.expectedRevision}; the construction is at ${world.revision}.`,
        )
      let target: number
      if (request.action === 'advance') {
        const ticks = request.ticks ?? 1
        if (!Number.isSafeInteger(ticks) || ticks < 1 || ticks > MAX_CONTROL_ADVANCE)
          return refused(world, 'invalid', `world.advance takes 1 to ${MAX_CONTROL_ADVANCE} ticks.`)
        target = current + ticks
      } else {
        if (request.tick === undefined || !Number.isSafeInteger(request.tick) || request.tick < 0)
          return refused(world, 'invalid', 'world.seek requires a non-negative integer tick.')
        target = request.tick
      }
      try {
        world.seekTick(target)
      } catch (error) {
        // A failed tick commits nothing: the last committed state stands.
        return refused(world, 'refused', message(error))
      }
      const renderer = rerender()
      return {
        ok: true,
        status: 'applied',
        worldId: world.worldId,
        instanceId: world.instanceId,
        revision: world.revision,
        activeBindingRevision: world.activeBindingRevision,
        stateDigest: world.getLatestEvaluation().stateDigest,
        data: { temporal: inspectTemporal(world), renderer },
      }
    }
    case 'input': {
      const event = request.event
      if (!event || typeof request.nodeId !== 'string')
        return refused(world, 'invalid', 'world.input requires nodeId and event {id, tick, value}.')
      if (request.expectedRevision === undefined)
        return refused(world, 'invalid', 'world.input requires expectedRevision.')
      try {
        const status = world.acceptTemporalInput(
          { ...event, nodeId: request.nodeId },
          request.expectedRevision,
        )
        return {
          ok: true,
          status,
          worldId: world.worldId,
          instanceId: world.instanceId,
          revision: world.revision,
          activeBindingRevision: world.activeBindingRevision,
          data: { temporal: inspectTemporal(world) },
        }
      } catch (error) {
        return refused(world, 'refused', message(error))
      }
    }
    case 'extract_component': {
      if (!request.nodeIds) return undefined
      if (
        !request.opType ||
        !request.name ||
        !isRecord(request.inputs) ||
        !isRecord(request.outputs)
      )
        return refused(
          world,
          'invalid',
          'A graph component needs opType (its id), name, nodeIds, inputs and outputs.',
        )
      // The world's extractor validates every exposure; the shape here is only carried.
      const extraction = {
        id: request.opType,
        version: request.version ?? '1.0.0',
        label: request.name,
        nodeIds: request.nodeIds,
        inputs: request.inputs,
        outputs: request.outputs,
        ...(isRecord(request.parameters) && { parameters: request.parameters }),
      } as unknown as ComponentExtraction
      try {
        const component = world.extractGraphComponent(extraction)
        return {
          ok: true,
          status: 'extracted',
          worldId: world.worldId,
          instanceId: world.instanceId,
          revision: world.revision,
          data: { component },
        }
      } catch (error) {
        return refused(world, 'refused', message(error))
      }
    }
    default:
      return undefined
  }
}
