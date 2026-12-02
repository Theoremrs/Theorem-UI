// SOURCING: none: what an acknowledged save promises (TR-16, SPEC 10.1). The
// layer keeps nothing of its own: a construction is written where every other
// durable artifact is — the artifact store's runs, its chunks and blobs
// (src/lib/theorem/artifact-store.ts) — reached through the App bridge's
// artifacts surface (`src/lib/blocks/bridge.ts` AppArtifacts, which
// src/lib/theorem/app-artifacts.ts implements over `trusted` CSRF + idempotent
// chunk writes).
//
// A construction log is one run of domain `x-construction`: each observation is
// the whole scene at one construction revision, as canonical JSON, with the
// digest the store checks it against. One observation per edit — never one per
// rendered frame — and a save that changed nothing writes nothing. What a reopen
// reads is the newest acknowledged observation, re-checked against its own digest
// and read by each object's codec; a state no codec can read is refused whole,
// with the store untouched and the last good state named.
import {
  ARTIFACT_RUNTIME_SCHEMA,
  canonicalJson,
  digestBytes,
} from '@theorem/runtime'
import type {
  ArtifactSourceRef,
  Digest,
  EngineRef,
  IntegerText,
  ObservationRef,
  RunRef,
} from '@theorem/runtime'
import type {
  AnyDefinition,
  DefinitionRef,
  ExtractedDefinition,
  PhysicalConstraint,
  Relationship,
  SignalConnection,
  VisualContainment,
} from './types'
import type { StoredState } from './codec'
import { readState, writeState } from './codec'
import { Construction } from './construction'
import type { DurableTombstone, RestoredObject } from './construction'
import { refusalReason, refuse } from './refusal'
import type { Reason } from './refusal'

/** The count a construction log's observations are in: the construction revision. */
export const CONSTRUCTION_DOMAIN = 'x-construction'

/** The version a written construction is in. */
export const CONSTRUCTION_SCHEMA = 'theorem.construction/1'

/**
 * One observation as the durable store keeps it: its place, its time, the digest
 * of its state, and — so the moment can be read back once the page is gone — the
 * state's own canonical JSON text.
 */
export interface SavedObservation {
  index: string
  time: string
  stateDigest: string
  state?: string
}

/**
 * The durable store, as the App bridge offers it: `artifacts.record` appends
 * observations to a run's log and answers once the store has taken them,
 * `artifacts.run` reads a run back with every chunk checked. The bridge's
 * implementation is adopted unchanged; this is the shape of it.
 */
export interface DurableStore {
  record: (
    /** The run, as the bridge takes it: the JSON the store keeps. */
    run: Record<string, unknown>,
    domain: string,
    observations: Array<SavedObservation>,
  ) => Promise<{ through: string | null }>
  run: (id: string) => Promise<{
    observations: Array<SavedObservation & { domain: string }>
  }>
}

/** Whether the scene as it stands is known to be kept. */
export type PersistenceStatus = 'committed' | 'pending' | 'failed'

/** What a save promises: the run and moment the state is held under. */
export interface SaveReceipt {
  status: 'committed'
  at: ObservationRef
  /** The construction revision that was written. */
  revision: IntegerText
}

/**
 * The run one construction is recorded in. It is a log, not an execution: it
 * claims no engine capability and no reproducibility beyond `recorded`, and it
 * names no source — the artifact revision that runs reads it names that, so a
 * presentation revision does not make this record a different one.
 */
export function constructionRun(given: { artifact: string }): RunRef {
  const engine: EngineRef = {
    kind: 'theorem.construction-log',
    version: '1',
    adapter: { schema: 'theorem.artifact-sdk/1', version: '1' },
    observation: { schema: CONSTRUCTION_SCHEMA, version: '1' },
    capabilities: [],
  }
  return {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    id: `construction:${given.artifact}`,
    engine,
    domains: [CONSTRUCTION_DOMAIN],
    reproducibility: 'recorded',
  }
}

