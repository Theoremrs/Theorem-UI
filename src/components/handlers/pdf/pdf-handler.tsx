// SOURCING: react-pdf (pdf.js's Document and Page as React components, with
// its text and annotation layers) over pdfjs-dist, and TanStack Virtual (only
// the pages in view are drawn, each page measured once drawn). The worker is
// set as react-pdf's README says, in this module. react-pdf copies the bytes
// before pdf.js takes them over, so the query cache's copy stays whole.
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Document, Page, pdfjs } from 'react-pdf'
import 'react-pdf/dist/Page/AnnotationLayer.css'
import 'react-pdf/dist/Page/TextLayer.css'
import { useFileBytes } from '@/lib/handlers/file-sync'
import type { FileRef } from '@/lib/handlers/file-sync'
import type { FileCardProps, FileViewProps } from '@/lib/handlers/types'
import { FileMessage } from '../file-status'
import { HighlightButton } from '@/components/notes/media/highlight-button'
import { rectsOf, selectionIn } from '@/components/notes/media/highlights'
import type { Fraction } from '@/components/notes/media/highlights'

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

/** The file as react-pdf takes it, or the message to show instead. */
function usePdf(file: FileRef) {
  const bytes = useFileBytes(file)
  const data = bytes.data?.bytes
  // react-pdf reloads when `file` is a new object.
  const source = useMemo(() => data && { data }, [data])
  if (bytes.isError) return { message: 'This file could not be read.' }
  if (!source) return { message: 'Loading…' }
  return { source }
}

const NOT_A_PDF = 'This file is not a PDF that can be shown.'

/** Space around and between pages, in pixels. */
const GAP = 16
/** A US Letter page, until a page is drawn and measured. */
const PAGE_RATIO = 11 / 8.5

/** A highlight drawn on its page: the block id is the annotation id. */
export type PdfMark = { id: string; page: number; text: string }

/** What a Notes view adds to the viewer: marks to draw, and what to do with a selection or a press on a mark. */
export type PdfAnnotate = {
  marks?: PdfMark[]
  /** Called with the selected text when the person presses Highlight. */
  onHighlight?: (selection: { page: number; text: string }) => void
  /** Called when a mark is pressed. */
  onOpenMark?: (id: string) => void
  /** Scrolls to a page; a new object scrolls again even to the same page. */
  jump?: { page: number }
}

