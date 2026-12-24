// SOURCING: `@automerge/automerge` 3.5.0-nteract.1 (`change`, `saveSince`, `loadIncremental`, `getHeads`,
// `getCursor`/`getCursorPosition`), the Rust page's head cursor (`PageDoc::encode_heads`: sorted,
// concatenated 32-byte change hashes) and the undo-by-origin rule of `TR-NC-009` / `AT-NC-08`: a person's
// undo reverts only what that person did, never an agent's or another peer's commit.
//
// The session is the one place a page changes in the browser:
// - Local edits go through the named operations below. Each records its own inverse, addressed by Automerge
//   cursors (element identities), so undo still finds the person's characters after an agent typed around
//   them or moved the block.
// - Remote bytes go through `importRemote` only. They are never on the undo stack, and they close the open
//   undo group, so a person's typing before and after an agent's commit undoes as two steps. Before they
//   are applied, `onBeforeRemote` listeners run: a view writes what the person typed but has not yet
//   written, so that typing merges with the remote change instead of being drawn over by it.
// - Redo re-performs what an undo step reverted, as the same named operations, resolved by cursor against
//   the page as it is then; it is the person's again, so it lands on the undo stack. A new local edit
//   empties the redo stack; remote bytes do not.
// - `batch` runs several named operations as one undo step and one `onChange`: a Markdown shortcut's text
//   edit, kind change and mark undo together. A batch that throws is rolled back before the error leaves it.
// - `splitBlock` and `joinBlocks` are the Enter and Backspace a controller performs itself, each one step.
// - Undoing a deletion restores the text and the marks that covered it, unless the block's kind changed since.

import * as A from '@automerge/automerge'
import type {
  MarkExpand,
  NewBlock,
  PageDocument,
  PageRoot,
  Place,
  Placement,
} from './page.ts'
import {
  SiblingIndex,
  blockView,
  checkedFlags,
  createBlock,
  draftFlags,
  editText,
  marksOf,
  moveBlock,
  restoreBlock,
  scalar,
  setAttr,
  setKind,
  setMark,
  trashBlock,
  writeFlags,
  writeNewBlock,
  writePlace,
} from './page.ts'
import { textEdit } from './html.ts'
import { scopePlace } from './slice.ts'
import type { PageSliceSpec } from './slice.ts'
import type { PageCapabilities } from './capabilities.ts'
import { PageEditError, checkAttrs, checkNewAttrs, conversionFor } from './capabilities.ts'

/** `reset`: `replaceDocument` swapped in another page; nothing of the previous one is undoable. */
export type Origin = 'local' | 'remote' | 'undo' | 'redo' | 'reset'

/**
 * A caret's place in a block's text that survives edits around it: the character to its left (none at the
 * start). Plain JSON, so a selection layer can keep it anywhere. See `PageSession.captureCursor`.
 */
export interface CursorAnchor {
  readonly block: string
  /** The Automerge cursor of the character left of the caret; null when the caret is at the start. */
  readonly cursor: string | null
}

export interface PageChange {
  origin: Origin
  /** Blocks whose text, marks, kind, attrs or place may differ. */
  blocks: Set<string>
  /** Whether reading order may differ (create, move, trash, restore). */
  structure: boolean
}

/** Re-performs an undone step through the session's named operations. */
type Redo = (session: PageSession) => void

type Inverse = (doc: PageDocument) => {
  apply: (draft: PageRoot) => void
  blocks: string[]
  structure: boolean
  /**
   * Given the page right after this inverse ran (an undo or a batch's rollback): note what it re-created,
   * so older steps that name the elements it replaced find the new ones (`PageSession.live`).
   */
  settle?: (after: PageDocument) => void
  /** Given the page after this inverse ran, how to redo the step; absent when it cannot be redone. */
  redo?: (after: PageDocument) => Redo | null
}

/** Maps a cursor to the cursor of the element that replaced it now (itself when none did). */
type Live = (cursor: string) => string
const same: Live = (cursor) => cursor

