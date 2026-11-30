// SOURCING: the note editor itself (MarkdownBlocks) for the text of what is embedded, @tanstack/react-query for the reads, lib/theorem/notes-index/blocks (the block and section routes, and the transaction a slice is written through) and lib/theorem/notes (the shared note: its revision and whether it can be edited).
//
// A note, a heading's section or one block shown inside another note, as the
// source's own text: editing it edits the source. The write is a Loro update
// of just those blocks, sent through `documents.transact` under the source's
// own If-Match, so neither note is saved over the other.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, use, useEffect, useMemo, useRef, useState } from 'react'
import {
  convertOnOpen,
  editSlice,
  readSlice,
  sliceMarkdown,
} from '@/lib/theorem/notes-index/blocks'
import type { Slice } from '@/lib/theorem/notes-index/blocks'
import { useNote } from '@/lib/theorem/notes'
import { MarkdownBlocks } from '../note-editor'
import { NoteLinksContext, useNoteLinks } from '../editor/link-api'

/** The notes being shown inside one another, outermost first. */
const Chain = createContext<readonly string[]>([])
/** A note shown inside a note inside a note stays a link. */
const MAX_DEPTH = 3

/** What `![[Note#Heading]]` and `![[Note#^id]]` name of a note. */
export const sliceOf = (target: {
  heading?: string
  block?: string
}): Slice => ({
  ...(target.heading && { heading: target.heading }),
  ...(target.block && { block: target.block }),
})

/** The label a slice has beside its note's title. */
export const sliceLabel = (slice: Slice) =>
  slice.heading ?? (slice.block ? `^${slice.block}` : undefined)

export function Transclusion({
  documentId,
  slice = {},
  fallback,
  header = true,
}: {
  documentId: string
  slice?: Slice
  /** What shows instead when the note holds itself, or nests too deep. */
  fallback: React.ReactNode
  /** The note's title above its text; a card that already names it leaves it off. */
  header?: boolean
}) {
  const chain = use(Chain)
  const host = use(NoteLinksContext)
  const nested =
    chain.includes(documentId) ||
    host.documentId === documentId ||
    chain.length >= MAX_DEPTH
  const next = useMemo(
    () => [...chain, ...(host.documentId ? [host.documentId] : [])],
    [chain, host.documentId],
  )
  if (nested) return <>{fallback}</>
  return (
    <Chain value={next}>
      <SliceBody documentId={documentId} slice={slice} header={header} />
    </Chain>
  )
}

/** A note and the blocks of the part of it a slice names, read again whenever the note is written. */
export function useSliceBlocks(documentId: string, slice: Slice) {
  const note = useNote(documentId)
  const position = note.data?.revision.position
  const blocks = useQuery({
    queryKey: [
      'theorem',
      'transclusion',
      documentId,
      slice.heading ?? '',
      slice.block ?? '',
      position,
    ],
    queryFn: () => readSlice(documentId, slice),
    enabled: !!note.data,
  })
  return { note, blocks }
}

function SliceBody({
  documentId,
  slice,
  header,
}: {
  documentId: string
  slice: Slice
  header: boolean
}) {
  const queryClient = useQueryClient()
  const { api } = useNoteLinks()
  const { note, blocks } = useSliceBlocks(documentId, slice)
  // A note read by block ids is a block note.
  const converted = useRef(false)
  useEffect(() => {
    if (note.data && !converted.current) {
      converted.current = true
      void convertOnOpen(queryClient, note.data).catch(() => undefined)
    }
  }, [note.data, queryClient])

  const text = blocks.data ? sliceMarkdown(blocks.data) : undefined
  const scope = useMemo(
    () =>
      (blocks.data ?? []).map((block) => ({
        id: block.blockId,
        text: block.markdown,
      })),
    [blocks.data],
  )
  // What the embedded editor holds, which is its own until the source changes by another hand.
  const [draft, setDraft] = useState<string>()
  const [seen, setSeen] = useState(text)
  if (text !== seen) {
    setSeen(text)
    if (draft !== undefined && text?.trim() !== draft.trim())
      setDraft(undefined)
  }
  if (text === undefined) return null
  const editable = !!note.data?.editable && scope.length > 0
  const label = sliceLabel(slice)
  return (
    <span
      className="note-transclusion"
      data-transclusion={documentId}
      data-slice={label}
    >
      {header && (
        <button
          type="button"
          className="note-transclusion-source"
          aria-label={`Open ${note.data?.title ?? 'the note'}`}
          onClick={() => api.open(documentId)}
        >
          {note.data?.title}
          {label && <span> › {label}</span>}
        </button>
      )}
      <NoteLinksContext value={{ documentId, api }}>
        <MarkdownBlocks
          markdown={draft ?? text}
          editable={editable}
          documentId={documentId}
          exclude={documentId}
          onChange={(markdown) => {
            setDraft(markdown)
            void editSlice(queryClient, documentId, scope, markdown)
          }}
        />
      </NoteLinksContext>
    </span>
  )
}