/** A construction as it is written: every object at one revision, in its codec's state. */
export interface ConstructionSnapshot {
  schema: typeof CONSTRUCTION_SCHEMA
  /** The artifact the construction belongs to. */
  artifact: string
  /** The construction revision all of it is at. */
  revision: IntegerText
  objects: Array<{
    id: string
    definition: DefinitionRef
    slot: string
    revision: IntegerText
    state: StoredState
  }>
  /**
   * The identities the scene has taken out (TR-04). Written so a reopened scene
   * still refuses to reuse one, and so a reference to a deleted object is
   * answered as deleted rather than as never having been there. Left out when
   * the scene has none, so a scene that never deleted anything writes what it
   * always did.
   */
  tombstones?: Array<DurableTombstone>
  /**
   * The definitions an extract act saved, as declared: a reopened scene derives
   * them from this and the member definitions it is given, never from a second
   * copy of their code.
   */
  definitions?: Array<ExtractedDefinition>
  /**
   * The scene's three graphs, kept distinct and written only when it has one: a
   * tie is what makes two objects one thing, so a save that dropped it would
   * reopen a scene the person never built. Left out when the scene has none, so
   * a scene that never joined anything writes what it always did.
   */
  relationships?: {
    containment: Array<VisualContainment>
    constraints: Array<PhysicalConstraint>
    connections: Array<SignalConnection>
  }
}

/**
 * The scene as it would be written now: taken in one synchronous read, so what
 * is written is one coherent revision — never one object before an edit and
 * another after it.
 */
export function snapshotOf(
  construction: Construction,
  artifact: string,
): ConstructionSnapshot {
  const tombstones = construction.tombstones()
  const definitions = construction.extracted()
  const relationships = {
    containment: construction.containment(),
    constraints: construction.constraints(),
    connections: construction.connections(),
  }
  const sceneJoined =
    relationships.containment.length +
      relationships.constraints.length +
      relationships.connections.length >
    0
  return {
    schema: CONSTRUCTION_SCHEMA,
    artifact,
    revision: construction.revision,
    objects: construction.durableObjects(),
    ...(tombstones.length > 0 && { tombstones }),
    ...(definitions.length > 0 && { definitions }),
    ...(sceneJoined && { relationships }),
  }
}

/** A written scene's three graphs, as a scene reads them back: one list, kept distinct. */
function relationshipsOf(
  written: NonNullable<ConstructionSnapshot['relationships']>,
): Array<Relationship> {
  return [
    ...written.containment,
    ...written.constraints,
    ...written.connections,
  ]
}

/** What a reopened scene needs to keep saving where the last page left off. */
export interface ResumePoint {
  /** How many observations the run already holds. */
  observations: IntegerText
  /** The newest acknowledged construction revision. */
  revision: IntegerText
}

/**
 * One construction's saves. Every accepted edit marks the scene pending and
 * writes it once, at that boundary; `commit` writes the state as it stands now
 * (and writes nothing when that is already kept); a write that fails leaves the
 * last acknowledged revision named and asks to be retried, never claims success.
 */
export class DurableConstruction {
  private readonly run: RunRef
  private next: bigint
  private written: Digest | undefined
  private acknowledgedRevision: IntegerText | undefined
  private statusNow: PersistenceStatus = 'committed'
  private last: SaveReceipt | undefined
  private serial: Promise<unknown> = Promise.resolve()
  private settledNow: Promise<void> = Promise.resolve()
  private readonly stop: () => void

  constructor(
    private readonly given: {
      construction: Construction
      store: DurableStore
      /** The artifact the construction belongs to: the run's identity. */
      artifact: string
      /** Where an earlier page left the log (`reopenConstruction` answers it). */
      resume?: ResumePoint
    },
  ) {
    this.run = constructionRun({ artifact: given.artifact })
    this.next = given.resume ? BigInt(given.resume.observations) : 0n
    this.acknowledgedRevision = given.resume?.revision
    // A construction commit is a meaningful boundary (SPEC 10.1): each accepted
    // edit is written, and a gesture's previews never are, because they are not
    // edits at all.
    this.stop = given.construction.subscribe(() => {
      this.statusNow = 'pending'
      this.settledNow = this.commit().then(
        () => undefined,
        () => undefined,
      )
    })
    if (given.resume) {
      // The scene was read from this log: what it is at is already acknowledged.
      this.statusNow = 'committed'
    } else {
      // A scene that was acted on before this writer existed still has to be
      // kept: what has not been written is pending until it is.
      this.statusNow = 'pending'
      this.settledNow = this.commit().then(
        () => undefined,
        () => undefined,
      )
    }
  }

