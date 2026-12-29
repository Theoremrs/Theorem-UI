// SOURCING: React's `createPortal` and `useSyncExternalStore` over `KindSlots` (./kind-tools); the block
// registry's fields for image (`upload_id`, `caption`), embed (`url`, derived `provider`), table (`rows`,
// `with_headings`), attachment (`upload_id`, `name`, derived `size` and `mime`), bookmark (`url`, derived
// `title`, `description` and `image`) and the projection kinds (immutable `source`, derived `body`);
// `NoteImage` and `EmbedBlock` for an upload's bytes, mime for a file name's type; `asUrl` for an address; the artifact renderer the Notes
// projection table installs (`PROJECTION_RENDERERS`, `projectionRendererFor`).
//
// Each view draws what the page holds and writes through the page owner (`write`, one undo step each).
// What a write builds on is read from the page when it is made (`read`), never from what the view was
// drawn with: a view is redrawn after Editor.js resolves its update, so a click can land on the previous
// drawing.

import { safeHref } from '@theorem/automerge-editorjs'
import type { HeldEdit } from '@theorem/automerge-editorjs'
import mime from 'mime'
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { ExecuteResult } from 'editorjs-cn/controller'
import { Icon } from '@/components/icons'
import { Toolbar } from '@base-ui/react/toolbar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useNote } from '@/lib/theorem/notes'
import { imageSource } from '@/lib/theorem/uploads'
import { cn } from '@/lib/utils'
import {
  PROJECTION_RENDERERS,
  projectionRendererFor,
} from '../engine/projection-renderers'
import type { ProjectionReference } from '../engine/projection'
import { EmbedBlock, NoteImage } from '../kinds/embed-block'
import { asUrl } from '../kinds/pickers'
import { EmbeddedNoteAncestorsContext, NoteEditor } from '../note-editor'
import type { KindSlot, KindSlots } from './kind-tools'
import type { PageSlice } from './page-headings'

type Attrs = Readonly<Record<string, unknown>>

export interface KindWrites {
  /** The block's attributes as the page holds them now. */
  read: (blockId: string) => Attrs
  /**
   * A view's own attribute write through the page owner (one undo step, refused with the owner's reason).
   * The binding keeps the view rather than redrawing it.
   */
  write: (blockId: string, attrs: Record<string, unknown>) => ExecuteResult
  /**
   * A block made again with other attributes, the old one gone, as one undo step: for a field the page
   * writes once and keeps (a transclusion's `source`).
   */
  replace: (blockId: string, kind: string, attrs: Record<string, unknown>) => ExecuteResult
}

/** Every Notes-kind block the editor shows, drawn in its own block's element. */
export function KindPortals({
  slots,
  writes,
}: {
  slots: KindSlots
  writes: KindWrites
}) {
  const list = useSyncExternalStore(
    slots.subscribe,
    slots.snapshot,
    slots.snapshot,
  )
  return list.map((slot) =>
    createPortal(
      <KindView
        slot={slot}
        writes={writes}
        onWritten={() => slots.update(slot.key, writes.read(slot.blockId))}
      />,
      slot.element,
      String(slot.key),
    ),
  )
}

/**
 * A block's view, drawn again only when its own slot is new (the slot is replaced by `slots.update` when the block's
 * attributes change). The editor's state changes with every key; a page of a thousand blocks holds a hundred of these,
 * and drawing them all again for each key wrote 480 attributes on their cells.
 */
export const KindView = memo(KindViewOf, (before, after) => before.slot === after.slot && before.writes === after.writes)

function KindViewOf({
  slot,
  writes,
  onWritten,
}: {
  slot: KindSlot
  writes: KindWrites
  /** After the view's own write: the binding keeps the view (and its focus), so React redraws it. */
  onWritten?: () => void
}) {
  const [refusal, setRefusal] = useState<string>()
  const write = (attrs: Record<string, unknown>) => {
    const result = writes.write(slot.blockId, attrs)
    setRefusal(result.status === 'refused' ? result.message : undefined)
    if (result.status === 'accepted') onWritten?.()
  }
  const view = (() => {
    switch (slot.kind) {
      case 'image':
        return <ImageView slot={slot} write={write} />
      case 'embed':
        return <EmbedView slot={slot} write={write} />
      case 'attachment':
        return <AttachmentView slot={slot} write={write} />
      case 'bookmark':
        return <BookmarkView slot={slot} write={write} />
      case 'table':
        return (
          <TableView
            slot={slot}
            write={write}
            read={() => writes.read(slot.blockId)}
          />
        )
      default:
        return <ProjectionView slot={slot} writes={writes} />
    }
  })()
  return (
    <div className="page-kind__view my-1" data-kind={slot.kind}>
      {view}
      {refusal === undefined ? null : (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {refusal}
        </p>
      )}
    </div>
  )
}

