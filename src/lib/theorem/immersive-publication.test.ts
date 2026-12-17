import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { bootstrap, isGuestSessionActive } from './client'
import {
  IMMERSIVE_PUBLICATION_SCHEMA,
  ImmersivePublicationError,
  PUBLISH_FAILURE_CODES,
  activateImmersiveRevision,
  publicProjectionPath,
  publicReadOf,
  readImmersiveOwnerView,
  readPublicProjection,
  revisionOffer,
  rollbackImmersiveRevision,
  runtimeSupport,
  stageImmersiveRevision,
  validateManifest,
} from './immersive-publication'
import type {
  ImmersiveManifest,
  PublicProjection,
} from './immersive-publication'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const DIGEST = `sha256:${'a'.repeat(64)}`
// sha256 of '<p>hi</p>', the source the projections below carry.
const HI_DIGEST =
  'sha256:0a4735281db700223af63abc387c351f64ea6961a1ef955631df08d96169e772'
const REVISION = `sha256:${'b'.repeat(64)}`
const NEWER = `sha256:${'c'.repeat(64)}`

const MANIFEST: ImmersiveManifest = {
  schema: IMMERSIVE_PUBLICATION_SCHEMA,
  title: 'A neutral reference',
  description: 'Two beats, one graph.',
  artifact: { documentId: 'doc_1', position: '4', contentDigest: DIGEST },
  runtime: {
    artifactRuntime: 'theorem.artifact-runtime/1',
    surfaces: 'theorem.immersive-surfaces/1',
  },
  grants: {
    surfaces: ['thread', 'composer', 'xanadu-branch', 'artifact-inspect'],
    operations: ['xanadu.expand'],
  },
  initialScene: { chapter: 'one', beat: 'a' },
  fallback: { text: '# Hello\n\nA paragraph.' },
  entry: { guided: true },
}

const projection = (revision = REVISION): PublicProjection => ({
  schema: IMMERSIVE_PUBLICATION_SCHEMA,
  slug: 'reference',
  revision,
  title: MANIFEST.title,
  description: MANIFEST.description,
  runtime: MANIFEST.runtime,
  grants: MANIFEST.grants,
  initialScene: MANIFEST.initialScene,
  fallback: MANIFEST.fallback,
  entry: MANIFEST.entry,
  artifact: {
    contentDigest: DIGEST,
    sourceDigest: HI_DIGEST,
    source: '<p>hi</p>',
  },
})

describe('the C2 manifest', () => {
  test('a complete manifest is valid as written', () => {
    const verdict = validateManifest(MANIFEST)
    expect(verdict).toEqual({ ok: true, manifest: MANIFEST })
  })

  test('an unknown schema or runtime version is publish_manifest_unsupported', () => {
    for (const changed of [
      { ...MANIFEST, schema: 'theorem.immersive-publication/2' },
      {
        ...MANIFEST,
        runtime: {
          ...MANIFEST.runtime,
          artifactRuntime: 'theorem.artifact-runtime/9',
        },
      },
      {
        ...MANIFEST,
        runtime: {
          ...MANIFEST.runtime,
          surfaces: 'theorem.immersive-surfaces/2',
        },
      },
    ]) {
      const verdict = validateManifest(changed)
      expect(verdict.ok).toBe(false)
      if (!verdict.ok) expect(verdict.code).toBe('publish_manifest_unsupported')
    }
  })

  test('an unknown surface kind or operation is publish_grant_unsupported', () => {
    for (const grants of [
      { surfaces: ['thread', 'presence'] },
      { surfaces: ['thread'], operations: ['xanadu.expand', 'files.delete'] },
    ]) {
      const verdict = validateManifest({ ...MANIFEST, grants })
      expect(verdict.ok).toBe(false)
      if (!verdict.ok) {
        expect(verdict.code).toBe('publish_grant_unsupported')
        expect(verdict.issues.join(' ')).toMatch(/presence|files\.delete/)
      }
    }
  })

  test('every other shape problem is publish_manifest_invalid, with its path', () => {
    const cases: Array<[unknown, RegExp]> = [
      [{ ...MANIFEST, tenantId: 't1' }, /tenantId/],
      [{ ...MANIFEST, title: 'x'.repeat(201) }, /title/],
      [{ ...MANIFEST, title: '   ' }, /title/],
      [{ ...MANIFEST, description: 'x'.repeat(1001) }, /description/],
      [
        { ...MANIFEST, initialScene: { blob: 'x'.repeat(8200) } },
        /initialScene/,
      ],
      [{ ...MANIFEST, fallback: { text: 'é'.repeat(8193) } }, /fallback/],
      [
        {
          ...MANIFEST,
          artifact: { ...MANIFEST.artifact, contentDigest: 'md5:x' },
        },
        /contentDigest/,
      ],
      [
        { ...MANIFEST, artifact: { ...MANIFEST.artifact, position: '04' } },
        /position/,
      ],
      [{ ...MANIFEST, grants: { surfaces: ['thread', 'thread'] } }, /twice/],
      [{ ...MANIFEST, entry: {} }, /entry/],
      ['not an object', /object/],
    ]
    for (const [input, path] of cases) {
      const verdict = validateManifest(input)
      expect(verdict.ok).toBe(false)
      if (!verdict.ok) {
        expect(verdict.code).toBe('publish_manifest_invalid')
        expect(verdict.issues.join(' ')).toMatch(path)
      }
    }
  })

  test('a 200-character title counts characters, not UTF-16 units', () => {
    expect(validateManifest({ ...MANIFEST, title: '😀'.repeat(200) }).ok).toBe(
      true,
    )
  })
})

