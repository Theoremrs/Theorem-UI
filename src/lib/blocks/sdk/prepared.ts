// SOURCING: none: a prepared edit (SPEC 5.3/5.4, TR-08) — the edits a caller
// means to make, named by the identities and revisions it saw — and what
// happens when the scene moved under it. There is no merge here and no overwrite:
// a prepared edit either still names what is here and is applied through the one
// validated path, or it is refused with every change named, and the caller keeps
// it, retries it, or applies it on a fork of the scene.
//
// Preparation adds no authority. It reads the construction's own discovery
// (`describe`), its own validation (`verdict`) and its own dispatch, and the fork
// it can offer is a `RunRef` whose `parent` is the moment it branched from —
// `artifact-runtime`'s own branch record, not a second history.
import type { IntegerText, ObservationRef, RunRef } from '@theorem/runtime'
import type { Construction } from './construction'
import { scopeOf, semanticDescriptor } from './operations'
import type { Receipt, SemanticRequest } from './operations'
import { refuse } from './refusal'
import type { Reason } from './refusal'
import { SDK_SCHEMA, sameObject } from './types'
import type { DefinitionRef, Effect, ObjectRef } from './types'

/**
 * How the effect classes rank when a prepared edit reports its own: the narrowest
 * to the widest. The order is for reporting what the whole edit is, never for
 * policy — what each act persists and undoes is `EFFECTS`'.
 */
const RANK: ReadonlyArray<Effect> = [
  'presentation',
  'observation',
  'intervention',
  'construction',
]

/** One act of a prepared edit, as it was prepared: what it names and what it saw. */
export interface PreparedAct {
  name: string
  /** The identity it names. */
  target: ObjectRef
  scope: 'object' | 'new-object'
  /** The definition version it expects the identity to carry. */
  definition: DefinitionRef
  /** The revision the target was at; absent for an identity that is not here yet. */
  expectedRevision?: IntegerText
  effect: Effect
  /** The call it will make, with the revision it saw already named. */
  request: SemanticRequest<unknown>
}

/**
 * An edit, prepared: the acts, the identities they name, the revisions they saw,
 * the definitions they rely on and what class of change the whole is (TR-08).
 */
export interface PreparedEdit {
  schema: typeof SDK_SCHEMA
  /** The construction revision it was prepared at. */
  at: IntegerText
  acts: ReadonlyArray<PreparedAct>
  /** Every identity it names, once each. */
  targets: ReadonlyArray<ObjectRef>
  /** The definitions it relies on, at the versions it was prepared against. */
  dependencies: ReadonlyArray<DefinitionRef>
  /** The class of the whole: the widest of its acts. */
  effect: Effect
}

/** What preparing an edit answered. */
export type Preparation =
  | { status: 'prepared'; prepared: PreparedEdit }
  | {
      status: 'refused'
      reason: Reason
      /** The act that could not be prepared, when it was one. */
      act?: { name: string; target: ObjectRef }
    }

/** One thing that changed under a prepared edit. */
export interface ConflictChange {
  /** The identity it is about, when it is one an act names. */
  target?: ObjectRef
  /** The definition it is about, when it is one the edit relies on. */
  definition?: DefinitionRef
  why:
    | 'stale-revision'
    | 'deleted-target'
    | 'missing-target'
    | 'identity-taken'
    | 'incompatible-version'
    | 'changed-dependency'
    | 'missing-dependency'
  /** What the edit expected. */
  expected?: string
  /** What it found instead. */
  found?: string
}

/**
 * Why a prepared edit cannot be applied, and what a caller may do instead
 * (TR-08: no silent merge).
 */
export interface Conflict {
  /** The construction revision it was applied at. */
  at: IntegerText
  changed: ReadonlyArray<ConflictChange>
  /** What it will not do: a merge that keeps both sides of a change to one thing. */
  resolution: 'none'
  /** What a caller can do instead: prepare it again, or apply it on a fork. */
  alternatives: ReadonlyArray<'retry' | 'fork'>
  message: string
}

/** What a prepared edit did, or why it did nothing. */
export type PreparedOutcome =
  | {
      outcome: 'accepted'
      /** The receipts, one per act, in the order the acts were made. */
      acts: ReadonlyArray<Receipt>
      revision: IntegerText
    }
  | {
      outcome: 'superseded'
      conflict: Conflict
      /** Nothing, unless an act landed before the change was seen. */
      applied: ReadonlyArray<Receipt>
    }
  | {
      outcome: 'rejected'
      refusal: Reason
      act: { name: string; target: ObjectRef }
      /** What landed before the refusal, so a caller sees exactly what it has. */
      applied: ReadonlyArray<Receipt>
    }

