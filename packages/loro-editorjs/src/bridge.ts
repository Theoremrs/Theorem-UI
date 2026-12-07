import type { BlockToolConstructable } from '@editorjs/editorjs'
import { SessionRefusal } from './session.ts'
import type { CursorAnchor, LoroEditorSession } from './session.ts'
import { computeMinimalTextDelta, snapToBoundary } from './coordinates.ts'
import type { IdentityOptions } from './identity.ts'
import { IdentityMap } from './identity.ts'
import { CHILDREN_ATTR, ChildrenRegions } from './children.ts'
import { caretOffsets } from './tools/selection.ts'
import type { CaretHandoff } from './children.ts'
import type {
  AdaptedConflict,
  AdaptedPayload,
  AdaptedToolHooks,
} from './tools/adapted-tool.ts'
import {
  adaptedOperations,
  normalizeAdaptedData,
} from './tools/adapted-tool.ts'
import type {
  BlockId,
  BlockSnapshot,
  Operation,
  PresentationId,
  ProjectionBatch,
  ProjectionPatch,
  TextDelta,
} from './types.ts'

/** The Editor.js block API surface this bridge depends on. */
export interface BlockApiLike {
  readonly id: string
  readonly name: string
  readonly holder?: HTMLElement
  save(): Promise<unknown> | unknown
  dispatchChange?(): void
}

/** The Editor.js blocks module surface this bridge depends on. */
export interface EditorBlocksLike {
  insert(
    type?: string,
    data?: Record<string, unknown>,
    config?: unknown,
    index?: number,
    needToFocus?: boolean,
    replace?: boolean,
    id?: string,
  ): BlockApiLike
  update(id: string, data?: Record<string, unknown>): Promise<unknown> | unknown
  convert?(
    id: string,
    newType: string,
    dataOverrides?: Record<string, unknown>,
  ): Promise<unknown> | unknown
  delete(index?: number): void
  move(toIndex: number, fromIndex?: number): void
  getById(id: string): BlockApiLike | null
  getBlockByIndex(index: number): BlockApiLike | undefined
  getBlocksCount(): number
  getBlockIndex?(id: string): number
}

/** The Editor.js instance surface this bridge depends on. */
export interface EditorJsLike {
  readonly isReady?: Promise<void>
  readonly blocks: EditorBlocksLike
  on(event: string, callback: (payload: unknown) => void): void
  off?(event: string, callback: (payload: unknown) => void): void
  save?(): Promise<unknown>
  render?(data: unknown): Promise<void>
  destroy?(): void
}

/** One scope a child view is opened for. */
export interface ChildViewRequest {
  readonly block: BlockId
  readonly holder: HTMLElement
}

/**
 * How one bridge opens a view over a block's subtree.
 *
 * The binding never constructs Editor.js itself: a host supplies the factory
 * (the mount does, by recursing into its own `mountEditorJs`), so every level is
 * configured exactly as the level above it -- the same session, the same
 * registry-derived tools, the same identity rules.
 */
export type ChildViewFactory = (
  request: ChildViewRequest,
) => Promise<EditorBridge>

/** A block view owned by a native tool (its own presentation). */
export interface NativeBlockView {
  readonly blockId: BlockId
  /** Apply a projection patch to this view's own DOM. */
  applyPatch(patch: ProjectionPatch): void
  /** Current caret offset in the view (UTF-16) or null. */
  caret(): number | null
  /** Restore the caret after a projection (nearest-valid offset). */
  setCaret(offset: number): void
}

/** Tooling registration consumed by Editor.js. */
export interface NativeToolRegistration {
  readonly kind: string
  readonly tool: BlockToolConstructable
}

export interface AdaptedToolRegistration {
  readonly kind: string
  readonly tool: BlockToolConstructable
  readonly hooks?: AdaptedToolHooks
}

/** Mutable slot handed to tool instances before the bridge exists. */
export interface ToolBindingSlot {
  /** Registry key. Editor.js copies tool config, so instances resolve by id. */
  readonly id: string
  bridge: EditorBridge | null
}

const bindingRegistry = new Map<string, EditorBridge>()
let bindingSlotSequence = 0

export function createToolBindingSlot(): ToolBindingSlot {
  bindingSlotSequence += 1
  return { id: `loro-editorjs-slot-${bindingSlotSequence}`, bridge: null }
}

/**
 * Resolve a bridge from a slot id. Editor.js copies tool configuration when it
 * registers tools, so tools cannot hold a live slot object reference.
 */
export function resolveToolBinding(slotId: unknown): EditorBridge | null {
  if (typeof slotId !== 'string') return null
  return bindingRegistry.get(slotId) ?? null
}

export interface BridgeMetrics {
  hydrations: number
  inboundBatches: number
  inboundPatches: number
  inboundDeferred: number
  outboundOps: number
  wholeDocumentSaves: number
  wholeDocumentRenders: number
  blockSaves: number
  echoesSuppressed: number
  caretTransforms: number
  conflicts: number
  adoptedBlocks: number
  /** Presentation-only Editor.js API writes driven by the model. */
  presentationWrites: number
}

export interface BridgeOptions {
  readonly editor: EditorJsLike
  readonly session: LoroEditorSession
  /** Slot shared with tool configs so tools can resolve the bridge lazily. */
  readonly slot?: ToolBindingSlot
  readonly nativeTools?: readonly NativeToolRegistration[]
  readonly adaptedTools?: readonly AdaptedToolRegistration[]
  /** Subtree this presentation covers: null = document roots. */
  readonly scope?: BlockId | null
  readonly identity?: IdentityOptions
  readonly onConflict?: (conflict: AdaptedConflict) => void
  /**
   * The element Editor.js draws this view in.
   *
   * Only the keys the binding owns need it (`indent`): they are read at this
   * element in the capture phase, before Editor.js's own per-block handlers,
   * so a structural key is the binding's decision rather than the plugin's.
   */
  readonly holder?: HTMLElement
  /**
   * Open a child view over a block's subtree. Absent = children are not drawn
   * (nesting is opt-in; a presentation that cannot nest must not be silently
   * asked to).
   */
  readonly childView?: ChildViewFactory
  /** Caret hand-off shared by every level of one mount. */
  readonly handoff?: CaretHandoff
  /** Own Tab/Shift+Tab as indent/outdent of the focused block. */
  readonly indent?: boolean
}

/** Structural change event as Editor.js dispatches it (`block changed`). */
export interface ChangeEventLike {
  readonly type: string
  readonly detail: {
    readonly target: BlockApiLike
    readonly index?: number
    readonly fromIndex?: number
    readonly toIndex?: number
  }
}

export interface BeforeInputLike {
  readonly blockId: BlockId
  readonly inputType: string
  readonly data?: string | null
  readonly text: string
  readonly selection?: { readonly start: number; readonly end: number } | null
}

export interface InputLike {
  readonly blockId: BlockId
  readonly text: string
}

export interface CompositionLike {
  readonly blockId: BlockId
  readonly text: string
  readonly caret?: number | null
}

export interface PasteLike {
  readonly blockId: BlockId
  readonly text: string
  readonly html?: string | null
  readonly selection?: { readonly start: number; readonly end: number } | null
}

export interface DropLike {
  readonly blockId: BlockId
  readonly toIndex: number
}

export interface KeyLike {
  readonly key: string
  readonly metaKey?: boolean
  readonly ctrlKey?: boolean
  readonly shiftKey?: boolean
  readonly altKey?: boolean
}

