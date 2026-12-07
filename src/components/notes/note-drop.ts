// SOURCING: @dnd-kit/core (closestCenter and pointerWithin find what is under a drag) and @dnd-kit/sortable (sortableKeyboardCoordinates steps a section with the arrow keys); the Markdown handler's splitFrontmatter and readProperties (a dropped .md file's frontmatter); what a drop then does to the sections and folders is this panel's own, and so is stepping a row with the arrow keys, since dnd-kit's keyboard steps move only items that are drop targets themselves (sortables), not a note or a folder row
//
// What dragging in the Notes panel lands on, and what the drop does. A section
// is dragged by its heading to another's place. A row (a folder, a loose note,
// the agents' folder) is dragged into a section; a note or a folder can also go
// onto a folder, into it.
//
// A note dropped on a folder joins it (S4-4, decision G: a membership is added,
// nothing is moved), so a note already listed under one folder can be given to a
// second by dragging it there. The filing stays what `Move to` corrects: a note
// dropped on a section has that one shelf moved out, and its folders stay.
import { closestCenter, pointerWithin } from '@dnd-kit/core'
import type {
  Collision,
  CollisionDetection,
  KeyboardCoordinateGetter,
  UniqueIdentifier,
} from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import {
  readProperties,
  splitFrontmatter,
} from '@/components/handlers/markdown/frontmatter'
import { canNest } from '@/lib/theorem/note-folders'
import type { NoteFolder, NoteFolders } from '@/lib/theorem/note-folders'
import { AGENTS_ITEM, isSectionItem, noteItem } from './note-sections'
import type { SectionId, SectionItem, SectionLayout } from './note-sections'

/** A section's id as a drop target and as something dragged to a new place. */
export const SECTION = 'section:'
/** A folder's id as the place a note or folder is dropped into. */
export const INTO = 'into:'
/** Between a note's id and the folder its row is shown in. */
const IN_FOLDER = ':in:'

export const after = (id: UniqueIdentifier, prefix: string) => {
  const text = String(id)
  return text.startsWith(prefix) ? text.slice(prefix.length) : undefined
}

/**
 * A note's row as a drag target. A note holds as many folders as it was given,
 * so it is a row in each of them and each row needs its own id.
 */
export const noteRowId = (documentId: string, inFolder?: string) =>
  inFolder === undefined
    ? noteItem(documentId)
    : `${noteItem(documentId)}${IN_FOLDER}${inFolder}`

/** What is being dragged: the row's id, and the note it opens when it is one. */
export type Dragged = { id: UniqueIdentifier; documentId?: string }

/**
 * The note a drag carries, read from the row's own data rather than decoded
 * from its id: an id only has to be unique, a document id has to be exact.
 */
export const draggedNote = (data: unknown) =>
  typeof data === 'object' &&
  data !== null &&
  'documentId' in data &&
  typeof data.documentId === 'string'
    ? data.documentId
    : undefined

/** The note `active` is a row of, if it is a note's row at all. */
const noteOf = (active: Dragged) =>
  String(active.id).startsWith('note:') ? active.documentId : undefined

/**
 * A section goes to the section nearest its middle. A note or a folder goes
 * into the folder under the pointer, else into the section; the agents' folder
 * only ever goes into a section. Dragged with the keyboard, the dragged row's
 * middle is the pointer.
 */
export const collide: CollisionDetection = (args) => {
  const sections = {
    ...args,
    droppableContainers: args.droppableContainers.filter((c) =>
      String(c.id).startsWith(SECTION),
    ),
  }
  if (after(args.active.id, SECTION)) return closestCenter(sections)
  // A note's row or a folder's, which can land on a folder as well as a section.
  const isRow =
    after(args.active.id, 'note:') !== undefined ||
    after(args.active.id, 'folder:') !== undefined
  // A keyboard drag has no pointer; the arrow keys centre the dragged row on
  // its target, so the row's middle stands in for one.
  const { collisionRect: r } = args
  const pointerCoordinates = args.pointerCoordinates ?? {
    x: r.left + r.width / 2,
    y: r.top + r.height / 2,
  }
  const hits = pointerWithin({
    ...(isRow ? args : sections),
    pointerCoordinates,
  })
  const folderFirst = (hit: Collision) => (after(hit.id, INTO) ? 0 : 1)
  return [...hits].sort((a, b) => folderFirst(a) - folderFirst(b))
}

