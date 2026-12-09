// SOURCING: zod (a stored state is parsed before it is trusted). CONTRACTS.md
// C5: personal scene state is `{ v, beat, choices, overlay }`, serialized
// with its version and migrated, or reset with a stated reason, when the
// version is not the current one; it is never dropped silently. It is the
// visitor's narrative position and overlay only, never their work: thread,
// branch and artifact state belong to their owners (D3).
import { z } from 'zod'
import {
  deepFreeze,
  isRecord,
  issueLines,
  jsonBytes,
  textBytes,
} from './bounds'
import { SCENE_ID } from './narrative'
import type { SceneOverlay } from './narrative'

export const SCENE_STATE_VERSION = 1
export const MAX_SCENE_STATE_BYTES = 32 * 1024
export const MAX_CHOICES = 128
export const MAX_OVERLAY_LAYERS = 64

const id = z.string().regex(SCENE_ID)
const ChoiceValue = z.union([z.string().max(256), z.number(), z.boolean()])

const LayerOverrideSchema = z.strictObject({
  pinned: z.boolean().optional(),
  expanded: z.boolean().optional(),
})

const boundedKeys = (limit: number) => (record: Record<string, unknown>) =>
  Object.keys(record).length <= limit

export const SceneStateSchema = z.strictObject({
  v: z.literal(SCENE_STATE_VERSION),
  /** The beat the visitor was at, or null before the first. */
  beat: id.nullable(),
  /** Authored choice IDs to the visitor's answers. */
  choices: z
    .record(id, ChoiceValue)
    .refine(boundedKeys(MAX_CHOICES), `at most ${MAX_CHOICES} choices`),
  overlay: z.strictObject({
    layers: z
      .record(id, LayerOverrideSchema)
      .refine(
        boundedKeys(MAX_OVERLAY_LAYERS),
        `at most ${MAX_OVERLAY_LAYERS} layers`,
      ),
  }),
})

export interface SceneState {
  v: typeof SCENE_STATE_VERSION
  beat: string | null
  choices: Readonly<Record<string, string | number | boolean>>
  overlay: SceneOverlay
}

export function initialSceneState(beat: string | null = null): SceneState {
  return deepFreeze({
    v: SCENE_STATE_VERSION,
    beat,
    choices: {},
    overlay: { layers: {} },
  })
}

/** Takes a state of version `n` and returns it as version `n + 1`; throws when it cannot. */
export type SceneStateMigration = (
  previous: Record<string, unknown>,
) => Record<string, unknown>

/**
 * Version 0 was the pre-release draft: `{ v: 0, beat, choices?, pinned? }`,
 * with pinned layers as a list. Version 1 keeps them as overlay overrides.
 */
const SceneStateV0 = z.strictObject({
  v: z.literal(0),
  beat: id.nullable(),
  choices: z.record(id, ChoiceValue).optional(),
  pinned: z.array(id).max(MAX_OVERLAY_LAYERS).optional(),
})

const migrateV0: SceneStateMigration = (previous) => {
  const v0 = SceneStateV0.parse(previous)
  const layers: Record<string, { pinned: true }> = {}
  for (const layer of v0.pinned ?? []) layers[layer] = { pinned: true }
  return { v: 1, beat: v0.beat, choices: v0.choices ?? {}, overlay: { layers } }
}

/** Migrations by the version they read. Each returns the next version. */
export const SCENE_STATE_MIGRATIONS: Readonly<
  Record<number, SceneStateMigration>
> = Object.freeze({
  0: migrateV0,
})

export type SceneStateResetReason =
  | 'unreadable'
  | 'too_large'
  | 'unversioned'
  | 'future_version'
  | 'unsupported_version'
  | 'migration_failed'
  | 'invalid'

export type DecodedSceneState =
  | { ok: true; state: SceneState; migratedFrom?: number }
  | {
      ok: false
      /** The state to continue from; the caller decides whether to tell the visitor. */
      reset: SceneState
      reason: SceneStateResetReason
      fromVersion?: number
      issues?: ReadonlyArray<string>
    }

export interface DecodeOptions {
  migrations?: Readonly<Record<number, SceneStateMigration>>
  /** What a reset continues from; the initial state when absent. */
  reset?: SceneState
}

/** Reads a stored scene state (its JSON text, or the parsed value). Never throws. */
export function decodeSceneState(
  raw: unknown,
  options: DecodeOptions = {},
): DecodedSceneState {
  const migrations = options.migrations ?? SCENE_STATE_MIGRATIONS
  const reset = options.reset ?? initialSceneState()
  const refuse = (
    reason: SceneStateResetReason,
    detail: { fromVersion?: number; issues?: ReadonlyArray<string> } = {},
  ): DecodedSceneState => ({ ok: false, reset, reason, ...detail })

  let value: unknown = raw
  if (typeof raw === 'string') {
    if (textBytes(raw) > MAX_SCENE_STATE_BYTES) return refuse('too_large')
    try {
      value = JSON.parse(raw)
    } catch {
      return refuse('unreadable')
    }
  } else {
    const bytes = jsonBytes(raw)
    if (bytes === null) return refuse('unreadable')
    if (bytes > MAX_SCENE_STATE_BYTES) return refuse('too_large')
  }

  if (
    !isRecord(value) ||
    !Number.isSafeInteger(value.v) ||
    (value.v as number) < 0
  ) {
    return refuse('unversioned')
  }
  const fromVersion = value.v as number
  if (fromVersion > SCENE_STATE_VERSION)
    return refuse('future_version', { fromVersion })

  let current: Record<string, unknown> = value
  for (let version = fromVersion; version < SCENE_STATE_VERSION; version++) {
    const migrate = Object.hasOwn(migrations, version)
      ? migrations[version]
      : undefined
    if (!migrate) return refuse('unsupported_version', { fromVersion })
    try {
      current = migrate(current)
    } catch {
      return refuse('migration_failed', { fromVersion })
    }
    if (!isRecord(current) || current.v !== version + 1)
      return refuse('migration_failed', { fromVersion })
  }

  const parsed = SceneStateSchema.safeParse(current)
  if (!parsed.success) {
    return refuse('invalid', {
      fromVersion,
      issues: issueLines(parsed.error.issues),
    })
  }
  const bytes = jsonBytes(parsed.data)
  if (bytes === null || bytes > MAX_SCENE_STATE_BYTES)
    return refuse('too_large', { fromVersion })
  const state: SceneState = deepFreeze(parsed.data)
  return fromVersion === SCENE_STATE_VERSION
    ? { ok: true, state }
    : { ok: true, state, migratedFrom: fromVersion }
}

export type EncodedSceneState =
  | { ok: true; text: string }
  | {
      ok: false
      reason: 'invalid' | 'too_large'
      issues?: ReadonlyArray<string>
    }

/** Writes a scene state as versioned JSON text, refusing one that is malformed or too large. */
export function encodeSceneState(state: SceneState): EncodedSceneState {
  const parsed = SceneStateSchema.safeParse(state)
  if (!parsed.success)
    return {
      ok: false,
      reason: 'invalid',
      issues: issueLines(parsed.error.issues),
    }
  const text = JSON.stringify(parsed.data)
  if (textBytes(text) > MAX_SCENE_STATE_BYTES)
    return { ok: false, reason: 'too_large' }
  return { ok: true, text }
}
