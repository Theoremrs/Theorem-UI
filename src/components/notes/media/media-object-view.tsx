// SOURCING: @tanstack/react-query (the object's fields and body, through lib/theorem/notes-index/media and lib/theorem/notes), the Files link index's useBacklinks and documentIdOf (notes-index/links, notes-index/resolve), and the PDF handler's annotation layer. The body is a Documents v2 document: this view lays the object around it and takes it as a slot, so the note editor shows and edits it as it does any note.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as A from '@automerge/automerge'
import type { PageRoot } from '@theorem/automerge-editorjs'
import { useEffect, useMemo, useRef } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import { useBacklinks } from '@/lib/theorem/notes-index/links'
import { documentIdOf } from '@/lib/theorem/notes-index/resolve'
import { textOf, useMediaRecord } from '@/lib/theorem/notes-index/media'
import type { MediaRecord } from '@/lib/theorem/notes-index/media'
import { isPageNote, useNote } from '@/lib/theorem/notes'
import type { WorkspaceClient } from '@/lib/workspace/types'
import { appendHighlight, appendOnce } from './append-highlight'
import {
  blockIdOf,
  focusHighlightBlock,
  useHighlightJump,
} from './highlight-blocks'
import { mintBlockId } from './highlights'
import { useMediaPageRequest } from './media-page-request'
import { pageHighlights } from './page-highlights'
import { MediaViewer } from './media-viewer'

const HIDDEN = new Set(['extracted_text', 'summary', 'body', 'class'])

