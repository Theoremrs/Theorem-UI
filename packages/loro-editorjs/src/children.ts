// SOURCING: spec §6.3 -- "Represent nesting in the canonical tree. [...] A
// nested tool may mount child views, including an Editor.js instance if
// necessary, only against the same session and the relevant subtree. No
// independent child snapshots or competing undo stacks."
//
// A child view is not a second document. Every level is an `EditorBridge` over
// the SAME `LoroEditorSession` -- one Loro document, one outbox, one undo stack
// -- scoped to one block of the canonical tree (`BridgeOptions.scope`). What
// this module owns is presentation only:
//
// - where a level is drawn: a region at the foot of its parent's block,
//   `<div class="loro-children" data-block-children="<parent block id>">`,
// - when a level exists: exactly while the model says the block has children,
// - when it goes: the block has none left, the parent's presentation went, or
//   the view that held it was disposed.
//
// Nothing here knows a block kind. Nesting is a property of the canonical tree,
// so a kind this build has never seen nests with no code, and every level's
// tools are the same registry-derived registrations the top level mounts.
import type { EditorBridge, ChildViewFactory } from './bridge.ts'
import type { LoroEditorSession } from './session.ts'
import type { BlockId } from './types.ts'

/** Attribute naming the region that holds one block's children. */
export const CHILDREN_ATTR = 'data-block-children'
/** Class of a children region (the sheet indents on it). */
export const CHILDREN_CLASS = 'loro-children'

/**
 * A caret that a structural move took out of one scope, waiting for whichever
 * scope now holds its block.
 *
 * One per mount, shared by every level under it: a block that moves out of the
 * view that had the caret (an indent into a child view, an outdent back to the
 * parent) is the same block in the same document, so the caret should land in
 * it rather than beside it. It is a hand-off of view state, never an edit.
 */
export interface CaretHandoff {
  block: BlockId | null
  caret: number
}

/** One level: the region element and the bridge drawn inside it. */
interface Level {
  readonly parent: BlockId
  readonly element: HTMLElement
  bridge: EditorBridge | null
  /** The level is being created; a second reconcile must not create another. */
  mounting: boolean
  /** A caret that arrived before the level's bridge did. */
  wanted: { block: BlockId; caret: number } | null
}

/**
 * The child views of one bridge, one per presented block that has children.
 *
 * Created by the bridge itself, so a scoped view is opened for whatever the
 * model says, and closed when it stops saying it.
 */
export class ChildrenRegions {
  private readonly session: LoroEditorSession
  private readonly create: ChildViewFactory
  private readonly handoff: CaretHandoff | undefined
  private readonly onFailure:
    ((block: BlockId, error: unknown) => void) | undefined
  private readonly levels = new Map<BlockId, Level>()
  /** The bridge these levels are drawn for; a claim it does not hold goes up. */
  private owner: EditorBridge | null = null
  private disposed = false

  constructor(
    session: LoroEditorSession,
    create: ChildViewFactory,
    handoff?: CaretHandoff,
    onFailure?: (block: BlockId, error: unknown) => void,
  ) {
    this.session = session
    this.create = create
    this.handoff = handoff
    this.onFailure = onFailure
  }

  /** Name the view these levels belong to (its scope is the one above them). */
  own(bridge: EditorBridge): void {
    this.owner = bridge
  }

  /** How many child views are open (diagnostics and leak checks). */
  get size(): number {
    return this.levels.size
  }

  /** Every child view this bridge holds, for diagnostics and tests. */
  bridges(): EditorBridge[] {
    return [...this.levels.values()].flatMap((level) =>
      level.bridge === null ? [] : [level.bridge],
    )
  }

  /**
   * Make one block's children region agree with the model.
   *
   * `holder` is the block's own presentation element (Editor.js's `.ce-block`),
   * or null when the block has no DOM of its own yet. The region is created
   * lazily: a block with no children gets no region and no editor.
   */
  reconcile(
    parent: BlockId,
    holder: HTMLElement | null,
    children: number,
  ): void {
    if (this.disposed) return
    if (children === 0) {
      this.release(parent)
      return
    }
    if (holder === null) return
    let level = this.levels.get(parent)
    // A converted block gets a new holder: the region inside the old one went
    // with it, and so did the level's editor. The region is drawn inside the
    // block's content wrapper, so `contains` (not parenthood) is the test.
    if (level !== undefined && !holder.contains(level.element)) {
      this.release(parent)
      level = undefined
    }
    if (level === undefined) {
      level = {
        parent,
        element: this.region(parent, holder),
        bridge: null,
        mounting: false,
        wanted: null,
      }
      this.levels.set(parent, level)
      this.open(level)
      return
    }
    if (level.bridge === null && !level.mounting) this.open(level)
  }

