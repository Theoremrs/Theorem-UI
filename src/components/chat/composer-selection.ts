// The compact Editorcn profile over the composer's existing Automerge draft.
// The controls only submit intent. The draft owns marks, anchors and undo,
// and its binding redraws whatever the session changed.
import { blockView, marksOf, safeHref } from '@theorem/automerge-editorjs'
import type { CursorAnchor, MarkSpan } from '@theorem/automerge-editorjs'
import { checkOffset, lockedBlock } from 'editorjs-cn/controller'
import type {
  ActionDescriptor,
  EditorController,
  EditorState,
  EditorStateKey,
  ExecuteResult,
  MarkState,
  RangeTarget,
  ResolveResult,
  SelectionTarget,
  StateListener,
} from 'editorjs-cn/controller'
import { linkHref } from '@/lib/pages/markdown-blocks'
import type { MarkDefinition } from '@/lib/pages/registry/registry'
import { newBlockId } from './composer-draft'
import type { ComposerDraft } from './composer-draft'
import {
  caretOffsets,
  rangeAtOffsets,
  setSelectionOffsets,
} from './composer-dom'

const OFFERED = new Set(['bold', 'italic', 'strike', 'code', 'link'])
const CHANGED: ReadonlySet<EditorStateKey> = new Set([
  'revision',
  'selection',
  'marks',
  'editable',
  'readOnlyReason',
  'focusedBlockId',
])

