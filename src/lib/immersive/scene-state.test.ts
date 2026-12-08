import { describe, expect, test } from 'bun:test'
import {
  MAX_SCENE_STATE_BYTES,
  SCENE_STATE_MIGRATIONS,
  decodeSceneState,
  encodeSceneState,
  initialSceneState,
} from './scene-state'
import type { SceneState } from './scene-state'

const STATE: SceneState = {
  v: 1,
  beat: 'graph',
  choices: { tone: 'warm', depth: 2, guided: true },
  overlay: {
    layers: { surface: { pinned: true }, detail: { expanded: false } },
  },
}

/** A state written by the pre-release draft. */
const V0_FIXTURE =
  '{"v":0,"beat":"surface","choices":{"tone":"cool"},"pinned":["graph","surface"]}'

describe('scene state codec', () => {
  test('a state round-trips through its text', () => {
    const encoded = encodeSceneState(STATE)
    if (!encoded.ok) throw new Error('encode')
    expect(decodeSceneState(encoded.text)).toEqual({ ok: true, state: STATE })
    expect(decodeSceneState(JSON.parse(encoded.text))).toEqual({
      ok: true,
      state: STATE,
    })
  })

  test('a version 0 state is migrated, and says so', () => {
    expect(decodeSceneState(V0_FIXTURE)).toEqual({
      ok: true,
      migratedFrom: 0,
      state: {
        v: 1,
        beat: 'surface',
        choices: { tone: 'cool' },
        overlay: {
          layers: { graph: { pinned: true }, surface: { pinned: true } },
        },
      },
    })
  })

  test('a malformed version 0 state is reset with the migration named', () => {
    const decoded = decodeSceneState({ v: 0, beat: 'x', pinned: 'graph' })
    expect(decoded).toMatchObject({
      ok: false,
      reason: 'migration_failed',
      fromVersion: 0,
    })
  })

  test('a future version is reset, never silently dropped', () => {
    const decoded = decodeSceneState({ v: 7, beat: 'graph', anything: true })
    expect(decoded).toEqual({
      ok: false,
      reason: 'future_version',
      fromVersion: 7,
      reset: initialSceneState(),
    })
  })

  test('a version with no migration is reset by name', () => {
    expect(decodeSceneState(V0_FIXTURE, { migrations: {} })).toMatchObject({
      ok: false,
      reason: 'unsupported_version',
      fromVersion: 0,
    })
  })

  test('a migration that does not reach the next version is a failed migration', () => {
    const skipping = { 0: () => ({ v: 5 }) }
    expect(
      decodeSceneState(V0_FIXTURE, { migrations: skipping }),
    ).toMatchObject({
      ok: false,
      reason: 'migration_failed',
    })
  })

  test.each([
    ['text that is not JSON', '{"v":1,', 'unreadable'],
    ['a value with no version', { beat: 'graph' }, 'unversioned'],
    ['a negative version', { v: -1 }, 'unversioned'],
    ['a fractional version', { v: 0.5 }, 'unversioned'],
    ['an array', [1, 2], 'unversioned'],
    [
      'a cycle',
      (() => {
        const cyclic: Record<string, unknown> = { v: 1 }
        cyclic.self = cyclic
        return cyclic
      })(),
      'unreadable',
    ],
    ['an unlisted key', { ...STATE, threadId: 't-1' }, 'invalid'],
    ['a malformed beat', { ...STATE, beat: 'Not An Id' }, 'invalid'],
    [
      'oversize text',
      `{"v":1,"pad":"${'x'.repeat(MAX_SCENE_STATE_BYTES)}"}`,
      'too_large',
    ],
  ])('%s is reset with reason %s', (_label, raw, reason) => {
    const decoded = decodeSceneState(raw)
    expect(decoded).toMatchObject({
      ok: false,
      reason,
      reset: initialSceneState(),
    })
  })

  test('a reset continues from the state the caller names', () => {
    const start = initialSceneState('hello')
    expect(decodeSceneState('nope', { reset: start })).toMatchObject({
      ok: false,
      reset: start,
    })
  })

  test('the migration table is keyed by the version each migration reads', () => {
    expect(Object.keys(SCENE_STATE_MIGRATIONS)).toEqual(['0'])
  })

  test('encoding refuses a malformed or oversize state', () => {
    const malformed = {
      ...STATE,
      choices: { tone: { nested: true } },
    } as unknown as SceneState
    expect(encodeSceneState(malformed)).toMatchObject({
      ok: false,
      reason: 'invalid',
    })
    const choices: Record<string, string> = {}
    for (let i = 0; i < 128; i++) choices[`choice-${i}`] = 'x'.repeat(256)
    expect(encodeSceneState({ ...STATE, choices })).toMatchObject({
      ok: false,
      reason: 'too_large',
    })
  })
})