function Properties({ record }: { record: MediaRecord }) {
  const rows = Object.entries(record.properties).filter(
    ([key, value]) => !HIDDEN.has(key) && value !== null && value !== '',
  )
  if (!rows.length) return null
  return (
    <dl
      aria-label="Properties"
      className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm"
    >
      {rows.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-ink-faint">{key}</dt>
          <dd className="min-w-0 truncate">
            {typeof value === 'string' ? value : JSON.stringify(value)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

const READING = { Image: 'Reading…', PDF: 'Reading…', Audio: 'Transcribing…' }

/** What Theorem's ingest read out of the object (OCR, a transcript, page text) and its summary. */
export function MediaAnalysis({ record }: { record: MediaRecord }) {
  const text = textOf(record.extractedText)
  const label =
    record.class === 'Audio'
      ? 'Transcript'
      : record.class === 'Weblink'
        ? 'Reader text'
        : 'Extracted text'
  const waiting =
    !text && record.class && record.class in READING
      ? READING[record.class as keyof typeof READING]
      : undefined
  if (!text && !record.summary && !waiting) return null
  return (
    <section aria-label="Analysis" className="space-y-2 text-sm">
      {record.summary && (
        <p data-media-summary="" className="leading-relaxed">
          {record.summary}
        </p>
      )}
      {waiting && (
        <p role="status" className="text-ink-faint">
          {waiting}
        </p>
      )}
      {text && record.class !== 'Weblink' && (
        <details data-media-text="">
          <summary className="cursor-pointer text-ink-faint">{label}</summary>
          {typeof record.extractedText === 'string' ? (
            <p className="mt-1 whitespace-pre-wrap">{text}</p>
          ) : (
            record.extractedText?.map(({ page, text: pageText }) => (
              <p
                key={page}
                data-page={page}
                className="mt-1 whitespace-pre-wrap"
              >
                {pageText}
              </p>
            ))
          )}
        </details>
      )}
    </section>
  )
}

function BacklinkRow({ from }: { from: string }) {
  const document = useQuery({
    queryKey: ['theorem', 'notes-index', 'document-of', from],
    queryFn: async () => (await documentIdOf({ path: from })) ?? null,
    staleTime: 30_000,
  })
  const name = from.replace(/\.md$/, '').split('/').pop()
  return (
    <li>
      <a
        className="note-link"
        data-note-link={name}
        data-resolved={document.data ? 'true' : 'false'}
        href={document.data ? `/notes/${document.data}` : undefined}
      >
        {name}
      </a>
    </li>
  )
}

/** The notes that embed or link to the object. */
export function MediaBacklinks({ path }: { path: string }) {
  const backlinks = useBacklinks(path)
  const sources = [...new Set((backlinks.data ?? []).map((link) => link.from))]
  if (!sources.length) return null
  return (
    <ul aria-label="Backlinks" className="space-y-1 text-sm">
      {sources.map((from) => (
        <BacklinkRow key={from} from={from} />
      ))}
    </ul>
  )
}

/**
 * What a media object's viewers need to take notes: its highlights (read from
 * the body), what a new highlight and a press on a mark do, and the PDF page a
 * pressed highlight block asks for. `bodyRoot` is where the body's highlight
 * blocks are, when this view shows the body.
 */
export function useMediaAnnotations(
  record: MediaRecord | undefined,
  bodyRoot?: RefObject<HTMLElement | null>,
) {
  const queryClient = useQueryClient()
  const bodyId = record?.body
  const note = useNote(bodyId ?? '', !!bodyId)
  const highlights = useMemo(() => {
    const data = note.data
    // A page body's highlights are its blocks; a note that is not a page has none to draw.
    if (data?.canonical && isPageNote(data))
      return pageHighlights(A.load<PageRoot>(data.canonical))
    return []
  }, [note.data])
  // A pressed highlight block jumps the PDF to its page.
  const pressed = useHighlightJump((state) => state.jump)
  // A hit from search asks for its page the same way.
  const asked = useMediaPageRequest((state) => state.request)
  const jump = useMemo(() => {
    const page =
      (pressed && highlights.find((h) => h.id === pressed.id)?.page) ||
      (asked?.path === record?.path ? asked?.page : undefined)
    return page ? { page } : undefined
  }, [pressed, highlights, asked, record?.path])
  // Only a page body takes a highlight: another note is shown, not written to.
  const writable = note.data !== undefined && isPageNote(note.data) && note.data.editable
  const add = bodyId && writable
    ? (selection: { text: string; page?: number }) =>
        void appendHighlight(queryClient, bodyId, {
          id: mintBlockId(),
          ...selection,
        })
    : undefined
  const onOpenMark = (id: string) =>
    bodyRoot?.current && focusHighlightBlock(bodyRoot.current, id)
  // Pressing a highlight in the body goes to what it marks; the press still places the cursor.
  const onPressBody = (event: MouseEvent) => {
    const id = blockIdOf(event.target)
    if (id !== undefined && highlights.some((h) => h.id === id))
      useHighlightJump.setState({ jump: { id } })
  }
  return {
    note,
    onPressBody,
    pdf: {
      marks: highlights.flatMap(({ id, text, page }) =>
        page ? [{ id, text, page }] : [],
      ),
      onHighlight: add,
      onOpenMark,
      jump,
    },
    reader: {
      highlights: highlights.filter((h) => h.page === undefined),
      onHighlight: add,
      onOpenMark,
    },
  }
}

/**
 * A media object as a page: the object, its properties, what Theorem read out
 * of it, its backlinks, and its body, which takes notes (`body`, given the
 * body's document id, is the note editor). Highlights made on the PDF or in
 * the reader become highlight blocks in the body; pressing a block or a mark
 * jumps to the other.
 */
export function MediaObjectView({
  path,
  client,
  body,
  properties = true,
}: {
  path: string
  client: WorkspaceClient
  body?: (documentId: string) => ReactNode
  /** False where the host page already lists the object's properties. */
  properties?: boolean
}) {
  const queryClient = useQueryClient()
  const record = useMediaRecord(path).data
  const bodyId = record?.body
  const bodyRoot = useRef<HTMLDivElement>(null)
  const { note, pdf, reader, onPressBody } = useMediaAnnotations(
    record,
    bodyRoot,
  )

  // The transcript lands in the body, once, when ingest has written it.
  const transcript =
    record?.class === 'Audio' ? textOf(record.extractedText) : ''
  useEffect(() => {
    if (bodyId && note.data && isPageNote(note.data) && note.data.editable && transcript)
      void appendOnce(queryClient, bodyId, 'Transcript', transcript)
  }, [queryClient, bodyId, note.data, transcript])

  if (!record) return null
  return (
    <article data-media-object={record.class} className="space-y-4">
      <MediaViewer record={record} client={client} pdf={pdf} reader={reader} />
      {properties && <Properties record={record} />}
      <MediaAnalysis record={record} />
      <MediaBacklinks path={path} />
      <div ref={bodyRoot} onClick={onPressBody}>
        {bodyId && body?.(bodyId)}
      </div>
    </article>
  )
}
