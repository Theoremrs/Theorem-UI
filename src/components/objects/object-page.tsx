// SOURCING: NoteEditor over useNote for a record's `document` field (the page body of a note, merged as a note is), the tasks lane's TaskDetails, ReminderControl and ContextTasks; the notes shelf's Style (notes/page-style) for the page's width and text size; after Craft web's document page (Mobbin fe902442-73f0-4633-bbd6-84b521fe9b9d, f19df619-ca6e-4757-8866-fabe606c16a3: a centred page card on the canvas, a large title, the body under it) drawn from the record's class: the register's field specs decide every row, so one page serves any class, a person's own included; RecordProperties (object-inspector) for the field rows, useRecord and useUpdateRecord (records/queries) for the record itself; MarkdownBlocks (Milkdown Crepe, as a note's page writes) for the page body, with @tanstack/react-pacer's useDebouncer for its saves (as the repo debounces elsewhere), held in the type's body field (the theorem.notes presentation names it), declared through useDeclareObjectType on the first words when the type has none
import { useDebouncer } from '@tanstack/react-pacer'
import { lazy, Suspense, useRef, useState } from 'react'
import type { FieldSpec, ObjectType } from '@/components/records/contract'
import { isEditable } from '@/components/records/fields'
import {
  pageFieldOf,
  parseRecordItemId,
  presentationOf,
  recordTitle,
  objectTypeByName,
  titleKey,
} from '@/components/records/model'
import {
  useDataModel,
  useDeclareObjectType,
  useRecord,
  useUpdateRecord,
} from '@/components/records/queries'
import { fieldKeyFor, withField } from '@/components/records/schema-edit'
import { usePageStyle, usePageStyles } from '@/components/notes/page-style'
import { Textarea } from '@/components/ui/textarea'
import { ContextTasks } from '@/components/notes/tasks/task-list'
import { TaskDetails } from '@/components/notes/tasks/task-details'
import { ReminderControl, remindable } from '@/components/notes/tasks/reminders'
import { describeError } from '@/lib/theorem/client'
import { HostObjectContext } from '@/components/notes/queries/query-block'
import { useNote } from '@/lib/theorem/notes'
import { isMediaClass } from '@/lib/theorem/notes-index/media'
import { isTaskType } from '@/lib/theorem/notes-index/tasks'
import { theoremLinkApi } from '@/components/notes/editor/link-api'
import {
  objectClass,
  notesExtension,
  withNotesExtension,
} from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import { cn } from '@/lib/utils'
import { QueryPanel } from '@/components/notes/queries/query-page'
import { ClassIcon } from './class-icon'
import { coverOf, PageFrame } from './layouts/page-layouts'
import { PropertiesSection } from './views/page-properties'
import { openPane } from './object-actions'
import { ObjectActions } from './object-operations'
import { operationsOf } from '@/lib/objects/operations'
import {
  isDocumentField,
  ObjectInspector,
  RecordProperties,
  useInspector,
} from './object-inspector'

// Crepe is large; a record page loads it with its body.
const MarkdownBlocks = lazy(() =>
  import('@/components/notes/note-editor').then((m) => ({
    default: m.MarkdownBlocks,
  })),
)

// Record bodies are documents (NP-MODEL-02): a field of kind `document` holds
// a Documents v2 document id, and the page edits that document as a note.
const NoteEditor = lazy(() =>
  import('@/components/notes/note-editor').then((m) => ({
    default: m.NoteEditor,
  })),
)

// A media object's page lays the file out with its backlinks and its body.
const MediaObjectView = lazy(() =>
  import('@/components/notes/media/media-object-view').then((m) => ({
    default: m.MediaObjectView,
  })),
)

const isBody = (field: FieldSpec) => field.field_type.kind === 'long_text'
const filled = (value: unknown) =>
  value !== undefined && value !== null && value !== ''

/**
 * A record of any class as a page: its name, its properties, and a page to
 * write in. `inspector` false leaves the inspector to the place around the
 * page (the notes workspace's shelf); `toolsKey` names the workspace pane, so
 * its tools act in the page.
 */
