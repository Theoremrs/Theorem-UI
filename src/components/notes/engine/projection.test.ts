// SOURCING: the registry's `BlockToolDescriptor` (a capture-shaped descriptor,
// the same one `tools.test.tsx` mounts) and the native projection contract
// `theorem-surface-contracts::projection`. The host is a stand-in: these cases
// are about derivation, exactness and what a refusal is allowed to carry, not
// about a transport. The mounted cases are in `tools.test.tsx`; the real route's
// cases are in `rustyred-thg-server/tests/theorem_document_projection.rs`.
import { describe, expect, test } from 'bun:test'
import type { BlockDescriptor, BlockField } from '@/lib/pages/registry/registry'
import {
  MAX_PROJECTION_DEPTH,
  PROJECTION_WIRE_SCHEMA,
  deriveProjection,
  nestedProjectionRequest,
  projectionDiagnosis,
  readNestedProjection,
  readProjection,
  referenceKey,
} from './projection'
import type {
  ProjectionAnswer,
  ProjectionHost,
  ProjectionOutcome,
  ProjectionRequest,
} from './projection'

/** One descriptor, with everything a case does not care about filled in. */
function descriptor(
  kind: string,
  options: {
    readonly class?: BlockDescriptor['class']
    readonly fields?: readonly BlockField[]
  } = {},
): BlockDescriptor {
  return {
    kind,
    stableId: `blk.${kind}.v1`,
    class: options.class ?? { class: 'authored' },
    surface: 'doc',
    body: 'native',
    textBearing: false,
    inToolbox: false,
    toolbox: { title: kind, icon: kind },
    shortcut: null,
    rendererBinding: `theorem.block.${kind}`,
    inlineTools: [],
    tunes: [],
    conversion: [],
    dataSchema: { kind, fields: [...(options.fields ?? [])] },
    sanitize: {},
    paste: {},
  }
}

/** A reference field as the wire spells it: `value: { reference: { target } }`. */
function referenceField(
  name = 'source',
  target: 'document' | 'collection_or_view' = 'document',
): BlockField {
  return {
    name,
    class: 'immutable',
    required: true,
    value: { reference: { target } },
  }
}

const PROJECTION_CLASS = {
  class: 'projection',
  edit: 'read_only',
} as BlockDescriptor['class']

const source = (reference: object) => ({
  source: JSON.stringify(reference),
})

/** A stand-in host: one read method, recording what it was asked. */
function host(
  respond: (request: ProjectionRequest) => ProjectionAnswer | Error,
) {
  const requests: ProjectionRequest[] = []
  const reader: ProjectionHost = {
    async read(request) {
      requests.push(request)
      const result = respond(request)
      if (result instanceof Error) throw result
      return result
    },
  }
  return { host: reader, requests }
}

/** An answer about `request`, so a case states only what it is about. */
function answer(
  request: ProjectionRequest,
  overrides: Partial<ProjectionAnswer> = {},
): ProjectionAnswer {
  return {
    schema: PROJECTION_WIRE_SCHEMA,
    documentId: request.documentId,
    blockId: request.blockId,
    state: 'resolved',
    reference: { type: 'document', id: 'source-note' },
    pinned: false,
    revision: '12',
    blocks: [
      {
        blockId: 'b1',
        kind: 'paragraph',
        markdown: 'The source paragraph.',
        headingPath: '',
      },
    ],
    markdown: 'The source paragraph.\n',
    ...overrides,
  }
}

describe('a projection is what the registry declares, not what a kind is called', () => {
  test('a projection class with a reference field derives its source', () => {
    const derived = deriveProjection(
      descriptor('blk.my-embed.v1', {
        class: PROJECTION_CLASS,
        fields: [referenceField()],
      }),
      source({ type: 'document', id: 'note-1', block: 'k3x9ab' }),
    )
    expect(derived).toEqual({
      kind: 'projection',
      field: 'source',
      target: 'document',
      reference: { type: 'document', id: 'note-1', block: 'k3x9ab' },
    })
  })

  test('a kind called transclusion is not a projection unless its class says so', () => {
    expect(
      deriveProjection(
        descriptor('transclusion', { fields: [referenceField()] }),
        source({ type: 'document', id: 'note-1' }),
      ),
    ).toEqual({ kind: 'authored' })
  })

  test('a projection kind with no reference field is malformed, not guessed from its name', () => {
    expect(
      deriveProjection(
        descriptor('blk.collection-view.v1', { class: PROJECTION_CLASS }),
        {},
      ),
    ).toEqual({
      kind: 'malformed',
      reason: 'a blk.collection-view.v1 declares no reference field to project',
    })
  })

  test('a declared target refuses a source it does not admit', () => {
    expect(
      deriveProjection(
        descriptor('view', {
          class: PROJECTION_CLASS,
          fields: [referenceField('source', 'collection_or_view')],
        }),
        source({ type: 'document', id: 'note-1' }),
      ),
    ).toEqual({
      kind: 'malformed',
      reason: 'a document reference does not fit a field of collection_or_view',
    })
  })

  test('a kind the registration does not declare is unknown, not malformed', () => {
    expect(deriveProjection(undefined, { source: 'anything' })).toEqual({
      kind: 'unknown',
    })
  })
})

