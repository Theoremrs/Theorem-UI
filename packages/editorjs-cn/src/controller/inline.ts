/**
 * Inline formatting over one contenteditable, for the reference Editor.js
 * controller.
 *
 * Editor.js stores a text block's inline formatting as HTML inside the block's
 * contenteditable. A standalone consumer has no other owner, so the reference
 * controller reads that HTML into runs (text plus the stack of elements around
 * it), changes the runs for one offset range, and writes them back to the same
 * element. Elements it does not recognise as marks are kept as opaque wrappers,
 * and non-editable inline islands (references, chips) are kept whole, so an
 * unknown mark is never dropped by a neighbouring edit.
 *
 * Inside Theorem none of this runs: a document-session adapter maps the same
 * requests to the owner's mark operations instead.
 */

export interface MarkSpec {
  /** Registry mark key, for example `bold`. */
  readonly name: string
  readonly label: string
  /** Canonical element written for this mark (upper-case tag name). */
  readonly tag: string
  /** Other elements read as this mark (for example STRONG for bold). */
  readonly aliases?: readonly string[]
  /** Class written on the element and required when reading it, if any. */
  readonly className?: string
  /** Attributes that belong to the mark's value (for example `href`). */
  readonly attributes?: readonly string[]
  /** Display-only shortcut hint. */
  readonly shortcut?: string
  /** Icon slot key. */
  readonly icon?: string
  /** Valued marks (links) are set and removed rather than toggled. */
  readonly valued?: boolean
}

interface Wrapper {
  readonly tag: string
  readonly attrs: readonly (readonly [string, string])[]
  /** The mark this element expresses, or null for an opaque element. */
  readonly mark: string | null
  /**
   * The element an opaque wrapper was read from. Two `<li>`s (or `<div>`s) look alike but are two elements:
   * only the same one is the same wrapper, or a list's items are written back as one.
   */
  readonly source?: Element
}

type Run =
  | {
      readonly kind: 'text'
      readonly text: string
      readonly wrappers: readonly Wrapper[]
    }
  | {
      readonly kind: 'atom'
      readonly node: Node
      readonly length: number
      readonly wrappers: readonly Wrapper[]
    }

const VOID_TAGS = new Set(['BR', 'IMG', 'WBR', 'HR', 'INPUT'])

function matchMark(
  element: Element,
  specs: readonly MarkSpec[],
): MarkSpec | null {
  const tag = element.tagName
  for (const spec of specs) {
    const tags = [spec.tag, ...(spec.aliases ?? [])]
    if (!tags.includes(tag)) continue
    if (spec.className !== undefined) {
      if (!element.classList.contains(spec.className)) continue
    }
    return spec
  }
  return null
}

function wrapperOf(element: Element, specs: readonly MarkSpec[]): Wrapper {
  const spec = matchMark(element, specs)
  const attrs: (readonly [string, string])[] = []
  for (const attribute of Array.from(element.attributes)) {
    attrs.push([attribute.name, attribute.value])
  }
  return spec === null
    ? { tag: element.tagName, attrs, mark: null, source: element }
    : { tag: element.tagName, attrs, mark: spec.name }
}

function isAtom(element: Element): boolean {
  return (
    VOID_TAGS.has(element.tagName) ||
    element.getAttribute('contenteditable') === 'false'
  )
}

export function readRuns(root: Element, specs: readonly MarkSpec[]): Run[] {
  const runs: Run[] = []
  const visit = (node: Node, wrappers: readonly Wrapper[]) => {
    if (node.nodeType === 3) {
      const text = (node as Text).data
      if (text.length > 0) runs.push({ kind: 'text', text, wrappers })
      return
    }
    if (node.nodeType !== 1) return
    const element = node as Element
    if (isAtom(element)) {
      runs.push({
        kind: 'atom',
        node: element.cloneNode(true),
        length: element.textContent?.length ?? 0,
        wrappers,
      })
      return
    }
    const next = [...wrappers, wrapperOf(element, specs)]
    for (const child of Array.from(element.childNodes)) visit(child, next)
  }
  for (const child of Array.from(root.childNodes)) visit(child, [])
  return runs
}