let csrfIssued = 0
const BOOTSTRAP = {
  'GET /api/chat/v1/bootstrap': () => ({
    contract: 'theorem.chat/1',
    tenantId: 't1',
    principalId: 'alice',
    csrfToken: `csrf_${++csrfIssued}`,
    sessionId: 'sess_1',
    capabilities: [],
  }),
}

type Seen = {
  method: string
  path: string
  key: string | null
  csrf: string | null
  body: unknown
}

async function record(seen: Array<Seen>, request: Request) {
  const raw = await request.text()
  seen.push({
    method: request.method,
    path: new URL(request.url).pathname,
    key: request.headers.get('idempotency-key'),
    csrf: request.headers.get('x-csrf-token'),
    body: raw ? JSON.parse(raw) : undefined,
  })
}

test('a late account or identity-free refresh cannot widen a guest composer', async () => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let count = 0
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': async () => {
      const turn = ++count
      if (turn === 1) {
        started.resolve()
        await release.promise
      }
      if (turn === 3) return { csrfToken: 'refresh-only' }
      return {
        ...BOOTSTRAP['GET /api/chat/v1/bootstrap'](),
        principalId: turn === 2 ? 'guest:study' : 'alice',
      }
    },
  })
  try {
    const oldAccount = bootstrap(true)
    await started.promise
    await bootstrap(true)
    expect(isGuestSessionActive()).toBe(true)
    release.resolve()
    await oldAccount
    expect(isGuestSessionActive()).toBe(true)
    await bootstrap(true)
    expect(isGuestSessionActive()).toBe(true)
    await bootstrap(true)
    expect(isGuestSessionActive()).toBe(false)
  } finally {
    release.resolve()
    restore()
  }
})

