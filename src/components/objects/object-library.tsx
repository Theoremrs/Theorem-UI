// SOURCING: after Craft web's All Docs (Mobbin f707841e-dcd8-4c1d-82cb-e69a6d232e48: a large title with a round + before it, the gallery, compact and list toggle at the top right, page-thumbnail cards with the title and where the page lives under it) and its list view (174b04f5-d5cc-4d0a-97a1-6bf8417c3407: name with thumbnail and excerpt, then columns); coss Menu for sort and views; field-form's Segmented (coss segmented control) for the layout toggle; NoteExcerpt for a page's thumbnail and FieldDisplay (records/fields) for a record's; the saved views are Theorem's DataViews (lib/objects/views); objects/record-context-menu for a record's right-click, as a page's collection opens it
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  Suspense,
  createContext,
  lazy,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { RefObject, ReactNode } from 'react'
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from '@/components/coss/menu'
import { previewKey } from '@/components/artifacts/app-revision-frame'
import type { TheoremArtifact } from '@/components/artifacts/artifact-model'
import { ArtifactView } from '@/components/artifacts/artifact-renderers'
import { SnapshotFrame } from '@/components/blocks/block-frame'
import { useDocumentArtifact } from '@/components/artifacts/saved-artifact'
import { Icon } from '@/components/icons'
import { NoteExcerpt } from '@/components/notes/note-excerpt'
import { useRemoteView } from '@/components/notes/queries/remote-view'
import { FieldDisplay } from '@/components/records/fields'
import { Segmented } from '@/components/records/field-form'
import { displayHint, isEmptyValue } from '@/components/records/model'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useUpdateRecord } from '@/components/records/queries'
import { useSnapshot } from '@/lib/blocks/snapshots'
import { describeError } from '@/lib/theorem/client'
import { useNote } from '@/lib/theorem/notes'
import type { ObjectType } from '@/components/records/contract'
import type { ObjectClass } from '@/lib/objects/classes'
import { boardField, notesExtension } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import { ORIGIN_SHORT } from '@/lib/objects/library'
import type { Scoped } from '@/lib/objects/scoped'
import {
  rememberLibraryShape,
  rememberedLibraryQuery,
  useRemoveView,
  useSaveView,
  useSavedViews,
} from '@/lib/objects/views'
import type { LibraryQuery, SavedView } from '@/lib/objects/views'
import { cn } from '@/lib/utils'
import { ClassIcon } from './class-icon'
import { ObjectBoard } from './object-board'
import { openPane, useNewObject, useOpenObject } from './object-actions'
import { useRecordContextMenu } from './record-context-menu'
import { useScope } from './use-scope'
import { SelectionBar } from './views/bulk-bar'
import { downloadCsv, viewCsv } from './views/csv'
import { FilterBuilder } from './views/filter-builder'
import { GroupSections, useGroups } from './views/grouping'
import {
  dayOfDate,
  matchesFilter,
  needsEveryPage,
  newObjectValues,
  sortEntries,
  viewFields,
  withDay,
} from './views/query'
import type { ViewField } from './views/query'
import { FORMULA, SelectBox, ViewTable } from './views/view-table'
import { ViewOptions } from './views/view-options'
import { ClassTabs } from './views/view-tabs'
import { NewFromTemplate } from '@/components/notes/templates/template-picker'
import { builtInTaskViews } from '@/lib/theorem/notes-index/tasks'

const ViewCalendar = lazy(() => import('./views/view-calendar'))

/** The properties a view shows on its cards and rows, when it names them. */
const VisibleContext = createContext<readonly string[] | undefined>(undefined)

const SORTS: { value: LibraryQuery['sort']; label: string }[] = [
  { value: 'updated', label: 'Last updated' },
  { value: 'created', label: 'Created' },
  { value: 'title', label: 'Title' },
]

/** The orders Theorem's owners sort by; property and manual order are applied here (views/query). */
type OwnerSort = 'updated' | 'created' | 'title'
const ownerSort = (sort: LibraryQuery['sort']): OwnerSort =>
  sort === 'created' || sort === 'title' ? sort : 'updated'

const compare: Record<OwnerSort, (a: ObjectEntry, b: ObjectEntry) => number> = {
  updated: (a, b) => (b.updated ?? -1) - (a.updated ?? -1),
  created: (a, b) => (b.created ?? -1) - (a.created ?? -1),
  title: (a, b) => a.title.localeCompare(b.title),
}

