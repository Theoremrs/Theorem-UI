// SOURCING: ../notes-workspace-state (`useNotesWorkspace`, opening a record beside the note) and
// components/workspace/search-dialog (`openSearch` for a tag).
//
// What a click on a link or a reference mark inside a note means, read from its address.
import { openSearch } from '@/components/workspace/search-dialog'
import { useNotesWorkspace } from '../notes-workspace-state'

/** Handles clicks on internal `/notes?...` links (unresolved targets, records, tags) and standalone `/notes/<id>` links. */
export function openSpecialNoteHref(
  href: string,
  beside: boolean,
):
  | { kind: 'target'; target: string }
  | { kind: 'handled' }
  | { kind: 'document'; documentId: string; fragment?: string }
  | null {
  if (href.startsWith('/notes?')) {
    const url = new URL(href, 'http://notes.invalid')
    const record = url.searchParams.get('record')
    if (record) {
      useNotesWorkspace
        .getState()
        .open({ kind: 'record', key: record }, { beside })
      return { kind: 'handled' }
    }
    const tag = url.searchParams.get('tag')
    if (tag) {
      openSearch(`tag:#${tag}`)
      return { kind: 'handled' }
    }
    const target = url.searchParams.get('target')
    if (target) return { kind: 'target', target }
    return null
  }
  if (href.startsWith('/notes/')) {
    const url = new URL(href, 'http://notes.invalid')
    const rawId = url.pathname.slice('/notes/'.length)
    if (!rawId || rawId.includes('/')) return null
    const documentId = decodeURIComponent(rawId)
    const fragment = url.hash
      ? decodeURIComponent(url.hash.slice(1))
      : undefined
    return { kind: 'document', documentId, fragment: fragment || undefined }
  }
  return null
}

/** Handles clicks on standalone `<span data-mark="reference" data-value="...">` marks without an enclosing `<a>`. */
export function openNativeReferenceMark(
  rawValue: string,
  beside: boolean,
):
  | { kind: 'handled' }
  | { kind: 'document'; documentId: string; fragment?: string }
  | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawValue)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  const type = typeof record.type === 'string' ? record.type : undefined
  const id = typeof record.id === 'string' ? record.id : undefined
  if (!type || !id) return null
  if (type === 'document') {
    const block =
      typeof record.block === 'string' && record.block
        ? `^${record.block}`
        : undefined
    const heading =
      !block && typeof record.heading === 'string' && record.heading
        ? record.heading
        : undefined
    return {
      kind: 'document',
      documentId: id,
      fragment: block ?? heading,
    }
  }
  if (type === 'record') {
    const cls =
      typeof record.class === 'string' && record.class
        ? record.class
        : undefined
    const key = cls ? `${cls}:${id}` : id
    useNotesWorkspace.getState().open({ kind: 'record', key }, { beside })
    return { kind: 'handled' }
  }
  return null
}
