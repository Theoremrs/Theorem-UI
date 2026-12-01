// IMP-COR-002: durable reference bridges are lossless. A native CAD part, an
// app record and an artifact result are named by their owner's identity, a
// revision of a stated kind and, when the owner states one, a content digest
// and a selector; they cross between the browser and the Rust owner without
// losing any of it, and what an artifact family cannot hold is refused by
// name, never trimmed or guessed. The fixture below is the same text, byte
// for byte, as theorem-apps' artifact_provenance tests carry.
import { describe, expect, test } from 'bun:test'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  canonicalJson,
  digestOf,
  isPinnedLocation,
  locationResult,
  locationSource,
  locationSubject,
  readReferenceLocation,
  resourceIdentity,
  resultLocation,
  revisionsAgree,
  sameLocation,
  sourceLocation,
  subjectLocation,
} from './index'
import type {
  ArtifactSourceRef,
  ObservationRef,
  ReferenceLocation,
  ResultRef,
  SubjectRef,
} from './index'

const SHARED_LOCATIONS = `[{"resource":{"id":"bracket","kind":"extension","namespace":"acme.cad","resourceType":"part"},"revision":"c41f9e2","revisionKind":"graph_commit","selector":{"edge":["e3","e4"],"face":"f12"}},{"resource":{"id":"bracket","kind":"extension","namespace":"other.cad","resourceType":"part"},"revision":"c41f9e2","revisionKind":"graph_commit","selector":{"edge":["e3","e4"],"face":"f12"}},{"contentDigest":"sha256:0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0","resource":{"kind":"record","objectId":"inv-1042","objectType":"invoice"},"revision":12,"revisionKind":"native_document"},{"resource":{"artifactId":"sha256:c7381695a7b5a2e83d25eb36eb491f26c9d78439308a4aa94ef91a52f627a5f5","kind":"artifact"},"revision":"sha256:d9b500d4b745d280a587743703cdd3484fa11c40dd3b29e395f5e21238a93ed5","revisionKind":"content_digest"},{"contentDigest":"c7","resource":{"kind":"graph-object","objectId":"heat","objectType":"document"},"revision":7,"revisionKind":"native_document"}]`
const SHARED_LOCATIONS_DIGEST =
  'sha256:2fac9f48236fdec1028952ba4f425284fbd9314a6dcef48e5eaae13f21287159'

const document: ArtifactSourceRef = {
  kind: 'document',
  documentId: 'heat',
  position: '7',
  contentDigest: 'c7',
}
const commit = (path?: string): ArtifactSourceRef => ({
  kind: 'commit',
  repository: 'github.com/theorem/apps',
  commit: '9f2c1ab',
  ...(path !== undefined && { path }),
})
const result = {
  id: 'sha256:c7381695a7b5a2e83d25eb36eb491f26c9d78439308a4aa94ef91a52f627a5f5',
  content:
    'sha256:d9b500d4b745d280a587743703cdd3484fa11c40dd3b29e395f5e21238a93ed5',
} as const
const observation: ObservationRef = {
  schema: ARTIFACT_RUNTIME_SCHEMA,
  runId: 'run-1',
  index: '3',
  domain: 'physical-time',
  time: '30',
  stateDigest: `sha256:${'a'.repeat(64)}`,
}

/** What the wire does to a value: the bytes a peer reads. */
const overTheWire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

const ok = <T>(bridged: { status: string; value?: T }): T => {
  expect(bridged.status).toBe('ok')
  return bridged.value as T
}

