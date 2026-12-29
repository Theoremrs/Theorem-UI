// SOURCING: @xyflow/react custom node, NoteEditor (the note's page in Editor.js), NoteExcerpt (react-markdown), the kinds' blocks, MermaidDiagram
//
// A card is a note, and what the note holds decides what the card looks like:
// a file, a link or a diagram alone is that thing, and anything else is text.
// One card at a time has an editor, so a canvas of many stays light.
import { useStore } from '@xyflow/react'
import type { Node, NodeProps } from '@xyflow/react'
import { useMemo, useState } from 'react'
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
import { NoteEditor } from '@/components/notes/note-editor'
import { NoteExcerpt } from '@/components/notes/note-excerpt'
import { NoteStatus } from '@/components/notes/note-panel'
import { useNoteView } from '@/components/notes/note-view'
import { noteShape } from '@/lib/theorem/note-kinds'
import { sliceMarkdown } from '@/lib/theorem/notes-index/blocks'
import { useNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { imageSource } from '@/lib/theorem/uploads'
import { cn } from '@/lib/utils'
import { useCanvasView } from './canvas-view'
import { excerptOf } from './slice-markdown'
import { NODE_BOX, NodeChrome } from './node-chrome'
import { EDIT_ZOOM } from './zoom'

/** The note a card shows: `documentId`, or `documentId#Heading`, `documentId#Heading^headingId`, and `documentId#^id` for part of it. */
export type NoteNodeData = {
  documentId: string
  spaceId: string
  onBindTarget?: (nextRef: string) => void
}
export type NoteNode = Node<NoteNodeData, 'note'>

/** A card of one heading's section or one block: the note's own text, drawn at rest from what it holds. */
function SliceExcerpt({
  note,
  documentId,
  slice,
}: {
  note: Note
  documentId: string
  slice: NonNullable<ReturnType<typeof cardTarget>['slice']>
}) {
  const excerpt = useMemo(() => excerptOf(note, slice), [note, slice])
  // Only a note whose Markdown does not line up with its page asks the server (one read per revision).
  const blocks = useSliceBlocks(excerpt.kind === 'unplaced' ? documentId : '', slice)
  if (excerpt.kind === 'issue') return <Message>{excerpt.message}</Message>
  if (excerpt.kind === 'ok') return <NoteExcerpt live markdown={excerpt.markdown} className="p-3" />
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
  const editAt = useCanvasView((s) => (s.editing === id ? s.editAt : undefined))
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
            autoFocus={editAt ?? true}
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
    // A diagram with nothing in it is asked for, not drawn as an error.
    if (held.type === 'diagram' && held.code.trim() === '')
      return <Message>An empty diagram. Double-click to draw it.</Message>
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