/** The fields a card or row shows: the class's choice, else its first three (or all, with `every`, for a caller that picks among them). */
export function cardFields(
  cls: ObjectClass,
  every = false,
  visible?: readonly string[],
) {
  // A view's own visible properties win over the class's choice.
  const chosen = visible ?? notesExtension(cls.type).cardFields
  const fields = cls.type.fields.filter(
    (field) => field.key !== cls.type.label_identifier_field && !field.system,
  )
  if (chosen)
    return chosen.flatMap((key) => fields.filter((field) => field.key === key))
  return every ? fields : fields.slice(0, 3)
}

/**
 * A library of objects in a pane: everything, one class, or one collection.
 * The scope is the pane's key; the filter, sort and layout can be saved as
 * a view and opened again from the Views menu.
 */
export function ObjectLibrary({
  scope: initialScope,
  hostRef,
  viewId,
}: {
  scope: string
  /** A saved view to open on, as a Query object's page edits its filters. */
  viewId?: string
  /** The object this library is shown in, which a `$this` filter names. */
  hostRef?: string
}) {
  const views = useSavedViews()
  const save = useSaveView()
  const remove = useRemoveView()
  const [query, setQuery] = useState<LibraryQuery>(() =>
    rememberedLibraryQuery(initialScope),
  )
  // The saved view the page was opened from: what Update and Pin act on.
  const [activeView, setActiveView] = useState<SavedView>()
  const set = (patch: Partial<LibraryQuery>) =>
    setQuery((q) => ({ ...q, ...patch }))
  const apply = (view: SavedView) => {
    setActiveView(view)
    setQuery(view.query)
  }
  useEffect(() => rememberLibraryShape(query), [query])
  // Open on the requested saved view once it loads, and only once per view,
  // so a refetch never overwrites what the person changed since.
  const wanted = views.data?.find((v) => v.id === viewId)
  const [openedView, setOpenedView] = useState<string>()
  if (wanted && openedView !== wanted.id) {
    setOpenedView(wanted.id)
    setActiveView(wanted)
    setQuery(wanted.query)
  }
  const open = useOpenObject()

  // Each scope asks its owner, a page at a time.
  const {
    registry,
    model,
    collections,
    kind,
    cls,
    collection,
    source,
    title,
    mark,
  } = useScope(query.scope, {
    search: query.search,
    sort: ownerSort(query.sort),
  })
  // A board is the class's own optional view; without it the layout falls back.
  const board = cls && !cls.native ? boardField(cls.type) : undefined
  const layout = query.layout === 'board' && !board ? 'gallery' : query.layout
  // A view of one class, by its scope or its type filter, makes that class.
  const only =
    cls ??
    (query.classes.length === 1
      ? registry.byId.get(query.classes[0]!)
      : undefined)
  const make = useNewObject(only ?? registry.native.page)
  const fields = useMemo(() => viewFields(only), [only])
  // NP-QUERY-04..06, 08: what only Theorem can evaluate (links, tags, the
  // host object, computed columns, footer figures) is asked of it.
  const sources = useMemo(
    () => (only ? [{ class: only.type.name_singular }] : undefined),
    [only],
  )
  const remote = useRemoteView(query, { fallback: sources, host: hostRef })
  const today = dayOfDate(new Date())
  const clock = useMemo(
    () => ({ now: new Date(), weekStart: query.weekStart }),
    // The day matters to a relative date, not the millisecond.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [today, query.weekStart],
  )
  const scroller = useRef<HTMLElement>(null)
  const scoped = source.entries
  // A card, row or board card names its object, as in a page's collection.
  const menu = useRecordContextMenu(scoped, 'library')

  const present = useMemo(() => {
    const seen = new Map<string, ObjectClass>()
    for (const entry of scoped) seen.set(entry.cls.id, entry.cls)
    return [...seen.values()]
  }, [scoped])

  // A filter, group, property order, limit or calendar needs every object, not the pages so far.
  const every = needsEveryPage(query)
  const { hasMore, isFetchingMore, loadMore } = source
  useEffect(() => {
    if (every && hasMore && !isFetchingMore) loadMore()
  }, [every, hasMore, isFetchingMore, loadMore])

  const shown = useMemo(() => {
    // Owners search their own objects; a collection's members are already at hand.
    const needle = collection ? query.search.trim().toLowerCase() : ''
    // A class's records arrive in the order Theorem sorted them.
    const ordered = cls && !cls.native
    const found = scoped
      .filter(
        (entry) =>
          !query.classes.length || query.classes.includes(entry.cls.id),
      )
      .filter((entry) => !needle || entry.title.toLowerCase().includes(needle))
      .filter((entry) => matchesFilter(entry, query.filter, fields, clock))
      .filter(remote.keeps)
      .sort(
        ordered || (collection && query.sort === 'updated')
          ? () => 0
          : compare[ownerSort(query.sort)],
      )
    const arranged = sortEntries(found, query, fields)
    return query.limit ? arranged.slice(0, query.limit) : arranged
  }, [scoped, query, collection, cls, fields, clock, remote.keeps])
  const groups = useGroups(shown, query.groupBy, fields, clock)
  // The properties shown on cards and rows: the view's own, else the class's.
  const columns = useMemo<ViewField[]>(
    () => [
      ...(
        query.visible ??
        (only && !only.native ? cardFields(only).map((f) => f.key) : [])
      ).flatMap((key) => fields.find((f) => f.key === key) ?? []),
      // NP-QUERY-08: a computed column is a column like the others.
      ...(query.formulas ?? []).map((f): ViewField => ({
        key: `${FORMULA}${f.name}`,
        label: f.name,
        kind: 'text',
        formula: true,
      })),
    ],
    [query.visible, query.formulas, only, fields],
  )
  const { computed: computedFor } = remote
  const computed = useMemo(() => computedFor(shown), [computedFor, shown])
  const properties = useMemo(() => columns.filter((c) => !c.formula), [columns])
  const order = useMemo(() => shown.map((e) => e.ref), [shown])
  const newIn = (key?: string) =>
    make.make(undefined, newObjectValues(query, fields, clock, key))
  // Theorem's total counts the scope and its search; a filter applied here
  // narrows it further, so the count is the rows shown once all are loaded.
  const narrowed =
    query.classes.length > 0 ||
    (!!collection && !!query.search.trim()) ||
    (query.filter?.items.length ?? 0) > 0 ||
    !!query.limit
  const count = !narrowed
    ? source.total
    : source.hasMore
      ? undefined
      : shown.length

  return (
    <section
      ref={scroller}
      aria-label={title}
      className="flex h-full min-h-0 flex-col overflow-y-auto"
      {...menu}
    >
      <div className="@container mx-auto flex w-full max-w-6xl flex-col gap-5 px-8 pt-8 pb-12">
        <header className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            aria-label={only ? `New ${only.label.toLowerCase()}` : 'New page'}
            disabled={make.isPending || (!only && !registry.native.page)}
            onClick={() => newIn()}
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-separator text-ink-muted outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50"
          >
            <Icon.Add className="size-4" />
          </button>
          {only && !only.native && <NewFromTemplate type={only.type} />}
          {mark && <ClassIcon cls={mark} size="lg" />}
          {/* The title keeps a readable width; in a narrow pane the toolbar wraps below it. */}
          <h1 className="flex min-w-48 flex-1 items-baseline gap-3 font-heading text-3xl font-semibold tracking-tight">
            <span className="truncate">{title}</span>
            {count !== undefined && (
              <span className="font-sans text-sm font-normal tracking-normal text-ink-faint tabular-nums">
                {count}
              </span>
            )}
          </h1>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                openPane({
                  kind: 'graph',
                  key: kind === 'all' ? 'global' : query.scope,
                })
              }
            >
              <Icon.Graph aria-hidden className="size-4" />
              Graph
            </Button>
            <FilterBuilder
              fields={fields}
              value={query.filter}
              onChange={(filter) => set({ filter })}
            />
            <ViewsMenu
              views={views.data ?? []}
              active={activeView}
              pinTo={cls}
              onApply={apply}
              onSave={(name) =>
                save.mutate(
                  {
                    title: name,
                    query: { ...query, pinnedTo: undefined },
                    sources,
                  },
                  { onSuccess: () => undefined },
                )
              }
              onUpdate={(view) =>
                save.mutate({ id: view.id, title: view.title, query, sources })
              }
              onPin={(view, pinned) =>
                save.mutate({
                  id: view.id,
                  title: view.title,
                  query: {
                    ...view.query,
                    pinnedTo: pinned
                      ? [...(view.query.pinnedTo ?? []), cls!.id]
                      : view.query.pinnedTo?.filter((id) => id !== cls!.id),
                  },
                })
              }
              onRemove={(id) => remove.mutate(id)}
              saving={save.isPending}
            />
            <SortMenu value={query.sort} onChange={(sort) => set({ sort })} />
            <ViewOptions
              fields={fields}
              query={query}
              visible={properties.map((c) => c.key)}
              onChange={set}
              onExport={() => downloadCsv(title, viewCsv(shown, properties))}
            />
            <Segmented
              label="Layout"
              value={layout}
              onChange={(next) => set({ layout: next })}
              options={[
                { value: 'gallery', label: 'Gallery' },
                { value: 'list', label: 'List' },
                { value: 'table', label: 'Table' },
                { value: 'calendar', label: 'Calendar' },
                ...(board ? [{ value: 'board' as const, label: 'Board' }] : []),
              ]}
            />
          </div>
        </header>
        {collection?.description && (
          <p className="-mt-2 max-w-prose text-sm text-ink-muted">
            {collection.description}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            aria-label={`Search ${title.toLowerCase()}`}
            placeholder="Search"
            value={query.search}
            onChange={(event) => set({ search: event.target.value })}
            className="w-56"
          />
          {!cls && present.length > 1 && (
            <div
              role="group"
              aria-label="Object types"
              className="flex flex-wrap gap-1"
            >
              {present.map((c) => {
                const on = query.classes.includes(c.id)
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      set({
                        classes: on
                          ? query.classes.filter((x) => x !== c.id)
                          : [...query.classes, c.id],
                      })
                    }
                    className={cn(
                      'flex h-7 items-center gap-1.5 rounded-full border border-separator ps-1 pe-2.5 text-xs outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus',
                      on && 'bg-pill shadow-pill',
                    )}
                  >
                    <ClassIcon cls={c} />
                    {c.plural}
                  </button>
                )
              })}
            </div>
          )}
        </div>
        {cls && (
          <ClassTabs
            classId={cls.id}
            views={builtInTaskViews(cls, views.data)}
            active={activeView?.id}
            onAll={() => {
              setActiveView(undefined)
              setQuery(rememberedLibraryQuery(query.scope))
            }}
            onView={apply}
          />
        )}
        {(save.error ?? remove.error ?? views.error ?? make.error) && (
          <p role="alert" className="text-sm wrap-anywhere text-error-ink">
            {describeError(
              save.error ?? remove.error ?? views.error ?? make.error,
            )}
          </p>
        )}
        {source.error != null && !shown.length ? (
          <p role="alert" className="text-sm wrap-anywhere text-error-ink">
            {describeError(source.error, 'document')}
          </p>
        ) : (source.isPending || remote.pending) && !shown.length ? (
          <p role="status" className="text-sm text-ink-faint">
            Loading…
          </p>
        ) : !shown.length ? (
          <p className="text-sm text-ink-faint">
            {query.search || query.classes.length
              ? 'Nothing matches.'
              : collection
                ? 'Nothing in this collection yet.'
                : `No ${title.toLowerCase()} yet.`}
          </p>
        ) : layout === 'board' && cls && board ? (
          <ObjectBoard
            cls={cls}
            field={board}
            entries={shown}
            source={source}
            model={model.data}
            onOpen={(entry, beside) => open(entry, beside)}
            onCreate={(value) =>
              make.make(undefined, {
                ...newObjectValues(query, fields, clock),
                ...(value ? { [board.key]: value } : {}),
              })
            }
          />
        ) : layout === 'calendar' ? (
          <Suspense fallback={null}>
            <CalendarLayout
              cls={cls}
              entries={shown}
              field={
                query.dateField ??
                fields.find((f) => f.kind === 'date' && !f.virtual)?.key ??
                'updated'
              }
              onOpen={(entry, beside) => open(entry, beside)}
            />
          </Suspense>
        ) : (
          <VisibleContext value={query.visible}>
            {(() => {
              const body = (list: ObjectEntry[]) =>
                layout === 'gallery' ? (
                  <ObjectGallery
                    entries={list}
                    order={order}
                    source={source}
                    scroller={scroller}
                    model={model.data}
                    onOpen={(entry, beside) => open(entry, beside)}
                  />
                ) : layout === 'table' ? (
                  <ViewTable
                    entries={list}
                    cls={only}
                    columns={columns}
                    widths={query.widths}
                    onWidths={(widths) => set({ widths })}
                    computed={computed}
                    summaries={remote.summaries}
                    manual={query.sort === 'manual'}
                    onReorder={(next) => set({ order: next })}
                    model={model.data}
                    onOpen={(entry, beside) => open(entry, beside)}
                  />
                ) : (
                  <ObjectTable
                    entries={list}
                    order={order}
                    source={source}
                    scroller={scroller}
                    single={cls}
                    model={model.data}
                    onOpen={(entry, beside) => open(entry, beside)}
                  />
                )
              return groups ? (
                <GroupSections
                  groups={groups}
                  onOrder={(next) =>
                    set({ groupBy: { ...query.groupBy!, order: next } })
                  }
                  onNew={(group) => newIn(group.key)}
                  render={(group) => body(group.entries)}
                />
              ) : (
                body(shown)
              )
            })()}
          </VisibleContext>
        )}
        {source.error != null && shown.length > 0 && (
          <p role="alert" className="text-sm wrap-anywhere text-error-ink">
            {describeError(source.error, 'document')}
          </p>
        )}
      </div>
      <SelectionBar
        entries={scoped}
        classes={registry.workspace}
        collections={collections.collections}
        collectionClass={registry.collection}
      />
    </section>
  )
}