const text = (value: unknown): string =>
  typeof value === 'string' ? value : ''

/**
 * A text field written as it is typed (after the page's usual pause), when the person leaves it or presses
 * Enter, and when the page is flushed: only when it changed. It tells the page about its text while it holds
 * some not yet written (`page-hold-edit`), so the page counts it as unsaved and writes it with the rest.
 */
/**
 * The field the person was typing in when the page redrew its block (an undo, another writer): Editor.js draws
 * the block again, which makes a new input, and the caret goes back to the one that stands for it.
 */
interface Returning {
  readonly label: string
  /** The page and the block the field stands in: the same field is the one in the same place of the same note. */
  readonly page: Element | null
  readonly block: string | null
  readonly input: HTMLInputElement
  start: number
  end: number
  /** The caret was at the end of the text: it is at the end of what the field shows next (an undo, a redo). */
  atEnd: boolean
  /** When the person's focus went (null while the field still has it). */
  lostAt: number | null
}
let returning: Returning | null = null
/** How long after the focus went a redraw can still be the one that took it. */
const REDRAW_MS = 3000
const forgetReturning = () => {
  returning = null
}
let watching = false
/** A click anywhere, or another window, is the person's own leaving: nothing is given back after it. */
function watchLeaving(): void {
  if (watching || typeof document === 'undefined') return
  watching = true
  // (A click in the field itself is the person staying in it.)
  document.addEventListener('pointerdown', (event) => event.target !== returning?.input && forgetReturning(), true)
  window.addEventListener('blur', forgetReturning)
}
const pageOf = (field: Element) => field.closest('[data-note-page]')
const blockOf = (field: Element) => field.closest<HTMLElement>('.ce-block')?.dataset.id ?? null

/**
 * Text a field that writes only when left holds, kept while its block is drawn again (another writer, an undo):
 * the new field of the same note, block and label takes it, still unwritten, so it is neither lost nor sent
 * half-typed. A block that is gone leaves it unclaimed, and it lapses.
 */
interface Unsent {
  text: string
  readonly input: HTMLInputElement
  /** When the field was removed from the page (null while it is there). */
  removedAt: number | null
}
const unsent = new WeakMap<Element, Map<string, Unsent>>()
const unsentOf = (field: HTMLInputElement): Map<string, Unsent> | null => {
  const page = pageOf(field)
  if (page === null) return null
  let kept = unsent.get(page)
  if (kept === undefined) unsent.set(page, (kept = new Map()))
  return kept
}
const unsentKey = (field: HTMLInputElement, label: string) => `${blockOf(field) ?? ''}|${label}`
let anyUnsent = 0

