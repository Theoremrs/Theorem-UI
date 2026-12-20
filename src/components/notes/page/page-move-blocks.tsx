// SOURCING: Editorcn's `ActionContribution` (`group: 'structure'` for BlockHandle's grip menu),
// NotePicker (../note-picker), lib/theorem/notes (`createNote`, `primeNote`, `noteLibraryKey`),
// ./page-edit (`editPageNote`) and ./page-paste-drop (`insertBlockSpecsInSession`).
import { useQueryClient } from '@tanstack/react-query'
import { blockView, marksOf, outline } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type {
  ActionContribution,
  ExecuteRequest,
  ExecuteResult,
  SelectionTarget,
} from 'editorjs-cn/controller'
import { newBlockId } from '@/lib/pages/markdown-blocks'
import type { BlockSpec, MarkSpan } from '@/lib/pages/markdown-blocks'
import { pageTitle } from '@/lib/pages/page-copy'
import { describeError } from '@/lib/theorem/client'
import {
  createNote,
  noteLibraryKey,
  primeNote,
} from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { NotePicker } from '../note-picker'
import { useNoteView } from '../note-view'
import type {
  EngineDocumentDeps as PageDocumentDeps,
  NoteEngineDocument as NotePageDocument,
} from '../engine/document'
import { editPageNote } from './page-edit'
import { noteHrefForDocument } from './page-link-api'
import { insertBlockSpecsInSession } from './page-paste-drop'

function selectedTopBlockIds(
  doc: PageDocument,
  target: SelectionTarget | null,
): string[] {
  const ordered = outline(doc).ordered
  if (ordered.length === 0) return []
  if (!target) return [ordered[0]![0]]
  if (target.kind === 'caret') {
    return doc.blocks[target.at.blockId] ? [target.at.blockId] : []
  }
  if (target.kind === 'block') {
    return target.blockIds.filter((id) => Boolean(doc.blocks[id]))
  }
  const startIdx = ordered.findIndex(([id]) => id === target.start.blockId)
  const endIdx = ordered.findIndex(([id]) => id === target.end.blockId)
  if (startIdx < 0 || endIdx < 0) return []
  const [lo, hi] =
    startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx]
  // Keep only top-most roots among the selected slice so descendants aren't duplicated.
  const sliceIds = new Set(ordered.slice(lo, hi + 1).map(([id]) => id))
  return ordered
    .slice(lo, hi + 1)
    .map(([id]) => id)
    .filter((id) => {
      let p = blockView(doc, id).parent
      while (p !== null) {
        if (sliceIds.has(p)) return false
        p = doc.blocks[p] ? blockView(doc, p).parent : null
      }
      return true
    })
}

/** Converts `rootIds` (and their nested children) from `doc` into canonical `BlockSpec[]`, preserving marks & attrs. */
export function specsFromBlocks(
  doc: PageDocument,
  rootIds: readonly string[],
): { specs: BlockSpec[]; allIds: string[] } {
  const ordered = outline(doc).ordered
  const childrenByParent = new Map<string, string[]>()
  for (const [id] of ordered) {
    const parent = blockView(doc, id).parent
    if (parent !== null) {
      const list = childrenByParent.get(parent) ?? []
      list.push(id)
      childrenByParent.set(parent, list)
    }
  }

  const allIds: string[] = []
  const buildSpec = (id: string): BlockSpec => {
    allIds.push(id)
    const view = blockView(doc, id)
    const marks: MarkSpan[] = marksOf(doc, id).map((m) => ({
      start: m.start,
      end: m.end,
      mark: m.name,
      value: m.name === 'link' ? { href: String(m.value) } : m.value,
    }))
    const kids = (childrenByParent.get(id) ?? []).map(buildSpec)
    return {
      kind: view.kind,
      text: view.text,
      ...(Object.keys(view.attrs).length > 0 ? { attrs: { ...view.attrs } } : {}),
      ...(marks.length > 0 ? { marks } : {}),
      ...(kids.length > 0 ? { children: kids } : {}),
    }
  }

  return {
    specs: rootIds.filter((id) => Boolean(doc.blocks[id])).map(buildSpec),
    allIds,
  }
}