export function ObjectPage({
  objectRef,
  inspector: beside = true,
  toolsKey,
}: {
  objectRef: string
  inspector?: boolean
  toolsKey?: string
}) {
  const model = useDataModel()
  const parsed = parseRecordItemId(objectRef)
  const type = parsed
    ? objectTypeByName(model.data, parsed.nameSingular)
    : undefined
  const record = useRecord(type, parsed?.recordId ?? '')
  const inspector = useInspector((s) => s.open) && beside
  // Style is kept by the object's reference, as a note's is by its id.
  const style = usePageStyle(objectRef)
  const chosenWidth = usePageStyles((s) => s.styles[objectRef]?.width)
  const chosenLayout = usePageStyles((s) => s.styles[objectRef]?.pageLayout)

  if (!parsed) return <Status text="This object cannot be opened." />
  if (model.isPending || record.isPending) return <Status text="Loading…" />
  if (!type)
    return <Status text={`There is no ${parsed.nameSingular} object type.`} />
  if (record.error) return <Status text={describeError(record.error)} alert />
  if (!record.data)
    return (
      <Status text={`This ${type.label_singular.toLowerCase()} is not here.`} />
    )

  const cls = objectClass(type)
  const entry = {
    ref: objectRef,
    cls,
    title: recordTitle(type, record.data),
    record: record.data,
    origin: 'unknown',
  } satisfies ObjectEntry
  // A system class's fields are the register's own; they show when they hold
  // a value and stay read-only.
  const titleFrom = titleKey(type, record.data) ?? type.label_identifier_field
  const titleSpec = type.fields.find((f) => f.key === titleFrom)
  const fields = type.fields.filter(
    (f) =>
      f.key !== titleFrom && (!f.system || filled(entry.record.values[f.key])),
  )
  // A class laid out wide opens wide until the person chooses otherwise.
  const width =
    chosenWidth ?? (notesExtension(type).layout === 'wide' ? 'wide' : 'prose')
  // One object may differ from its class (Capacities lets it).
  const layout = chosenLayout ?? notesExtension(type).pageLayout ?? 'standard'
  const page = pageFieldOf(type)
  const documentField = type.fields.find(isDocumentField)
  const documentId = documentField
    ? String(entry.record.values[documentField.key] ?? '')
    : ''
  const reminders = remindable(type.fields, entry.record)
  // The vault path Theorem's media object lives at, kept on the record.
  const mediaPath = isMediaClass(cls.label)
    ? String(entry.record.values.path ?? '')
    : ''

  return (
    <div className="flex h-full min-h-0">
      <div
        className="min-w-0 flex-1 overflow-y-auto"
        data-page-width={width}
        data-text-size={style.size}
      >
        <PageFrame
          layout={layout}
          widthClass={
            width === 'full'
              ? 'max-w-none'
              : width === 'wide'
                ? 'max-w-5xl'
                : 'max-w-3xl'
          }
          cover={coverOf(type, entry.record.values)}
          coverFit={notesExtension(type).coverFit ?? 'fill'}
          crumb={
            <button
              type="button"
              onClick={() =>
                openPane({ kind: 'library', key: `class:${cls.id}` })
              }
              className="flex items-center gap-1.5 self-start rounded-full py-0.5 ps-0.5 pe-2.5 text-xs text-ink-muted outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
            >
              <ClassIcon cls={cls} />
              {cls.label}
            </button>
          }
          title={
            <>
              {titleSpec && !isEditable(titleSpec) ? (
                <h1
                  className={cn(
                    'font-heading font-semibold tracking-tight',
                    entry.title.length > 80
                      ? 'text-2xl leading-snug'
                      : 'text-4xl',
                  )}
                >
                  {entry.title}
                </h1>
              ) : (
                <TitleField
                  key={String(entry.record.values[titleFrom] ?? '')}
                  entry={entry}
                  fieldKey={titleFrom}
                />
              )}
            </>
          }
          properties={
            <PropertiesSection
              type={type}
              startCollapsed={layout === 'index-card'}
              fields={fields.filter((f) => !isBody(f) && !isDocumentField(f))}
              values={entry.record.values}
            >
              {(shown) => (
                <RecordProperties
                  entry={entry}
                  model={model.data}
                  fields={[...shown]}
                />
              )}
            </PropertiesSection>
          }
          body={
            // A query block on the page runs for this object.
            <HostObjectContext value={objectRef}>
              {isTaskType(type) && (
                <TaskDetails type={type} row={entry.record} />
              )}
              {reminders.length > 0 && (
                <section
                  aria-label="Reminders"
                  className="flex flex-col gap-1.5"
                >
                  {reminders.map((f) => (
                    <ReminderControl
                      key={f.key}
                      objectId={entry.record.id}
                      field={f.key}
                      label={f.label}
                      value={entry.record.values[f.key]}
                    />
                  ))}
                </section>
              )}
              {operationsOf(type).length > 0 && (
                <section className="flex flex-col gap-1.5">
                  <h2 className="text-sm font-medium text-ink-muted">
                    Actions
                  </h2>
                  <ObjectActions entry={entry} className="-mx-2 max-w-md" />
                </section>
              )}
              {type.name_singular === 'query' && <QueryPanel entry={entry} />}
              {mediaPath ? (
                <MediaBody
                  path={mediaPath}
                  documentId={documentId}
                  toolsKey={toolsKey}
                />
              ) : documentId ? (
                <DocumentBody
                  key={documentId}
                  documentId={documentId}
                  toolsKey={toolsKey}
                />
              ) : (
                <PageBody
                  key={page?.key ?? 'page'}
                  entry={entry}
                  type={type}
                  field={page}
                  toolsKey={toolsKey}
                />
              )}
              {!isTaskType(type) && !type.system && (
                <ContextTasks recordId={entry.record.id} />
              )}
              {fields
                .filter((f) => isBody(f) && f !== page)
                .map((field) => (
                  <BodyField
                    key={`${field.key}:${String(entry.record.values[field.key] ?? '')}`}
                    entry={entry}
                    field={field}
                  />
                ))}
            </HostObjectContext>
          }
        />
      </div>
      {inspector && <ObjectInspector objectRef={objectRef} />}
    </div>
  )
}