describe('native CAD, app-record and artifact references cross the serializers whole (AT-COR-002-01)', () => {
  const wire = JSON.parse(SHARED_LOCATIONS) as Array<unknown>
  type Five = [
    ReferenceLocation,
    ReferenceLocation,
    ReferenceLocation,
    ReferenceLocation,
    ReferenceLocation,
  ]
  const locations = wire.map(
    (entry) => readReferenceLocation(entry) as ReferenceLocation,
  ) as Five

  test('the fixture is the bytes the Rust owner holds, and every location reads', async () => {
    expect(canonicalJson(wire)).toBe(SHARED_LOCATIONS)
    expect(await digestOf(wire)).toBe(SHARED_LOCATIONS_DIGEST)
    expect(locations).toHaveLength(5)
    for (const location of locations) expect(location).toBeDefined()
    expect(overTheWire(locations)).toEqual(locations)
  })

  test('owner, id, revision kind and selected revision are what the owner wrote', () => {
    const [cad, , record, artifact, source] = locations
    expect(resourceIdentity(cad.resource)).toBe(
      'extension:acme.cad:part:bracket',
    )
    expect(cad.revisionKind).toBe('graph_commit')
    expect(cad.revision).toBe('c41f9e2')
    expect(cad.selector).toEqual({ edge: ['e3', 'e4'], face: 'f12' })
    expect(resourceIdentity(record.resource)).toBe('record:invoice:inv-1042')
    expect(record.revisionKind).toBe('native_document')
    expect(record.revision).toBe(12)
    expect(artifact.revisionKind).toBe('content_digest')
    expect(artifact.revision).toBe(result.content)
    expect(source.revision).toBe(7)
    expect(source.contentDigest).toBe('c7')
  })

  test('the same display name from two apps stays two identities', () => {
    const [cad, otherCad] = locations
    expect(cad.revision).toBe(otherCad.revision)
    expect(cad.selector).toEqual(otherCad.selector)
    expect(resourceIdentity(cad.resource)).not.toBe(
      resourceIdentity(otherCad.resource),
    )
    expect(sameLocation(cad, otherCad)).toBe(false)
    expect(sameLocation(cad, overTheWire(cad))).toBe(true)
  })

  test('the artifact families read back what is theirs and refuse what is not', () => {
    const [cad, otherCad, record, artifact, source] = locations
    for (const foreign of [cad, otherCad, record])
      expect(locationSubject(foreign).status).toBe('unrepresentable')
    expect(ok(locationSubject(artifact))).toEqual({
      kind: 'result',
      result: { id: result.id, content: result.content },
    })
    expect(ok(locationSubject(source))).toEqual({
      kind: 'source',
      source: document,
    })
    expect(sameLocation(artifact, resultLocation(result))).toBe(true)
    expect(overTheWire(resultLocation(result))).toEqual(artifact)
    expect(overTheWire(sourceLocation(document))).toEqual(source)
  })
})

describe('every artifact family survives the trip through a location and its JSON', () => {
  test('a document source keeps its position, its digest and its kind', () => {
    const location = overTheWire(sourceLocation(document))
    expect(location.revisionKind).toBe('native_document')
    expect(location.contentDigest).toBe('c7')
    expect(ok(locationSource(location))).toEqual(document)
  })

  test('a commit source, with and without its path, is a reference and not a limitation', () => {
    for (const source of [commit(), commit('src/app.ts')]) {
      const location = overTheWire(sourceLocation(source))
      expect(location.revisionKind).toBe('graph_commit')
      expect(ok(locationSource(location))).toEqual(source)
    }
  })

  test('a result keeps its id and the digest of its bytes', () => {
    const location = overTheWire(resultLocation(result))
    expect(location.resource).toEqual({
      kind: 'artifact',
      artifactId: result.id,
    })
    expect(ok(locationResult(location))).toEqual({
      id: result.id,
      content: result.content,
    })
    // A location that was never pinned still names the result.
    const { revision: _revision, revisionKind: _kind, ...live } = location
    expect(ok(locationResult(live))).toEqual({ id: result.id })
  })

  test('a moment keeps its run, its state and the whole observation it selects', () => {
    const subject: SubjectRef = { kind: 'moment', observation }
    const location = overTheWire(ok(subjectLocation(subject)))
    expect(location.resource).toEqual({ kind: 'run', runId: 'run-1' })
    expect(location.revision).toBe(observation.stateDigest)
    expect(ok(locationSubject(location))).toEqual({
      kind: 'moment',
      observation,
    })
    // A selector that names another state or another run is not this moment.
    expect(
      locationSubject({ ...location, revision: `sha256:${'b'.repeat(64)}` })
        .status,
    ).toBe('unrepresentable')
    expect(
      locationSubject({
        ...location,
        resource: { kind: 'run', runId: 'run-2' },
      }).status,
    ).toBe('unrepresentable')
    expect(locationSubject({ resource: location.resource }).status).toBe(
      'unrepresentable',
    )
  })

  test('subjects of each family name what they point at', () => {
    const asResult: SubjectRef = {
      kind: 'result',
      result: result as unknown as ResultRef,
    }
    expect(ok(locationSubject(ok(subjectLocation(asResult))))).toEqual({
      kind: 'result',
      result: { id: result.id, content: result.content },
    })
    expect(
      ok(
        locationSubject(
          ok(subjectLocation({ kind: 'source', source: document })),
        ),
      ),
    ).toEqual({ kind: 'source', source: document })
  })

  test('an observation too large for a selector is refused, not cut', () => {
    const large = { ...observation, runId: 'r'.repeat(5000) }
    expect(subjectLocation({ kind: 'moment', observation: large }).status).toBe(
      'unrepresentable',
    )
  })
})

