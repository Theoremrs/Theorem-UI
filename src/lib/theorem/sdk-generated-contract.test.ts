// SOURCING: verifies the vendored Fern-generated @theoremharness/sdk package
// installed in Theorem-UI exposes the current Rust owner contracts and works
// cleanly with Theorem-UI's native product clients.
import { expect, test } from 'bun:test'
import { Theorem, TheoremClient } from '@theoremharness/sdk'
import { readResolvedResource } from './resources'

const mutation = { 'X-CSRF-Token': 'csrf-ui', 'Idempotency-Key': 'idem-ui-1' }

const retainedHandle: Theorem.ResolvedResource = {
  reference: {
    resource: { kind: 'graph-object', objectId: 'note-1', objectType: 'document' },
    revision: 4,
    revisionKind: 'native_document',
  },
  state: 'available',
  provider: 'theorem.documents',
  display: { label: 'Design Spec', typeLabel: 'Document' },
  operations: ['resolve', 'preview', 'open'],
  resolvedUnder: {
    scope: { tenant: 'tenant-ui', project: 'proj-1', agent: 'agent-1' },
    authority: { principal: 'user:ada', operation: 'resolve' },
  },
}

test('installed @theoremharness/sdk resources.reopen executes native POST /api/resources/v1/reopen and round-trips through Theorem-UI readResolvedResource', async () => {
  const seen: Array<{ url: string; method?: string; body: Record<string, unknown> }> = []
  const responses: Array<Record<string, unknown>> = [
    {
      contract: 'theorem.resource-ref/1',
      status: 'answered',
      result: {
        index: 0,
        state: 'available',
        resolved: retainedHandle,
        pin: { status: 'held' },
      },
    },
    {
      contract: 'theorem.resource-ref/1',
      status: 'scope_changed',
      axes: ['project'],
      principalChanged: false,
    },
    {
      contract: 'theorem.resource-ref/1',
      status: 'scope_unproven',
    },
  ]
  let call = 0
  const fetchFn: typeof fetch = Object.assign(
    async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const parsed = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
      seen.push({ url, method: init?.method, body: parsed })
      return new Response(JSON.stringify(responses[call++]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    },
    { preconnect: fetch.preconnect },
  )

  const client = new TheoremClient({
    baseUrl: 'https://theorem.local',
    auth: false,
    maxRetries: 0,
    fetch: fetchFn,
  })

  const answered: Theorem.ReopenResourceResponse = await client.resources.reopen({
    ...mutation,
    resource: retainedHandle,
    context: { project: 'proj-1', agent: 'agent-1' },
  })
  expect(answered.status).toBe('answered')
  if (answered.status !== 'answered') throw new Error('expected answered')
  const uiResolved = readResolvedResource(answered.result.resolved)
  expect(uiResolved).toBeDefined()
  expect(uiResolved?.resolvedUnder?.scope.tenant).toBe('tenant-ui')
  expect(uiResolved?.operations).toEqual(['resolve', 'preview', 'open'])

  const changed: Theorem.ReopenResourceResponse = await client.resources.reopen({
    ...mutation,
    resource: retainedHandle,
    context: { project: 'proj-2' },
  })
  expect(changed).toEqual({
    contract: 'theorem.resource-ref/1',
    status: 'scope_changed',
    axes: ['project'],
    principalChanged: false,
  })

  const unproven: Theorem.ReopenResourceResponse = await client.resources.reopen({
    ...mutation,
    resource: { ...retainedHandle, resolvedUnder: undefined },
  })
  expect(unproven).toEqual({
    contract: 'theorem.resource-ref/1',
    status: 'scope_unproven',
  })

  expect(seen.map((entry) => `${entry.method} ${entry.url}`)).toEqual([
    'POST https://theorem.local/api/resources/v1/reopen',
    'POST https://theorem.local/api/resources/v1/reopen',
    'POST https://theorem.local/api/resources/v1/reopen',
  ])
  expect(seen[0]?.body.context).toEqual({ project: 'proj-1', agent: 'agent-1' })
})

test('installed @theoremharness/sdk documents.revise carries expectedSourceDigest and exposes owner contract types', async () => {
  let capturedBody: Record<string, unknown> | undefined
  const fetchFn: typeof fetch = Object.assign(
    async (_input: URL | RequestInfo, init?: RequestInit) => {
      capturedBody = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
      return new Response(
        JSON.stringify({
          schema: 'theorem-document/2',
          idempotencyKey: 'idem-ui-1',
          document: {
            documentId: 'doc-9',
            documentKind: 'markdown',
            title: 'Notes',
            revision: { position: 2, contentDigest: 'sha256:r2' },
            canonical: { placement: 'inline', digest: 'sha256:r2', size: 5 },
            updatedAt: '2026-12-02T18:10:00Z',
          },
          memoryProjection: { state: 'pending', projectionKey: 'proj:doc-9' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
    { preconnect: fetch.preconnect },
  )

  const client = new TheoremClient({
    baseUrl: 'https://theorem.local',
    auth: false,
    maxRetries: 0,
    fetch: fetchFn,
  })

  const request: Theorem.ReviseDocumentRequest = {
    documentIdPath: 'doc-9',
    'If-Match': '"1"',
    ...mutation,
    schema: 'theorem-document/2',
    documentId: 'doc-9',
    idempotencyKey: 'idem-ui-1',
    expectedRevision: { position: BigInt(1), contentDigest: 'sha256:r1' },
    expectedSourceDigest: 'sha256:src-1',
    body: {
      documentKind: 'markdown',
      title: 'Notes',
      markdownProjection: 'hello',
      canonical: {
        placement: 'inline',
        bytesBase64: 'aGVsbG8=',
        digest: 'sha256:r2',
        size: 5,
      },
    },
  }
  const receipt = await client.documents.revise(request)
  expect(receipt.document.documentId).toBe('doc-9')
  expect(capturedBody?.expectedSourceDigest).toBe('sha256:src-1')

  const modelRef: Theorem.DomainModelRef = {
    componentId: 'domcomp:sha256:123',
    componentKey: 'workspace.record',
    version: 1,
  }
  const retention: Theorem.RetentionRequest = {
    contract: 'theorem.retention/1',
    requestId: 'req-1',
    requestedBy: 'user:ada',
    within: { tenant: 'tenant-ui', project: 'proj-1' },
    policy: 'tombstone_only',
    scopes: ['source', 'derived_result'],
    targets: [retainedHandle.reference],
  }
  const retentionReceipt: Theorem.RetentionAndDeletionReceipt = {
    contract: 'theorem.retention/1',
    request: retention,
    impact: {
      requestId: 'req-1',
      coverage: { provider: 'theorem.documents', state: 'complete' },
      historical: {
        policy: 'tombstone_only',
        preserved: ['source_identity'],
        removed: ['source_content'],
      },
      transitions: [],
    },
  }
  expect(modelRef.version).toBe(1)
  expect(retentionReceipt.request.policy).toBe('tombstone_only')
})