/**
 * Prepares an edit: reads the scene through the construction's own discovery, and
 * names what it saw. Nothing is applied, and nothing is kept.
 *
 * Refused here, with its own outcome: an identity that was taken out, one that is
 * not here, an identity already taken (for an act that makes one), a definition
 * version this construction does not have, a revision the caller expected that
 * has already moved, and two acts that name the same identity (one prepared edit
 * changes each thing once, so applying it can never argue with itself).
 */
export function prepare(given: {
  construction: Construction
  acts: ReadonlyArray<{ name: string; request: SemanticRequest }>
  /**
   * What else the edit relies on besides the identities it names: a definition
   * an act's meaning depends on, checked again before it is applied.
   */
  dependsOn?: ReadonlyArray<DefinitionRef>
}): Preparation {
  const { construction } = given
  if (given.acts.length === 0)
    return {
      status: 'refused',
      reason: {
        code: 'empty-edit',
        message: 'A prepared edit names at least one act.',
      },
    }
  const acts: Array<PreparedAct> = []
  const seen = new Set<string>()
  const definitions = new Map<string, DefinitionRef>()
  let effect: Effect = 'presentation'
  for (const act of given.acts) {
    const descriptor = semanticDescriptor(construction.operations, act.name)
    if (!descriptor)
      return {
        status: 'refused',
        act: { name: act.name, target: act.request.target },
        reason: construction.operations.describe(act.name)
          ? {
              code: 'not-semantic',
              message: `${act.name} is not actable on an object: it declares no effect.`,
            }
          : {
              code: 'unknown-operation',
              message: `No operation is named ${act.name}.`,
            },
      }
    if (seen.has(act.request.target.id))
      return {
        status: 'refused',
        act: { name: act.name, target: act.request.target },
        reason: {
          code: 'overlapping-targets',
          message: `${act.request.target.id} is named twice: one prepared edit changes each identity once.`,
        },
      }
    seen.add(act.request.target.id)
    const scope = scopeOf(descriptor)
    const resolution = construction.resolve(act.request.target.id)
    let expectedRevision: IntegerText | undefined
    if (scope === 'new-object') {
      if (resolution.status !== 'unknown')
        return {
          status: 'refused',
          act: { name: act.name, target: act.request.target },
          reason: {
            code: 'identity-taken',
            message:
              resolution.status === 'deleted'
                ? `${act.request.target.id} was taken out of this construction; an identity is never reused.`
                : `${act.request.target.id} is already an object of this construction; an identity is never reused.`,
          },
        }
      if (act.request.expectedRevision !== undefined)
        return {
          status: 'refused',
          act: { name: act.name, target: act.request.target },
          reason: {
            code: 'unexpected-revision',
            message: `${act.request.target.id} is not here yet, so there is no revision to expect.`,
          },
        }
    } else {
      if (resolution.status === 'deleted')
        return {
          status: 'refused',
          act: { name: act.name, target: act.request.target },
          reason: {
            code: 'deleted-target',
            message: `${act.request.target.id} was taken out of this construction at revision ${resolution.tombstone.at}.`,
            detail: resolution.tombstone,
          },
        }
      if (resolution.status === 'unknown')
        return {
          status: 'refused',
          act: { name: act.name, target: act.request.target },
          reason: {
            code: 'missing-target',
            message: `There is no object ${act.request.target.id}.`,
          },
        }
      const held = resolution.object
      if (
        act.request.expectedRevision !== undefined &&
        act.request.expectedRevision !== held.revision
      )
        return {
          status: 'refused',
          act: { name: act.name, target: act.request.target },
          reason: {
            code: 'stale-revision',
            message: `${held.id} is at revision ${held.revision}, not the ${act.request.expectedRevision} the caller expected.`,
            detail: {
              expected: act.request.expectedRevision,
              revision: held.revision,
            },
          },
        }
      expectedRevision = held.revision
    }
    const definition = construction.definition(act.request.target.definition.id)
    if (!definition)
      return {
        status: 'refused',
        act: { name: act.name, target: act.request.target },
        reason: {
          code: 'missing-dependency',
          message: `This construction has no definition ${act.request.target.definition.id}.`,
        },
      }
    if (definition.version !== act.request.target.definition.version)
      return {
        status: 'refused',
        act: { name: act.name, target: act.request.target },
        reason: {
          code: 'incompatible-version',
          message: `${act.request.target.definition.id} is here at version ${definition.version}, not the ${act.request.target.definition.version} the act expects.`,
          detail: {
            expected: act.request.target.definition.version,
            version: definition.version,
          },
        },
      }
    definitions.set(definition.id, {
      id: definition.id,
      version: definition.version,
    })
    acts.push({
      name: act.name,
      target: act.request.target,
      scope,
      definition: { id: definition.id, version: definition.version },
      ...(expectedRevision !== undefined && { expectedRevision }),
      effect: descriptor.effect,
      request: {
        ...structuredClone(act.request),
        ...(expectedRevision !== undefined && { expectedRevision }),
      },
    })
    if (RANK.indexOf(descriptor.effect) > RANK.indexOf(effect))
      effect = descriptor.effect
  }
  for (const dependency of given.dependsOn ?? []) {
    const definition = construction.definition(dependency.id)
    if (!definition)
      return {
        status: 'refused',
        reason: {
          code: 'missing-dependency',
          message: `This construction has no definition ${dependency.id}.`,
        },
      }
    if (definition.version !== dependency.version)
      return {
        status: 'refused',
        reason: {
          code: 'changed-dependency',
          message: `${dependency.id} is here at version ${definition.version}, not the ${dependency.version} the edit relies on.`,
          detail: { expected: dependency.version, version: definition.version },
        },
      }
    definitions.set(definition.id, {
      id: definition.id,
      version: definition.version,
    })
  }
  return {
    status: 'prepared',
    prepared: {
      schema: SDK_SCHEMA,
      at: construction.revision,
      acts,
      targets: acts.map((act) => act.target),
      dependencies: [...definitions.values()].sort((a, b) =>
        a.id.localeCompare(b.id),
      ),
      effect,
    },
  }
}