/** The marks of one page, placed over its text layer where their text is. */
function MarkLayer({
  box,
  marks,
  rendered,
  onOpen,
}: {
  box: React.RefObject<HTMLDivElement | null>
  marks: PdfMark[]
  rendered: number
  onOpen?: (id: string) => void
}) {
  const [placed, setPlaced] = useState<
    Array<{ id: string; rects: Fraction[] }>
  >([])
  useLayoutEffect(() => {
    const page = box.current
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the marks are placed from the text layer's measured boxes, which exist only after it draws.
    setPlaced(
      page && rendered
        ? marks.map(({ id, text }) => ({ id, rects: rectsOf(page, text) }))
        : [],
    )
  }, [box, marks, rendered])
  return (
    <>
      {placed.flatMap(({ id, rects }) =>
        rects.map((rect, index) => (
          <button
            key={`${id}:${index}`}
            type="button"
            data-highlight-id={id}
            aria-label="Highlight"
            className="absolute cursor-pointer rounded-sm bg-yellow-300/40 mix-blend-multiply"
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.width * 100}%`,
              height: `${rect.height * 100}%`,
            }}
            onClick={() => onOpen?.(id)}
          />
        )),
      )}
    </>
  )
}

function AnnotatedPage({
  number,
  width,
  annotate,
  onSelect,
}: {
  number: number
  width: number
  annotate?: PdfAnnotate
  onSelect: (selection?: {
    page: number
    text: string
    x: number
    y: number
  }) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [rendered, setRendered] = useState(0)
  // react-pdf draws the text layer again when this changes, so it must not.
  const textDrawn = useCallback(() => setRendered((n) => n + 1), [])
  const marks = useMemo(
    () => annotate?.marks?.filter((mark) => mark.page === number) ?? [],
    [annotate?.marks, number],
  )
  return (
    <div
      ref={box}
      className="relative"
      onMouseUp={() => {
        const selected = box.current && selectionIn(box.current)
        onSelect(
          selected && annotate?.onHighlight
            ? {
                page: number,
                text: selected.text,
                x: selected.rect.left,
                y: selected.rect.bottom,
              }
            : undefined,
        )
      }}
    >
      <Page
        pageNumber={number}
        width={width}
        className="shadow-sm"
        onRenderTextLayerSuccess={textDrawn}
      />
      {marks.length > 0 && (
        <MarkLayer
          box={box}
          marks={marks}
          rendered={rendered}
          onOpen={annotate?.onOpenMark}
        />
      )}
    </div>
  )
}

function Pages({
  count,
  page,
  annotate,
}: {
  count: number
  page?: number
  annotate?: PdfAnnotate
}) {
  const [pending, setPending] = useState<{
    page: number
    text: string
    x: number
    y: number
  }>()
  const scroller = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scroller.current,
    estimateSize: () =>
      ((scroller.current?.clientWidth ?? 600) - 2 * GAP) * PAGE_RATIO,
    overscan: 1,
    gap: GAP,
    paddingStart: GAP,
    paddingEnd: GAP,
  })
  const width = (virtualizer.scrollRect?.width ?? 0) - 2 * GAP
  // Opens at the page a link names, once the pages have a width.
  const measured = width > 0
  const { scrollToIndex } = virtualizer
  const target = annotate?.jump?.page ?? page
  const jump = annotate?.jump
  useEffect(() => {
    if (target && measured)
      scrollToIndex(Math.min(target, count) - 1, { align: 'start' })
  }, [target, jump, count, measured, scrollToIndex])
  return (
    <div ref={scroller} className="h-full overflow-auto bg-frame">
      <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {width > 0 &&
          virtualizer.getVirtualItems().map((item) => (
            <div
              key={item.key}
              ref={virtualizer.measureElement}
              data-index={item.index}
              className="absolute inset-x-0 flex justify-center"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              <AnnotatedPage
                number={item.index + 1}
                width={width}
                annotate={annotate}
                onSelect={setPending}
              />
            </div>
          ))}
      </div>
      {pending && annotate?.onHighlight && (
        <HighlightButton
          pending={pending}
          onPress={() => {
            annotate.onHighlight?.({ page: pending.page, text: pending.text })
            window.getSelection()?.removeAllRanges()
            setPending(undefined)
          }}
        />
      )}
    </div>
  )
}

export function PdfPanel(file: FileViewProps) {
  const pdf = usePdf(file)
  if (!pdf.source) return <FileMessage>{pdf.message}</FileMessage>
  return <PdfDocument source={pdf.source} />
}

/** A workspace PDF a Notes view annotates: its marks, its selection button and its jumps. */
export function PdfReader({
  client,
  path,
  annotate,
}: {
  client: FileViewProps['client']
  path: string
  annotate: PdfAnnotate
}) {
  const pdf = usePdf({ client, path })
  if (!pdf.source) return <FileMessage>{pdf.message}</FileMessage>
  return <PdfDocument source={pdf.source} annotate={annotate} />
}

/** A PDF the page already holds, such as a chat attachment, drawn as a workspace file is. */
export const PdfAttachment = ({ file }: { file: Blob }) => (
  <PdfDocument source={file} />
)

/** A PDF opened at one page, as `![[paper.pdf#page=3]]` asks. */
export function PdfAtPage({
  client,
  path,
  page,
}: {
  client: FileViewProps['client']
  path: string
  page: number
}) {
  const pdf = usePdf({ client, path })
  if (!pdf.source) return <FileMessage>{pdf.message}</FileMessage>
  return <PdfDocument source={pdf.source} page={page} />
}

function PdfDocument({
  source,
  page,
  annotate,
}: {
  source: { data: Uint8Array } | Blob
  page?: number
  annotate?: PdfAnnotate
}) {
  const [count, setCount] = useState<number>()
  return (
    <Document
      file={source}
      suspense={false}
      loading={<FileMessage>Loading…</FileMessage>}
      error={<FileMessage>{NOT_A_PDF}</FileMessage>}
      onLoadSuccess={(doc) => setCount(doc.numPages)}
      className="flex h-full min-h-0 flex-col"
    >
      {count !== undefined && (
        <>
          <div className="flex h-8 shrink-0 items-center border-b border-separator px-3 text-xs text-ink-faint">
            {count} {count === 1 ? 'page' : 'pages'}
          </div>
          <div className="min-h-0 flex-1">
            <Pages count={count} page={page} annotate={annotate} />
          </div>
        </>
      )}
    </Document>
  )
}

/** Drawn this wide, then scaled to the card. */
const CARD_PAGE_WIDTH = 480

/** The first page, without its text or links. */
export function PdfCard({ client, path }: FileCardProps) {
  const pdf = usePdf({ client, path })
  if (!pdf.source)
    return <FileMessage className="text-xs">{pdf.message}</FileMessage>
  return (
    <Document
      file={pdf.source}
      suspense={false}
      loading={<FileMessage className="text-xs">Loading…</FileMessage>}
      error={<FileMessage className="text-xs">{NOT_A_PDF}</FileMessage>}
      className="h-full overflow-hidden bg-white"
    >
      <Page
        pageNumber={1}
        width={CARD_PAGE_WIDTH}
        renderTextLayer={false}
        renderAnnotationLayer={false}
        className="[&_canvas]:h-auto! [&_canvas]:w-full!"
      />
    </Document>
  )
}
