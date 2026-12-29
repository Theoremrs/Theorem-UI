// SOURCING: @theorem/automerge-editorjs (`blockView`, `marksOf`, `outline`, `subtreeBlocks`, `checkNewAttrs`), lib/pages/markdown-blocks
// (`BlockSpec`), lib/theorem/uploads (`isUploadId`), ./page-paste-markup
// (`pastedAddress`) and ./page-paste-plan (`Across`).
//
// What a copy or a cut inside the page puts on the clipboard beside what the browser and Editor.js put there: the
// blocks as they were (kinds, attributes such as a checklist's ticks or a table's cells, marks, what is nested), in a
// type of our own. Editor.js's copy is `<p>` and `<b>` and flattens a list, a table or a callout. The clipboard carries
// it to other notes and tabs by itself; nothing is kept anywhere else.
//
// What arrives in that type is not to be trusted (any web page can put it on the clipboard): `decodeCopied` checks its
// shape and size, the kinds and attributes against the page's capabilities, the marks against the kind's, the
// addresses, and takes no id from it. Anything wrong is not used, and the paste is the ordinary one.
import { blockView, CHECKED_ATTR, checkNewAttrs, marksOf, outline, subtreeBlocks } from '@theorem/automerge-editorjs'
import type { PageCapabilities, PageDocument } from '@theorem/automerge-editorjs'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import { isUploadId } from '@/lib/theorem/uploads'
import { pastedAddress } from './page-paste-markup'
import type { Across } from './page-paste-plan'

/** The clipboard type the page's own blocks travel in. */
export const COPIED_TYPE = 'application/x-theorem-blocks'

/** The most one copy may be (characters of its JSON), how many blocks, how deeply nested, and how deep an attribute. */
const MAX_JSON = 1_000_000
const MAX_BLOCKS = 5_000
const MAX_DEPTH = 8
const MAX_ATTR_DEPTH = 6

/** Kinds whose per-line attributes (ticks) say nothing of a part of them. */
const LINE_ATTRS = new Set(['list', 'checklist'])

type Mutable = { -readonly [K in keyof BlockSpec]: BlockSpec[K] }

/** `[from, to)` of block `id` as a spec: its words, the marks over them (clipped and moved), no id; only attributes a block can be made with. */
function slice(page: PageDocument, capabilities: PageCapabilities, id: string, from: number, to: number): BlockSpec {
  const view = blockView(page, id)
  const whole = from <= 0 && to >= view.text.length
  const marks = marksOf(page, id).flatMap((mark) => {
    const start = Math.max(mark.start, from)
    const end = Math.min(mark.end, to)
    return end > start ? [{ start: start - from, end: end - from, mark: mark.name, value: mark.value }] : []
  })
  const fields = capabilities.kinds.get(view.kind)?.fields ?? []
  // A checklist's ticks are not a declared field: the page keeps them beside its lines.
  const made = (name: string) => (name === CHECKED_ATTR && view.kind === 'checklist') || fields.some((field) => field.name === name && (field.class === 'editable' || field.class === 'immutable'))
  const attrs = Object.fromEntries(
    Object.entries(whole || !LINE_ATTRS.has(view.kind) ? view.attrs : {}).filter(([name]) => made(name)),
  )
  return {
    kind: view.kind,
    text: view.text.slice(from, to),
    ...(Object.keys(attrs).length > 0 ? { attrs } : {}),
    ...(marks.length > 0 ? { marks } : {}),
  }
}

/** The blocks `ids` (in reading order) as specs, with what is nested in them under them. */
function nested(
  page: PageDocument,
  capabilities: PageCapabilities,
  ids: readonly string[],
  ends: ReadonlyMap<string, BlockSpec>,
): BlockSpec[] {
  const wanted = new Set(ids)
  const top: Mutable[] = []
  const stack: Array<{ depth: number; spec: Mutable }> = []
  for (const [id, depth] of outline(page).ordered) {
    if (!wanted.has(id) || blockView(page, id).trashed) continue
    const view = blockView(page, id)
    const spec: Mutable = { ...(ends.get(id) ?? slice(page, capabilities, id, 0, view.text.length)) }
    while (stack.length > 0 && stack.at(-1)!.depth >= depth) stack.pop()
    const parent = stack.at(-1)?.spec
    if (parent) parent.children = [...(parent.children ?? []), spec]
    else top.push(spec)
    stack.push({ depth, spec })
  }
  return top
}

/**
 * The blocks a selection that spans blocks holds, or null when it holds none: a native range from one block to
 * another (the rest of the first, the blocks between, the start of the last), or the blocks the editor marked (and
 * everything between the first and last of them, and what is nested in the last).
 */
export function copiedFrom(
  page: PageDocument,
  capabilities: PageCapabilities,
  across: Across | null,
  options?: { includeTailSubtree?: boolean },
): BlockSpec[] | null {
  if (across === null) return null
  const order = outline(page).ordered.map(([id]) => id).filter((id) => !blockView(page, id).trashed)
  if (across.kind === 'blocks') {
    const at = order.map((id, index) => (across.ids.includes(id) ? index : -1)).filter((index) => index >= 0)
    if (at.length === 0) return null
    const tail =
      options?.includeTailSubtree === false
        ? 0
        : subtreeBlocks(page, order[at.at(-1)!]!).length - 1
    return nested(page, capabilities, order.slice(at[0], at.at(-1)! + 1 + tail), new Map())
  }
  let { from, to } = across
  if (order.indexOf(from.blockId) > order.indexOf(to.blockId)) [from, to] = [to, from]
  const first = order.indexOf(from.blockId)
  const last = order.indexOf(to.blockId)
  if (first < 0 || last < 0) return null
  const ends = new Map<string, BlockSpec>([
    [from.blockId, slice(page, capabilities, from.blockId, from.offset, blockView(page, from.blockId).text.length)],
    [to.blockId, slice(page, capabilities, to.blockId, 0, to.offset)],
  ])
  return nested(page, capabilities, order.slice(first, last + 1), ends)
}

