/**
 * Reference controller over a mounted Editor.js instance (spec D04).
 *
 * This is the generic consumer's owner: it uses only public Editor.js APIs
 * (`blocks.*`, `caret`, `readOnly`, block `save`/`dispatchChange`) and the
 * block's own contenteditable inputs. It exists so the component library can
 * be exercised and shipped without Theorem.
 *
 * A product that owns its document elsewhere does not use this. It implements
 * `EditorController` over its document session, so every action reaches the
 * owner's granular operations and no ordinary tool path writes around it.
 */
import { checkOffset, fingerprint } from './coordinates.ts'
import {
  applyMark,
  clearMarks,
  markState,
  markValue,
  offsetOf,
  pointAt,
  readRuns,
  readRunsShared,
  runsText,
  writeRuns,
  type MarkSpec,
} from './inline.ts'
import {
  EDITABLE,
  lockedBlock,
  ownerBlockReason,
  type BlockCapability,
  type BlockCapabilityPolicy,
  type OwnerStatusSource,
} from './owner.ts'
import type {
  ActionDescriptor,
  EditorChange,
  EditorController,
  EditorState,
  EditorStateKey,
  ExecuteRequest,
  ExecuteResult,
  HistoryState,
  MarkState,
  RangeTarget,
  ResolveResult,
  SelectionTarget,
  StateListener,
  TextPoint,
} from './types.ts'

/* ── Structural view of the Editor.js public API we use ── */

export interface EditorJsBlock {
  readonly id: string
  readonly name: string
  readonly holder: HTMLElement
  readonly isEmpty: boolean
  save(): Promise<void | { tool?: string; data?: unknown }>
  dispatchChange(): void
}

export interface EditorJsLike {
  readonly isReady: Promise<void>
  readonly blocks: {
    getBlocksCount(): number
    getBlockByIndex(index: number): EditorJsBlock | undefined
    getById(id: string): EditorJsBlock | null
    getBlockIndex(id: string): number
    getCurrentBlockIndex(): number
    move(toIndex: number, fromIndex?: number): void
    delete(index?: number): void
    insert(
      type?: string,
      data?: Record<string, unknown>,
      config?: Record<string, unknown>,
      index?: number,
      needToFocus?: boolean,
      replace?: boolean,
    ): EditorJsBlock
    update(id: string, data?: Record<string, unknown>): Promise<EditorJsBlock>
    convert(
      id: string,
      newType: string,
      dataOverrides?: Record<string, unknown>,
    ): Promise<EditorJsBlock>
  }
  readonly caret: {
    setToBlock(
      block: EditorJsBlock | string | number,
      position?: 'end' | 'start' | 'default',
      offset?: number,
    ): boolean
  }
  readonly readOnly: { readonly isEnabled: boolean }
}

/* ── Configuration ── */

export interface BlockVariantSpec {
  /** Variant id offered to people, for example `heading-2`. */
  readonly id: string
  /** Semantic kind it belongs to, for example `heading`. */
  readonly kind: string
  /** Editor.js tool name. */
  readonly tool: string
  /** Data that distinguishes this variant (compared key by key). */
  readonly data?: Readonly<Record<string, unknown>>
  readonly label: string
  readonly icon?: string
  readonly keywords?: readonly string[]
  /** Text blocks can be converted between each other and carry marks. */
  readonly textBearing?: boolean
  /** Offered in insert menus (default true). */
  readonly insertable?: boolean
}

export interface HistoryProvider {
  state(): HistoryState
  undo(): boolean
  redo(): boolean
  subscribe(listener: () => void): () => void
}

export type LinkCheck =
  | { readonly ok: true; readonly href: string }
  | { readonly ok: false; readonly reason: string }

export interface SurfaceProfile {
  readonly id: string
  /** Groups offered on this surface; omitted means all. */
  readonly groups?: readonly string[]
  /** Marks offered on this surface; omitted means every configured mark. */
  readonly marks?: readonly string[]
  /** Final filter by action id. */
  readonly allow?: (actionId: string) => boolean
}

export interface ContributionContext {
  readonly controller: EditorController
  readonly state: EditorState
}

/**
 * A surface-contributed action (spec D07): appears through the same
 * descriptor path as built-in ones, and runs through the same execute call.
 */
export interface ActionContribution {
  describe(
    target: SelectionTarget | null,
    context: ContributionContext,
  ): ActionDescriptor | null
  run(
    request: ExecuteRequest,
    context: ContributionContext,
  ): Promise<ExecuteResult>
}

export interface EditorJsControllerOptions {
  readonly editor: EditorJsLike
  /** The element Editor.js was mounted in. */
  readonly holder: HTMLElement
  readonly documentId: string
  readonly profile?: SurfaceProfile
  readonly marks?: readonly MarkSpec[]
  readonly variants?: readonly BlockVariantSpec[]
  readonly history?: HistoryProvider
  readonly validateLink?: (href: string) => LinkCheck
  readonly contributions?: readonly ActionContribution[]
  /**
   * The document owner's readiness, revision and change reports. Without it
   * the controller counts its own revisions and is ready when Editor.js is.
   */
  readonly owner?: OwnerStatusSource
  /** Per-block capabilities from the owner's registry. Without it every block is editable. */
  readonly capabilities?: BlockCapabilityPolicy
  /**
   * Changes a block's type through its owner, keeping the block's id: the owner writes the new kind (one
   * undo step there) and redraws the block. Without it a type change goes through Editor.js
   * (`blocks.update` for the same tool, `blocks.convert`, which replaces the block, otherwise).
   */
  readonly convertBlock?: (
    blockId: string,
    kind: string,
    data: Readonly<Record<string, unknown>> | undefined,
  ) => ExecuteResult | Promise<ExecuteResult>
  /**
   * Inserts a block through its owner, which draws it: a block type's kind and data, placed after the
   * block `after` (first when null). `replace` names the empty block the insert takes the place of. The
   * owner answers with the new block's id. Without it an insert goes through Editor.js (`blocks.insert`).
   */
  readonly insertBlock?: (
    kind: string,
    data: Readonly<Record<string, unknown>> | undefined,
    at: { readonly after: string | null; readonly replace: string | null },
  ) => BlockInsertResult | Promise<BlockInsertResult>
}

/** An owner's answer to an insert: the new block, or the owner's refusal. */
export type BlockInsertResult =
  | { readonly status: 'accepted'; readonly blockId: string }
  | Extract<ExecuteResult, { status: 'refused' }>

/* ── Defaults ── */

export const DEFAULT_MARKS: readonly MarkSpec[] = [
  {
    name: 'bold',
    label: 'Bold',
    tag: 'B',
    aliases: ['STRONG'],
    shortcut: 'Mod+B',
    icon: 'bold',
  },
  {
    name: 'italic',
    label: 'Italic',
    tag: 'I',
    aliases: ['EM'],
    shortcut: 'Mod+I',
    icon: 'italic',
  },
  {
    name: 'strike',
    label: 'Strikethrough',
    tag: 'S',
    aliases: ['DEL', 'STRIKE'],
    icon: 'strike',
  },
  { name: 'code', label: 'Inline code', tag: 'CODE', icon: 'code' },
  {
    name: 'link',
    label: 'Link',
    tag: 'A',
    attributes: ['href'],
    valued: true,
    shortcut: 'Mod+K',
    icon: 'link',
  },
]

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/** Accepts absolute http(s)/mailto URLs and bare domains; refuses everything else. */
export function defaultValidateLink(input: string): LinkCheck {
  const trimmed = input.trim()
  if (trimmed === '') return { ok: false, reason: 'Enter a link address' }
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return { ok: false, reason: 'That is not a link address' }
  }
  if (!SAFE_PROTOCOLS.has(url.protocol)) {
    return { ok: false, reason: `${url.protocol} links are not allowed` }
  }
  return { ok: true, href: url.href }
}

