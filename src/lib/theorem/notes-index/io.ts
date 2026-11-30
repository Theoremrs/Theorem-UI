// SOURCING: theoremJson and readTheoremJson (the SDK passthrough, for routes the vendored SDK has no client for yet), mutate (CSRF and idempotency), @tanstack/react-query (plan, apply, undo and export mutations). Contract: "Foreign import and Markdown export" in docs/plans/notes-port/contracts.md.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { refreshLibrary } from '../note-library'
import { mutate, theorem } from '../client'
import { readTheoremJson, theoremJson } from '../passthrough'
import { invalidateNotesIndex } from './links'

const BASE = '/api/files/v1'
const SCHEMA = 'theorem-files/1'

export type ForeignPreset = 'obsidian' | 'capacities'

export type ImportSummary = {
  notes: number
  folders: number
  attachments: number
  canvases: number
  bases: number
  properties: number
  unresolvedLinks: number
}

export type ImportPlan = {
  planId: string
  summary: ImportSummary
  warnings: string[]
}

export type ImportReceipt = { importId: string; tag: string }

type WirePlan = {
  plan_id: string
  summary: Record<keyof ImportSummary | 'unresolved_links', number>
  warnings?: string[]
}

/** Plan an import from a vault zip or a Capacities export zip; nothing is written yet. */
export async function planForeignImport(
  archive: File | Blob,
  preset: ForeignPreset,
): Promise<ImportPlan> {
  const wire = await mutate(async (headers) => {
    const form = new FormData()
    form.set('archive', archive)
    form.set('preset', preset)
    form.set('schema', SCHEMA)
    const response = await theorem().fetch(
      new URL(
        `${BASE}/imports/foreign/plans`,
        window.location.origin,
      ).toString(),
      { method: 'POST', headers, body: form },
    )
    return readTheoremJson<WirePlan>(response)
  })
  const { unresolved_links, ...counts } = wire.summary
  return {
    planId: wire.plan_id,
    summary: { ...counts, unresolvedLinks: unresolved_links },
    warnings: wire.warnings ?? [],
  }
}

/** Apply a plan; Theorem resumes it if the request is repeated. */
export const applyForeignImport = async (
  planId: string,
): Promise<ImportReceipt> => {
  const wire = await mutate((headers) =>
    theoremJson<{ import_id: string; tag: string }>(
      `${BASE}/imports/foreign/${encodeURIComponent(planId)}/applications`,
      { method: 'POST', headers, body: { schema: SCHEMA } },
    ),
  )
  return { importId: wire.import_id, tag: wire.tag }
}

/** Retire everything one import created. */
export const undoForeignImport = (importId: string) =>
  mutate((headers) =>
    theoremJson<unknown>(
      `${BASE}/imports/foreign/${encodeURIComponent(importId)}/undo`,
      { method: 'POST', headers, body: { schema: SCHEMA } },
    ),
  )

/** One note or a selection by vault path, or everything. */
export type ExportScope = { paths: string[] } | { all: true }

export const exportMarkdownPath = (scope: ExportScope) => {
  const query = new URLSearchParams({ schema: SCHEMA })
  if ('all' in scope) query.set('scope', 'all')
  else for (const path of scope.paths) query.append('paths', path)
  return `${BASE}/exports/markdown?${query}`
}

/** Fetch the Obsidian-compatible zip and hand it to the browser as a download. */
export async function downloadMarkdownExport(
  scope: ExportScope,
  filename = 'theorem-export.zip',
) {
  const response = await theorem().fetch(
    new URL(exportMarkdownPath(scope), window.location.origin).toString(),
    { method: 'GET' },
  )
  if (!response.ok) await readTheoremJson(response)
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export const usePlanImport = () =>
  useMutation({
    mutationFn: ({
      archive,
      preset,
    }: {
      archive: File | Blob
      preset: ForeignPreset
    }) => planForeignImport(archive, preset),
  })
/** An import or its undo changes the vault: the library and the notes index read again. */
function useVaultChanged() {
  const client = useQueryClient()
  return () =>
    Promise.all([refreshLibrary(client), invalidateNotesIndex(client)])
}
export const useApplyImport = () =>
  useMutation({
    mutationFn: applyForeignImport,
    onSuccess: useVaultChanged(),
  })
export const useUndoImport = () =>
  useMutation({
    mutationFn: undoForeignImport,
    onSuccess: useVaultChanged(),
  })
export const useMarkdownExport = () =>
  useMutation({
    mutationFn: ({
      scope,
      filename,
    }: {
      scope: ExportScope
      filename?: string
    }) => downloadMarkdownExport(scope, filename),
  })
