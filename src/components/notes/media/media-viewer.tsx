// SOURCING: handlers/pdf (PdfReader, the PDF viewer with its annotation layer), file-sync's useFileBytes and useObjectUrl (the object's bytes, kept fresh by the workspace's events, as an embedded image reads them in note-embed), mime (the type an audio element needs from the file's name), and the HTML img and audio elements.
import { safeHref } from '@theorem/automerge-editorjs'
import mime from 'mime'
import { useRef, useState } from 'react'
import { PdfReader } from '@/components/handlers/pdf/pdf-handler'
import type { PdfAnnotate } from '@/components/handlers/pdf/pdf-handler'
import { useFileBytes, useObjectUrl } from '@/lib/handlers/file-sync'
import { paragraphsOf, textOf } from '@/lib/theorem/notes-index/media'
import type { MediaRecord } from '@/lib/theorem/notes-index/media'
import type { WorkspaceClient } from '@/lib/workspace/types'
import { HighlightButton } from './highlight-button'
import type { PendingHighlight } from './highlight-button'
import { selectionIn, splitByHighlights } from './highlights'
import type { Highlight } from './highlights'

function FileUrl({
  client,
  path,
  children,
}: {
  client: WorkspaceClient
  path: string
  children: (url: string | undefined) => React.ReactNode
}) {
  const bytes = useFileBytes({ client, path })
  return <>{children(useObjectUrl(bytes.data?.bytes, mime.getType(path)))}</>
}

/** What a weblink's reader needs: its highlights, and what to do with a selection or a press on a mark. */
export type ReaderAnnotate = {
  highlights: Highlight[]
  onHighlight?: (selection: { text: string }) => void
  onOpenMark?: (id: string) => void
}

/** A weblink's reader text, with its highlights marked and a button for the next. */
export function WeblinkReader({
  text,
  annotate,
}: {
  text: string
  annotate: ReaderAnnotate
}) {
  const root = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState<PendingHighlight>()
  return (
    <div
      ref={root}
      data-weblink-reader=""
      className="space-y-3 text-sm leading-relaxed"
      onMouseUp={() => {
        const selected = root.current && selectionIn(root.current)
        setPending(
          selected && annotate.onHighlight
            ? {
                text: selected.text,
                x: selected.rect.left,
                y: selected.rect.bottom,
              }
            : undefined,
        )
      }}
    >
      {paragraphsOf(text).map((paragraph, index) => (
        <p key={index}>
          {splitByHighlights(paragraph, annotate.highlights).map(
            (segment, at) =>
              segment.id ? (
                <mark
                  key={at}
                  data-highlight-id={segment.id}
                  className="cursor-pointer rounded-sm bg-yellow-300/40 text-inherit"
                  onClick={() => annotate.onOpenMark?.(segment.id!)}
                >
                  {segment.text}
                </mark>
              ) : (
                <span key={at}>{segment.text}</span>
              ),
          )}
        </p>
      ))}
      {pending && annotate.onHighlight && (
        <HighlightButton
          pending={pending}
          onPress={() => {
            annotate.onHighlight?.({ text: pending.text })
            window.getSelection()?.removeAllRanges()
            setPending(undefined)
          }}
        />
      )}
    </div>
  )
}

function WeblinkCard({ record }: { record: MediaRecord }) {
  const title = (record.properties.title as string | undefined) ?? record.url
  return (
    <div className="flex gap-3" data-weblink-card="">
      {record.image && (
        <img
          src={record.image}
          alt=""
          className="h-24 w-32 shrink-0 rounded-md object-cover"
        />
      )}
      <div className="min-w-0">
        <a
          href={safeHref(record.url) ?? undefined}
          target="_blank"
          rel="noreferrer"
          className="block truncate font-medium"
        >
          {title}
        </a>
        {record.site && (
          <div className="text-xs text-ink-faint">{record.site}</div>
        )}
        {record.description && (
          <p className="mt-1 line-clamp-3 text-sm">{record.description}</p>
        )}
      </div>
    </div>
  )
}

/**
 * The media object itself, by class: an image, a PDF with its highlights, an
 * audio player, a weblink's card with its reader tab, or a file's name.
 */
export function MediaViewer({
  record,
  client,
  pdf,
  reader,
}: {
  record: MediaRecord
  client: WorkspaceClient
  pdf?: PdfAnnotate
  reader?: ReaderAnnotate
}) {
  const [tab, setTab] = useState<'page' | 'reader'>('page')
  switch (record.class) {
    case 'Image':
      return (
        <FileUrl client={client} path={record.path}>
          {(url) =>
            url && <img src={url} alt={record.path} className="max-w-full" />
          }
        </FileUrl>
      )
    case 'PDF':
      return (
        <div className="h-[32rem] overflow-hidden" data-pdf-object="">
          <PdfReader client={client} path={record.path} annotate={pdf ?? {}} />
        </div>
      )
    case 'Audio':
      return (
        <FileUrl client={client} path={record.path}>
          {(url) => url && <audio controls src={url} className="w-full" />}
        </FileUrl>
      )
    case 'Weblink': {
      const text = textOf(record.extractedText)
      return (
        <div className="space-y-3">
          <div role="tablist" className="flex gap-2 text-xs">
            {(['page', 'reader'] as const).map((name) => (
              <button
                key={name}
                role="tab"
                type="button"
                aria-selected={tab === name}
                className="rounded-md px-2 py-1 aria-selected:bg-frame"
                onClick={() => setTab(name)}
              >
                {name === 'page' ? 'Page' : 'Reader'}
              </button>
            ))}
          </div>
          {tab === 'page' ? (
            <WeblinkCard record={record} />
          ) : (
            <WeblinkReader
              text={text}
              annotate={reader ?? { highlights: [] }}
            />
          )}
        </div>
      )
    }
    default:
      return (
        <FileUrl client={client} path={record.path}>
          {(url) => (
            <a href={url} download={record.path.split('/').pop()}>
              {record.path.split('/').pop()}
            </a>
          )}
        </FileUrl>
      )
  }
}