/**
 * Binds an Editor.js instance to a {@link LoroEditorSession}.
 *
 * Outbound: Editor.js gestures become session operations. Inbound: session
 * projection patches reach only the affected views and never re-enter the
 * outbound path (`inboundSuppressed`).
 *
 * The bridge never calls `editor.save()` or `editor.render()`: hydration and
 * remote projection are block-scoped Editor.js API calls, and both counters are
 * exposed in {@link BridgeMetrics} so tests can assert they stay at zero.
 */
export class EditorBridge {
  readonly editor: EditorJsLike
  readonly session: LoroEditorSession
  readonly identity: IdentityMap
  readonly metrics: BridgeMetrics = {
    hydrations: 0,
    inboundBatches: 0,
    inboundPatches: 0,
    inboundDeferred: 0,
    outboundOps: 0,
    wholeDocumentSaves: 0,
    wholeDocumentRenders: 0,
    blockSaves: 0,
    echoesSuppressed: 0,
    caretTransforms: 0,
    conflicts: 0,
    adoptedBlocks: 0,
    presentationWrites: 0,
  }
  readonly conflicts: AdaptedConflict[] = []

  private readonly scope: BlockId | null
  private readonly slot: ToolBindingSlot | undefined
  private readonly nativeKinds = new Map<BlockId, string>()
  private readonly adaptedKinds = new Set<string>()
  private readonly adaptedHooks = new Map<string, AdaptedToolHooks>()
  private readonly views = new Map<BlockId, NativeBlockView>()
  private readonly adaptedState = new Map<
    BlockId,
    { baseline: AdaptedPayload; queue: Promise<void>; generation: number }
  >()
  private readonly composing = new Map<BlockId, { domText: string }>()
  /** Blocks whose projection is already reflected by the tool that wrote them. */
  private readonly selfApplied = new Set<BlockId>()
  /** Presentation ids this bridge has inserted (identity bookkeeping). */
  private readonly presentedIds = new Set<PresentationId>()
  private readonly inboundSuppressed = new Map<PresentationId, number>()
  private readonly unsubscribers: Array<() => void> = []
  private readonly onConflict?: (conflict: AdaptedConflict) => void
  private focus: {
    block: BlockId
    caret: number
    cursor: CursorAnchor | null
  } | null = null
  /** The child views this presentation opens, one per block with children. */
  private children: ChildrenRegions | null = null
  /** Caret a structural move took out of this view, shared by every level. */
  private readonly handoff: CaretHandoff | undefined
  private inboundActive = 0
  private disposed = false
  /** Presentations a batch took away; Editor.js may have left a placeholder. */
  private removedPresentations = 0

  constructor(options: BridgeOptions) {
    this.editor = options.editor
    this.session = options.session
    this.scope = options.scope ?? null
    this.slot = options.slot
    this.onConflict = options.onConflict
    this.identity = new IdentityMap(options.identity)
    for (const registration of options.nativeTools ?? [])
      this.registerNativeKind(registration)
    for (const registration of options.adaptedTools ?? []) {
      this.adaptedKinds.add(registration.kind)
      if (registration.hooks !== undefined)
        this.adaptedHooks.set(registration.kind, registration.hooks)
    }
    this.handoff = options.handoff
    if (options.childView !== undefined) {
      this.children = new ChildrenRegions(
        this.session,
        options.childView,
        options.handoff,
        (block, error) => this.recordRefusal(block, error, 'child-view'),
      )
      this.children.own(this)
    }
    if (options.slot !== undefined) {
      options.slot.bridge = this
      bindingRegistry.set(options.slot.id, this)
    }
    if (options.indent === true && options.holder !== undefined) {
      const holder = options.holder
      const onKeyDown = (event: Event) =>
        this.handleStructureKey(event as KeyboardEvent)
      holder.addEventListener('keydown', onKeyDown, true)
      this.unsubscribers.push(() =>
        holder.removeEventListener('keydown', onKeyDown, true),
      )
    }
    this.unsubscribers.push(
      this.session.subscribe((batch) => this.onModelBatch(batch)),
    )
    const onChange = (payload: unknown) => this.handleBlockChanged(payload)
    this.editor.on('block changed', onChange)
    this.unsubscribers.push(() => this.editor.off?.('block changed', onChange))
  }

  // ------------------------------------------------------------------ identity

  blockIdFor(presentationId: PresentationId): BlockId | null {
    return this.identity.durableOf(presentationId)
  }

  presentationIdFor(blockId: BlockId): PresentationId {
    return (
      this.identity.presentationOf(blockId) ??
      this.identity.presentationIdFor(blockId)
    )
  }

  private registerNativeKind(registration: NativeToolRegistration): void {
    const kind = registration.kind
    const tool = registration.tool as unknown as { kind?: string }
    if (tool.kind === undefined) tool.kind = kind
  }

  // ----------------------------------------------------------------- hydration

  /**
   * Present the scope's current model state. This is the one hydration read
   * (counted in `session.metrics.fullSnapshots`) and it never uses
   * `editor.render()` or `editor.save()`.
   *
   * A scoped view reads its parent's children, never the document: a nested
   * level is one block's subtree, so mounting k levels costs k bounded reads
   * rather than k whole-document ones.
   */
  hydrate(): void {
    this.metrics.hydrations += 1
    this.clearUnidentified()
    if (this.scope === null) {
      const snapshot = this.session.snapshot()
      let index = 0
      for (const block of snapshot.blocks) {
        if (block.parent !== null) continue
        this.presentInsert(block, index)
        index += 1
      }
    } else {
      const children = this.session.childIds(this.scope)
      children.forEach((block, index) =>
        this.presentInsert(this.session.blockSnapshot(block), index),
      )
    }
    this.clearUnidentified()
    this.reconcileChildren()
  }

  /**
   * Remove presentation blocks with no durable identity: Editor.js's initial
   * placeholder, a block it inserts when the last one it had goes, and any
   * leftover from a different model. Every block the model holds is presented
   * under an identity; a block without one is not the document's.
   */
  private clearUnidentified(): void {
    for (
      let index = this.editor.blocks.getBlocksCount() - 1;
      index >= 0;
      index -= 1
    ) {
      const block = this.editor.blocks.getBlockByIndex(index)
      if (block === undefined) continue
      if (this.identity.durableOf(block.id) !== null) continue
      this.metrics.presentationWrites += 1
      this.withInboundSuppression([block.id], () => {
        this.editor.blocks.delete(index)
      })
      this.presentedIds.delete(block.id)
    }
  }

  private presentInsert(block: BlockSnapshot, index?: number): void {
    const presentationId = this.identity.presentationIdFor(block.id)
    if (this.hasPresentation(presentationId)) {
      this.identity.bind(presentationId, block.id)
      return
    }
    this.metrics.presentationWrites += 1
    this.withInboundSuppression([presentationId], () => {
      this.editor.blocks.insert(
        block.kind,
        this.presentationData(block),
        this.toolConfig(block.kind),
        index,
        false,
        false,
        presentationId,
      )
    })
    this.identity.bind(presentationId, block.id)
    this.presentedIds.add(presentationId)
    if (this.adaptedKinds.has(block.kind)) {
      this.adaptedState.set(block.id, {
        baseline: { text: block.text, fields: { ...block.attrs } },
        queue: Promise.resolve(),
        generation: 0,
      })
    }
  }

