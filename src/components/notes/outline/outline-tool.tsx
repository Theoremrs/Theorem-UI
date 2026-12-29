// SOURCING: @dnd-kit/core and @dnd-kit/sortable (the list's drag to move a section, with its keyboard sensor), the editor views registry for the focused note's ProseMirror document, doc-model's headings and moveSection, and the tools registry (notes-tools) for the pane
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { DragEndEvent } from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { useEffect, useState } from 'react'
import { CSS } from '@dnd-kit/utilities'
import type { EditorView } from '@milkdown/kit/prose/view'
import { focusAt } from '../commands/anchors'
import { dropIndex, headingsOf, moveSection } from '../editor-plugins/doc-model'
import type { Heading } from '../editor-plugins/doc-model'
import { useEditorView } from '../editor-plugins/editor-views'
import { registerNotesTool } from '../notes-tools'
import type { NotesTool, ToolSubject } from '../notes-tools'
import { APP_KIND } from '@/lib/theorem/notes'
import { cn } from '@/lib/utils'

function Row({
  heading,
  current,
  onJump,
}: {
  heading: Heading
  current: boolean
  onJump: () => void
}) {
  const {
    setNodeRef,
    transform,
    transition,
    isDragging,
    attributes,
    listeners,
  } = useSortable({ id: heading.key })
  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition: transition,
        paddingInlineStart: `${(heading.level - 1) * 12}px`,
      }}
      className={cn(isDragging && 'relative z-10 opacity-70')}
    >
      <button
        type="button"
        onClick={onJump}
        aria-current={current ? 'location' : undefined}
        {...attributes}
        {...listeners}
        className={cn(
          'w-full truncate rounded-md px-2 py-1 text-start text-sm outline-hidden hover:bg-muted focus-visible:ring-2 focus-visible:ring-focus',
          current && 'bg-muted font-medium',
        )}
      >
        {heading.text || 'Untitled'}
      </button>
    </li>
  )
}

/** Moves the section of the heading `activeKey` to where `overKey` is, as one change; false when it does not move. */
export function dragSection(
  view: EditorView,
  activeKey: string,
  overKey: string,
) {
  const headings = headingsOf(view.state.doc)
  const from = headings.findIndex((h) => h.key === activeKey)
  const to = headings.findIndex((h) => h.key === overKey)
  if (from < 0 || to < 0 || from === to) return false
  const tr = moveSection(view.state, from, dropIndex(headings, from, to))
  if (tr) view.dispatch(tr)
  return !!tr
}

function NoHeadings() {
  return (
    <p className="p-4 text-sm text-ink-muted">
      Add headings to this note to see them here.
    </p>
  )
}

/** The Automerge editor owns its DOM. Follow only the active pane, including
 * late editor mounts and headings replaced by collaborative edits. */
function PageOutline({ paneId }: { paneId: string }) {
  const [rows, setRows] = useState<
    { element: HTMLElement; text: string; level: number }[]
  >([])
  useEffect(() => {
    let pane: HTMLElement | undefined
    const read = () => {
      const headings =
        pane?.querySelectorAll<HTMLElement>(
          '[data-note-engine] .ce-header[data-level]',
        ) ?? []
      const next = Array.from(headings, (element) => ({
        element,
        text: element.textContent || 'Untitled',
        level: Number(element.dataset.level),
      }))
      setRows((prev) =>
        prev.length === next.length &&
        prev.every(
          (r, i) =>
            r.element === next[i]?.element &&
            r.text === next[i]?.text &&
            r.level === next[i]?.level,
        )
          ? prev
          : next,
      )
    }
    const observer = new MutationObserver(read)
    const attach = () => {
      pane = Array.from(
        document.querySelectorAll<HTMLElement>('[data-note-pane]'),
      ).find((el) => el.dataset.notePane === paneId)
      if (!pane) return
      mounts.disconnect()
      observer.observe(pane, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['data-level'],
      })
      read()
    }
    const mounts = new MutationObserver(attach)
    mounts.observe(document.body, { subtree: true, childList: true })
    attach()
    return () => {
      mounts.disconnect()
      observer.disconnect()
    }
  }, [paneId])
  if (!rows.length) return <NoHeadings />
  const top = Math.min(...rows.map((row) => row.level))
  return (
    <ul aria-label="Outline" className="flex flex-col gap-1 p-3">
      {rows.map(({ element, text, level }, i) => (
        <li
          key={i}
          style={{
            paddingInlineStart: `calc(${level - top} * var(--cdf-group))`,
          }}
        >
          <button
            type="button"
            className="min-h-(--appearance-navigation-min) w-full rounded-md px-2 py-1 text-start text-sm wrap-anywhere hover:bg-hover"
            onClick={() => {
              element.focus({ preventScroll: true })
              element.scrollIntoView({ block: 'center' })
            }}
          >
            {text}
          </button>
        </li>
      ))}
    </ul>
  )
}

/** The focused note's headings as a tree: click to jump, drag to move a heading with its section. */
export function OutlineTool({ subject }: { subject: ToolSubject }) {
  const view = useEditorView(subject.paneId)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )
  if (!view) return <PageOutline key={subject.paneId} paneId={subject.paneId} />
  const headings = headingsOf(view.state.doc)
  if (!headings.length) return <NoHeadings />
  const cursor = view.state.selection.from
  const current = headings.filter((h) => h.pos < cursor).at(-1)?.key

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over) dragSection(view, String(active.id), String(over.id))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
    >
      <SortableContext
        items={headings.map((h) => h.key)}
        strategy={verticalListSortingStrategy}
      >
        <ul aria-label="Outline" className="flex flex-col gap-0.5 p-2">
          {headings.map((heading) => (
            <Row
              key={heading.key}
              heading={heading}
              current={heading.key === current}
              onJump={() => focusAt(view, heading.pos)}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

/** An Outline tab beside a page being written, after Info. */
export const OUTLINE_TOOL: NotesTool = {
  id: 'outline',
  label: 'Outline',
  order: 42,
  applies: (s) =>
    s.kind === 'note' &&
    s.documentKind !== undefined &&
    s.documentKind !== APP_KIND,
  component: ({ subject }) => <OutlineTool subject={subject} />,
}

let installed = false
export function installOutlineTool() {
  if (installed) return
  installed = true
  registerNotesTool(OUTLINE_TOOL)
}
