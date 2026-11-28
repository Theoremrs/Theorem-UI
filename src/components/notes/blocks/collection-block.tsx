// SOURCING: the shared context menu (objects/record-context-menu over context-actions) for a record's right-click and menu key, at the record's identity and the values shown; TanStack Table v9 through the app's kit hook (components/data-table/table-hook: headless rows keyed by record id), ui/table for the rows, records/fields FieldDisplay and FieldEditorPopover with useUpdateRecord for a cell's edit (as the inspector's properties), ObjectBoard (dnd-kit, a card moved is the record's own update) and the library's ObjectCard for Gallery, one scope read through useScope as the library reads it. Design amendment 1.2 §4: a block holds a reference to a scope and how to show it, never a copy of the objects.
import { useMemo, useState } from 'react'
import {
  createAppColumnHelper,
  useAppTable,
} from '@/components/data-table/table-hook'
import { ClassIcon } from '@/components/objects/class-icon'
import { ObjectBoard } from '@/components/objects/object-board'
import { cardFields, ObjectCard } from '@/components/objects/object-library'
import { useOpenObject } from '@/components/objects/object-actions'
import { useRecordContextMenu } from '@/components/objects/record-context-menu'
import { useScope } from '@/components/objects/use-scope'
import { Segmented } from '@/components/records/field-form'
import {
  FieldDisplay,
  FieldEditorPopover,
  isEditable,
} from '@/components/records/fields'
import type { FieldSpec } from '@/components/records/contract'
import { displayHint } from '@/components/records/model'
import { useCreateRecord, useUpdateRecord } from '@/components/records/queries'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { describeError } from '@/lib/theorem/client'
import type { EmbedRef } from '@/lib/theorem/embeds'
import type { ObjectClass } from '@/lib/objects/classes'
import { boardField } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import type { Scoped } from '@/lib/objects/scoped'
import { cn } from '@/lib/utils'
import type { CollectionView } from '../kinds/pickers'
import { BLOCK_CONTROLS } from '../kinds/embed-block'

const VIEW_LABEL: Record<CollectionView, string> = {
  table: 'Table',
  kanban: 'Kanban',
  gallery: 'Gallery',
}

type Model = Parameters<typeof FieldDisplay>[0]['model']

/** The first gallery cards shown; the rest a press away. */
const GALLERY_STEP = 12

/**
 * A live view of a class or a collection inside a page. Its view is a
 * setting of the block; changing it changes nothing about the objects.
 * Removing the block leaves its objects where they are.
 */