  private hasPresentation(presentationId: PresentationId): boolean {
    return this.presentedIds.has(presentationId)
  }

  /**
   * Per-block tool configuration. Native tools resolve the bridge from the
   * binding slot; adapted tools carry their registration so capture can use the
   * right text field and hooks.
   */
  toolConfig(kind: string): Record<string, unknown> {
    const hooks = this.adaptedHooks.get(kind)
    return {
      bridgeSlotId: this.slot?.id,
      adaptedKind: this.adaptedKinds.has(kind) ? kind : undefined,
      adaptedText: hooks?.textField,
    }
  }

  private presentationData(block: BlockSnapshot): Record<string, unknown> {
    const hooks = this.adaptedHooks.get(block.kind)
    if (!this.adaptedKinds.has(block.kind)) return {}
    const textField = hooks?.textField ?? 'text'
    return { ...block.attrs, [textField]: block.text }
  }

  // ------------------------------------------------------------------ inbound

  private onModelBatch(batch: ProjectionBatch): void {
    if (this.disposed) return
    if (batch.source !== 'local') this.metrics.inboundBatches += 1
    for (const patch of batch.patches) {
      this.applyProjection(patch)
      if (batch.source !== 'local') this.metrics.inboundPatches += 1
    }
    // Editor.js inserts a block of its own whenever its last one goes, so a
    // projection that took presentations away may have left one behind. Only a
    // batch that actually removed one asks the model anything: a keystroke or a
    // remote text patch does not sweep the editor's blocks, and does not even
    // read the scope's children.
    if (this.removedPresentations > 0) {
      this.removedPresentations = 0
      const scoped = this.scope === null || this.session.hasBlock(this.scope)
      if (scoped && this.session.childIds(this.scope).length > 0)
        this.clearUnidentified()
    }
    // Only a change of the tree's shape can change which blocks have children:
    // a keystroke in one block must not walk the scope (spec §6.1's affected-
    // block rule).
    if (batch.patches.some(isStructural)) this.reconcileChildren()
  }

  private presented(block: BlockId): boolean {
    if (!this.session.hasBlock(block)) return false
    return this.session.parentOf(block) === this.scope
  }

  private presentationIndexOf(block: BlockId): number {
    const siblings = this.session.childIds(this.scope)
    return siblings.indexOf(block)
  }

  /**
   * Apply one model projection to presentation. Inbound patches touch only the
   * affected views and are suppressed while they run, so they can never be
   * mistaken for authored edits downstream.
   */
  private applyProjection(patch: ProjectionPatch): void {
    const block = patchBlockId(patch)
    if (patch.type === 'block-inserted') {
      if (patch.block.parent !== this.scope) return
      this.presentInsert(
        patch.block,
        Math.max(0, this.presentationIndexOf(patch.block.id)),
      )
      return
    }
    if (!this.presented(block)) {
      // A block this view no longer presents stops being drawn here: it was
      // removed from the document, or it moved to another scope (an indent into
      // a child view, an outdent back to this one) and the view that holds it
      // now draws it. Leaving its presentation behind would show one block in
      // two places and write edits to the wrong parent.
      if (patch.type === 'block-removed' || patch.type === 'block-moved')
        this.removePresentation(block)
      return
    }
    switch (patch.type) {
      case 'text':
        this.applyTextProjection(patch.block, patch)
        return
      case 'marks':
        this.routeView(block, patch)
        return
      case 'kind':
        this.applyKindProjection(block, patch.kind)
        return
      case 'attrs':
        this.applyAttrsProjection(block)
        return
      case 'block-removed':
        this.removePresentation(block)
        return
      case 'block-moved':
        this.applyMoveProjection(block, patch.parent, patch.index)
        return
    }
  }

  private applyTextProjection(
    block: BlockId,
    patch: Extract<ProjectionPatch, { type: 'text' }>,
  ): void {
    if (this.selfApplied.has(block)) return
    if (this.composing.has(block)) {
      // IME owns the DOM: the composition reconcile projects the final model text.
      this.metrics.inboundDeferred += 1
      return
    }
    const view = this.views.get(block)
    if (view !== undefined) {
      const anchor = this.captureViewAnchor(block, view)
      this.routeView(block, patch)
      this.restoreViewAnchor(block, view, anchor)
      return
    }
    if (this.adaptedKinds.has(this.session.blockKind(block))) {
      this.refreshAdaptedBlock(block, true)
    }
  }

  private routeView(block: BlockId, patch: ProjectionPatch): void {
    const view = this.views.get(block)
    if (view === undefined) return
    this.metrics.presentationWrites += 1
    view.applyPatch(patch)
  }

  private captureViewAnchor(
    block: BlockId,
    view: NativeBlockView,
  ): { offset: number; cursor: CursorAnchor } | null {
    if (this.focus === null || this.focus.block !== block) return null
    const caret = view.caret()
    if (caret === null) return null
    // The anchor is a Loro cursor captured while the model was still unchanged
    // (selection events), so it survives the change this patch reports.
    const cursor =
      this.focus.caret === caret && this.focus.cursor !== null
        ? this.focus.cursor
        : this.session.captureCursor(block, caret)
    if (cursor === null) return null
    return { offset: caret, cursor }
  }

  private restoreViewAnchor(
    block: BlockId,
    view: NativeBlockView,
    anchor: { offset: number; cursor: CursorAnchor } | null,
  ): void {
    if (anchor === null) return
    const resolved = this.session.resolveCursor(anchor.cursor)
    const text = this.session.blockText(block)
    const target =
      resolved === null ? snapToBoundary(text, anchor.offset) : resolved.offset
    const offset = Math.max(0, Math.min(target, text.length))
    this.metrics.caretTransforms += 1
    view.setCaret(offset)
    this.focus = {
      block,
      caret: offset,
      cursor: this.session.captureCursor(block, offset),
    }
  }

  private applyKindProjection(block: BlockId, kind: string): void {
    const view = this.views.get(block)
    if (view !== undefined) {
      this.routeView(block, { type: 'kind', block, kind })
      return
    }
    const presentationId = this.presentationIdFor(block)
    if (this.editor.blocks.convert === undefined) return
    this.metrics.presentationWrites += 1
    this.withInboundSuppression([presentationId], () => {
      void this.editor.blocks.convert?.(presentationId, kind)
    })
  }

  private applyAttrsProjection(block: BlockId): void {
    if (this.selfApplied.has(block)) return
    const view = this.views.get(block)
    if (view !== undefined) {
      this.routeView(block, {
        type: 'attrs',
        block,
        attrs: this.session.blockAttrs(block),
        changed: [],
      })
      return
    }
    if (this.adaptedKinds.has(this.session.blockKind(block)))
      this.refreshAdaptedBlock(block, true)
  }

  private applyMoveProjection(
    block: BlockId,
    parent: BlockId | null,
    index: number,
  ): void {
    if (parent !== this.scope) {
      this.removePresentation(block)
      return
    }
    const presentationId = this.presentationIdFor(block)
    if (!this.presentedIds.has(presentationId)) {
      this.presentInsert(this.session.blockSnapshot(block), index)
      return
    }
    const from = this.editor.blocks.getBlockIndex?.(presentationId) ?? -1
    if (from < 0) {
      this.presentedIds.delete(presentationId)
      this.presentInsert(this.session.blockSnapshot(block), index)
      return
    }
    const to = this.presentationIndexOf(block)
    if (from === to) return
    this.metrics.presentationWrites += 1
    this.withInboundSuppression([presentationId], () => {
      this.editor.blocks.move(to, from)
    })
  }