const sharedRuns = new WeakMap<Element, { readonly html: string; readonly specs: readonly MarkSpec[]; readonly runs: Run[] }>()

/**
 * What `readRuns` says, for a reader that only looks: read once for as long as the element's markup is the same, then
 * handed out again. (A caret asks a block for each mark's state and for its text on every key; for a list of a thousand
 * items each of those reads walked all of it.) The runs are not to be written back: whoever changes the markup reads
 * with `readRuns`, which holds the element's own nodes.
 */
export function readRunsShared(root: Element, specs: readonly MarkSpec[]): Run[] {
  const html = root.innerHTML
  const held = sharedRuns.get(root)
  if (held !== undefined && held.html === html && held.specs === specs) return held.runs
  const runs = readRuns(root, specs)
  sharedRuns.set(root, { html, specs, runs })
  return runs
}

const runLength = (run: Run) =>
  run.kind === 'text' ? run.text.length : run.length

export function runsText(runs: readonly Run[]): string {
  return runs
    .map((run) =>
      run.kind === 'text' ? run.text : (run.node.textContent ?? ''),
    )
    .join('')
}

/** Split runs so that `offset` falls between two runs. Refuses inside an atom. */
function splitAt(runs: Run[], offset: number): boolean {
  let position = 0
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index]!
    const length = runLength(run)
    if (offset > position && offset < position + length) {
      if (run.kind === 'atom') return false
      const cut = offset - position
      runs.splice(
        index,
        1,
        { kind: 'text', text: run.text.slice(0, cut), wrappers: run.wrappers },
        { kind: 'text', text: run.text.slice(cut), wrappers: run.wrappers },
      )
      return true
    }
    position += length
  }
  return true
}

function sameWrapper(a: Wrapper, b: Wrapper): boolean {
  if (a.tag !== b.tag || a.mark !== b.mark || a.source !== b.source) return false
  if (a.attrs.length !== b.attrs.length) return false
  return a.attrs.every(
    ([name, value], index) =>
      b.attrs[index]?.[0] === name && b.attrs[index]?.[1] === value,
  )
}

/** Opaque wrappers stay outermost in their order; marks follow spec order. */
function normalise(
  wrappers: readonly Wrapper[],
  specs: readonly MarkSpec[],
): Wrapper[] {
  const opaque = wrappers.filter((wrapper) => wrapper.mark === null)
  const marks = wrappers.filter((wrapper) => wrapper.mark !== null)
  const rank = (wrapper: Wrapper) =>
    specs.findIndex((spec) => spec.name === wrapper.mark)
  marks.sort((a, b) => rank(a) - rank(b))
  const unique: Wrapper[] = []
  for (const mark of marks) {
    if (!unique.some((existing) => existing.mark === mark.mark)) {
      unique.push(mark)
    }
  }
  return [...opaque, ...unique]
}

function createWrapper(wrapper: Wrapper): Element {
  const element = document.createElement(wrapper.tag.toLowerCase())
  for (const [name, value] of wrapper.attrs) element.setAttribute(name, value)
  return element
}

export function writeRuns(root: Element, runs: readonly Run[]): void {
  const fragment = document.createDocumentFragment()
  const stack: { wrapper: Wrapper; element: Element }[] = []
  const parent = () => stack[stack.length - 1]?.element ?? fragment
  for (const run of runs) {
    let common = 0
    while (
      common < stack.length &&
      common < run.wrappers.length &&
      sameWrapper(stack[common]!.wrapper, run.wrappers[common]!)
    ) {
      common += 1
    }
    stack.length = common
    for (let index = common; index < run.wrappers.length; index += 1) {
      const wrapper = run.wrappers[index]!
      const element = createWrapper(wrapper)
      parent().appendChild(element)
      stack.push({ wrapper, element })
    }
    parent().appendChild(
      run.kind === 'text'
        ? document.createTextNode(run.text)
        : run.node.cloneNode(true),
    )
  }
  root.replaceChildren(fragment)
}