const PLACEHOLDER_TYPE = { object_type_id: '', node_label: '' } as ObjectType

/** Objects on the days of a date property; a record's date can be dragged to another day. */
function CalendarLayout({
  cls,
  entries,
  field,
  onOpen,
}: {
  cls: ObjectClass | undefined
  entries: ObjectEntry[]
  field: string
  onOpen: (entry: ObjectEntry, beside: boolean) => void
}) {
  const update = useUpdateRecord(cls?.type ?? PLACEHOLDER_TYPE)
  const editable =
    !!cls && !cls.native && field !== 'updated' && field !== 'created'
  return (
    <ViewCalendar
      entries={entries}
      field={field}
      editable={editable}
      onOpen={onOpen}
      onMove={(entry, day) =>
        entry.record &&
        update.mutate({
          id: entry.record.id,
          patch: { [field]: withDay(entry.record.values[field], day) },
        })
      }
    />
  )
}

const openClick =
  (onOpen: (beside: boolean) => void) => (event: React.MouseEvent) =>
    onOpen(event.metaKey || event.ctrlKey)

/** One object as a page thumbnail, its title and class under it. */
export function ObjectCard({
  entry,
  order = [],
  model,
  onOpen,
}: {
  entry: ObjectEntry
  /** Every object shown, in order, for a shift-click range. */
  order?: readonly string[]
  model: Parameters<typeof FieldDisplay>[0]['model']
  onOpen: (beside: boolean) => void
}) {
  // The thumbnail can hold a live artifact with controls of its own, so the
  // open control lies over the whole card rather than around it.
  return (
    <div
      data-object-ref={entry.ref}
      className="group relative flex w-full flex-col gap-2 rounded-lg text-start has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-focus"
    >
      <div
        inert
        className="relative aspect-[4/3] w-full overflow-hidden rounded-lg border border-separator bg-(--notes-pane) shadow-sm transition-shadow duration-150 group-hover:shadow-md"
      >
        <Thumbnail entry={entry} model={model} />
      </div>
      <span className="flex min-w-0 flex-col gap-0.5 px-0.5">
        <span className="truncate text-sm font-medium">{entry.title}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-faint">
          <ClassIcon cls={entry.cls} className="size-3.5 [&_svg]:size-2.5" />
          <span className="truncate">
            {entry.cls.label}
            {entry.origin === 'encoded' ? ' · encoded by an agent' : ''}
          </span>
        </span>
      </span>
      <button
        type="button"
        aria-label={entry.title}
        onClick={openClick(onOpen)}
        className="absolute inset-0 rounded-lg outline-none"
      />
      {/* Over the open control, shown on hover, focus or once marked. */}
      <span className="absolute start-2 top-2 z-10 rounded bg-(--notes-pane) p-1 opacity-0 shadow-sm group-focus-within:opacity-100 group-hover:opacity-100 has-checked:opacity-100">
        <SelectBox entry={entry} order={order} />
      </span>
    </div>
  )
}