describe('a location that fits two native identities is ambiguous, one that cannot be held whole is refused', () => {
  test('a graph object with no document hint may be a document or anything else', () => {
    const location: ReferenceLocation = {
      resource: { kind: 'graph-object', objectId: 'heat' },
      revision: 7,
      revisionKind: 'native_document',
      contentDigest: 'c7',
    }
    expect(locationSource(location).status).toBe('ambiguous')
    expect(locationSubject(location).status).toBe('ambiguous')
  })

  test('an artifact whose id is not a digest may not be a result', () => {
    const location: ReferenceLocation = {
      resource: { kind: 'artifact', artifactId: 'report-2026' },
      revision: result.content,
      revisionKind: 'content_digest',
    }
    expect(locationResult(location).status).toBe('ambiguous')
    expect(locationSubject(location).status).toBe('ambiguous')
  })

  test('a family never trims what its location carries', () => {
    const base = sourceLocation(document)
    const refused = (location: ReferenceLocation, what: RegExp) => {
      const bridged = locationSource(location)
      expect(bridged.status).toBe('unrepresentable')
      expect('reason' in bridged && bridged.reason).toMatch(what)
    }
    refused(
      {
        ...base,
        range: {
          start: { line: 0, character: 0 },
          end: { line: 1, character: 0 },
          unit: 'utf16',
        },
      },
      /a range/,
    )
    refused({ ...base, selector: { cell: 'b2' } }, /a selector/)
    refused({ ...base, anchor: { kind: 'comment', id: 'c1' } }, /an anchor/)
    const { contentDigest: _digest, ...undigested } = base
    refused(undigested, /digest of its content/)
    refused({ ...base, revisionKind: 'graph_commit' }, /not a native_document/)
    const { revision: _revision, revisionKind: _kind, ...live } = base
    refused(live, /live/)
    refused({ ...base, revision: 'not-a-position' }, /contradicts itself/)
    // A result has no place for a content digest of its own, nor a commit for one.
    expect(
      locationResult({ ...resultLocation(result), contentDigest: 'c7' }).status,
    ).toBe('unrepresentable')
    expect(
      locationSource({ ...sourceLocation(commit()), contentDigest: 'c7' })
        .status,
    ).toBe('unrepresentable')
    expect(
      locationSource({ resource: { kind: 'run', runId: 'r' } }).status,
    ).toBe('unrepresentable')
  })
})