  private removePresentation(block: BlockId): void {
    // Whatever this block's children were drawn as goes with it, before its own
    // holder leaves: a child view is only ever a view of this block's subtree.
    this.children?.release(block)
    this.removedPresentations += 1
    // Read the caret BEFORE the block's DOM goes. Editor.js moves the document's
    // selection into another block when it deletes the block the selection was
    // in, so the caret read after the delete would be that other block's.
    const focus = this.focus
    if (focus !== null && focus.block === block) {
      this.focus = null
      this.attachHandoff(block, focus.caret)
    }
    const presentationId = this.presentationIdFor(block)
    if (!this.presentedIds.has(presentationId)) {
      this.identity.forget(presentationId)
      return
    }
    const index = this.editor.blocks.getBlockIndex?.(presentationId) ?? -1
    if (index < 0) {
      this.presentedIds.delete(presentationId)
      this.identity.forget(presentationId)
      return
    }
    this.metrics.presentationWrites += 1
    this.withInboundSuppression([presentationId], () => {
      this.editor.blocks.delete(index)
    })
    this.presentedIds.delete(presentationId)
    this.views.delete(block)
    this.adaptedState.delete(block)
    this.identity.forget(presentationId)
  }

  /**
   * Remember the caret a structural move takes out of this view.
   *
   * A block the document still holds was moved to another scope -- indented into
   * a child view, outdented back to the parent -- so the same block, the same
   * caret and the same session are waiting there. View state only: nothing is
   * written.
   */
  private attachHandoff(block: BlockId, caret: number): void {
    if (this.handoff === undefined) return
    if (!this.session.hasBlock(block)) return
    this.handoff.block = block
    this.handoff.caret = caret
  }

  // ------------------------------------------------------ children and structure

  /** Every child view this presentation holds (diagnostics and leak checks). */
  get childViews(): EditorBridge[] {
    return this.children?.bridges() ?? []
  }

  /**
   * Make this scope's children regions agree with the model.
   *
   * Runs when the tree's shape changed and after hydration, never per keystroke:
   * a text, mark or attribute patch cannot change which blocks have children.
   * It walks only the blocks this view presents -- the scope, not the document.
   */
  private reconcileChildren(): void {
    const regions = this.children
    if (regions === null) return
    for (const presentationId of [...this.presentedIds]) {
      const block = this.identity.durableOf(presentationId)
      if (block === null) continue
      if (!this.presented(block)) {
        regions.release(block)
        continue
      }
      regions.reconcile(
        block,
        this.holderOf(block),
        this.session.childIds(block).length,
      )
    }
    this.restoreHandoff()
  }

  /** The element Editor.js draws one presented block in. */
  private holderOf(block: BlockId): HTMLElement | null {
    const api = this.editor.blocks.getById(this.presentationIdFor(block))
    return api?.holder ?? null
  }

  /**
   * Put the caret in a block this view presents.
   *
   * Used when a structural move carried the caret in from another scope: the
   * block is the same block and the offset is the offset it had. It is the same
   * caret bookkeeping a projection patch uses, never a new selection of a
   * different line.
   */
  focusBlock(block: BlockId, caret: number): void {
    if (this.disposed) return
    const view = this.views.get(block)
    if (view === undefined) return
    const text = this.session.blockText(block)
    const offset = Math.max(0, Math.min(caret, text.length))
    this.metrics.caretTransforms += 1
    this.focus = {
      block,
      caret: offset,
      cursor: this.session.captureCursor(block, offset),
    }
    this.holderOf(block)?.querySelector<HTMLElement>('[data-block-id]')?.focus()
    view.setCaret(offset)
  }

  /**
   * Take a caret a move handed over, or answer false when another scope has it.
   *
   * False is not a failure: the block went to a view this one does not draw (a
   * grandchild level, or the scope above), and that view claims it when it
   * exists.
   */
  claimFocus(block: BlockId, caret: number): boolean {
    if (this.disposed) return false
    if (!this.presented(block)) return false
    if (this.handoff !== undefined) this.handoff.block = null
    this.focusBlock(block, caret)
    return true
  }

  /** Give a handed-over caret to the view that holds its block now. */
  private restoreHandoff(): void {
    const handoff = this.handoff
    const block = handoff?.block ?? null
    if (handoff === undefined || block === null) return
    if (!this.session.hasBlock(block)) {
      handoff.block = null
      return
    }
    if (this.presented(block)) {
      this.claimFocus(block, handoff.caret)
      return
    }
    // `claim` walks down into a child view that holds the block, and up through
    // this view's owner when none of its own levels does (an outdent).
    if (this.children?.claim(block, handoff.caret) === true)
      handoff.block = null
  }

  /**
   * Tab / Shift+Tab as a structural move, read before Editor.js sees the key.
   *
   * Read at the mount's holder in the capture phase, because Editor.js binds its
   * own Tab on every block holder ("move the caret to the next block") and would
   * have run it already by the time a key bubbles up. Three keys are not this
   * view's to take, and each is answered before anything is acted on:
   *
   * - a key from a control that is not text (a checklist box, a button, a
   *   field): it keeps its own focus order;
   * - a key from a region another view owns -- a child view of this one --
   *   because that view's binding decides;
   * - a key that is a tool's own: the deepest editable on the path is not the
   *   block's element, which is how a tool whose text lives in another editor
   *   (the composer's CodeMirror code block) keeps its keys;
   * - a key pressed with a modifier, which is a shortcut's.
   *
   * What is left is Tab in one of this scope's blocks: the block moves, and the
   * key does not also move Editor.js's caret to the next block.
   */
  private handleStructureKey(event: KeyboardEvent): void {
    if (this.disposed) return
    if (event.key !== 'Tab') return
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const target = event.target as Element | null
    if (target === null || typeof target.closest !== 'function') return
    if (target.closest(CONTROL_SELECTOR) !== null) return
    const editable = closestEditable(target)
    if (editable === null || editable !== editable.closest('[data-block-id]'))
      return
    if (this.children?.owns(target.closest(`[${CHILDREN_ATTR}]`)) === true)
      return
    // The block is the one the key was typed in -- read from the event, not from
    // whatever this view last believed: a key arrives with its own context, and
    // a projection taken between the caret moving and the key arriving would
    // otherwise move the wrong block.
    const held = editable.getAttribute('data-block-id')
    if (held === null || !this.presented(held)) return
    const caret =
      this.focus?.block === held
        ? this.focus.caret
        : (caretOffsets(editable)?.start ?? 0)
    event.preventDefault()
    event.stopPropagation()
    this.moveStructural(held, event.shiftKey === true, caret)
  }

  /**
   * Indent (`outdent` false) or outdent the block holding the caret.
   *
   * Indenting puts the block last among its previous sibling's children;
   * outdenting puts it directly after the parent it leaves. Either way it is one
   * session transaction -- one commit, one undo step -- and the structure is the
   * canonical tree, so no kind is involved. A move the tree does not allow (a
   * first sibling has nothing to indent into, a root has nothing to outdent to)
   * is left undone rather than guessed.
   */
  moveFocused(outdent: boolean): boolean {
    const focus = this.focus
    if (focus === null || !this.presented(focus.block)) return false
    return this.moveStructural(focus.block, outdent, focus.caret)
  }

