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
//
// Known limit: undoing a deletion restores the text but not marks that covered it.

import * as A from '@automerge/automerge'
import type {
  MarkExpand,
  NewBlock,
  PageDocument,
  PageRoot,
  Placement,
} from './page.ts'
import {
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
} from './page.ts'
import type { PageCapabilities } from './capabilities.ts'
import { PageEditError, checkAttrs, conversionFor } from './capabilities.ts'

export type Origin = 'local' | 'remote' | 'undo' | 'redo'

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
  /** Given the page after this inverse ran, how to redo the step; absent when it cannot be redone. */
  redo?: (after: PageDocument) => Redo | null
}

/** A cursor's position now, or null when the element can no longer be found. */
function positionOf(doc: PageDocument, id: string, cursor: string): number | null {
  try {
    return A.getCursorPosition(doc, textPath(id), cursor)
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
function unitsOf(doc: PageDocument, id: string, cursors: Iterable<string>): number[] {
  const text = blockView(doc, id).text
  const units = new Set<number>()
  for (const cursor of new Set(cursors)) {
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
function runsNow(doc: PageDocument, id: string, run: WrittenRun): Array<[number, number]> {
  if (run.cursors !== null) return runsDescending(unitsOf(doc, id, run.cursors))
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

interface Place {
  parent: string | null
  orderKey: string
}

function writePlace(draft: PageRoot, id: string, to: Place): void {
  const block = draft.blocks[id] as PageRoot['blocks'][string]
  if (scalar(block.parentId) !== to.parent) {
    block.parentId = (to.parent === null ? null : new A.ImmutableString(to.parent)) as unknown as string
  }
  block.orderKey = new A.ImmutableString(to.orderKey) as unknown as string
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

export class PageSession {
  private current: PageDocument
  private readonly undoStack: Inverse[][] = []
  private redoStack: Redo[][] = []
  private openGroup: Inverse[] | null = null
  private origin: 'local' | 'redo' = 'local'
  private readonly listeners = new Set<(change: PageChange) => void>()
  private readonly beforeRemote = new Set<() => void>()
  private readonly now: () => string

  constructor(doc: PageDocument, options: { now?: () => string } = {}) {
    this.current = doc
    this.now = options.now ?? (() => new Date().toISOString())
  }

  get doc(): PageDocument {
    return this.current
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
    for (const listener of this.listeners) listener(change)
  }

  /**
   * Bytes another owner made: a pull, a bootstrap, or a peer. Not an authored edit, so never on the undo
   * stack; it closes the open undo group.
   */
  importRemote(bytes: Uint8Array): void {
    if (bytes.length === 0) return
    for (const listener of this.beforeRemote) listener()
    const before = A.getHeads(this.current)
    this.current = A.loadIncremental(this.current, bytes)
    // Bytes this page already held (an echo, a repeated pull) change nothing and end no undo step.
    const after = A.getHeads(this.current)
    if (after.length === before.length && after.every((head) => before.includes(head))) return
    this.closeGroup()
    const patches = A.diff(this.current, before, A.getHeads(this.current))
    if (patches.length === 0) return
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

  /** Ends the current undo step: the next local edit starts a new one. */
  closeGroup(): void {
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
    this.current = A.change(this.current, { message }, fn)
    if (this.origin === 'local') this.redoStack = []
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
      const runs = runsNow(doc, id, written)
      return {
        apply: (draft) => {
          for (const [at, length] of runs) editText(draft, id, at, length, '')
        },
        blocks: [id],
        structure: false,
        // Back after the character it followed (or first), wherever that is now.
        redo: () => (session) => {
          const size = blockView(session.doc, id).text.length
          const after = left === null ? -1 : (positionOf(session.doc, id, left) ?? size - 1)
          session.insertText(id, Math.min(after + 1, size), text)
        },
      }
    })
  }

  deleteText(id: string, index: number, length: number): void {
    if (length <= 0) return
    const before = blockView(this.current, id).text
    const removed = before.slice(index, index + length)
    // The restore goes back between the deleted run's neighbours: after the left one, or, when the run
    // started the text, before the right one, so text another origin later put at the start stays first.
    const left = index > 0 ? A.getCursor(this.current, textPath(id), index - 1) : null
    const right = index + length < before.length ? A.getCursor(this.current, textPath(id), index + length) : null
    this.local('delete text', (d) => editText(d, id, index, length, ''), {
      blocks: new Set([id]),
      structure: false,
    })
    this.record((doc) => {
      const position = (cursor: string | null): number | null => {
        if (cursor === null) return null
        try {
          return A.getCursorPosition(doc, textPath(id), cursor)
        } catch {
          return null
        }
      }
      const size = blockView(doc, id).text.length
      const afterLeft = position(left)
      const beforeRight = position(right)
      let at = afterLeft !== null ? afterLeft + 1 : (beforeRight ?? (left === null ? 0 : size))
      at = Math.min(at, size)
      return {
        apply: (draft) => editText(draft, id, at, 0, removed),
        blocks: [id],
        structure: false,
        // Delete exactly the characters the undo put back.
        // Delete exactly the elements the undo put back, run by run (one run when nothing came between).
        redo: (after) => {
          const restored = writtenRun(after, id, at, removed.length)
          return (session) => {
            for (const [from, count] of runsNow(session.doc, id, restored)) {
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
      const position = (cursor: string) => A.getCursorPosition(doc, textPath(id), cursor)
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
          const from = positionOf(session.doc, id, span.from)
          const to = positionOf(session.doc, id, span.to)
          if (from !== null && to !== null && to >= from) session.setMark(id, from, to + 1, name, value, expand)
        },
      }
    })
  }

  createBlock(id: string, block: NewBlock, parent: string | null, placement: Placement): void {
    // The change starts on `this.current` and this is its only write, so the scan may read it (page.ts).
    const base = this.current
    this.local('create block', (d) => createBlock(d, id, block, parent, placement, base), {
      blocks: new Set([id]),
      structure: true,
    })
    // A block is never removed (admission refuses it): undoing its creation parks it, redo brings it back.
    this.record(() => ({
      apply: (draft) => trashBlock(draft, id, this.now()),
      blocks: [id],
      structure: true,
      redo: () => (session) => session.restoreBlock(id),
    }))
  }

  moveBlock(id: string, parent: string | null, placement: Placement): void {
    const was = blockView(this.current, id)
    const base = this.current
    this.local('move block', (d) => moveBlock(d, id, parent, placement, base), {
      blocks: new Set([id]),
      structure: true,
    })
    this.recordPlacement(id, was, blockView(this.current, id))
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
    this.local('trash block', (d) => trashBlock(d, id, this.now()), {
      blocks: new Set([id]),
      structure: true,
    })
    this.record(() => ({
      apply: (draft) => restoreBlock(draft, id),
      blocks: [id],
      structure: true,
      redo: () => (session) => session.trashBlock(id),
    }))
  }

  /** Bring a trashed block (and the subtree under it) back into reading order. */
  restoreBlock(id: string): void {
    if (!blockView(this.current, id).trashed) return
    this.local('restore block', (d) => restoreBlock(d, id), { blocks: new Set([id]), structure: true })
    this.record(() => ({
      apply: (draft) => trashBlock(draft, id, this.now()),
      blocks: [id],
      structure: true,
      redo: () => (session) => session.restoreBlock(id),
    }))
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
            const from = positionOf(doc, id, mark.from)
            const to = positionOf(doc, id, mark.to)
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
    this.closeGroup()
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
    this.closeGroup()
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
    this.openGroup ??= []
    this.openGroup.push(inverse)
  }

  /** Revert this session's last undo step, and nothing another origin wrote. */
  undo(): boolean {
    this.closeGroup()
    const group = this.undoStack.pop()
    if (group === undefined) return false
    const blocks = new Set<string>()
    let structure = false
    const redos: Redo[] = []
    // Newest first, each resolved against the document as it is now (after any remote commits and after
    // the steps already undone), so every cursor lands where its element is.
    for (const step of [...group].reverse()) {
      const resolved = step(this.current)
      this.current = A.change(this.current, { message: 'undo' }, resolved.apply)
      const redo = resolved.redo?.(this.current)
      if (redo) redos.push(redo)
      resolved.blocks.forEach((id) => blocks.add(id))
      structure ||= resolved.structure
    }
    // Redone oldest first, the order they were first done in.
    if (redos.length > 0) this.redoStack.push(redos.reverse())
    this.emit({ origin: 'undo', blocks, structure })
    return true
  }

  /** Re-perform the last undone step, as the person's own edit again (one undo step). */
  redo(): boolean {
    this.closeGroup()
    const group = this.redoStack.pop()
    if (group === undefined) return false
    this.origin = 'redo'
    try {
      for (const step of group) step(this)
    } finally {
      this.origin = 'local'
    }
    this.closeGroup()
    return true
  }
}