/** The blocks as the clipboard carries them, or null when there are too many to carry. */
export function encodeCopied(specs: readonly BlockSpec[]): string | null {
  const text = JSON.stringify({ v: 1, blocks: specs })
  return text.length > MAX_JSON ? null : text
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether `value` is plain data no deeper than `depth` (the clipboard's JSON is, by construction; this bounds it). */
function shallow(value: unknown, depth: number): boolean {
  if (depth < 0) return false
  if (Array.isArray(value)) return value.every((item) => shallow(item, depth - 1))
  if (isObject(value)) return Object.values(value).every((item) => shallow(item, depth - 1))
  return value === null || ['string', 'number', 'boolean'].includes(typeof value)
}

const NOTE_ADDRESS = /^\/notes\?(?:target|tag)=[^\s]{1,500}$/

/** A mark's value if the page may keep it (a link only to an address it may follow), else undefined. */
function markValue(name: string, value: unknown): string | true | undefined {
  if (name !== 'link') return value === true ? true : undefined
  if (typeof value !== 'string') return undefined
  // The page's own address of a note or a tag (what a wiki link or a #tag makes), which pastedAddress does not follow.
  if (NOTE_ADDRESS.test(value)) return value
  return pastedAddress(value) ?? undefined
}

/** One block of the clipboard's JSON as a spec the page may write, or null when it is not one. */
function checked(
  raw: unknown,
  capabilities: PageCapabilities,
  depth: number,
  budget: { blocks: number },
): BlockSpec | null {
  if (!isObject(raw) || depth > MAX_DEPTH || (budget.blocks -= 1) < 0) return null
  const { kind, text } = raw
  if (typeof kind !== 'string' || typeof text !== 'string') return null
  const capability = capabilities.kinds.get(kind)
  if (capability === undefined) return null
  let attrs: Record<string, unknown> | undefined
  if (raw.attrs !== undefined) {
    if (!isObject(raw.attrs) || !shallow(raw.attrs, MAX_ATTR_DEPTH)) return null
    attrs = Object.fromEntries(Object.entries(raw.attrs))
    const { [CHECKED_ATTR]: ticks, ...declared } = attrs
    if (ticks !== undefined && (kind !== 'checklist' || !Array.isArray(ticks) || !ticks.every((tick) => typeof tick === 'boolean'))) return null
    try {
      checkNewAttrs(capabilities, kind, declared)
    } catch {
      return null
    }
    for (const field of capability.fields) {
      const value = attrs[field.name]
      if (typeof value !== 'string') continue
      // An address the page would follow, or a name of one of this account's uploads; never another address.
      if (field.value === 'url' && value !== '' && pastedAddress(value) === null) return null
      if (field.name === 'upload_id' && !isUploadId(value) && !/^[\w-]{1,128}$/.test(value)) return null
    }
  }
  const allowed = new Set(capability.marks.map((mark) => mark.key))
  const marks: NonNullable<BlockSpec['marks']>[number][] = []
  if (raw.marks !== undefined) {
    if (!Array.isArray(raw.marks) || raw.marks.length > text.length + 1) return null
    for (const mark of raw.marks) {
      if (!isObject(mark) || typeof mark.mark !== 'string' || !allowed.has(mark.mark)) continue
      const { start, end } = mark
      if (!Number.isInteger(start) || !Number.isInteger(end) || (start as number) < 0 || (end as number) <= (start as number) || (end as number) > text.length) continue
      const value = markValue(mark.mark, mark.value)
      if (value !== undefined) marks.push({ start: start as number, end: end as number, mark: mark.mark, value })
    }
  }
  let children: BlockSpec[] | undefined
  if (raw.children !== undefined) {
    if (!Array.isArray(raw.children)) return null
    children = []
    for (const child of raw.children) {
      const made = checked(child, capabilities, depth + 1, budget)
      if (made === null) return null
      children.push(made)
    }
  }
  return {
    kind,
    text,
    ...(attrs === undefined ? {} : { attrs }),
    ...(marks.length > 0 ? { marks } : {}),
    ...(children === undefined || children.length === 0 ? {} : { children }),
  }
}

/** The blocks the clipboard's JSON says, checked and without any id they name; null when it is not what the page writes. */
export function decodeCopied(text: string, capabilities: PageCapabilities): BlockSpec[] | null {
  if (text === '' || text.length > MAX_JSON) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObject(parsed) || parsed.v !== 1 || !Array.isArray(parsed.blocks) || parsed.blocks.length === 0) return null
  const budget = { blocks: MAX_BLOCKS }
  const specs: BlockSpec[] = []
  for (const raw of parsed.blocks) {
    const made = checked(raw, capabilities, 0, budget)
    if (made === null) return null
    specs.push(made)
  }
  return specs
}