describe('a revision keeps its spelling and its meaning', () => {
  test('7 and "7" are one native revision; a digest or a commit id is never normalized', () => {
    expect(revisionsAgree(7, '7')).toBe(true)
    expect(revisionsAgree('7', 7)).toBe(true)
    expect(revisionsAgree(7, 8)).toBe(false)
    expect(revisionsAgree('c41f9e2', 'C41F9E2')).toBe(false)
    expect(
      ok(locationSource({ ...sourceLocation(document), revision: '7' })),
    ).toEqual(document)
    expect(
      ok(locationSource({ ...sourceLocation(document), revision: '007' })),
    ).toEqual(document)
  })

  test('a position past 2^53 travels as text and comes back exactly', () => {
    const big: ArtifactSourceRef = {
      ...document,
      position: '18446744073709551615',
    }
    const location = overTheWire(sourceLocation(big))
    expect(location.revision).toBe('18446744073709551615')
    expect(ok(locationSource(location))).toEqual(big)
    expect(
      locationSource({ ...location, revision: '18446744073709551616' }).status,
    ).toBe('unrepresentable')
  })

  test('the kind says what the revision is: a number cannot be a commit and a digest cannot be a number', () => {
    expect(
      readReferenceLocation({
        resource: { kind: 'record', objectType: 'invoice', objectId: 'i' },
        revision: 12,
        revisionKind: 'content_digest',
      }),
    ).toBeUndefined()
    expect(
      readReferenceLocation({
        resource: { kind: 'record', objectType: 'invoice', objectId: 'i' },
        revisionKind: 'native_document',
      }),
    ).toBeUndefined()
    expect(
      locationSource({ ...sourceLocation(commit()), revision: 12 }).status,
    ).toBe('unrepresentable')
  })

  test('a location written before kinds existed still reads, and names no kind', () => {
    const old: ReferenceLocation = {
      resource: { kind: 'graph-object', objectId: 'heat' },
      revision: 7,
    }
    expect(readReferenceLocation(old)).toEqual(old)
    expect(isPinnedLocation(old)).toBe(true)
    expect(readReferenceLocation({ ...old, surprise: true })).toBeUndefined()
    expect(
      readReferenceLocation({
        resource: { kind: 'graph-object', objectId: 'heat', extra: 1 },
      }),
    ).toBeUndefined()
    expect(
      readReferenceLocation({
        resource: {
          kind: 'extension',
          namespace: 'cad',
          resourceType: 't',
          id: 'i',
        },
      }),
    ).toBeUndefined()
    expect(
      readReferenceLocation({
        resource: { kind: 'graph-object', objectId: ' ' },
      }),
    ).toBeUndefined()
  })
})

// AT-COR-002-02, the browser's share: a saved reference names what it was
// saved at. A name that moves is resolved to a fixed revision once, the
// resolution is recorded, and replaying the reference uses the record.
describe('a moved alias does not change a saved reference', () => {
  const unresolved: ReferenceLocation = {
    resource: {
      kind: 'graph-object',
      objectId: 'heat',
      objectType: 'document',
    },
    revision: 'latest',
    revisionKind: 'mutable_alias',
  }
  const resolved: ReferenceLocation = {
    resource: {
      kind: 'graph-object',
      objectId: 'heat',
      objectType: 'document',
    },
    revision: 12,
    revisionKind: 'native_document',
    alias: {
      alias: 'latest',
      resolvedRevision: 12,
      resolvedKind: 'native_document',
      resolvedAt: '2026-11-30T10:00:00Z',
    },
  }

  test('a name is not a pin; its recorded resolution is', () => {
    expect(isPinnedLocation(unresolved)).toBe(false)
    expect(isPinnedLocation(resolved)).toBe(true)
    expect(readReferenceLocation(unresolved)).toEqual(unresolved)
    expect(readReferenceLocation(overTheWire(resolved))).toEqual(resolved)
  })

  test('a record that disagrees with the revision it claims, or resolves to another name, is refused', () => {
    expect(readReferenceLocation({ ...resolved, revision: 13 })).toBeUndefined()
    expect(
      readReferenceLocation({
        ...resolved,
        alias: { ...resolved.alias!, resolvedKind: 'graph_commit' },
      }),
    ).toBeUndefined()
    expect(
      readReferenceLocation({
        ...resolved,
        alias: { ...resolved.alias!, resolvedKind: 'mutable_alias' },
      }),
    ).toBeUndefined()
    expect(
      readReferenceLocation({ ...resolved, revisionKind: 'mutable_alias' }),
    ).toBeUndefined()
    // The recorded revision may be spelled as text in a browser owner.
    expect(readReferenceLocation({ ...resolved, revision: '12' })).toBeDefined()
  })

  test('an alias record is carried by a location, not by the artifact families', () => {
    expect(locationSource(resolved).status).toBe('unrepresentable')
  })
})