export function CollectionBlock({
  embed,
  update,
}: {
  embed: EmbedRef
  update?: (next: EmbedRef) => void
}) {
  const scope = useScope(embed.id, { everything: false })
  const { cls, source, model } = scope
  const open = useOpenObject()
  const settings = embed.settings ?? {}
  const board = cls && !cls.native ? boardField(cls.type) : undefined
  const views: CollectionView[] = board
    ? ['table', 'kanban', 'gallery']
    : ['table', 'gallery']
  const asked = settings.view as CollectionView | undefined
  const view = asked && views.includes(asked) ? asked : 'table'
  const pinned = settings.mode === 'pinned'
  const setView = (next: CollectionView) =>
    update?.({ ...embed, settings: { ...settings, view: next } })
  const title = scope.missing ? (embed.title ?? 'Collection') : scope.title
  // A row, card or board card names its object; the menu acts on it alone,
  // in this block's class and view.
  const menu = useRecordContextMenu(source.entries, 'collection', {
    collection: embed.id,
    view,
  })

  return (
    <section
      {...{ [BLOCK_CONTROLS]: '' }}
      aria-label={title}
      data-collection-block=""
      className="theorem-collection flex min-w-0 flex-col gap-3 py-1"
      {...menu}
    >
      <header className="flex min-w-0 flex-wrap items-center gap-2">
        {scope.mark && <ClassIcon cls={scope.mark} />}
        <button
          type="button"
          onClick={() =>
            void open({ ref: embed.id, documentId: undefined }, false)
          }
          className="min-w-0 truncate rounded-md text-[15px] font-semibold outline-none hover:underline focus-visible:outline-2 focus-visible:outline-focus"
          disabled={scope.missing}
        >
          {title}
        </button>
        <span className="text-xs text-ink-faint tabular-nums">
          {source.total ?? source.entries.length}
        </span>
        <span
          className="rounded-sm px-1.5 py-0.5 text-[11px] text-ink-muted ring-1 ring-separator"
          data-mode={pinned ? 'pinned' : 'live'}
        >
          {pinned ? 'Pinned' : 'Live'}
        </span>
        {update && (
          <div className="ms-auto">
            <Segmented
              label="View"
              value={view}
              options={views.map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
              onChange={setView}
            />
          </div>
        )}
      </header>
      <CollectionBody
        view={view}
        cls={cls}
        board={board}
        source={source}
        model={model.data}
        missing={scope.missing}
        onOpen={(entry, beside) => open(entry, beside)}
      />
    </section>
  )
}

function CollectionBody({
  view,
  cls,
  board,
  source,
  model,
  missing,
  onOpen,
}: {
  view: CollectionView
  cls?: ObjectClass
  board?: FieldSpec
  source: Scoped
  model: Model
  missing: boolean
  onOpen: (entry: ObjectEntry, beside: boolean) => void
}) {
  const create = useCreateRecord(
    cls?.type ??
      ({ object_type_id: '', node_label: '' } as ObjectClass['type']),
  )
  if (missing)
    return (
      <p role="status" className="text-sm text-ink-faint">
        This object type or collection no longer exists.
      </p>
    )
  if (source.error != null && !source.entries.length)
    return (
      <p role="alert" className="text-sm wrap-anywhere text-error-ink">
        {describeError(source.error, 'document')}
      </p>
    )
  if (source.isPending && !source.entries.length)
    return (
      <p role="status" className="text-sm text-ink-faint">
        Loading…
      </p>
    )
  if (view === 'kanban' && cls && board)
    return (
      <>
        <ObjectBoard
          cls={cls}
          field={board}
          entries={source.entries}
          source={source}
          model={model}
          onOpen={onOpen}
          onCreate={(value) =>
            create.mutate({
              [cls.type.label_identifier_field || 'name']:
                `Untitled ${cls.label.toLowerCase()}`,
              [board.key]: value,
            })
          }
        />
        {create.error != null && (
          <p role="alert" className="text-sm wrap-anywhere text-error-ink">
            {describeError(create.error)}
          </p>
        )}
      </>
    )
  if (view === 'gallery')
    return <Gallery source={source} model={model} onOpen={onOpen} />
  return <RecordTable source={source} cls={cls} model={model} onOpen={onOpen} />
}

function Gallery({
  source,
  model,
  onOpen,
}: {
  source: Scoped
  model: Model
  onOpen: (entry: ObjectEntry, beside: boolean) => void
}) {
  const [shown, setShown] = useState(GALLERY_STEP)
  const entries = source.entries.slice(0, shown)
  const more = source.entries.length > shown || source.hasMore
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-4">
        {entries.map((entry) => (
          <ObjectCard
            key={entry.ref}
            entry={entry}
            model={model}
            onOpen={(beside) => onOpen(entry, beside)}
          />
        ))}
      </div>
      {more && (
        <ShowMore
          busy={source.isFetchingMore}
          onPress={() => {
            setShown((n) => n + GALLERY_STEP)
            if (source.entries.length <= shown + GALLERY_STEP) source.loadMore()
          }}
        />
      )}
    </div>
  )
}

const ShowMore = ({
  busy,
  onPress,
}: {
  busy: boolean
  onPress: () => void
}) => (
  <button
    type="button"
    onClick={onPress}
    disabled={busy}
    className="self-start rounded-md px-2 py-1 text-xs text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
  >
    {busy ? 'Loading…' : 'Show more'}
  </button>
)

const columnHelper = createAppColumnHelper<ObjectEntry>()

/** The fields a class's table shows beside each record's name. */
const TABLE_FIELDS = 4