  private moveStructural(
    block: BlockId,
    outdent: boolean,
    caret: number,
  ): boolean {
    if (this.disposed) return false
    const parent = this.session.parentOf(block)
    let target: { parent: BlockId | null; index: number } | null = null
    if (!outdent) {
      const siblings = this.session.childIds(parent)
      const at = siblings.indexOf(block)
      const previous = at > 0 ? siblings[at - 1] : undefined
      if (previous !== undefined)
        target = {
          parent: previous,
          index: this.session.childIds(previous).length,
        }
    } else if (parent !== null) {
      const grandparent = this.session.parentOf(parent)
      const siblings = this.session.childIds(grandparent)
      const at = siblings.indexOf(parent)
      target = { parent: grandparent, index: at < 0 ? siblings.length : at + 1 }
    }
    if (target === null) return false
    try {
      // The gesture's own caret, recorded before the move changes any DOM.
      this.attachHandoff(block, caret)
      this.metrics.outboundOps += 1
      this.session.moveBlock(
        { block, parent: target.parent, index: target.index },
        { group: `${outdent ? 'outdent' : 'indent'}:${block}` },
      )
      return true
    } catch (error) {
      if (this.handoff !== undefined) this.handoff.block = null
      this.recordRefusal(block, error, 'structure')
      return false
    }
  }

  private withInboundSuppression(
    presentationIds: readonly PresentationId[],
    work: () => void,
  ): void {
    this.inboundActive += 1
    for (const id of presentationIds)
      this.inboundSuppressed.set(id, (this.inboundSuppressed.get(id) ?? 0) + 1)
    try {
      work()
    } finally {
      this.inboundActive -= 1
    }
  }

  private consumeSuppression(presentationId: PresentationId): boolean {
    const count = this.inboundSuppressed.get(presentationId)
    if (count === undefined) return this.inboundActive > 0
    if (count <= 1) this.inboundSuppressed.delete(presentationId)
    else this.inboundSuppressed.set(presentationId, count - 1)
    return true
  }

  // ----------------------------------------------------------------- adapters

  private handleBlockChanged(payload: unknown): void {
    if (this.disposed) return
    try {
      for (const event of normalizeChangePayload(payload)) {
        const presentationId = event.detail.target.id
        const suppressed = this.consumeSuppression(presentationId)
        if (suppressed) {
          this.metrics.echoesSuppressed += 1
          const block = this.identity.durableOf(presentationId)
          if (block !== null) this.resetAdaptedBaseline(block)
          continue
        }
        switch (event.type) {
          case 'block-changed':
            this.handleChanged(event)
            break
          case 'block-added':
            this.handleAdded(event)
            break
          case 'block-removed':
            this.handleRemoved(presentationId)
            break
          case 'block-moved':
            this.handleMoved(event)
            break
        }
      }
    } catch (error) {
      // Never break Editor.js's event dispatcher chain.
      this.recordRefusal(null, error, 'change-event')
    }
  }

  private handleChanged(event: ChangeEventLike): void {
    const presentationId = event.detail.target.id
    const block = this.identity.durableOf(presentationId)
    if (block === null) return
    // A block the document no longer shows (another writer removed or parked it)
    // can still be in Editor.js's DOM for a moment: its change event is not an
    // edit to the document, and acting on it would name a block the session does
    // not hold -- a refusal recorded against a block that is already gone.
    if (!this.session.hasBlock(block)) {
      this.identity.forget(presentationId)
      return
    }
    if (!this.adaptedKinds.has(event.detail.target.name)) return
    void this.captureAdapted(event.detail.target, block)
  }

  private handleAdded(event: ChangeEventLike): void {
    const target = event.detail.target
    const presentationId = target.id
    const known = this.identity.durableOf(presentationId)
    if (known !== null) return
    void this.adoptAdded(target)
  }

  private handleRemoved(presentationId: PresentationId): void {
    const block = this.identity.durableOf(presentationId)
    if (block === null) return
    if (!this.session.hasBlock(block)) {
      this.identity.forget(presentationId)
      return
    }
    try {
      this.metrics.outboundOps += 1
      this.session.trashBlock({ block }, { group: `remove:${block}` })
    } catch (error) {
      this.recordRefusal(block, error, 'remove')
    }
    this.views.delete(block)
    this.adaptedState.delete(block)
    this.identity.forget(presentationId)
  }

  private handleMoved(event: ChangeEventLike): void {
    const presentationId = event.detail.target.id
    const block = this.identity.durableOf(presentationId)
    if (block === null) return
    const toIndex = event.detail.toIndex ?? this.presentationIndexOf(block)
    const desired = toIndex < 0 ? 0 : toIndex
    if (this.session.parentOf(block) !== this.scope) return
    try {
      this.metrics.outboundOps += 1
      this.session.moveBlock(
        { block, parent: this.scope, index: desired },
        { group: `move:${block}` },
      )
    } catch (error) {
      this.recordRefusal(block, error, 'move')
    }
  }

  private async adoptAdded(target: BlockApiLike): Promise<void> {
    const kind = target.name
    let text = ''
    let fields: Record<string, unknown> = {}
    try {
      const saved = await target.save()
      const payload = normalizeAdaptedData(saved, this.adaptedHooks.get(kind))
      text = payload.text ?? ''
      fields = { ...payload.fields }
    } catch (error) {
      this.recordRefusal(null, error, 'adopt')
      return
    }
    const index = this.editor.blocks.getBlockIndex?.(target.id) ?? undefined
    const blockId = crypto.randomUUID()
    try {
      this.metrics.outboundOps += 1
      this.metrics.adoptedBlocks += 1
      this.session.addBlock(
        { id: blockId, parent: this.scope, index, kind, text, attrs: fields },
        { group: `adopt:${target.id}` },
      )
      this.identity.bind(target.id, blockId)
      if (this.adaptedKinds.has(kind)) {
        this.adaptedState.set(blockId, {
          baseline: { text, fields },
          queue: Promise.resolve(),
          generation: 0,
        })
      }
    } catch (error) {
      this.recordRefusal(null, error, 'adopt')
    }
  }

  /** Capture one affected block only, against its known causal baseline. */
  private captureAdapted(target: BlockApiLike, block: BlockId): void {
    const state = this.ensureAdaptedState(block)
    state.queue = state.queue
      .then(async () => {
        // The block can be gone by the time the tool's own save resolves (a
        // capture is queued behind an earlier one): a save for a block the
        // document no longer holds is dropped, not written against it.
        if (!this.session.hasBlock(block)) return
        this.metrics.blockSaves += 1
        const saved = await target.save()
        if (this.disposed) return
        const payload = normalizeAdaptedData(
          saved,
          this.adaptedHooks.get(this.session.blockKind(block)),
        )
        this.reconcileAdapted(block, payload, state)
      })
      .catch((error: unknown) => {
        this.recordRefusal(block, error, 'capture')
      })
  }

  private ensureAdaptedState(block: BlockId): {
    baseline: AdaptedPayload
    queue: Promise<void>
    generation: number
  } {
    const existing = this.adaptedState.get(block)
    if (existing !== undefined) return existing
    const created = {
      baseline: {
        text: this.session.blockText(block),
        fields: { ...this.session.blockAttrs(block) },
      },
      queue: Promise.resolve(),
      generation: 0,
    }
    this.adaptedState.set(block, created)
    return created
  }

