// SOURCING: the Paper reference's document (docs/plans/notes-redesign/PAPER-REFERENCE-2026-11-28.md, artboard 01 and 02): a meta row over the title (the class as a chip, the folder it is filed in) and Related concepts under the last line. Everything is read, never made up: the class from the object registry (lib/objects useObjectEntry), the folder chain from Theorem's document collections and the note's filing receipt (lib/theorem/note-folders useNoteFolders, useFiledFolder, folderPath), the related objects from the one-hop graph Explore reads (notes-explore useLocalGraph, connectedEntries); useOpenObject opens one. Theorem's document summary carries history positions, not dates, so the row shows none.
import { FileText } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useOpenObject } from '@/components/objects/object-actions'
import { useObjectEntry } from '@/lib/objects/graph'
import { useClassRegistry } from '@/lib/objects/register'
import {
  folderPath,
  useFiledFolder,
  useNoteFolders,
} from '@/lib/theorem/note-folders'
import { useNoteFacts } from './commands/note-stats'
import { connectedEntries, useLocalGraph } from './notes-explore'

/** What a page is and where it is filed, above its title. */
export function PageMeta({ documentId }: { documentId: string }) {
  // The note's own entry, not its graph: the graph reads the vault's whole
  // Files listing.
  const { registry } = useClassRegistry()
  const one = useObjectEntry(registry, documentId)
  const folders = useNoteFolders()
  const filed = useFiledFolder(documentId)
  const path = folderPath(folders.data, documentId, filed.data)
  const cls = one.entry?.cls
  const { created, edited } = useNoteFacts(documentId)
  if (!cls && !path.length && !edited) return null
  return (
    <div data-page-meta="" className="notes-page-meta">
      <Badge variant="ghost" className="notes-page-chip">
        <FileText aria-hidden="true" />
        {cls?.label ?? 'Page'}
      </Badge>
      {path.length > 0 && <span>{path.join(' / ')}</span>}
      {created && <span className="sr-only">Created {created}</span>}
      {edited && <span className="notes-page-edited" title={created ? `Created ${created}` : undefined}>Edited {edited}</span>}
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