function Thumbnail({
  entry,
  model,
}: {
  entry: ObjectEntry
  model: Parameters<typeof FieldDisplay>[0]['model']
}) {
  const visible = useContext(VisibleContext)
  if (entry.documentId && entry.cls.native === 'page')
    return <PageThumbnail documentId={entry.documentId} />
  if (entry.documentId)
    return <ArtifactThumbnail documentId={entry.documentId} />
  if (entry.record) {
    const values = entry.record.values
    const chosen = visible ?? notesExtension(entry.cls.type).cardFields
    const filled = cardFields(entry.cls, true, visible).filter(
      (field) => !isEmptyValue(values[field.key]),
    )
    const fields = chosen ? filled : filled.slice(0, 3)
    // A record whose class declares nothing to show is read by its longest text, as a page is by its first lines.
    const excerpt = fields.length
      ? undefined
      : Object.values(values)
          .filter(
            (v): v is string =>
              typeof v === 'string' &&
              (v !== entry.title || v.length > 48) &&
              /\s/.test(v),
          )
          .sort((a, b) => b.length - a.length)[0]
    return (
      <div className="flex h-full flex-col gap-2 p-3.5">
        <ClassIcon cls={entry.cls} size="md" />
        {excerpt && (
          <p className="line-clamp-5 text-xs leading-5 text-ink-muted">
            {excerpt}
          </p>
        )}
        <dl className="flex min-h-0 flex-col gap-1.5 text-xs">
          {fields.map((field) => (
            <div key={field.key} className="flex min-w-0 flex-col">
              <dt className="text-ink-faint">{field.label}</dt>
              <dd className="min-w-0 truncate">
                <FieldDisplay
                  row={entry.record!}
                  field={field}
                  hint={displayHint(entry.cls.type, field.key)}
                  model={model}
                />
              </dd>
            </div>
          ))}
        </dl>
      </div>
    )
  }
  return (
    <div className="flex h-full items-center justify-center">
      <ClassIcon cls={entry.cls} size="lg" />
    </div>
  )
}

