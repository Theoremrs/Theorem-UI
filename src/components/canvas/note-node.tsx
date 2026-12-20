// SOURCING: @xyflow/react custom node, NoteEditor (the note's page in Editor.js), NoteExcerpt (react-markdown), the kinds' blocks, MermaidDiagram
//
// A card is a note, and what the note holds decides what the card looks like:
// a file, a link or a diagram alone is that thing, and anything else is text.
// One card at a time has an editor, so a canvas of many stays light.
import {
  checkedFlags,
  loadPage,
  projectPage,
  sectionBlocks,
  subtreeBlocks,
} from '@theorem/automerge-editorjs'
import type { PageDocument, ProjectedBlock } from '@theorem/automerge-editorjs'
import { useStore } from '@xyflow/react'
import type { Node, NodeProps } from '@xyflow/react'
import { useEffect, useMemo, useState } from 'react'
import { MermaidDiagram } from '@/components/assistant-ui/elements/mermaid-diagram'
import {
  OutputFrameHostProvider,
  useOutputFrameHostEnvironment,
} from '@/components/artifacts/output-frame-context'
import { Icon } from '@/components/icons'
import { EmbedBlock, NoteImage } from '@/components/notes/kinds/embed-block'
import {
  cardRef,
  cardTarget,
  cardTitle,
} from '@/components/notes/blocks/card-target'
import { useSliceBlocks } from '@/components/notes/blocks/use-slice'
import { useAnchors } from '@/components/notes/commands/anchors'
import { openEngineDocument } from '@/components/notes/engine/document'
import { NoteEditor } from '@/components/notes/note-editor'
import { NoteExcerpt } from '@/components/notes/note-excerpt'
import { NoteStatus } from '@/components/notes/note-panel'
import { useNoteView } from '@/components/notes/note-view'
import { resolvePageSlice } from '@/components/notes/page/page-headings'
import { noteShape } from '@/lib/theorem/note-kinds'
import { sliceMarkdown } from '@/lib/theorem/notes-index/blocks'
import { isPageNote, useNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { imageSource } from '@/lib/theorem/uploads'
import { cn } from '@/lib/utils'
import { useCanvasView } from './canvas-view'
import { NODE_BOX, NodeChrome } from './node-chrome'
import { EDIT_ZOOM } from './zoom'

/** The note a card shows: `documentId`, or `documentId#Heading`, `documentId#Heading^headingId`, and `documentId#^id` for part of it. */
export type NoteNodeData = {
  documentId: string
  spaceId: string
  onBindTarget?: (nextRef: string) => void
}
export type NoteNode = Node<NoteNodeData, 'note'>

function projectedBlockMarkdown({ view }: ProjectedBlock): string {
  switch (view.kind) {
    case 'heading': {
      const level = Math.max(1, Math.min(6, Number(view.attrs.level) || 1))
      return `${'#'.repeat(level)} ${view.text}`
    }
    case 'list': {
      const ordered = view.attrs.style === 'ordered'
      return view.text
        .split('\n')
        .map((line, i) => (ordered ? `${i + 1}. ${line}` : `- ${line}`))
        .join('\n')
    }
    case 'checklist': {
      const flags = checkedFlags(view)
      return view.text
        .split('\n')
        .map((line, i) => `- [${flags[i] ? 'x' : ' '}] ${line}`)
        .join('\n')
    }
    case 'quote':
      return view.text
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
    case 'callout': {
      const tone = typeof view.attrs.tone === 'string' ? view.attrs.tone : 'note'
      return `> [!${tone}]\n> ${view.text.split('\n').join('\n> ')}`
    }
    case 'toggle':
      return `> [!toggle]- ${view.text}`
    case 'code': {
      const lang =
        typeof view.attrs.language === 'string' ? view.attrs.language : ''
      return `\`\`\`${lang}\n${view.text}\n\`\`\``
    }
    case 'mermaid':
      return `\`\`\`mermaid\n${view.text}\n\`\`\``
    case 'math':
      return `$$\n${view.text}\n$$`
    case 'divider':
      return '---'
    default:
      return view.text
  }
}

function excerptMarkdownFromPage(
  page: PageDocument,
  slice: NonNullable<ReturnType<typeof cardTarget>['slice']>,
): { kind: 'ok'; markdown: string } | { kind: 'issue'; message: string } {
  const resolved = resolvePageSlice(page, slice)
  if (resolved.status === 'ambiguous') {
    return {
      kind: 'issue',
      message: `Multiple headings named "${resolved.heading}" exist in this note. Double-click to choose which section to bind.`,
    }
  }
  if (resolved.status === 'missing') {
    return { kind: 'issue', message: resolved.reason }
  }
  const ids = new Set(
    resolved.spec.kind === 'section'
      ? sectionBlocks(page, resolved.spec.headingBlockId)
      : resolved.spec.kind === 'block'
        ? subtreeBlocks(page, resolved.spec.blockId)
        : resolved.spec.resolve(page),
  )
  const projected = projectPage(page).blocks.filter((b) => ids.has(b.view.id))
  const md = projected.map((b) => projectedBlockMarkdown(b).trimEnd()).join('\n\n')
  return { kind: 'ok', markdown: md ? `${md}\n` : '' }
}

/** A card of one heading's section or one block: the note's own text, drawn at rest. */
function SliceExcerpt({
  note,
  documentId,
  slice,
}: {
  note: Note
  documentId: string
  slice: NonNullable<ReturnType<typeof cardTarget>['slice']>
}) {
  const isPage = isPageNote(note)
  const liveKey = `${documentId}:${String(isPage)}`
  const [liveState, setLiveState] = useState<{
    key: string
    doc: PageDocument
  } | null>(null)
  const liveDoc = liveState?.key === liveKey ? liveState.doc : null

  useEffect(() => {
    if (!isPage) return
    let cancelled = false
    let stopChange: (() => void) | undefined
    let release: (() => Promise<void> | void) | undefined
    void openEngineDocument(documentId)
      .then((opened) => {
        if (cancelled) return
        release = opened.retain()
        setLiveState({ key: liveKey, doc: opened.session.doc })
        stopChange = opened.session.onChange(() => {
          if (!cancelled) {
            setLiveState({ key: liveKey, doc: opened.session.doc })
          }
        })
      })
      .catch(() => {
        // Offline or mock without sync routes falls back to canonical bytes / slice route.
      })
    return () => {
      cancelled = true
      stopChange?.()
      void release?.()
    }
  }, [documentId, isPage, liveKey])

  const pageDoc = useMemo(() => {
    if (liveDoc !== null) return liveDoc
    if (isPage && note.canonical) {
      try {
        return loadPage(note.canonical, 'canvas-excerpt')
      } catch {
        return null
      }
    }
    return null
  }, [isPage, liveDoc, note.canonical])

  const blocks = useSliceBlocks(pageDoc ? '' : documentId, slice)

  if (pageDoc !== null) {
    const out = excerptMarkdownFromPage(pageDoc, slice)
    if (out.kind === 'issue') return <Message>{out.message}</Message>
    return <NoteExcerpt live markdown={out.markdown} className="p-3" />
  }

  return blocks.data ? (
    <NoteExcerpt live markdown={sliceMarkdown(blocks.data)} className="p-3" />
  ) : (
    <Message>Loading…</Message>
  )
}

export function NoteNodeView({ id, data, selected }: NodeProps<NoteNode>) {
  const outputHost = useOutputFrameHostEnvironment()
  const [rebound, setRebound] = useState<{ from: string; to: string } | null>(
    null,
  )
  const boundRef =
    rebound?.from === data.documentId ? rebound.to : data.documentId
  const { documentId, slice } = cardTarget(boundRef)
  const note = useNote(documentId)
  const editing = useCanvasView((s) => s.editing === id)
  const zoomedOut = useStore((s) => s.transform[2] < EDIT_ZOOM)
  const markdown = note.data?.markdown
  const shape = useMemo(
    () => (markdown === undefined ? undefined : noteShape(markdown)),
    [markdown],
  )

  const body = () => {
    if (note.isPending) return <Message>Loading…</Message>
    if (note.isError || !shape)
      return <Message>This note is unavailable.</Message>
    if (editing)
      return (
        // These classes hand pointer, wheel, pan and key gestures to the editor.
        <div
          className={cn(
            NODE_BOX,
            'nodrag nowheel nopan nokey cursor-text overflow-y-auto',
          )}
        >
          <NoteEditor
            note={note.data}
            slice={slice}
            onBindSlice={
              slice
                ? (nextSlice) => {
                    const nextRef = cardRef({ documentId, slice: nextSlice })
                    if (nextRef !== boundRef) {
                      setRebound({ from: data.documentId, to: nextRef })
                      data.onBindTarget?.(nextRef)
                    }
                  }
                : undefined
            }
            autoFocus
            className="theorem-note-card"
          />
        </div>
      )
    if (slice)
      return (
        <div
          className={cn(
            NODE_BOX,
            selected ? 'nowheel overflow-y-auto' : 'pointer-events-none',
          )}
        >
          <SliceExcerpt note={note.data} documentId={documentId} slice={slice} />
        </div>
      )
    const { body: held } = shape
    // Until a card is selected a click selects it and a drag moves it; after
    // that, what it holds takes the pointer, and it moves by its title.
    const live = selected ? 'nodrag nowheel nopan' : 'pointer-events-none'
    if (held.type === 'embed')
      return (
        <div
          className={cn(
            'size-full overflow-hidden rounded-xl shadow-xs',
            live,
            selected && 'outline-2 outline-focus',
          )}
        >
          <EmbedBlock embed={held.embed} fill preview={zoomedOut} />
        </div>
      )
    if (held.type === 'image')
      return (
        <div className={cn(NODE_BOX, 'pointer-events-none')}>
          <NoteImage
            src={imageSource(held.url)}
            alt={held.alt}
            className="size-full object-contain"
          />
        </div>
      )
    if (held.type === 'diagram')
      return (
        <div className={cn(NODE_BOX, 'overflow-auto p-2', live)}>
          <MermaidDiagram code={held.code} className="bg-transparent p-0" />
        </div>
      )
    return (
      <div
        className={cn(
          NODE_BOX,
          selected ? 'nowheel overflow-y-auto' : 'pointer-events-none',
        )}
      >
        <NoteExcerpt live markdown={shape.markdown} className="p-3" />
      </div>
    )
  }

  return (
    <NodeChrome
      id={id}
      selected={selected}
      title={cardTitle(shape?.title, slice)}
      actions={
        <>
          <NoteStatus documentId={documentId} />
          <button
            type="button"
            aria-label="Open note"
            title="Open note"
            onClick={() => {
              const fragment = slice?.block ? `^${slice.block}` : slice?.heading
              if (fragment) useAnchors.getState().request(documentId, fragment)
              useNoteView.getState().open(documentId)
            }}
            className="nodrag rounded-sm p-0.5 text-ink-faint hover:bg-hover hover:text-ink"
          >
            <Icon.Expand className="size-3.5" />
          </button>
        </>
      }
    >
      <OutputFrameHostProvider
        value={{
          ...outputHost,
          canvasPlacement: { spaceId: data.spaceId, placementId: id },
        }}
      >
        {body()}
      </OutputFrameHostProvider>
    </NodeChrome>
  )
}

function Message({ children }: { children: string }) {
  return (
    <div className={NODE_BOX}>
      <p className="p-3 text-xs text-ink-muted">{children}</p>
    </div>
  )
}