describe('a stored source has one shape, and the pin survives it exactly', () => {
  test('a pin past the exact-integer range stays decimal text', () => {
    const derived = deriveProjection(
      descriptor('embed', {
        class: PROJECTION_CLASS,
        fields: [referenceField()],
      }),
      source({
        type: 'document',
        id: 'note-1',
        pinnedRevision: '9007199254740993',
      }),
    )
    if (derived.kind !== 'projection')
      throw new Error(
        derived.kind === 'malformed' ? derived.reason : derived.kind,
      )
    expect(derived.reference.pinnedRevision).toBe('9007199254740993')
  })

  test('a source that is absent, not JSON, or not a reference is refused by name', () => {
    const target = descriptor('embed', {
      class: PROJECTION_CLASS,
      fields: [referenceField()],
    })
    expect(deriveProjection(target, {})).toEqual({
      kind: 'malformed',
      reason: 'a embed holds no `source` to project',
    })
    expect(deriveProjection(target, { source: 'not json' })).toEqual({
      kind: 'malformed',
      reason: 'the stored source is not the JSON a reference is',
    })
    expect(deriveProjection(target, source({ id: 'note-1' }))).toEqual({
      kind: 'malformed',
      reason: 'the stored source names no reference type (undefined)',
    })
    expect(
      deriveProjection(target, source({ type: 'object', id: 'n1' })),
    ).toEqual({
      kind: 'malformed',
      reason: 'the stored source names an unknown reference type (object)',
    })
  })

  test('a pin is text or it is not a pin', () => {
    const target = descriptor('embed', {
      class: PROJECTION_CLASS,
      fields: [referenceField()],
    })
    for (const pin of [7, '07', '1e3', '-1']) {
      expect(
        deriveProjection(
          target,
          source({ type: 'document', id: 'n1', pinnedRevision: pin }),
        ),
      ).toMatchObject({ kind: 'malformed' })
    }
  })

  test('one extent, never two, and only a document has one', () => {
    const target = descriptor('embed', {
      class: PROJECTION_CLASS,
      fields: [referenceField('source', 'collection_or_view')],
    })
    expect(
      deriveProjection(
        target,
        source({ type: 'collection', id: 'c1', block: 'b' }),
      ),
    ).toEqual({
      kind: 'malformed',
      reason: 'only a document reference names a block or heading',
    })
    expect(
      deriveProjection(
        descriptor('embed', {
          class: PROJECTION_CLASS,
          fields: [referenceField()],
        }),
        source({ type: 'document', id: 'n1', block: 'a', heading: 'Plan' }),
      ),
    ).toEqual({
      kind: 'malformed',
      reason: 'the stored source names a heading and a block, not one extent',
    })
  })

  test('a reference key compares every qualifier', () => {
    expect(referenceKey({ type: 'document', id: 'n1' })).not.toBe(
      referenceKey({ type: 'document', id: 'n1', block: 'b' }),
    )
  })
})

