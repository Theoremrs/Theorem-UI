// The contract cases of the general-creation addendum (G0, G1): a static
// result, a batch result and an ordinary App's data observation are subjects
// with no run, clock, scene or checkpoint; an imported measurement and an
// unversioned external response keep what is known and claim nothing more; a
// selection is carried for the artifact to interpret; an operation that no
// example defined is discovered and invoked through the same path.
import { describe, expect, test } from 'bun:test'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  ContextSession,
  Operations,
  canonicalJson,
  digestBytes,
  digestOf,
  isPlainSuccess,
  readContextBinding,
  readResultRef,
  readResultSemantics,
  readSelectionRef,
  readSubjectRef,
  resultIdHolds,
  resultRef,
  sameSubject,
  semanticsProblem,
  subjectLabel,
} from './index'
import type {
  ArtifactSourceRef,
  ComputationTermination,
  ContextBinding,
  Coverage,
  Exactness,
  ObservationRef,
  ResultRef,
  ResultSemantics,
  SelectionRef,
} from './index'

const source: ArtifactSourceRef = {
  kind: 'document',
  documentId: 'heat',
  position: '7',
  contentDigest: 'c7',
}
const RUN_FIELDS = ['runId', 'run', 'index', 'time', 'domain', 'checkpoint', 'stateDigest']

const keysOf = (value: unknown): Array<string> =>
  value && typeof value === 'object'
    ? Object.entries(value).flatMap(([key, item]) => [key, ...keysOf(item)])
    : []

describe('subjects without a run', () => {
  test('a static result: a rendered diagram, from a source, nothing executed', async () => {
    const svg = '<svg viewBox="0 0 10 10"/>'
    const result = await resultRef({
      content: await digestOf(svg),
      mediaType: 'image/svg+xml',
      provenance: { kind: 'computed', source },
      reproducibility: 'deterministic',
    })
    expect(await resultIdHolds(result)).toBe(true)
    expect(readResultRef(JSON.parse(JSON.stringify(result)))).toEqual(result)
    expect(keysOf(result).filter((key) => RUN_FIELDS.includes(key))).toEqual([])
  })

  test('a batch result: a solved temperature field with its inputs and operation', async () => {
    const field = { unit: 'degC', x: [0, 0.5, 1], t: [100, 50, 0] }
    const result = await resultRef({
      content: await digestOf(field),
      mediaType: 'application/json',
      representation: { schema: 'heat.field-1d', version: '1' },
      provenance: {
        kind: 'computed',
        source,
        operation: { name: 'solve', version: '2', schema: 'theorem.operation' },
        inputs: { boundary: await digestOf({ left: 100, right: 0 }) },
      },
      reproducibility: 'deterministic',
    })
    const binding: ContextBinding = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      presentation: { source: { ...source, position: '9', contentDigest: 'c9' } },
      subject: { kind: 'result', result },
      selection: { schema: 'heat.sample', version: '1', value: { x: 0.5 } },
    }
    const read = readContextBinding(JSON.parse(JSON.stringify(binding)))
    expect(read).toEqual(binding)
    // The presentation is revision 9; the result it shows was computed at 7.
    expect(read?.presentation.source).not.toEqual(
      read?.subject?.kind === 'result' && read.subject.result.provenance.kind === 'computed'
        ? read.subject.result.provenance.source
        : undefined,
    )
    expect(keysOf(binding).filter((key) => RUN_FIELDS.includes(key))).toEqual([])
  })

  test('an ordinary App data observation: the reservations as they were, at a data version', async () => {
    const rows = [{ id: 'r1', resource: 'scope', start: '2026-11-18T09:00:00Z', end: '2026-11-18T10:00:00Z' }]
    const observed = await resultRef({
      content: await digestOf(rows),
      mediaType: 'application/json',
      provenance: {
        kind: 'captured',
        capturedAt: '2026-11-18T19:20:00Z',
        capturer: { source },
        from: { system: 'reservations', version: '412' },
        unknowns: [],
      },
    })
    expect(observed.reproducibility).toBe('unknown')
    expect(subjectLabel({ kind: 'result', result: observed })).toBe(
      'reservations at 412, captured 2026-11-18T19:20:00Z',
    )
    expect(keysOf(observed).filter((key) => RUN_FIELDS.includes(key))).toEqual([])
  })
})

