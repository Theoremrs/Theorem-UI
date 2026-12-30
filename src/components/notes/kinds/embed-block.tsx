// SOURCING: the file handlers' MediaPanel and PdfPanel (React.lazy, as builtins.ts loads them) over upload-client, lib/theorem/organization for a conversation's live title, the artifact view and TanStack Router to open things, saved-artifact's document head through the artifact registry's ArtifactView for a saved App or artifact (as note-panel runs one), papaparse through csv-handler's parseDelimited for data fences, canvas/space-preview for a canvas. One block per thing a note can hold; the same views serve the editor, read-only notes and typed canvas nodes.
import { safeHref } from '@theorem/automerge-editorjs'
import { Link, useNavigate } from '@tanstack/react-router'
import { Suspense, lazy, useMemo } from 'react'
import type { ReactNode } from 'react'
import { kindLabel } from '@/components/artifacts/artifact-model'
import { fillsPanel } from '@/components/artifacts/artifact-registry'
import { ArtifactView } from '@/components/artifacts/artifact-renderers'
import { useArtifactView } from '@/components/artifacts/artifact-view'
import { useDocumentArtifact } from '@/components/artifacts/saved-artifact'
import { LiveMixedArtifact } from '@/components/artifacts/live-mixed-artifact'
import { SpacePreview } from '@/components/canvas/space-preview'
import { useCanvasView } from '@/components/canvas/canvas-view'
import { parseDelimited } from '@/components/handlers/data/delimited'
import { FileMessage } from '@/components/handlers/file-status'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { SessionGlyph } from '@/components/organize/glyphs'
import type { EmbedRef } from '@/lib/theorem/embeds'
import { fileShape } from '@/lib/theorem/note-kinds'
import { attentionLabel, useOrganizedViews } from '@/lib/theorem/organization'
import { useImageUrl } from '@/lib/theorem/uploads'
import { cn } from '@/lib/utils'
import { uploadClient } from './upload-client'

const MediaPanel = lazy(async () => ({
  default: (await import('@/components/handlers/media/media-handler'))
    .MediaPanel,
}))
const MediaCard = lazy(async () => ({
  default: (await import('@/components/handlers/media/media-handler'))
    .MediaCard,
}))
const PdfPanel = lazy(async () => ({
  default: (await import('@/components/handlers/pdf/pdf-handler')).PdfPanel,
}))
const PdfCard = lazy(async () => ({
  default: (await import('@/components/handlers/pdf/pdf-handler')).PdfCard,
}))

const CollectionBlock = lazy(async () => ({
  default: (await import('../blocks/collection-block')).CollectionBlock,
}))
const QueryBlock = lazy(async () => ({
  default: (await import('../queries/query-block')).QueryBlock,
}))

/** What blocks with their own controls mark, so the editor leaves their events alone. */
export const BLOCK_CONTROLS = 'data-block-controls'
const controls = { [BLOCK_CONTROLS]: '' }

const CARD =
  'theorem-block-card flex w-full min-w-0 items-center gap-2.5 text-start text-sm'

function Details({
  title,
  detail,
  link,
}: {
  title: string
  detail?: string
  link?: boolean
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span
        className={cn(
          'truncate font-medium text-ink',
          link && 'text-link underline underline-offset-2',
        )}
      >
        {title}
      </span>
      {detail && (
        <span className="truncate text-xs text-ink-muted">{detail}</span>
      )}
    </span>
  )
}

function FileBlock({
  embed,
  fill,
  preview,
}: {
  embed: EmbedRef
  fill?: boolean
  preview?: boolean
}) {
  const shape = fileShape(embed.mime)
  const file = useMemo(() => uploadClient(embed), [embed])
  if (shape === 'file')
    return (
      <div className={cn(CARD, fill && 'h-full')}>
        <Icon.File className="size-4 shrink-0 text-ink-muted" />
        <Details title={embed.title ?? embed.id} detail={embed.mime} />
      </div>
    )
  const fallback = <FileMessage className="text-xs">Loading…</FileMessage>
  return (
    <div
      {...controls}
      className={cn(
        'theorem-block-media min-h-0 overflow-hidden',
        fill
          ? 'size-full rounded-xl border border-separator bg-raised'
          : cn(
              'w-full rounded-lg border border-separator',
              shape === 'pdf' && 'h-112',
              shape === 'video' && 'aspect-video',
            ),
      )}
    >
      <Suspense fallback={fallback}>
        {preview && shape === 'pdf' && (
          <PdfCard {...file} zoom={1} selected={false} />
        )}
        {preview && shape !== 'pdf' && (
          <MediaCard {...file} zoom={1} selected={false} />
        )}
        {!preview && shape === 'pdf' && <PdfPanel {...file} />}
        {!preview && shape !== 'pdf' && <MediaPanel {...file} fill />}
      </Suspense>
    </div>
  )
}