/** A saved artifact as its own renderer previews it, as a reply does. */
function ArtifactThumbnail({ documentId }: { documentId: string }) {
  const { artifact, error } = useDocumentArtifact(documentId)
  if (error)
    return <p className="truncate p-3 text-xs text-error-ink">{error}</p>
  if (!artifact) return null
  // A card never starts what it shows: an App is drawn from its last poster
  // or its markup with scripts off, a notebook or scene by its source.
  if (artifact.kind === 'app') return <AppPoster artifact={artifact} />
  if (artifact.notebook || artifact.kind === 'scene')
    return (
      <pre className="pointer-events-none h-full overflow-hidden p-3 font-mono text-[10px] leading-4 whitespace-pre-wrap text-ink-muted">
        {artifact.content.slice(0, 1200)}
      </pre>
    )
  return (
    <div className="pointer-events-none h-full origin-top-left scale-[0.5] [width:200%]">
      <ArtifactView artifact={artifact} distance="preview" latest />
    </div>
  )
}

function AppPoster({ artifact }: { artifact: TheoremArtifact }) {
  const poster = useSnapshot(previewKey(artifact))
  return (
    <div className="pointer-events-none h-full origin-top-left scale-[0.5] [width:200%] [height:200%]">
      <SnapshotFrame html={poster ?? artifact.content} title={artifact.title} />
    </div>
  )
}

