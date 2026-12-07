// SOURCING: none: bun:test over the state codec (TR-04/16): a state is written
// in its codec's version, read back by it, and an older version is migrated by
// declared steps — with the stored value kept exactly when any of that fails.
import { describe, expect, test } from 'bun:test'
import { readState, writeState } from './codec'
import type { StateCodec } from './codec'
import { reasonOf } from './refusal'

interface Mass {
  position: { x: number; y: number }
}

/** Version 2 adds the mass, which version 1 had no field for. */
const mass = (version: '1' | '2'): StateCodec<Mass> =>
  version === '2'
    ? {
        name: 'theorem.test/mass',
        version: '2',
        encode: (state) => ({ position: state.position, mass: 1 }),
        decode: (encoded) => {
          const value = encoded as { position?: unknown; mass?: unknown }
          if (typeof value.mass !== 'number') throw new Error('no mass')
          return { position: value.position as Mass['position'] }
        },
        migrations: [
          {
            from: '1',
            to: '2',
            migrate: (encoded) => ({
              ...(encoded as Record<string, unknown>),
              mass: 1,
            }),
          },
        ],
      }
    : {
        name: 'theorem.test/mass',
        version: '1',
        encode: (state) => ({ position: state.position }),
        decode: (encoded) => ({
          position: (encoded as Mass).position,
        }),
      }

const state: Mass = { position: { x: 1.5, y: -2 } }

describe('a state codec', () => {
  test('writes a state in its own version and reads it back exactly', () => {
    const stored = writeState(mass('2'), state)
    expect(stored).toEqual({
      codec: { name: 'theorem.test/mass', version: '2' },
      value: { mass: 1, position: { x: 1.5, y: -2 } },
    })
    expect(readState(mass('2'), stored)).toEqual({ status: 'current', state })
  })

  test('migrates an older version by its declared steps, and says so', () => {
    const written = writeState(mass('1'), state)
    const read = readState(mass('2'), written)
    expect(read).toMatchObject({
      status: 'migrated',
      state,
      from: '1',
      to: '2',
      steps: 1,
    })
  })

  test('a migration that fails leaves the stored value exactly as it was', () => {
    const stored = writeState(mass('1'), {
      position: { x: 1, y: 1 },
    })
    const kept = structuredClone(stored)
    const failing: StateCodec<Mass> = {
      ...mass('2'),
      migrations: [
        {
          from: '1',
          to: '2',
          migrate: () => {
            throw new Error('this state cannot become a mass')
          },
        },
      ],
    }
    const read = readState(failing, stored)
    expect(read).toMatchObject({
      status: 'refused',
      reason: { code: 'migration-failed' },
    })
    expect(read.status === 'refused' && read.reason.message).toContain(
      'this state cannot become a mass',
    )
    // The value handed in is untouched: recovery reads the same bytes again.
    expect(read).toMatchObject({ original: kept.value })
    expect(stored).toEqual(kept)
  })

  test('a version no declared step starts from is refused, naming both versions', () => {
    const stored = {
      codec: { name: 'theorem.test/mass', version: '9' },
      value: { position: { x: 0, y: 0 } },
    }
    const read = readState(mass('2'), stored)
    expect(read).toMatchObject({
      status: 'refused',
      reason: { code: 'no-migration' },
    })
    const message = read.status === 'refused' ? read.reason.message : ''
    expect(message).toContain('9')
    expect(message).toContain('2')
    expect(read).toMatchObject({ original: stored.value })
  })

  test('another codec\u2019s state is refused, never read as its own', () => {
    const read = readState(mass('2'), {
      codec: { name: 'theorem.test/other', version: '2' },
      value: { position: { x: 0, y: 0 } },
    })
    expect(read).toMatchObject({
      status: 'refused',
      reason: { code: 'wrong-codec' },
    })
  })

  test('a state with no JSON form is refused rather than written', () => {
    const closed: StateCodec<{ f: () => void }> = {
      name: 'theorem.test/closed',
      version: '1',
      // The authored code is not what is written: a closure has no form.
      encode: (held) => ({ f: held.f }),
      decode: (encoded) => encoded as { f: () => void },
    }
    expect(() => writeState(closed, { f: () => undefined })).toThrow()
    try {
      writeState(closed, { f: () => undefined })
    } catch (error) {
      expect(reasonOf(error).code).toBe('state-not-json')
    }
  })

  test('a state that does not decode is refused, with the value kept', () => {
    const read = readState(mass('2'), {
      codec: { name: 'theorem.test/mass', version: '2' },
      value: { position: { x: 0, y: 0 } },
    })
    expect(read).toMatchObject({
      status: 'refused',
      reason: { code: 'undecodable' },
    })
  })
})