function hostOf(url: string) {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function LinkBlock({ embed, fill }: { embed: EmbedRef; fill?: boolean }) {
  const host = hostOf(embed.id)
  const title = embed.title && embed.title !== host ? embed.title : undefined
  const href = safeHref(embed.id)
  // An address the page does not open (`javascript:`, `data:`) is shown as the text it is, not a link.
  if (href === null)
    return (
      <div {...controls} title={embed.id} className={cn(CARD, fill && 'h-full')}>
        <Icon.Web className="size-4 shrink-0 text-ink-muted" />
        <Details title={title ?? host} detail={title && host} />
      </div>
    )
  return (
    <a
      {...controls}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(CARD, fill && 'h-full')}
    >
      <Icon.Web className="size-4 shrink-0 text-ink-muted" />
      <Details title={title ?? host} detail={title && host} link />
      <Icon.Detach aria-hidden className="size-3.5 shrink-0 text-ink-muted" />
    </a>
  )
}

function ThreadBlock({ embed, fill }: { embed: EmbedRef; fill?: boolean }) {
  const views = useOrganizedViews()
  const thread = views.byId.get(embed.id)
  const reason = thread?.attention.reasons[0]
  const detail = thread?.attention.running
    ? 'Running'
    : reason
      ? attentionLabel(reason)
      : 'Conversation'
  return (
    <Link
      {...controls}
      to="/c/$threadId"
      params={{ threadId: embed.id }}
      className={cn(CARD, fill && 'h-full')}
    >
      <SessionGlyph
        threadId={embed.id}
        className="size-4 shrink-0 text-ink-muted"
      />
      <Details
        title={thread?.title ?? embed.title ?? 'Conversation'}
        detail={detail}
      />
      <Icon.ChevronRight
        aria-hidden
        className="size-3.5 shrink-0 text-ink-muted"
      />
    </Link>
  )
}

/** Opens an artifact in its conversation, where its messages are read. */
function useOpenInConversation(embed: EmbedRef) {
  const navigate = useNavigate()
  return async () => {
    if (embed.threadId)
      await navigate({
        to: '/c/$threadId',
        params: { threadId: embed.threadId },
      })
    useArtifactView.getState().open(embed.id)
  }
}

function ArtifactBlock({ embed, fill }: { embed: EmbedRef; fill?: boolean }) {
  const open = useOpenInConversation(embed)
  if (embed.documentId)
    return (
      <SavedArtifactBlock
        documentId={embed.documentId}
        embed={embed}
        fill={fill}
        open={embed.threadId ? open : undefined}
      />
    )
  return (
    <button
      {...controls}
      type="button"
      className={cn(CARD, fill && 'h-full')}
      onClick={() => void open()}
    >
      <Icon.Artifact className="size-4 shrink-0 text-ink-muted" />
      <Details title={embed.title ?? 'Artifact'} detail="App or artifact" />
      <Icon.ChevronRight
        aria-hidden
        className="size-3.5 shrink-0 text-ink-muted"
      />
    </button>
  )
}

/**
 * A saved artifact worked in the page: its document's head through the
 * renderer its form names, as Notes and the conversation run it. Until it is
 * read, or when it cannot be, the block keeps its title and why.
 */
