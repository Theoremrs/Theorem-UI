import { describe, expect, test } from 'bun:test'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  CANONICAL_JSON,
  ContextSession,
  SessionObservations,
  bitsOf,
  bitsValue,
  canonicalJson,
  digestOf,
  integerOf,
  integerText,
  Operations,
  readObservationRef,
  sameObservation,
  sameSource,
  signalText,
  signalValue,
  unresolvedBits,
} from './index'
import type { ContextBinding, ObservationRef } from './index'

const U64_MAX = 18446744073709551615n

const observation = (
  index: string,
  stateDigest: ObservationRef['stateDigest'],
): ObservationRef => ({
  schema: ARTIFACT_RUNTIME_SCHEMA,
  runId: 'run-1',
  index,
  domain: 'settlement',
  time: index,
  stateDigest,
})

describe('exact values', () => {
  test('a 64-bit value round-trips through JSON without loss', () => {
    const value = bitsOf(U64_MAX, 64)
    expect(value).toEqual({ type: 'bits', width: 64, hex: 'ffffffffffffffff' })
    const back = JSON.parse(JSON.stringify(value)) as typeof value
    expect(bitsValue(back)).toBe(U64_MAX)
    // The same value through a number would not survive.
    expect(BigInt(Number(U64_MAX))).not.toBe(U64_MAX)
  })

  test('signed bits are two’s complement and refuse what does not fit', () => {
    expect(bitsOf(-1, 8, true)).toEqual({ type: 'bits', width: 8, hex: 'ff' })
    expect(bitsValue(bitsOf(-128, 8, true), true)).toBe(-128n)
    expect(() => bitsOf(256, 8)).toThrow('does not fit')
    expect(() => bitsOf(128, 8, true)).toThrow('does not fit')
    expect(() => bitsOf(2 ** 60, 64)).toThrow('pass a bigint')
  })

  test('a 32-bit register value is kept, not masked to zero', () => {
    expect(bitsValue(bitsOf(42, 32))).toBe(42n)
    expect(bitsValue(bitsOf(0xffffffff, 32))).toBe(0xffffffffn)
  })

  test('counters past 2^53 stay integer text', () => {
    expect(integerText(2n ** 64n)).toBe('18446744073709551616')
    expect(() => integerText(2 ** 53)).toThrow('safe')
    expect(() => integerText(-1)).toThrow()
    expect(integerOf(-(2n ** 70n))).toEqual({
      type: 'integer',
      text: '-1180591620717411303424',
    })
  })

  test('values without a descriptor keep their kind', () => {
    expect(signalValue(12)).toEqual({ type: 'integer', text: '12' })
    expect(signalValue(0.5)).toEqual({ type: 'real', value: 0.5 })
    expect(signalValue(U64_MAX)).toEqual({
      type: 'integer',
      text: '18446744073709551615',
    })
    expect(signalValue(true)).toEqual({ type: 'bool', value: true })
    expect(signalText(signalValue(12, { type: 'bits', width: 8 }))).toBe(
      '0x0c (12)',
    )
  })
})

describe('digests', () => {
  test('canonical JSON sorts keys and keeps bigints exact', () => {
    expect(canonicalJson({ b: 1, a: [true, null], c: undefined })).toBe(
      '{"a":[true,null],"b":1}',
    )
    expect(canonicalJson({ n: U64_MAX })).toBe(
      '{"n":{"$bigint":"18446744073709551615"}}',
    )
    expect(() => canonicalJson({ x: Number.NaN })).toThrow()
  })

  test('equal states have equal digests whatever their key order', async () => {
    const a = await digestOf({ x: 1, y: { p: 2, q: 3 } })
    const b = await digestOf({ y: { q: 3, p: 2 }, x: 1 })
    expect(a).toBe(b)
    expect(a).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(await digestOf({ x: 2, y: { p: 2, q: 3 } })).not.toBe(a)
  })
})

describe('the digest the backend run store checks', () => {
  test('matches the shared vector theorem-apps holds', async () => {
    // The same value and digest are asserted by theorem-apps' artifact_run tests.
    const value = {
      values: { add: { a: 7, b: 5, sum: 12, cout: 0 }, 'add/state': {} },
      pins: { 'add.cin': 0 },
      label: 'Ünïcode "q"\n\u0001',
      list: [1, 'two', null, true, 0.5],
    }
    expect(await digestOf(value)).toBe(
      'sha256:63d4f3deff0b7c66cdabd4cc4b66de75e6ad993229e08706413d2ef116f1a3b2',
    )
  })
})