describe('captured results claim only what is known', () => {
  test('an imported measurement keeps its bytes and capture, with no producer build', async () => {
    const csv = 'x_m,t_degC\n0,99.6\n0.5,50.8\n1,0.3\n'
    const measured = await resultRef({
      content: await digestOf(csv),
      bytes: String(csv.length),
      mediaType: 'text/csv',
      provenance: {
        kind: 'captured',
        capturedAt: '2026-11-18T19:21:00+00:00',
        producer: { instrument: 'thermocouple array', operator: 'uploaded by Travis' },
        unknowns: ['instrument-calibration', 'producer-build'],
      },
      // Asked for, but a capture is never reproducible by claim.
      reproducibility: 'deterministic',
    })
    expect(measured.reproducibility).toBe('unknown')
    expect(measured.provenance).not.toHaveProperty('build')
    expect(readResultRef(measured)).toEqual(measured)
    // A reader refuses a capture that says it can be reproduced.
    expect(readResultRef({ ...measured, reproducibility: 'deterministic' })).toBeUndefined()
  })

  test('an unversioned external response says it has no version', async () => {
    const response = { status: 'available', slots: 3 }
    const captured = await resultRef({
      content: await digestOf(response),
      mediaType: 'application/json',
      provenance: {
        kind: 'captured',
        capturedAt: '2026-11-18T19:22:00Z',
        capturer: { source, build: await digestOf('adapter build') },
        from: { system: 'https://booking.example/api/slots', locator: 'GET ?day=2026-11-19' },
        unknowns: ['data-version'],
      },
    })
    const subject = readSubjectRef({ kind: 'result', result: captured })
    expect(subject?.kind).toBe('result')
    expect(subjectLabel(subject!)).toBe(
      'https://booking.example/api/slots, captured 2026-11-18T19:22:00Z',
    )
  })
})

describe('subjects and selections', () => {
  test('a run moment is one kind of subject, not the only one', async () => {
    const moment = readSubjectRef({
      kind: 'moment',
      observation: {
        schema: ARTIFACT_RUNTIME_SCHEMA,
        runId: 'adder:0',
        index: '0',
        domain: 'settlement',
        time: '0',
        stateDigest: await digestOf({}),
      },
    })
    expect(moment?.kind).toBe('moment')
    expect(readSubjectRef({ kind: 'moment', observation: { runId: 'x' } })).toBeUndefined()
    expect(readSubjectRef({ kind: 'scene' })).toBeUndefined()
  })

  test('a selection is carried unread and interpreted by the authored artifact', async () => {
    // An interpreter written for this artifact only: the host never sees it.
    const interpretRow = (selection: SelectionRef, rows: Array<{ id: string }>) =>
      selection.schema === 'reservations.row' && selection.version === '1'
        ? rows.find((row) => row.id === (selection.value as { id: string }).id)
        : undefined
    const selection = readSelectionRef({
      schema: 'reservations.row',
      version: '1',
      value: { id: 'r2' },
      label: 'Scope, 10:00 to 11:00',
    })!
    expect(interpretRow(selection, [{ id: 'r1' }, { id: 'r2' }])).toEqual({ id: 'r2' })
    expect(readSelectionRef({ schema: 'x', version: '1', value: 'y'.repeat(4000) })).toBeUndefined()
    expect(readSelectionRef({ schema: 'x', value: 1 })).toBeUndefined()
  })

  test('a captured context keeps its subject after the person moves on', async () => {
    const first = await resultRef({
      content: await digestOf([1]),
      mediaType: 'application/json',
      provenance: { kind: 'captured', capturedAt: '2026-11-18T19:00:00Z', from: { system: 'reservations', version: '1' }, unknowns: [] },
    })
    const second = await resultRef({
      content: await digestOf([1, 2]),
      mediaType: 'application/json',
      provenance: { kind: 'captured', capturedAt: '2026-11-18T19:05:00Z', from: { system: 'reservations', version: '2' }, unknowns: [] },
    })
    const session = new ContextSession()
    session.set({ schema: ARTIFACT_RUNTIME_SCHEMA, presentation: { source }, subject: { kind: 'result', result: first } })
    session.select({ schema: 'reservations.row', version: '1', value: { id: 'r1' } })
    const asked = session.capture()!
    session.focus({ kind: 'result', result: second })
    expect(sameSubject(asked.subject, { kind: 'result', result: first })).toBe(true)
    expect(asked.selection?.value).toEqual({ id: 'r1' })
    expect(sameSubject(session.current?.subject, asked.subject)).toBe(false)
    // Moving to another subject drops a selection made inside the old one.
    expect(session.current?.selection).toBeUndefined()
  })
})