  private reconcileAdapted(
    block: BlockId,
    payload: AdaptedPayload,
    state: {
      baseline: AdaptedPayload
      queue: Promise<void>
      generation: number
    },
  ): void {
    if (
      payload.text === state.baseline.text &&
      sameFields(payload.fields, state.baseline.fields)
    )
      return
    if (!this.session.hasBlock(block)) return
    const hooks = this.adaptedHooks.get(this.session.blockKind(block))
    const baselineText = state.baseline.text ?? ''
    const headText = this.session.blockText(block)
    const localText = payload.text

    let operations: Operation[]
    if (localText !== undefined && localText !== baselineText) {
      const local = computeMinimalTextDelta(baselineText, localText)
      if (local === null) {
        state.baseline = { text: headText, fields: payload.fields }
        return
      }
      // Map the captured region onto the current head. The capture is only
      // trusted for the region it actually changed: a stale or unmappable
      // region is refused, never applied as a whole-block replacement.
      const mapped = mapRegionOntoHead(baselineText, headText, local)
      if (mapped === null) {
        this.recordConflict({
          block,
          code: 'stale-capture',
          detail: { baseline: baselineText, head: headText, local: localText },
          recoverable: payload,
        })
        state.baseline = {
          text: headText,
          fields: { ...this.session.blockAttrs(block) },
        }
        return
      }
      const intended = applyTextDeltaAt(
        headText,
        mapped.index,
        mapped.deleted,
        local.inserted,
      )
      operations = adaptedOperations({
        block,
        baseline: { text: headText, fields: state.baseline.fields },
        current: { text: intended, fields: payload.fields },
        modelText: headText,
        hooks,
      })
    } else {
      operations = adaptedOperations({
        block,
        baseline: { text: headText, fields: state.baseline.fields },
        current: { text: headText, fields: payload.fields },
        modelText: headText,
        hooks,
      })
    }
    if (operations.length === 0) {
      state.baseline = { text: headText, fields: payload.fields }
      return
    }
    this.selfApplied.add(block)
    try {
      this.metrics.outboundOps += operations.length
      this.session.transact(operations, { group: `adapt:${block}` })
      state.generation += 1
      state.baseline = {
        text: payload.text ?? headText,
        fields: payload.fields,
      }
    } catch (error) {
      this.recordRefusal(block, error, 'adapt')
      state.baseline = {
        text: this.session.blockText(block),
        fields: { ...this.session.blockAttrs(block) },
      }
    } finally {
      this.selfApplied.delete(block)
    }
  }

  private resetAdaptedBaseline(block: BlockId): void {
    if (!this.session.hasBlock(block)) return
    this.adaptedState.set(block, {
      baseline: {
        text: this.session.blockText(block),
        fields: { ...this.session.blockAttrs(block) },
      },
      queue: Promise.resolve(),
      generation: 0,
    })
  }

  /** Block-scoped Editor.js update from model state (no whole-document render). */
  private refreshAdaptedBlock(block: BlockId, inbound: boolean): void {
    const presentationId = this.presentationIdFor(block)
    const index = this.editor.blocks.getBlockIndex?.(presentationId) ?? -1
    if (index < 0) return
    const snapshot = this.session.blockSnapshot(block)
    this.metrics.presentationWrites += 1
    const work = () => {
      try {
        void this.editor.blocks.update(
          presentationId,
          this.presentationData(snapshot),
        )
      } catch (error) {
        this.recordRefusal(block, error, 'refresh-adapted')
      }
    }
    if (inbound) this.withInboundSuppression([presentationId], work)
    else work()
    this.adaptedState.set(block, {
      baseline: { text: snapshot.text, fields: { ...snapshot.attrs } },
      queue: Promise.resolve(),
      generation: 0,
    })
  }

  // ------------------------------------------------------------------- views

  registerView(view: NativeBlockView): void {
    this.views.set(view.blockId, view)
    this.nativeKinds.set(view.blockId, this.session.blockKind(view.blockId))
  }

  unregisterView(blockId: BlockId): void {
    this.views.delete(blockId)
    this.nativeKinds.delete(blockId)
  }

  presenting(block: BlockId): BlockSnapshot {
    return this.session.blockSnapshot(block)
  }

  // --------------------------------------------------------------- gestures

  /** Editor.js `beforeinput`: exact deltas when the browser supplies them. */
  handleBeforeInput(event: BeforeInputLike): boolean {
    if (
      event.inputType === 'historyUndo' ||
      event.inputType === 'historyRedo'
    ) {
      return this.handleHistory(
        event.inputType === 'historyUndo' ? 'undo' : 'redo',
      )
    }
    if (this.composing.has(event.blockId)) return false
    const selection = event.selection ?? null
    const group = `input:${event.blockId}`
    try {
      switch (event.inputType) {
        case 'insertText': {
          const text = event.data ?? ''
          if (text.length === 0) return false
          return this.applyTextGesture(event.blockId, selection, text, group)
        }
        case 'insertParagraph':
          return this.splitAt(event.blockId, selection, group)
        case 'insertLineBreak': {
          const at = this.caretOffset(event.blockId, selection)
          this.metrics.outboundOps += 1
          this.session.insertText(
            {
              block: event.blockId,
              at: { index: at, space: 'utf16' },
              text: '\n',
            },
            { group },
          )
          return true
        }
        case 'deleteContentBackward':
        case 'deleteWordBackward':
        case 'deleteSoftLineBackward':
          return this.deleteBackward(event.blockId, selection, group)
        case 'deleteContentForward':
        case 'deleteWordForward':
        case 'deleteSoftLineForward':
          return this.deleteForward(event.blockId, selection, group)
        case 'deleteByCut':
        case 'deleteByDrag': {
          if (selection === null || selection.start === selection.end)
            return false
          this.metrics.outboundOps += 1
          this.session.deleteText(
            {
              block: event.blockId,
              at: { index: selection.start, space: 'utf16' },
              length: {
                index: selection.end - selection.start,
                space: 'utf16',
              },
            },
            { group },
          )
          return true
        }
        case 'insertFromPaste':
        case 'insertFromDrop':
          return false
        default:
          return false
      }
    } catch (error) {
      this.recordRefusal(event.blockId, error, 'beforeinput')
      return false
    }
  }

  /** Editor.js `input`: reconcile the affected block against the model head. */
  handleInput(event: InputLike): void {
    if (this.composing.has(event.blockId)) return
    this.reconcileBlockText(event.blockId, event.text, `input:${event.blockId}`)
  }

  handleCompositionStart(event: CompositionLike): void {
    this.composing.set(event.blockId, { domText: event.text })
  }