/** A page's first lines, small, as Craft's thumbnails show the page. */
function PageThumbnail({ documentId }: { documentId: string }) {
  const note = useNote(documentId).data
  return note?.markdown ? (
    <div
      aria-hidden="true"
      className="pointer-events-none h-full origin-top-left scale-[0.62] p-4 [width:161%]"
    >
      <NoteExcerpt markdown={note.markdown.slice(0, 900)} />
    </div>
  ) : null
}

/** The width of `ref`'s box and where it starts in the scroller, kept as either changes. */
const FIRST_RECT = { width: 0, height: 900 }

function useBox(
  ref: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLElement | null>,
) {
  const [box, setBox] = useState({ width: 0, top: 0 })
  useEffect(() => {
    const node = ref.current
    const outer = scroller.current
    if (!node || !outer) return
    const measure = () =>
      setBox({
        width: node.clientWidth,
        top:
          node.getBoundingClientRect().top -
          outer.getBoundingClientRect().top +
          outer.scrollTop,
      })
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    if (node.parentElement) observer.observe(node.parentElement)
    return () => observer.disconnect()
  }, [ref, scroller])
  return box
}

/** Ask the owner for the next page as the end comes into view. */
function useLoadAtEnd(lastIndex: number, count: number, source: Scoped) {
  const { hasMore, isFetchingMore, loadMore } = source
  useEffect(() => {
    if (count && lastIndex >= count - 3 && hasMore && !isFetchingMore)
      loadMore()
  }, [lastIndex, count, hasMore, isFetchingMore, loadMore])
}

const CARD_MIN = 208
const CARD_GAP_X = 20
const CARD_ROW = 248