interface ToolboxEntry {
  readonly title?: string
  readonly data?: Record<string, unknown>
}

type ToolSetting =
  | (abstract new (...args: never[]) => unknown)
  | { readonly class: unknown; readonly toolbox?: unknown }

/**
 * Derive insertable variants from an Editor.js `tools` configuration, using
 * each tool's public static `toolbox`. A newly registered tool with a toolbox
 * entry therefore appears in insert menus without a component change.
 */
export function variantsFromTools(
  tools: Readonly<Record<string, ToolSetting>>,
  options: { readonly textBearing?: readonly string[] } = {},
): BlockVariantSpec[] {
  const textBearing = new Set(options.textBearing ?? ['paragraph', 'header'])
  const variants: BlockVariantSpec[] = []
  for (const [tool, setting] of Object.entries(tools)) {
    const cls = (typeof setting === 'function' ? setting : setting.class) as {
      toolbox?: unknown
    }
    const override =
      typeof setting === 'object' && 'toolbox' in setting
        ? setting.toolbox
        : undefined
    const raw = override === false ? [] : (override ?? cls?.toolbox)
    if (raw === undefined || raw === null) continue
    const entries = (Array.isArray(raw) ? raw : [raw]) as ToolboxEntry[]
    entries.forEach((entry, index) => {
      const suffix =
        entries.length > 1
          ? `-${Object.values(entry.data ?? {}).join('-') || index}`
          : ''
      variants.push({
        id: `${tool}${suffix}`,
        kind: tool,
        tool,
        ...(entry.data !== undefined && { data: entry.data }),
        label: entry.title ?? tool,
        textBearing: textBearing.has(tool),
      })
    })
  }
  return variants
}

/* ── Implementation ── */

const INPUT_SELECTOR = '[contenteditable="true"]'

function inputsOf(block: EditorJsBlock): HTMLElement[] {
  return Array.from(block.holder.querySelectorAll<HTMLElement>(INPUT_SELECTOR))
}

const MARK_GROUP = 'mark'

function dataMatches(
  variant: BlockVariantSpec,
  tool: string,
  data: Record<string, unknown> | undefined,
): boolean {
  if (variant.tool !== tool) return false
  for (const [key, value] of Object.entries(variant.data ?? {})) {
    if (data?.[key] !== value) return false
  }
  return true
}

function sameTarget(a: SelectionTarget | null, b: SelectionTarget | null) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function sameRecord(
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
) {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => a[key] === b[key])
}

interface Slice {
  readonly block: EditorJsBlock
  readonly start: number
  readonly end: number
}

export class EditorJsController implements EditorController {
  readonly root: HTMLElement
  readonly #editor: EditorJsLike
  readonly #documentId: string
  readonly #profile: SurfaceProfile
  readonly #marks: readonly MarkSpec[]
  readonly #variants: readonly BlockVariantSpec[]
  readonly #convertBlock: EditorJsControllerOptions['convertBlock']
  readonly #insertBlock: EditorJsControllerOptions['insertBlock']
  readonly #history: HistoryProvider | undefined
  readonly #validateLink: (href: string) => LinkCheck
  readonly #contributions: readonly ActionContribution[]
  readonly #owner: OwnerStatusSource | undefined
  readonly #capabilities: BlockCapabilityPolicy | undefined
  #lastChange: EditorChange | null = null
  readonly #listeners = new Set<StateListener>()
  readonly #cleanup: (() => void)[] = []
  #revision = 0
  #ready = false
  #disposed = false
  #variantOf = new Map<string, string>()
  /**
   * Marks switched on or off with the caret alone, for what is typed next (Mod+B with nothing selected): each
   * name is added or removed. They hold where the caret stands (`at`) and go when it moves away.
   */
  readonly #typing = new Map<string, 'add' | 'remove'>()
  #typingAt: { readonly blockId: string; readonly offset: number } | null = null
  /** Where the caret was when a character was about to be typed, so the typed run can be marked. */
  #typedFrom: { readonly blockId: string; readonly offset: number } | null = null
  #state: EditorState