/** A cursor's position now, or null when the element can no longer be found. */
function positionOf(doc: PageDocument, id: string, cursor: string, live: Live = same): number | null {
  try {
    return A.getCursorPosition(doc, textPath(id), live(cursor))
  } catch {
    return null
  }
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Which way a re-applied mark grows; link-like marks never grow, as the binding writes them. */
const expandOf = (capabilities: PageCapabilities | null, kind: string, name: string): MarkExpand => {
  const declared = capabilities?.kinds.get(kind)?.marks.find((mark) => mark.key === name)?.expand
  if (declared !== undefined) return declared as MarkExpand
  return ['link', 'mention', 'citation', 'reference'].includes(name) ? 'none' : 'after'
}

const textPath = (id: string) => ['blocks', id, 'richText']


/**
 * Automerge text is a sequence of Unicode scalars, counted in UTF-16 here: a character outside the BMP is
 * one element and two code units, and both units give the same cursor. So a cursor names one or two units.
 */
const widthAt = (text: string, at: number): number => ((text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1)

/** The UTF-16 units of the elements these cursors name that are still in the block's text, each once. */
function unitsOf(doc: PageDocument, id: string, cursors: Iterable<string>, live: Live = same): number[] {
  const text = blockView(doc, id).text
  const units = new Set<number>()
  for (const cursor of new Set([...cursors].map(live))) {
    const at = positionOf(doc, id, cursor)
    // A cursor of a removed element resolves to a neighbour: only an element that is still there counts.
    if (at === null || at >= text.length || A.getCursor(doc, textPath(id), at) !== cursor) continue
    for (let unit = 0; unit < widthAt(text, at); unit += 1) units.add(at + unit)
  }
  return [...units]
}

/** Above this many UTF-16 units a run is a paste: carried through the text's diff, not tracked unit by unit. */
const LONG_RUN = 32

/** A run of text this session wrote (or an undo restored): `index`/`length` in UTF-16 at `heads`. */
interface WrittenRun {
  heads: A.Heads
  index: number
  length: number
  /** A short run's cursors, one per UTF-16 unit, taken while the page was current; null for a long run. */
  cursors: string[] | null
}

/**
 * Typing keeps a cursor per unit (~50 µs each while the page is current). A paste does not: that made a
 * 10,000-unit paste take ~0.5 s to write and ~2 s to undo, and a cursor read on an outdated page costs time
 * in proportion to the text (~1.7 ms each on a 10,000-unit block), so resolving one later is worse.
 */
function writtenRun(doc: PageDocument, id: string, index: number, length: number): WrittenRun {
  const cursors =
    length > LONG_RUN
      ? null
      : // One per UTF-16 unit (iterating a string steps by code point); `unitsOf` folds a pair back together.
        Array.from({ length }, (_, i) => A.getCursor(doc, textPath(id), index + i))
  return { heads: A.getHeads(doc), index, length, cursors }
}

/**
 * Carry UTF-16 intervals `[start, end)` through text patches, applied in order as Automerge emits them: an
 * insertion inside an interval splits it, a deletion removes what it covers. Patches name elements, so a
 * character another origin deleted and retyped is not the original and is not carried.
 */
function carry(intervals: Array<[number, number]>, patches: A.Patch[]): Array<[number, number]> {
  let runs = intervals
  for (const patch of patches) {
    const at = patch.path[patch.path.length - 1]
    if (typeof at !== 'number') continue // a mark: no characters move
    if (patch.action === 'splice') {
      const length = patch.value.length
      runs = runs.flatMap(([start, end]): Array<[number, number]> => {
        if (end <= at) return [[start, end]]
        if (start >= at) return [[start + length, end + length]]
        return [
          [start, at],
          [at + length, end + length],
        ]
      })
    } else if (patch.action === 'del') {
      const length = patch.length ?? 1
      const cut = at + length
      runs = runs.flatMap(([start, end]) => {
        const kept: Array<[number, number]> = []
        if (start < at) kept.push([start, Math.min(end, at)])
        if (end > cut) kept.push([Math.max(start, cut) - length, end - length])
        return kept
      })
    } else {
      throw new Error(`unexpected ${patch.action} patch in page text`)
    }
  }
  return runs
}

/** Where a written run's units are now, as `[start, length]` runs, highest first: one splice each. */
function runsNow(doc: PageDocument, id: string, run: WrittenRun, live: Live = same): Array<[number, number]> {
  if (run.cursors !== null) return runsDescending(unitsOf(doc, id, run.cursors, live))
  const patches = A.diffPath(doc, textPath(id), run.heads, A.getHeads(doc))
  return carry([[run.index, run.index + run.length]], patches)
    .filter(([start, end]) => end > start)
    .map(([start, end]): [number, number] => [start, end - start])
    .sort((a, b) => b[0] - a[0])
}

/** Positions, highest first, as descending runs of consecutive positions: one splice each. */
function runsDescending(positions: number[]): Array<[number, number]> {
  const sorted = [...positions].sort((a, b) => b - a)
  const runs: Array<[number, number]> = []
  for (const at of sorted) {
    const last = runs[runs.length - 1]
    if (last !== undefined && last[0] === at + 1) {
      last[0] = at
      last[1] += 1
    } else runs.push([at, 1])
  }
  return runs
}

/** Heads as the Rust page encodes them: sorted 32-byte hashes, concatenated. Empty means "from the start". */
export function encodeHeads(heads: A.Heads): Uint8Array {
  const sorted = [...heads].sort()
  const out = new Uint8Array(sorted.length * 32)
  sorted.forEach((hex, index) => {
    for (let i = 0; i < 32; i += 1) {
      out[index * 32 + i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
    }
  })
  return out
}

export function decodeHeads(bytes: Uint8Array): A.Heads {
  if (bytes.length % 32 !== 0) throw new Error('a head cursor is a whole number of 32-byte hashes')
  const heads: string[] = []
  for (let offset = 0; offset < bytes.length; offset += 32) {
    heads.push(
      Array.from(bytes.subarray(offset, offset + 32), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join(''),
    )
  }
  return heads
}

/** A structural write waiting in a batch: what to write, and how the sibling index reads after it. */
interface Queued {
  message: string
  write: (draft: PageRoot) => void
  effect: (index: SiblingIndex) => void
}

export class PageSession {
  /** The page as last written. Read it through `current`, which first writes what a batch has queued. */
  private committed: PageDocument
  /** Structural writes (create, move, trash, restore) a batch holds back to write as one change. */
  private queue: Queued[] = []
  /** The blocks the queue makes, for a write that needs to know only whether a block is there. */
  private queuedIds = new Set<string>()
  /** Where blocks stand among their siblings once the queue is applied; made when a queued write needs it. */
  private index: SiblingIndex | null = null
  private readonly undoStack: Inverse[][] = []
  private redoStack: Array<{ steps: Redo[]; writers: ReadonlySet<string | null> }> = []
  /** Which editor wrote each undo step (`as`): an editor that shows part of the page undoes only its own. */
  private readonly writers = new WeakMap<Inverse, string | null>()
  private writer: string | null = null
  private openGroup: Inverse[] | null = null
  private origin: 'local' | 'redo' = 'local'
  private readonly listeners = new Set<(change: PageChange) => void>()
  private readonly beforeRemote = new Set<() => void>()
  private readonly now: () => string
  /** Nesting depth of `batch` (and of a redo, which runs as one): above zero, no undo step closes. */
  private depth = 0
  /** The outermost batch's label, the message of every change it makes. */
  private label: string | null = null
  /** What the outermost batch changed so far: emitted once when it ends. */
  private pending: PageChange | null = null
  /**
   * An undo that puts deleted text back, or a redo that types it again, writes new elements. Each old
   * element's cursor maps to its replacement, so an older step (undo the typing, redo the bold) still finds
   * the characters it named. Kept for short runs (`LONG_RUN`), as their cursors are.
   */
  private readonly aliases = new Map<string, string>()
  private readonly live: Live = (cursor) => {
    let current = cursor
    for (let hops = 0; hops < 1024; hops += 1) {
      const next = this.aliases.get(current)
      if (next === undefined) break
      current = next
    }
    return current
  }

  private alias(old: readonly string[] | null, now: readonly string[] | null): void {
    if (old === null || now === null || old.length !== now.length) return
    old.forEach((cursor, unit) => {
      // From whatever stands for the old element now, so a chain (typed, put back, retyped) stays whole.
      const from = this.live(cursor)
      const replacement = now[unit] as string
      if (from !== replacement) this.aliases.set(from, replacement)
    })
  }

  constructor(doc: PageDocument, options: { now?: () => string } = {}) {
    this.committed = doc
    this.now = options.now ?? (() => new Date().toISOString())
  }

  get doc(): PageDocument {
    return this.current
  }

  /**
   * The page, with a batch's queued writes made first. A run of creations or moves in a batch is one
   * Automerge change and one read of the page's order (page.ts): each change costs more the larger the page
   * is, so five thousand one-block changes took minutes. Anything that reads or replaces the page ends the
   * wait, so nothing can see a page that lacks a queued block, and the index (a copy of the order made at
   * one moment) is dropped at the same time, before a remote change or an undo could make it stale.
   */
  private get current(): PageDocument {
    if (this.queue.length > 0) this.writeQueue()
    return this.committed
  }

  private set current(doc: PageDocument) {
    this.queue = []
    this.queuedIds.clear()
    this.index = null
    this.committed = doc
  }

  private writeQueue(): void {
    const writes = this.queue
    this.queue = []
    this.queuedIds.clear()
    this.index = null
    this.committed = A.change(this.committed, { message: this.label ?? (writes[0] as Queued).message }, (draft) => {
      for (const { write } of writes) write(draft)
    })
  }

  /** The index of the page as the queue will leave it; read from the page once, whoever asks first. */
  private siblings(): SiblingIndex {
    if (this.index === null) {
      this.index = new SiblingIndex(this.committed)
      for (const { effect } of this.queue) effect(this.index)
    }
    return this.index
  }

  /** Hold a structural write until something reads the page, and report the change as `local` would. */
  private defer(entry: Queued, change: Omit<PageChange, 'origin'>): void {
    this.queue.push(entry)
    if (this.index !== null) entry.effect(this.index)
    if (this.origin === 'local' && this.keepHistory) this.redoStack = []
    this.emit({ origin: this.origin, ...change })
  }

  heads(): A.Heads {
    return A.getHeads(this.current)
  }

  /** The changes after `heads` (every change when absent): the bytes a transaction carries. */
  exportSince(heads?: A.Heads): Uint8Array {
    return heads === undefined ? A.save(this.current) : A.saveSince(this.current, heads)
  }

  save(): Uint8Array {
    return A.save(this.current)
  }

  onChange(listener: (change: PageChange) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Runs before remote bytes are applied. A view holding the person's unwritten edits writes them here, as
   * local operations, so they are on the page (and the undo stack) before the remote change merges.
   */
  onBeforeRemote(listener: () => void): () => void {
    this.beforeRemote.add(listener)
    return () => this.beforeRemote.delete(listener)
  }

  private emit(change: PageChange): void {
    if (this.pending !== null) {
      for (const id of change.blocks) this.pending.blocks.add(id)
      this.pending.structure ||= change.structure
      return
    }
    // Every listener is told, whatever an earlier one does: a listener that threw would otherwise keep the
    // ones registered after it (the one that sends the page) from ever hearing of a change already made.
    // The first error is thrown once all have heard.
    let failure: { error: unknown } | undefined
    for (const listener of [...this.listeners]) {
      try {
        listener(change)
      } catch (error) {
        failure ??= { error }
      }
    }
    if (failure !== undefined) throw failure.error
  }

  private refuseInBatch(what: string): void {
    if (this.depth > 0) throw new Error(`${what} cannot run inside a batch`)
  }

  /**
   * Bytes another owner made: a pull, a bootstrap, or a peer. Not an authored edit, so never on the undo
   * stack; it closes the open undo group.
   */
  importRemote(bytes: Uint8Array): void {
    this.refuseInBatch('importRemote')
    if (bytes.length === 0) return
    for (const listener of this.beforeRemote) listener()
    const before = A.getHeads(this.current)
    this.current = A.loadIncremental(this.current, bytes)
    // Bytes this page already held (an echo, a repeated pull) change nothing and end no undo step.
    const after = A.getHeads(this.current)
    if (after.length === before.length && after.every((head) => before.includes(head))) return
    this.closeGroup()
    const patches = A.diff(this.current, before, A.getHeads(this.current))
    // Heads that moved with nothing to draw are still announced: a host that follows the heads (the one that
    // sends the page) must not be left behind them, or it would send another client's change as its own.
    if (patches.length === 0) {
      this.emit({ origin: 'remote', blocks: new Set(), structure: false })
      return
    }
    const blocks = new Set<string>()
    let structure = false
    for (const patch of patches) {
      const [root, id, key] = patch.path
      if (root !== 'blocks') continue
      if (typeof id === 'string') blocks.add(id)
      if (key === undefined || key === 'parentId' || key === 'orderKey' || key === 'trashedAt') {
        structure = true
      }
    }
    this.emit({ origin: 'remote', blocks, structure })
  }

  /** Ends the current undo step: the next local edit starts a new one. Inside a batch, nothing closes. */
  closeGroup(): void {
    if (this.depth > 0) return
    if (this.openGroup !== null && this.openGroup.length > 0) {
      this.undoStack.push(this.openGroup)
    }
    this.openGroup = null
  }

  get canUndo(): boolean {
    return (this.openGroup?.length ?? 0) > 0 || this.undoStack.length > 0
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0
  }

  private local(
    message: string,
    fn: (draft: PageRoot) => void,
    change: Omit<PageChange, 'origin'>,
  ): void {
    this.current = A.change(this.current, { message: this.label ?? message }, fn)
    if (this.origin === 'local' && this.keepHistory) this.redoStack = []
    this.emit({ origin: this.origin, ...change })
  }

  insertText(id: string, index: number, text: string): void {
    if (text.length === 0) return
    const left = index > 0 ? A.getCursor(this.current, textPath(id), index - 1) : null
    this.local('insert text', (d) => editText(d, id, index, 0, text), {
      blocks: new Set([id]),
      structure: false,
    })
    // Undo removes exactly the elements written here, wherever they are by then.
    const written = writtenRun(this.current, id, index, text.length)
    this.record((doc) => {
      const runs = runsNow(doc, id, written, this.live)
      return {
        apply: (draft) => {
          for (const [at, length] of runs) editText(draft, id, at, length, '')
        },
        blocks: [id],
        structure: false,
        // Back after the character it followed (or first), wherever that is now; the new characters
        // stand for the old ones from then on.
        redo: () => (session) => {
          const size = blockView(session.doc, id).text.length
          const after = left === null ? -1 : (positionOf(session.doc, id, left, this.live) ?? size - 1)
          const at = Math.min(after + 1, size)
          session.insertText(id, at, text)
          if (written.cursors !== null) this.alias(written.cursors, writtenRun(session.doc, id, at, text.length).cursors)
        },
      }
    })
  }

  /**
   * Makes block `id`'s text read `target` by writing only the stretch that differs (`textEdit`: one splice,
   * never through half a surrogate pair). What is common at either end is not touched, so marks over it,
   * other people's concurrent typing and the cursor stay where they are. True when anything was written.
   */
  setText(id: string, target: string): boolean {
    const edit = textEdit(blockView(this.current, id).text, target)
    if (edit === null) return false
    this.deleteText(id, edit.index, edit.remove)
    this.insertText(id, edit.index, edit.insert)
    return true
  }

  deleteText(id: string, index: number, length: number): void {
    if (length <= 0) return
    const was = blockView(this.current, id)
    const before = was.text
    const removed = before.slice(index, index + length)
    // The marks over the removed run, relative to it: the undo puts them back with the text.
    const removedMarks = marksOf(this.current, id)
      .filter((mark) => mark.end > index && mark.start < index + length)
      .map((mark) => ({
        name: mark.name,
        value: mark.value,
        start: Math.max(mark.start, index) - index,
        end: Math.min(mark.end, index + length) - index,
      }))
    // The restore goes back between the deleted run's neighbours: after the left one, or, when the run
    // started the text, before the right one, so text another origin later put at the start stays first.
    const left = index > 0 ? A.getCursor(this.current, textPath(id), index - 1) : null
    const right = index + length < before.length ? A.getCursor(this.current, textPath(id), index + length) : null
    // The removed elements, so the ones an undo writes back stand for them (a short run only).
    const gone = writtenRun(this.current, id, index, length).cursors
    this.local('delete text', (d) => editText(d, id, index, length, ''), {
      blocks: new Set([id]),
      structure: false,
    })
    this.record((doc) => {
      const position = (cursor: string | null): number | null =>
        cursor === null ? null : positionOf(doc, id, cursor, this.live)
      const size = blockView(doc, id).text.length
      const afterLeft = position(left)
      const beforeRight = position(right)
      let at = afterLeft !== null ? afterLeft + 1 : (beforeRight ?? (left === null ? 0 : size))
      at = Math.min(at, size)
      // Marks the kind held then; another origin's conversion since may not allow them (code allows none).
      const sameKind = blockView(doc, id).kind === was.kind
      let restored: WrittenRun | null = null
      return {
        apply: (draft) => {
          editText(draft, id, at, 0, removed)
          if (!sameKind) return
          for (const mark of removedMarks) {
            setMark(draft, id, at + mark.start, at + mark.end, mark.name, mark.value, expandOf(null, was.kind, mark.name))
          }
        },
        blocks: [id],
        structure: false,
        settle: (after) => {
          restored = writtenRun(after, id, at, removed.length)
          this.alias(gone, restored.cursors)
        },
        // Delete exactly the elements the undo put back, run by run (one run when nothing came between).
        redo: (after) => {
          const back = restored ?? writtenRun(after, id, at, removed.length)
          return (session) => {
            for (const [from, count] of runsNow(session.doc, id, back, this.live)) {
              session.deleteText(id, from, count)
            }
          }
        },
      }
    })
  }

  /** Apply (`value`) or clear (`null`) a mark over UTF-16 range `start..end`. */
  setMark(
    id: string,
    start: number,
    end: number,
    name: string,
    value: string | true | null,
    expand: MarkExpand,
  ): void {
    if (end <= start) return
    const before = marksOf(this.current, id)
      .filter((mark) => mark.name === name && mark.end > start && mark.start < end)
      .map((mark) => ({
        start: Math.max(mark.start, start),
        end: Math.min(mark.end, end),
        value: mark.value,
      }))
    const cursorAt = (at: number) => A.getCursor(this.current, textPath(id), at)
    const span = { from: cursorAt(start), to: cursorAt(end - 1) }
    const prior = before.map((mark) => ({
      from: cursorAt(mark.start),
      to: cursorAt(mark.end - 1),
      value: mark.value,
    }))
    this.local('mark', (d) => setMark(d, id, start, end, name, value, expand), {
      blocks: new Set([id]),
      structure: false,
    })
    this.record((doc) => {
      const position = (cursor: string) => A.getCursorPosition(doc, textPath(id), this.live(cursor))
      return {
        apply: (draft) => {
          setMark(draft, id, position(span.from), position(span.to) + 1, name, null, expand)
          for (const mark of prior) {
            setMark(draft, id, position(mark.from), position(mark.to) + 1, name, mark.value, expand)
          }
        },
        blocks: [id],
        structure: false,
        redo: () => (session) => {
          const from = positionOf(session.doc, id, span.from, this.live)
          const to = positionOf(session.doc, id, span.to, this.live)
          if (from !== null && to !== null && to >= from) session.setMark(id, from, to + 1, name, value, expand)
        },
      }
    })
  }

  /**
   * Several marks over one block as one write and one undo step: what `setMark` does for each, but the block's
   * marks are read once (not once per mark, which is quadratic in the marks a block carries) and the page is
   * written once. A span that ends before it starts is skipped.
   */
  setMarks(
    id: string,
    spans: ReadonlyArray<{ start: number; end: number; name: string; value: string | true | null; expand: MarkExpand }>,
  ): void {
    const wanted = spans.filter((span) => span.end > span.start)
    if (wanted.length === 0) return
    const existing = marksOf(this.current, id)
    const cursorAt = (at: number) => A.getCursor(this.current, textPath(id), at)
    const entries = wanted.map((span) => ({
      span,
      from: cursorAt(span.start),
      to: cursorAt(span.end - 1),
      prior:
        existing.length === 0
          ? []
          : existing
              .filter((mark) => mark.name === span.name && mark.end > span.start && mark.start < span.end)
              .map((mark) => ({
                from: cursorAt(Math.max(mark.start, span.start)),
                to: cursorAt(Math.min(mark.end, span.end) - 1),
                value: mark.value,
              })),
    }))
    this.local(
      'mark',
      (d) => {
        for (const { span } of entries) setMark(d, id, span.start, span.end, span.name, span.value, span.expand)
      },
      { blocks: new Set([id]), structure: false },
    )
    this.record((doc) => {
      const position = (cursor: string) => A.getCursorPosition(doc, textPath(id), this.live(cursor))
      return {
        apply: (draft) => {
          // Last written, first undone: what each span found is what it gives back.
          for (const entry of [...entries].reverse()) {
            setMark(draft, id, position(entry.from), position(entry.to) + 1, entry.span.name, null, entry.span.expand)
            for (const mark of entry.prior) {
              setMark(draft, id, position(mark.from), position(mark.to) + 1, entry.span.name, mark.value, entry.span.expand)
            }
          }
        },
        blocks: [id],
        structure: false,
        redo: () => (session) => {
          const again = entries.flatMap((entry) => {
            const from = positionOf(session.doc, id, entry.from, this.live)
            const to = positionOf(session.doc, id, entry.to, this.live)
            return from !== null && to !== null && to >= from ? [{ ...entry.span, start: from, end: to + 1 }] : []
          })
          session.setMarks(id, again)
        },
      }
    })
  }

  createBlock(id: string, block: NewBlock, parent: string | null, placement: Placement): void {
    if (this.depth > 0) {
      const index = this.siblings()
      if (index.has(id)) throw new Error(`block ${id} exists`)
      if (parent !== null && !index.has(parent)) throw new Error(`parent ${parent} is not in the page`)
      const orderKey = index.keyFor(parent, placement)
      this.queuedIds.add(id)
      this.defer(
        {
          message: 'create block',
          write: (draft) => writeNewBlock(draft, id, block, parent, orderKey),
          effect: (read) => read.set(id, parent, orderKey, false),
        },
        { blocks: new Set([id]), structure: true },
      )
    } else {
      // The change starts on `this.current` and this is its only write, so the scan may read it (page.ts).
      const base = this.current
      this.local('create block', (d) => createBlock(d, id, block, parent, placement, base), {
        blocks: new Set([id]),
        structure: true,
      })
    }
    // A block is never removed (admission refuses it): undoing its creation parks it, redo brings it back.
    this.record(() => ({
      apply: (draft) => trashBlock(draft, id, this.now()),
      blocks: [id],
      structure: true,
      redo: () => (session) => session.restoreBlock(id),
    }))
  }

  moveBlock(id: string, parent: string | null, placement: Placement): void {
    let was: Place
    let wrote: Place
    if (this.depth > 0) {
      const index = this.siblings()
      const row = index.row(id)
      if (row === undefined) throw new Error(`block ${id} is not in the page`)
      if (parent !== null && index.inside(parent, id)) throw new Error(`cannot move ${id} into its own subtree`)
      was = { parent: row.parent, orderKey: row.orderKey }
      wrote = { parent, orderKey: index.keyFor(parent, placement, id) }
      this.defer(
        {
          message: 'move block',
          write: (draft) => writePlace(draft, id, wrote),
          effect: (read) => read.set(id, wrote.parent, wrote.orderKey, row.trashed),
        },
        { blocks: new Set([id]), structure: true },
      )
    } else {
      was = blockView(this.current, id)
      const base = this.current
      this.local('move block', (d) => moveBlock(d, id, parent, placement, base), {
        blocks: new Set([id]),
        structure: true,
      })
      wrote = blockView(this.current, id)
    }
    this.recordPlacement(id, was, wrote)
  }

  /** Undo of a placement puts `was` back unless someone moved the block since; redo puts `wrote` back. */
  private recordPlacement(id: string, was: Place, wrote: Place): void {
    this.record((doc) => {
      const now = blockView(doc, id)
      // Someone else moved it since: their move stands.
      const untouched = now.parent === wrote.parent && now.orderKey === wrote.orderKey
      return {
        apply: (draft) => {
          if (untouched) writePlace(draft, id, was)
        },
        blocks: [id],
        structure: true,
        redo: () => (untouched ? (session) => session.place(id, wrote) : null),
      }
    })
  }

  /** Redo of a move: the exact place it had, if that parent still exists and is not inside the block. */
  private place(id: string, to: Place): void {
    const doc = this.current
    if (to.parent !== null && doc.blocks[to.parent] === undefined) return
    for (let cursor = to.parent, hops = 0; cursor !== null; hops += 1) {
      if (cursor === id || hops > Object.keys(doc.blocks).length) return
      cursor = scalar(doc.blocks[cursor]?.parentId)
    }
    const was = blockView(doc, id)
    this.local('move block', (d) => writePlace(d, id, to), { blocks: new Set([id]), structure: true })
    this.recordPlacement(id, was, blockView(this.current, id))
  }

  trashBlock(id: string): void {
    this.setTrashed(id, true)
    this.record(() => ({
      apply: (draft) => restoreBlock(draft, id),
      blocks: [id],
      structure: true,
      redo: () => (session) => session.trashBlock(id),
    }))
  }

  /** Bring a trashed block (and the subtree under it) back into reading order. */
  restoreBlock(id: string): void {
    if (!this.isTrashed(id)) return
    this.setTrashed(id, false)
    this.record(() => ({
      apply: (draft) => trashBlock(draft, id, this.now()),
      blocks: [id],
      structure: true,
      redo: () => (session) => session.restoreBlock(id),
    }))
  }

  /** Whether the block is parked, as the queued writes leave it (a block that is not there is refused). */
  private isTrashed(id: string): boolean {
    if (this.queue.length === 0) return blockView(this.committed, id).trashed
    const row = this.siblings().row(id)
    if (row === undefined) throw new Error(`block ${id} is not in the page`)
    return row.trashed
  }

  /** Park a block, or bring it back; in a batch the write waits with the others. */
  private setTrashed(id: string, trashed: boolean): void {
    const change = { blocks: new Set([id]), structure: true }
    if (this.depth === 0) {
      const message = trashed ? 'trash block' : 'restore block'
      this.local(message, (d) => (trashed ? trashBlock(d, id, this.now()) : restoreBlock(d, id)), change)
      return
    }
    // Whether the block is there is all a trash or restore asks of the page: the index (a read of the whole
    // page) is made only if something else needs it, and replays this write when it is.
    const there = this.index !== null ? this.index.has(id) : this.committed.blocks[id] !== undefined || this.queuedIds.has(id)
    if (!there) throw new Error(`block ${id} is not in the page`)
    const at = this.now()
    this.defer(
      {
        message: trashed ? 'trash block' : 'restore block',
        write: (draft) => (trashed ? trashBlock(draft, id, at) : restoreBlock(draft, id)),
        effect: (read) => {
          const now = read.row(id)
          if (now !== undefined) read.set(id, now.parent, now.orderKey, trashed)
        },
      },
      change,
    )
  }

  /**
   * Convert a block to another kind, with attributes the target needs (a heading's `level`), as one undo
   * step. Only a conversion the registry declares is made (`conversion_not_allowed` otherwise); a literal
   * target (code) clears the block's marks, and undo puts them back. The text object is kept.
   */
  changeKind(
    id: string,
    kind: string,
    capabilities: PageCapabilities,
    attrs: Record<string, unknown> = {},
  ): void {
    const view = blockView(this.current, id)
    if (view.kind === kind) {
      this.setAttrs(id, attrs, capabilities)
      return
    }
    const rule = conversionFor(capabilities, view.kind, kind)
    checkAttrs(capabilities, view.kind, kind, attrs)
    for (const field of capabilities.kinds.get(kind)?.fields ?? []) {
      if (field.required && attrs[field.name] === undefined && view.attrs[field.name] === undefined) {
        throw new PageEditError('field_required', `${kind} needs ${field.name}`)
      }
    }
    const dropped = rule.keepsMarks
      ? []
      : marksOf(this.current, id).map((mark) => ({
          ...mark,
          from: A.getCursor(this.current, textPath(id), mark.start),
          to: A.getCursor(this.current, textPath(id), mark.end - 1),
        }))
    const prior = Object.fromEntries(Object.keys(attrs).map((name) => [name, view.attrs[name] ?? null]))
    this.closeGroup()
    this.local(
      'change kind',
      (d) => {
        setKind(d, id, kind)
        for (const [name, value] of Object.entries(attrs)) setAttr(d, id, name, value)
        for (const mark of dropped) setMark(d, id, mark.start, mark.end, mark.name, null, 'none')
      },
      { blocks: new Set([id]), structure: false },
    )
    this.record((doc) => {
      const now = blockView(doc, id)
      // Another origin converted it since: their kind stands, and so do the attributes they wrote.
      const untouched = now.kind === kind
      return {
        apply: (draft) => {
          if (!untouched) return
          setKind(draft, id, view.kind)
          for (const [name, value] of Object.entries(prior)) {
            if (sameValue(now.attrs[name], attrs[name])) setAttr(draft, id, name, value)
          }
          for (const mark of dropped) {
            const from = positionOf(doc, id, mark.from, this.live)
            const to = positionOf(doc, id, mark.to, this.live)
            if (from === null || to === null || to < from) continue
            setMark(draft, id, from, to + 1, mark.name, mark.value, expandOf(capabilities, view.kind, mark.name))
          }
        },
        blocks: [id],
        structure: false,
        redo: () => (untouched ? (session) => session.changeKind(id, kind, capabilities, attrs) : null),
      }
    })
    this.closeGroup()
  }

  /**
   * Set a checklist's per-line flags (storage of its `items`, which the registration declares editable),
   * as one undo step. `flags` is read against the block's lines: missing entries are unchecked, extra
   * ones are ignored. Undo puts back each flag this step changed that nobody has changed since.
   */
  setChecked(id: string, flags: readonly boolean[]): void {
    const view = blockView(this.current, id)
    if (view.kind !== 'checklist') {
      throw new PageEditError('field_not_editable', `${view.kind} has no checked items`)
    }
    const before = checkedFlags(view)
    const next = before.map((_, index) => flags[index] === true)
    const changed = next.flatMap((flag, index) => (flag === before[index] ? [] : [index]))
    if (changed.length === 0) return
    if (this.keepHistory) this.closeGroup()
    this.local('set checked', (d) => writeFlags(d, id, next), { blocks: new Set([id]), structure: false })
    this.record((doc) => {
      const now = checkedFlags(blockView(doc, id))
      const ours = changed.filter((index) => now[index] === next[index])
      return {
        apply: (draft) => {
          const current = draftFlags(draft, id)
          for (const index of ours) if (index < current.length) current[index] = before[index] as boolean
          writeFlags(draft, id, current)
        },
        blocks: [id],
        structure: false,
        redo: () =>
          ours.length === 0
            ? null
            : (session) => {
                const flagsNow = checkedFlags(blockView(session.doc, id))
                for (const index of ours) if (index < flagsNow.length) flagsNow[index] = next[index] as boolean
                session.setChecked(id, flagsNow)
              },
      }
    })
    if (this.keepHistory) this.closeGroup()
  }

  /** Write attributes the block's kind declares editable (`null` clears one), as one undo step. */
  setAttrs(id: string, attrs: Record<string, unknown>, capabilities: PageCapabilities): void {
    const view = blockView(this.current, id)
    checkAttrs(capabilities, view.kind, view.kind, attrs)
    const changed = Object.entries(attrs).filter(([name, value]) => !sameValue(view.attrs[name], value))
    if (changed.length === 0) return
    const prior = Object.fromEntries(changed.map(([name]) => [name, view.attrs[name] ?? null]))
    this.closeGroup()
    this.local(
      'set attributes',
      (d) => {
        for (const [name, value] of changed) setAttr(d, id, name, value)
      },
      { blocks: new Set([id]), structure: false },
    )
    this.record((doc) => {
      const now = blockView(doc, id)
      const ours = changed.filter(([name, value]) => sameValue(now.attrs[name], value))
      return {
        apply: (draft) => {
          for (const [name] of ours) setAttr(draft, id, name, prior[name])
        },
        blocks: [id],
        structure: false,
        redo: () =>
          ours.length === 0 ? null : (session) => session.setAttrs(id, Object.fromEntries(ours), capabilities),
      }
    })
    this.closeGroup()
  }

  private record(inverse: Inverse): void {
    if (!this.keepHistory) return
    this.openGroup ??= []
    this.writers.set(inverse, this.writer)
    this.openGroup.push(inverse)
  }

  private keepHistory = true

  /**
   * Runs `run` so that what it writes is on the page, and sent, but is no step to undo or redo: a state the
   * page is made to show (a task's status from its register), not something the person did. Today it
   * covers a checklist's flags.
   */
  untracked(run: () => void): void {
    const was = this.keepHistory
    this.keepHistory = false
    try {
      run()
    } finally {
      this.keepHistory = was
    }
  }

  /**
   * Run `fn` as editor `tag`: the undo steps it records are that editor's. A view of part of the page
   * (a card, a slide) tags what it writes with its slice and undoes only steps that carry the tag; one that
   * shows the whole page writes untagged and may undo any.
   */
  as<T>(tag: string | null, fn: () => T): T {
    const was = this.writer
    this.writer = tag
    try {
      return fn()
    } finally {
      this.writer = was
    }
  }

  /** The editors that wrote the next undo step (null: untagged); null when there is nothing to undo. */
  undoWriters(): ReadonlySet<string | null> | null {
    const group = (this.openGroup?.length ?? 0) > 0 ? this.openGroup : this.undoStack.at(-1)
    if (group === null || group === undefined) return null
    return new Set(group.map((step) => this.writers.get(step) ?? null))
  }

  /** The editors that wrote the steps the next redo would perform; null when there is nothing to redo. */
  redoWriters(): ReadonlySet<string | null> | null {
    return this.redoStack.at(-1)?.writers ?? null
  }

  /** Revert this session's last undo step, and nothing another origin wrote. */
  undo(): boolean {
    this.refuseInBatch('undo')
    this.closeGroup()
    const group = this.undoStack.pop()
    if (group === undefined) return false
    const writers = new Set(group.map((step) => this.writers.get(step) ?? null))
    const blocks = new Set<string>()
    let structure = false
    const redos: Redo[] = []
    // Newest first, each resolved against the document as it is now (after any remote commits and after
    // the steps already undone), so every cursor lands where its element is.
    for (const step of [...group].reverse()) {
      const resolved = step(this.current)
      this.current = A.change(this.current, { message: 'undo' }, resolved.apply)
      resolved.settle?.(this.current)
      const redo = resolved.redo?.(this.current)
      if (redo) redos.push(redo)
      resolved.blocks.forEach((id) => blocks.add(id))
      structure ||= resolved.structure
    }
    // Redone oldest first, the order they were first done in.
    if (redos.length > 0) this.redoStack.push({ steps: redos.reverse(), writers })
    this.emit({ origin: 'undo', blocks, structure })
    return true
  }

  /** Re-perform the last undone step, as the person's own edit again (one undo step). */
  redo(): boolean {
    this.refuseInBatch('redo')
    this.closeGroup()
    const group = this.redoStack.pop()
    if (group === undefined) return false
    this.origin = 'redo'
    try {
      // As one group: a step that closes its own (a kind change) must not split the redo in two.
      this.grouped(null, false, () => {
        for (const step of group.steps) step(this)
      })
    } finally {
      this.origin = 'local'
    }
    return true
  }

  /**
   * Run `fn`'s named operations as one undo step, reported as one `onChange` when the outermost batch ends.
   * Every change it makes carries `label` as its message. Batches nest; only the outermost one closes the
   * step. If `fn` throws, what it wrote is reverted (as further changes: history only grows) and the error
   * is rethrown; the redo stack is left as it was. `fn` must be synchronous, and may not import remote
   * bytes, undo, redo or replace the document.
   *
   * With `joinPrevious`, the batch joins the undo step still open (the typing just before a grammar step,
   * until a pause, `closeGroup` or remote bytes close it), so one undo reverts both; with no step open it
   * starts its own. `keepOpen` lets the next part of a gesture (the language
   * typed after a code fence) join it; the default still closes the step.
   * A failed batch reverts only its own writes; the step it joined keeps what it had.
   */
  batch<T>(label: string, fn: (session: PageSession) => T, options: { joinPrevious?: boolean; keepOpen?: boolean } = {}): T {
    return this.grouped(label, options.joinPrevious === true, () => {
      const result = fn(this)
      if (typeof (result as { then?: unknown } | null)?.then === 'function') {
        throw new TypeError('a batch is synchronous: its function returned a promise')
      }
      return result
    }, options.keepOpen)
  }

  private grouped<T>(label: string | null, join: boolean, fn: () => T, keepOpen = false): T {
    const outer = this.depth === 0
    if (outer) {
      // What another editor wrote is its own step, however soon after.
      const last = this.openGroup?.at(-1)
      if (!join || (last !== undefined && (this.writers.get(last) ?? null) !== this.writer)) this.closeGroup()
      this.label = label
      this.pending = { origin: this.origin, blocks: new Set(), structure: false }
    }
    const redoBefore = this.redoStack
    const from = this.openGroup?.length ?? 0
    this.depth += 1
    let done = false
    try {
      const result = fn()
      done = true
      return result
    } finally {
      this.depth -= 1
      try {
        if (!done) this.rollback(from)
      } finally {
        if (!done && outer) this.redoStack = redoBefore
        if (outer) this.endOuter(done, keepOpen)
      }
    }
  }

  /**
   * The end of the outermost batch: what it queued is written (under its label, before anything can read the
   * page and write it under none), and what it changed is announced. Each step runs whatever the one before
   * it did, so a failure in one cannot leave the batch open or what was written unannounced.
   */
  private endOuter(done: boolean, keepOpen: boolean): void {
    try {
      if (this.queue.length > 0) this.writeQueue()
    } finally {
      const change = this.pending as PageChange
      this.pending = null
      this.label = null
      if (!done || !keepOpen) this.closeGroup()
      if (change.blocks.size > 0 || change.structure) this.emit(change)
    }
  }

  /** Revert the open group's steps from `from` on, newest first, and forget them. */
  private rollback(from: number): void {
    const steps = this.openGroup?.splice(from) ?? []
    for (const step of steps.reverse()) {
      const resolved = step(this.current)
      this.current = A.change(this.current, { message: 'rollback' }, resolved.apply)
      resolved.settle?.(this.current)
      this.emit({ origin: this.origin, blocks: new Set(resolved.blocks), structure: resolved.structure })
    }
  }

  /**
   * Split a block's text at UTF-16 offset `at`: the text after it (with its marks, and a checklist's flags
   * when the new block is a checklist too) becomes block `newId`, of `options.kind` (a paragraph unless
   * named) with `options.attrs`, placed where Enter puts it: the first child when the block has children,
   * otherwise its next sibling. One undo step. Refused (`PageEditError`) for a kind without text, a
   * trashed block, an offset outside the text or inside a surrogate pair, and attributes the new kind does
   * not accept.
   */
  splitBlock(
    id: string,
    at: number,
    newId: string,
    capabilities: PageCapabilities,
    options: { kind?: string; attrs?: Record<string, unknown> } = {},
  ): void {
    const view = blockView(this.current, id)
    if (view.trashed) throw new PageEditError('block_trashed', `${id} is in the trash`)
    textKind(capabilities, view.kind)
    const kind = options.kind ?? 'paragraph'
    textKind(capabilities, kind)
    const attrs = options.attrs ?? {}
    checkAttrs(capabilities, kind, kind, attrs)
    for (const field of capabilities.kinds.get(kind)?.fields ?? []) {
      if (field.required && attrs[field.name] === undefined) {
        throw new PageEditError('field_required', `${kind} needs ${field.name}`)
      }
    }
    if (!Number.isInteger(at) || at < 0 || at > view.text.length || insidePair(view.text, at)) {
      throw new PageEditError('offset_out_of_range', `${at} is not a place in ${id}'s text`)
    }
    if (this.current.blocks[newId] !== undefined) throw new Error(`block ${newId} exists`)
    const tail = view.text.slice(at)
    const tailMarks = marksOf(this.current, id)
      .filter((mark) => mark.end > at && accepts(capabilities, kind, mark.name))
      .map((mark) => ({ ...mark, start: Math.max(mark.start, at) - at, end: mark.end - at }))
    const place: { parent: string | null; placement: Placement } = visibleChildren(this.current, id).length > 0
      ? { parent: id, placement: { at: 'first' } }
      : { parent: view.parent, placement: { at: 'after', block: id } }
    const flags = view.kind === 'checklist' ? checkedFlags(view) : null
    const line = view.text.slice(0, at).split('\n').length - 1
    // At a line's start the whole line moves, flag and all; inside it, the moved part starts unchecked.
    const lineStart = at === 0 || view.text[at - 1] === '\n'
    this.grouped('split block', false, () => {
      this.createBlock(newId, { kind, text: tail, attrs }, place.parent, place.placement)
      for (const mark of tailMarks) {
        this.setMark(newId, mark.start, mark.end, mark.name, mark.value, expandOf(capabilities, kind, mark.name))
      }
      if (flags !== null && kind === 'checklist') {
        this.setChecked(newId, [lineStart ? (flags[line] ?? false) : false, ...flags.slice(line + 1)])
      }
      if (tail.length > 0) this.deleteText(id, at, tail.length)
      if (flags !== null) {
        const kept = flags.slice(0, line + 1)
        if (lineStart) kept[line] = false
        this.setChecked(id, kept)
      }
    })
  }

  /**
   * Append block `id`'s text (with the marks `into`'s kind accepts, and a checklist's flags) to the end of
   * `into`, move `id`'s children to its place, and trash it: Backspace at a block's start, as one undo step.
   * Returns the UTF-16 offset in `into` where `id`'s text begins (where the caret goes). Refused for a
   * kind without text, a trashed block, and an `into` inside `id`'s own subtree.
   */
  joinBlocks(id: string, into: string, capabilities: PageCapabilities): number {
    if (id === into) throw new Error('a block cannot be joined into itself')
    const source = blockView(this.current, id)
    const target = blockView(this.current, into)
    if (source.trashed || target.trashed) {
      throw new PageEditError('block_trashed', `${source.trashed ? id : into} is in the trash`)
    }
    textKind(capabilities, source.kind)
    textKind(capabilities, target.kind)
    const bound = Object.keys(this.current.blocks).length
    for (let cursor = target.parent, hops = 0; cursor !== null && hops <= bound; hops += 1) {
      if (cursor === id) throw new PageEditError('join_into_own_subtree', `${into} is inside ${id}`)
      cursor = scalar(this.current.blocks[cursor]?.parentId)
    }
    const offset = target.text.length
    const end = offset + source.text.length
    const marks = marksOf(this.current, id).filter((mark) => accepts(capabilities, target.kind, mark.name))
    const children = visibleChildren(this.current, id)
    this.grouped('join blocks', false, () => {
      if (source.text.length > 0) {
        this.insertText(into, offset, source.text)
        // A mark that ends `into` and grows over what follows it is not the joined text's.
        const grown = new Set(
          marksOf(this.current, into)
            .filter((mark) => mark.end > offset && mark.start < end)
            .map((mark) => mark.name),
        )
        for (const name of grown) {
          this.setMark(into, offset, end, name, null, expandOf(capabilities, target.kind, name))
        }
        for (const mark of marks) {
          const expand = expandOf(capabilities, target.kind, mark.name)
          this.setMark(into, offset + mark.start, offset + mark.end, mark.name, mark.value, expand)
        }
      }
      if (target.kind === 'checklist') {
        const intoFlags = checkedFlags(target)
        const sourceFlags = source.kind === 'checklist' ? checkedFlags(source) : []
        // The source's first line continues `into`'s last one, which keeps its own flag.
        this.setChecked(into, intoFlags.length === 0 ? sourceFlags : [...intoFlags, ...sourceFlags.slice(1)])
      }
      for (const child of children) this.moveBlock(child, source.parent, { at: 'before', block: id })
      this.trashBlock(id)
    })
    return offset
  }

  /**
   * A new block `newId` of `kind`, with `attrs`, as one undo step: the next sibling of `after` (the page's
   * first block when `after` is null). `replace` names a block the insert takes the place of (the empty
   * line a slash command was typed on): it is trashed in the same step, and its children follow the new
   * block. Refused (`PageEditError`) for a kind this binding cannot edit, attributes the kind does not
   * accept or a required one missing, a trashed `after` or `replace`, and a `replace` of a kind this binding
   * cannot edit: a slash insert must not remove content the person can neither see as text nor restore here.
   * (Admission itself accepts trashing any block; this is the client's rule.)
   */
  insertBlock(
    newId: string,
    kind: string,
    capabilities: PageCapabilities,
    options: { attrs?: Record<string, unknown>; after: string | null; replace?: string; slice?: PageSliceSpec },
  ): void {
    const capability = capabilities.kinds.get(kind)
    if (capability === undefined) throw new PageEditError('kind_unregistered', `${kind} is not registered`)
    if (!capability.editable) throw new PageEditError('kind_not_editable', `${kind} blocks are read-only here`)
    // Where it goes in the slice its view shows, so the view shows it (`scopePlace`).
    const place = scopePlace(this.current, options.slice, kind, {
      parent: options.after === null ? null : blockView(this.current, options.after).parent,
      placement: options.after === null ? { at: 'first' } : { at: 'after', block: options.after },
      attrs: options.attrs,
    })
    const attrs = place.attrs ?? {}
    // Created here, so an immutable field (a transclusion's `source`) is set now or never.
    checkNewAttrs(capabilities, kind, attrs)
    for (const field of capability.fields) {
      if (field.required && attrs[field.name] === undefined) {
        throw new PageEditError('field_required', `${kind} needs ${field.name}`)
      }
    }
    for (const id of [options.after, options.replace]) {
      if (id != null && blockView(this.current, id).trashed) {
        throw new PageEditError('block_trashed', `${id} is in the trash`)
      }
    }
    if (options.replace !== undefined) {
      // Taking a block's place trashes it: only a block the person can edit here, never one drawn read-only.
      const replaced = blockView(this.current, options.replace).kind
      if (capabilities.kinds.get(replaced)?.editable !== true) {
        throw new PageEditError('kind_not_editable', `${replaced} blocks are read-only here`)
      }
    }
    if (this.current.blocks[newId] !== undefined) throw new Error(`block ${newId} exists`)
    const { parent, placement } = place
    const replaced = options.replace
    const children = replaced === undefined ? [] : visibleChildren(this.current, replaced)
    this.grouped('insert block', false, () => {
      this.createBlock(newId, { kind, attrs }, parent, placement)
      if (replaced === undefined) return
      let last = newId
      for (const child of children) {
        this.moveBlock(child, parent, { at: 'after', block: last })
        last = child
      }
      this.trashBlock(replaced)
    })
  }

  /** An anchor for the caret at UTF-16 offset `index` of `block`'s text (clamped to the text). */
  captureCursor(block: string, index: number): CursorAnchor {
    const text = blockView(this.current, block).text
    const at = Math.max(0, Math.min(Math.trunc(index), text.length))
    return { block, cursor: at === 0 ? null : A.getCursor(this.current, textPath(block), at - 1) }
  }

  /**
   * Where an anchored caret is now: after its left character, or, when that character was deleted, where
   * it stood. Text anyone inserts at the caret goes after it. Null when the block is gone or in the trash.
   */
  resolveCursor(anchor: CursorAnchor): { block: string; index: number } | null {
    if (this.current.blocks[anchor.block] === undefined) return null
    const view = blockView(this.current, anchor.block)
    if (view.trashed) return null
    if (anchor.cursor === null) return { block: anchor.block, index: 0 }
    // A character an undo put back stands for the one the anchor named.
    const cursor = this.live(anchor.cursor)
    const at = positionOf(this.current, anchor.block, cursor)
    if (at === null) return null
    const present = at < view.text.length && A.getCursor(this.current, textPath(anchor.block), at) === cursor
    return { block: anchor.block, index: present ? at + widthAt(view.text, at) : at }
  }

  /**
   * Replace the page with another document, forgetting both undo stacks: re-importing a draft, which must
   * not be undoable. Listeners get one `reset` change naming every block of both pages. For a page only
   * this client holds: the new document is not a descendant of the old one, so a peer or the server that
   * holds the old one cannot merge it.
   */
  replaceDocument(doc: PageDocument): void {
    this.refuseInBatch('replaceDocument')
    const blocks = new Set([...Object.keys(this.current.blocks), ...Object.keys(doc.blocks)])
    this.current = doc
    this.undoStack.length = 0
    this.redoStack = []
    this.openGroup = null
    this.aliases.clear()
    this.emit({ origin: 'reset', blocks, structure: true })
  }
}

/** The kind's capability, refused unless the registration declares it with text this binding edits. */
function textKind(capabilities: PageCapabilities, kind: string): void {
  const capability = capabilities.kinds.get(kind)
  if (capability === undefined) throw new PageEditError('kind_unregistered', `${kind} is not registered`)
  if (!capability.textBearing || !capability.editable) {
    throw new PageEditError('block_not_text', `${kind} has no text to split or join`)
  }
}

const accepts = (capabilities: PageCapabilities, kind: string, mark: string): boolean =>
  capabilities.kinds.get(kind)?.marks.some((declared) => declared.key === mark) ?? false

/** Whether UTF-16 offset `at` falls between the two halves of a surrogate pair. */
const insidePair = (text: string, at: number): boolean =>
  at > 0 && at < text.length && (text.codePointAt(at - 1) ?? 0) > 0xffff

/** A block's children that are not in the trash, in sibling order. */
function visibleChildren(doc: PageDocument, id: string): string[] {
  return Object.keys(doc.blocks)
    .map((child) => ({ child, block: doc.blocks[child] as PageDocument['blocks'][string] }))
    .filter(({ block }) => scalar(block.parentId) === id && scalar(block.trashedAt) === null)
    .map(({ child, block }) => ({ child, key: scalar(block.orderKey) ?? '' }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.child < b.child ? -1 : a.child > b.child ? 1 : 0))
    .map(({ child }) => child)
}
