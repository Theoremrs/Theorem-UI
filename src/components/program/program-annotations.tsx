// SOURCING: @xyflow/react custom nodes, NodeResizer and parentId subflows (the
// grouping xyflow documents), with coss ui controls, and the notes' own page
// editor and reader (NoteEditor, NoteExcerpt over the shared note cache), so a
// note here is a note like any other: a page document the layout points at, as
// the workspace canvas places one (canvas.tsx placeNote). Notes and groups live
// in the layout, so they never reach validation or a program's content id.
import { useQueryClient } from '@tanstack/react-query'
import { NodeResizer, useReactFlow } from '@xyflow/react'
import { memo, useRef, useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import { NoteMenuItems } from '@/components/canvas/note-kind-bar'
import type { BarAction } from '@/components/canvas/note-kind-bar'
import { Input } from '@/components/coss/input'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from '@/components/coss/tooltip'
import { Icon } from '@/components/icons'
import { useBlockPickers } from '@/components/notes/kinds/pickers'
import { NoteEditor } from '@/components/notes/note-editor'
import { NoteExcerpt } from '@/components/notes/note-excerpt'
import { Button } from '@/components/ui/button'
import type { CanvasNote } from '@/lib/program/api'
import type { GroupFlowNode, NoteFlowNode } from '@/lib/program/flow'
import { useProgramDoc } from '@/lib/program/store'
import { describeError } from '@/lib/theorem/client'
import { starterFor } from '@/lib/theorem/note-kinds'
import { createNote, importNote, primeNote, useNote } from '@/lib/theorem/notes'
import { cn } from '@/lib/utils'

type Box = Pick<CanvasNote, 'x' | 'y' | 'width' | 'height'>

/** A new page note holding `markdown` (an empty page for none), primed in the note cache. */
async function newNote(
  queryClient: ReturnType<typeof useQueryClient>,
  markdown: string,
) {
  const note = await (markdown === '' ? createNote() : importNote(markdown))
  primeNote(queryClient, note)
  return note
}

/**
 * Puts a new page note on the program's canvas. The note is written first, so
 * the layout only ever points at a document that exists; `error` is why the
 * last one could not be made, and `onError` hears of it when the caller has
 * gone by the time it is known (a palette that closed).
 */
export function usePlaceNote(onError?: (error: unknown) => void) {
  const addNote = useProgramDoc((doc) => doc.addNote)
  const queryClient = useQueryClient()
  const [error, setError] = useState<unknown>()
  const place = async (markdown: string, box: Box) => {
    setError(undefined)
    try {
      const note = await newNote(queryClient, markdown)
      addNote({ ...box, documentId: note.documentId })
      return true
    } catch (caught) {
      setError(caught)
      onError?.(caught)
      return false
    }
  }
  return { place, error }
}

/** Room for a block, which an empty note's small card doesn't give it. */
const HOLDING = { width: 400, height: 320 }

/** Starts a note holding something, at the free spot the header finds. */
export function AddNoteMenu({
  spot,
}: {
  spot: (size: typeof HOLDING) => { x: number; y: number }
}) {
  const placer = usePlaceNote()
  const flow = useReactFlow()
  const place = async (markdown: string) => {
    const at = spot(HOLDING)
    if (!(await placer.place(markdown, { ...at, ...HOLDING }))) return
    // The free spot can be past the fold, and a note added out of sight looks lost.
    void flow.setCenter(at.x + HOLDING.width / 2, at.y + HOLDING.height / 2, {
      zoom: flow.getZoom(),
      duration: 240,
    })
  }
  const pickers = useBlockPickers({
    onPicked: (picked) => place(picked.markdown),
  })
  const act = (action: BarAction) => {
    if (action.type === 'kind') void place(starterFor(action.kind))
    if (action.type === 'request') pickers.request(action.request)
  }
  return (
    <>
      <Menu>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label="Add a note holding…"
                  />
                }
              />
            }
          >
            <Icon.ChevronDown className="size-3.5" />
          </TooltipTrigger>
          <TooltipPopup>Add a note holding…</TooltipPopup>
        </Tooltip>
        <MenuPopup align="end">
          <NoteMenuItems onAction={act} />
          <MenuSeparator />
          <MenuItem onClick={() => pickers.request('media')}>
            <Icon.Image />
            Image, audio, video or PDF…
          </MenuItem>
          <MenuItem onClick={() => pickers.request('link')}>
            <Icon.Web />
            Link…
          </MenuItem>
        </MenuPopup>
      </Menu>
      {pickers.element}
      {pickers.uploading && (
        <span className="ms-2 self-center text-xs text-ink-muted">
          Uploading {pickers.uploading}…
        </span>
      )}
      {pickers.error && (
        <span className="ms-2 self-center text-xs text-error-ink">
          {pickers.error}
        </span>
      )}
      {placer.error != null && (
        <span role="alert" className="ms-2 self-center text-xs text-error-ink">
          {describeError(placer.error)}
        </span>
      )}
    </>
  )
}