function FieldInput({
  value,
  label,
  placeholder,
  className,
  onCommit,
  whenLeft = false,
}: {
  value: string
  label: string
  placeholder?: string
  className?: string
  onCommit: (next: string) => void
  /** Written when the field is left (or Enter, or the page goes), never half-typed after a pause. */
  whenLeft?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  // What the page holds and what to do about a change are the latest the view drew, whenever the page asks.
  const latest = useRef({ value, onCommit })
  useLayoutEffect(() => {
    latest.current = { value, onCommit }
  })
  // What was last offered for writing: a field whose text the page would not take (a half-typed address) is not
  // unsaved until it changes again.
  const offered = useRef<string | undefined>(undefined)
  const source = useRef<HeldEdit>({
    whenLeft,
    pending: () =>
      input.current !== null && input.current.value !== latest.current.value && input.current.value !== offered.current,
    flush: () => {
      const field = input.current
      if (field !== null && whenLeft) unsentOf(field)?.delete(unsentKey(field, label))
      const next = field?.value
      if (next === undefined || next === latest.current.value) return
      offered.current = next
      latest.current.onCommit(next)
    },
  })
  // The text a field that writes only when left holds is remembered for the redraw of its block, and the
  // field's removal is noted.
  useEffect(() => {
    const field = input.current
    if (!whenLeft || field === null) return
    return () => {
      const entry = unsentOf(field)?.get(unsentKey(field, label))
      if (entry !== undefined && entry.input === field) entry.removedAt = Date.now()
    }
  }, [label, whenLeft])
  // A field made in place of one removed with text in it takes that text, unwritten and counted as such.
  useEffect(() => {
    const field = input.current
    if (!whenLeft || field === null || anyUnsent === 0) return
    const start = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const take = () => {
      if (Date.now() - start > REDRAW_MS) return
      if (!field.isConnected) {
        timer = setTimeout(take, 50)
        return
      }
      const kept = unsentOf(field)
      const entry = kept?.get(unsentKey(field, label))
      if (kept === null || entry === undefined || entry.input === field) return
      if (entry.input.isConnected) {
        timer = setTimeout(take, 50)
        return
      }
      if (entry.removedAt !== null && Date.now() - entry.removedAt > REDRAW_MS) {
        kept.delete(unsentKey(field, label))
        return
      }
      kept.delete(unsentKey(field, label))
      if (entry.text === field.value) return
      field.value = entry.text
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
    timer = setTimeout(take, 0)
    return () => clearTimeout(timer)
  }, [label, whenLeft])
  // A field made when the redraw of its block took the person's focus from its twin (same note, block and
  // label) takes it and the caret.
  useEffect(() => {
    const field = input.current
    const lost = returning
    if (lost === null || lost.label !== label || field === null || field === lost.input) return
    const since = lost.lostAt ?? Date.now()
    // Editor.js puts the redrawn block in the page a moment after it is made: ask until the field is there.
    let timer: ReturnType<typeof setTimeout> | undefined
    const place = () => {
      const now = document.activeElement
      if (returning !== lost || Date.now() - since > REDRAW_MS) return
      if (now !== null && now !== document.body && now !== lost.input) return forgetReturning()
      // Editor.js makes the new field before it takes the old one out: wait for both.
      if (!field.isConnected || lost.input.isConnected) {
        timer = setTimeout(place, 50)
        return
      }
      // Only the twin of the field the redraw removed: the old input is gone, and this one is in its place.
      if (pageOf(field) !== lost.page || blockOf(field) !== lost.block) return forgetReturning()
      forgetReturning()
      field.focus()
      const at = (n: number) => Math.min(n, field.value.length)
      if (lost.atEnd) field.setSelectionRange(field.value.length, field.value.length)
      else field.setSelectionRange(at(lost.start), at(lost.end))
    }
    timer = setTimeout(place, 0)
    return () => clearTimeout(timer)
  }, [label])
  return (
    <Input
      ref={input}
      aria-label={label}
      placeholder={placeholder}
      defaultValue={value}
      className={cn(
        'h-auto w-full rounded-sm border-0 bg-transparent p-0 text-sm shadow-none placeholder:text-ink-muted focus-visible:ring-1 md:text-sm dark:bg-transparent',
        className,
      )}
      onInput={(event) => {
        const field = event.currentTarget
        if (whenLeft) {
          const kept = unsentOf(field)
          if (kept !== null) {
            kept.set(unsentKey(field, label), { text: field.value, input: field, removedAt: null })
            anyUnsent += 1
          }
        }
        field.dispatchEvent(new CustomEvent('page-hold-edit', { bubbles: true, detail: source.current }))
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          forgetReturning()
          event.currentTarget.blur()
        }
        if (event.key === 'Escape') {
          forgetReturning()
          event.currentTarget.value = value
          event.currentTarget.blur()
        }
      }}
      onFocus={(event) => {
        watchLeaving()
        const field = event.currentTarget
        returning = {
          label,
          page: pageOf(field),
          block: blockOf(field),
          input: field,
          start: field.selectionStart ?? field.value.length,
          end: field.selectionEnd ?? field.value.length,
          atEnd: (field.selectionEnd ?? field.value.length) >= field.value.length,
          lostAt: null,
        }
      }}
      onBlur={(event) => {
        const field = event.currentTarget
        // Left for another field or control: not coming back. A block redrawn under the person drops the focus
        // with nothing taking it; a click on the blank page or another window is forgotten by `watchLeaving`.
        if (event.relatedTarget !== null) forgetReturning()
        else if (returning?.input === field) {
          returning.start = field.selectionStart ?? field.value.length
          returning.end = field.selectionEnd ?? field.value.length
          returning.atEnd = returning.end >= field.value.length
          returning.lostAt = Date.now()
        }
        source.current.flush()
      }}
    />
  )
}

function ImageView({
  slot,
  write,
}: {
  slot: KindSlot
  write: (attrs: Record<string, unknown>) => void
}) {
  const uploadId = text(slot.attrs.upload_id)
  const caption = text(slot.attrs.caption)
  return (
    <figure className="flex flex-col gap-1">
      {uploadId === '' ? (
        <span className="text-xs text-ink-muted">This image is unavailable.</span>
      ) : (
        <NoteImage
          src={imageSource(uploadId)}
          alt={caption}
          className="max-h-[32rem] max-w-full rounded-md object-contain"
        />
      )}
      {slot.readOnly ? (
        caption === '' ? null : (
          <figcaption className="text-xs text-ink-muted">{caption}</figcaption>
        )
      ) : (
        <FieldInput
          value={caption}
          label="Caption"
          placeholder="Add a caption"
          className="text-xs text-ink-muted"
          onCommit={(next) => write({ caption: next === '' ? null : next })}
        />
      )}
    </figure>
  )
}

/** An embed's address as a link when the page may open it, else as the text it is, address visible. */
function EmbedAddress({ url, children }: { url: string; children: ReactNode }) {
  const href = safeHref(url)
  const className = 'flex items-center gap-2 text-sm'
  if (href === null)
    return (
      <span className={className} title={url} data-blocked-href={url}>
        {children}
      </span>
    )
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn(className, 'hover:underline')}>
      {children}
    </a>
  )
}