const Status = ({ text, alert = false }: { text: string; alert?: boolean }) => (
  <div
    role={alert ? 'alert' : 'status'}
    className="flex h-full items-center justify-center p-6 text-sm text-ink-muted"
  >
    {text}
  </div>
)

type RecordEntry = ObjectEntry & { record: NonNullable<ObjectEntry['record']> }

/** Saves a field when the person leaves it, through the register's write verb. */
function useFieldSave(entry: RecordEntry) {
  const update = useUpdateRecord(entry.cls.type)
  return {
    save: (key: string, value: unknown) =>
      update.mutate({ id: entry.record.id, patch: { [key]: value } }),
    error: update.error,
  }
}

function TitleField({
  entry,
  fieldKey,
}: {
  entry: RecordEntry
  fieldKey: string
}) {
  const saved = String(entry.record.values[fieldKey] ?? '')
  // A new object is made under this name; it reads as the placeholder, so
  // what the person types names it rather than following it.
  const untitled = `Untitled ${entry.cls.label.toLowerCase()}`
  const [value, setValue] = useState(saved === untitled ? '' : saved)
  const { save, error } = useFieldSave(entry)
  const named = value.trim()
  return (
    <div className="flex flex-col gap-1">
      {/* One line of text that wraps, as a page title does: a long name
          reads whole instead of running past the pane. Enter ends the edit. */}
      <textarea
        rows={1}
        aria-label={
          entry.cls.type.fields.find((f) => f.key === fieldKey)?.label ?? 'Name'
        }
        value={value}
        placeholder={untitled}
        autoFocus={saved === untitled}
        onChange={(event) => setValue(event.target.value.replace(/\n/g, ' '))}
        onBlur={() => named && named !== saved && save(fieldKey, named)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          event.currentTarget.blur()
        }}
        className="field-sizing-content w-full resize-none overflow-hidden bg-transparent font-heading text-4xl font-semibold tracking-tight wrap-break-word outline-none placeholder:text-ink-faint"
      />
      {error && (
        <p role="alert" className="text-sm wrap-anywhere text-error-ink">
          {describeError(error)}
        </p>
      )}
    </div>
  )
}

/** The field a type gets when its first object is written in. */
function declarePage(
  type: ObjectType,
  declare: ReturnType<typeof useDeclareObjectType>,
) {
  const key = fieldKeyFor(
    'Page',
    type.fields.map((f) => f.key),
  )
  const input = withField(type, {
    key,
    label: 'Page',
    field_type: { kind: 'long_text' },
    required: false,
    system: false,
  })
  return declare
    .mutateAsync({
      input: {
        ...input,
        extensions: withNotesExtension(type, {
          presentation: { ...presentationOf(type), body: key },
        }),
      },
      anchor: type.content_anchor,
    })
    .then(() => key)
}

/**
 * What an object says in its own words, in the editor a note's page uses.
 * A system type's page is read-only and shows only when it holds something.
 */