/**
 * Write runs back only if the block keeps the elements it had. A mark changes the text's wrappers, never the
 * block's own structure: if the elements the person did not touch (list items, lines) are not all still
 * there, the write is undone and refused, so a fault in the writer cannot cost the person their text.
 */
function writeKeeping(root: Element, runs: readonly Run[]): MarkEditResult {
  const before = root.innerHTML
  const opaque = (element: Element) =>
    Array.from(element.querySelectorAll('*')).filter((child) => isStructure(child)).length
  const had = opaque(root)
  writeRuns(root, runs)
  if (opaque(root) === had) return { ok: true }
  root.innerHTML = before
  return { ok: false, reason: 'the change would have joined or split the block\'s own elements' }
}

/** An element that is not inline formatting: a list item, a line, a box. */
function isStructure(element: Element): boolean {
  return ['LI', 'DIV', 'P', 'UL', 'OL'].includes(element.tagName)
}

export type InlineMarkState = 'on' | 'off' | 'mixed'

/**
 * Mark state for an offset range.
 *
 * A caret reports the mark of the character before it (the one typing would
 * extend); a range reports `on` only when every character carries the mark,
 * `off` when none does and `mixed` otherwise.
 */
export function markState(
  root: Element,
  specs: readonly MarkSpec[],
  mark: string,
  start: number,
  end: number,
): InlineMarkState {
  const runs = readRunsShared(root, specs)
  const has = (run: Run) => run.wrappers.some((w) => w.mark === mark)
  if (start === end) {
    let position = 0
    for (const run of runs) {
      const length = runLength(run)
      const before = start > 0 ? start - 1 : 0
      if (before >= position && before < position + length) {
        return has(run) ? 'on' : 'off'
      }
      position += length
    }
    return 'off'
  }
  // Read, never split: these runs are shared with every reader of the element while its markup is the same.
  let position = 0
  let covered = 0
  let count = 0
  for (const run of runs) {
    const length = runLength(run)
    const from = Math.max(start, position)
    const to = Math.min(end, position + length)
    if (to > from) {
      // A range that ends inside an atom (a mention, a box) is neither on nor off.
      if (run.kind === 'atom' && (from > position || to < position + length)) return 'mixed'
      covered += 1
      if (has(run)) count += 1
    }
    position += length
  }
  if (covered === 0 || count === 0) return 'off'
  return count === covered ? 'on' : 'mixed'
}

/** The value attributes of a valued mark at a range, when uniform. */
export function markValue(
  root: Element,
  specs: readonly MarkSpec[],
  mark: string,
  start: number,
  end: number,
): Readonly<Record<string, string>> | null {
  const runs = readRuns(root, specs)
  splitAt(runs, start)
  splitAt(runs, end)
  const lookup = start === end ? Math.max(0, start - 1) : start
  let position = 0
  for (const run of runs) {
    const length = runLength(run)
    if (lookup >= position && lookup < position + length) {
      const wrapper = run.wrappers.find((w) => w.mark === mark)
      return wrapper ? Object.fromEntries(wrapper.attrs) : null
    }
    position += length
  }
  return null
}

export type MarkChange =
  | { readonly type: 'add'; readonly attrs?: Readonly<Record<string, string>> }
  | { readonly type: 'remove' }

export type MarkEditResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: string }

/**
 * Add or remove one mark across [start, end) and write the block back.
 *
 * Only the named mark changes. Opaque elements, atoms and other marks keep
 * their content and attributes; adjacent identical elements are merged.
 */
