// SOURCING: `@theorem/automerge-editorjs` (`DeferredPage` snapshot/subscribe/attach, `PageSession`
// onChange/undo/redo/changeKind/setAttrs, `pageCapabilities` and its `PageEditError` codes, `toolFor`,
// `scalar`) and `editorjs-cn/controller`'s owner seam (`OwnerStatusSource`, `BlockCapabilityPolicy`,
// `HistoryProvider`, `lockedBlock`). Plan: docs/plans/editorcn-editorjs/S2-S3-INTEGRATION-PLAN.md §3.
//
// Tells an Editorcn controller what the page owner says, and nothing else. It holds no document state:
// the session stays the one writer, the binding stays the one DOM <-> page path, and this module only
// reads them.
//
// - Status. Projected (and hydrated but not yet attached to the painted DOM) is `hydrating`: content is
//   visible, nothing is editable. `ready` only after `attach` accepted the cursor the editor painted.
//   The revision is the owner's cursor, cached from the page's own notifications rather than recomputed
//   on every read.
// - Capabilities. Per block id, from the page record's own `kind` and `trashedAt`, never from the
//   Editor.js tool (several kinds share one renderer) and never by projecting the page. Anything the
//   registration or this binding cannot vouch for fails closed.
// - History. Undo and redo are the session's, by origin. The binding flushes first so the last
//   keystrokes are in the page before the step is taken.
// - Kind and attribute writes go to the session, and its refusal codes come back verbatim.

import type {
  DeferredPage,
  DeferredPageState,
  PageBinding,
  PageCapabilities,
  PageChange,
  PageSession,
} from '@theorem/automerge-editorjs'
import { DeferredPageError, PageEditError, scalar, toolFor } from '@theorem/automerge-editorjs'
import type {
  BlockCapability,
  BlockCapabilityPolicy,
  BlockRef,
  ChangeOrigin,
  EditorChange,
  ExecuteResult,
  HistoryProvider,
  HistoryState,
  OwnerStatus,
  OwnerStatusSource,
} from 'editorjs-cn/controller'
import { lockedBlock } from 'editorjs-cn/controller'

export interface PageOwnerOptions {
  page: DeferredPage
  /** From `pageCapabilities(registration)`, the registration of `GET /api/documents/v2/blocks`. */
  capabilities: PageCapabilities
  /** Set for a document this person may read but not edit (a legacy note, no permission). */
  readOnly?: string
}

export interface PageOwner {
  readonly owner: OwnerStatusSource
  readonly capabilities: BlockCapabilityPolicy
  readonly history: HistoryProvider
  /**
   * The session for the binding, once the editor shows the session's revision. Refuses with the page's
   * own `page_hydrating` or `projection_stale`; on success the controller turns `ready`.
   */
  attach(renderedCursor: string): PageSession
  /** The mounted binding, so undo, redo and kind changes flush the DOM first. */
  bind(binding: PageBinding | null): void
  /** Convert a block through the session (one undo step); refusals keep the owner's code. */
  changeKind(id: string, kind: string, attrs?: Record<string, unknown>): ExecuteResult
  setAttrs(id: string, attrs: Record<string, unknown>): ExecuteResult
  dispose(): void
}

const ORIGIN: Record<PageChange['origin'], ChangeOrigin> = {
  local: 'local',
  remote: 'remote',
  undo: 'history',
  redo: 'history',
  reset: 'unknown',
}

const HYDRATING = 'The page is still opening'
const STALE = 'The page changed while it opened; it is being redrawn'

