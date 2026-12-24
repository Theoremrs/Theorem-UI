// SOURCING: @theorem/automerge-editorjs (`blockView`, `Placement`, `NewBlock`, `MarkExpand`, the registry's
// mark expansions through `PageCapabilities`) and ./markdown-blocks (the `BlockSpec` shape, types only).
//
// The one place blocks described as `BlockSpec`s become blocks of a page, whether the page is being built
// (a draft) or edited (a session). Pasting, moving, undoing an agent's edit and importing all write through
// it, so a mark's value, a block's id and the order of the writes are decided here and nowhere else.
import { blockView, marksOf, safeHref } from '@theorem/automerge-editorjs'
import type {
  MarkExpand,
  MarkSpan as PageMarkSpan,
  NewBlock,
  PageCapabilities,
  PageRoot,
  PageSession,
  Placement,
} from '@theorem/automerge-editorjs'
import type { BlockSpec, MarkSpan } from './markdown-blocks'

/** A fresh, unguessable block id (Editor.js takes any string). */
export function newBlockId(): string {
  const bytes = new Uint8Array(8)
  globalThis.crypto.getRandomValues(bytes)
  return `c${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/** A link mark's address as written, from the stored href or a `{ href }` value; undefined when it names none. */
export function linkHref(value: unknown): string | undefined {
  const href =
    typeof value === 'string'
      ? value
      : value !== null && typeof value === 'object'
        ? (value as { href?: unknown }).href
        : undefined
  const address = typeof href === 'string' ? href.trim() : ''
  return address === '' ? undefined : address
}

/**
 * How a mark grows when text is typed at its edge: the registry's declared expansion for the kind, else
 * none for a mark that names something (a link, a mention, a citation, a reference) and after otherwise.
 */
export function markExpand(
  capabilities: PageCapabilities,
  kind: string,
  mark: string,
): MarkExpand {
  const declared = capabilities.kinds
    .get(kind)
    ?.marks.find((entry) => entry.key === mark)?.expand
  return declared === undefined ? defaultMarkExpand(mark) : (declared as MarkExpand)
}

/** How a mark grows when the registry says nothing: a mark that names something stays put. */
export function defaultMarkExpand(mark: string): MarkExpand {
  return ['link', 'mention', 'citation', 'reference'].includes(mark)
    ? 'none'
    : 'after'
}

/**
 * What the page stores for a mark: a link's address, a valued mark's string (a reference, a mention),
 * `true` for a plain one; null when the mark names nothing and is not written.
 */
export function markValue(mark: MarkSpan): string | true | null {
  if (mark.end <= mark.start) return null
  if (mark.mark === 'link') return safeHref(linkHref(mark.value)) ?? null
  return typeof mark.value === 'string' ? mark.value : true
}

/**
 * The most marks one pasted block is written with. More is not something a person wrote (a page, an HTML clipboard or
 * a file may say it): the block is written as its plain words, so a paste cannot keep the tab busy for seconds.
 */
export const MAX_MARKS_PER_BLOCK = 1000

/** What the writer needs of a page: a draft being built and a live session both fit. */
export interface SpecWriter {
  /** 'live' when a block has this id, 'parked' when it is in the trash, else 'free'. */
  state: (id: string) => 'free' | 'live' | 'parked'
  /** Whether the live block with this id already says what the spec says (`sameBlock`). */
  holds: (id: string, spec: BlockSpec) => boolean
  createBlock: (
    id: string,
    block: NewBlock,
    parent: string | null,
    placement: Placement,
  ) => void
  setMark: (
    id: string,
    start: number,
    end: number,
    name: string,
    value: string | true,
    expand: MarkExpand,
  ) => void
  /** All of a new block's marks at once, when the page can write them as one (a block with thousands is not written a mark at a time). */
  setMarks?: (
    id: string,
    spans: ReadonlyArray<{ start: number; end: number; name: string; value: string | true; expand: MarkExpand }>,
  ) => void
}

/** A writer over any page the package can read: `page` is the document the writes land in. */
export function writerOver(
  page: () => PageRoot,
  write: Pick<SpecWriter, 'createBlock' | 'setMark' | 'setMarks'>,
): SpecWriter {
  return {
    state: (id) =>
      page().blocks[id] === undefined
        ? 'free'
        : blockView(page(), id).trashed
          ? 'parked'
          : 'live',
    holds: (id, spec) => sameBlock(blockView(page(), id), marksOf(page(), id), spec),
    ...write,
  }
}

/** The writer for a live page: every write is one the session records for undo and sends. */
export function sessionWriter(session: PageSession): SpecWriter {
  return writerOver(() => session.doc, {
    createBlock: (id, block, parent, placement) =>
      session.createBlock(id, block, parent, placement),
    setMark: (id, start, end, name, value, expand) =>
      session.setMark(id, start, end, name, value, expand),
    setMarks: (id, spans) => session.setMarks(id, spans),
  })
}

/** A mark as a comparison key: its name, what is stored for it, and its whole run. */
function markKeys(marks: readonly { name: string; value: unknown; start: number; end: number }[]): string[] {
  const merged: Array<{ name: string; value: unknown; start: number; end: number }> = []
  const sorted = [...marks].sort(
    (a, b) => a.name.localeCompare(b.name) || String(a.value).localeCompare(String(b.value)) || a.start - b.start,
  )
  for (const mark of sorted) {
    const last = merged.at(-1)
    if (last?.name === mark.name && last.value === mark.value && mark.start <= last.end) last.end = Math.max(last.end, mark.end)
    else merged.push({ ...mark })
  }
  return merged.map((mark) => JSON.stringify([mark.name, mark.value, mark.start, mark.end]))
}

/**
 * Whether a block of the page already says what `spec` says: its kind, its text, every attribute the spec
 * gives (the page may hold more, such as defaults) and its marks, a mark split in runs being the same as
 * one run. The same id on a block that says something else is a different block.
 */
export function sameBlock(
  view: { kind: string; text: string; attrs: Readonly<Record<string, unknown>> },
  marks: readonly PageMarkSpan[],
  spec: BlockSpec,
): boolean {
  if (view.kind !== spec.kind || view.text !== spec.text) return false
  const attrs = spec.attrs ?? {}
  if (!Object.keys(attrs).every((name) => JSON.stringify(view.attrs[name]) === JSON.stringify(attrs[name]))) return false
  const wanted = (spec.marks ?? []).flatMap((mark) => {
    const value = markValue(mark)
    return value === null ? [] : [{ name: mark.mark, value, start: mark.start, end: mark.end }]
  })
  const have = markKeys(marks)
  const want = markKeys(wanted)
  return have.length === want.length && have.every((key, index) => key === want[index])
}

export interface WrittenSpecs {
  /** The ids of the top-level blocks, in order, whether written now or already there. */
  readonly top: string[]
  /** The ids this call created, so a caller can take back exactly those. */
  readonly written: string[]
  /** Each spec's own id to the id of the block that now holds it: the same, or a fresh one when it was taken. */
  readonly ids: Map<string, string>
}

/**
 * Writes `specs` after `at.after` under `at.parent` (the start of the parent for null). A spec that names
 * its `id` keeps it when no block has it, so a moved block stays the block tasks and references point at.
 * When a live block already has that id and says the same thing the spec is already there and is skipped, so a
 * write repeated after a crash does not duplicate; when it says something else, the spec is written under a
 * fresh id so neither is lost. A parked id, or none, gets a fresh one. `ids` says which block holds each spec.
 */
export function writeSpecs(
  writer: SpecWriter,
  specs: readonly BlockSpec[],
  capabilities: PageCapabilities,
  at: { parent: string | null; after: string | null },
): WrittenSpecs {
  const result: WrittenSpecs = { top: [], written: [], ids: new Map() }
  const write = (
    list: readonly BlockSpec[],
    parent: string | null,
    after: string | null,
  ): void => {
    let previous = after
    for (const spec of list) {
      const id = placeSpec(writer, spec, parent, previous, capabilities, result.written)
      if (spec.id !== undefined) result.ids.set(spec.id, id)
      if (parent === at.parent) result.top.push(id)
      write(spec.children ?? [], id, null)
      previous = id
    }
  }
  write(specs, at.parent, at.after)
  return result
}

function placeSpec(
  writer: SpecWriter,
  spec: BlockSpec,
  parent: string | null,
  after: string | null,
  capabilities: PageCapabilities,
  written: string[],
): string {
  const named = spec.id === undefined ? 'free' : writer.state(spec.id)
  if (spec.id !== undefined && named === 'live' && writer.holds(spec.id, spec)) return spec.id
  const id = spec.id !== undefined && named === 'free' ? spec.id : newBlockId()
  writer.createBlock(
    id,
    {
      kind: spec.kind,
      text: spec.text,
      ...(spec.attrs ? { attrs: { ...spec.attrs } } : {}),
    },
    parent,
    after === null ? { at: 'first' } : { at: 'after', block: after },
  )
  written.push(id)
  // A block that comes with more marks than words could carry is written as plain words: a clipboard page may say anything.
  const marks = (spec.marks ?? []).length > MAX_MARKS_PER_BLOCK ? [] : (spec.marks ?? [])
  const spans = marks.flatMap((mark) => {
    const value = markValue(mark)
    return value === null
      ? []
      : [{ start: mark.start, end: mark.end, name: mark.mark, value, expand: markExpand(capabilities, spec.kind, mark.mark) }]
  })
  if (writer.setMarks !== undefined) writer.setMarks(id, spans)
  else for (const span of spans) writer.setMark(id, span.start, span.end, span.name, span.value, span.expand)
  return id
}