describe('a read answers a state, and a refusal carries no content', () => {
  const request: ProjectionRequest = { documentId: 'host', blockId: 'p1' }

  test('a resolved answer keeps its exact revision and content', async () => {
    const { host: reader } = host((ask) =>
      answer(ask, { revision: '9007199254740993' }),
    )
    const outcome = await readProjection(reader, request)
    expect(outcome.state).toBe('resolved')
    expect(outcome.revision).toBe('9007199254740993')
    expect(outcome.markdown).toBe('The source paragraph.\n')
    expect(outcome.blocks).toHaveLength(1)
  })

  test('missing, denied, recursive and unsupported keep their diagnosis and drop content', async () => {
    for (const state of [
      'missing',
      'denied',
      'recursive',
      'unsupported',
    ] as const) {
      const { host: reader } = host((ask) =>
        answer(ask, { state, reason: `${state} detail` }),
      )
      const outcome = await readProjection(reader, request)
      expect(outcome.state).toBe(state)
      expect(outcome.reason).toBe(`${state} detail`)
      expect(outcome.blocks).toEqual([])
      expect(outcome.markdown).toBe('')
    }
  })

  test('an answer about another block or schema is not rendered as this one', async () => {
    const other = host((ask) => answer(ask, { blockId: 'p2' }))
    expect((await readProjection(other.host, request)).state).toBe(
      'unsupported',
    )
    const schema = host((ask) =>
      answer(ask, { schema: 'theorem-document-projection/2' }),
    )
    expect((await readProjection(schema.host, request)).state).toBe(
      'unsupported',
    )
  })

  test('a resolved document without a revision cannot be chained, so it is refused', async () => {
    const { host: reader } = host((ask) => answer(ask, { revision: undefined }))
    expect((await readProjection(reader, request)).state).toBe('unsupported')
  })

  test('a host that cannot answer is pending, not missing', async () => {
    const { host: reader } = host(() => new Error('offline'))
    const outcome = await readProjection(reader, request)
    expect(outcome.state).toBe('pending')
    expect(outcome.reason).toBe('offline')
  })

  test('a chain at the depth bound is refused before the host is asked', async () => {
    const { host: reader, requests } = host((ask) => answer(ask))
    const outcome = await readProjection(reader, {
      ...request,
      open: ['a@1', 'b@2', 'c@3'],
    })
    expect(outcome.state).toBe('recursive')
    expect(requests).toHaveLength(0)
    expect(MAX_PROJECTION_DEPTH).toBe(3)
  })

  test('resolving a projection reads, and touches nothing else on the host', async () => {
    const touched: string[] = []
    const reader = new Proxy(
      {
        read: async (ask: ProjectionRequest) => answer(ask),
      },
      {
        get(target, property, receiver) {
          touched.push(String(property))
          return Reflect.get(target, property, receiver)
        },
      },
    )
    await readProjection(reader, request)
    expect(touched).toEqual(['read'])
  })
})

describe('a nested projection is read at its parent’s exact revision', () => {
  const parent: ProjectionOutcome = {
    state: 'resolved',
    // The note the block is in, deliberately not the target: the request must
    // name the target's document, which is the reference's id.
    documentId: 'host-note',
    reference: { type: 'document', id: 'source-note', pinnedRevision: '42' },
    pinned: true,
    revision: '42',
    blocks: [],
    markdown: '',
  }

  test('the request names the pinned revision and the chain it belongs to', () => {
    expect(nestedProjectionRequest(parent, 'p9', [])).toEqual({
      documentId: 'source-note',
      blockId: 'p9',
      revision: '42',
      open: ['source-note@42'],
    })
  })

  test('reading it asks the host once, at that revision, never for the head', async () => {
    const { host: reader, requests } = host((ask) => answer(ask))
    const outcome = await readNestedProjection(reader, parent, 'p9', [])
    expect(outcome?.state).toBe('resolved')
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ revision: '42' })
    expect(requests.some((ask) => ask.revision === undefined)).toBe(false)
  })

  test('a collection or view has no revision of its own, so no nested revision is invented', () => {
    const collection: ProjectionOutcome = {
      ...parent,
      documentId: 'reading',
      reference: { type: 'collection', id: 'reading' },
      pinned: false,
      revision: undefined,
    }
    expect(nestedProjectionRequest(collection, 'p9', [])).toBeUndefined()
  })
})

describe('the surface says what happened in one line', () => {
  const outcome = (state: ProjectionOutcome['state']): ProjectionOutcome => ({
    state,
    pinned: false,
    blocks: [],
    markdown: '',
  })

  test('every state has a label, and a reason is kept as detail', () => {
    expect(projectionDiagnosis(outcome('pending')).label).toBe('Not read yet')
    expect(
      projectionDiagnosis({ ...outcome('missing'), reason: 'gone' }),
    ).toEqual({
      label: 'The source is not here',
      detail: 'gone',
    })
    expect(projectionDiagnosis(outcome('denied')).label).toBe(
      'You cannot read the source',
    )
    expect(projectionDiagnosis(outcome('recursive')).label).toBe(
      'This would show the note itself',
    )
    expect(projectionDiagnosis(outcome('unsupported')).label).toBe(
      'This kind of source cannot be shown yet',
    )
  })

  test('a pinned resolution names its revision', () => {
    expect(
      projectionDiagnosis({
        ...outcome('resolved'),
        pinned: true,
        revision: '9007199254740993',
      }).label,
    ).toBe('Pinned at revision 9007199254740993')
  })
})