/** Promotes the first moved block's opening line to an H1 heading when turning blocks into a new Page. */
export function promotedPageSpecs(
  specs: readonly BlockSpec[],
): { title: string; specs: BlockSpec[] } {
  const [first, ...rest] = specs
  if (!first) {
    return {
      title: 'Untitled page',
      specs: [{ kind: 'heading', text: 'Untitled page', attrs: { level: 1 } }],
    }
  }
  const firstLine =
    first.text.trim().split('\n', 1)[0]?.trim().slice(0, 120) || 'Untitled page'
  if (first.kind === 'heading') {
    return { title: firstLine, specs: [...specs] }
  }
  if (first.kind === 'paragraph') {
    const lines = first.text.split('\n')
    const headLen = lines[0]?.length ?? 0
    const more = lines.slice(1).join('\n')
    const headMarks = (first.marks ?? []).filter((m) => m.end <= headLen)
    const restOffset = headLen + 1
    const bodyMarks = (first.marks ?? [])
      .filter((m) => m.end > restOffset)
      .map((m) => ({
        ...m,
        start: Math.max(m.start, restOffset) - restOffset,
        end: m.end - restOffset,
      }))
    return {
      title: firstLine,
      specs: [
        {
          kind: 'heading',
          text: firstLine,
          attrs: { level: 1 },
          ...(headMarks.length > 0 ? { marks: headMarks } : {}),
        },
        ...(more.trim()
          ? [
              {
                ...first,
                text: more,
                marks: bodyMarks,
              },
            ]
          : []),
        ...rest,
      ],
    }
  }
  return {
    title: firstLine,
    specs: [
      { kind: 'heading', text: firstLine, attrs: { level: 1 } },
      first,
      ...rest,
    ],
  }
}

function replaceBlocksWithLink(
  doc: NotePageDocument,
  rootIds: readonly string[],
  targetDocId: string,
  targetTitle: string,
): ExecuteResult {
  const firstId = rootIds[0]
  if (!firstId) {
    return {
      status: 'refused',
      reason: 'target-missing',
      message: 'No blocks selected to move',
    }
  }
  const linkBlockId = newBlockId()
  const display = targetTitle || 'Untitled page'
  const href = noteHrefForDocument(targetDocId)
  const result = doc.owner.edit('replace moved blocks with link', (session) => {
    const firstView = blockView(session.doc, firstId)
    session.createBlock(
      linkBlockId,
      { kind: 'paragraph', text: display },
      firstView.parent,
      { at: 'before', block: firstId },
    )
    session.setMark(linkBlockId, 0, display.length, 'link', href, 'none')
    if (
      doc.capabilities.kinds
        .get('paragraph')
        ?.marks.some((m) => m.key === 'reference')
    ) {
      session.setMark(
        linkBlockId,
        0,
        display.length,
        'reference',
        JSON.stringify({ type: 'document', id: targetDocId }),
        'none',
      )
    }
    for (const id of rootIds) {
      if (session.doc.blocks[id] && !blockView(session.doc, id).trashed) {
        session.trashBlock(id)
      }
    }
  })
  return result
}

export interface MoveBlocksDeps {
  readonly createPageNote?: (specs: readonly BlockSpec[]) => Promise<Note>
  readonly targetPageDeps?: (targetDocumentId: string) => PageDocumentDeps | undefined
  readonly openCreatedNote?: (documentId: string) => void
}

