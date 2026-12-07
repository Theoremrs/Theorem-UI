// SOURCING: bun:test over the shared exact-integer vector file docs/plans/theorem-workbench-0.2/vectors/exact-integers.json, the TypeScript half of SIM-035. nushell/crates/theorem-bridge/src/exact.rs reads the same file and must reproduce the same canonical text and digests.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  CANONICAL_JSON,
  canonicalJson,
  digestOf,
  isIntegerText,
  readObservationRef,
} from '../../blocks/artifact-runtime'
import type { Digest } from '../../blocks/artifact-runtime'
import { FixtureEngine } from './fixture-provider'

interface Canonical {
  canonical: string
  digest: Digest
}

interface Vectors {
  schema: string
  canonical_form: string
  integer_text: { valid: string[]; invalid: string[] }
  refused_raw_json_numbers: { sources: string[] }
  digests: Array<Canonical & { name: string; value: unknown }>
  bigints: Array<Canonical & { decimal: string }>
  bytes: Array<Canonical & { hex: string }>
}

const vectors = JSON.parse(
  readFileSync(
    new URL(
      '../../../../docs/plans/theorem-workbench-0.2/vectors/exact-integers.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as Vectors

const fromHex = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16))

describe('shared exact-integer vectors', () => {
  test('the file is the version this reads, in the canonical form digest.ts writes', () => {
    expect(vectors.schema).toBe('theorem.exact-integers-vectors/1')
    expect(vectors.canonical_form).toBe(CANONICAL_JSON)
  })

  test('IntegerText accepts and refuses exactly what the vectors say', () => {
    for (const text of vectors.integer_text.valid)
      expect(isIntegerText(text)).toBe(true)
    for (const text of vectors.integer_text.invalid)
      expect(isIntegerText(text)).toBe(false)
  })

  test('canonical text and digest match for values past 2^53', async () => {
    for (const vector of vectors.digests) {
      expect(canonicalJson(vector.value)).toBe(vector.canonical)
      expect(await digestOf(vector.value)).toBe(vector.digest)
    }
  })

  test('bigints and bytes take the canonical encodings', async () => {
    for (const vector of vectors.bigints) {
      const value = BigInt(vector.decimal)
      expect(canonicalJson(value)).toBe(vector.canonical)
      expect(await digestOf(value)).toBe(vector.digest)
    }
    for (const vector of vectors.bytes) {
      const value = fromHex(vector.hex)
      expect(canonicalJson(value)).toBe(vector.canonical)
      expect(await digestOf(value)).toBe(vector.digest)
    }
  })

  test('a raw JSON number past 2^53 in a count field is not read as an observation', () => {
    for (const source of vectors.refused_raw_json_numbers.sources) {
      const ref = JSON.parse(
        `{"index":${source},"time":"0","domain":"event","runId":"vector:1"}`,
      ) as unknown
      expect(readObservationRef(ref)).toBeUndefined()
    }
  })

  test('the fixture engine round-trips a counter past 2^53 as text', () => {
    const engine = new FixtureEngine(2n ** 63n)
    const state = engine.step()
    expect(BigInt(state.value)).toBeGreaterThan(2n ** 53n)
    expect(JSON.parse(engine.stateText())).toEqual(state)
    expect(
      FixtureEngine.restore(
        new TextEncoder().encode(engine.stateText()),
      ).stateText(),
    ).toBe(engine.stateText())
  })
})