  /**
   * Finish IME composition. The composed text is always kept: when the model
   * moved underneath, the composition is rebased onto the new head instead of
   * being discarded or overwriting remote work.
   */
  handleCompositionEnd(event: CompositionLike): void {
    const state = this.composing.get(event.blockId)
    this.composing.delete(event.blockId)
    if (state === undefined) {
      this.reconcileBlockText(event.blockId, event.text, `ime:${event.blockId}`)
      return
    }
    const delta = computeMinimalTextDelta(state.domText, event.text)
    if (delta === null) return
    if (!this.session.hasBlock(event.blockId)) return
    const modelText = this.session.blockText(event.blockId)
    const group = `ime:${event.blockId}`
    if (modelText === state.domText) {
      this.emitDelta(event.blockId, delta, group)
      return
    }
    const baseRegion = state.domText.slice(
      delta.index,
      delta.index + delta.deleted,
    )
    const headRegion = modelText.slice(delta.index, delta.index + delta.deleted)
    if (baseRegion === headRegion && delta.index <= modelText.length) {
      this.emitDelta(event.blockId, delta, group)
      return
    }
    // Nearest-valid rebase: keep the composed characters, do not delete remote text.
    if (delta.inserted.length === 0) return
    const at = snapToBoundary(
      modelText,
      Math.min(delta.index + (event.caret ?? 0), modelText.length),
    )
    try {
      this.metrics.outboundOps += 1
      this.session.insertText(
        {
          block: event.blockId,
          at: { index: at, space: 'utf16' },
          text: delta.inserted,
        },
        { group },
      )
      this.recordConflict({
        block: event.blockId,
        code: 'composition-rebased',
        detail: { inserted: delta.inserted, at },
        recoverable: { text: event.text, fields: {} },
      })
    } catch (error) {
      this.recordRefusal(event.blockId, error, 'composition')
    }
  }

  /** Multi-line paste: one new sibling block per line, anchored at the selection. */
  handlePaste(event: PasteLike): void {
    const text = sanitizePastedText(event.text)
    if (text.length === 0) return
    const selection = event.selection ?? null
    const group = `paste:${event.blockId}`
    if (!text.includes('\n')) {
      this.applyTextGesture(event.blockId, selection, text, group)
      return
    }
    const lines = text.split('\n')
    const first = lines[0] ?? ''
    this.applyTextGesture(event.blockId, selection, first, group)
    const parent = this.session.parentOf(event.blockId)
    let index = this.session.childIds(parent).indexOf(event.blockId) + 1
    const kind = this.session.blockKind(event.blockId)
    for (const line of lines.slice(1)) {
      try {
        this.metrics.outboundOps += 1
        this.session.addBlock({ parent, index, kind, text: line }, { group })
      } catch (error) {
        this.recordRefusal(event.blockId, error, 'paste')
        return
      }
      index += 1
    }
  }

  /** Drag-and-drop inside the editor maps to a canonical move, not delete/add. */
  handleDrop(event: DropLike): void {
    if (!this.session.hasBlock(event.blockId)) return
    try {
      this.metrics.outboundOps += 1
      this.session.moveBlock(
        {
          block: event.blockId,
          parent: this.session.parentOf(event.blockId),
          index: event.toIndex,
        },
        { group: `drop:${event.blockId}` },
      )
    } catch (error) {
      this.recordRefusal(event.blockId, error, 'drop')
    }
  }

  /** Selection is view state, never an authored edit. */
  handleSelectionChange(event: {
    blockId: BlockId
    caret: number | null
    collapsed: boolean
  }): void {
    if (event.caret === null) {
      this.focus = null
      return
    }
    if (!event.collapsed) {
      this.focus = { block: event.blockId, caret: event.caret, cursor: null }
      return
    }
    this.focus = {
      block: event.blockId,
      caret: event.caret,
      cursor: this.session.captureCursor(event.blockId, event.caret),
    }
  }

  /** Undo/redo keys belong to the session, never to the DOM. */
  handleKeyDown(event: KeyLike): boolean {
    const undoKey =
      (event.metaKey === true || event.ctrlKey === true) &&
      event.key.toLowerCase() === 'z'
    const redoKey =
      (event.metaKey === true || event.ctrlKey === true) &&
      (event.key.toLowerCase() === 'y' ||
        (event.shiftKey === true && event.key.toLowerCase() === 'z'))
    if (redoKey) return this.handleHistory('redo')
    if (undoKey) return this.handleHistory('undo')
    return false
  }

  handleHistory(direction: 'undo' | 'redo'): boolean {
    const changed =
      direction === 'undo' ? this.session.undo() : this.session.redo()
    this.metrics.outboundOps += 1
    return changed
  }

  private applyTextGesture(
    block: BlockId,
    selection: { start: number; end: number } | null,
    text: string,
    group: string,
  ): boolean {
    const modelText = this.session.blockText(block)
    const start =
      selection === null
        ? modelText.length
        : Math.min(selection.start, modelText.length)
    const end =
      selection === null ? start : Math.min(selection.end, modelText.length)
    const ops: Operation[] = []
    if (end > start) {
      ops.push({
        type: 'text-delete',
        block,
        at: { index: start, space: 'utf16' },
        length: { index: end - start, space: 'utf16' },
      })
    }
    ops.push({
      type: 'text-insert',
      block,
      at: { index: start, space: 'utf16' },
      text,
    })
    this.metrics.outboundOps += ops.length
    this.session.transact(ops, { group })
    return true
  }

  private splitAt(
    block: BlockId,
    selection: { start: number; end: number } | null,
    group: string,
  ): boolean {
    const modelText = this.session.blockText(block)
    const at =
      selection === null
        ? modelText.length
        : Math.min(selection.start, modelText.length)
    this.metrics.outboundOps += 1
    this.session.splitBlock(
      { block, at: { index: at, space: 'utf16' } },
      { group },
    )
    return true
  }

  private deleteBackward(
    block: BlockId,
    selection: { start: number; end: number } | null,
    group: string,
  ): boolean {
    const modelText = this.session.blockText(block)
    const start =
      selection === null
        ? modelText.length
        : Math.min(selection.start, modelText.length)
    const end =
      selection === null ? start : Math.min(selection.end, modelText.length)
    if (end > start) {
      this.metrics.outboundOps += 1
      this.session.deleteText(
        {
          block,
          at: { index: start, space: 'utf16' },
          length: { index: end - start, space: 'utf16' },
        },
        { group },
      )
      return true
    }
    if (start === 0) return false
    const from = previousCodePointStart(modelText, start)
    this.metrics.outboundOps += 1
    this.session.deleteText(
      {
        block,
        at: { index: from, space: 'utf16' },
        length: { index: start - from, space: 'utf16' },
      },
      { group },
    )
    return true
  }

  private deleteForward(
    block: BlockId,
    selection: { start: number; end: number } | null,
    group: string,
  ): boolean {
    const modelText = this.session.blockText(block)
    const start =
      selection === null
        ? modelText.length
        : Math.min(selection.start, modelText.length)
    const end =
      selection === null ? start : Math.min(selection.end, modelText.length)
    if (end > start) return this.deleteBackward(block, selection, group)
    if (start >= modelText.length) return false
    const to = nextCodePointEnd(modelText, start)
    this.metrics.outboundOps += 1
    this.session.deleteText(
      {
        block,
        at: { index: start, space: 'utf16' },
        length: { index: to - start, space: 'utf16' },
      },
      { group },
    )
    return true
  }

  private caretOffset(
    block: BlockId,
    selection: { start: number; end: number } | null,
  ): number {
    if (selection !== null)
      return Math.min(selection.end, this.session.blockText(block).length)
    return this.session.blockText(block).length
  }

  private reconcileBlockText(
    block: BlockId,
    domText: string,
    group: string,
  ): void {
    if (!this.session.hasBlock(block)) return
    const modelText = this.session.blockText(block)
    const delta = computeMinimalTextDelta(modelText, domText)
    if (delta === null) return
    this.emitDelta(block, delta, group)
  }