describe('references', () => {
  test('an observation reference of another schema is not read', async () => {
    const ref = observation('3', await digestOf({ s: 1 }))
    expect(readObservationRef(JSON.parse(JSON.stringify(ref)))).toEqual(ref)
    expect(
      readObservationRef({ ...ref, schema: 'theorem.artifact-runtime/0' }),
    ).toBeUndefined()
    expect(readObservationRef({ ...ref, index: 3 })).toBeUndefined()
  })

  test('source references compare by exact revision', () => {
    const a = {
      kind: 'document' as const,
      documentId: 'd',
      position: '4',
      contentDigest: 'x',
    }
    expect(sameSource(a, { ...a })).toBe(true)
    expect(sameSource(a, { ...a, position: '5' })).toBe(false)
  })
})

describe('session observations', () => {
  test('an evicted or unknown observation is unavailable, never the latest', async () => {
    const kept = new SessionObservations<string>(2)
    const refs = await Promise.all(
      ['0', '1', '2'].map(async (index) =>
        observation(index, await digestOf({ index })),
      ),
    )
    for (const ref of refs) kept.keep(ref, `state ${ref.index}`)
    expect(kept.resolve(refs[0]!)).toEqual({
      status: 'unavailable',
      ref: refs[0]!,
      reason: 'evicted',
    })
    expect(kept.resolve(refs[2]!)).toMatchObject({
      status: 'available',
      value: 'state 2',
      lifetime: 'session',
    })
    expect(kept.resolve(observation('9', refs[0]!.stateDigest))).toMatchObject({
      reason: 'not-kept',
    })
    expect(
      kept.resolve({ ...refs[2]!, stateDigest: refs[1]!.stateDigest }),
    ).toMatchObject({
      reason: 'digest-mismatch',
    })
  })

  test('a captured binding does not follow later changes', async () => {
    const session = new ContextSession()
    const binding: ContextBinding = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      presentation: {
        source: {
          kind: 'document',
          documentId: 'd',
          position: '1',
          contentDigest: 'a',
        },
      },
      subject: {
        kind: 'moment',
        observation: observation('1', await digestOf(1)),
      },
    }
    session.set(binding)
    const asked = session.capture()
    session.focus({
      kind: 'moment',
      observation: observation('2', await digestOf(2)),
    })
    expect(asked?.subject).toMatchObject({ observation: { index: '1' } })
    expect(session.current?.subject).toMatchObject({
      observation: { index: '2' },
    })
  })
})