export function usePageMoveBlocks({
  documentId,
  documentRef,
  deps,
}: {
  documentId: string
  documentRef: RefObject<NotePageDocument | null>
  deps?: MoveBlocksDeps
}) {
  const queryClient = useQueryClient()
  const [pickingMoveTarget, setPickingMoveTarget] = useState<{
    resolve: (picked: { documentId: string; title: string } | null) => void
  } | null>(null)
  const [moveError, setMoveError] = useState<string>()

  const latestDeps = useRef(deps)
  useLayoutEffect(() => {
    latestDeps.current = deps
  })

  const askTargetNote = () =>
    new Promise<{ documentId: string; title: string } | null>((resolve) => {
      setPickingMoveTarget({ resolve })
    })
  const askRef = useRef(askTargetNote)
  useLayoutEffect(() => {
    askRef.current = askTargetNote
  })

  const moveIntoExistingNote = async (
    target: SelectionTarget | null,
    into: { documentId: string; title: string },
  ): Promise<ExecuteResult> => {
    const doc = documentRef.current
    if (!doc) {
      return {
        status: 'refused',
        reason: 'not-ready',
        message: 'The page is still opening',
      }
    }
    const rootIds = selectedTopBlockIds(doc.session.doc, target)
    const { specs } = specsFromBlocks(doc.session.doc, rootIds)
    if (specs.length === 0) {
      return {
        status: 'refused',
        reason: 'target-missing',
        message: 'Select a block to move',
      }
    }
    setMoveError(undefined)
    try {
      const targetDeps = latestDeps.current?.targetPageDeps?.(into.documentId)
      const destTitle = await editPageNote(
        into.documentId,
        'receive moved blocks',
        (targetSession, targetCaps) => {
          const last =
            outline(targetSession.doc).ordered.at(-1)?.[0] ?? null
          const lastView = last
            ? blockView(targetSession.doc, last)
            : undefined
          const replace =
            last &&
            lastView &&
            targetCaps.kinds.get(lastView.kind)?.textBearing === true &&
            lastView.text.trim() === ''
              ? last
              : null
          insertBlockSpecsInSession(targetSession, specs, targetCaps, {
            parent: null,
            after: last,
            replace,
          })
          return into.title || pageTitle(targetSession.doc)
        },
        targetDeps,
      )
      return replaceBlocksWithLink(
        doc,
        rootIds,
        into.documentId,
        destTitle,
      )
    } catch (err) {
      const message = describeError(err)
      setMoveError(message)
      return { status: 'refused', reason: 'unsupported', message }
    }
  }

  const contributions = useMemo<readonly ActionContribution[]>(
    () => [
      {
        describe: (_target, { state }) => ({
          id: 'structure:turn-into-page',
          label: 'Turn into Page',
          group: 'structure',
          kind: 'command',
          effect: 'move',
          applicability: 'any',
          icon: 'turn-into-page',
          enabled: state.editable,
          ...(state.editable
            ? {}
            : { disabledReason: state.readOnlyReason ?? 'Read-only' }),
        }),
        run: async (request: ExecuteRequest): Promise<ExecuteResult> => {
          const doc = documentRef.current
          if (!doc) {
            return {
              status: 'refused',
              reason: 'not-ready',
              message: 'The page is still opening',
            }
          }
          const rootIds = selectedTopBlockIds(
            doc.session.doc,
            request.target ?? null,
          )
          const { specs } = specsFromBlocks(doc.session.doc, rootIds)
          if (specs.length === 0) {
            return {
              status: 'refused',
              reason: 'target-missing',
              message: 'Select a block to turn into a page',
            }
          }
          const promoted = promotedPageSpecs(specs)
          setMoveError(undefined)
          try {
            const make = latestDeps.current?.createPageNote ?? createNote
            const created = await make(promoted.specs)
            primeNote(queryClient, created)
            void queryClient.invalidateQueries({ queryKey: noteLibraryKey })
            const replaced = replaceBlocksWithLink(
              doc,
              rootIds,
              created.documentId,
              created.title || promoted.title,
            )
            const openFn =
              latestDeps.current?.openCreatedNote ??
              ((id: string) => useNoteView.getState().open(id))
            openFn(created.documentId)
            return replaced
          } catch (err) {
            const message = describeError(err)
            setMoveError(message)
            return { status: 'refused', reason: 'unsupported', message }
          }
        },
      },
      {
        describe: (_target, { state }) => ({
          id: 'structure:move-to-note',
          label: 'Move to…',
          group: 'structure',
          kind: 'command',
          effect: 'move',
          applicability: 'any',
          icon: 'move-to-note',
          enabled: state.editable,
          ...(state.editable
            ? {}
            : { disabledReason: state.readOnlyReason ?? 'Read-only' }),
        }),
        run: async (request: ExecuteRequest): Promise<ExecuteResult> => {
          const intoArg = request.args?.into as
            | { documentId: string; title: string }
            | undefined
          const picked = intoArg ?? (await askRef.current())
          if (!picked) {
            return {
              status: 'refused',
              reason: 'not-applicable',
              message: 'Nothing was moved.',
              code: 'cancelled',
            }
          }
          return moveIntoExistingNote(request.target ?? null, picked)
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [documentRef, queryClient],
  )

  const element = (
    <>
      {moveError && (
        <p role="alert" className="text-xs text-error-ink">
          {moveError}
        </p>
      )}
      <NotePicker
        open={pickingMoveTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            const active = pickingMoveTarget
            setPickingMoveTarget(null)
            active?.resolve(null)
          }
        }}
        title="Move blocks to…"
        exclude={documentId}
        onPick={(picked) => {
          const active = pickingMoveTarget
          setPickingMoveTarget(null)
          active?.resolve({
            documentId: picked.documentId,
            title: picked.title,
          })
        }}
      />
    </>
  )

  return { contributions, element }
}