describe('authored operations', () => {
  const slider = (runsIn: ArtifactSourceRef = source, version = '1') => {
    const operations = new Operations({ source: runsIn })
    let runs = 0
    // An operation none of the seed examples defines: slider-crank kinematics.
    operations.define<{ r: number; l: number; theta: number }, { x: number }>({
      name: 'slider.position',
      version,
      summary: 'Slider position of a slider-crank at crank angle theta (radians).',
      input: { type: 'object', required: ['r', 'l', 'theta'] },
      output: { type: 'object', properties: { x: { type: 'number' } } },
      reproducibility: 'deterministic',
      recovery: ['rerun'],
      examples: [{ input: { r: 1, l: 3, theta: 0 }, output: { x: 4 } }],
      accepts: (input): input is { r: number; l: number; theta: number } =>
        typeof input === 'object' && input !== null && ['r', 'l', 'theta'].every((key) => typeof (input as Record<string, unknown>)[key] === 'number'),
      run: ({ r, l, theta }) => {
        runs += 1
        return { x: r * Math.cos(theta) + Math.sqrt(l * l - r * r * Math.sin(theta) ** 2) }
      },
    })
    return { operations, runs: () => runs }
  }

  test('is discovered with its signature and examples, without its code', () => {
    const { operations } = slider()
    const [listed] = operations.list()
    expect(listed).toMatchObject({ name: 'slider.position', version: '1', recovery: ['rerun'] })
    expect(listed).not.toHaveProperty('run')
    expect(JSON.parse(JSON.stringify(listed))).toEqual(listed)
  })

  test('is invoked through the same path, and its result says how it was made', async () => {
    const { operations } = slider()
    const at = async (theta: number) =>
      (await operations.invoke<{ x: number }>('slider.position', { r: 1, l: 3, theta })).output.x
    expect(await at(0)).toBeCloseTo(4, 12)
    expect(await at(Math.PI / 2)).toBeCloseTo(Math.sqrt(8), 12)
    expect(await at(Math.PI)).toBeCloseTo(2, 12)
    const { result } = await operations.invoke('slider.position', { r: 1, l: 3, theta: 1 })
    expect(result.provenance).toMatchObject({ kind: 'computed', operation: { name: 'slider.position', version: '1' } })
    expect(await resultIdHolds(result)).toBe(true)
    await expect(operations.invoke('slider.position', { r: 1 })).rejects.toThrow('does not accept')
    await expect(operations.invoke('step', {})).rejects.toThrow('No operation')
  })

  test('reuses an exact result and recomputes when the input or version changes', async () => {
    const { operations, runs } = slider()
    const input = { r: 1, l: 3, theta: 0.5 }
    const first = await operations.invoke('slider.position', input)
    const again = await operations.invoke('slider.position', { theta: 0.5, l: 3, r: 1 })
    expect(again.reused).toBe(true)
    expect(again.result.id).toBe(first.result.id)
    expect(runs()).toBe(1)
    await operations.invoke('slider.position', { ...input, l: 4 })
    expect(runs()).toBe(2)
    const key = await operations.key('slider.position', input)
    expect(await slider({ ...source, position: '8', contentDigest: 'c8' }).operations.key('slider.position', input)).not.toBe(key)
    expect(await slider(source, '2').operations.key('slider.position', input)).not.toBe(key)
    expect(await slider().operations.key('slider.position', input)).toBe(key)
    expect(await operations.key('slider.position', input)).not.toBe(
      await operations.key('slider.position', { ...input, theta: 0.6 }),
    )
  })

  test('keeps what it was asked and what it answered, whatever the caller does to its objects', async () => {
    const { operations, runs } = slider()
    const input = { r: 1, l: 3, theta: 0 }
    const pending = operations.invoke<{ x: number }>('slider.position', input)
    input.theta = Math.PI
    const first = await pending
    expect(first.output.x).toBeCloseTo(4, 12)
    first.output.x = 99
    const again = await operations.invoke<{ x: number }>('slider.position', { r: 1, l: 3, theta: 0 })
    expect(again.reused).toBe(true)
    expect(again.output.x).toBeCloseTo(4, 12)
    expect(runs()).toBe(1)
  })
})

