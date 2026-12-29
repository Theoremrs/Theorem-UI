// SOURCING: lib/theorem/notes (fetchNote and copyNote: a copy of a page is a new Documents v2 page holding the source's blocks; a legacy note is copied from its Markdown through importNote) and components/records/api createRecord (the register's create_one with the source's values) for a record; context-actions' registerContextAction so Duplicate is one menu item on every surface that names an object. NP-TYPE-03
import type { QueryClient } from '@tanstack/react-query'
import { createRecord } from '@/components/records/api'
import { recordItemId } from '@/components/records/model'
import { registerContextAction } from '@/components/context-actions/context-actions'
import { Icon } from '@/components/icons'
import type { ObjectEntry, ObjectRef } from '@/lib/objects/library'
import {
  copyNote,
  fetchNote,
  importNote,
  isPageNote,
  noteLibraryKey,
  primeNote,
} from '@/lib/theorem/notes'
import { recordKeys } from '@/components/records/queries'

const COPY = ' copy'

/** `markdown` with its title (its first words, after any frontmatter) now ending in "copy". */
export function copyMarkdown(markdown: string) {
  const front = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(markdown)?.[0] ?? ''
  const rest = markdown.slice(front.length)
  const at = rest.search(/\S/)
  if (at < 0) return `${front}Untitled${COPY}`
  const lineEnd = rest.indexOf('\n', at)
  const end = lineEnd < 0 ? rest.length : lineEnd
  return `${front}${rest.slice(0, end).trimEnd()}${COPY}${rest.slice(end)}`
}

let queryClient: QueryClient | undefined
/** The surface that can open the menu says which cache a copy lands in. */
export const bindDuplicate = (client: QueryClient) => {
  queryClient = client
}

/**
 * A copy of an object under a new id. A Page is created from the source's
 * blocks; a record from its values through create_one, its name marked "copy".
 * The source and the links to it are not touched.
 */
export async function duplicateEntry(
  entry: ObjectEntry,
  client = queryClient,
): Promise<ObjectRef> {
  if (entry.documentId && entry.cls.native === 'page') {
    const source = await fetchNote(entry.documentId)
    // A page is copied block for block; a legacy note only has its Markdown to give.
    const note = isPageNote(source)
      ? await copyNote(source, COPY)
      : await importNote(copyMarkdown(source.markdown))
    if (client) {
      primeNote(client, note)
      void client.invalidateQueries({ queryKey: noteLibraryKey })
    }
    return note.documentId
  }
  if (!entry.record || entry.cls.native)
    throw new Error(
      `A ${entry.cls.label.toLowerCase()} is made by the agent, not copied here.`,
    )
  const { type } = entry.cls
  const system = new Set(type.fields.filter((f) => f.system).map((f) => f.key))
  const values = Object.fromEntries(
    Object.entries(entry.record.values).filter(
      ([key, value]) => !system.has(key) && key !== 'id' && value !== undefined,
    ),
  )
  const name = type.label_identifier_field
  values[name] = `${String(values[name] ?? entry.title)}${COPY}`
  const row = await createRecord(type.object_type_id, values)
  void client?.invalidateQueries({ queryKey: recordKeys.rows(type.node_label) })
  void client?.invalidateQueries({ queryKey: recordKeys.model })
  return recordItemId(type, row.id)
}

registerContextAction({
  id: 'edit.duplicate',
  group: 'edit',
  label: 'Duplicate',
  icon: Icon.Copy,
  order: 45,
  applies: (t) =>
    !!t.entry &&
    (t.entry.cls.native === 'page' ||
      (!!t.entry.record && !t.entry.cls.native && !t.entry.cls.system)),
  run: async ({ target, openObject }) => {
    openObject(await duplicateEntry(target.entry!))
  },
})
