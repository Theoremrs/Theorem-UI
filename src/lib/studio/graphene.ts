// SOURCING: Theorem's Graphene routes (`theorem.graphene/1`, under the Apps
// family's artifacts), sent as every other Theorem write is: lib/theorem's
// passthrough, CSRF and idempotency. zod reads the answers, since a drawing's
// inputs become controls a person sets.
//
// Graphene owns the document. It is read and changed by node id and input index
// at a revision, and every answer names the revision it is of.
import { TheoremError } from '@theoremharness/sdk'
import { z } from 'zod'
import { artifactStore } from '@/lib/theorem/artifact-store'
import { mutate } from '@/lib/theorem/client'
import { theoremJson } from '@/lib/theorem/passthrough'

const ROUTE = '/api/apps/v1/artifacts/graphene'
const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/)

export const nativeInput = z.looseObject({
  /** A u64, so a string: a number would lose its last digits. */
  nodeId: z.string(),
  inputIndex: z.number().int().nonnegative(),
  nodeName: z.string().catch(''),
  name: z.string().catch(''),
  kind: z.string(),
  value: z.unknown(),
  unit: z.string().nullish(),
  softMin: z.number().nullish(),
  softMax: z.number().nullish(),
  hardMin: z.number().nullish(),
  hardMax: z.number().nullish(),
  step: z.number().nullish(),
  /** `definition` changes every use of the node's definition, not this one alone. */
  scope: z.string(),
  instances: z.number().catch(1),
  schema: digest,
})
export type NativeInput = z.infer<typeof nativeInput>

const render = z.looseObject({
  mediaType: z.string(),
  digest,
  width: z.number(),
  height: z.number(),
  rasterizer: z.string(),
})
export type NativeRender = z.infer<typeof render>

const change = z.looseObject({
  nodeId: z.string(),
  inputIndex: z.number(),
  name: z.string().catch(''),
  before: z.unknown(),
  after: z.unknown(),
})
export type NativeChange = z.infer<typeof change>

const inspection = z.looseObject({
  documentId: z.string(),
  revision: digest,
  headRevision: digest,
  inputs: z.array(nativeInput),
})
export type NativeInspection = z.infer<typeof inspection>

const previewed = z.looseObject({
  candidate: z.looseObject({ baseRevision: digest, archive: digest }),
  changes: z.array(change),
  render,
})
export type NativePreview = z.infer<typeof previewed>

const receipt = z.looseObject({
  revision: digest,
  previousRevision: digest.nullish(),
  changes: z.array(change).catch([]),
  render: render.nullish(),
  replayed: z.boolean().catch(false),
})
export type NativeReceipt = z.infer<typeof receipt>

/** A revision as Theorem keeps it: its source, and the picture made when it was applied. */
const kept = z.looseObject({ archive: digest, render: render.nullish() })
export type NativeKept = z.infer<typeof kept> & { revision: string }

export interface NativeEdit {
  nodeId: string
  inputIndex: number
  schema: string
  value: unknown
}

/** What to draw. SVG is not asked for: a page shows the pixels the engine drew. */
export interface NativeOutput {
  format: 'png'
  width?: number
  height?: number
}

/** Graphene refused, in its own code. `current` is where the document is now, on a conflict. */
export class NativeRefused extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly current?: string,
    said?: string,
  ) {
    super(WORDS[code] ?? said ?? 'The drawing could not be changed.')
    this.name = 'NativeRefused'
  }
}

const WORDS: Record<string, string> = {
  graphene_revision_conflict: 'The drawing was changed somewhere else.',
  graphene_document_conflict: 'A drawing with this name is already here.',
  graphene_schema_conflict: 'This input changed shape since it was bound.',
  graphene_target_not_found: 'This input is no longer in the drawing.',
  graphene_input_not_editable: 'The drawing works this input out itself, so it cannot be set.',
  graphene_definition_scope: 'This input belongs to a shared part, and setting it would change every use of it.',
  graphene_value_invalid: 'The drawing does not take this value.',
  graphene_document_not_found: 'This drawing is not in your account.',
  graphene_render_too_large: 'The drawing is too large to show at this size.',
  graphene_worker_unavailable: 'The drawing engine is not running.',
  graphene_gpu_unavailable: 'The drawing engine has no graphics hardware to draw this with.',
}

/** Theorem holds a look for a day, or until someone lets it go. This one it no longer has. */
export const isGone = (error: unknown) =>
  error instanceof NativeRefused && error.code === 'artifact_blob_not_found'

/** The engine is away, and asking again later is all there is to do. */
export const isAway = (error: unknown) =>
  !(error instanceof NativeRefused) || error.status >= 500

const refused = (error: unknown): never => {
  if (error instanceof TheoremError && error.statusCode !== undefined) {
    const body = (error.body ?? {}) as { code?: string; message?: string; subjects?: Array<string> }
    throw new NativeRefused(body.code ?? '', error.statusCode, body.subjects?.[0], body.message)
  }
  throw error
}

const write = <T>(schema: z.ZodType<T>, path: string, body: unknown) =>
  mutate((headers) => theoremJson(`${ROUTE}/${path}`, { method: 'POST', body, headers })).then(
    (answer) => schema.parse(answer),
    refused,
  )

export const graphene = {
  /** Takes in a `.graphite` file as a document of its own. The same key again is the same import. */
  add: (documentId: string, archiveBase64: string, invocationKey: string) =>
    write(receipt, 'documents', { documentId, archiveBase64, invocationKey }),
  inspect: (documentId: string, revision?: string) =>
    write(inspection, 'inspect', { documentId, ...(revision && { revision }) }),
  render: (documentId: string, revision: string, output: NativeOutput) =>
    write(z.looseObject({ revision: digest, render }), 'render', { documentId, revision, output }),
  /** What the document's head holds, read without the engine: for when there is none. */
  kept: async (documentId: string): Promise<NativeKept> => {
    const { target } = await artifactStore().sourceHead(documentId)
    if (target.kind !== 'blob') throw new Error('This is not a drawing.')
    const record: unknown = JSON.parse(new TextDecoder().decode(await artifactStore().blob(target.digest)))
    return { ...kept.parse(record), revision: target.digest }
  },
  /** What the edits would look like. The document is not written; the look itself is held for a while. */
  preview: (documentId: string, baseRevision: string, edits: ReadonlyArray<NativeEdit>, output: NativeOutput) =>
    write(previewed, 'preview', { documentId, baseRevision, edits, output }),
  /** Lets go of a look nobody will apply. One already applied, or already gone, is left as it is. */
  discard: (documentId: string, candidate: string) =>
    write(z.looseObject({ deleted: z.number() }), 'discard', { documentId, candidate }),
  commit: (documentId: string, baseRevision: string, candidate: string, invocationKey: string, output: NativeOutput) =>
    write(receipt, 'commit', { documentId, baseRevision, candidate, invocationKey, output }),
  restore: (documentId: string, baseRevision: string, restoreRevision: string, invocationKey: string, output: NativeOutput) =>
    write(receipt, 'restore', { documentId, baseRevision, restoreRevision, invocationKey, output }),
}
export type Graphene = typeof graphene

/** Where a picture's or a source's bytes are. They never change, so a browser may keep them. */
export const bytesUrl = (at: string) => `/api/apps/v1/artifacts/blobs/raw?${new URLSearchParams({ digest: at })}`

export const documentIdOf = (title: string) =>
  `graphene.${
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'drawing'
  }-${crypto.randomUUID().slice(0, 8)}`