describe('a result reference owns what it names', () => {
  test('changing the caller’s source while the id is computed changes neither', async () => {
    const shared = { kind: 'document' as const, documentId: 'heat', position: '7', contentDigest: 'c7' }
    const pending = resultRef({
      content: `sha256:${'b'.repeat(64)}`,
      mediaType: 'application/json',
      provenance: { kind: 'computed', source: shared },
      reproducibility: 'deterministic',
    })
    shared.position = '8'
    const result = await pending
    expect(result.provenance).toMatchObject({ source: { position: source.position } })
    expect(await resultIdHolds(result)).toBe(true)
  })
})

describe('subjects compare by their whole identity', () => {
  test('a moment at another time or domain is another moment', () => {
    const observation: ObservationRef = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: 'run-1',
      index: '3',
      domain: 'physical-time',
      time: '30',
      stateDigest: `sha256:${'a'.repeat(64)}`,
    }
    const moment = { kind: 'moment' as const, observation }
    expect(sameSubject(moment, { kind: 'moment', observation: { ...observation } })).toBe(true)
    expect(sameSubject(moment, { kind: 'moment', observation: { ...observation, time: '31' } })).toBe(false)
    expect(sameSubject(moment, { kind: 'moment', observation: { ...observation, domain: 'event' } })).toBe(false)
  })
})

// Type-level: a ResultRef never requires run fields.
const _static: Omit<ResultRef, 'id' | 'schema'> = {
  content: 'sha256:00',
  mediaType: 'text/plain',
  provenance: { kind: 'captured', capturedAt: 'x', unknowns: [] },
  reproducibility: 'unknown',
}
void _static

