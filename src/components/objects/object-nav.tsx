// SOURCING: after the owner's Capacities sidebar (Pinned, Object Types as flat rows whose coloured glyph carries the type, counts, a + on the hovered type, rows dragged to reorder and into or out of Pinned) and Craft web's All Docs navigation (Mobbin f707841e-dcd8-4c1d-82cb-e69a6d232e48); the Notes panel's own row and section heading grammar (notes-panel.tsx), with the fold kept per device in zustand persist like the panel's other choices; @dnd-kit/core and @dnd-kit/sortable for the drag (pointer and keyboard sensors, announcements, a sortable list per section), as notes-panel and the rail use them; classes from the schema register (register.ts), pin/hide/order from prefs.ts, collections from collections.ts, a new object through object-actions useNewObject, the pane opened through the workspace store
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type {
  Announcements,
  CollisionDetection,
  DragEndEvent,
  DragOverEvent,
  DragStartEvent,
  Over,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { Icon } from '@/components/icons'
import {
  paneId,
  useNotesWorkspace,
} from '@/components/notes/notes-workspace-state'
import type { PaneSpec } from '@/components/notes/notes-workspace-state'
import { describeError } from '@/lib/theorem/client'
import type { ObjectClass } from '@/lib/objects/classes'
import { useCollections } from '@/lib/objects/collections'
import {
  orderedClasses,
  pinnedClasses,
  useClassPrefs,
} from '@/lib/objects/prefs'
import { useClassRegistry } from '@/lib/objects/register'
import { cn } from '@/lib/utils'
import { ToneMark } from './class-icon'
import { openPane, useNewObject } from './object-actions'

/**
 * A row of the Notes navigation, to the Paper reference (artboard 01): 28px,
 * Manrope 13 beside a tinted tone mark, the open one on a step of the ground.
 * The notes list below wears the same.
 */
export const navRow =
  'notes-nav-row group relative flex min-h-(--appearance-navigation-min) w-full items-center gap-2 rounded-(--appearance-radius-control) px-2 text-start font-(family-name:--font-notes-display) text-[13px] leading-4 font-medium text-(--notes-body) transition-colors duration-100 outline-hidden hover:bg-(--notes-nav-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus data-active:bg-(--notes-nav-active) data-active:font-semibold'
/** A section's label: Manrope 12 at 650, quiet. */
export const navHeading =
  'font-(family-name:--font-notes-display) text-xs leading-4 font-[650] text-(--notes-muted)'
const useFolds = create<{ folded: string[]; toggle: (id: string) => void }>()(
  persist(
    (set) => ({
      folded: [],
      toggle: (id) =>
        set((s) => ({
          folded: s.folded.includes(id)
            ? s.folded.filter((x) => x !== id)
            : [...s.folded, id],
        })),
    }),
    { name: 'theorem-ui:notes-object-nav' },
  ),
)

function Section({
  id,
  name,
  action,
  children,
  sectionRef,
  over = false,
}: {
  id: string
  name: string
  action?: ReactNode
  children: ReactNode
  /** Where a dragged row may be dropped into this section. */
  sectionRef?: Ref<HTMLElement>
  /** A dragged row would land here. */
  over?: boolean
}) {
  const { folded, toggle } = useFolds()
  const open = !folded.includes(id)
  return (
    <section
      ref={sectionRef}
      aria-label={name}
      data-over={over || undefined}
      className="rounded-md pt-4 transition-colors duration-100 first:pt-0 data-over:bg-(--notes-nav-hover)"
    >
      <h3 className="group/heading flex h-6 items-center px-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => toggle(id)}
          className={`group/section flex min-w-0 flex-1 items-center gap-1 rounded-sm text-start ${navHeading} outline-hidden focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus`}
        >
          <span className="min-w-0 truncate">{name}</span>
          <ChevronRight
            aria-hidden="true"
            className={cn(
              'size-3.5 shrink-0 text-ink-faint transition-[rotate,opacity] duration-150',
              open
                ? 'rotate-90 opacity-0 group-hover/section:opacity-100 group-focus-visible/section:opacity-100'
                : 'opacity-100',
            )}
          />
        </button>
        {action}
      </h3>
      {open && <div className="flex flex-col gap-0.5">{children}</div>}
    </section>
  )
}

const HeadingAdd = ({
  label,
  onClick,
}: {
  label: string
  onClick: () => void
}) => (
  <button
    type="button"
    aria-label={label}
    onClick={onClick}
    className="flex size-6 items-center justify-center rounded-md text-ink-faint opacity-0 outline-hidden group-hover/heading:opacity-100 hover:bg-hover hover:text-ink focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-focus"
  >
    <Icon.Add className="size-3.5" />
  </button>
)

function PaneRow({
  spec,
  icon,
  label,
  count,
  active,
  addable = false,
  ...rest
}: {
  spec: PaneSpec
  icon: ReactNode
  label: string
  count?: number
  active: string | undefined
  /** A + takes the count's place while the row is hovered. */
  addable?: boolean
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'onClick'>) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(navRow, addable && 'pe-8')}
      data-active={active === paneId(spec) || undefined}
      aria-current={active === paneId(spec) ? 'page' : undefined}
      onClick={(event) => openPane(spec, event.metaKey || event.ctrlKey)}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && (
        <span
          className={cn(
            'text-[11px] font-normal text-(--notes-quiet) tabular-nums',
            addable &&
              'absolute end-2 group-focus-within/row:invisible group-hover/row:invisible',
          )}
        >
          {count}
        </span>
      )}
    </button>
  )
}