function SavedArtifactBlock({
  documentId,
  embed,
  fill,
  open,
}: {
  documentId: string
  embed: EmbedRef
  fill?: boolean
  open?: () => Promise<void>
}) {
  const { artifact, error } = useDocumentArtifact(documentId)
  const title = artifact?.title ?? embed.title ?? 'Artifact'
  const fills = artifact ? fillsPanel(artifact, 'interactive') : false
  return (
    <div
      {...controls}
      data-saved-artifact={documentId}
      data-revision={artifact?.revision}
      className={cn(
        'theorem-block-media flex w-full min-w-0 flex-col overflow-hidden rounded-lg border border-separator',
        fill && 'h-full',
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5 px-3 py-2 text-sm">
        <Icon.Artifact className="size-4 shrink-0 text-ink-muted" />
        <Details
          title={title}
          detail={
            artifact
              ? `${kindLabel(artifact)} · revision ${artifact.revision}`
              : (error ?? 'Opening…')
          }
        />
        {open && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Open ${title} in its conversation`}
            onClick={() => void open()}
          >
            <Icon.ChevronRight aria-hidden className="size-3.5" />
          </Button>
        )}
      </div>
      {artifact && (
        <div
          className={cn(
            'min-h-0 border-t border-separator',
            fills ? 'flex flex-col' : 'overflow-y-auto',
            fills && (fill ? 'flex-1' : 'h-112'),
          )}
        >
          <ArtifactView artifact={artifact} distance="interactive" latest />
        </div>
      )}
    </div>
  )
}

function SpaceBlock({ embed, fill }: { embed: EmbedRef; fill?: boolean }) {
  const navigate = useNavigate()
  const title = embed.title ?? 'Canvas'
  return (
    <button
      {...controls}
      type="button"
      aria-label={`Open ${title}`}
      className={cn(
        'theorem-block-card flex w-full flex-col gap-1.5 text-start text-sm',
        fill ? 'h-full' : 'h-56',
      )}
      onClick={async () => {
        useCanvasView.getState().enter({ spaceId: embed.id, title })
        await navigate({ to: '/spaces' })
      }}
    >
      <span className="flex w-full items-center gap-1.5 text-xs text-ink-muted">
        <Icon.Canvas className="size-3.5 shrink-0" />
        <span className="truncate">{title}</span>
      </span>
      <SpacePreview
        spaceId={embed.id}
        title={title}
        className="min-h-0 w-full flex-1"
      />
    </button>
  )
}

/**
 * One thing a note holds. `fill` lets it take a canvas node's whole body, and
 * `preview` shows a file as a still when it is too small on screen to use.
 */
export function EmbedBlock({
  embed,
  fill,
  preview,
}: {
  embed: EmbedRef
  fill?: boolean
  preview?: boolean
}): ReactNode {
  switch (embed.kind) {
    case 'file':
      return <FileBlock embed={embed} fill={fill} preview={preview} />
    case 'link':
      return <LinkBlock embed={embed} fill={fill} />
    case 'thread':
      return <ThreadBlock embed={embed} fill={fill} />
    case 'artifact':
      return <ArtifactBlock embed={embed} fill={fill} />
    case 'mixed_artifact':
      return (
        <div
          {...controls}
          data-mixed-artifact-embed={embed.id}
          className={cn(
            'theorem-block-media w-full min-w-0 overflow-auto rounded-lg border border-separator bg-raised p-3',
            fill && 'h-full',
          )}
        >
          <LiveMixedArtifact
            artifactId={embed.id}
            title={embed.title}
            threadId={embed.threadId}
          />
        </div>
      )
    case 'space':
      return <SpaceBlock embed={embed} fill={fill} />
    default: {
      // A kind nothing here draws keeps its reference, readable.
      const card = (
        <div className={cn(CARD, fill && 'h-full')} data-missing-renderer="">
          <Icon.Link className="size-4 shrink-0 text-ink-muted" />
          <Details title={embed.title ?? embed.id} detail={embed.kind} />
        </div>
      )
      const Live =
        embed.kind === 'collection'
          ? CollectionBlock
          : embed.kind === 'query'
            ? QueryBlock
            : undefined
      return Live && !preview ? (
        <Suspense fallback={card}>
          <Live embed={embed} />
        </Suspense>
      ) : (
        card
      )
    }
  }
}

/** A data fence's rows. */
export function DataTable({ csv }: { csv: string }) {
  const { names, rows } = parseDelimited(csv)
  return (
    <div className="theorem-data-table not-prose overflow-x-auto">
      <table>
        <thead>
          <tr>
            {names.map((name, column) => (
              <th key={column}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, line) => (
            <tr key={line}>
              {names.map((_, column) => (
                <td key={column}>{row[column]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** A note's image, which may be a Theorem upload the platform cannot read by itself. */
export function NoteImage({
  src,
  alt,
  className,
}: {
  src: string | undefined
  alt: string | undefined
  className?: string
}) {
  const { url, error } = useImageUrl(src)
  if (error)
    return (
      <span className="text-xs text-ink-muted">This image is unavailable.</span>
    )
  return url ? (
    <img src={url} alt={alt ?? ''} draggable={false} className={className} />
  ) : null
}