describe('result ids agree with the backend', () => {
  // The same records and ids are checked by theorem-apps' artifact_result tests.
  const vectors: Array<string> = [
    '{"content":"sha256:bea8f6999cd96735393bea651df44e9278fe9f34029905e1e2e7bc49dd1419c9","bytes":"33","mediaType":"text/csv","provenance":{"kind":"captured","capturedAt":"2026-11-18T19:21:00Z","producer":{"instrument":"thermocouple array"},"unknowns":["instrument-calibration","producer-build"]},"schema":"theorem.artifact-runtime/1","reproducibility":"unknown","id":"sha256:cfa7e5db3bcc1e4760a4ca77c89dcfaa52007304bce57d9ad86875c639d65ac4"}',
    '{"content":"sha256:d9b500d4b745d280a587743703cdd3484fa11c40dd3b29e395f5e21238a93ed5","bytes":"44","mediaType":"application/json","representation":{"schema":"heat.field-1d","version":"1"},"provenance":{"kind":"computed","source":{"kind":"document","documentId":"heat","position":"7","contentDigest":"c7"},"operation":{"name":"solve","version":"2","schema":"theorem.operation"},"inputs":{"boundary":"sha256:cab56572037d1b686fe53ee4666547d769611a794f203fb683bcb76e623c1add"}},"reproducibility":"deterministic","schema":"theorem.artifact-runtime/1","id":"sha256:c7381695a7b5a2e83d25eb36eb491f26c9d78439308a4aa94ef91a52f627a5f5"}',
    // With `semantics`: written by theorem-apps' ResultRef too (the same record and id).
    '{"bytes":"44","content":"sha256:d9b500d4b745d280a587743703cdd3484fa11c40dd3b29e395f5e21238a93ed5","id":"sha256:1a8f148f703c162711c0e32c63f419fb3d9ec665d59c818f4f3b27aeda6f0f75","mediaType":"application/json","provenance":{"inputs":{"boundary":"sha256:cab56572037d1b686fe53ee4666547d769611a794f203fb683bcb76e623c1add"},"kind":"computed","operation":{"name":"solve","schema":"theorem.operation","version":"2"},"source":{"contentDigest":"c7","documentId":"heat","kind":"document","position":"7"}},"representation":{"schema":"heat.field-1d","version":"1"},"reproducibility":"deterministic","schema":"theorem.artifact-runtime/1","semantics":{"assumptions":["steady state"],"coverage":{"kind":"partial","reason":"row cap","scope":"first 100 of 4210 rows"},"dependencyRefs":[{"contentDigest":"c7","resource":{"kind":"graph-object","objectId":"heat","objectType":"document"},"revision":7,"revisionKind":"native_document"}],"evidenceClass":"integration","exactness":{"domain":"returned rows","kind":"exact_in_domain"},"lifecycle":"completed","termination":{"budget":"10000 iterations","kind":"budget_exceeded"},"units":"degC","valueMeaning":{"kind":"measurement"}}}',
  ]
  test.each(vectors)('%#', async (text) => {
    const result = readResultRef(JSON.parse(text))
    expect(result).toBeDefined()
    expect(await resultIdHolds(result as ResultRef)).toBe(true)
  })
})

// ── What a result says about itself (IMP-COR-004) ───────────────────────────

const SEMANTICS_ID = 'sha256:1a8f148f703c162711c0e32c63f419fb3d9ec665d59c818f4f3b27aeda6f0f75'
const WITHOUT_SEMANTICS_ID = 'sha256:c7381695a7b5a2e83d25eb36eb491f26c9d78439308a4aa94ef91a52f627a5f5'

const heat = {
  content: 'sha256:d9b500d4b745d280a587743703cdd3484fa11c40dd3b29e395f5e21238a93ed5' as const,
  bytes: '44',
  mediaType: 'application/json',
  representation: { schema: 'heat.field-1d', version: '1' },
  provenance: {
    kind: 'computed' as const,
    source,
    operation: { name: 'solve', version: '2', schema: 'theorem.operation' },
    inputs: {
      boundary:
        'sha256:cab56572037d1b686fe53ee4666547d769611a794f203fb683bcb76e623c1add' as const,
    },
  },
  reproducibility: 'deterministic' as const,
}

