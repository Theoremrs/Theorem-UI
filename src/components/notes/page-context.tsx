// SOURCING: the Paper reference's document (docs/plans/notes-redesign/PAPER-REFERENCE-2026-11-28.md, artboard 01 and 02): a meta row over the title (the class as a chip, the folder it is filed in) and Related concepts under the last line. Everything is read, never made up: the class from the object registry (lib/objects useObjectEntry), the folder chain from Theorem's document collections (lib/theorem/note-folders useNoteFolders), the related objects from the one-hop graph Explore reads (notes-explore useLocalGraph, connectedEntries); useOpenObject opens one. Theorem's document summary carries history positions, not dates, so the row shows none.
import { useOpenObject } from '@/components/objects/object-actions'
import { useNoteFolders } from '@/lib/theorem/note-folders'
import type { NoteFolders } from '@/lib/theorem/note-folders'
import { useNoteFacts } from './commands/note-stats'
import { connectedEntries, useLocalGraph } from './notes-explore'

/** The names of the folders a document is filed in, outermost first. */
export function folderPath(
  folders: NoteFolders | undefined,
  documentId: string,
) {
  if (!folders) return []
  const byId = new Map(folders.folders.map((f) => [f.collectionId, f]))
  const path: string[] = []
  const seen = new Set<string>()
  let id = folders.folderOf.get(documentId)
  while (id && !seen.has(id)) {
    seen.add(id)
    const folder = byId.get(id)
    if (!folder) break
    path.unshift(folder.name)
    id = folder.parentId ?? undefined
  }
  return path
}

/** What a page is and where it is filed, above its title. */
export function PageMeta({ documentId }: { documentId: string }) {
  const { one } = useLocalGraph(documentId)
  const folders = useNoteFolders()
  const path = folderPath(folders.data, documentId)
  const cls = one.entry?.cls
  const { created, edited } = useNoteFacts(documentId)
  if (!cls && !path.length && !edited) return null
  return (
    <div data-page-meta="" className="notes-page-aside notes-page-meta">
      {cls && <span className="notes-page-chip">{cls.label}</span>}
      {path.length > 0 && <span>{path.join(' / ')}</span>}
      {created && <span>Created {created}</span>}
      {edited && <span>Edited {edited}</span>}
    </div>
  )
}

/** What the page is connected to, under its last line; nothing when it is alone. */
export function PageRelated({ documentId }: { documentId: string }) {
  const open = useOpenObject()
  const { graph } = useLocalGraph(documentId)
  const related = connectedEntries(graph, documentId, 'related', true)
  if (!related.length) return null
  return (
    <section
      aria-label="Related concepts"
      className="notes-page-aside notes-page-related"
    >
      <h2>Related concepts</h2>
      <ul>
        {related.map((entry) => (
          <li key={entry.ref}>
            <button
              type="button"
              data-object-ref={entry.ref}
              onClick={(event) => open(entry, event.metaKey || event.ctrlKey)}
            >
              {entry.title}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
