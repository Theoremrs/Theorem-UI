// SOURCING: none: Simulation Studio spec section 15 (a fork restores a checkpoint under the
// existing kind/version/executable/codec check, requires the restore capability, records its
// parent and never mutates the parent) and SIM-012, SIM-013. An incompatible checkpoint is
// refused with a named diagnostic; nothing here resumes or coerces.
import type {
  CheckpointRef,
  Digest,
  EngineRef,
  ObservationRef,
  RunRef,
} from '../../blocks/artifact-runtime'
import type { ForkRecord } from './manifest'

export type CompatibilityDiagnostic =
  | 'engine-kind'
  | 'engine-version'
  | 'executable-digest'
  | 'codec'
  | 'input-history'
  | 'blob-digest'
  | 'restore-unsupported'
  | 'unverified'

/** What a provider offers to restore into. */
export interface RestoreTarget {
  engine: Pick<EngineRef, 'kind' | 'version' | 'executable' | 'capabilities'>
  codec: { name: string; version: string }
  /** The digest of every input applied before the checkpoint, as the fork would replay it. */
  inputHistory: Digest
  /** When the blob has been read back: its actual digest. */
  blobDigest?: Digest
}

export interface Incompatible {
  diagnostic: CompatibilityDiagnostic
  detail: string
}

/** A refusal: an incompatibility, or a request that does not name this run's checkpoint. */
export interface ForkRefusal {
  diagnostic: CompatibilityDiagnostic | 'not-this-run'
  detail: string
}

/**
 * Every reason the checkpoint cannot be restored into the target; empty means
 * compatible. A checkpoint only hashed, never restored and compared, is
 * `unverified` and is not resumed from.
 */
export function checkCompatibility(
  checkpoint: CheckpointRef,
  target: RestoreTarget,
): Array<Incompatible> {
  const found: Array<Incompatible> = []
  const add = (diagnostic: CompatibilityDiagnostic, detail: string) =>
    found.push({ diagnostic, detail })
  if (checkpoint.engine.kind !== target.engine.kind)
    add('engine-kind', `${checkpoint.engine.kind} is not ${target.engine.kind}`)
  if (checkpoint.engine.version !== target.engine.version)
    add(
      'engine-version',
      `${checkpoint.engine.version} is not ${target.engine.version}`,
    )
  if (checkpoint.engine.executable !== target.engine.executable)
    add(
      'executable-digest',
      `${checkpoint.engine.executable ?? 'none'} is not ${target.engine.executable ?? 'none'}`,
    )
  if (
    checkpoint.codec.name !== target.codec.name ||
    checkpoint.codec.version !== target.codec.version
  )
    add(
      'codec',
      `${checkpoint.codec.name}@${checkpoint.codec.version} is not ${target.codec.name}@${target.codec.version}`,
    )
  if (checkpoint.inputHistory !== target.inputHistory)
    add('input-history', 'the inputs applied before the checkpoint differ')
  if (target.blobDigest !== undefined && target.blobDigest !== checkpoint.blob)
    add('blob-digest', 'the state read is not the blob the checkpoint names')
  if (!target.engine.capabilities.includes('restore'))
    add('restore-unsupported', 'the engine does not claim restore')
  if (checkpoint.verified !== 'restored')
    add(
      'unverified',
      'the checkpoint was hashed but never restored and compared',
    )
  return found
}

export type ForkOutcome =
  | { status: 'forked'; child: RunRef; record: ForkRecord }
  | { status: 'refused'; reasons: Array<ForkRefusal> }

/**
 * A new run that starts from `checkpoint` of `parent` with one stated change.
 * The parent is read, never written: the child is a different run with its own
 * id, naming the parent run, the moment, the change and the checkpoint.
 */
export function forkRun(input: {
  parent: RunRef
  checkpoint: CheckpointRef
  /** The parent moment the checkpoint was taken at. */
  at: ObservationRef
  target: RestoreTarget
  childId: string
  change: string
  /** Replaces named inputs in the child; the parent's are otherwise kept. */
  inputs?: Record<string, Digest>
}): ForkOutcome {
  const { parent, checkpoint, at, target, childId, change } = input
  const misplaced: Array<ForkRefusal> = []
  if (checkpoint.runId !== parent.id)
    misplaced.push({
      diagnostic: 'not-this-run',
      detail: `the checkpoint is of ${checkpoint.runId}`,
    })
  if (at.runId !== parent.id || at.index !== checkpoint.index)
    misplaced.push({
      diagnostic: 'not-this-run',
      detail: "the moment is not the checkpoint's",
    })
  if (childId === parent.id)
    misplaced.push({
      diagnostic: 'not-this-run',
      detail: 'a fork is a new run, not the parent',
    })
  if (change === '')
    misplaced.push({
      diagnostic: 'not-this-run',
      detail: 'a fork says what changed',
    })
  if (misplaced.length > 0) return { status: 'refused', reasons: misplaced }
  const reasons = checkCompatibility(checkpoint, target)
  if (reasons.length > 0) return { status: 'refused', reasons }
  const child: RunRef = {
    ...structuredClone(parent),
    id: childId,
    ...(input.inputs && { inputs: { ...parent.inputs, ...input.inputs } }),
    parent: {
      runId: parent.id,
      at: structuredClone(at),
      change,
      checkpoint: structuredClone(checkpoint),
    },
  }
  if (child.inputs === undefined) delete child.inputs
  return {
    status: 'forked',
    child,
    record: {
      parentRunId: parent.id,
      at: checkpoint.index,
      checkpoint: checkpoint.blob,
      change,
    },
  }
}