function ObjectGallery({
  entries,
  order,
  source,
  scroller,
  model,
  onOpen,
}: {
  entries: ObjectEntry[]
  order: readonly string[]
  source: Scoped
  scroller: RefObject<HTMLElement | null>
  model: Parameters<typeof FieldDisplay>[0]['model']
  onOpen: (entry: ObjectEntry, beside: boolean) => void
}) {
  const grid = useRef<HTMLDivElement>(null)
  const box = useBox(grid, scroller)
  const columns = Math.max(
    1,
    Math.floor((box.width + CARD_GAP_X) / (CARD_MIN + CARD_GAP_X)),
  )
  const rows = Math.ceil(entries.length / columns)
  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => scroller.current,
    estimateSize: () => CARD_ROW,
    // A screen's worth before the scroller is measured, so the first frame is not empty.
    initialRect: FIRST_RECT,
    scrollMargin: box.top,
    overscan: 3,
  })
  const items = virtualizer.getVirtualItems()
  useLoadAtEnd(items.at(-1)?.index ?? 0, rows, source)
  return (
    <div
      ref={grid}
      role="list"
      aria-label="Objects"
      className="relative w-full"
      style={{ height: virtualizer.getTotalSize() }}
    >
      {items.map((row) => (
        <div
          key={row.key}
          data-index={row.index}
          ref={virtualizer.measureElement}
          className="absolute inset-x-0 top-0 grid gap-x-5 pb-7"
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            transform: `translateY(${row.start - virtualizer.options.scrollMargin}px)`,
          }}
        >
          {entries
            .slice(row.index * columns, row.index * columns + columns)
            .map((entry) => (
              <div role="listitem" key={entry.ref}>
                <ObjectCard
                  entry={entry}
                  order={order}
                  model={model}
                  onOpen={(beside) => onOpen(entry, beside)}
                />
              </div>
            ))}
        </div>
      ))}
    </div>
  )
}

const TABLE_ROW = 37

function ObjectTable({
  entries,
  order,
  source,
  scroller,
  single,
  model,
  onOpen,
}: {
  entries: ObjectEntry[]
  order: readonly string[]
  source: Scoped
  scroller: RefObject<HTMLElement | null>
  /** The class every row belongs to, when the library is one class: its fields become columns. */
  single?: ObjectClass
  model: Parameters<typeof FieldDisplay>[0]['model']
  onOpen: (entry: ObjectEntry, beside: boolean) => void
}) {
  const visible = useContext(VisibleContext)
  const columns =
    single && !single.native ? cardFields(single, false, visible) : []
  const body = useRef<HTMLTableElement>(null)
  const box = useBox(body, scroller)
  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => TABLE_ROW,
    // A screen's worth before the scroller is measured, so the first frame is not empty.
    initialRect: FIRST_RECT,
    scrollMargin: box.top,
    overscan: 12,
  })
  const items = virtualizer.getVirtualItems()
  useLoadAtEnd(items.at(-1)?.index ?? 0, entries.length, source)
  const before = (items[0]?.start ?? box.top) - box.top
  const after =
    virtualizer.getTotalSize() - ((items.at(-1)?.end ?? box.top) - box.top)
  const span = columns.length + (single ? 3 : 4)
  // The name always shows; the columns after it come in as the pane can hold them.
  const lead = single ? 0 : 1
  const extra = (k: number) =>
    cn('hidden', EXTRA_FROM[Math.min(k, EXTRA_FROM.length - 1)])
  return (
    <table
      ref={body}
      className="w-full table-fixed border-separate border-spacing-0 text-sm"
    >
      <thead>
        <tr className="text-start text-xs text-ink-faint">
          <Th className="w-8">
            <span className="sr-only">Select</span>
          </Th>
          <Th className="@sm:w-[45%]">Name</Th>
          {single ? null : <Th className={extra(0)}>Type</Th>}
          {columns.map((field, i) => (
            <Th key={field.key} className={extra(lead + i)}>
              {field.label}
            </Th>
          ))}
          <Th className={extra(lead + columns.length)}>Origin</Th>
        </tr>
      </thead>
      <tbody>
        {before > 0 && (
          <tr aria-hidden="true">
            <td colSpan={span} style={{ height: before }} />
          </tr>
        )}
        {items.map((item) => {
          const entry = entries[item.index]!
          return (
            <tr
              key={entry.ref}
              data-object-ref={entry.ref}
              data-index={item.index}
              ref={virtualizer.measureElement}
              tabIndex={0}
              onClick={(event) => onOpen(entry, event.metaKey || event.ctrlKey)}
              onKeyDown={(event) => {
                if (event.key === 'Enter')
                  onOpen(entry, event.metaKey || event.ctrlKey)
              }}
              className="cursor-default outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
            >
              <Td>
                <SelectBox entry={entry} order={order} />
              </Td>
              <Td>
                <span className="flex min-w-0 items-center gap-2">
                  <ClassIcon cls={entry.cls} />
                  <span className="truncate font-medium">{entry.title}</span>
                </span>
              </Td>
              {single ? null : (
                <Td className={cn('text-ink-muted', extra(0))}>
                  {entry.cls.label}
                </Td>
              )}
              {columns.map((field, i) => (
                <Td key={field.key} className={extra(lead + i)}>
                  {entry.record && (
                    <FieldDisplay
                      row={entry.record}
                      field={field}
                      hint={displayHint(single!.type, field.key)}
                      model={model}
                    />
                  )}
                </Td>
              ))}
              <Td
                className={cn('text-ink-muted', extra(lead + columns.length))}
              >
                {ORIGIN_SHORT[entry.origin]}
              </Td>
            </tr>
          )
        })}
        {after > 0 && (
          <tr aria-hidden="true">
            <td colSpan={span} style={{ height: after }} />
          </tr>
        )}
      </tbody>
    </table>
  )
}

