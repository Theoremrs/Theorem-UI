// SOURCING: the tools registry's subject (notes-tools: every pane follows the note in focus), useSubjectPath (explore/link-lists: the focused note's vault path), the tags client's graph read (lib/theorem/notes-index/tags) and the Tags pane (./tags-pane), so a tag opens its page. NP-NAV-07, NP-TAG-02
import { useSubjectPath } from '../explore/link-lists'
import type { ToolSubject } from '../notes-tools'
import { useNoteTags } from '@/lib/theorem/notes-index/tags'
import { TagsPane } from './tags-pane'

/** The tags of the focused note, nested, above the vault's: following focus as Backlinks does. */
export function NoteTagsPane({ subject }: { subject: ToolSubject }) {
  const { path } = useSubjectPath(subject)
  const tags = useNoteTags(path)
  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <TagsPane key={subject.key} own={tags.data} />
    </div>
  )
}