const cappedSemantics: ResultSemantics = {
  lifecycle: 'completed',
  coverage: { kind: 'partial', scope: 'first 100 of 4210 rows', reason: 'row cap' },
  exactness: { kind: 'exact_in_domain', domain: 'returned rows' },
  termination: { kind: 'budget_exceeded', budget: '10000 iterations' },
  evidenceClass: 'integration',
  units: 'degC',
  valueMeaning: { kind: 'measurement' },
  assumptions: ['steady state'],
  dependencyRefs: [
    {
      resource: { kind: 'graph-object', objectId: 'heat', objectType: 'document' },
      revision: 7,
      revisionKind: 'native_document',
      contentDigest: 'c7',
    },
  ],
}

const completeSemantics = (
  overrides: Partial<ResultSemantics> = {},
): ResultSemantics => ({
  lifecycle: 'completed',
  coverage: { kind: 'complete_for_snapshot', snapshot: 'orders@2026-11-30' },
  exactness: { kind: 'exact_in_domain', domain: 'all rows' },
  evidenceClass: 'unit_model',
  ...overrides,
})

describe('a result carries its semantics', () => {
  test('the id the owner computes for a result with semantics, and the id it had without them', async () => {
    const withSemantics = await resultRef({ ...heat, semantics: cappedSemantics })
    expect(withSemantics.id).toBe(SEMANTICS_ID)
    expect(await resultIdHolds(withSemantics)).toBe(true)
    // An absent member is left out of the record, so a record that states
    // none keeps the id it had before the member existed.
    const without = await resultRef(heat)
    expect(without.id).toBe(WITHOUT_SEMANTICS_ID)
    expect('semantics' in without).toBe(false)
    const explicitlyAbsent = await resultRef({ ...heat, semantics: undefined })
    expect(explicitlyAbsent.id).toBe(WITHOUT_SEMANTICS_ID)
  })

  test('semantics are part of what the id digests, so a result cannot be upgraded under its old id', async () => {
    const result = await resultRef({ ...heat, semantics: cappedSemantics })
    const upgraded = {
      ...result,
      semantics: {
        ...cappedSemantics,
        coverage: { kind: 'complete_for_snapshot', snapshot: 'orders@2026-11-30' },
      },
    }
    expect(await resultIdHolds(upgraded as ResultRef)).toBe(false)
    expect(readResultRef(JSON.parse(JSON.stringify(result)))).toEqual(result)
  })

  test('a single success flag, a confidence number or an unknown member is refused', () => {
    const wire = JSON.parse(JSON.stringify(cappedSemantics)) as Record<string, unknown>
    expect(readResultSemantics(wire)).toEqual(cappedSemantics)
    for (const extra of [{ confidence: 0.9 }, { success: true }, { witnesses: [] }])
      expect(readResultSemantics({ ...wire, ...extra })).toBeUndefined()
    // Each axis keeps its own shape: a bare string where an object is meant, a
    // missing member of a variant, a member another variant owns.
    expect(readResultSemantics({ ...wire, coverage: 'partial' })).toBeUndefined()
    expect(readResultSemantics({ ...wire, coverage: { kind: 'partial', scope: 'x' } })).toBeUndefined()
    expect(
      readResultSemantics({ ...wire, exactness: { kind: 'approximate', domain: 'x' } }),
    ).toBeUndefined()
    expect(readResultSemantics({ ...wire, lifecycle: 'finished' })).toBeUndefined()
    expect(readResultSemantics({ ...wire, termination: null })).toBeUndefined()
    // The owner leaves an empty list out, so a record that wrote one would not have its id.
    expect(readResultSemantics({ ...wire, assumptions: [] })).toBeUndefined()
    expect(semanticsProblem({ ...cappedSemantics, evidenceClass: ' ' })).toBe(
      'the evidence class is empty',
    )
    expect(
      semanticsProblem({
        ...cappedSemantics,
        exactness: { kind: 'approximate', method: '' },
      }),
    ).toBe('the approximation method is empty')
  })

  test('creating a result with refused semantics says why', async () => {
    await expect(
      resultRef({ ...heat, semantics: { ...cappedSemantics, evidenceClass: '' } }),
    ).rejects.toThrow('the evidence class is empty')
    const result = await resultRef({ ...heat, semantics: cappedSemantics })
    expect(
      readResultRef({ ...result, semantics: { ...cappedSemantics, extra: 1 } }),
    ).toBeUndefined()
  })

  test('a witness listed twice, or a reference that names nothing, is refused', () => {
    const witness = {
      resource: { kind: 'graph-object' as const, objectId: 'candidate-1' },
      revision: 3,
      revisionKind: 'native_document' as const,
    }
    expect(semanticsProblem({ ...cappedSemantics, witnessRefs: [witness, witness] })).toBe(
      'a witness is listed twice',
    )
    expect(
      semanticsProblem({
        ...cappedSemantics,
        witnessRefs: [{ resource: { kind: 'graph-object', objectId: ' ' } }],
      }),
    ).toBe('a reference names nothing or contradicts itself')
    expect(
      semanticsProblem({
        ...cappedSemantics,
        witnessRefs: [{ ...witness, revisionKind: 'native_document', revision: 'v3' }],
      }),
    ).toBe('a reference names nothing or contradicts itself')
  })
})