export function pageOwner(options: PageOwnerOptions): PageOwner {
  const { page, capabilities, readOnly } = options
  const listeners = new Set<(change?: EditorChange) => void>()
  let state: DeferredPageState = page.snapshot()
  let attached: PageSession | null = null
  let binding: PageBinding | null = null
  let stopSession: (() => void) | null = null
  // Before hydration only the projection knows each block's kind: one map, built once, for display.
  let projected: Map<string, string> | null = null

  const emit = (change?: EditorChange) => {
    for (const listener of listeners) listener(change)
  }

  const stopPage = page.subscribe((next) => {
    const phaseChanged = next.phase !== state.phase
    state = next
    if (phaseChanged) emit()
  })

  const status = (): OwnerStatus => {
    if (attached === null) return { phase: 'hydrating', reason: HYDRATING, revision: state.revision }
    if (readOnly !== undefined) return { phase: 'read-only', reason: readOnly, revision: state.revision }
    return { phase: 'ready', revision: state.revision }
  }

  const kindOf = (session: PageSession | null, id: string): { kind: string; trashed: boolean } | null => {
    if (session === null) {
      projected ??= new Map(page.projection.blocks.map((block) => [block.view.id, block.view.kind]))
      const kind = projected.get(id)
      return kind === undefined ? null : { kind, trashed: false }
    }
    const record = session.doc.blocks[id]
    if (record === undefined) return null
    return { kind: scalar(record.kind) ?? '', trashed: scalar(record.trashedAt) !== null }
  }

  const policy: BlockCapabilityPolicy = (block: BlockRef): BlockCapability => {
    const found = kindOf(attached, block.id)
    if (found === null) return lockedBlock('This block is not in the page')
    const { kind } = found
    if (attached === null) return { ...lockedBlock(HYDRATING), kind }
    if (found.trashed) return { ...lockedBlock('This block was removed'), kind }
    const spec = capabilities.kinds.get(kind)
    if (spec === undefined) return { ...lockedBlock(`The page does not register ${kind || 'this'} blocks`), kind }
    if (!spec.editable) return { ...lockedBlock(`${kind} blocks are read-only here`), kind }
    // The DOM shows another kind than the page holds (a redraw is pending): act on neither.
    if (toolFor(kind) !== block.tool) return { ...lockedBlock('This block is being redrawn'), kind }
    return {
      kind,
      editable: true,
      movable: true,
      marks: spec.marks.map((mark) => mark.key),
      convertsTo: spec.conversions.filter((rule) => rule.toEditable).map((rule) => rule.to),
    }
  }

  const history: HistoryProvider = {
    state(): HistoryState {
      if (attached === null || readOnly !== undefined) return { canUndo: false, canRedo: false }
      // Typing Editor.js has not reported yet is not in the session, but undo flushes it first. The
      // binding answers from its observer's marks, without reading the DOM.
      const pending = attached.canUndo ? false : (binding?.hasPendingEdits() ?? false)
      return { canUndo: attached.canUndo || pending, canRedo: attached.canRedo }
    },
    undo() {
      if (attached === null || readOnly !== undefined) return false
      binding?.flush()
      return attached.undo()
    },
    redo() {
      if (attached === null || readOnly !== undefined) return false
      binding?.flush()
      return attached.redo()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }

  const write = (run: (session: PageSession) => void): ExecuteResult => {
    const current = status()
    if (current.phase !== 'ready' || attached === null) {
      return {
        status: 'refused',
        reason: current.phase === 'read-only' ? 'read-only' : 'not-ready',
        message: current.reason ?? HYDRATING,
        // The page's own code while projected; the controller's convention otherwise.
        code: (current.phase === 'hydrating' ? state.refusal : null) ?? `owner:${current.phase}`,
      }
    }
    binding?.flush()
    try {
      run(attached)
    } catch (error) {
      if (error instanceof PageEditError) {
        const reason = error.code.startsWith('field_') ? 'invalid-argument' : 'not-applicable'
        return { status: 'refused', reason, message: error.message, code: error.code }
      }
      throw error
    }
    return { status: 'accepted', revision: state.revision, selection: null }
  }

  return {
    owner: {
      status,
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    capabilities: policy,
    history,
    attach(renderedCursor) {
      let session: PageSession
      try {
        session = page.attach(renderedCursor)
      } catch (error) {
        if (error instanceof DeferredPageError && error.code === 'projection_stale') {
          emit()
          throw new DeferredPageError('projection_stale', STALE)
        }
        throw error
      }
      if (attached !== session) {
        stopSession?.()
        attached = session
        // The page's own watcher runs first (it subscribed at hydration), so `state.revision` is already
        // this change's when listeners hear of it.
        stopSession = session.onChange((change) =>
          emit({ origin: ORIGIN[change.origin], blockIds: [...change.blocks] }),
        )
        emit()
      }
      return session
    },
    bind(next) {
      binding = next
    },
    changeKind(id, kind, attrs = {}) {
      return write((session) => session.changeKind(id, kind, capabilities, attrs))
    },
    setAttrs(id, attrs) {
      return write((session) => session.setAttrs(id, attrs, capabilities))
    },
    dispose() {
      stopPage()
      stopSession?.()
      listeners.clear()
    },
  }
}