type Zone = 'pinned' | 'types'
const ZONE = 'zone:'
const zoneOf = (over: Over | null): Zone | undefined => {
  const data = over?.data.current as
    { zone?: Zone; sortable?: { containerId: Zone } } | undefined
  return data?.zone ?? data?.sortable?.containerId
}

/** A row under the pointer wins over the section around it. */
const collide: CollisionDetection = (args) => {
  const hits = pointerWithin(args)
  const rows = hits.filter((hit) => !String(hit.id).startsWith(ZONE))
  if (rows.length) return rows
  return hits.length ? hits : closestCenter(args)
}

/**
 * The visible order put back into the full one: the hidden and pinned
 * types keep their places, the shown ones take the order they were dropped in.
 */
function merged(all: readonly string[], shown: readonly string[]) {
  const set = new Set(shown)
  let next = 0
  return all.map((id) => (set.has(id) ? shown[next++]! : id))
}

/**
 * A type's row: it opens the type's library, drags to another place or
 * section, and on hover offers + to make a new object of the type.
 */
function ClassRow({
  cls,
  zone,
  count,
  active,
}: {
  cls: ObjectClass
  zone: Zone
  count?: number
  active: string | undefined
}) {
  const {
    setNodeRef,
    transform,
    transition,
    isDragging,
    attributes,
    listeners,
  } = useSortable({ id: cls.id, data: { zone } })
  // A system type's objects are the register's own; nothing makes one here.
  const add = useNewObject(cls.system ? undefined : cls)
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn('group/row relative', isDragging && 'opacity-40')}
    >
      <PaneRow
        spec={{ kind: 'library', key: `class:${cls.id}` }}
        icon={<ToneMark cls={cls} />}
        label={cls.plural}
        count={count}
        active={active}
        addable={!cls.system}
        {...attributes}
        {...listeners}
      />
      {!cls.system && (
        <button
          type="button"
          aria-label={`New ${cls.label.toLowerCase()}`}
          disabled={add.isPending}
          onClick={() => add.make()}
          className="absolute end-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-(--notes-muted) opacity-0 outline-hidden group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:bg-(--notes-nav-active) hover:text-(--notes-ink) focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
        >
          <Icon.Add className="size-3.5" />
        </button>
      )}
      {add.error != null && (
        <p
          role="alert"
          className="px-2 py-1 text-xs wrap-anywhere text-error-ink"
        >
          {describeError(add.error)}
        </p>
      )}
    </div>
  )
}

/** A section a type row can be dragged into. */
function useZone(zone: Zone) {
  return useDroppable({ id: ZONE + zone, data: { zone } })
}

/**
 * The object model in the Notes navigator: everything, the graph, what the
 * person pinned, every class the register declares, and their collections.
 * Folders and notes follow it, as they were.
 */
