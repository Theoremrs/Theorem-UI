// SOURCING: components/blocks/query-calendar's FullCalendar month grid (@fullcalendar/daygrid, the same app-token styling), each event a @dnd-kit/core draggable (the library @fullcalendar/interaction is not installed, and dnd-kit is what Notes already drags with); a drop reads the day under the pointer from FullCalendar's own `data-date` on each day cell, so the grid stays FullCalendar's and nothing is laid out twice. NP-QUERY-09
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { DragEndEvent } from '@dnd-kit/core'
import dayGridPlugin from '@fullcalendar/daygrid'
import FullCalendar from '@fullcalendar/react'
import type { EventContentArg, EventInput } from '@fullcalendar/core'
import { useMemo } from 'react'
import type { ObjectEntry } from '@/lib/objects/library'
import { cn } from '@/lib/utils'
import { dayOf, valueOf } from './query'

/** The calendar day under a point on the screen, by FullCalendar's day cells. */
export function dayAtPoint(x: number, y: number): string | undefined {
  const cell = document
    .elementsFromPoint(x, y)
    .find((el) => el.hasAttribute('data-date'))
  return cell?.getAttribute('data-date') ?? undefined
}

function Chip({
  entry,
  title,
  editable,
  onOpen,
}: {
  entry: ObjectEntry
  title: string
  editable: boolean
  onOpen: (entry: ObjectEntry, beside: boolean) => void
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({ id: entry.ref, disabled: !editable })
  return (
    <button
      type="button"
      ref={setNodeRef}
      data-object-ref={entry.ref}
      {...attributes}
      {...listeners}
      onClick={(event) => onOpen(entry, event.metaKey || event.ctrlKey)}
      style={
        transform
          ? { transform: `translate(${transform.x}px, ${transform.y}px)` }
          : undefined
      }
      className={cn(
        'block w-full truncate px-1 text-start text-xs outline-hidden focus-visible:outline-2 focus-visible:outline-focus',
        isDragging && 'relative z-50 cursor-grabbing opacity-80',
      )}
    >
      {title}
    </button>
  )
}

/**
 * Objects on the days their date property names. A date property can be
 * dragged to another day, which sets it; a read-only one (the times of a
 * Page) cannot.
 */
export default function ViewCalendar({
  entries,
  field,
  editable,
  onMove,
  onOpen,
}: {
  entries: readonly ObjectEntry[]
  field: string
  editable: boolean
  /** An object was dropped on a day. */
  onMove: (entry: ObjectEntry, day: string) => void
  onOpen: (entry: ObjectEntry, beside: boolean) => void
}) {
  const byRef = useMemo(
    () => new Map(entries.map((e) => [e.ref, e])),
    [entries],
  )
  const events = useMemo(
    () =>
      entries.flatMap((entry): EventInput[] => {
        const day = dayOf(valueOf(entry, field))
        return day
          ? [{ id: entry.ref, title: entry.title, start: day, allDay: true }]
          : []
      }),
    [entries, field],
  )
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  )
  const drop = ({ active, activatorEvent, delta }: DragEndEvent) => {
    const entry = byRef.get(String(active.id))
    const start = activatorEvent as PointerEvent
    if (!entry || typeof start.clientX !== 'number') return
    const day = dayAtPoint(start.clientX + delta.x, start.clientY + delta.y)
    if (day && day !== dayOf(valueOf(entry, field))) onMove(entry, day)
  }
  const first = events[0]?.start
  return (
    <DndContext sensors={sensors} onDragEnd={drop}>
      <div className="px-2 text-xs [--fc-border-color:var(--color-separator)] [--fc-button-active-bg-color:var(--color-selected)] [--fc-button-active-border-color:var(--color-separator)] [--fc-button-bg-color:var(--color-raised)] [--fc-button-border-color:var(--color-separator)] [--fc-button-hover-bg-color:var(--color-hover)] [--fc-button-hover-border-color:var(--color-separator)] [--fc-button-text-color:var(--color-ink)] [--fc-event-bg-color:var(--color-accent)] [--fc-event-border-color:var(--color-accent)] [--fc-event-text-color:var(--color-accent-foreground)] [--fc-page-bg-color:transparent] [--fc-today-bg-color:var(--color-hover)]">
        <FullCalendar
          plugins={[dayGridPlugin]}
          initialView="dayGridMonth"
          initialDate={typeof first === 'string' ? first : undefined}
          events={events}
          height="auto"
          fixedWeekCount={false}
          headerToolbar={{ start: 'title', center: '', end: 'today prev,next' }}
          eventContent={(arg: EventContentArg) => {
            const entry = byRef.get(arg.event.id)
            return entry ? (
              <Chip
                entry={entry}
                title={arg.event.title}
                editable={editable}
                onOpen={onOpen}
              />
            ) : undefined
          }}
        />
      </div>
    </DndContext>
  )
}
