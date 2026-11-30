// SOURCING: theoremJson (the Files property routes the vendored SDK has no client for yet), mutate (CSRF and an idempotency key), the Markdown handler's splitFrontmatter and writeProperty (the YAML head, rewritten key by key so the rest of it stays as written), notes.ts editNote and the note cache (a property edit is an edit of the note's one Markdown text, so it takes the same save, stale-revision fetch and Loro merge as typing), @tanstack/react-query. Contract: "Property catalog" in docs/plans/notes-port/contracts.md.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import {
  splitFrontmatter,
  writeProperty,
} from '@/components/handlers/markdown/frontmatter'
import { mutate } from '../client'
import { editNote, noteKey } from '../notes'
import type { Note } from '../notes'
import { theoremJson } from '../passthrough'

const BASE = '/api/files/v1'
const SCHEMA = 'theorem-files/1'
const enc = encodeURIComponent

export const PROPERTY_TYPES = [
  'text',
  'list',
  'number',
  'checkbox',
  'date',
  'datetime',
  'tags',
  'aliases',
  'link',
] as const
export type PropertyType = (typeof PROPERTY_TYPES)[number]

export type CatalogEntry = { name: string; type: PropertyType; count: number }

/** One note's change in a rename plan: the YAML key line as it was and as it becomes. */
export type RenameChange = { path: string; before: string; after: string }
export type RenamePlan = { planId: string; changes: RenameChange[] }
export type RenameReceipt = { applied: number; undoPlanId: string }

const isType = (value: unknown): value is PropertyType =>
  PROPERTY_TYPES.includes(value as PropertyType)

export const catalogKey = ['theorem', 'notes-index', 'properties'] as const

/** Every property name in the vault with its type and how many notes carry it. */
export async function fetchCatalog(): Promise<CatalogEntry[]> {
  const wire = await theoremJson<{
    properties: { name: string; type: string; count: number | string }[]
  }>(`${BASE}/properties/catalog?schema=${enc(SCHEMA)}`)
  return wire.properties.map((p) => ({
    name: p.name,
    type: isType(p.type) ? p.type : 'text',
    count: Number(p.count),
  }))
}

/** Sets the tenant-wide type of a property for notes without a class. */
export const setCatalogType = (name: string, type: PropertyType) =>
  mutate((headers) =>
    theoremJson<unknown>(`${BASE}/properties/catalog/${enc(name)}`, {
      method: 'PUT',
      headers,
      body: { schema: SCHEMA, type },
    }),
  )

type WirePlan = {
  plan_id: string
  changes?: RenameChange[]
  applied?: number
  undo_plan_id?: string
}

/** What renaming `from` to `to` would do, note by note. Nothing is written. */
export async function planPropertyRename(
  from: string,
  to: string,
): Promise<RenamePlan> {
  const wire = await mutate((headers) =>
    theoremJson<WirePlan>(`${BASE}/properties/renames`, {
      method: 'POST',
      headers,
      body: { schema: SCHEMA, from, to, dry_run: true },
    }),
  )
  return { planId: wire.plan_id, changes: wire.changes ?? [] }
}

/** Applies a plan as one authored revision per note. */
export async function applyPropertyRename(
  from: string,
  to: string,
  planId: string,
): Promise<RenameReceipt> {
  const wire = await mutate((headers) =>
    theoremJson<WirePlan>(`${BASE}/properties/renames`, {
      method: 'POST',
      headers,
      body: { schema: SCHEMA, from, to, dry_run: false, plan_id: planId },
    }),
  )
  return { applied: wire.applied ?? 0, undoPlanId: wire.undo_plan_id ?? '' }
}

/** Puts every renamed note back, by applying the inverse plan the same way. */
export const undoPropertyRename = (
  from: string,
  to: string,
  undoPlanId: string,
) =>
  mutate((headers) =>
    theoremJson<WirePlan>(`${BASE}/properties/renames`, {
      method: 'POST',
      headers,
      body: {
        schema: SCHEMA,
        from: to,
        to: from,
        dry_run: false,
        plan_id: undoPlanId,
      },
    }),
  )

export const useCatalog = () =>
  useQuery({ queryKey: catalogKey, queryFn: fetchCatalog, staleTime: 10_000 })

export function useSetCatalogType() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ name, type }: { name: string; type: PropertyType }) =>
      setCatalogType(name, type),
    onSuccess: () => void client.invalidateQueries({ queryKey: catalogKey }),
  })
}

/** The type a YAML value reads as when the vault has not declared one for its name. */
export function inferType(key: string, value: unknown): PropertyType {
  if (key === 'tags') return 'tags'
  if (key === 'aliases') return 'aliases'
  if (typeof value === 'boolean') return 'checkbox'
  if (typeof value === 'number') return 'number'
  if (Array.isArray(value)) return 'list'
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'date'
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return 'datetime'
    if (/^\[\[.+\]\]$/.test(value)) return 'link'
  }
  return 'text'
}

/** A control's text read as the YAML value its type stores; undefined empties the property. */
export function valueOfControl(type: PropertyType, raw: string): unknown {
  const text = raw.trim()
  if (type === 'list' || type === 'tags' || type === 'aliases') {
    const items = text
      .split(',')
      .map((item) => item.trim().replace(type === 'tags' ? /^#/ : /^$/, ''))
      .filter(Boolean)
    return items.length ? items : undefined
  }
  if (text === '') return undefined
  if (type === 'number') {
    const n = Number(text)
    return Number.isFinite(n) ? n : undefined
  }
  if (type === 'link') return /^\[\[.*\]\]$/.test(text) ? text : `[[${text}]]`
  return text
}

/** The text a control shows for a stored value. */
export function controlText(type: PropertyType, value: unknown): string {
  if (value === undefined || value === null) return ''
  if (Array.isArray(value)) return value.map(String).join(', ')
  if (type === 'datetime') return String(value).slice(0, 16)
  if (type === 'link') return String(value).replace(/^\[\[|\]\]$/g, '')
  return String(value)
}

/**
 * Writes one property into a note's frontmatter. The edit is made on the
 * latest Markdown the cache holds, body typed but not yet saved included, and
 * goes through editNote: the same save queue, stale-revision refetch and Loro
 * merge as typing, so a body edit made elsewhere at the same time survives.
 */
export function editProperty(
  client: QueryClient,
  documentId: string,
  key: string,
  value: unknown,
) {
  const note = client.getQueryData<Note>(noteKey(documentId))
  if (!note?.editable) return false
  const split = splitFrontmatter(note.markdown)
  editNote(client, documentId, writeProperty(split, key, value) + split.body)
  return true
}