// AT-COR-004-01, as the UI reads a stored result.
describe('coverage and exactness are two facts', () => {
  test('a capped search stays partial and exact in its domain; an approximate complete result stays complete and approximate', async () => {
    const capped = await resultRef({
      ...heat,
      semantics: completeSemantics({
        coverage: { kind: 'partial', scope: 'first 100 of 4210 rows', reason: 'row cap' },
        exactness: { kind: 'exact_in_domain', domain: 'returned rows' },
      }),
    })
    const sampled = await resultRef({
      ...heat,
      semantics: completeSemantics({
        exactness: { kind: 'approximate', method: 'hyperloglog p=14' },
      }),
    })
    const read = (result: ResultRef) => readResultRef(JSON.parse(JSON.stringify(result)))?.semantics
    expect(read(capped)?.coverage.kind).toBe('partial')
    expect(read(capped)?.exactness.kind).toBe('exact_in_domain')
    expect(read(sampled)?.coverage.kind).toBe('complete_for_snapshot')
    expect(read(sampled)?.exactness.kind).toBe('approximate')
    expect(capped.id).not.toBe(sampled.id)
    expect(isPlainSuccess(read(capped)!)).toBe(false)
    expect(isPlainSuccess(read(sampled)!)).toBe(false)
  })

  // The exact bytes theorem-apps' artifact_result tests carry: a capped search
  // (partial and exact in its domain), then an approximate result covering
  // every requested row (complete for its snapshot and approximate), as
  // canonical JSON. Rust wrote them; this reads and writes them back unchanged.
  const SHARED_SEMANTICS =
    '[{"coverage":{"kind":"partial","reason":"row cap","scope":"first 100 of 4210 rows"},"evidenceClass":"integration","exactness":{"domain":"returned rows","kind":"exact_in_domain"},"lifecycle":"completed","stopReason":"row cap of 100 reached","termination":{"kind":"completed"}},{"assumptions":["hash is uniform"],"coverage":{"kind":"complete_for_snapshot","snapshot":"orders@2026-11-30"},"evidenceClass":"integration","exactness":{"kind":"approximate","method":"hyperloglog p=14"},"lifecycle":"completed","units":"customers","valueMeaning":{"kind":"count"}}]'
  const SHARED_SEMANTICS_DIGEST =
    'sha256:8fa1ca5b440a0b627e151ce025056f80f034b6848307fc0ccb7c3927b412966d'

  test('the bytes Rust wrote for a capped and an approximate result read and write back unchanged', async () => {
    expect(await digestBytes(new TextEncoder().encode(SHARED_SEMANTICS))).toBe(
      SHARED_SEMANTICS_DIGEST,
    )
    const read = (JSON.parse(SHARED_SEMANTICS) as Array<unknown>).map(readResultSemantics)
    expect(read.every((semantics) => semantics !== undefined)).toBe(true)
    // JSON -> TS -> JSON: the same bytes.
    expect(canonicalJson(read)).toBe(SHARED_SEMANTICS)
    const [capped, sampled] = read as Array<ResultSemantics>
    expect(capped.coverage).toEqual({
      kind: 'partial',
      scope: 'first 100 of 4210 rows',
      reason: 'row cap',
    })
    expect(capped.exactness).toEqual({ kind: 'exact_in_domain', domain: 'returned rows' })
    expect(sampled.coverage).toEqual({
      kind: 'complete_for_snapshot',
      snapshot: 'orders@2026-11-30',
    })
    expect(sampled.exactness).toEqual({ kind: 'approximate', method: 'hyperloglog p=14' })
    expect(sampled.valueMeaning).toEqual({ kind: 'count' })
    expect(isPlainSuccess(capped)).toBe(false)
    expect(isPlainSuccess(sampled)).toBe(false)
  })
})