/** One thing a drop does, in the order it does them. */
export type DropStep =
  | { kind: 'move-section'; section: SectionId; to: SectionId }
  /** The note's filing moved to the top level, out of the shelf it named. */
  | { kind: 'unfile'; documentId: string }
  /** One membership asserted beside the note's others (never a move). */
  | { kind: 'member'; documentId: string; into: string }
  | { kind: 'nest'; folderId: string; into: string | null }
  | { kind: 'place'; item: SectionItem; section: SectionId }

type Filed = Pick<NoteFolders, 'folders' | 'foldersOf'>

/**
 * The note joined to `into`, unless it is a member already: a drop onto a folder
 * adds that one membership and moves nothing (S4-4, decision G). Taking a note
 * out of a folder is the note's own folder list, not a drag.
 */
function member(active: Dragged, into: string, filed: Filed) {
  const documentId = noteOf(active)
  if (documentId === undefined) return []
  return filed.foldersOf.get(documentId)?.includes(into)
    ? []
    : [{ kind: 'member', documentId, into } as const]
}

/**
 * The note's filing moved to the top level, when a folder is where it is filed.
 * The correction moves the one shelf the filing names; memberships it added stay.
 */
function unfile(active: Dragged, filed: Filed) {
  const documentId = noteOf(active)
  return documentId !== undefined && filed.foldersOf.has(documentId)
    ? [{ kind: 'unfile', documentId } as const]
    : []
}

/** The folder moved into `into` (null: the top level), where it can go. */
function nest(active: Dragged, into: string | null, filed: Filed) {
  const folderId = after(active.id, 'folder:')
  return folderId && canNest(filed.folders, folderId, into)
    ? [{ kind: 'nest', folderId, into } as const]
    : []
}

/** Where a row dropped on a section is recorded: a note by the note, not the row. */
function placedItem(active: Dragged): SectionItem | undefined {
  const id = String(active.id)
  if (id.startsWith('note:')) {
    const documentId = noteOf(active)
    return documentId === undefined ? undefined : noteItem(documentId)
  }
  return isSectionItem(id) ? id : undefined
}

/** A row dropped on a section comes out of its folder to sit there. */
function ontoSection(
  active: Dragged,
  section: SectionId,
  filed: Filed,
): DropStep[] {
  const item = placedItem(active)
  if (item === undefined) return []
  return [
    ...unfile(active, filed),
    ...nest(active, null, filed),
    { kind: 'place', item, section },
  ]
}

/** What dropping `active` on `over` (null: on nothing) does. */
export function dropSteps(
  active: Dragged,
  over: UniqueIdentifier | null,
  filed: Filed,
): DropStep[] {
  const section = over === null ? undefined : after(over, SECTION)
  const into = over === null ? undefined : after(over, INTO)
  const moving = after(active.id, SECTION)
  if (moving)
    return section
      ? [{ kind: 'move-section', section: moving, to: section }]
      : []
  if (into)
    return [...member(active, into, filed), ...nest(active, into, filed)]
  return section ? ontoSection(active, section, filed) : []
}

/**
 * What a screen reader calls each thing in a drag, as the panel shows it, so a
 * keyboard drag is announced by name rather than by id.
 */
export function dragNames(
  layout: SectionLayout,
  folders: readonly NoteFolder[],
  notes: readonly { readonly opens: string; readonly title: string }[],
) {
  return (id: UniqueIdentifier) => {
    const section = after(id, SECTION)
    if (section !== undefined)
      return `the ${layout.sections.find((s) => s.id === section)?.name ?? ''} section`
    const folder = after(id, 'folder:') ?? after(id, INTO)
    if (folder !== undefined) {
      const found = folders.find((f) => f.collectionId === folder)
      return found ? `the folder ${found.name}` : 'the folder'
    }
    const note = after(id, 'note:')
    if (note !== undefined) {
      // A row shown in a folder carries that folder's marker after the note's id.
      const found = notes.find(
        (n) => note === n.opens || note.startsWith(`${n.opens}${IN_FOLDER}`),
      )
      return found ? `the note ${found.title}` : 'the note'
    }
    return id === AGENTS_ITEM ? 'Agent notes' : String(id)
  }
}

