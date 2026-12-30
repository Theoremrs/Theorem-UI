// SOURCING: @dnd-kit/core and @dnd-kit/sortable (the list's drag to move a section, with its keyboard sensor), the page editors registry for the focused note's page (page/page-editors), its headings and section move (page/page-headings), and the tools registry (notes-tools) for the pane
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
import { CSS } from '@dnd-kit/utilities'
import { focusBlock } from '../commands/anchors'
import { headingAt } from '../commands/references'
import { registerNotesTool } from '../notes-tools'
import type { NotesTool, ToolSubject } from '../notes-tools'
import { usePageEditor } from '../page/page-editors'
import type { PageEditor } from '../page/page-editors'
import { headingsOf, moveSection } from '../page/page-headings'
import type { Heading } from '../page/page-headings'
import { APP_KIND } from '@/lib/theorem/notes'
import { Button } from '@/components/ui/button'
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
  } = useSortable({ id: heading.id })
  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition: transition,
        paddingInlineStart: `calc(${heading.level - 1} * var(--cdf-group))`,
      }}
      className={cn(isDragging && 'relative z-10 opacity-70')}
    >
      <Button
        variant="ghost"
        type="button"
        onClick={onJump}
        aria-current={current ? 'location' : undefined}
        {...attributes}
        {...listeners}
        className={cn(
          'h-auto min-h-(--appearance-navigation-min) w-full justify-start rounded-md px-2 py-1 text-start text-sm wrap-anywhere whitespace-normal hover:bg-hover',
          current && 'bg-muted font-medium',
        )}
      >
        {heading.text || 'Untitled'}
      </Button>
    </li>
  )
}

/** Moves the section of the heading `from` to where the heading `over` is, as one change. */
export const dragSection = (editor: PageEditor, from: string, over: string) =>
  editor.edit('move section', (session) => {
    moveSection(session, from, over)
  })

/** The focused note's headings as a tree: click to jump, drag to move a heading with its section. */
export function OutlineTool({ subject }: { subject: ToolSubject }) {
  const editor = usePageEditor(subject.paneId)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )
  if (!editor) return null
  const headings = headingsOf(editor.page())
  if (!headings.length) {
    return (
      <p className="p-4 text-sm text-ink-muted">
        Add headings to this note to see them here.
      </p>
    )
  }
  const current = headingAt(editor)?.id

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && over.id !== active.id)
      dragSection(editor, String(active.id), String(over.id))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
    >
      <SortableContext
        items={headings.map((h) => h.id)}
        strategy={verticalListSortingStrategy}
      >
        <ul aria-label="Outline" className="flex flex-col gap-0.5 p-2">
          {headings.map((heading) => (
            <Row
              key={heading.id}
              heading={heading}
              current={heading.id === current}
              onJump={() => focusBlock(editor, heading.id)}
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