export function applyMark(
  root: Element,
  specs: readonly MarkSpec[],
  mark: string,
  start: number,
  end: number,
  change: MarkChange,
): MarkEditResult {
  const spec = specs.find((candidate) => candidate.name === mark)
  if (spec === undefined) return { ok: false, reason: `unknown mark ${mark}` }
  if (start >= end) return { ok: false, reason: 'an empty range has no text' }
  const runs = readRuns(root, specs)
  if (!splitAt(runs, start) || !splitAt(runs, end)) {
    return { ok: false, reason: 'the range splits an inline object' }
  }
  const attrs: (readonly [string, string])[] = []
  if (spec.className !== undefined) attrs.push(['class', spec.className])
  if (change.type === 'add' && change.attrs !== undefined) {
    for (const name of spec.attributes ?? []) {
      const value = change.attrs[name]
      if (value !== undefined) attrs.push([name, value])
    }
  }
  const added: Wrapper = { tag: spec.tag, attrs, mark: spec.name }
  let position = 0
  const next = runs.map((run): Run => {
    const length = runLength(run)
    const inside = position >= start && position + length <= end
    position += length
    if (!inside || run.kind === 'atom') return run
    const without = run.wrappers.filter((wrapper) => wrapper.mark !== mark)
    const wrappers =
      change.type === 'add'
        ? normalise([...without, added], specs)
        : normalise(without, specs)
    return { ...run, wrappers }
  })
  return writeKeeping(root, next)
}

/** Remove every mark in `names` across [start, end). */
export function clearMarks(
  root: Element,
  specs: readonly MarkSpec[],
  names: readonly string[],
  start: number,
  end: number,
): MarkEditResult {
  if (start >= end) return { ok: false, reason: 'an empty range has no text' }
  const runs = readRuns(root, specs)
  if (!splitAt(runs, start) || !splitAt(runs, end)) {
    return { ok: false, reason: 'the range splits an inline object' }
  }
  let position = 0
  const next = runs.map((run): Run => {
    const length = runLength(run)
    const inside = position >= start && position + length <= end
    position += length
    if (!inside) return run
    return {
      ...run,
      wrappers: run.wrappers.filter(
        (wrapper) => wrapper.mark === null || !names.includes(wrapper.mark),
      ),
    }
  })
  return writeKeeping(root, next)
}

/** UTF-16 offset of a DOM point inside `root`, or null when outside it. */
export function offsetOf(
  root: Element,
  node: Node,
  offset: number,
): number | null {
  if (node !== root && !root.contains(node)) return null
  const range = document.createRange()
  range.setStart(root, 0)
  range.setEnd(node, offset)
  return range.toString().length
}

/** DOM point for a UTF-16 offset inside `root`. */
export function pointAt(
  root: Element,
  offset: number,
): { node: Node; offset: number } {
  let remaining = offset
  const walk = (node: Node): { node: Node; offset: number } | null => {
    if (node.nodeType === 3) {
      const length = (node as Text).data.length
      if (remaining <= length) return { node, offset: remaining }
      remaining -= length
      return null
    }
    if (node.nodeType === 1 && node !== root && isAtom(node as Element)) {
      const length = node.textContent?.length ?? 0
      // A box with no text (a checklist item's check box) is no place to put a caret: the point after it is
      // the same offset, and the one before it is where text typed goes before the box.
      if (length === 0 && (node as Element).getAttribute('contenteditable') === 'false') return null
      const parent = node.parentNode!
      const index = Array.from(parent.childNodes).indexOf(node as ChildNode)
      if (remaining === 0) return { node: parent, offset: index }
      if (remaining <= length) return { node: parent, offset: index + 1 }
      remaining -= length
      return null
    }
    for (const child of Array.from(node.childNodes)) {
      const found = walk(child)
      if (found !== null) return found
    }
    return null
  }
  return walk(root) ?? { node: root, offset: root.childNodes.length }
}