describe('the identity and value contract', () => {
  const at = async (count: number): Promise<ObservationRef> => ({
    schema: ARTIFACT_RUNTIME_SCHEMA,
    runId: 'r',
    index: '0',
    domain: 'event',
    time: '0',
    stateDigest: await digestOf({ count }),
  })

  test('a kept value is the session’s own: changing the original or a resolved copy changes nothing', async () => {
    const kept = new SessionObservations<{ count: number }>()
    const value = { count: 1 }
    const ref = await at(1)
    kept.keep(ref, value)
    value.count = 99
    const first = kept.resolve(ref)
    expect(first).toMatchObject({ status: 'available', value: { count: 1 } })
    if (first.status === 'available') first.value.count = 42
    expect(kept.resolve(ref)).toMatchObject({ value: { count: 1 } })
  })

  test('a moment is the same only in the same domain at the same time', async () => {
    const kept = new SessionObservations<number>()
    const ref = await at(1)
    kept.keep(ref, 1)
    expect(kept.resolve({ ...ref, domain: 'physical-time', time: '999999' })).toMatchObject({
      status: 'unavailable',
      reason: 'identity-mismatch',
    })
    expect(sameObservation(ref, { ...ref, time: '1' })).toBe(false)
    expect(sameObservation(ref, { ...ref })).toBe(true)
  })

  test('values JSON has no form for are written explicitly and stay distinct', () => {
    const forms = [
      new Date(0),
      new ArrayBuffer(2),
      new DataView(new ArrayBuffer(2)),
      new Uint8Array(2),
      new Uint16Array(1),
      [],
      {},
    ].map((value) => canonicalJson(value))
    expect(new Set(forms).size).toBe(forms.length)
    expect(canonicalJson(new Uint8Array([1, 255]))).toBe('{"$bytes":"01ff","type":"Uint8Array"}')
    expect(canonicalJson(new Date(0))).toBe('{"$date":"1970-01-01T00:00:00.000Z"}')
    expect(canonicalJson(new Map([['b', 1], ['a', 2]]))).toBe('{"a":2,"b":1}')
    // Written from entries: a key named __proto__ is a key like any other.
    expect(canonicalJson(new Map([['__proto__', { n: 1 }]]))).toBe('{"__proto__":{"n":1}}')
    expect(canonicalJson(JSON.parse('{"__proto__":1}'))).toBe('{"__proto__":1}')
  })

  test('values with no canonical form are refused, not changed', () => {
    // eslint-disable-next-line no-sparse-arrays
    const holed = [1, , 3]
    for (const value of [
      new Array(1),
      holed,
      [undefined],
      new Set([1]),
      new Map([[1, 'a']]),
      { $bigint: '5' },
      new Map([['$date', 'x']]),
      new (class Point { x = 1 })(),
      new Date(Number.NaN),
      Number.NaN,
      () => 1,
    ])
      expect(() => canonicalJson(value)).toThrow()
    expect(canonicalJson(5n)).toBe('{"$bigint":"5"}')
  })

  test('numbers are written as the backend writes them (shared vector)', async () => {
    // The same text, parsed, is asserted to give this digest by theorem-apps'
    // artifact_run.rs tests: whole-valued floats, negative zero, exponents.
    const text =
      '{"h":123456789012345680000,"g":5e-324,"f":1.7976931348623157e308,"e":2.0,"d":1.5,"c":-0,"b":1e21,"a":0.000001,"i":-2.5e-10,"j":[0.1,100,1e-7]}'
    const value: unknown = JSON.parse(text)
    expect(canonicalJson(value)).toBe(
      '{"a":0.000001,"b":1e+21,"c":0,"d":1.5,"e":2,"f":1.7976931348623157e+308,"g":5e-324,"h":123456789012345680000,"i":-2.5e-10,"j":[0.1,100,1e-7]}',
    )
    expect(await digestOf(value)).toBe(
      'sha256:7a000f41b5a1094388092e326c62c3bc8571b78fa98cd393744174ecec3efd43',
    )
    expect(CANONICAL_JSON).toBe('theorem.canonical-json/1')
  })

  test('unknown and high-impedance bits show as X and Z and have no number', () => {
    const value = { type: 'bits' as const, width: 4, hex: '0', unknown: 'f' }
    expect(signalText(value)).toBe('0bXXXX')
    expect(signalText({ type: 'bits', width: 4, hex: '9', highZ: '2' })).toBe('0b10Z1')
    expect(() => bitsValue(value)).toThrow('no number')
    expect(unresolvedBits({ type: 'bits', width: 4, hex: '9' })).toBe(false)
  })
})

describe('a preview runs the operation and keeps nothing', () => {
  test('evaluate answers what invoke would, without a kept result', async () => {
    const operations = new Operations({
      source: { kind: 'document', documentId: 'd', position: '1', contentDigest: 'sha256:d' },
    })
    let runs = 0
    operations.define({
      name: 'place',
      version: '1',
      summary: 'Places a point.',
      input: { type: 'object' },
      output: { type: 'object' },
      reproducibility: 'deterministic',
      recovery: ['rerun'],
      run: (input) => {
        runs += 1
        return { at: (input as { at: number }).at }
      },
    })
    expect(await operations.evaluate('place', { at: 2 })).toEqual({ at: 2 })
    // Nothing was kept: the invocation that follows is the first one, so a
    // preview can never answer a later call with something no one did.
    const first = await operations.invoke('place', { at: 2 })
    expect(first.reused).toBe(false)
    expect(runs).toBe(2)
    // The value a preview answers is the caller's own.
    const preview = await operations.evaluate<{ at: number }>('place', { at: 3 })
    preview.at = 99
    expect(await operations.evaluate('place', { at: 3 })).toEqual({ at: 3 })
    expect((await operations.invoke('place', { at: 2 })).reused).toBe(true)
    await expect(operations.evaluate('nowhere', {})).rejects.toThrow('No operation is named nowhere')
  })
})
