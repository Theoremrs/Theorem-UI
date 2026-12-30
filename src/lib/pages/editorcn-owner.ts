// SOURCING: `@theorem/automerge-editorjs` (`DeferredPage` snapshot/subscribe/attach, `PageSession`
// onChange/undo/redo/changeKind/setAttrs, `pageCapabilities` and its `PageEditError` codes, `toolFor`,
// `scalar`) and `editorjs-cn/controller`'s owner seam (`OwnerStatusSource`, `BlockCapabilityPolicy`,
// `HistoryProvider`, `lockedBlock`). Plan: docs/plans/editorcn-editorjs/S2-S3-INTEGRATION-PLAN.md §3.
//
// Tells an Editorcn controller what the page owner says, and nothing else. It holds no document state:
// the session stays the one writer, the binding stays the one DOM <-> page path, and this module only
// reads them.
//
// - Status. Accepts either an already-open `PageSession` (from `NoteEngineDocument`) or a `DeferredPage`
//   (for projected pre-hydration flows). For a `DeferredPage`, projected (and hydrated but not yet attached
//   to the painted DOM) is `hydrating`: content is visible, nothing is editable; `ready` only after `attach`
//   accepted the cursor the editor painted.
// - Capabilities. Per block id, from the page record's own `kind` and `trashedAt`, never from the
//   Editor.js tool (several kinds share one renderer) and never by projecting the page. Anything the
//   registration or this binding cannot vouch for fails closed.
// - History. Undo and redo are the session's, by origin. The binding flushes first so the last
//   keystrokes are in the page before the step is taken.
// - Kind, attribute and insert writes go to the session, and its refusal codes come back verbatim. The
//   kinds a host draws with its own tools (`capabilities.hosted`) are named by those tools.