/** The pane width at which each column after the name comes in, in order. */
const EXTRA_FROM = [
  '@sm:table-cell',
  '@lg:table-cell',
  '@2xl:table-cell',
  '@3xl:table-cell',
  '@4xl:table-cell',
  '@5xl:table-cell',
] as const

const Th = ({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) => (
  <th
    className={cn(
      'truncate border-b border-separator px-2 py-1.5 text-start font-normal',
      className,
    )}
  >
    {children}
  </th>
)
const Td = ({
  children,
  className,
}: {
  children?: ReactNode
  className?: string
}) => (
  <td className={cn('truncate border-b border-separator px-2 py-2', className)}>
    {children}
  </td>
)

function SortMenu({
  value,
  onChange,
}: {
  value: LibraryQuery['sort']
  onChange: (v: LibraryQuery['sort']) => void
}) {
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="sm" variant="ghost" aria-label="Sort" />}
      >
        <Icon.Sort aria-hidden className="size-4" />
        {SORTS.find((s) => s.value === value)?.label ??
          (value === 'manual' ? 'Manual' : 'Property')}
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          value={value}
          onValueChange={(v) => onChange(v as LibraryQuery['sort'])}
        >
          {SORTS.map((sort) => (
            <MenuRadioItem key={sort.value} value={sort.value}>
              {sort.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  )
}

function ViewsMenu({
  views,
  active,
  pinTo,
  onApply,
  onSave,
  onUpdate,
  onPin,
  onRemove,
  saving,
}: {
  views: SavedView[]
  /** The view this page was opened from. */
  active: SavedView | undefined
  /** The class whose page the library is, which a view can be pinned to. */
  pinTo: ObjectClass | undefined
  onApply: (view: SavedView) => void
  onSave: (name: string) => void
  onUpdate: (view: SavedView) => void
  onPin: (view: SavedView, pinned: boolean) => void
  onRemove: (id: string) => void
  saving: boolean
}) {
  // The list may have been read again since the view was opened.
  const current = active && (views.find((v) => v.id === active.id) ?? active)
  const pinned = !!pinTo && !!current?.query.pinnedTo?.includes(pinTo.id)
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  return naming ? (
    <form
      className="flex items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault()
        if (!name.trim()) return
        onSave(name.trim())
        setNaming(false)
        setName('')
      }}
    >
      <Input
        autoFocus
        aria-label="View name"
        placeholder="View name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && setNaming(false)}
        className="h-8 w-40"
      />
      <Button size="sm" type="submit" disabled={saving || !name.trim()}>
        Save
      </Button>
    </form>
  ) : (
    <Menu>
      <MenuTrigger render={<Button size="sm" variant="ghost" />}>
        <Icon.Layout aria-hidden className="size-4" />
        Views
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-52">
        {views.length > 0 && (
          <MenuGroup>
            <MenuGroupLabel>Saved views</MenuGroupLabel>
            {views.map((view) => (
              <MenuItem key={view.id} onClick={() => onApply(view)}>
                {view.title}
              </MenuItem>
            ))}
          </MenuGroup>
        )}
        {views.length > 0 && <MenuSeparator />}
        {current && (
          <MenuItem onClick={() => onUpdate(current)}>
            Update {current.title}
          </MenuItem>
        )}
        {current && pinTo && (
          <MenuItem onClick={() => onPin(current, !pinned)}>
            {pinned ? 'Unpin from' : 'Pin to'} {pinTo.plural}
          </MenuItem>
        )}
        <MenuItem onClick={() => setNaming(true)}>Save this view…</MenuItem>
        {views.length > 0 && (
          <MenuSub>
            <MenuSubTrigger>Remove a view</MenuSubTrigger>
            <MenuSubPopup className="min-w-44">
              {views.map((view) => (
                <MenuItem
                  key={view.id}
                  variant="destructive"
                  onClick={() => onRemove(view.id)}
                >
                  {view.title}
                </MenuItem>
              ))}
            </MenuSubPopup>
          </MenuSub>
        )}
      </MenuPopup>
    </Menu>
  )
}
