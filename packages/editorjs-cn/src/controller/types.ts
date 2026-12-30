/**
 * The narrow editing controller (spec §3.2).
 *
 * This replaces the donor's concrete TipTap `Editor` value, `useEditorState`,
 * `editor.isActive` and `editor.chain().focus()` with five boundaries:
 *
 *   getState / subscribe          what the surface is showing right now
 *   captureSelection / resolve    logical anchors, never DOM nodes
 *   describeActions               what may be offered, and why not
 *   execute                       one explicit request against one target
 *   focus / geometry              presentation only, never document meaning
 *
 * The controller mediates intent. It is not a document: it holds no content,
 * marks, undo stack or authorization of its own. The owner behind it (the
 * reference Editor.js controller in a standalone consumer, a document session
 * adapter in a product) answers every question and applies every change.
 */
import type { BlockCapability } from './owner.ts'

/** Opaque causal basis for a captured target. Owners choose the encoding. */
export type Revision = string

/** Offsets are UTF-16 code units in the block's text unless an owner says otherwise. */
export type OffsetUnit = 'utf16'

export interface TextPoint {
  readonly blockId: string
  readonly offset: number
}

interface TargetBase {
  /** The document the target was captured in. Never re-pointed. */
  readonly documentId: string
  /** The owner revision the anchors were captured against. */
  readonly revision: Revision
  readonly unit: OffsetUnit
  /**
   * Owner-defined fingerprints of the content the anchors were measured
   * against, keyed by block id. An owner uses them to decide whether a target
   * captured at an older revision still means the same text.
   */
  readonly basis?: Readonly<Record<string, string>>
}

export interface CaretTarget extends TargetBase {
  readonly kind: 'caret'
  readonly at: TextPoint
}

export interface RangeTarget extends TargetBase {
  readonly kind: 'range'
  readonly start: TextPoint
  readonly end: TextPoint
  /** Ordered block ids spanned at capture. Required by Editor.js for cross-block resolution. */
  readonly blockIds?: readonly string[]
}

export interface BlockSelectionTarget extends TargetBase {
  readonly kind: 'block'
  readonly blockIds: readonly string[]
}

export type SelectionTarget = CaretTarget | RangeTarget | BlockSelectionTarget

export type MarkState = 'on' | 'off' | 'mixed'

export interface HistoryState {
  readonly canUndo: boolean
  readonly canRedo: boolean
}

export interface BlockKindSummary {
  /** Registry kind id (for example `paragraph`, `heading`, `object-reference`). */
  readonly id: string
  readonly label: string
}

/** Where a document change came from, as the owner reports it. */
export type ChangeOrigin = 'local' | 'remote' | 'history' | 'unknown'

export interface EditorChange {
  readonly origin: ChangeOrigin
  /** Blocks the change touched; empty when the owner cannot say. */
  readonly blockIds: readonly string[]
}

export interface EditorState {
  /** Profile id of the surface this controller serves (composer, page, comment…). */
  readonly surface: string
  readonly documentId: string | null
  readonly ready: boolean
  readonly editable: boolean
  /** Why the surface is not editable; null when it is. */
  readonly readOnlyReason: string | null
  readonly revision: Revision
  readonly selection: SelectionTarget | null
  /** Active marks for the current selection. Absent marks are unsupported here. */
  readonly marks: Readonly<Record<string, MarkState>>
  /** Variant id of the focused block (or `mixed` across blocks); null without a block. */
  readonly blockVariant: string | null
  readonly focusedBlockId: string | null
  /** Kinds the owner supports on this surface. */
  readonly blockKinds: readonly BlockKindSummary[]
  /** Null when the owner provides no undo; undo is then never offered. */
  readonly history: HistoryState | null
  /** The most recent change the owner reported, or null when none was reported. */
  readonly lastChange: EditorChange | null
}

export type EditorStateKey = keyof EditorState

export type ActionGroup =
  | 'mark'
  | 'link'
  | 'block'
  | 'insert'
  | 'structure'
  | 'history'
  | 'reference'
  | (string & Record<never, never>)

export type ActionKind = 'toggle' | 'command'

export type ActionEffect =
  | 'format'
  | 'transform'
  | 'insert'
  | 'move'
  | 'remove'
  | 'history'
  | 'navigate'
  | 'reference'