import type {
  DeferredPage,
  DeferredPageState,
  PageBinding,
  PageCapabilities,
  NewBlock,
  PageChange,
  PageSession,
  PageSliceSpec,
  Placement,
} from '@theorem/automerge-editorjs'
import {
  DeferredPageError,
  PageEditError,
  blockView,
  encodeHeads,
  scalar,
  scopeAttrs,
  scopePlace,
  sliceRoot,
  sliceWriter,
  stepRefusal,
  toolFor,
} from '@theorem/automerge-editorjs'
import type {
  BlockCapability,
  BlockCapabilityPolicy,
  BlockInsertResult,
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
import { toBase64 } from '@/lib/sync/base64'
import { newBlockId } from './markdown-blocks'

export type PageOwnerOptions = PageOwnerBase &
  (
    | {
        page: DeferredPage
        session?: undefined
      }
    | {
        session: PageSession
        page?: undefined
      }
  )

interface PageOwnerBase {
  /** From `pageCapabilities(registration)`, the registration of `GET /api/documents/v2/blocks`. */
  capabilities: PageCapabilities
  /** Set for a document this person may read but not edit (a legacy note, no permission). */
  readOnly?: string
  /**
   * The part of the page this owner's editor shows. Every block written through the owner lands where that
   * view shows it, however it came in (`scopePlace`), and the slice's own root is never taken away.
   */
  slice?: PageSliceSpec
}

/**
 * What the page's sync loop last learned from the server. A refused push means the server would not admit
 * material the session holds (and the sync core retains it): every later edit would build on it, so the
 * page stops taking edits and says why, with the server's own code (the page admission's reason when the
 * server named one, which is the more specific of the two). Conflicts and retries are the loop's
 * business and never stop editing.
 */
export interface SyncReport {
  /** Local changes the server has not accepted yet. */
  pendingLocal: number
  refusal: { code?: string; admission?: string; reason: string } | null
}

export interface PageOwner {
  readonly owner: OwnerStatusSource
  readonly capabilities: BlockCapabilityPolicy
  readonly history: HistoryProvider
  /**
   * The session for the binding, once the editor shows the session's revision. Refuses with the page's
   * own `page_hydrating` or `projection_stale`; on success the controller turns `ready`.
   */
  attach: (renderedCursor: string) => PageSession
  /** The mounted binding, so undo, redo and kind changes flush the DOM first. */
  bind: (binding: PageBinding | null) => void
  /** The sync loop's latest result: pending count, and a refusal that stops editing. */
  sync: (report: SyncReport) => void
  /** Convert a block through the session (one undo step); refusals keep the owner's code. */
  changeKind: (id: string, kind: string, attrs?: Record<string, unknown>) => ExecuteResult
  /**
   * `fromTool`: the block's own kind tool writes what it already shows, so the binding keeps it rather than
   * redrawing it (`PageBinding.writeAttrs`).
   */
  setAttrs: (id: string, attrs: Record<string, unknown>, options?: { fromTool?: boolean }) => ExecuteResult
  /**
   * A new block of `kind` with `attrs`, after `at.after` (first when null), taking the place of the empty
   * block `at.replace` when named: one undo step, drawn by the binding before this returns.
   */
  insert: (
    kind: string,
    attrs: Record<string, unknown>,
    at: { after: string | null; replace: string | null },
  ) => BlockInsertResult
  /**
   * Named operations from outside the editor (a highlight, a restore) as one undo step, under the same
   * gate as the editor's own: refused while the page opens, is read-only, or the server refused it.
   */
  edit: (label: string, run: (session: PageSession) => void) => ExecuteResult
  dispose: () => void
}

const ORIGIN: Record<PageChange['origin'], ChangeOrigin> = {
  local: 'local',
  remote: 'remote',
  undo: 'history',
  redo: 'history',
  // A swapped-in document (replaceDocument); a page owner never does this itself.
  reset: 'unknown',
}

const HYDRATING = 'The page is still opening'
const STALE = 'The page changed while it opened; it is being redrawn'

const cursorOfSession = (session: PageSession): string =>
  toBase64(encodeHeads(session.heads()))

/**
 * The session as the editor of `slice` sees it: a block written through it (a paste or drop made of several,
 * one a controller adds) is placed by the slice's rule, a heading never ends the section, and the slice's
 * root is never trashed (a paste that would take an empty root's place leaves it, and what was pasted goes
 * inside it).
 */
const PROTECTED_ROOT = Symbol('pageOwner.protectedRoot')
const SLICE_SPEC = Symbol('pageOwner.slice')

/** The slice root block id that cannot be trashed in `session`, or null when unscoped. */
export function protectedRootOf(session: PageSession): string | null {
  return ((session as unknown as Record<symbol, unknown>)[PROTECTED_ROOT] as string | null | undefined) ?? null
}

/** The slice specification scoping `session`, or undefined when unscoped. */
export function sliceOf(session: PageSession): PageSliceSpec | undefined {
  return (session as unknown as Record<symbol, unknown>)[SLICE_SPEC] as PageSliceSpec | undefined
}

function scopedSession(session: PageSession, slice: PageSliceSpec | undefined, protectedRoot: string | null): PageSession {
  if (slice === undefined) return session
  const create = (id: string, spec: NewBlock, parent: string | null, placement: Placement) => {
    const place = scopePlace(session.doc, slice, spec.kind, { parent, placement, attrs: spec.attrs })
    session.createBlock(id, { ...spec, ...(place.attrs !== undefined && { attrs: place.attrs }) }, place.parent, place.placement)
  }
  const move = (id: string, parent: string | null, placement: Placement) => {
    const place = scopePlace(session.doc, slice, blockView(session.doc, id).kind, { parent, placement })
    session.moveBlock(id, place.parent, place.placement)
  }
  const trash = (id: string) => {
    if (id !== protectedRoot) session.trashBlock(id)
  }
  const own: Record<PropertyKey, unknown> = {
    createBlock: create,
    moveBlock: move,
    trashBlock: trash,
    [PROTECTED_ROOT]: protectedRoot,
    [SLICE_SPEC]: slice,
  }
  return new Proxy(session, {
    get(target, name) {
      if (name in own) return own[name]
      const member = Reflect.get(target, name, target) as unknown
      return typeof member === 'function' ? member.bind(target) : member
    },
  })
}

export function pageOwner(options: PageOwnerOptions): PageOwner {
  const { capabilities, readOnly } = options
  const { slice } = options
  // What this owner's editor writes is that view's undo history (`PageSession.as`).
  const writer = sliceWriter(slice)
  const deferredPage = options.page ?? null
  const directSession = options.session ?? null

  const listeners = new Set<(change?: EditorChange) => void>()
  let state: DeferredPageState =
    deferredPage !== null
      ? deferredPage.snapshot()
      : {
          phase: 'hydrated',
          revision: cursorOfSession(directSession!),
          refusal: null,
        }
  let attached: PageSession | null = directSession
  let binding: PageBinding | null = null
  let stopSession: (() => void) | null = null
  // Before hydration only the projection knows each block's kind: one map, built once, for display.
  let projected: Map<string, string> | null = null
  let synced: SyncReport = { pendingLocal: 0, refusal: null }

  const emit = (change?: EditorChange) => {
    for (const listener of listeners) listener(change)
  }

  const stopPage =
    deferredPage !== null
      ? deferredPage.subscribe((next) => {
          const phaseChanged = next.phase !== state.phase
          state = next
          if (phaseChanged) emit()
        })
      : () => undefined

  if (directSession !== null) {
    stopSession = directSession.onChange((change) => {
      state = { ...state, revision: cursorOfSession(directSession) }
      emit({ origin: ORIGIN[change.origin], blockIds: [...change.blocks] })
    })
  }

  const status = (): OwnerStatus => {
    if (attached === null) return { phase: 'hydrating', reason: HYDRATING, revision: state.revision }
    const pending = synced.pendingLocal > 0 ? { pendingLocal: synced.pendingLocal } : {}
    if (readOnly !== undefined) {
      return { phase: 'read-only', reason: readOnly, revision: state.revision, ...pending }
    }
    if (synced.refusal !== null) {
      return {
        phase: 'failed',
        reason: `The server did not accept a change: ${synced.refusal.reason}`,
        code: synced.refusal.admission ?? synced.refusal.code ?? 'sync_refused',
        revision: state.revision,
        ...pending,
      }
    }
    return { phase: 'ready', revision: state.revision, ...pending }
  }

  /** History and writes only while the page takes edits. */
  const editable = (): PageSession | null => (status().phase === 'ready' ? attached : null)

  const kindOf = (session: PageSession | null, id: string): { kind: string; trashed: boolean } | null => {
    if (session === null) {
      if (deferredPage === null) return null
      projected ??= new Map(deferredPage.projection.blocks.map((block) => [block.view.id, block.view.kind]))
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
    if (toolFor(kind, capabilities.hosted) !== block.tool) return { ...lockedBlock('This block is being redrawn'), kind }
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
      const session = editable()
      if (session === null) return { canUndo: false, canRedo: false }
      // Typing Editor.js has not reported yet is not in the session, but undo flushes it first. The
      // binding answers from its observer's marks, without reading the DOM.
      const pending = session.canUndo ? false : (binding?.hasPendingEdits() ?? false)
      // A view of part of the page undoes only what it wrote (`stepRefusal`).
      return {
        canUndo: (session.canUndo && stepRefusal(slice, session.undoWriters()) === null) || pending,
        canRedo: session.canRedo && stepRefusal(slice, session.redoWriters()) === null,
      }
    },
    undo() {
      const session = editable()
      if (session === null) return false
      binding?.flush()
      return stepRefusal(slice, session.undoWriters()) === null && session.undo()
    },
    redo() {
      const session = editable()
      if (session === null) return false
      binding?.flush()
      return stepRefusal(slice, session.redoWriters()) === null && session.redo()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }

  // The slice's root is what the editor is about; taking its place would take the editor's subject away.
  const protectedRoot = slice === undefined || slice.kind === 'blocks' ? null : sliceRoot(slice)

  const scoped = (session: PageSession): PageSession => scopedSession(session, slice, protectedRoot)

  /** What the slice's rule makes of a heading's level: the root's own is the person's to set. */
  const scopedAttrs = (
    session: PageSession,
    id: string,
    kind: string,
    attrs: Record<string, unknown>,
  ): Record<string, unknown> =>
    id === sliceRoot(slice) || !('level' in attrs) ? attrs : (scopeAttrs(session.doc, slice, kind, attrs) ?? attrs)

  const write = (run: (session: PageSession) => void): ExecuteResult => {
    const current = status()
    if (current.phase !== 'ready' || attached === null) {
      return {
        status: 'refused',
        reason: current.phase === 'read-only' ? 'read-only' : 'not-ready',
        message: current.reason ?? HYDRATING,
        // The owner's code (the server's, the page's while projected); the controller's convention otherwise.
        code:
          current.code ?? (current.phase === 'hydrating' ? state.refusal : null) ?? `owner:${current.phase}`,
      }
    }
    binding?.flush()
    try {
      attached.as(writer, () => run(attached!))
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
      if (directSession !== null) return directSession
      let session: PageSession
      try {
        session = deferredPage!.attach(renderedCursor)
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
    sync(report) {
      const before = status()
      synced = { pendingLocal: report.pendingLocal, refusal: report.refusal }
      const after = status()
      if (
        before.phase !== after.phase ||
        before.code !== after.code ||
        before.pendingLocal !== after.pendingLocal
      ) {
        emit()
      }
    },
    changeKind(id, kind, attrs = {}) {
      return write((session) =>
        session.changeKind(id, kind, capabilities, scopedAttrs(session, id, kind, attrs)),
      )
    },
    setAttrs(id, attrs, options) {
      return write((session) => {
        const written = scopedAttrs(session, id, blockView(session.doc, id).kind, attrs)
        if (options?.fromTool === true && binding !== null) binding.writeAttrs(id, written, capabilities)
        else session.setAttrs(id, written, capabilities)
      })
    },
    insert(kind, attrs, at) {
      const id = newBlockId()
      const result = write((session) =>
        session.insertBlock(id, kind, capabilities, {
          attrs,
          after: at.after,
          ...(at.replace !== null && at.replace !== protectedRoot && { replace: at.replace }),
          ...(slice !== undefined && { slice }),
        }),
      )
      return result.status === 'refused' ? result : { status: 'accepted', blockId: id }
    },
    edit(label, run) {
      return write((session) => session.batch(label, (inner) => run(scoped(inner))))
    },
    dispose() {
      stopPage()
      stopSession?.()
      listeners.clear()
    },
  }
}
