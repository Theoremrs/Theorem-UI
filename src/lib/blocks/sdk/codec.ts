// SOURCING: none: how an object's domain state is written down (SPEC 4.1,
// TR-04/16). A state is written in its codec's version and read back by the
// same codec; an older version is read by DECLARED steps, one version at a
// time, so a saved artifact stays readable as its author changes the shape of
// its state. Authored code is the continuation mechanism, so nothing here
// serializes a closure: an encoding with no JSON form is refused, not dropped.
//
// Reading is never destructive. A value that cannot be migrated or decoded is
// answered with its refusal and the stored value exactly as it was, so the
// caller keeps the last good state and the bytes still on disk.
import { canonicalJson } from '@theorem/runtime'
import { refuse } from './refusal'

/**
 * How one kind of state is written: its name and version, how a state and its
 * encoding become each other, and how an earlier version becomes this one.
 */
export interface StateCodec<T = unknown> {
  /** Stable: `theorem.mass`, `theorem.camera`. Two codecs of one name are versions of each other. */
  name: string
  /** Changes whenever the encoding changes; a stored state names the version that wrote it. */
  version: string
  /** The JSON this state is written as. A value with no JSON form is refused by `writeState`. */
  encode: (state: T) => unknown
  /** This version's encoding read back. Any other version is `readState`'s to migrate. */
  decode: (encoded: unknown) => T
  /**
   * Older versions this codec reads, each stepping one version forward. The
   * chain must reach this codec's `version`; a version no step starts from is
   * refused rather than guessed at.
   */
  migrations?: ReadonlyArray<StateMigration>
}

/**
 * A codec whose authored state type is erased: what a scene holds, so
 * definitions of different state types sit in one construction. Reading and
 * writing work on any state, handing it to the codec that owns it; a
 * `StateCodec<T>` is one of these.
 */
export interface OpaqueCodec {
  name: string
  version: string
  encode: (state: never) => unknown
  decode: (encoded: unknown) => unknown
  migrations?: ReadonlyArray<StateMigration>
}

/** One declared step from a stored version to the next. */
export interface StateMigration {
  from: string
  to: string
  /** A pure step: it reads a copy and answers the next version's encoding. */
  migrate: (encoded: unknown) => unknown
}

/** A state as it is stored: whose codec wrote it, at which version. */
export interface StoredState {
  codec: { name: string; version: string }
  value: unknown
}

/** Why a stored state could not be read. */
export interface CodecRefusal {
  code:
    | 'absent'
    | 'wrong-codec'
    | 'no-migration'
    | 'migration-failed'
    | 'undecodable'
    | 'state-not-json'
  message: string
}

/** What a stored state is now. */
export type StateRead<T> =
  | { status: 'current'; state: T }
  | { status: 'migrated'; state: T; from: string; to: string; steps: number }
  /** Nothing was changed: `original` is the stored value, for a retry or a report. */
  | { status: 'refused'; reason: CodecRefusal; original: unknown }

/** `state` as its codec writes it, or a refusal when it has no JSON form. */
export function writeState<T>(codec: StateCodec<T>, state: T): StoredState
/** The same, for a codec whose authored state type is erased. */
export function writeState(codec: OpaqueCodec, state: unknown): StoredState
export function writeState(codec: OpaqueCodec, state: unknown): StoredState {
  // The codec's authored state type is its own to enforce (its `decode` does);
  // here a state is any value the caller holds.
  const value: unknown = (codec.encode as (state: unknown) => unknown)(state)
  try {
    canonicalJson(value)
  } catch (error) {
    throw refuse(
      'state-not-json',
      `${codec.name}@${codec.version} wrote a state with no JSON form: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
  return { codec: { name: codec.name, version: codec.version }, value }
}

/**
 * A stored state as this codec reads it: unchanged at the same version,
 * migrated step by step from an older one, or refused with the value kept.
 * Every step reads its own copy, so a step that fails leaves nothing
 * half-migrated behind.
 */
export function readState<T>(
  codec: StateCodec<T>,
  stored: StoredState | undefined,
): StateRead<T>
/** The same, for a codec whose authored state type is erased. */
export function readState(
  codec: OpaqueCodec,
  stored: StoredState | undefined,
): StateRead<unknown>
export function readState(
  codec: OpaqueCodec,
  stored: StoredState | undefined,
): StateRead<unknown> {
  if (!stored)
    return {
      status: 'refused',
      reason: { code: 'absent', message: 'There is no stored state.' },
      original: undefined,
    }
  const original = stored.value
  if (stored.codec.name !== codec.name)
    return {
      status: 'refused',
      reason: {
        code: 'wrong-codec',
        message: `The state was written by ${stored.codec.name}, not ${codec.name}.`,
      },
      original,
    }
  let version = stored.codec.version
  let value: unknown = structuredClone(original)
  let steps = 0
  const migrations = codec.migrations ?? []
  while (version !== codec.version && steps <= migrations.length) {
    const step = migrations.find((candidate) => candidate.from === version)
    if (!step)
      return {
        status: 'refused',
        reason: {
          code: 'no-migration',
          message: `${codec.name} reads version ${codec.version}; this state is version ${version}, and no declared step reads that version.`,
        },
        original,
      }
    try {
      value = structuredClone(step.migrate(structuredClone(value)))
    } catch (error) {
      return {
        status: 'refused',
        reason: {
          code: 'migration-failed',
          message: `${codec.name} could not read version ${step.from} as version ${step.to}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
        original,
      }
    }
    version = step.to
    steps += 1
  }
  if (version !== codec.version)
    return {
      status: 'refused',
      reason: {
        code: 'no-migration',
        message: `${codec.name}'s declared steps do not reach version ${codec.version} from ${stored.codec.version}.`,
      },
      original,
    }
  let state: unknown
  try {
    state = codec.decode(value)
  } catch (error) {
    return {
      status: 'refused',
      reason: {
        code: 'undecodable',
        message: `${codec.name}@${codec.version} did not read the state: ${
          error instanceof Error ? error.message : String(error)
        }`,
      },
      original,
    }
  }
  return steps === 0
    ? { status: 'current', state }
    : {
        status: 'migrated',
        state,
        from: stored.codec.version,
        to: codec.version,
        steps,
      }
}