  /** Whether the scene as it stands is kept, waiting to be, or failed to be. */
  get status(): PersistenceStatus {
    return this.statusNow
  }

  /** The newest revision the store has answered for. */
  get acknowledged(): IntegerText | undefined {
    return this.acknowledgedRevision
  }

  /**
   * The write an edit started, as it settles: it never rejects, because a
   * failure is `status` — what a person is shown is a badge, not a stack.
   */
  saved(): Promise<void> {
    return this.settledNow
  }

  /**
   * Writes the construction as it stands now, and answers when the store has it.
   * The state is taken when this is called, not when its turn to write comes, so
   * two edits in a burst are two observations and never a merged one.
   */
  commit(): Promise<SaveReceipt> {
    const snapshot = snapshotOf(this.given.construction, this.given.artifact)
    const write = this.serial.then(
      () => this.writeNow(snapshot),
      () => this.writeNow(snapshot),
    )
    this.serial = write.catch(() => undefined)
    return write
  }

  /** Stops writing on edits; a save already in flight still finishes. */
  dispose(): void {
    this.stop()
  }

  private async writeNow(snapshot: ConstructionSnapshot): Promise<SaveReceipt> {
    const state = canonicalJson(snapshot)
    const stateDigest = await digestBytes(new TextEncoder().encode(state))
    if (stateDigest === this.written && this.last) {
      // Nothing has changed since the last acknowledged write.
      this.statusNow = 'committed'
      return this.last
    }
    const index = String(this.next)
    const time = snapshot.revision
    try {
      const answer = await this.given.store.record(
        // The bridge takes the run as the JSON it keeps.
        { ...this.run },
        CONSTRUCTION_DOMAIN,
        [{ index, time, stateDigest, state }],
      )
      if (answer.through !== index)
        throw refuse(
          'unacknowledged',
          `The store answered ${String(answer.through)} where observation ${index} was written.`,
        )
    } catch (error) {
      this.statusNow = 'failed'
      throw error
    }
    this.next += 1n
    this.written = stateDigest
    this.acknowledgedRevision = time
    this.statusNow = 'committed'
    this.last = {
      status: 'committed',
      at: {
        schema: ARTIFACT_RUNTIME_SCHEMA,
        runId: this.run.id,
        index,
        domain: CONSTRUCTION_DOMAIN,
        time,
        stateDigest,
      },
      revision: time,
    }
    return this.last
  }
}

/** What reopening one construction found. */
export type Reopened =
  | {
      status: 'opened'
      /** The scene at its newest acknowledged revision, ready to be acted on. */
      construction: Construction
      /** The moment it was read from. */
      at: ObservationRef
      /** What each object's codec had to migrate to read it. */
      migrations: Array<{ object: string; from: string; to: string }>
      /** Where a new save continues. */
      resume: ResumePoint
    }
  | {
      status: 'refused'
      reason: Reason
      /** The moment that was to be read, when one was found. */
      at?: ObservationRef
    }

/**
 * Reads a construction from the store alone: another page, another session, or
 * a runner that never had the page at all. Every object is read by its own
 * codec, migrated where the codec declares how; a scene any part of which cannot
 * be read is refused whole, with the reason and the store untouched.
 */