function classifyBlockCard(markdown: string): {
  tag: string
  tone: string
} {
  if (/```theorem-embed[\s\S]*?"kind"\s*:\s*"collection"/i.test(markdown)) {
    return { tag: 'OBJECT', tone: 'text-amber-400 bg-amber-500/12' }
  }
  if (/```theorem-embed[\s\S]*?"kind"\s*:\s*"(artifact|app)"/i.test(markdown)) {
    return { tag: 'ARTIFACT', tone: 'text-sky-400 bg-sky-500/12' }
  }
  if (/```theorem-embed[\s\S]*?"kind"\s*:\s*"thread"/i.test(markdown)) {
    return { tag: 'THREAD', tone: 'text-violet-400 bg-violet-500/12' }
  }
  if (
    /```theorem-embed[\s\S]*?"kind"\s*:\s*"(image|video|audio|pdf)"/i.test(markdown) ||
    /!\[[^\]]*\]\([^)]+\)/.test(markdown)
  ) {
    return { tag: 'MEDIA', tone: 'text-rose-400 bg-rose-500/12' }
  }
  if (/```theorem-embed[\s\S]*?"kind"\s*:\s*"link"/i.test(markdown)) {
    return { tag: 'LINK', tone: 'text-ink-muted bg-artifact' }
  }
  return { tag: 'DOC', tone: 'text-ink-muted bg-artifact' }
}

export const NoteNodeView = memo(function NoteNodeView({
  data,
  selected,
}: NodeProps<NoteFlowNode>) {
  const patchNote = useProgramDoc((doc) => doc.patchNote)
  const removeNote = useProgramDoc((doc) => doc.removeNote)
  const queryClient = useQueryClient()
  const { documentId, text = '' } = data.note
  const note = useNote(documentId ?? '', documentId !== undefined)
  const [typing, setTyping] = useState(false)
  const [problem, setProblem] = useState<string>()
  // A second double-click while the page is being made must not make another.
  const converting = useRef(false)
  if (typing && !selected) setTyping(false)
  const markdown = documentId === undefined ? text : note.data?.markdown
  // An empty note has nothing to read, so selecting it is enough to write in it.
  const writing =
    note.data !== undefined &&
    (typing || (selected && note.data.markdown.trim() === ''))
  const badge = classifyBlockCard(markdown ?? '')

  // A note kept as text in the layout (before notes here were pages) becomes a
  // page the first time it is written in; until then it is read as it was.
  const startWriting = async () => {
    if (documentId !== undefined) return setTyping(true)
    if (converting.current) return
    converting.current = true
    setProblem(undefined)
    try {
      const made = await newNote(queryClient, text)
      patchNote(data.note.id, { documentId: made.documentId, text: undefined })
      setTyping(true)
    } catch (error) {
      setProblem(describeError(error))
    } finally {
      converting.current = false
    }
  }

  return (
    <div
      data-slot="canvas-block-card"
      data-block-pillar={badge.tag}
      className={cn(
        'flex size-full flex-col overflow-hidden rounded-xl border border-separator bg-raised/95 text-ink shadow-xs transition-colors',
        selected && 'border-focus ring-2 ring-focus/60',
      )}
      onDoubleClick={() => void startWriting()}
    >
      <NodeResizer isVisible={selected} minWidth={180} minHeight={84} />
      <header className="flex h-7 shrink-0 items-center justify-between gap-2 border-b border-separator/70 bg-artifact/60 px-2.5">
        <span
          className={cn(
            'rounded px-1.5 py-0.5 font-sans text-[10px] font-medium tracking-wide',
            badge.tone,
          )}
        >
          {badge.tag}
        </span>
        {selected && (
          <div className="nodrag flex items-center gap-0.5">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={writing ? 'Done editing card' : 'Edit card'}
              title={writing ? 'Done editing' : 'Edit card'}
              className="size-5 text-ink-muted hover:text-ink"
              onClick={() => (writing ? setTyping(false) : void startWriting())}
            >
              <Icon.Edit className="size-3" />
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="Remove card from canvas"
              title="Remove card"
              className="size-5 text-ink-muted hover:text-destructive"
              onClick={() => removeNote(data.note.id)}
            >
              <Icon.Close className="size-3" />
            </Button>
          </div>
        )}
      </header>
      <div className="min-h-0 flex-1">
        {writing ? (
          // These classes hand pointer, wheel, pan and key gestures to the editor.
          <div
            className="nodrag nowheel nopan nokey size-full cursor-text overflow-y-auto"
            onKeyDown={(event) => {
              // A menu open in the editor takes its own Escape first.
              if (event.key === 'Escape' && !event.defaultPrevented)
                setTyping(false)
            }}
          >
            <NoteEditor
              note={note.data}
              autoFocus
              className="theorem-note-card"
            />
          </div>
        ) : documentId !== undefined && note.isPending ? (
          <p className="p-3 text-xs text-ink-faint">Loading…</p>
        ) : documentId !== undefined && note.isError ? (
          <p className="p-3 text-xs text-ink-muted">This note is unavailable.</p>
        ) : markdown ? (
          <div
            className={cn(
              'size-full',
              selected ? 'nowheel overflow-y-auto' : 'pointer-events-none',
            )}
          >
            <NoteExcerpt live markdown={markdown} className="p-3" />
          </div>
        ) : (
          <p className="p-3 text-xs text-ink-faint">Double-click to write…</p>
        )}
        {problem && (
          <p role="alert" className="px-3 pb-3 text-xs text-error-ink">
            {problem}
          </p>
        )}
      </div>
    </div>
  )
})

export const GroupNodeView = memo(function GroupNodeView({
  data,
  selected,
}: NodeProps<GroupFlowNode>) {
  const patchGroup = useProgramDoc((doc) => doc.patchGroup)
  const ungroup = useProgramDoc((doc) => doc.ungroup)
  return (
    <div className="size-full rounded-xl border border-separator bg-ink/5">
      <NodeResizer isVisible={selected} minWidth={200} minHeight={120} />
      <header className="flex h-10 items-center gap-1 px-3">
        <Input
          unstyled
          aria-label="Group label"
          className="nodrag min-w-0 flex-1 [&_input]:text-sm [&_input]:font-medium"
          value={data.group.label}
          onChange={(event) =>
            patchGroup(data.group.id, { label: event.target.value })
          }
        />
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Ungroup"
          title="Ungroup"
          className="nodrag"
          onClick={() => ungroup(data.group.id)}
        >
          <Icon.Close className="size-3.5" />
        </Button>
      </header>
    </div>
  )
})