/**
 * Whether a prepared edit still names what is here (TR-08). Every change is
 * named at once, so a caller sees all of what moved rather than the first.
 */
export function conflictOf(
  prepared: PreparedEdit,
  construction: Construction,
): Conflict | undefined {
  const changed: Array<ConflictChange> = []
  // The edit's basis is the construction revision it was prepared at. While
  // that is still the one in force, nothing in the model moved: a presentation
  // change (a selection, a camera) is not a change to what this edit does.
  const modelMoved = construction.revision !== prepared.at
  for (const act of prepared.acts) {
    const resolution = construction.resolve(act.target.id)
    if (act.scope === 'new-object') {
      if (resolution.status !== 'unknown')
        changed.push({
          target: act.target,
          why:
            resolution.status === 'deleted'
              ? 'deleted-target'
              : 'identity-taken',
          ...(resolution.status === 'held' && {
            found: resolution.object.revision,
          }),
        })
    } else if (resolution.status === 'deleted') {
      changed.push({
        target: act.target,
        why: 'deleted-target',
        ...(act.expectedRevision && { expected: act.expectedRevision }),
        found: resolution.tombstone.revision,
      })
    } else if (resolution.status === 'unknown') {
      changed.push({ target: act.target, why: 'missing-target' })
    } else {
      const held = resolution.object
      if (!sameObject({ id: held.id, definition: held.definition }, act.target))
        changed.push({
          target: act.target,
          why: 'incompatible-version',
          expected: act.definition.version,
          found: held.definition.version,
        })
      if (
        modelMoved &&
        act.expectedRevision !== undefined &&
        held.revision !== act.expectedRevision
      )
        changed.push({
          target: act.target,
          why: 'stale-revision',
          expected: act.expectedRevision,
          found: held.revision,
        })
    }
  }
  for (const dependency of prepared.dependencies) {
    const definition = construction.definition(dependency.id)
    if (!definition)
      changed.push({ definition: dependency, why: 'missing-dependency' })
    else if (definition.version !== dependency.version)
      changed.push({
        definition: dependency,
        why: 'changed-dependency',
        expected: dependency.version,
        found: definition.version,
      })
  }
  if (changed.length === 0) return undefined
  return {
    at: construction.revision,
    changed,
    resolution: 'none',
    alternatives: ['retry', 'fork'],
    message: `The scene changed under this edit: ${changed
      .map((change) =>
        change.target
          ? `${change.target.id} (${change.why}${change.expected ? `, expected ${change.expected}` : ''}${change.found ? `, found ${change.found}` : ''})`
          : `${change.definition?.id} (${change.why})`,
      )
      .join('; ')}. Nothing was applied.`,
  }
}

/**
 * Applies a prepared edit through the one validated path (TR-02/TR-08): nothing
 * is merged, nothing overwrites a newer accepted revision, and a conflict is
 * answered with every change named rather than with a first failure.
 */