export async function reopenConstruction(given: {
  store: DurableStore
  /** The construction log's run. */
  runId: string
  /** The artifact's definitions as its author declares them now. */
  definitions: ReadonlyArray<AnyDefinition>
  /**
   * Registers the artifact's semantic operations on the reopened scene (its own
   * `define` takes each with its argument types). An object opened without them
   * is inspectable and not actable on, which is the caller's call to make.
   */
  register?: (construction: Construction) => void
  /** The artifact revision the reopened scene's calls keep results under. */
  source: ArtifactSourceRef
}): Promise<Reopened> {
  const definitions = new Map(
    given.definitions.map((definition) => [definition.id, definition]),
  )
  const held = await given.store.run(given.runId)
  const newest = held.observations.at(-1)
  if (!newest)
    return {
      status: 'refused',
      reason: {
        code: 'nothing-kept',
        message: `Run ${given.runId} holds no construction observation.`,
      },
    }
  const at: ObservationRef = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    runId: given.runId,
    index: newest.index,
    domain: CONSTRUCTION_DOMAIN,
    time: newest.time,
    stateDigest: newest.stateDigest as Digest,
  }
  if (newest.state === undefined)
    return {
      status: 'refused',
      at,
      reason: {
        code: 'no-state',
        message: `Observation ${newest.index} of ${given.runId} does not keep its state.`,
      },
    }
  const digest = await digestBytes(new TextEncoder().encode(newest.state))
  if (digest !== newest.stateDigest)
    return {
      status: 'refused',
      at,
      reason: {
        code: 'state-mismatch',
        message: `Observation ${newest.index} holds a state that is not the one its digest names.`,
      },
    }
  let parsed: unknown
  try {
    parsed = JSON.parse(newest.state)
  } catch (error) {
    return {
      status: 'refused',
      at,
      reason: refusalReason(error, 'unreadable-state'),
    }
  }
  // What was read is a value, not a construction: its schema and its object
  // list are checked before anything reads it as one.
  const written = (parsed ?? {}) as { schema?: unknown; objects?: unknown }
  if (written.schema !== CONSTRUCTION_SCHEMA)
    return {
      status: 'refused',
      at,
      reason: {
        code: 'schema-unknown',
        message: `This construction is written as ${String(written.schema)}, not ${CONSTRUCTION_SCHEMA}.`,
      },
    }
  if (!Array.isArray(written.objects))
    return {
      status: 'refused',
      at,
      reason: {
        code: 'unreadable-state',
        message: `Construction ${given.runId} does not hold a list of objects.`,
      },
    }
  const snapshot = parsed as ConstructionSnapshot
  const restore: Array<RestoredObject> = []
  const migrations: Array<{ object: string; from: string; to: string }> = []
  for (const object of snapshot.objects) {
    // A definition is found by its id: the version a scene was written at is
    // provenance, and the state's own codec is what says whether this version
    // can read it (a version that cannot refuses, below, rather than guessing).
    const definition = definitions.get(object.definition.id)
    if (!definition)
      return {
        status: 'refused',
        at,
        reason: {
          code: 'unknown-definition',
          message: `${object.id} is ${object.definition.id}@${object.definition.version}, which this artifact does not have.`,
        },
      }
    const read = readState(definition.state.codec, object.state)
    if (read.status === 'refused')
      return {
        status: 'refused',
        at,
        reason: {
          ...read.reason,
          code: read.reason.code,
          message: `${object.id}: ${read.reason.message}`,
        },
      }
    if (read.status === 'migrated')
      migrations.push({ object: object.id, from: read.from, to: read.to })
    restore.push({
      id: object.id,
      definition: { id: definition.id, version: definition.version },
      slot: object.slot,
      revision: object.revision,
      // The restore reads a state in its codec's CURRENT form: what an older
      // version was has been migrated above, and nothing is written back.
      state: writeState(definition.state.codec, read.state).value,
    })
  }
  const construction = new Construction({
    definitions: given.definitions,
    source: given.source,
    revision: snapshot.revision,
    restore,
    // What the scene had taken out and saved stays taken out and saved: a
    // reopened scene does not hand an identity to a new object.
    ...(snapshot.tombstones && { retired: snapshot.tombstones }),
    ...(snapshot.definitions && { declare: snapshot.definitions }),
    ...(snapshot.relationships && {
      related: relationshipsOf(snapshot.relationships),
    }),
  })
  given.register?.(construction)
  return {
    status: 'opened',
    construction,
    at,
    migrations,
    resume: {
      observations: String(held.observations.length),
      revision: snapshot.revision,
    },
  }
}