function PageBody({
  entry,
  type,
  field,
  toolsKey,
}: {
  entry: RecordEntry
  type: ObjectType
  field: FieldSpec | undefined
  toolsKey?: string
}) {
  const saved = field ? String(entry.record.values[field.key] ?? '') : ''
  // While the page is open its editor holds the text (MarkdownBlocks is
  // controlled); a save coming back never replaces what is being typed.
  const [text, setText] = useState(saved)
  const editable = field ? isEditable(field) : !type.system
  const update = useUpdateRecord(type)
  const declare = useDeclareObjectType()
  const [failed, setFailed] = useState<unknown>()
  const key = useRef(field?.key)
  const declaring = useRef<Promise<string>>(undefined)

  // The debouncer runs the latest render's callback; leaving the page
  // writes what was typed last.
  const save = useDebouncer(
    async (markdown: string) => {
      try {
        if (!key.current) {
          declaring.current ??= declarePage(type, declare)
          key.current = await declaring.current
        }
        setFailed(undefined)
        update.mutate({
          id: entry.record.id,
          patch: { [key.current]: markdown },
        })
      } catch (error) {
        declaring.current = undefined
        setFailed(error)
      }
    },
    { wait: 600, onUnmount: (debouncer) => debouncer.flush() },
  )

  if (!editable && !saved) return null
  const error = failed ?? update.error
  return (
    <section
      aria-label="Page"
      className="flex flex-col"
      onBlur={() => save.flush()}
    >
      <Suspense fallback={<div className="min-h-40" />}>
        <MarkdownBlocks
          markdown={text}
          editable={editable}
          onChange={(markdown) => {
            setText(markdown)
            save.maybeExecute(markdown)
          }}
          toolsFor={toolsKey}
          className="note-page record-page"
        />
      </Suspense>
      {error != null && (
        <p role="alert" className="text-sm wrap-anywhere text-error-ink">
          {describeError(error)}
        </p>
      )}
    </section>
  )
}

/**
 * A media object (Image, PDF, Audio, File, Weblink) as its page: the file,
 * what Theorem read out of it, its backlinks, and its body to take notes in,
 * where highlights land. Without a vault yet, the body alone.
 */
function MediaBody({
  path,
  documentId,
  toolsKey,
}: {
  path: string
  documentId: string
  toolsKey?: string
}) {
  const client = theoremLinkApi.useVault()
  if (!client)
    return documentId ? (
      <DocumentBody documentId={documentId} toolsKey={toolsKey} />
    ) : null
  return (
    <Suspense fallback={<div className="min-h-40" />}>
      <MediaObjectView
        path={path}
        client={client}
        properties={false}
        body={(id) => <DocumentBody documentId={id} toolsKey={toolsKey} />}
      />
    </Suspense>
  )
}

/** A record's body: its document, edited with the editor a note's page uses. */
function DocumentBody({
  documentId,
  toolsKey,
}: {
  documentId: string
  toolsKey?: string
}) {
  const note = useNote(documentId)
  if (note.isPending) return <div className="min-h-40" aria-busy="true" />
  if (note.isError)
    return (
      <p role="alert" className="text-sm wrap-anywhere text-error-ink">
        {describeError(note.error, 'document')}
      </p>
    )
  return (
    <section aria-label="Page" className="flex flex-col">
      <Suspense fallback={<div className="min-h-40" />}>
        <NoteEditor
          note={note.data}
          toolsKey={toolsKey}
          className="note-page record-page"
        />
      </Suspense>
    </section>
  )
}

function BodyField({ entry, field }: { entry: RecordEntry; field: FieldSpec }) {
  const saved = String(entry.record.values[field.key] ?? '')
  if (!isEditable(field))
    return (
      <section className="flex flex-col gap-1.5">
        <h2 className="text-sm font-medium text-ink-muted">{field.label}</h2>
        <p className="text-[15px] leading-7 whitespace-pre-wrap">{saved}</p>
      </section>
    )
  return <EditableBody entry={entry} field={field} saved={saved} />
}

function EditableBody({
  entry,
  field,
  saved,
}: {
  entry: RecordEntry
  field: FieldSpec
  saved: string
}) {
  const [value, setValue] = useState(saved)
  const { save, error } = useFieldSave(entry)
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-sm font-medium text-ink-muted">{field.label}</h2>
      <Textarea
        aria-label={field.label}
        value={value}
        rows={4}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => value !== saved && save(field.key, value)}
        className="min-h-24 resize-y border-none bg-transparent px-0 text-[15px] leading-7 shadow-none focus-visible:ring-0"
      />
      {error && (
        <p role="alert" className="text-sm wrap-anywhere text-error-ink">
          {describeError(error)}
        </p>
      )}
    </section>
  )
}