function EmbedView({
  slot,
  write,
}: {
  slot: KindSlot
  write: (attrs: Record<string, unknown>) => void
}) {
  const url = text(slot.attrs.url)
  const provider = text(slot.attrs.provider)
  let host = url
  try {
    host = new URL(url).host
  } catch {
    // Not an address the page could have admitted; shown as written.
  }
  return (
    <div className="flex flex-col gap-1 rounded-md border border-control px-3 py-2">
      <EmbedAddress url={url}>
        <Icon.Link className="size-4 shrink-0 text-ink-muted" aria-hidden />
        <span className="truncate">{provider === '' ? host : `${provider} · ${host}`}</span>
      </EmbedAddress>
      {slot.readOnly ? null : (
        <FieldInput
          value={url}
          label="Address"
          placeholder="https://"
          className="text-xs text-ink-muted"
          // The page opens what an address names (a preview, a frame): not a half-typed one.
          whenLeft
          onCommit={(next) => {
            const address = asUrl(next)
            if (address !== undefined) write({ url: address })
          }}
        />
      )}
    </div>
  )
}

/**
 * A file. Its type and size are the server's to fill in; until they are there, the type is read from the
 * file's name, which is what picks its viewer.
 */
function AttachmentView({
  slot,
  write,
}: {
  slot: KindSlot
  write: (attrs: Record<string, unknown>) => void
}) {
  const uploadId = text(slot.attrs.upload_id)
  const name = text(slot.attrs.name)
  const size = slot.attrs.size
  // The viewer reads the file again when this changes: it must not on every redraw.
  const type = text(slot.attrs.mime) || (mime.getType(name) ?? undefined)
  const bytes = typeof size === 'number' ? size : undefined
  const embed = useMemo(
    () => ({
      kind: 'file',
      id: uploadId,
      title: name === '' ? 'File' : name,
      mime: type,
      size: bytes,
    }),
    [uploadId, name, type, bytes],
  )
  return (
    <div className="flex flex-col gap-1">
      {uploadId === '' ? (
        <span className="text-xs text-ink-muted">This file is unavailable.</span>
      ) : (
        <EmbedBlock embed={embed} />
      )}
      {slot.readOnly ? null : (
        <FieldInput
          value={name}
          label="File name"
          placeholder="Name this file"
          className="page-file-name text-xs text-ink-muted"
          onCommit={(next) => write({ name: next === '' ? null : next })}
        />
      )}
    </div>
  )
}

/** A web page. What the server has read of it is shown when it is there; its address always is. */
function BookmarkView({
  slot,
  write,
}: {
  slot: KindSlot
  write: (attrs: Record<string, unknown>) => void
}) {
  const url = text(slot.attrs.url)
  // Another writer's address is opened only when it is one the web opens.
  const address = asUrl(url)
  const description = text(slot.attrs.description)
  const image = text(slot.attrs.image)
  return (
    <div className="flex flex-col gap-1">
      {address === undefined ? (
        <span className="text-xs text-ink-muted">
          {url === '' ? 'This bookmark has no address.' : url}
        </span>
      ) : (
        <EmbedBlock
          embed={{
            kind: 'link',
            id: address,
            title: text(slot.attrs.title) || undefined,
          }}
        />
      )}
      {image === '' ? null : (
        <NoteImage
          src={image}
          alt=""
          className="max-h-48 max-w-full rounded-md object-cover"
        />
      )}
      {description === '' ? null : (
        <p className="text-xs text-ink-muted">{description}</p>
      )}
      {slot.readOnly ? null : (
        <FieldInput
          value={url}
          label="Address"
          placeholder="https://"
          className="text-xs text-ink-muted"
          // The server reads the page behind an address (title, description, image): not a half-typed one.
          whenLeft
          onCommit={(next) => {
            const changed = asUrl(next)
            if (changed !== undefined) write({ url: changed })
          }}
        />
      )}
    </div>
  )
}