function RecordTable({
  source,
  cls,
  model,
  onOpen,
}: {
  source: Scoped
  cls?: ObjectClass
  model: Model
  onOpen: (entry: ObjectEntry, beside: boolean) => void
}) {
  const fields = useMemo(
    () =>
      cls && !cls.native ? cardFields(cls, true).slice(0, TABLE_FIELDS) : [],
    [cls],
  )
  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor('title', {
          header: 'Name',
          size: 220,
          cell: ({ row }) => (
            <button
              type="button"
              onClick={(event) =>
                onOpen(row.original, event.metaKey || event.ctrlKey)
              }
              className="flex min-w-0 items-center gap-2 rounded-sm text-start font-medium outline-none hover:underline focus-visible:outline-2 focus-visible:outline-focus"
            >
              <ClassIcon
                cls={row.original.cls}
                className="size-4 [&_svg]:size-3"
              />
              <span className="truncate">{row.original.title}</span>
            </button>
          ),
        }),
        ...(fields.length
          ? fields.map((field) =>
              columnHelper.display({
                id: field.key,
                header: field.label,
                size: 160,
                cell: ({ row }) => (
                  <FieldCell entry={row.original} field={field} model={model} />
                ),
              }),
            )
          : [
              columnHelper.display({
                id: 'class',
                header: 'Type',
                size: 140,
                cell: ({ row }) => (
                  <span className="truncate text-ink-muted">
                    {row.original.cls.label}
                  </span>
                ),
              }),
            ]),
      ]),
    [fields, model, onOpen],
  )
  const table = useAppTable({
    columns,
    data: source.entries,
    // A row is its record: its identity, never its place in the list.
    getRowId: (entry) => entry.ref,
  })
  return (
    <div className="flex flex-col gap-2">
      <table.AppTable>
        <div className="overflow-x-auto rounded-lg border border-separator">
          <Table style={{ minWidth: '100%', width: table.getTotalSize() }}>
            <TableHeader className="[&_tr]:border-separator">
              {table.getHeaderGroups().map((group) => (
                <TableRow key={group.id} className="hover:bg-transparent">
                  {group.headers.map((header) => (
                    <table.AppHeader header={header} key={header.id}>
                      {(h) => (
                        <TableHead
                          className="h-8 border-s border-separator text-xs font-medium text-ink-muted first:border-s-0"
                          style={{ width: h.getSize(), flexGrow: h.getSize() }}
                        >
                          <h.FlexRender />
                        </TableHead>
                      )}
                    </table.AppHeader>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length ? (
                table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-record={row.id}
                    data-object-ref={row.id}
                    className="border-separator"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <table.AppCell cell={cell} key={cell.id}>
                        {(c) => (
                          <TableCell
                            className="h-9 border-s border-separator py-0 text-[13px] first:border-s-0"
                            style={{
                              width: c.column.getSize(),
                              flexGrow: c.column.getSize(),
                            }}
                          >
                            <c.FlexRender />
                          </TableCell>
                        )}
                      </table.AppCell>
                    ))}
                  </TableRow>
                ))
              ) : (
                <TableRow className="hover:bg-transparent">
                  <TableCell className="w-full py-6 text-center text-sm text-ink-faint">
                    Nothing here yet.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </table.AppTable>
      {source.hasMore && (
        <ShowMore busy={source.isFetchingMore} onPress={source.loadMore} />
      )}
    </div>
  )
}

/** One field of one record, edited where it is shown through the record's own update. */
function FieldCell({
  entry,
  field,
  model,
}: {
  entry: ObjectEntry
  field: FieldSpec
  model: Model
}) {
  const record = entry.record
  const update = useUpdateRecord(entry.cls.type)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  if (!record) return null
  const hint = displayHint(entry.cls.type, field.key)
  const commit = (value: unknown) => {
    setAnchor(null)
    update.mutate({ id: record.id, patch: { [field.key]: value } })
  }
  const editable = isEditable(field)
  return (
    <>
      <button
        type="button"
        disabled={!editable}
        aria-label={`${field.label} of ${entry.title}`}
        onClick={(event) => setAnchor(event.currentTarget)}
        className={cn(
          'flex h-7 w-full min-w-0 items-center truncate rounded-sm px-1 text-start outline-none focus-visible:outline-2 focus-visible:outline-focus',
          editable && 'hover:bg-hover',
          update.error != null && 'text-error-ink',
        )}
      >
        <FieldDisplay
          row={record}
          field={field}
          hint={hint}
          model={model}
          onToggle={commit}
        />
      </button>
      {anchor && (
        <FieldEditorPopover
          anchor={anchor}
          field={field}
          hint={hint}
          value={record.values[field.key]}
          row={record}
          model={model}
          onCommit={commit}
          onDiscard={() => setAnchor(null)}
        />
      )}
    </>
  )
}