// AT-COR-004-03, the UI's share: every termination beside every coverage and
// exactness, through the stored record, with none but a finished, complete,
// exact computation reading as plain success.
describe('every termination survives beside independent coverage and exactness', () => {
  const terminations: Array<ComputationTermination> = [
    { kind: 'completed' },
    { kind: 'converged_under_contract', criterion: 'residual < 1e-6' },
    { kind: 'bounded_complete', bound: 'depth 6' },
    { kind: 'suspended' },
    { kind: 'cancelled' },
    { kind: 'budget_exceeded', budget: '10000 iterations' },
    { kind: 'diverged', reason: 'residual grew' },
    { kind: 'typed_fault', code: 'singular', detail: 'rank 3 of 4' },
  ]
  const coverages: Array<Coverage> = [
    { kind: 'complete_for_snapshot', snapshot: 's' },
    { kind: 'partial', scope: 'x', reason: 'y' },
    { kind: 'unknown', reason: 'z' },
  ]
  const exactnesses: Array<Exactness> = [
    { kind: 'exact_in_domain', domain: 'd' },
    { kind: 'approximate', method: 'm' },
    { kind: 'saturated', bound: 'b' },
    { kind: 'qualified', qualifier: 'q' },
  ]

  test('all 96 combinations keep every tag and have their own id', async () => {
    const ids = new Set<string>()
    let plain = 0
    for (const termination of terminations)
      for (const coverage of coverages)
        for (const exactness of exactnesses) {
          const result = await resultRef({
            ...heat,
            semantics: completeSemantics({ termination, coverage, exactness }),
          })
          const read = readResultRef(JSON.parse(JSON.stringify(result)))
          expect(read).toEqual(result)
          expect(await resultIdHolds(read!)).toBe(true)
          expect(read!.semantics!.termination).toEqual(termination)
          expect(read!.semantics!.coverage).toEqual(coverage)
          expect(read!.semantics!.exactness).toEqual(exactness)
          ids.add(result.id)
          if (isPlainSuccess(read!.semantics!)) {
            plain += 1
            expect(termination.kind).toBe('completed')
          }
        }
    expect(ids.size).toBe(8 * 3 * 4)
    expect(plain).toBe(1)
  })

  test('only a complete, exact, finished computation is plain success', () => {
    expect(isPlainSuccess(completeSemantics())).toBe(true)
    expect(isPlainSuccess(completeSemantics({ termination: { kind: 'completed' } }))).toBe(true)
    for (const termination of terminations.slice(1))
      expect(isPlainSuccess(completeSemantics({ termination }))).toBe(false)
    for (const lifecycle of [
      'refused',
      'failed_before_effect',
      'awaiting',
      'cancelled_before_effect',
      'partially_completed',
      'effect_unknown',
    ] as const)
      expect(isPlainSuccess(completeSemantics({ lifecycle }))).toBe(false)
  })
})