/** Messages carry absolute links. A bare host is shorthand for HTTPS. */
export function linkAddress(typed: string): string | undefined {
  const trimmed = typed.trim()
  if (trimmed === '' || /[\p{Cc} ]/u.test(trimmed)) return undefined
  const absolute = /^[a-z][a-z0-9+.-]*:/iu.test(trimmed)
  const stated =
    absolute || /^[/#?.]/u.test(trimmed) ? trimmed : `https://${trimmed}`
  const href = safeHref(stated)
  return href === null || !/^[a-z][a-z0-9+.-]*:/iu.test(href) ? undefined : href
}

interface AnchoredRange {
  readonly start: CursorAnchor
  readonly end: CursorAnchor
  readonly text: string
  readonly backward: boolean
}

interface ComposerSelectionOptions {
  readonly draft: ComposerDraft
  readonly marks: readonly MarkDefinition[]
  readonly editable: () => boolean
  readonly chrome: () => HTMLElement | null
  readonly flush: () => void
  readonly placingSelection: () => void
}

function pressed(
  marks: readonly MarkSpan[],
  target: RangeTarget,
  name: string,
): MarkState {
  const spans = marks
    .filter(
      (mark) =>
        mark.name === name &&
        mark.end > target.start.offset &&
        mark.start < target.end.offset,
    )
    .sort((a, b) => a.start - b.start)
  if (spans.length === 0) return 'off'
  const value = spans[0]!.value
  let covered = target.start.offset
  for (const span of spans) {
    if (span.start > covered || span.value !== value) return 'mixed'
    covered = Math.max(covered, span.end)
  }
  return covered < target.end.offset ? 'mixed' : 'on'
}

const refusal = (
  reason: Extract<ExecuteResult, { status: 'refused' }>['reason'],
  message: string,
): ExecuteResult => ({ status: 'refused', reason, message })

export function createComposerSelection(
  root: HTMLElement,
  options: ComposerSelectionOptions,
) {
  const { draft } = options
  const { session } = draft
  const doc = root.ownerDocument
  const documentId = newBlockId()
  const definitions = options.marks.filter((mark) => OFFERED.has(mark.key))
  const anchors = new WeakMap<RangeTarget, AnchoredRange>()
  const listeners = new Set<StateListener>()
  const revision = () => String(draft.currentRevision)
  let disposed = false
  let restoring = false
  const editable = () =>
    !disposed &&
    root.isConnected &&
    options.editable() &&
    !root.closest('[hidden], .hidden')
  const elementOf = (id: string) =>
    root.querySelector<HTMLElement>(
      `[data-block-id="${CSS.escape(id)}"][contenteditable="true"]`,
    )
  const capabilityOf: EditorController['capabilityOf'] = (id) => {
    if (session.doc.blocks[id] === undefined)
      return lockedBlock('This block is no longer in the draft')
    const block = blockView(session.doc, id)
    const kind = draft.capabilities.kinds.get(block.kind)
    if (
      block.trashed ||
      block.kind === 'code' ||
      !kind?.editable ||
      !kind.textBearing
    )
      return lockedBlock('This block does not support formatting')
    return {
      kind: block.kind,
      editable: true,
      marks: kind.marks.map((mark) => mark.key),
    }
  }

  const captureSelection = (): RangeTarget | null => {
    const block = doc.activeElement?.closest<HTMLElement>(
      '[data-block-id][contenteditable="true"]',
    )
    const id = block?.dataset.blockId
    if (!editable() || !block || !id || !root.contains(block)) return null
    const offsets = caretOffsets(block)
    if (offsets === null || offsets.start === offsets.end) return null
    if (!capabilityOf(id).editable) return null
    const { start, end } = offsets
    const { text } = blockView(session.doc, id)
    if (!checkOffset(text, start).ok || !checkOffset(text, end).ok) return null

    const range = doc.getSelection()
    const backward =
      range !== null &&
      !range.isCollapsed &&
      range.focusNode === range.getRangeAt(0).startContainer &&
      range.focusOffset === range.getRangeAt(0).startOffset
    const target: RangeTarget = {
      kind: 'range',
      unit: 'utf16',
      documentId,
      revision: revision(),
      start: { blockId: id, offset: start },
      end: { blockId: id, offset: end },
    }
    anchors.set(target, {
      start: session.captureCursor(id, start),
      end: session.captureCursor(id, end),
      text: text.slice(start, end),
      backward,
    })
    return target
  }

  const resolveSelection = (target: SelectionTarget): ResolveResult => {
    if (target.documentId !== documentId)
      return {
        status: 'refused',
        reason: 'foreign-document',
        message: 'The selection belongs to another draft',
      }
    const held = target.kind === 'range' ? anchors.get(target) : undefined
    const stale = {
      status: 'refused',
      reason: 'stale-target',
      message: 'The selected text changed. Select it again to format it.',
    } as const
    if (disposed || held === undefined || target.kind !== 'range') return stale
    const start = session.resolveCursor(held.start)
    const end = session.resolveCursor(held.end)
    if (
      start === null ||
      end === null ||
      start.block !== end.block ||
      start.index >= end.index ||
      !capabilityOf(start.block).editable
    )
      return stale
    const { text } = blockView(session.doc, start.block)
    if (
      text.slice(start.index, end.index) !== held.text ||
      !checkOffset(text, start.index).ok ||
      !checkOffset(text, end.index).ok
    )
      return stale
    const current: RangeTarget = {
      ...target,
      revision: revision(),
      start: { blockId: start.block, offset: start.index },
      end: { blockId: end.block, offset: end.index },
    }
    anchors.set(current, held)
    return { status: 'resolved', target: current }
  }

  const rangeOf = (target: SelectionTarget | null) => {
    if (target === null) return null
    const result = resolveSelection(target)
    return result.status === 'resolved' && result.target.kind === 'range'
      ? result.target
      : null
  }

  const emptyState: EditorState = {
    surface: 'composer',
    documentId,
    ready: true,
    editable: false,
    readOnlyReason: null,
    revision: revision(),
    selection: null,
    marks: {},
    blockVariant: null,
    focusedBlockId: null,
    blockKinds: [],
    history: null,
    lastChange: null,
  }
  let state = emptyState
  const refresh = () => {
    if (disposed || restoring) return
    const active = doc.activeElement
    const inChrome =
      active !== null && options.chrome()?.contains(active) === true
    const held = editable()
      ? inChrome
        ? state.selection
        : captureSelection()
      : null
    const target = rangeOf(held)
    const previous = state.selection?.kind === 'range' ? state.selection : null
    const same =
      target === null
        ? previous === null
        : previous?.start.blockId === target.start.blockId &&
          previous.start.offset === target.start.offset &&
          previous.end.offset === target.end.offset &&
          anchors.get(previous)?.backward === anchors.get(target)?.backward
    const ready = editable()
    const currentRevision = revision()
    if (same && ready === state.editable && currentRevision === state.revision)
      return
    const id = target?.start.blockId ?? null
    const marks = id === null ? [] : marksOf(session.doc, id)
    state = {
      ...emptyState,
      revision: currentRevision,
      editable: ready,
      readOnlyReason: ready ? null : 'The draft does not take input',
      selection: target,
      focusedBlockId: id,
      marks:
        target === null
          ? {}
          : Object.fromEntries(
              definitions.map(({ key }) => [key, pressed(marks, target, key)]),
            ),
    }
    for (const listener of listeners) listener(state, CHANGED)
  }

  const describeActions: EditorController['describeActions'] = (
    target = state.selection,
  ) => {
    const range = rangeOf(target)
    if (range === null) return []
    const names = capabilityOf(range.start.blockId).marks ?? []
    const marks = marksOf(session.doc, range.start.blockId)
    const actions: ActionDescriptor[] = []
    for (const { key, title, isValued } of definitions) {
      if (!names.includes(key) || (isValued && key !== 'link')) continue
      const common = {
        label: title,
        icon: key,
        effect: 'format',
        applicability: 'range',
        enabled: editable(),
        pressed: pressed(marks, range, key),
      } as const
      if (key === 'link') {
        actions.push({
          ...common,
          id: 'link:set',
          group: 'link',
          kind: 'command',
        })
        if (common.pressed !== 'off')
          actions.push({
            ...common,
            id: 'link:unset',
            label: 'Remove link',
            group: 'link',
            kind: 'command',
          })
      } else {
        actions.push({
          ...common,
          id: `mark:${key}`,
          group: 'mark',
          kind: 'toggle',
        })
      }
    }
    return actions
  }

  const focus: EditorController['focus'] = (target = state.selection) => {
    const range = rangeOf(target)
    const block = range === null ? null : elementOf(range.start.blockId)
    if (range === null || block === null || !editable()) return false
    restoring = true
    try {
      options.placingSelection()
      block.focus({ preventScroll: true })
      setSelectionOffsets(
        block,
        range.start.offset,
        range.end.offset,
        anchors.get(range)?.backward,
      )
    } finally {
      restoring = false
    }
    refresh()
    return true
  }

  const execute: EditorController['execute'] = async ({
    action,
    target,
    args,
  }) => {
    if (!editable())
      return refusal('read-only', 'The draft does not take input')
    // Editor.js may still hold a typing operation when a menu opens.
    options.flush()
    const range = rangeOf(target)
    if (range === null)
      return {
        status: 'conflict',
        reason: 'stale-target',
        message: 'The selected text changed. Select it again to format it.',
      }
    const descriptor = describeActions(range).find(({ id }) => id === action)
    if (descriptor === undefined)
      return refusal(
        'not-applicable',
        'This format is unavailable for the selection',
      )
    const key = action.startsWith('link:')
      ? 'link'
      : action.slice('mark:'.length)
    const definition = definitions.find((mark) => mark.key === key)!
    let value: string | true | null = descriptor.pressed === 'on' ? null : true
    if (action === 'link:unset') value = null
    if (action === 'link:set') {
      const href =
        typeof args?.href === 'string' ? linkAddress(args.href) : undefined
      if (href === undefined)
        return refusal(
          'invalid-argument',
          'Enter a valid absolute link address',
        )
      value = href
    }
    const id = range.start.blockId
    restoring = true
    try {
      session.batch(`composer:mark:${id}`, (tx) =>
        tx.setMark(
          id,
          range.start.offset,
          range.end.offset,
          key,
          value,
          definition.expand,
        ),
      )
    } catch {
      return refusal('not-applicable', 'The draft could not apply this format')
    } finally {
      restoring = false
    }
    if (!focus(range)) refresh()
    return {
      status: 'accepted',
      revision: revision(),
      selection: state.selection,
    }
  }

  const controller: EditorController = {
    root,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    captureSelection,
    resolveSelection,
    capabilityOf,
    describeActions,
    execute,
    focus,
    blockGeometry: (id) => elementOf(id)?.getBoundingClientRect() ?? null,
    geometry(target = state.selection) {
      const range = rangeOf(target)
      const block = range === null ? null : elementOf(range.start.blockId)
      if (range === null || block === null) return null
      const rect = rangeAtOffsets(
        block,
        range.start.offset,
        range.end.offset,
      ).getBoundingClientRect()
      return rect.width || rect.height ? rect : block.getBoundingClientRect()
    },
    linkAt(target) {
      const range = rangeOf(target)
      if (range === null) return null
      const mark = marksOf(session.doc, range.start.blockId).find(
        (span) =>
          span.name === 'link' &&
          span.start < range.end.offset &&
          span.end > range.start.offset,
      )
      return mark === undefined ? null : (linkHref(mark.value) ?? null)
    },
  }

  const stop = session.onChange(refresh)
  doc.addEventListener('selectionchange', refresh)
  doc.addEventListener('focusin', refresh)
  root.addEventListener('mouseup', refresh)
  root.addEventListener('keyup', refresh)
  refresh()
  return {
    controller,
    refresh,
    dispose() {
      disposed = true
      stop()
      doc.removeEventListener('selectionchange', refresh)
      doc.removeEventListener('focusin', refresh)
      root.removeEventListener('mouseup', refresh)
      root.removeEventListener('keyup', refresh)
      listeners.clear()
    },
  }
}
