// SOURCING: @theoremharness/sdk documents client (`conversion`, `convert`, `rollbackConversion`: the native
// page cutover routes of `rustyred-thg-server`'s theorem_documents.rs, TR-NC-013, whose DTOs are
// `theorem-surface-contracts`' `DocumentConversion`, `ConvertDocumentRequest` and
// `RollbackDocumentConversionRequest`), ./client (`mutate`: one CSRF token and one idempotency key per
// mutation, refreshed once on a 403) and ../sync/loro/transport (`problemCode`, the refusal's `code`).
//
// The page cutover as a person meets it. A document's status says what may be offered; converting or
// rolling back sends back exactly what the person reviewed: the revision the status read and the digest
// it showed. The owner refuses when anything else would be written, and nothing here retries a refusal:
// a stale review is reviewed again, never re-sent under a fresher digest the person has not seen.

import { problemCode } from '../sync/loro/transport'
import { mutate, theorem } from './client'
import type { MutationHeaders, Theorem } from './client'

const SCHEMA = 'theorem-document/2'

/** The three routes, as the SDK's `documents` client has them. Structural so a test or a peer can supply them. */
export interface ConversionRoutes {
  conversion: (request: {
    documentId: string
    schema: string
  }) => Promise<Theorem.DocumentConversion>
  convert: (
    request: Theorem.ConvertDocumentRequest,
  ) => Promise<Theorem.DocumentCommitReceipt>
  rollbackConversion: (
    request: Theorem.RollbackDocumentConversionRequest,
  ) => Promise<Theorem.DocumentCommitReceipt>
}

/** Runs one mutation with fresh headers. The default is the app's `mutate`. */
export type Mutation = <T>(run: (headers: MutationHeaders) => Promise<T>) => Promise<T>

export interface PageConversionOptions {
  routes?: ConversionRoutes
  mutation?: Mutation
}

/** What a document's status lets a person do. */
export type ConversionOffer =
  /** The deployment has not cut this kind over: nothing converts, and the document is written as it is. */
  | { kind: 'off' }
  /** A legacy Loro document: read-only, and converting it writes exactly `preview.pageDigest`. */
  | { kind: 'convert'; preview: Theorem.DocumentConversionPreview }
  /** A legacy Loro document whose page would read some block differently: the owner refuses it. */
  | { kind: 'lossy'; preview: Theorem.DocumentConversionPreview }
  /** A page still its conversion's own: rolling back restores `restores` exactly. */
  | { kind: 'rollback'; restores: Theorem.DocumentRevision }
  /** A page that has been written: there is nothing to roll back to without losing it. */
  | { kind: 'page' }

export function offerFor(status: Theorem.DocumentConversion): ConversionOffer {
  if (status.crdtFormat === 'automerge/1') {
    return status.rollbackRestores !== undefined
      ? { kind: 'rollback', restores: status.rollbackRestores }
      : { kind: 'page' }
  }
  if (!status.cutoverActive || status.preview === undefined) return { kind: 'off' }
  return status.preview.differences.length > 0
    ? { kind: 'lossy', preview: status.preview }
    : { kind: 'convert', preview: status.preview }
}

/** How a refused conversion or rollback should be met. None of them is retried as sent. */
export type ConversionRefusal = {
  code: string | undefined
  /**
   * `review_again`: the document or what it converts to moved after the person reviewed it; read the
   * status and show it again. `never`: this request cannot succeed against this document as it stands.
   */
  next: 'review_again' | 'never'
}

const REVIEW_AGAIN = new Set(['conversion_review_stale', 'revision_conflict'])

export function conversionRefusal(error: unknown): ConversionRefusal {
  const code = problemCode(error)
  return { code, next: code !== undefined && REVIEW_AGAIN.has(code) ? 'review_again' : 'never' }
}

export function pageConversion(documentId: string, options: PageConversionOptions = {}) {
  const routes = (): ConversionRoutes => options.routes ?? theorem().documents
  const run: Mutation = options.mutation ?? mutate

  /** Where the document stands now. Writes nothing. */
  const status = () => routes().conversion({ documentId, schema: SCHEMA })

  const common = (headers: MutationHeaders, revision: Theorem.DocumentRevision) => ({
    ...headers,
    'If-Match': String(revision.position),
    documentIdPath: documentId,
    schema: SCHEMA,
    idempotencyKey: headers['Idempotency-Key'],
    documentId,
    expectedRevision: revision,
  })

  /** Convert at the reviewed status: its revision and the page digest its preview showed. */
  function convert(reviewed: Theorem.DocumentConversion) {
    const offer = offerFor(reviewed)
    if (offer.kind !== 'convert') {
      return Promise.reject(new Error(`This document offers no conversion (${offer.kind})`))
    }
    return run((headers) =>
      routes().convert({
        ...common(headers, reviewed.revision),
        reviewedPageDigest: offer.preview.pageDigest,
      }),
    )
  }

  /** Roll back at the reviewed status, to the Loro revision it named. */
  function rollback(reviewed: Theorem.DocumentConversion) {
    const offer = offerFor(reviewed)
    if (offer.kind !== 'rollback') {
      return Promise.reject(new Error(`This document offers no rollback (${offer.kind})`))
    }
    return run((headers) =>
      routes().rollbackConversion({
        ...common(headers, reviewed.revision),
        reviewedRestoreDigest: offer.restores.contentDigest,
      }),
    )
  }

  return { status, convert, rollback }
}