export async function applyPrepared(given: {
  prepared: PreparedEdit
  construction: Construction
}): Promise<PreparedOutcome> {
  const { prepared, construction } = given
  const conflict = conflictOf(prepared, construction)
  if (conflict) return { outcome: 'superseded', conflict, applied: [] }
  // Every act is checked against the same rules dispatch applies, before any of
  // them changes anything, so a prepared edit that cannot be made changes
  // nothing at all.
  for (const act of prepared.acts) {
    const verdict = construction.verdict(
      act.name,
      requestAt(act, construction, prepared),
    )
    if (verdict.ok) continue
    if (verdict.outcome === 'superseded')
      return {
        outcome: 'superseded',
        conflict: {
          at: construction.revision,
          changed: [{ target: act.target, why: 'stale-revision' }],
          resolution: 'none',
          alternatives: ['retry', 'fork'],
          message: `The scene changed under this edit: ${act.target.id}. Nothing was applied.`,
        },
        applied: [],
      }
    return {
      outcome: 'rejected',
      refusal: verdict.reason,
      act: { name: act.name, target: act.target },
      applied: [],
    }
  }
  const receipts: Array<Receipt> = []
  for (const act of prepared.acts) {
    const receipt = await construction.dispatch(
      act.name,
      requestAt(act, construction, prepared),
    )
    if (receipt.outcome === 'accepted') {
      receipts.push(receipt)
      continue
    }
    // A change that arrived between the check and this act is named with what
    // already landed, so nothing is hidden from the caller.
    if (receipt.outcome === 'superseded')
      return {
        outcome: 'superseded',
        conflict: {
          at: construction.revision,
          changed: [
            {
              target: act.target,
              why: 'stale-revision',
              ...(act.expectedRevision && { expected: act.expectedRevision }),
            },
          ],
          resolution: 'none',
          alternatives: ['retry', 'fork'],
          message: `The scene changed while this edit was applied: ${act.target.id}. ${receipts.length} act(s) landed before it.`,
        },
        applied: receipts,
      }
    return {
      outcome: 'rejected',
      refusal: receipt.refusal ?? {
        code: 'refused',
        message: `${act.name} was ${receipt.outcome}.`,
      },
      act: { name: act.name, target: act.target },
      applied: receipts,
    }
  }
  return {
    outcome: 'accepted',
    acts: receipts,
    revision: construction.revision,
  }
}

/**
 * The log run a fork is written in: `artifact-runtime`'s own branch record, a run
 * whose `parent` names the run and the moment it forked at (TR-08: a prepared
 * edit that found the scene changed is applied on a fork, never over the newer
 * revision it found).
 */
export function forkRun(given: {
  from: RunRef
  at: ObservationRef
  /** What the branch is for, in a sentence: the edit it carries. */
  change: string
  /** Its own name, under the run it forked from. */
  branch: string
}): RunRef {
  if (!given.branch) throw refuse('branch-unnamed', 'A fork names its branch.')
  return {
    ...structuredClone(given.from),
    id: `${given.from.id}/${given.branch}`,
    parent: {
      runId: given.from.id,
      at: structuredClone(given.at),
      change: given.change,
    },
  }
}

/**
 * A scene and its log run, branched from where a prepared edit was prepared: the
 * same identities and states as the scene as it stands, in a run whose parent is
 * the moment it forked at. What a caller applies here cannot touch the original.
 */
export function forkOf(given: {
  construction: Construction
  from: RunRef
  at: ObservationRef
  change: string
  branch: string
  /**
   * Registers the artifact's operations on the branch, as `reopenConstruction`
   * does: what an operation does is authored code, so a fork is given it rather
   * than carrying a copy (a descriptor has no `run`).
   */
  register?: (construction: Construction) => void
}): { construction: Construction; run: RunRef } {
  const forked = given.construction.fork()
  given.register?.(forked)
  return {
    construction: forked,
    run: forkRun({
      from: given.from,
      at: given.at,
      change: given.change,
      branch: given.branch,
    }),
  }
}

/**
 * The call a prepared act makes now. While the model is the one the edit was
 * prepared at, a presentation change since then is not a change to what the act
 * does, so the conditional revision is read as it stands — otherwise the act
 * would refuse a revision it never cared about. Once the model has moved, the
 * revision the edit saw is the one it names, and anything else is a conflict.
 */
function requestAt(
  act: PreparedAct,
  construction: Construction,
  prepared: PreparedEdit,
): SemanticRequest<unknown> {
  if (act.scope !== 'object' || construction.revision !== prepared.at)
    return act.request
  const held = construction.object(act.target.id)
  return held
    ? { ...act.request, expectedRevision: held.revision }
    : act.request
}