type Box = { readonly top: number; readonly height: number }
const middleOf = (box: Box) => box.top + box.height / 2

/**
 * How far an arrow key moves a dragged row: onto the middle of the nearest
 * place above it (up) or below it (down) that it is not already in, or nowhere.
 */
export function stepToward(
  key: string,
  dragged: Box,
  places: readonly { readonly id: UniqueIdentifier; readonly rect: Box }[],
): number | undefined {
  const sign = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0
  if (!sign) return
  const from = middleOf(dragged)
  // A place the row's middle is already in is where it is, not a step.
  const within = (box: Box) => box.top <= from && from < box.top + box.height
  const ahead = places
    .filter((place) => !within(place.rect))
    .map((place) => middleOf(place.rect) - from)
    .filter((distance) => distance * sign > 0)
  if (!ahead.length) return
  return ahead.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a))
}

/**
 * The arrow keys for a keyboard drag: a section steps as a sortable, a note or
 * a folder row steps from place to place, never onto the folder it is.
 */
export const stepKeys: KeyboardCoordinateGetter = (event, args) => {
  const sorted = sortableKeyboardCoordinates(event, args)
  if (sorted) return sorted
  const { collisionRect, droppableRects, droppableContainers } = args.context
  if (!collisionRect) return
  const self = `${INTO}${after(args.active, 'folder:') ?? ''}`
  const places = droppableContainers
    .getEnabled()
    .filter((c) => c.id !== self)
    .flatMap((c) => {
      const rect = droppableRects.get(c.id)
      return rect ? [{ id: c.id, rect }] : []
    })
  const dy = stepToward(event.code, collisionRect, places)
  if (dy === undefined) return
  event.preventDefault()
  return { x: args.currentCoordinates.x, y: args.currentCoordinates.y + dy }
}

/** A dropped Markdown file, read: its text as the note, and what its frontmatter holds. */
export type MarkdownFile = {
  title: string
  /** The note's Markdown. The frontmatter stays at its head, where the note's properties live. */
  markdown: string
  properties: Record<string, unknown>
}

/**
 * A `.md` file as a note: the text is kept as written, so its frontmatter
 * is the new note's properties. A note with no first heading gets one from
 * the frontmatter `title` or the file's name, so it is listed by that.
 */
export function readMarkdownFile(name: string, text: string): MarkdownFile {
  const { head, yaml, body } = splitFrontmatter(text)
  const properties = readProperties(yaml) ?? {}
  const heading = /^#{1,6}\s+(.+)$/m.exec(body)?.[1]?.trim()
  const named =
    typeof properties.title === 'string' ? properties.title.trim() : ''
  const title = named || heading || name.replace(/\.(md|markdown)$/i, '')
  const first = body.trimStart().split('\n', 1)[0] ?? ''
  const markdown = /^#{1,6}\s/.test(first)
    ? text
    : `${head}# ${title}\n\n${body}`
  return { title, markdown, properties }
}

const isMarkdownFile = (candidate: File) =>
  /\.(md|markdown)$/i.test(candidate.name)

/** The Markdown files in a drop. */
export const markdownFilesOf = (transfer: DataTransfer | null) =>
  [...(transfer?.files ?? [])].filter(isMarkdownFile)

/** Whether a drag carries files, so the notes list can take it (its contents are not readable until the drop). */
export const dragsFiles = (transfer: DataTransfer | null) =>
  !!transfer && [...transfer.types].includes('Files')

/**
 * Makes one note from each dropped Markdown file, in the order dropped, and
 * returns the notes made. `create` makes a note from Markdown (createNote).
 */
export async function importMarkdownFiles<T>(
  files: readonly File[],
  create: (markdown: string) => Promise<T>,
) {
  const notes: T[] = []
  for (const dropped of files)
    notes.push(
      await create(
        readMarkdownFile(dropped.name, await dropped.text()).markdown,
      ),
    )
  return notes
}