export type ActionApplicability = 'caret' | 'range' | 'text' | 'block' | 'any'

export interface ActionArgument {
  readonly name: string
  /** `block` is a logical block id (for example a placement anchor). */
  readonly type: 'url' | 'text' | 'reference' | 'index' | 'block'
  readonly required: boolean
  readonly label: string
}

export interface ActionDescriptor {
  /** Stable id, for example `mark:bold`, `block:heading-2`, `insert:quote`, `move:up`. */
  readonly id: string
  readonly label: string
  /** Icon slot key; components map it to an icon and fall back to the label. */
  readonly icon?: string
  readonly group: ActionGroup
  readonly kind: ActionKind
  readonly effect: ActionEffect
  readonly applicability: ActionApplicability
  readonly args?: readonly ActionArgument[]
  readonly enabled: boolean
  /** Required whenever `enabled` is false, so the control can say why. */
  readonly disabledReason?: string
  /** For toggles: the state for the target the descriptor was computed for. */
  readonly pressed?: MarkState
  /** Keyboard shortcut hint, display only (for example `Mod+B`). */
  readonly shortcut?: string
  /** Search terms for insert menus. */
  readonly keywords?: readonly string[]
}

export interface ExecuteRequest {
  readonly action: string
  readonly target: SelectionTarget | null
  readonly args?: Readonly<Record<string, unknown>>
}

export type RefusalReason =
  | 'unknown-action'
  | 'not-applicable'
  | 'disabled'
  | 'read-only'
  | 'not-ready'
  | 'foreign-document'
  | 'target-missing'
  | 'invalid-offset'
  | 'invalid-argument'
  | 'unauthorized'
  | 'unsupported'

export type ConflictReason = 'stale-target' | 'concurrent-change'

export type ExecuteResult =
  | {
      readonly status: 'accepted'
      readonly revision: Revision
      /** Read back from the owner after the change, not predicted. */
      readonly selection: SelectionTarget | null
      /** Set when the owner replaced a block (for example a kind conversion). */
      readonly replacedBlocks?: Readonly<Record<string, string>>
    }
  | { readonly status: 'pending'; readonly ticket: string }
  | {
      readonly status: 'refused'
      readonly reason: RefusalReason
      readonly message: string
      /** The owner's own refusal code, passed through verbatim (for example an admission error name). */
      readonly code?: string
    }
  | {
      readonly status: 'conflict'
      readonly reason: ConflictReason
      readonly message: string
      readonly code?: string
    }

export type ResolveResult =
  | { readonly status: 'resolved'; readonly target: SelectionTarget }
  | {
      readonly status: 'refused'
      readonly reason: RefusalReason | ConflictReason
      readonly message: string
    }

export type StateListener = (
  state: EditorState,
  changed: ReadonlySet<EditorStateKey>,
) => void

export interface EditorController {
  getState(): EditorState
  /** Listeners receive the set of keys that changed; no whole-document payloads. */
  subscribe(listener: StateListener): () => void
  /** The current selection as logical anchors, or null when there is none here. */
  captureSelection(): SelectionTarget | null
  /** Re-resolve a target against the latest admissible state, or refuse. */
  resolveSelection(target: SelectionTarget): ResolveResult
  describeActions(target?: SelectionTarget | null): readonly ActionDescriptor[]
  /** What the owner allows in a block: whether it takes text, which marks it holds, whether it moves. */
  capabilityOf(blockId: string): BlockCapability
  execute(request: ExecuteRequest): Promise<ExecuteResult>
  /** Restore the mounted editor and (when given) the logical selection. */
  focus(target?: SelectionTarget | null): boolean
  /** Viewport rectangle of a target, or of the current selection. Presentation only. */
  geometry(target?: SelectionTarget | null): DOMRect | null
  /** Viewport rectangle of a block. Presentation only. */
  blockGeometry(blockId: string): DOMRect | null
  /** The element that hosts the mounted editor, for listeners and portals. */
  readonly root: HTMLElement | null
  /** The link address at a target, to prefill a link editor. Read only. */
  linkAt?(target: SelectionTarget): string | null
  /** Block ids in presentation order, for drag targets. Read only. */
  blockIds?(): readonly string[]
  /** The block a rendered element belongs to, for hover handles. Read only. */
  blockAt?(element: Element): string | null
}
