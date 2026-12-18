import { TheoremError } from '@theoremharness/sdk'
import { fromBase64, toBase64 } from '../../src/lib/sync/base64'
import type { FakeRoutes } from '../../src/stories/fake-theorem'
import type { AppDocuments } from '../../src/lib/theorem/apps'
import type { Theorem, mutate } from '../../src/lib/theorem/client'
import {
  appMarkdown,
  contentDigest,
  encodeAppPage,
  readAppPage,
  reviseAppSource,
} from '../../src/lib/theorem/note-canonical'

/**
 * A saved artifact's body as the server writes one (conversation_apps.rs):
 * one code block whose `language` names its form, holding the publication,
 * beside the page-root appState map.
 */
export function savedArtifactBody(
  publication: { form: string } & Record<string, unknown>,
): Uint8Array {
  return encodeAppPage(JSON.stringify(publication), publication.form)
}

/**
 * One App document behind the Documents API. It holds an HTML App unless
 * `canonical` gives another body, such as a notebook laid out as the server
 * writes one.
 */
export async function appDocumentFixture(
  held: {
    documentId?: string
    position?: number
    canonical?: Uint8Array
    markdownProjection?: string
  } = {},
) {
  const canonical =
    held.canonical ?? encodeAppPage('<p>Original</p>', 'html-app')
  const digest = await contentDigest(canonical)
  let saved: Theorem.DocumentSnapshot = {
    schema: 'theorem-document/2',
    summary: {
      schema: 'theorem-document/2',
      documentId: held.documentId ?? 'app-document',
      documentKind: 'theorem.app',
      title: 'Comparison',
      revision: { position: held.position ?? 1, contentDigest: digest },
      readOnly: false,
      retired: false,
      createdPosition: 1,
      updatedPosition: 1,
      actors: [],
      collectionIds: [],
      origin: {
        kind: 'user_authored',
        actorId: 'builder',
        originSurface: 'conversation',
      },
      projectionDigest: digest,
    },
    canonical: {
      placement: 'inline',
      bytesBase64: toBase64(canonical),
      size: canonical.length,
      digest,
    },
    markdownProjection:
      held.markdownProjection ?? appMarkdown('html-app', '<p>Original</p>'),
  }
  let fail = false
  const writes: Theorem.ReviseDocumentRequest[] = []
  const api: AppDocuments = {
    async get() {
      return structuredClone(saved)
    },
    async snapshot() {
      return structuredClone(saved)
    },
    async revise(request) {
      if (fail)
        throw new TheoremError({
          statusCode: 503,
          body: { detail: 'Document store unavailable' },
        })
      if (
        String(request.expectedRevision.position) !==
        String(saved.summary.revision.position)
      )
        throw new TheoremError({
          statusCode: 412,
          message: 'Revision conflict',
        })
      writes.push(request)
      const previousRevision = saved.summary.revision
      // The server projects the page when the writer leaves the projection
      // empty; mirror that so a saved App reads back as it would live.
      const page =
        request.body.canonical.placement === 'inline'
          ? readAppPage(fromBase64(request.body.canonical.bytesBase64))
          : undefined
      const projection =
        request.body.markdownProjection ||
        (page ? appMarkdown(page.form, page.source) : '')
      saved = {
        ...saved,
        canonical: request.body.canonical,
        markdownProjection: projection,
        summary: {
          ...saved.summary,
          documentKind: request.body.documentKind,
          revision: {
            position: Number(previousRevision.position) + 1,
            contentDigest: request.body.canonical.digest,
          },
        },
      }
      return {
        schema: 'theorem-document/2',
        idempotencyKey: request.idempotencyKey,
        document: saved.summary,
        previousRevision,
        memoryProjection: {
          memoryDocId: 'projection',
          derivationRef: 'document',
          contentAddress: 'content',
          projectionDigest: 'digest',
        },
      }
    },
  }
  const change: typeof mutate = async (run) =>
    run({ 'X-CSRF-Token': 'test-csrf', 'Idempotency-Key': crypto.randomUUID() })
  return {
    api,
    change,
    writes,
    saved: () => saved,
    fail: (value: boolean) => {
      fail = value
    },
    async remote(html: string) {
      if (saved.canonical.placement !== 'inline')
        throw new Error('fixture must be inline')
      const bytes = reviseAppSource(
        fromBase64(saved.canonical.bytesBase64),
        html,
      )
      const revisionDigest = await contentDigest(bytes)
      saved = {
        ...saved,
        markdownProjection: appMarkdown('html-app', html),
        canonical: {
          placement: 'inline',
          bytesBase64: toBase64(bytes),
          size: bytes.length,
          digest: revisionDigest,
        },
        summary: {
          ...saved.summary,
          revision: {
            position: Number(saved.summary.revision.position) + 1,
            contentDigest: revisionDigest,
          },
        },
      }
    },
  }
}

type DocumentFixture = Awaited<ReturnType<typeof appDocumentFixture>>

/**
 * What a fake Theorem answers for `documents`: each one read and revised as
 * the Documents API does, by its id, and the session a revision bootstraps.
 */
export function documentRoutes(
  documents: ReadonlyArray<DocumentFixture>,
): FakeRoutes {
  const byId = (documentId = '') =>
    documents.find(
      (document) =>
        document.saved().summary.documentId === decodeURIComponent(documentId),
    )
  const missing = () =>
    new Response(JSON.stringify({ detail: 'No such document' }), {
      status: 404,
    })
  return {
    'GET /api/chat/v1/bootstrap': () => ({
      schema: 'theorem.chat.bootstrap.v1',
      tenantId: 'test',
      csrfToken: 'test-csrf',
      principalId: 'test',
      projects: { items: [] },
      uploadLimits: { maxCount: 10, maxTotalBytes: 1024 },
    }),
    'GET /api/documents/v2/documents/:documentId': ({ documentId }) =>
      byId(documentId)?.saved() ?? missing(),
    'PUT /api/documents/v2/documents/:documentId': async (
      { documentId },
      request,
    ) => {
      const document = byId(documentId)
      if (!document) return missing()
      try {
        return await document.api.revise(
          (await request.json()) as Theorem.ReviseDocumentRequest,
        )
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode ?? 500
        return new Response(
          JSON.stringify({ detail: 'An unexpected error occurred' }),
          { status },
        )
      }
    },
  }
}