describe('the owner client (C2 owner routes)', () => {
  beforeEach(async () => {
    const restore = installFakeTheorem(BOOTSTRAP)
    await bootstrap(true)
    restore()
  })

  test('stage sends the manifest with CSRF and the caller’s Idempotency-Key, and reads the revision', async () => {
    const seen: Array<Seen> = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/publish/v1/immersive/:slug/revisions': async (_p, request) => {
        await record(seen, request)
        return Response.json({ revision: REVISION }, { status: 201 })
      },
    })
    try {
      const staged = await stageImmersiveRevision('reference', MANIFEST, {
        idempotencyKey: 'op-stage-1',
      })
      expect(staged).toEqual({ revision: REVISION, reused: false })
      expect(seen).toEqual([
        {
          method: 'POST',
          path: '/api/publish/v1/immersive/reference/revisions',
          key: 'op-stage-1',
          csrf: expect.stringMatching(/^csrf_/),
          body: MANIFEST,
        },
      ])
    } finally {
      restore()
    }
  })

  test('a manifest that would be refused is refused before anything is sent', async () => {
    const seen: Array<Seen> = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/publish/v1/immersive/:slug/revisions': async (_p, request) => {
        await record(seen, request)
        return Response.json({ revision: REVISION })
      },
    })
    try {
      const refused = await stageImmersiveRevision('reference', {
        ...MANIFEST,
        grants: { surfaces: ['presence' as never] },
      }).catch((error: unknown) => error)
      expect(refused).toBeInstanceOf(ImmersivePublicationError)
      expect((refused as ImmersivePublicationError).code).toBe(
        'publish_grant_unsupported',
      )
      expect(seen).toHaveLength(0)
    } finally {
      restore()
    }
  })

  test('a stale CSRF token is refreshed and the write retried under the same key', async () => {
    const seen: Array<Seen> = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/publish/v1/immersive/:slug/activate': async (_p, request) => {
        await record(seen, request)
        if (seen.length === 1)
          return Response.json({ code: 'csrf_invalid' }, { status: 403 })
        return Response.json({ active: REVISION, previous: null })
      },
    })
    try {
      const pointer = await activateImmersiveRevision(
        'reference',
        { revision: REVISION, expectedActive: null },
        { idempotencyKey: 'op-activate-1' },
      )
      expect(pointer).toEqual({ active: REVISION, previous: null })
      expect(seen.map((s) => s.key)).toEqual(['op-activate-1', 'op-activate-1'])
      expect(seen[1]!.csrf).not.toBe(seen[0]!.csrf)
      expect(seen[0]!.body).toEqual({
        revision: REVISION,
        expectedActive: null,
      })
    } finally {
      restore()
    }
  })

  test('an activation conflict is a named failure carrying the observed active revision', async () => {
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/publish/v1/immersive/:slug/activate': () =>
        Response.json(
          { code: 'publish_activation_conflict', observed: NEWER },
          { status: 409 },
        ),
    })
    try {
      const failure = await activateImmersiveRevision('reference', {
        revision: REVISION,
        expectedActive: null,
      }).catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(ImmersivePublicationError)
      const named = failure as ImmersivePublicationError
      expect(named.code).toBe('publish_activation_conflict')
      expect(named.statusCode).toBe(409)
      expect(named.observed).toBe(NEWER)
      expect(named.reason).toMatch(/active version changed/)
    } finally {
      restore()
    }
  })

  test('rollback sends expectedActive and maps publish_rollback_unavailable', async () => {
    const seen: Array<Seen> = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/publish/v1/immersive/:slug/rollback': async (_p, request) => {
        await record(seen, request)
        return Response.json(
          { code: 'publish_rollback_unavailable' },
          { status: 409 },
        )
      },
    })
    try {
      const failure = (await rollbackImmersiveRevision('reference', {
        expectedActive: REVISION,
      }).catch((error: unknown) => error)) as ImmersivePublicationError
      expect(failure.code).toBe('publish_rollback_unavailable')
      expect(failure.observed).toBeUndefined()
      expect(seen[0]!.body).toEqual({ expectedActive: REVISION })
      expect(seen[0]!.key).toBeTruthy()
    } finally {
      restore()
    }
  })

  test('every C2 code maps to its own reason; an unknown route says the server lacks it', async () => {
    for (const code of PUBLISH_FAILURE_CODES) {
      const failure = new ImmersivePublicationError(code, 409, { code })
      expect(failure.reason).not.toMatch(/Theorem answered/)
    }
    const restore = installFakeTheorem({ ...BOOTSTRAP })
    try {
      const failure = (await stageImmersiveRevision(
        'reference',
        MANIFEST,
      ).catch((error: unknown) => error)) as ImmersivePublicationError
      expect(failure.code).toBeUndefined()
      expect(failure.statusCode).toBe(404)
      expect(failure.reason).toBe(
        'This Theorem does not offer immersive publication yet.',
      )
    } finally {
      restore()
    }
  })

  test('the owner view reads the pointer and the staged revisions', async () => {
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/publish/v1/immersive/:slug': () => ({
        slug: 'reference',
        pointer: { active: REVISION, previous: null },
        revisions: [{ revision: REVISION, title: 'A' }, { nope: true }],
      }),
    })
    try {
      expect(await readImmersiveOwnerView('reference')).toEqual({
        slug: 'reference',
        pointer: { active: REVISION, previous: null },
        revisions: [{ revision: REVISION, title: 'A' }],
      })
    } finally {
      restore()
    }
  })

  test('a slug the publish owner would refuse is never put in a path', async () => {
    await expect(
      stageImmersiveRevision('../site', MANIFEST),
    ).rejects.toBeInstanceOf(ImmersivePublicationError)
  })
})