  /** Close one block's children region, and the editor drawn in it. */
  release(parent: BlockId): void {
    const level = this.levels.get(parent)
    if (level === undefined) return
    this.levels.delete(parent)
    level.element.remove()
    if (level.bridge === null) return
    const bridge = level.bridge
    level.bridge = null
    destroyBridge(bridge)
  }

  /**
   * Whether `element` is one of this bridge's own regions.
   *
   * A keystroke typed in a child view bubbles through the parent's DOM; the
   * parent must be able to tell that region from a block of its own.
   */
  owns(element: Element | null): boolean {
    if (element === null) return false
    for (const level of this.levels.values())
      if (level.element === element) return true
    return false
  }

  /**
   * Hand a caret to whichever view holds its block now.
   *
   * A level of this bridge first (a block indented into a child view), then the
   * scope above this view (a block outdented back to its parent): the same
   * block, the same document, one caret. False when neither holds it.
   */
  claim(block: BlockId, caret: number): boolean {
    if (this.disposed) return false
    const parent = this.session.parentOf(block)
    if (parent === null) return false
    const level = this.levels.get(parent)
    if (level !== undefined) {
      if (level.bridge === null) {
        level.wanted = { block, caret }
        return true
      }
      level.bridge.focusBlock(block, caret)
      return true
    }
    return this.owner?.claimFocus(block, caret) ?? false
  }

  /** Tear every level down (the view they were drawn in is going away). */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const parent of [...this.levels.keys()]) this.release(parent)
  }

  // ----------------------------------------------------------------- internals

  private region(parent: BlockId, holder: HTMLElement): HTMLElement {
    const doc = holder.ownerDocument
    const element = doc.createElement('div')
    element.className = CHILDREN_CLASS
    element.setAttribute(CHILDREN_ATTR, parent)
    // Keys typed in a child view are the child view's. Editor.js binds its own
    // block gestures (Enter, Backspace, Tab, `/`) on each block holder, and a
    // nested editor's events bubble through the parent's holder: without this
    // the parent would act on its own current block for a key the person typed
    // two levels down. Bubble phase, so the child view's own handlers -- the
    // ones below this element -- have already run.
    element.addEventListener('keydown', (event) => event.stopPropagation())
    // Inside the block's own content wrapper (Editor.js's `ce-block__content`),
    // not beside it: that wrapper is what the page's reading column and its
    // pane/width rules already place, so a level starts at its parent's content
    // edge with no second copy of that geometry here. The wrapper is found from
    // the block's holder, which Editor.js owns.
    const content = holder.querySelector('.ce-block__content')
    ;(content ?? holder).appendChild(element)
    return element
  }

  private open(level: Level): void {
    level.mounting = true
    const created = Promise.resolve().then(() =>
      this.create({ block: level.parent, holder: level.element }),
    )
    created.catch((error) => this.onFailure?.(level.parent, error))
    void created.then(
      (bridge) => {
        level.mounting = false
        // The region may have been released while its editor was being readied.
        if (this.levels.get(level.parent) !== level) {
          destroyBridge(bridge)
          return
        }
        level.bridge = bridge
        const wanted = level.wanted ?? this.pendingHandoff(level.parent)
        level.wanted = null
        if (wanted !== null) {
          if (this.handoff !== undefined) this.handoff.block = null
          bridge.focusBlock(wanted.block, wanted.caret)
        }
      },
      () => {
        // A level that cannot be created leaves the block's children undrawn,
        // which its owner has to be able to see and report -- never a silent
        // hole in the document.
        level.mounting = false
        if (this.levels.get(level.parent) === level) this.release(level.parent)
      },
    )
  }

  /** A caret this mount is holding for a block that belongs to `parent`. */
  private pendingHandoff(
    parent: BlockId,
  ): { block: BlockId; caret: number } | null {
    const block = this.handoff?.block ?? null
    if (block === null) return null
    if (this.session.parentOf(block) !== parent) return null
    return { block, caret: this.handoff?.caret ?? 0 }
  }
}

/** Dispose a bridge and the Editor.js instance it drew. */
export function destroyBridge(bridge: EditorBridge): void {
  bridge.dispose()
  const editor = bridge.editor as unknown as { destroy?: () => void }
  try {
    editor.destroy?.()
  } catch {
    // A holder that has already left the document cannot be destroyed again.
  }
}