  private emitDelta(block: BlockId, delta: TextDelta, group: string): void {
    const ops: Operation[] = []
    if (delta.deleted > 0) {
      ops.push({
        type: 'text-delete',
        block,
        at: { index: delta.index, space: 'utf16' },
        length: { index: delta.deleted, space: 'utf16' },
      })
    }
    if (delta.inserted.length > 0) {
      ops.push({
        type: 'text-insert',
        block,
        at: { index: delta.index, space: 'utf16' },
        text: delta.inserted,
      })
    }
    if (ops.length === 0) return
    try {
      this.metrics.outboundOps += ops.length
      this.session.transact(ops, { group })
    } catch (error) {
      this.recordRefusal(block, error, 'reconcile')
    }
  }

  private recordRefusal(
    block: BlockId | null,
    error: unknown,
    phase: string,
  ): void {
    const code = error instanceof SessionRefusal ? error.code : 'failed'
    this.recordConflict({
      block,
      code: `refused:${code}`,
      detail: {
        phase,
        message: error instanceof Error ? error.message : String(error),
      },
    })
  }

  private recordConflict(conflict: AdaptedConflict): void {
    this.conflicts.push(conflict)
    this.metrics.conflicts += 1
    this.onConflict?.(conflict)
  }

  // --------------------------------------------------------------- lifecycle

  /** Live subscriptions this bridge holds (for leak checks and diagnostics). */
  get activeListeners(): number {
    return (
      this.unsubscribers.length +
      this.views.size +
      this.adaptedState.size +
      (this.children?.size ?? 0)
    )
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    // Every level under this view goes first: a child view is a view of this
    // presentation's blocks, and it must not outlive the editor that drew it.
    this.children?.dispose()
    this.children = null
    if (this.slot !== undefined) {
      bindingRegistry.delete(this.slot.id)
      this.slot.bridge = null
    }
    for (const unsubscribe of this.unsubscribers) unsubscribe()
    this.unsubscribers.length = 0
    this.views.clear()
    this.adaptedState.clear()
    this.composing.clear()
    this.inboundSuppressed.clear()
    this.nativeKinds.clear()
  }

  get isDisposed(): boolean {
    return this.disposed
  }
}

function sameFields(
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
): boolean {
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]))
}

/**
 * Map a change region captured against `baseline` onto the current `head`.
 *
 * Returns null when the region cannot be mapped safely (the local change landed
 * inside text another peer changed); the caller then refuses with a named,
 * recoverable conflict rather than replacing the block.
 */
export function mapRegionOntoHead(
  baseline: string,
  head: string,
  local: TextDelta,
): { index: number; deleted: number } | null {
  if (baseline === head) return { index: local.index, deleted: local.deleted }
  const remote = computeMinimalTextDelta(baseline, head)
  if (remote === null) return { index: local.index, deleted: local.deleted }
  let index: number
  if (local.index <= remote.index) {
    index = local.index
  } else if (local.index >= remote.index + remote.deleted) {
    index = local.index + remote.inserted.length - remote.deleted
  } else {
    return null
  }
  if (local.deleted > 0) {
    const expected = baseline.slice(local.index, local.index + local.deleted)
    if (head.slice(index, index + local.deleted) !== expected) return null
  }
  if (index < 0 || index > head.length) return null
  return { index, deleted: local.deleted }
}

/** Replace a region of `text` with `inserted` at a UTF-16 offset. */
export function applyTextDeltaAt(
  text: string,
  index: number,
  deleted: number,
  inserted: string,
): string {
  return text.slice(0, index) + inserted + text.slice(index + deleted)
}

/** The block a projection patch addresses. */
export function patchBlockId(patch: ProjectionPatch): BlockId {
  return patch.type === 'block-inserted' ? patch.block.id : patch.block
}

/**
 * Whether a projection changed the tree's shape, and so which blocks have
 * children. Text, mark and attribute patches never do; a kind change can, because
 * Editor.js's own conversion replaces the block's DOM (and the children region
 * drawn in it).
 */
function isStructural(patch: ProjectionPatch): boolean {
  return (
    patch.type === 'block-inserted' ||
    patch.type === 'block-removed' ||
    patch.type === 'block-moved' ||
    patch.type === 'kind'
  )
}

/** Elements that keep their own keys: they are not an editor's text. */
const CONTROL_SELECTOR = 'input, textarea, select, button'

/**
 * The nearest element the browser treats as editable text.
 *
 * Read from the property rather than a `[contenteditable="true"]` selector: a
 * tool sets it as one (`NativeTool.createContent`), and a DOM implementation is
 * free not to reflect it into an attribute.
 */
function closestEditable(node: Element): HTMLElement | null {
  let current: Element | null = node
  while (current !== null) {
    if ((current as HTMLElement).isContentEditable === true)
      return current as HTMLElement
    current = current.parentElement
  }
  return null
}

function previousCodePointStart(text: string, index: number): number {
  const i = Math.max(1, index)
  const code = text.charCodeAt(i - 1)
  if (code >= 0xdc00 && code <= 0xdfff && i >= 2) {
    const high = text.charCodeAt(i - 2)
    if (high >= 0xd800 && high <= 0xdbff) return i - 2
  }
  return i - 1
}

function nextCodePointEnd(text: string, index: number): number {
  const i = Math.max(0, Math.min(index, text.length - 1))
  const code = text.charCodeAt(i)
  if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
    const low = text.charCodeAt(i + 1)
    if (low >= 0xdc00 && low <= 0xdfff) return i + 2
  }
  return i + 1
}

/** Strip control characters and normalize newlines from untrusted paste. */
export function sanitizePastedText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\u00a0/g, ' ')
}

/** Accept Editor.js dispatcher payloads, `onChange` batches and raw events. */
export function normalizeChangePayload(payload: unknown): ChangeEventLike[] {
  if (payload === null || payload === undefined) return []
  if (Array.isArray(payload))
    return payload.flatMap((item) => normalizeChangePayload(item))
  const candidate = payload as {
    event?: unknown
    type?: unknown
    detail?: unknown
  }
  if (candidate.event !== undefined)
    return normalizeChangePayload(candidate.event)
  if (typeof candidate.type === 'string' && candidate.detail !== undefined) {
    return [payload as ChangeEventLike]
  }
  return []
}

/** Build the Editor.js `tools` config for a bridge that does not exist yet. */
export function buildToolsConfig(
  slot: ToolBindingSlot,
  options: {
    nativeTools?: readonly NativeToolRegistration[]
    adaptedTools?: readonly AdaptedToolRegistration[]
  },
): Record<
  string,
  {
    class: BlockToolConstructable
    config: { bridgeSlotId: string; adaptedKind?: string; adaptedText?: string }
  }
> {
  const tools: Record<
    string,
    {
      class: BlockToolConstructable
      config: {
        bridgeSlotId: string
        adaptedKind?: string
        adaptedText?: string
      }
    }
  > = {}
  for (const registration of options.nativeTools ?? []) {
    tools[registration.kind] = {
      class: registration.tool,
      config: { bridgeSlotId: slot.id },
    }
  }
  for (const registration of options.adaptedTools ?? []) {
    tools[registration.kind] = {
      class: registration.tool,
      config: {
        bridgeSlotId: slot.id,
        adaptedKind: registration.kind,
        adaptedText: registration.hooks?.textField,
      },
    }
  }
  return tools
}