describe('the public projection (C2 public routes)', () => {
  test('a 200 is parsed, and fields the projection must not carry are dropped', () => {
    const read = publicReadOf(200, {
      ...projection(),
      documentId: 'doc_1',
      tenantId: 't1',
      artifact: {
        contentDigest: DIGEST,
        sourceDigest: HI_DIGEST,
        source: '<p>hi</p>',
        position: '4',
      },
    })
    expect(read.state).toBe('ready')
    if (read.state !== 'ready') return
    expect(read.projection).toEqual(projection())
    expect(JSON.stringify(read.projection)).not.toMatch(/doc_1|t1"|position/)
  })

  test('404 is missing; any other failure or shape is failed', () => {
    expect(publicReadOf(404, { code: 'publish_revision_not_found' })).toEqual({
      state: 'missing',
    })
    expect(publicReadOf(503, undefined).state).toBe('failed')
    expect(publicReadOf(200, { title: 'x' }).state).toBe('failed')
  })

  test('the browser read is signed out and names the pinned revision in its path', async () => {
    const asked: Array<{ url: string; init: RequestInit }> = []
    const read = await readPublicProjection(
      'reference',
      REVISION,
      async (url, init) => {
        asked.push({ url, init })
        return Response.json(projection())
      },
    )
    expect(read.state).toBe('ready')
    expect(asked).toHaveLength(1)
    expect(new URL(asked[0]!.url).pathname).toBe(
      `/api/publish/v1/public/immersive/reference/revisions/${encodeURIComponent(REVISION)}`,
    )
    expect(asked[0]!.init.credentials).toBe('omit')
    expect(publicProjectionPath('reference')).toBe(
      '/api/publish/v1/public/immersive/reference',
    )
  })

  test('a malformed slug or revision reads nothing', async () => {
    let asked = 0
    const fetcher = async () => {
      asked++
      return Response.json(projection())
    }
    expect((await readPublicProjection('A_B', undefined, fetcher)).state).toBe(
      'missing',
    )
    expect(
      (await readPublicProjection('reference', '../x', fetcher)).state,
    ).toBe('missing')
    expect(asked).toBe(0)
  })

  test('a visitor bound to a revision is offered a newer active one, never moved to it', () => {
    expect(
      revisionOffer(REVISION, { state: 'ready', projection: projection() }),
    ).toBeNull()
    expect(
      revisionOffer(REVISION, {
        state: 'ready',
        projection: projection(NEWER),
      }),
    ).toBe(NEWER)
    expect(revisionOffer(REVISION, { state: 'failed', reason: 'x' })).toBeNull()
    expect(revisionOffer(REVISION, { state: 'missing' })).toBeNull()
  })

  test('a projection this page cannot run names what it lacks', () => {
    expect(runtimeSupport(projection())).toEqual({
      supported: true,
      missing: [],
    })
    expect(
      runtimeSupport({
        ...projection(),
        runtime: {
          ...projection().runtime,
          artifactRuntime: 'theorem.artifact-runtime/2',
        },
      }),
    ).toEqual({ supported: false, missing: ['theorem.artifact-runtime/2'] })
  })
})