export function ObjectNav() {
  const { registry, model } = useClassRegistry()
  const prefs = useClassPrefs()
  const collections = useCollections(registry)
  const active = useNotesWorkspace((s) => s.active)
  const [naming, setNaming] = useState(false)
  const [dragging, setDragging] = useState<string>()
  const [overZone, setOverZone] = useState<Zone>()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    // Space picks a row up and puts it down, the arrows move it, Escape puts
    // it back. Enter keeps opening the row.
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
    }),
  )
  const pinnedZone = useZone('pinned')
  const typesZone = useZone('types')

  // The register counts a class's records. Documents keeps no count by
  // kind, so a document class shows none rather than reading every page.
  const countOf = (cls: ObjectClass) =>
    cls.native ? undefined : cls.type.record_count
  const pinned = pinnedClasses(registry, prefs.pinned)
  const pinnedIds = pinned.map((cls) => cls.id)
  // A pinned type is listed once, in Pinned.
  const all = orderedClasses(registry, prefs.order)
  const classes = all.filter(
    (cls) => !prefs.hidden.includes(cls.id) && !pinnedIds.includes(cls.id),
  )
  const typeIds = classes.map((cls) => cls.id)
  const nameOf = (id: string | number) =>
    registry.byId.get(String(id))?.plural ?? String(id)

  const onDragStart = ({ active: picked }: DragStartEvent) =>
    setDragging(String(picked.id))
  const onDragOver = ({ over }: DragOverEvent) => setOverZone(zoneOf(over))
  const onDragEnd = ({ active: picked, over }: DragEndEvent) => {
    setDragging(undefined)
    setOverZone(undefined)
    const to = zoneOf(over)
    if (!over || !to) return
    const id = String(picked.id)
    const from: Zone = pinnedIds.includes(id) ? 'pinned' : 'types'
    const target = String(over.id)
    const setTypes = (shown: string[]) =>
      prefs.setOrder(
        merged(
          all.map((cls) => cls.id),
          shown,
        ),
      )
    if (from === to) {
      const list = from === 'pinned' ? pinnedIds : typeIds
      const at = list.indexOf(id)
      const place = list.indexOf(target)
      if (place < 0 || place === at) return
      const next = arrayMove(list, at, place)
      if (from === 'pinned') prefs.setPinned(next)
      else setTypes(next)
      return
    }
    const into = to === 'pinned' ? pinnedIds : typeIds
    const place = into.indexOf(target)
    const at = place < 0 ? into.length : place
    const next = [...into.slice(0, at), id, ...into.slice(at)]
    if (to === 'pinned') prefs.setPinned(next)
    else {
      prefs.setPinned(pinnedIds.filter((x) => x !== id))
      setTypes(next)
    }
  }
  const announcements: Announcements = {
    onDragStart: ({ active: picked }) => `Picked up ${nameOf(picked.id)}.`,
    onDragOver: ({ active: picked, over }) =>
      over
        ? `${nameOf(picked.id)} is over ${String(over.id).startsWith(ZONE) ? (zoneOf(over) === 'pinned' ? 'Pinned' : 'Object types') : nameOf(over.id)}.`
        : `${nameOf(picked.id)} is not over a place it can go.`,
    onDragEnd: ({ active: picked, over }) =>
      over
        ? `${nameOf(picked.id)} was dropped ${zoneOf(over) === 'pinned' ? 'in Pinned' : 'in Object types'}.`
        : `${nameOf(picked.id)} was put back.`,
    onDragCancel: ({ active: picked }) => `${nameOf(picked.id)} was put back.`,
  }
  const held = dragging ? registry.byId.get(dragging) : undefined

  return (
    <div className="flex flex-col gap-0.5 pb-3">
      <PaneRow
        spec={{ kind: 'library', key: 'all' }}
        icon={<ToneMark cls={{ icon: 'shapes', tone: 'neutral' }} />}
        label="All objects"
        active={active}
      />
      <PaneRow
        spec={{ kind: 'graph', key: 'global' }}
        icon={
          <span className="flex size-[17px] items-center justify-center">
            <Icon.Graph
              aria-hidden
              className="size-3.5 text-(--notes-tone-neutral)"
            />
          </span>
        }
        label="Graph"
        active={active}
      />
      {model.error != null && (
        <p role="alert" className="truncate px-2 py-1 text-xs text-error-ink">
          {describeError(model.error)}
        </p>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={collide}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setDragging(undefined)
          setOverZone(undefined)
        }}
        accessibility={{ announcements }}
      >
        {(pinned.length > 0 || collections.favorites || dragging) && (
          <Section
            id="pinned"
            name="Pinned"
            sectionRef={pinnedZone.setNodeRef}
            over={
              !!dragging &&
              overZone === 'pinned' &&
              !pinnedIds.includes(dragging)
            }
          >
            {collections.favorites && (
              <PaneRow
                spec={{
                  kind: 'library',
                  key: `collection:${collections.favorites.id}`,
                }}
                icon={
                  <span className="flex size-[17px] items-center justify-center">
                    <Icon.Star
                      aria-hidden
                      className="size-3.5 text-(--notes-tone-ochre)"
                    />
                  </span>
                }
                label="Favorites"
                count={collections.favorites.members.length}
                active={active}
              />
            )}
            <SortableContext
              id="pinned"
              items={pinnedIds}
              strategy={verticalListSortingStrategy}
            >
              {pinned.map((cls) => (
                <ClassRow
                  key={cls.id}
                  cls={cls}
                  zone="pinned"
                  count={countOf(cls)}
                  active={active}
                />
              ))}
            </SortableContext>
          </Section>
        )}

        <Section
          id="classes"
          name="Object types"
          sectionRef={typesZone.setNodeRef}
          over={
            !!dragging && overZone === 'types' && pinnedIds.includes(dragging)
          }
          action={
            <HeadingAdd
              label="New object type"
              onClick={() => openPane({ kind: 'class', key: 'new' })}
            />
          }
        >
          <SortableContext
            id="types"
            items={typeIds}
            strategy={verticalListSortingStrategy}
          >
            {classes.map((cls) => (
              <ClassRow
                key={cls.id}
                cls={cls}
                zone="types"
                count={countOf(cls)}
                active={active}
              />
            ))}
          </SortableContext>
          <PaneRow
            spec={{ kind: 'classes', key: 'all' }}
            icon={
              <span className="flex size-[17px] items-center justify-center">
                <Icon.Settings
                  aria-hidden
                  className="size-3.5 text-(--notes-tone-neutral)"
                />
              </span>
            }
            label="Manage object types"
            active={active}
          />
        </Section>
        <DragOverlay dropAnimation={null}>
          {held && (
            <div
              className={cn(
                navRow,
                'bg-(--notes-paper) shadow-(--notes-shadow-two)',
              )}
            >
              <ToneMark cls={held} />
              <span className="min-w-0 flex-1 truncate">{held.plural}</span>
            </div>
          )}
        </DragOverlay>
      </DndContext>
      {collections.available && (
        <Section
          id="collections"
          name="Collections"
          action={
            <HeadingAdd
              label="New collection"
              onClick={() => setNaming(true)}
            />
          }
        >
          {collections.curated.map((c) => (
            <PaneRow
              key={c.id}
              spec={{ kind: 'library', key: `collection:${c.id}` }}
              icon={
                registry.collection ? (
                  <ToneMark cls={registry.collection} />
                ) : null
              }
              label={c.name}
              count={c.members.length}
              active={active}
            />
          ))}
          {naming && (
            <input
              // The person asked for a new collection a moment ago.
              autoFocus
              aria-label="Collection name"
              className="mx-2 h-7 rounded-[5px] bg-transparent px-2 font-(family-name:--font-notes-display) text-[13px] outline-2 outline-focus"
              onBlur={(event) => {
                const name = event.currentTarget.value.trim()
                setNaming(false)
                if (name)
                  void collections.create(name).then((made) =>
                    openPane({
                      kind: 'library',
                      key: `collection:${made.id}`,
                    }),
                  )
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Enter') event.currentTarget.blur()
                if (event.key === 'Escape') {
                  event.currentTarget.value = ''
                  event.currentTarget.blur()
                }
              }}
            />
          )}
          {collections.error && (
            <p
              role="alert"
              className="px-2 py-1 text-xs wrap-anywhere text-error-ink"
            >
              {describeError(collections.error)}
            </p>
          )}
        </Section>
      )}
    </div>
  )
}