  constructor(options: EditorJsControllerOptions) {
    this.#editor = options.editor
    this.root = options.holder
    this.#documentId = options.documentId
    this.#profile = options.profile ?? { id: 'document' }
    const allowedMarks = this.#profile.marks
    this.#marks = (options.marks ?? DEFAULT_MARKS).filter(
      (mark) => allowedMarks === undefined || allowedMarks.includes(mark.name),
    )
    this.#variants = options.variants ?? []
    this.#convertBlock = options.convertBlock
    this.#insertBlock = options.insertBlock
    this.#history = options.history
    this.#validateLink = options.validateLink ?? defaultValidateLink
    this.#contributions = options.contributions ?? []
    this.#owner = options.owner
    this.#capabilities = options.capabilities
    this.#state = this.#compute()
    if (this.#owner !== undefined) {
      this.#cleanup.push(
        this.#owner.subscribe((change) => {
          if (change !== undefined) this.#lastChange = change
          this.#publish()
        }),
      )
    }

    const observer = new MutationObserver(() => {
      this.#revision += 1
      this.#refreshVariant()
      this.#publish()
    })
    observer.observe(this.root, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    this.#cleanup.push(() => observer.disconnect())

    const onSelection = () => {
      this.#dropTypingMarksAway()
      this.#refreshVariant()
      this.#publish()
    }
    document.addEventListener('selectionchange', onSelection)
    document.addEventListener('focusin', onSelection)
    const beforeTyped = (event: Event) => this.#beforeTyped(event as InputEvent)
    const typed = () => this.#typed()
    this.root.addEventListener('beforeinput', beforeTyped, true)
    this.root.addEventListener('input', typed, true)
    this.#cleanup.push(() => {
      document.removeEventListener('selectionchange', onSelection)
      document.removeEventListener('focusin', onSelection)
      this.root.removeEventListener('beforeinput', beforeTyped, true)
      this.root.removeEventListener('input', typed, true)
    })
    if (this.#history !== undefined) {
      this.#cleanup.push(this.#history.subscribe(() => this.#publish()))
    }
    void this.#editor.isReady.then(() => {
      if (this.#disposed) return
      this.#ready = true
      this.#refreshVariant()
      this.#publish()
    })
  }

  dispose(): void {
    this.#disposed = true
    for (const cleanup of this.#cleanup.splice(0)) cleanup()
    this.#listeners.clear()
  }

  /* ── state ── */

  /** The owner's revision when it reports one, otherwise the local counter. */
  #currentRevision(): string {
    return this.#owner?.status().revision ?? String(this.#revision)
  }

  /** Why editing is blocked right now, or null. */
  #blockedReason(): string | null {
    if (!this.#ready) return 'The editor is loading'
    const owner =
      this.#owner === undefined ? null : ownerBlockReason(this.#owner.status())
    if (owner !== null) return owner
    if (this.#editor.readOnly.isEnabled) return 'This text is read-only'
    return null
  }

  /** What the owner allows in block `blockId`: whether it takes text, which marks, whether it moves. */
  capabilityOf(blockId: string): BlockCapability {
    return this.#capability(blockId)
  }

  #capability(blockId: string): BlockCapability {
    if (this.#capabilities === undefined) return EDITABLE
    const block = this.#block(blockId)
    if (block === null) return lockedBlock('This block no longer exists')
    try {
      return this.#capabilities({ id: block.id, tool: block.name })
    } catch {
      // An owner that cannot say what a block is must not have it edited.
      return lockedBlock('This block could not be checked')
    }
  }

  /**
   * The focused block's variant. When the owner names the block's kind, the
   * variant must be of that kind; the rendered data only picks among the
   * variants of that kind (for example heading levels).
   */
  #variantFor(blockId: string): string | null {
    const rendered = this.#variantOf.get(blockId) ?? null
    if (this.#capabilities === undefined) return rendered
    const kind = this.#capability(blockId).kind
    if (kind === undefined) return rendered
    const match = this.#variants.find((variant) => variant.id === rendered)
    if (match?.kind === kind) return rendered
    return this.#variants.find((variant) => variant.kind === kind)?.id ?? null
  }

  getState(): EditorState {
    return this.#state
  }

  subscribe(listener: StateListener): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #publish(): void {
    if (this.#disposed) return
    const next = this.#compute()
    const previous = this.#state
    const changed = new Set<EditorStateKey>()
    for (const key of Object.keys(next) as EditorStateKey[]) {
      const a = previous[key]
      const b = next[key]
      if (a === b) continue
      if (key === 'selection' && sameTarget(a as never, b as never)) continue
      if (key === 'marks' && sameRecord(a as never, b as never)) continue
      if (key === 'blockKinds' && a === b) continue
      if (key === 'history' && JSON.stringify(a) === JSON.stringify(b)) continue
      changed.add(key)
    }
    if (changed.size === 0) return
    this.#state = next
    for (const listener of [...this.#listeners]) listener(next, changed)
  }

  /**
   * Focus inside the editor's own chrome (toolbar, bubble, link editor, menus).
   * The last editor selection stays the target while a control has focus, so a
   * keyboard user can reach a control without losing what they selected.
   */
  #chromeFocused(): boolean {
    const active = document.activeElement
    return active !== null && active.closest('[data-editorcn-chrome]') !== null
  }

  #compute(): EditorState {
    const previous = this.#state as EditorState | undefined
    const live = this.#ready ? this.captureSelection() : null
    const selection =
      live ?? (this.#chromeFocused() ? (previous?.selection ?? null) : null)
    const marks: Record<string, MarkState> = {}
    if (selection !== null && selection.kind !== 'block') {
      for (const mark of this.#marks) {
        marks[mark.name] = this.#markState(mark.name, selection)
      }
    }
    const focused = selection === null ? null : this.#focusedBlock(selection)
    const kinds =
      previous?.blockKinds ??
      this.#variants
        .filter(
          (variant, index, all) =>
            all.findIndex((other) => other.kind === variant.kind) === index,
        )
        .map((variant) => ({ id: variant.kind, label: variant.label }))
    const blocked = this.#blockedReason()
    return {
      surface: this.#profile.id,
      documentId: this.#documentId,
      ready: this.#ready,
      editable: blocked === null,
      readOnlyReason: blocked,
      revision: this.#currentRevision(),
      selection,
      marks,
      blockVariant:
        focused === null ? null : this.#variantFor(focused),
      focusedBlockId: focused,
      blockKinds: kinds,
      history: this.#history?.state() ?? null,
      lastChange: this.#lastChange,
    }
  }

  #focusedBlock(target: SelectionTarget): string | null {
    if (target.kind === 'caret') return target.at.blockId
    if (target.kind === 'range') return target.end.blockId
    return target.blockIds[target.blockIds.length - 1] ?? null
  }

  #refreshVariant(): void {
    if (!this.#ready) return
    const selection = this.captureSelection()
    if (selection === null) return
    const blockId = this.#focusedBlock(selection)
    if (blockId === null) return
    const block = this.#block(blockId)
    if (block === null) return
    void block.save().then((saved) => {
      const data =
        saved && typeof saved === 'object' && 'data' in saved
          ? (saved.data as Record<string, unknown>)
          : undefined
      const variant = this.#variants.find((candidate) =>
        dataMatches(candidate, block.name, data),
      )
      const id = variant?.id ?? block.name
      if (this.#variantOf.get(blockId) !== id) {
        this.#variantOf.set(blockId, id)
        this.#publish()
      }
    })
  }

  /* ── text and anchors ── */

  #blockText(block: EditorJsBlock): string {
    return inputsOf(block)
      .map((input) => runsText(readRunsShared(input, this.#marks)))
      .join('')
  }

  #pointOf(node: Node, offset: number): TextPoint | null {
    const element = node.nodeType === 1 ? (node as Element) : node.parentElement
    if (element === null || !this.root.contains(element)) return null
    const holder = element.closest<HTMLElement>('.ce-block')
    if (holder === null) return null
    const block = this.#blockByHolder(holder)
    if (block === null) return null
    let position = 0
    for (const input of inputsOf(block)) {
      if (input === node || input.contains(node)) {
        const within = offsetOf(input, node, offset)
        if (within === null) return null
        return { blockId: block.id, offset: position + within }
      }
      position += input.textContent?.length ?? 0
    }
    return null
  }

  /**
   * The block with this id, or null. Editor.js logs a warning for an id it does not have, and a menu or a
   * handle describing a block that was just removed asks for one: the page's own block holders say first
   * whether the id is there. Editor.js then finds it by id; walking the blocks by index would make a handle
   * for each block before it, on every key.
   */
  #block(id: string): EditorJsBlock | null {
    if (!this.#holderOf(id)) return null
    return this.#editor.blocks.getById(id) ?? null
  }

  /** The block's place among the editor's, or -1 (which Editor.js would also log a warning for). */
  #indexOf(id: string): number {
    if (!this.#holderOf(id)) return -1
    return this.#editor.blocks.getBlockIndex(id) ?? -1
  }

  #holderOf(id: string): boolean {
    return this.root.querySelector(`.ce-block[data-id="${CSS.escape(id)}"]`) !== null
  }

  #blockByHolder(holder: HTMLElement): EditorJsBlock | null {
    const id = holder.dataset.id
    if (id === undefined) return null
    const block = this.#block(id)
    return block?.holder === holder ? block : null
  }

  captureSelection(): SelectionTarget | null {
    const selection = document.getSelection()
    if (selection === null || selection.rangeCount === 0) return null
    const anchorNode = selection.anchorNode
    const focusNode = selection.focusNode
    if (anchorNode === null || focusNode === null) return null
    const anchor = this.#pointOf(anchorNode, selection.anchorOffset)
    const focus = this.#pointOf(focusNode, selection.focusOffset)
    if (anchor === null || focus === null) return null
    const base = {
      documentId: this.#documentId,
      revision: this.#currentRevision(),
      unit: 'utf16' as const,
    }
    if (anchor.blockId === focus.blockId && anchor.offset === focus.offset) {
      return {
        ...base,
        basis: this.#basis([anchor.blockId]),
        kind: 'caret',
        at: anchor,
      }
    }
    const order = (point: TextPoint) => [
      this.#indexOf(point.blockId),
      point.offset,
    ]
    const [ai, ao] = order(anchor)
    const [fi, fo] = order(focus)
    const forward = ai! < fi! || (ai === fi && ao! <= fo!)
    const start = forward ? anchor : focus
    const end = forward ? focus : anchor
    const blockIds = this.#blockSpan(start.blockId, end.blockId)
    if (blockIds.length === 0) return null
    return {
      ...base,
      basis: this.#basis(blockIds),
      ...(start.blockId !== end.blockId && { blockIds }),
      kind: 'range',
      start,
      end,
    }
  }

  #blockSpan(first: string, last: string): string[] {
    const from = this.#indexOf(first)
    const to = this.#indexOf(last)
    if (from < 0 || to < from) return []
    const ids: string[] = []
    for (let index = from; index <= to; index += 1) {
      const block = this.#editor.blocks.getBlockByIndex(index)
      if (block !== undefined) ids.push(block.id)
    }
    return ids
  }

  #matchesBlockSpan(target: RangeTarget): boolean {
    if (target.start.blockId === target.end.blockId) return true
    const captured = target.blockIds
    if (captured === undefined || captured.length < 2) return false
    const current = this.#blockSpan(target.start.blockId, target.end.blockId)
    return current.length === captured.length &&
      current.every((id, index) => id === captured[index])
  }

  #basis(blockIds: readonly string[]): Record<string, string> {
    const basis: Record<string, string> = {}
    for (const id of blockIds) {
      const block = this.#block(id)
      if (block !== null) basis[id] = fingerprint(this.#blockText(block))
    }
    return basis
  }

  #targetBlocks(target: SelectionTarget): readonly string[] {
    if (target.kind === 'caret') return [target.at.blockId]
    if (target.kind === 'block') return target.blockIds
    if (target.start.blockId === target.end.blockId) return [target.start.blockId]
    return target.blockIds ?? []
  }

  resolveSelection(target: SelectionTarget): ResolveResult {
    if (target.documentId !== this.#documentId) {
      return {
        status: 'refused',
        reason: 'foreign-document',
        message: 'The selection belongs to another document',
      }
    }
    const ids =
      target.kind === 'range'
        ? [target.start.blockId, target.end.blockId]
        : this.#targetBlocks(target)
    for (const id of ids) {
      if (this.#block(id) === null) {
        return {
          status: 'refused',
          reason: 'target-missing',
          message: 'The selected block no longer exists',
        }
      }
    }
    // A rendered insertion or move can precede the owner's revision update.
    if (
      target.kind === 'range' && !this.#matchesBlockSpan(target)
    ) {
      return {
        status: 'refused',
        reason: 'stale-target',
        message: 'The blocks in the selection changed',
      }
    }
    const revision = this.#currentRevision()
    if (target.revision !== revision) {
      const blockIds = this.#targetBlocks(target)
      const basis = target.basis ?? {}
      const current = this.#basis(blockIds)
      const unchanged = blockIds.length > 0 &&
        blockIds.every((id) => Object.hasOwn(basis, id) && current[id] === basis[id])
      if (!unchanged) {
        return {
          status: 'refused',
          reason: 'stale-target',
          message: 'The text changed since it was selected',
        }
      }
    }
    const points =
      target.kind === 'caret'
        ? [target.at]
        : target.kind === 'range'
          ? [target.start, target.end]
          : []
    for (const point of points) {
      const block = this.#block(point.blockId)!
      const check = checkOffset(this.#blockText(block), point.offset)
      if (!check.ok) {
        return {
          status: 'refused',
          reason: 'invalid-offset',
          message: check.reason,
        }
      }
    }
    return {
      status: 'resolved',
      target: { ...target, revision },
    }
  }

  #slices(target: SelectionTarget): Slice[] {
    if (target.kind === 'caret') {
      const block = this.#block(target.at.blockId)
      return block === null
        ? []
        : [{ block, start: target.at.offset, end: target.at.offset }]
    }
    if (target.kind === 'block') {
      return target.blockIds.flatMap((id) => {
        const block = this.#block(id)
        return block === null
          ? []
          : [{ block, start: 0, end: this.#blockText(block).length }]
      })
    }
    return this.#targetBlocks(target).flatMap(
      (id) => {
        const block = this.#block(id)
        if (block === null) return []
        const length = this.#blockText(block).length
        const start = id === target.start.blockId ? target.start.offset : 0
        const end = id === target.end.blockId ? target.end.offset : length
        return [{ block, start, end }]
      },
    )
  }

  /** Per-input pieces of a block slice: [input, start, end] in input offsets. */
  #pieces(slice: Slice): [HTMLElement, number, number][] {
    const pieces: [HTMLElement, number, number][] = []
    let position = 0
    for (const input of inputsOf(slice.block)) {
      const length = input.textContent?.length ?? 0
      const start = Math.max(slice.start, position)
      const end = Math.min(slice.end, position + length)
      if (
        start < end ||
        (slice.start === slice.end &&
          start === end &&
          slice.start >= position &&
          slice.start <= position + length)
      ) {
        pieces.push([input, start - position, end - position])
      }
      position += length
    }
    return pieces
  }

  #markState(mark: string, target: SelectionTarget): MarkState {
    const states = new Set<MarkState>()
    for (const slice of this.#slices(target)) {
      for (const [input, start, end] of this.#pieces(slice)) {
        states.add(markState(input, this.#marks, mark, start, end))
        if (start === end) return [...states][0] ?? 'off'
      }
    }
    if (states.size === 0) return 'off'
    if (states.size === 1) return [...states][0]!
    return 'mixed'
  }

  /* ── actions ── */

  #allowed(descriptor: ActionDescriptor): boolean {
    const groups = this.#profile.groups
    if (groups !== undefined && !groups.includes(descriptor.group)) return false
    return this.#profile.allow?.(descriptor.id) ?? true
  }

  describeActions(
    target?: SelectionTarget | null,
  ): readonly ActionDescriptor[] {
    const state = this.#state
    const current = target === undefined ? state.selection : target
    const actions: ActionDescriptor[] = []
    const editable = state.editable
    const readOnlyReason = state.readOnlyReason ?? 'This text is read-only'
    const hasRange = current?.kind === 'range' || current?.kind === 'block'
    const textBlock = (blockId: string | null) => {
      if (blockId === null) return false
      const block = this.#block(blockId)
      return block !== null && inputsOf(block).length > 0
    }
    // A caret in text can switch a mark on or off for what is typed next.
    const atCaret = current?.kind === 'caret' && textBlock(current.at.blockId)
    const focused = current === null ? null : this.#focusedBlock(current)

    for (const mark of this.#marks) {
      if (mark.valued) continue
      const pressed: MarkState =
        current !== null && current.kind !== 'block'
          ? this.#caretPressed(mark.name, current)
          : 'off'
      actions.push({
        id: `mark:${mark.name}`,
        label: mark.label,
        group: MARK_GROUP,
        kind: 'toggle',
        effect: 'format',
        applicability: 'range',
        pressed,
        enabled: editable && (hasRange || atCaret),
        ...(!editable
          ? { disabledReason: readOnlyReason }
          : !(hasRange || atCaret) && { disabledReason: 'Select text to format it' }),
        ...(mark.icon !== undefined && { icon: mark.icon }),
        ...(mark.shortcut !== undefined && { shortcut: mark.shortcut }),
      })
    }

    const link = this.#marks.find((mark) => mark.valued && mark.name === 'link')
    if (link !== undefined) {
      const linked =
        current !== null && current.kind !== 'block'
          ? this.#markState(link.name, current)
          : 'off'
      actions.push({
        id: 'link:set',
        label: link.label,
        icon: link.icon ?? 'link',
        group: 'link',
        kind: 'command',
        effect: 'format',
        applicability: 'range',
        pressed: linked,
        args: [
          { name: 'href', type: 'url', required: true, label: 'Link address' },
        ],
        enabled: editable && hasRange,
        ...(!editable
          ? { disabledReason: readOnlyReason }
          : !hasRange && { disabledReason: 'Select text to link it' }),
        ...(link.shortcut !== undefined && { shortcut: link.shortcut }),
      })
      actions.push({
        id: 'link:unset',
        label: 'Remove link',
        icon: 'unlink',
        group: 'link',
        kind: 'command',
        effect: 'format',
        applicability: 'range',
        enabled: editable && hasRange && linked !== 'off',
        ...(!(editable && hasRange && linked !== 'off') && {
          disabledReason: 'The selection has no link',
        }),
      })
    }

    if (this.#marks.some((mark) => !mark.valued)) {
      actions.push({
        id: 'mark:clear',
        label: 'Clear formatting',
        icon: 'clear',
        group: MARK_GROUP,
        kind: 'command',
        effect: 'format',
        applicability: 'range',
        enabled: editable && hasRange,
        ...(!(editable && hasRange) && {
          disabledReason: editable
            ? 'Select text to clear its formatting'
            : readOnlyReason,
        }),
      })
    }

    const convertible = textBlock(focused)
    const currentVariant = focused === null ? null : this.#variantFor(focused)
    for (const variant of this.#variants) {
      if (!variant.textBearing) continue
      const enabled = editable && focused !== null && convertible
      actions.push({
        id: `block:${variant.id}`,
        label: variant.label,
        icon: variant.icon ?? variant.kind,
        group: 'block',
        kind: 'toggle',
        effect: 'transform',
        applicability: 'block',
        pressed: currentVariant === variant.id ? 'on' : 'off',
        enabled,
        ...(!enabled && {
          disabledReason: !editable
            ? readOnlyReason
            : 'Place the cursor in a text block to change its type',
        }),
      })
    }

    for (const variant of this.#variants) {
      if (variant.insertable === false) continue
      actions.push({
        id: `insert:${variant.id}`,
        label: variant.label,
        icon: variant.icon ?? variant.kind,
        group: 'insert',
        kind: 'command',
        effect: 'insert',
        applicability: 'any',
        enabled: editable,
        ...(!editable && { disabledReason: readOnlyReason }),
        ...(variant.keywords !== undefined && { keywords: variant.keywords }),
      })
    }

    if (focused !== null) {
      const index = this.#indexOf(focused)
      const count = this.#editor.blocks.getBlocksCount()
      const canUp = editable && index > 0
      const canDown = editable && index >= 0 && index < count - 1
      actions.push(
        {
          id: 'move:up',
          label: 'Move up',
          icon: 'move-up',
          group: 'structure',
          kind: 'command',
          effect: 'move',
          applicability: 'block',
          shortcut: 'Alt+Shift+ArrowUp',
          enabled: canUp,
          ...(!canUp && {
            disabledReason: editable
              ? 'This is the first block'
              : readOnlyReason,
          }),
        },
        {
          id: 'move:down',
          label: 'Move down',
          icon: 'move-down',
          group: 'structure',
          kind: 'command',
          effect: 'move',
          applicability: 'block',
          shortcut: 'Alt+Shift+ArrowDown',
          enabled: canDown,
          ...(!canDown && {
            disabledReason: editable
              ? 'This is the last block'
              : readOnlyReason,
          }),
        },
        {
          id: 'move:to',
          label: 'Move to position',
          icon: 'grip',
          group: 'structure',
          kind: 'command',
          effect: 'move',
          applicability: 'block',
          // Exactly one of these. `before`/`after` name a sibling block, so a
          // placement survives other blocks moving while a drag is in flight.
          args: [
            { name: 'index', type: 'index', required: false, label: 'Position' },
            { name: 'before', type: 'block', required: false, label: 'Before block' },
            { name: 'after', type: 'block', required: false, label: 'After block' },
          ],
          enabled: editable && count > 1,
          ...(!(editable && count > 1) && {
            disabledReason: editable
              ? 'There is nowhere to move it'
              : readOnlyReason,
          }),
        },
        {
          id: 'block:remove',
          label: 'Delete block',
          icon: 'delete',
          group: 'structure',
          kind: 'command',
          effect: 'remove',
          applicability: 'block',
          enabled: editable,
          ...(!editable && { disabledReason: readOnlyReason }),
        },
      )
    }

    if (this.#history !== undefined) {
      const history = this.#history.state()
      actions.push(
        {
          id: 'history:undo',
          label: 'Undo',
          icon: 'undo',
          group: 'history',
          kind: 'command',
          effect: 'history',
          applicability: 'any',
          shortcut: 'Mod+Z',
          enabled: editable && history.canUndo,
          ...(!(editable && history.canUndo) && {
            disabledReason: 'Nothing to undo',
          }),
        },
        {
          id: 'history:redo',
          label: 'Redo',
          icon: 'redo',
          group: 'history',
          kind: 'command',
          effect: 'history',
          applicability: 'any',
          shortcut: 'Mod+Shift+Z',
          enabled: editable && history.canRedo,
          ...(!(editable && history.canRedo) && {
            disabledReason: 'Nothing to redo',
          }),
        },
      )
    }

    const gated = this.#gateByCapability(actions, current ?? null, focused)
    const context = { controller: this, state }
    for (const contribution of this.#contributions) {
      const descriptor = contribution.describe(current ?? null, context)
      if (descriptor !== null) gated.push(descriptor)
    }

    return gated.filter((descriptor) => this.#allowed(descriptor))
  }

  /**
   * Narrow built-in actions to what the owner says each block can hold. This
   * only ever disables; it never enables an action the controller withheld.
   */
  #gateByCapability(
    actions: ActionDescriptor[],
    target: SelectionTarget | null,
    focused: string | null,
  ): ActionDescriptor[] {
    if (this.#capabilities === undefined) return actions
    const textCaps =
      target === null
        ? []
        : this.#targetBlocks(target).map((id) => this.#capability(id))
    const lockedText = textCaps.find((cap) => !cap.editable)
    const focusedCap = focused === null ? EDITABLE : this.#capability(focused)
    const disable = (
      descriptor: ActionDescriptor,
      reason: string,
    ): ActionDescriptor =>
      descriptor.enabled
        ? { ...descriptor, enabled: false, disabledReason: reason }
        : descriptor
    return actions.map((descriptor) => {
      const [family, name = ''] = descriptor.id.split(':') as [string, string?]
      if (family === 'mark' || family === 'link') {
        if (lockedText !== undefined) {
          return disable(
            descriptor,
            lockedText.reason ?? 'This block cannot be edited here',
          )
        }
        const markName =
          family === 'link' ? (name === 'set' ? 'link' : null) : name
        if (markName !== null && markName !== 'clear') {
          const missing = textCaps.some(
            (cap) => cap.marks !== undefined && !cap.marks.includes(markName),
          )
          if (missing) {
            return disable(
              descriptor,
              `${descriptor.label} is not available in this block`,
            )
          }
        }
        return descriptor
      }
      if (family === 'block' && name !== 'remove') {
        if (!focusedCap.editable) {
          return disable(
            descriptor,
            focusedCap.reason ?? 'This block cannot be edited here',
          )
        }
        const variant = this.#variants.find((v) => v.id === name)
        const kind = variant?.kind
        if (
          focusedCap.convertsTo !== undefined &&
          descriptor.pressed !== 'on' &&
          (kind === undefined ||
            (kind !== focusedCap.kind && !focusedCap.convertsTo.includes(kind)))
        ) {
          return disable(descriptor, 'This block cannot become that type')
        }
        return descriptor
      }
      if (
        (family === 'move' || (family === 'block' && name === 'remove')) &&
        focusedCap.movable === false
      ) {
        return disable(
          descriptor,
          focusedCap.reason ?? 'This block cannot be moved or removed here',
        )
      }
      return descriptor
    })
  }

  async execute(request: ExecuteRequest): Promise<ExecuteResult> {
    if (!this.#ready) {
      return refuse('not-ready', 'The editor is still loading')
    }
    const owner = this.#owner?.status()
    if (owner !== undefined && owner.phase !== 'ready') {
      return {
        status: 'refused',
        reason: owner.phase === 'read-only' ? 'read-only' : 'not-ready',
        message: ownerBlockReason(owner) ?? 'Not available',
        code: owner.code ?? `owner:${owner.phase}`,
      }
    }
    const target = request.target
    let resolved: SelectionTarget | null = null
    if (target !== null) {
      const result = this.resolveSelection(target)
      if (result.status === 'refused') {
        return result.reason === 'stale-target' ||
          result.reason === 'concurrent-change'
          ? {
              status: 'conflict',
              reason: result.reason,
              message: result.message,
            }
          : refuse(result.reason, result.message)
      }
      resolved = result.target
    }
    const descriptor = this.describeActions(resolved).find(
      (candidate) => candidate.id === request.action,
    )
    if (descriptor === undefined) {
      return refuse('unknown-action', `${request.action} is not offered here`)
    }
    if (!descriptor.enabled) {
      if (!this.#state.editable)
        return refuse('read-only', descriptor.disabledReason ?? 'Read-only')
      return refuse('disabled', descriptor.disabledReason ?? 'Not available')
    }

    const contribution = this.#contributions.find(
      (candidate) =>
        candidate.describe(resolved, { controller: this, state: this.#state })
          ?.id === request.action,
    )
    if (contribution !== undefined) {
      return contribution.run(
        { ...request, target: resolved },
        { controller: this, state: this.#state },
      )
    }

    const [family, name = ''] = request.action.split(':') as [string, string?]
    switch (family) {
      case 'mark':
        if (name === 'clear') return this.#clear(resolved!)
        return resolved?.kind === 'caret'
          ? this.#toggleTyping(name, resolved, descriptor.pressed ?? 'off')
          : this.#toggleMark(name, resolved!, descriptor.pressed ?? 'off')
      case 'link':
        return name === 'set'
          ? this.#setLink(resolved!, request.args?.href)
          : this.#unsetLink(resolved!)
      case 'block':
        return name === 'remove'
          ? this.#remove(resolved!)
          : this.#transform(name, resolved!)
      case 'insert':
        return this.#insert(name, resolved, request.args)
      case 'move': {
        if (name !== 'to') return this.#move(name === 'up' ? -1 : 1, resolved!)
        const index = this.#placementIndex(resolved!, request.args)
        if (typeof index !== 'number') return index
        return this.#moveTo(index, resolved!)
      }
      case 'history': {
        const done =
          name === 'undo' ? this.#history!.undo() : this.#history!.redo()
        return done
          ? this.#accepted(this.captureSelection())
          : refuse('disabled', `Nothing to ${name}`)
      }
      default:
        return refuse('unknown-action', `${request.action} has no mapping`)
    }
  }

  #accepted(
    selection: SelectionTarget | null,
    replacedBlocks?: Record<string, string>,
  ): ExecuteResult {
    this.#revision += 1
    this.#publish()
    return {
      status: 'accepted',
      revision: this.#currentRevision(),
      selection,
      ...(replacedBlocks !== undefined && { replacedBlocks }),
    }
  }

  #editSlices(
    target: SelectionTarget,
    edit: (
      input: HTMLElement,
      start: number,
      end: number,
    ) => { ok: boolean; reason?: string },
  ): ExecuteResult {
    const touched = new Set<EditorJsBlock>()
    for (const slice of this.#slices(target)) {
      for (const [input, start, end] of this.#pieces(slice)) {
        if (start === end) continue
        const result = edit(input, start, end)
        if (!result.ok) {
          return refuse('not-applicable', result.reason ?? 'Not applicable')
        }
        touched.add(slice.block)
      }
    }
    if (touched.size === 0) {
      return refuse('not-applicable', 'The selection has no text')
    }
    for (const block of touched) block.dispatchChange()
    this.focus(target)
    return this.#accepted(this.captureSelection() ?? target)
  }

  /**
   * Whether a mark is on at the caret for what is typed next: what the person switched, else what the text
   * at the caret has.
   */
  #caretPressed(mark: string, target: SelectionTarget): MarkState {
    if (target.kind !== 'caret') return this.#markState(mark, target)
    const switched = this.#typing.get(mark)
    if (switched !== undefined && this.#typingHere(target)) return switched === 'add' ? 'on' : 'off'
    return this.#markState(mark, target)
  }

  #typingHere(target: SelectionTarget): boolean {
    const at = this.#typingAt
    return (
      target.kind === 'caret' &&
      at !== null &&
      at.blockId === target.at.blockId &&
      at.offset === target.at.offset
    )
  }

  /** Mod+B with nothing selected: bold for what is typed next, or no longer bold, until it is switched back. */
  #toggleTyping(mark: string, target: SelectionTarget, pressed: MarkState): ExecuteResult {
    if (target.kind !== 'caret') return refuse('not-applicable', 'Select text to format it')
    if (!this.#typingHere(target)) {
      this.#typing.clear()
      this.#typingAt = { blockId: target.at.blockId, offset: target.at.offset }
    }
    this.#typing.set(mark, pressed === 'on' ? 'remove' : 'add')
    // Turned back to what the text already has: nothing to do for it.
    if (this.#markState(mark, target) === (this.#typing.get(mark) === 'add' ? 'on' : 'off')) this.#typing.delete(mark)
    this.#publish()
    return this.#accepted(this.captureSelection() ?? target)
  }

  /** A caret that has left the place the switches were made for takes them with it. */
  #dropTypingMarksAway(): void {
    // The caret moving on as a character goes in is not the caret leaving.
    if (this.#typing.size === 0 || this.#typedFrom !== null) return
    const now = this.captureSelection()
    // No selection in the editor at this moment (it is being replaced, or is elsewhere) says nothing yet.
    if (now !== null && (now.kind !== 'caret' || !this.#typingHere(now))) {
      this.#typing.clear()
      this.#typingAt = null
    }
  }

  #beforeTyped(event: InputEvent): void {
    this.#typedFrom = null
    if (this.#typing.size === 0 || event.isComposing || !event.inputType.startsWith('insertText')) return
    const now = this.captureSelection()
    if (now?.kind === 'caret' && this.#typingHere(now)) {
      this.#typedFrom = { blockId: now.at.blockId, offset: now.at.offset }
    }
  }

  /** What was just typed takes the marks switched for it, and the caret stays after it. */
  #typed(): void {
    const from = this.#typedFrom
    this.#typedFrom = null
    if (from === null || this.#typing.size === 0) return
    const now = this.captureSelection()
    if (now?.kind !== 'caret' || now.at.blockId !== from.blockId || now.at.offset <= from.offset) return
    const range: SelectionTarget = {
      kind: 'range',
      documentId: now.documentId,
      revision: now.revision,
      unit: now.unit,
      start: { blockId: from.blockId, offset: from.offset },
      end: { blockId: now.at.blockId, offset: now.at.offset },
    }
    for (const [mark, change] of this.#typing) {
      this.#editSlices(range, (input, start, end) => applyMark(input, this.#marks, mark, start, end, { type: change }))
    }
    this.#typingAt = { blockId: now.at.blockId, offset: now.at.offset }
    this.focus(now)
  }

  #toggleMark(mark: string, target: SelectionTarget, pressed: MarkState) {
    const change =
      pressed === 'on' ? { type: 'remove' as const } : { type: 'add' as const }
    return this.#editSlices(target, (input, start, end) =>
      applyMark(input, this.#marks, mark, start, end, change),
    )
  }

  #clear(target: SelectionTarget) {
    const names = this.#marks
      .filter((mark) => !mark.valued)
      .map((mark) => mark.name)
    return this.#editSlices(target, (input, start, end) =>
      clearMarks(input, this.#marks, names, start, end),
    )
  }

  #setLink(target: SelectionTarget, href: unknown): ExecuteResult {
    if (typeof href !== 'string') {
      return refuse('invalid-argument', 'A link needs an address')
    }
    const check = this.#validateLink(href)
    if (!check.ok) return refuse('invalid-argument', check.reason)
    return this.#editSlices(target, (input, start, end) =>
      applyMark(input, this.#marks, 'link', start, end, {
        type: 'add',
        attrs: { href: check.href },
      }),
    )
  }

  #unsetLink(target: SelectionTarget) {
    return this.#editSlices(target, (input, start, end) =>
      applyMark(input, this.#marks, 'link', start, end, { type: 'remove' }),
    )
  }

  blockIds(): readonly string[] {
    const ids: string[] = []
    const count = this.#editor.blocks.getBlocksCount()
    for (let index = 0; index < count; index += 1) {
      const block = this.#editor.blocks.getBlockByIndex(index)
      if (block !== undefined) ids.push(block.id)
    }
    return ids
  }

  blockAt(element: Element): string | null {
    const holder = element.closest<HTMLElement>('.ce-block')
    if (holder === null || !this.root.contains(holder)) return null
    return this.#blockByHolder(holder)?.id ?? null
  }

  /** The current link address at a target, for link editors. */
  linkAt(target: SelectionTarget): string | null {
    const slice = this.#slices(target)[0]
    if (slice === undefined) return null
    const piece = this.#pieces(slice)[0]
    if (piece === undefined) return null
    return (
      markValue(piece[0], this.#marks, 'link', piece[1], piece[2])?.href ?? null
    )
  }

  async #transform(
    variantId: string,
    target: SelectionTarget,
  ): Promise<ExecuteResult> {
    const variant = this.#variants.find(
      (candidate) => candidate.id === variantId,
    )
    if (variant === undefined)
      return refuse('unknown-action', `No block type ${variantId}`)
    const blockId = this.#focusedBlock(target)
    const block = blockId === null ? null : this.#block(blockId)
    if (block === null || blockId === null) {
      return refuse('target-missing', 'The block no longer exists')
    }
    const caret = target.kind === 'caret' ? target.at.offset : null
    if (this.#convertBlock !== undefined) {
      const result = await this.#convertBlock(blockId, variant.kind, variant.data)
      if (result.status !== 'accepted') return result
      // The owner kept the id and redrew the block in place.
      const redrawn = this.#block(blockId)
      if (redrawn !== null) {
        this.#variantOf.set(blockId, variant.id)
        this.#restoreCaret(redrawn, caret)
      }
      return this.#accepted(this.captureSelection())
    }
    try {
      if (block.name === variant.tool) {
        // Same tool, different data: update in place, the block keeps its id.
        const updated = await this.#editor.blocks.update(blockId, {
          ...(variant.data ?? {}),
        })
        this.#variantOf.set(updated.id, variant.id)
        this.#restoreCaret(updated, caret)
        return this.#accepted(this.captureSelection())
      }
      // Different tool: Editor.js replaces the block. The new id is reported.
      const converted = await this.#editor.blocks.convert(
        blockId,
        variant.tool,
        variant.data === undefined ? undefined : { ...variant.data },
      )
      this.#variantOf.set(converted.id, variant.id)
      this.#restoreCaret(converted, caret)
      return this.#accepted(this.captureSelection(), {
        [blockId]: converted.id,
      })
    } catch (error) {
      return refuse(
        'unsupported',
        `Cannot turn this block into ${variant.label}: ${(error as Error).message}`,
      )
    }
  }

  #restoreCaret(block: EditorJsBlock, offset: number | null) {
    if (offset === null) {
      this.#editor.caret.setToBlock(block, 'end')
      return
    }
    this.focus({
      kind: 'caret',
      documentId: this.#documentId,
      revision: String(this.#revision),
      unit: 'utf16',
      at: {
        blockId: block.id,
        offset: Math.min(offset, this.#blockText(block).length),
      },
    })
  }

  #insert(
    variantId: string,
    target: SelectionTarget | null,
    args: Readonly<Record<string, unknown>> | undefined,
  ): ExecuteResult | Promise<ExecuteResult> {
    const variant = this.#variants.find(
      (candidate) => candidate.id === variantId,
    )
    if (variant === undefined)
      return refuse('unknown-action', `No block type ${variantId}`)
    const blockId = target === null ? null : this.#focusedBlock(target)
    const block = blockId === null ? null : this.#block(blockId)
    let index = this.#editor.blocks.getBlocksCount()
    let replace = false
    if (block !== null && blockId !== null) {
      index = this.#indexOf(blockId)
      const trigger = args?.trigger as
        { start: number; end: number } | undefined
      if (trigger !== undefined) {
        // The typed trigger (`/query`) is removed as part of the same gesture.
        for (const [input, start, end] of this.#pieces({
          block,
          start: trigger.start,
          end: trigger.end,
        })) {
          const runs = readRuns(input, this.#marks)
          const text = runsText(runs)
          if (start < end && text.length >= end) {
            deleteRange(input, this.#marks, start, end)
          }
        }
        block.dispatchChange()
      }
      replace =
        this.#blockText(block).length === 0 && inputsOf(block).length > 0
      if (!replace) index += 1
    }
    if (this.#insertBlock !== undefined) {
      // The owner reads its page to decide whether an empty line is taken (what was just deleted from the
      // line is in the page by then), so it is told to have what this editor holds.
      this.root.dispatchEvent(new Event('editorcn-sync'))
      const last = this.#editor.blocks.getBlockByIndex(index - 1)
      return this.#insertThroughOwner(variant, {
        after: replace ? blockId : (last?.id ?? null),
        replace: replace ? blockId : null,
      })
    }
    const inserted = this.#editor.blocks.insert(
      variant.tool,
      variant.data === undefined ? undefined : { ...variant.data },
      undefined,
      index,
      true,
      replace,
    )
    this.#variantOf.set(inserted.id, variant.id)
    this.#editor.caret.setToBlock(inserted, 'start')
    return this.#accepted(
      this.captureSelection(),
      replace && blockId !== null ? { [blockId]: inserted.id } : undefined,
    )
  }

  async #insertThroughOwner(
    variant: BlockVariantSpec,
    at: { after: string | null; replace: string | null },
  ): Promise<ExecuteResult> {
    const result = await this.#insertBlock!(variant.kind, variant.data, at)
    if (result.status !== 'accepted') return result
    // The owner drew the block before answering.
    const inserted = this.#block(result.blockId)
    if (inserted !== null) {
      this.#variantOf.set(result.blockId, variant.id)
      this.#editor.caret.setToBlock(inserted, 'start')
    }
    return this.#accepted(
      this.captureSelection(),
      at.replace !== null ? { [at.replace]: result.blockId } : undefined,
    )
  }

  #move(direction: -1 | 1, target: SelectionTarget): ExecuteResult {
    const blockId = this.#focusedBlock(target)
    if (blockId === null)
      return refuse('target-missing', 'No block is selected')
    return this.#moveTo(
      this.#indexOf(blockId) + direction,
      target,
    )
  }

  /** The destination index for `move:to`, from an index or a sibling anchor. */
  #placementIndex(
    target: SelectionTarget,
    args: Readonly<Record<string, unknown>> | undefined,
  ): number | ExecuteResult {
    const given = (['index', 'before', 'after'] as const).filter(
      (key) => args?.[key] !== undefined,
    )
    if (given.length !== 1) {
      return refuse(
        'invalid-argument',
        'A move needs exactly one of a position, a block to go before, or a block to go after',
      )
    }
    const key = given[0]!
    const value = args![key]
    if (key === 'index') {
      return typeof value === 'number' && Number.isInteger(value)
        ? value
        : refuse('invalid-argument', 'A move needs a whole-number position')
    }
    if (typeof value !== 'string') {
      return refuse('invalid-argument', 'A placement needs a block id')
    }
    const blockId = this.#focusedBlock(target)
    if (value === blockId) {
      return refuse('invalid-argument', 'A block cannot be placed next to itself')
    }
    const anchor = this.#indexOf(value)
    if (this.#block(value) === null || anchor < 0) {
      return refuse('target-missing', 'The block to place it next to no longer exists')
    }
    const from = blockId === null ? -1 : this.#indexOf(blockId)
    // Removing the moved block first shifts every later index down by one.
    const shift = from >= 0 && from < anchor ? 1 : 0
    return key === 'before' ? anchor - shift : anchor + 1 - shift
  }

  #moveTo(to: number, target: SelectionTarget): ExecuteResult {
    const blockId = this.#focusedBlock(target)
    if (blockId === null)
      return refuse('target-missing', 'No block is selected')
    const from = this.#indexOf(blockId)
    if (from === to)
      return refuse('not-applicable', 'The block is already there')
    if (from < 0 || to < 0 || to >= this.#editor.blocks.getBlocksCount()) {
      return refuse('not-applicable', 'The block cannot move further')
    }
    // Editor.js moves the existing block node: id, text and inline content stay.
    this.#editor.blocks.move(to, from)
    this.focus(target.kind === 'block' ? null : target)
    return this.#accepted(this.captureSelection() ?? target)
  }

  #remove(target: SelectionTarget): ExecuteResult {
    const blockId = this.#focusedBlock(target)
    if (blockId === null)
      return refuse('target-missing', 'No block is selected')
    const index = this.#indexOf(blockId)
    this.#editor.blocks.delete(index)
    return this.#accepted(this.captureSelection())
  }

  /* ── focus and geometry ── */

  #domRange(target: SelectionTarget): Range | null {
    if (
      target.kind === 'range' && !this.#matchesBlockSpan(target)
    ) return null
    const points =
      target.kind === 'caret'
        ? [target.at, target.at]
        : target.kind === 'range'
          ? [target.start, target.end]
          : null
    if (points === null) return null
    const range = document.createRange()
    const [start, end] = points as [TextPoint, TextPoint]
    const startDom = this.#domPoint(start)
    const endDom = this.#domPoint(end)
    if (startDom === null || endDom === null) return null
    range.setStart(startDom.node, startDom.offset)
    range.setEnd(endDom.node, endDom.offset)
    return range
  }

  #domPoint(point: TextPoint): { node: Node; offset: number } | null {
    const block = this.#block(point.blockId)
    if (block === null) return null
    let position = 0
    const inputs = inputsOf(block)
    for (const [index, input] of inputs.entries()) {
      const length = input.textContent?.length ?? 0
      if (point.offset <= position + length || index === inputs.length - 1) {
        return pointAt(input, point.offset - position)
      }
      position += length
    }
    return null
  }

  focus(target?: SelectionTarget | null): boolean {
    const chosen = target ?? this.#state.selection
    if (chosen === null || chosen === undefined) {
      const index = Math.max(0, this.#editor.blocks.getCurrentBlockIndex())
      return this.#editor.caret.setToBlock(index, 'end')
    }
    if (chosen.documentId !== this.#documentId) return false
    if (chosen.kind === 'block') {
      const first = chosen.blockIds[0]
      return (
        first !== undefined && this.#editor.caret.setToBlock(first, 'start')
      )
    }
    const range = this.#domRange(chosen)
    if (range === null) return this.#focusNearest(chosen)
    const input = (
      range.startContainer.nodeType === 1
        ? (range.startContainer as Element)
        : range.startContainer.parentElement
    )?.closest<HTMLElement>(INPUT_SELECTOR)
    input?.focus({ preventScroll: true })
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    return true
  }

  /** The block a target names is gone or drawn again (an action replaced it): the caret goes to what is left. */
  #focusNearest(target: SelectionTarget): boolean {
    const id =
      target.kind === 'caret'
        ? target.at.blockId
        : target.kind === 'range'
          ? target.start.blockId
          : target.blockIds[0]
    const block = id === undefined ? null : this.#block(id)
    if (block !== null) return this.#editor.caret.setToBlock(block, 'end')
    const count = this.#editor.blocks.getBlocksCount()
    if (count === 0) return false
    const index = Math.min(Math.max(0, this.#editor.blocks.getCurrentBlockIndex()), count - 1)
    return this.#editor.caret.setToBlock(index, 'end')
  }

  geometry(target?: SelectionTarget | null): DOMRect | null {
    const chosen = target ?? this.#state.selection
    if (chosen === null || chosen === undefined) return null
    if (chosen.kind === 'block') {
      const first = chosen.blockIds[0]
      return first === undefined ? null : this.blockGeometry(first)
    }
    const range = this.#domRange(chosen)
    if (range === null) return null
    const rect = range.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) {
      const rects = range.getClientRects()
      if (rects.length > 0) return rects[0]!
      const input = (
        range.startContainer.nodeType === 1
          ? (range.startContainer as Element)
          : range.startContainer.parentElement
      )?.closest(INPUT_SELECTOR)
      return input?.getBoundingClientRect() ?? rect
    }
    return rect
  }

  blockGeometry(blockId: string): DOMRect | null {
    const holder = this.#block(blockId)?.holder
    if (holder === undefined) return null
    return textColumn(holder)
  }
}

/**
 * Where a block's text is: Editor.js's holder spans the whole editor, but its content column (inside its
 * own padding) is what a handle or toolbar sits beside.
 */
function textColumn(holder: HTMLElement): DOMRect {
  const content = holder.querySelector<HTMLElement>('.ce-block__content')
  if (content === null) return holder.getBoundingClientRect()
  const rect = content.getBoundingClientRect()
  const style = getComputedStyle(content)
  const start = parseFloat(style.paddingLeft) || 0
  const end = parseFloat(style.paddingRight) || 0
  return new DOMRect(rect.left + start, rect.top, Math.max(0, rect.width - start - end), rect.height)
}

function deleteRange(
  input: HTMLElement,
  marks: readonly MarkSpec[],
  start: number,
  end: number,
) {
  const runs = readRuns(input, marks)
  let position = 0
  const next = runs.flatMap((run) => {
    const length = run.kind === 'text' ? run.text.length : run.length
    const from = position
    position += length
    if (from + length <= start || from >= end) return [run]
    if (run.kind === 'atom') return []
    const keepBefore = run.text.slice(0, Math.max(0, start - from))
    const keepAfter = run.text.slice(Math.max(0, end - from))
    const text = keepBefore + keepAfter
    return text.length > 0 ? [{ ...run, text }] : []
  })
  writeRuns(input, next)
}

function refuse(
  reason: Extract<ExecuteResult, { status: 'refused' }>['reason'],
  message: string,
): ExecuteResult {
  return { status: 'refused', reason, message }
}

export function createEditorJsController(
  options: EditorJsControllerOptions,
): EditorJsController {
  return new EditorJsController(options)
}
