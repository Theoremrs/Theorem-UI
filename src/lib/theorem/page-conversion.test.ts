import { expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import type { Theorem } from './client'
import { isLegacyReadOnly } from './notes'
import {
  conversionRefusal,
  offerFor,
  pageConversion,
  type ConversionRoutes,
  type Mutation,
} from './page-conversion'

const head = { position: 4, contentDigest: 'sha256:loro' }
const preview: Theorem.DocumentConversionPreview = {
  revision: head,
  blocks: [{ treeId: '0@1', logicalId: 'b1', kind: 'paragraph', unknown: false }],
  legacyAliases: { '0@1': 'b1' },
  differences: [],
  pageDigest: 'sha256:page',
  pageBytes: 120,
  markdownProjection: 'Hello',
}
const legacy: Theorem.DocumentConversion = {
  schema: 'theorem-document/2',
  documentId: 'doc-1',
  revision: head,
  documentKind: 'authored',
  crdtFormat: 'loro/2',
  cutoverActive: true,
  legacyReadOnly: true,
  preview,
}
const page: Theorem.DocumentConversion = {
  ...legacy,
  revision: { position: 5, contentDigest: 'sha256:page' },
  crdtFormat: 'automerge/1',
  legacyReadOnly: false,
  preview: undefined,
  rollbackRestores: head,
}

const headers = { 'X-CSRF-Token': 'csrf', 'Idempotency-Key': 'key-1' }
const mutation: Mutation = (run) => run(headers)

function recording() {
  const sent: { route: string; request: unknown }[] = []
  const routes: ConversionRoutes = {
    conversion: async () => legacy,
    convert: async (request) => {
      sent.push({ route: 'convert', request })
      return {} as Theorem.DocumentCommitReceipt
    },
    rollbackConversion: async (request) => {
      sent.push({ route: 'rollback', request })
      return {} as Theorem.DocumentCommitReceipt
    },
  }
  return { sent, routes }
}

test('a status offers exactly what the owner would accept', () => {
  expect(offerFor(legacy)).toEqual({ kind: 'convert', preview })
  expect(offerFor({ ...legacy, cutoverActive: false, legacyReadOnly: false })).toEqual({ kind: 'off' })
  const lossy = { ...preview, differences: ['b1: kind differs'] }
  expect(offerFor({ ...legacy, preview: lossy })).toEqual({ kind: 'lossy', preview: lossy })
  expect(offerFor(page)).toEqual({ kind: 'rollback', restores: head })
  expect(offerFor({ ...page, rollbackRestores: undefined })).toEqual({ kind: 'page' })
})

test('converting sends back the reviewed revision and page digest, never fresher ones', async () => {
  const { sent, routes } = recording()
  await pageConversion('doc-1', { routes, mutation }).convert(legacy)
  expect(sent).toEqual([
    {
      route: 'convert',
      request: {
        ...headers,
        'If-Match': '4',
        documentIdPath: 'doc-1',
        schema: 'theorem-document/2',
        idempotencyKey: 'key-1',
        documentId: 'doc-1',
        expectedRevision: head,
        reviewedPageDigest: 'sha256:page',
      },
    },
  ])
})

test('rolling back names the Loro revision the status said it restores', async () => {
  const { sent, routes } = recording()
  await pageConversion('doc-1', { routes, mutation }).rollback(page)
  expect(sent[0]?.request).toMatchObject({
    'If-Match': '5',
    expectedRevision: page.revision,
    reviewedRestoreDigest: 'sha256:loro',
  })
})

test('nothing is sent for an offer the status does not make', async () => {
  const { sent, routes } = recording()
  const conversion = pageConversion('doc-1', { routes, mutation })
  await expect(conversion.convert(page)).rejects.toThrow('no conversion (rollback)')
  await expect(conversion.rollback(legacy)).rejects.toThrow('no rollback (convert)')
  await expect(
    conversion.convert({ ...legacy, preview: { ...preview, differences: ['b1'] } }),
  ).rejects.toThrow('no conversion (lossy)')
  expect(sent).toEqual([])
})

test('a stale review is reviewed again; every other refusal is final', () => {
  const refusal = (code: string, statusCode = 409) =>
    conversionRefusal(new TheoremError({ statusCode, body: { code } }))
  expect(refusal('conversion_review_stale')).toEqual({ code: 'conversion_review_stale', next: 'review_again' })
  expect(refusal('revision_conflict')).toEqual({ code: 'revision_conflict', next: 'review_again' })
  for (const code of ['page_cutover_inactive', 'already_converted', 'not_converted', 'conversion_rollback_unavailable'])
    expect(refusal(code).next).toBe('never')
  expect(refusal('conversion_lossy', 422).next).toBe('never')
})

test('a legacy summary is read-only, and a server without the cutover has none', () => {
  const summary = { legacyReadOnly: true } as unknown as Theorem.DocumentSummary
  expect(isLegacyReadOnly(summary)).toBe(true)
  expect(isLegacyReadOnly({} as Theorem.DocumentSummary)).toBe(false)
})