/** A table's grid as the page holds it: rows of cell text, at least one cell. */
export function tableRows(value: unknown): string[][] {
  const rows = Array.isArray(value)
    ? value.map((row) => (Array.isArray(row) ? row.map(text) : []))
    : []
  const width = Math.max(1, ...rows.map((row) => row.length))
  const grid = rows.length === 0 ? [[]] : rows
  return grid.map((row) => [
    ...row,
    ...Array.from({ length: width - row.length }, () => ''),
  ])
}

/** The grid a new table starts with. */
export const NEW_TABLE: Readonly<Record<string, unknown>> = {
  rows: [
    ['', ''],
    ['', ''],
  ],
  with_headings: true,
}

function TableView({
  slot,
  write,
  read,
}: {
  slot: KindSlot
  write: (attrs: Record<string, unknown>) => void
  read: () => Attrs
}) {
  const rows = tableRows(slot.attrs.rows)
  const headings = slot.attrs.with_headings === true
  // Each change is made to the grid the page holds when it is made.
  const change = (edit: (grid: string[][]) => string[][]) =>
    write({ rows: edit(tableRows(read().rows)) })
  const width = rows[0]?.length ?? 1
  return (
    <div className="flex flex-col gap-1">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => {
                  const Cell = headings && r === 0 ? 'th' : 'td'
                  return (
                    <Cell
                      key={c}
                      className={cn(
                        'min-w-28 border border-control px-2 py-1 text-left align-top',
                        Cell === 'th' && 'font-medium',
                      )}
                    >
                      {slot.readOnly ? (
                        cell
                      ) : (
                        <FieldInput
                          value={cell}
                          label={`Row ${r + 1}, column ${c + 1}`}
                          onCommit={(next) =>
                            change((grid) =>
                              grid.map((line, at) =>
                                at === r
                                  ? line.map((old, col) => (col === c ? next : old))
                                  : line,
                              ),
                            )
                          }
                        />
                      )}
                    </Cell>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {slot.readOnly ? null : (
        <Toolbar.Root aria-label="Table tools" className="page-table-tools">
          <TableButton
            onClick={() =>
              change((grid) => [...grid, grid[0]!.map(() => '')])
            }
          >
            Add row
          </TableButton>
          <TableButton
            onClick={() => change((grid) => grid.map((line) => [...line, '']))}
          >
            Add column
          </TableButton>
          <TableButton
            disabled={rows.length <= 1}
            onClick={() =>
              change((grid) => (grid.length > 1 ? grid.slice(0, -1) : grid))
            }
          >
            Remove row
          </TableButton>
          <TableButton
            disabled={width <= 1}
            onClick={() =>
              change((grid) =>
                grid[0]!.length > 1 ? grid.map((line) => line.slice(0, -1)) : grid,
              )
            }
          >
            Remove column
          </TableButton>
          <TableButton
            aria-pressed={headings}
            onClick={() =>
              write({ with_headings: !(read().with_headings === true) })
            }
          >
            Header row
          </TableButton>
        </Toolbar.Root>
      )}
    </div>
  )
}

function TableButton({
  children,
  ...props
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  'aria-pressed'?: boolean
}) {
  return (
    <Toolbar.Button
      render={<Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" />}
      // The click is the table's, not a reason for Editor.js to move the caret.
      onMouseDown={(event) => event.preventDefault()}
      {...props}
    >
      {children}
    </Toolbar.Button>
  )
}

/** The one projection this build draws with an installed renderer: a saved artifact, read by its owner. */
const ArtifactRenderer = projectionRendererFor(
  PROJECTION_RENDERERS,
  'theorem.block.artifact',
)

const PROJECTION_LABEL: Readonly<Record<string, string>> = {
  record_table: 'Record table',
  encode_view: 'Encode view',
  canvas: 'Canvas',
  thread: 'Conversation',
  transclusion: 'From a note',
  collection_view: 'Collection',
  artifact: 'Artifact',
}

/** The registry's reference text (`{ type, id, ... }` as JSON), or nothing when it is not one. */
export function referenceOf(source: unknown): ProjectionReference | undefined {
  let value: unknown = source
  if (typeof source === 'string') {
    try {
      value = JSON.parse(source)
    } catch {
      return undefined
    }
  }
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.type !== 'string' || typeof record.id !== 'string')
    return undefined
  return value as ProjectionReference
}

function TransclusionLiveView({
  reference,
  fallback,
  keep,
}: {
  reference: ProjectionReference
  fallback: ReactNode
  /** Makes a chosen section last, in the note that holds the transclusion. */
  keep: (chosen: PageSlice) => void
}) {
  const ancestors = useContext(EmbeddedNoteAncestorsContext)
  const cyclic = ancestors.has(reference.id)
  const note = useNote(cyclic ? '' : reference.id)
  // A section chosen here shows at once, and lasts once the host note has written it into the reference.
  const [chosen, setChosen] = useState<PageSlice>()
  const choose = (next: PageSlice) => {
    setChosen(next)
    keep(next)
  }
  const record = reference as unknown as Record<string, unknown>
  const heading =
    typeof record.heading === 'string' && record.heading
      ? record.heading
      : undefined
  const block =
    typeof record.block === 'string' && record.block
      ? record.block
      : typeof record.blockId === 'string' && record.blockId
        ? record.blockId
        : undefined
  const headingBlockId =
    typeof record.headingBlockId === 'string' && record.headingBlockId ? record.headingBlockId : undefined
  if (cyclic || !note.data) return <>{fallback}</>
  const slice: PageSlice | undefined = block
    ? { block }
    : chosen !== undefined
      ? chosen
      : heading
        ? { heading, ...(headingBlockId !== undefined && { headingBlockId }), lockSectionRootHeading: true }
        : undefined
  return (
    <div
      data-transclusion-live={reference.id}
      className="rounded-lg border border-control bg-card/30 p-3"
    >
      <NoteEditor
        note={note.data}
        slice={slice}
        onBindSlice={block || !heading ? undefined : choose}
      />
    </div>
  )
}

/**
 * A block whose content is read from elsewhere. A live unpinned transclusion of another note opens a live
 * editor over that note (or its slice); a pinned transclusion stays strictly read-only at its pinned
 * snapshot; a saved artifact uses its installed renderer; the rest show what the page holds.
 */
function ProjectionView({ slot, writes }: { slot: KindSlot; writes: KindWrites }) {
  const reference = referenceOf(slot.attrs.source)
  if (
    ArtifactRenderer !== undefined &&
    slot.kind === 'artifact' &&
    reference?.type === 'artifact'
  )
    return <ArtifactRenderer reference={reference} />
  const body = text(slot.attrs.body)
  const pinnedRevision =
    typeof reference?.pinnedRevision === 'string' &&
    reference.pinnedRevision !== ''
      ? reference.pinnedRevision
      : undefined
  const named =
    reference === undefined
      ? text(slot.attrs.source)
      : `${reference.type} ${reference.id}`
  const fallback = (
    <div
      className="rounded-md border border-dashed border-control px-3 py-2"
      {...(pinnedRevision !== undefined
        ? { 'data-pinned-revision': pinnedRevision }
        : {})}
    >
      <div className="flex items-center gap-2 text-xs text-ink-muted">
        <span>
          {PROJECTION_LABEL[slot.kind] ?? slot.kind}
          {named === '' ? null : (
            <span className="ml-1 font-mono">{named}</span>
          )}
        </span>
        {pinnedRevision === undefined ? null : (
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
            Pinned at revision {pinnedRevision}
          </span>
        )}
      </div>
      {body === '' ? null : (
        <div className="mt-1 whitespace-pre-wrap text-sm">{body}</div>
      )}
    </div>
  )
  if (
    slot.kind === 'transclusion' &&
    reference?.type === 'document' &&
    pinnedRevision === undefined &&
    !slot.readOnly
  ) {
    return (
      <TransclusionLiveView
        reference={reference}
        fallback={fallback}
        keep={(chosen) => {
          // The reference's `source` is written once, so the choice is a new block that names the section.
          const source = JSON.stringify({ ...reference, heading: chosen.heading, headingBlockId: chosen.headingBlockId })
          writes.replace(slot.blockId, slot.kind, { ...slot.attrs, source })
        }}
      />
    )
  }
  return fallback
}
