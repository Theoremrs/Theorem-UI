// SOURCING: @tanstack/react-query for the embedded file's resolution, file-sync's useFileBytes and useObjectUrl (the vault file's bytes, kept fresh by the workspace's events, and a blob URL for them), handlers/pdf PdfAtPage for a PDF at its page, and the editor's LinkApi for the vault client and the resolve.
//
// `![[...]]` in a note: an image at the width its `|300` names (dragging its
// edge writes the new width), a PDF at the page its `#page=3` names, and a
// note as a link to it.
import { useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { PdfAtPage } from '@/components/handlers/pdf/pdf-handler'
import { useFileBytes, useObjectUrl } from '@/lib/handlers/file-sync'
import type { WorkspaceClient } from '@/lib/workspace/types'
import { useMediaRecord } from '@/lib/theorem/notes-index/media'
import { Transclusion, sliceOf } from '../blocks/transclusion'
import { useMediaAnnotations } from '../media/media-object-view'
import { MediaViewer } from '../media/media-viewer'
import { embedSettings } from './embed-settings'
import { lookUp } from './follow-link'
import { useNoteLinks } from './link-api'

/**
 * An image at `width`, with a handle on its right edge that reports the width
 * it is dragged to. The handle captures the pointer, so the drag needs no
 * window listeners and ends with the handle: an unmount or a cancelled drag
 * reports nothing.
 */
export function ResizableImage({
  url,
  width,
  alt,
  onResize,
}: {
  url?: string
  width?: number
  alt: string
  onResize: (width: number) => void
}) {
  const image = useRef<HTMLImageElement>(null)
  const drag = useRef<{ start: number; from: number; latest: number }>(null)
  const end = (commit: boolean) => {
    const done = drag.current
    drag.current = null
    if (!done) return
    if (commit && done.latest !== done.from) onResize(done.latest)
    else if (!commit && image.current) {
      // Back to the width the note names.
      if (width === undefined) image.current.removeAttribute('width')
      else image.current.width = width
    }
  }
  return (
    <span className="note-embed-image relative inline-block max-w-full">
      {url && (
        <img
          ref={image}
          src={url}
          alt={alt}
          width={width}
          className="max-w-full"
        />
      )}
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize image"
        className="absolute inset-y-0 right-0 w-2 cursor-ew-resize touch-none"
        onPointerDown={(event) => {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          const from =
            image.current?.getBoundingClientRect().width || width || 0
          drag.current = { start: event.clientX, from, latest: from }
        }}
        onPointerMove={(event) => {
          const current = drag.current
          if (!current) return
          current.latest = Math.max(
            32,
            Math.round(current.from + event.clientX - current.start),
          )
          if (image.current) image.current.width = current.latest
        }}
        onPointerUp={() => end(true)}
        onPointerCancel={() => end(false)}
        onLostPointerCapture={() => end(false)}
      />
    </span>
  )
}

function VaultImage({
  client,
  path,
  width,
  alt,
  onResize,
}: {
  client: WorkspaceClient
  path: string
  width?: number
  alt: string
  onResize: (width: number) => void
}) {
  const bytes = useFileBytes({ client, path })
  const url = useObjectUrl(bytes.data?.bytes, null)
  return (
    <ResizableImage url={url} width={width} alt={alt} onResize={onResize} />
  )
}

export function EmbedBody({
  value,
  alias,
  selected,
  onResize,
}: {
  value: string
  alias: string | null
  selected?: boolean
  /** Writes a new alias: the width an image was dragged to. */
  onResize: (width: number) => void
}) {
  const { documentId: source, api } = useNoteLinks()
  const settings = embedSettings(value, alias)
  const client = api.useVault()
  const file = useQuery({
    queryKey: ['theorem', 'note-embed', source ?? '', settings.target],
    queryFn: async () =>
      api.resolve(
        settings.target,
        source ? await api.vaultPathOf(source) : undefined,
      ),
    enabled: !!settings.target && settings.kind !== 'note',
    staleTime: 30_000,
  })
  const path = file.data?.path
  // A file that is a media object (a PDF, image or audio class) shows as that object.
  const media = useMediaRecord(settings.kind === 'note' ? undefined : path)
  const record = media.data?.class ? media.data : undefined
  // Highlights made here are written to the object's body, as on its page.
  const annotate = useMediaAnnotations(record)
  const asObject =
    record &&
    client &&
    // A page or a width the embed names is still drawn by the page and image views.
    !(settings.kind === 'pdf' && settings.page) &&
    !(settings.kind === 'image' && settings.width)
  // A note shows as its own text; a heading or block, as just that.
  const note = useQuery({
    queryKey: ['theorem', 'note-transclusion', source ?? '', settings.target],
    queryFn: () => lookUp(api, source, settings.target),
    enabled: !!settings.target && settings.kind === 'note',
    staleTime: 30_000,
  })
  const link = (
    <span className="theorem-wikilink note-link" data-note-link={value}>
      {value}
    </span>
  )
  if (settings.kind === 'note' && note.data?.documentId)
    return (
      <span
        className="note-embed note-embed-body"
        data-note-embed={value}
        data-selected={selected || undefined}
      >
        <Transclusion
          documentId={note.data.documentId}
          slice={sliceOf(settings)}
          fallback={link}
        />
      </span>
    )
  return (
    <span
      className="note-embed note-embed-body"
      data-note-embed={value}
      data-selected={selected || undefined}
    >
      {asObject && (
        <MediaViewer
          record={record}
          client={client}
          pdf={annotate.pdf}
          reader={annotate.reader}
        />
      )}
      {!asObject && settings.kind === 'image' && path && client && (
        <VaultImage
          client={client}
          path={path}
          width={settings.width}
          alt={settings.target}
          onResize={onResize}
        />
      )}
      {!asObject && settings.kind === 'pdf' && path && client && (
        <span
          className="block h-96 overflow-hidden"
          data-pdf-page={settings.page ?? 1}
        >
          <PdfAtPage client={client} path={path} page={settings.page ?? 1} />
        </span>
      )}
      {(settings.kind === 'note' || !path) && link}
    </span>
  )
}
