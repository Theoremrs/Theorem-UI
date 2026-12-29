// SOURCING: Editorcn's `ActionContribution` (`group: 'structure'` for BlockHandle's grip menu),
// NotePicker (../note-picker), lib/theorem/notes (`createNote`, `primeNote`, `noteLibraryKey`),
// ./page-edit (`editPageNote`), lib/pages/write-specs (`writeSpecs`) and ./page-tasks (`useTaskRelink`).
import { useQueryClient } from '@tanstack/react-query'
import { blockView, marksOf, outline } from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  PageDocument,
  PageSession,
} from '@theorem/automerge-editorjs'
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
import { sessionWriter, writeSpecs } from '@/lib/pages/write-specs'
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
import { takeOut } from './page-paste-write'
import { noteHrefForDocument } from './page-link-api'
import { useTaskRelink } from './page-tasks'
import type { TaskDeps } from './page-tasks'

type Ordered = ReturnType<typeof outline>['ordered']

function selectedTopBlockIds(
  doc: PageDocument,
  ordered: Ordered,
  target: SelectionTarget | null,
): string[] {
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

/**
 * Converts `rootIds` (and their nested children) from `doc` into canonical `BlockSpec[]`, preserving marks,
 * attrs and each block's own id. `ordered` is the page's reading order, read once by the caller; only the
 * moved blocks are read besides it.
 */
export function specsFromBlocks(
  doc: PageDocument,
  rootIds: readonly string[],
  ordered: Ordered = outline(doc).ordered,
): { specs: BlockSpec[]; allIds: string[] } {
  const indexOf = new Map(ordered.map(([id], index) => [id, index]))
  const allIds: string[] = []
  const specAt = (index: number): { spec: BlockSpec; next: number } => {
    const [id, depth] = ordered[index]!
    allIds.push(id)
    const view = blockView(doc, id)
    const marks: MarkSpan[] = marksOf(doc, id).map((m) => ({
      start: m.start,
      end: m.end,
      mark: m.name,
      value: m.value,
    }))
    const kids: BlockSpec[] = []
    let next = index + 1
    while (next < ordered.length && ordered[next]![1] > depth) {
      const child = specAt(next)
      kids.push(child.spec)
      next = child.next
    }
    const spec: BlockSpec = {
      id,
      kind: view.kind,
      text: view.text,
      ...(Object.keys(view.attrs).length > 0 ? { attrs: { ...view.attrs } } : {}),
      ...(marks.length > 0 ? { marks } : {}),
      ...(kids.length > 0 ? { children: kids } : {}),
    }
    return { spec, next }
  }

  const specs = rootIds.flatMap((id) => {
    const index = indexOf.get(id)
    return index === undefined ? [] : [specAt(index).spec]
  })
  return { specs, allIds }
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
  readonly tasks?: TaskDeps['tasks']
  readonly relinkTask?: TaskDeps['relinkTask']
  readonly createPageNote?: (specs: readonly BlockSpec[]) => Promise<Note>
  readonly targetPageDeps?: (targetDocumentId: string) => PageDocumentDeps | undefined
  readonly openCreatedNote?: (documentId: string) => void
}

const NOT_READY: ExecuteResult = {
  status: 'refused',
  reason: 'not-ready',
  message: 'The page is still opening',
}

/** Where a note takes moved blocks: after its last block, which an empty text line gives way to. */
function receivingPlace(
  session: PageSession,
  capabilities: PageCapabilities,
): { after: string | null; replace: string | null } {
  const last = outline(session.doc).ordered.at(-1)?.[0] ?? null
  if (last === null) return { after: null, replace: null }
  const view = blockView(session.doc, last)
  const empty =
    capabilities.kinds.get(view.kind)?.textBearing === true && view.text.trim() === ''
  return { after: last, replace: empty ? last : null }
}

export interface MoveSteps {
  /**
   * Writes the blocks into the other note: the ids it created, the block each moved block's id now names
   * there (the same id, unless the note already had a different block under it), and the title to link by.
   */
  readonly writeTarget: () => Promise<{
    written: readonly string[]
    ids: ReadonlyMap<string, string>
    title: string
  }>
  /** Replaces the blocks here with a link; refused when this note will not take the edit. */
  readonly linkSource: (title: string) => ExecuteResult
  readonly takeBack: (written: readonly string[]) => Promise<void>
  readonly relink: (ids: ReadonlyMap<string, string>) => Promise<void>
  readonly report: (message: string | undefined) => void
}

/**
 * Two documents cannot be one transaction, so the order is fixed: write the other note, then change this
 * one. When this one refuses, exactly the blocks the other note received are taken back and the person is
 * told, so a refusal never leaves the blocks in both notes.
 */
export async function settleMove(steps: MoveSteps): Promise<ExecuteResult> {
  steps.report(undefined)
  try {
    const { written, ids, title } = await steps.writeTarget()
    const linked = steps.linkSource(title)
    if (linked.status === 'refused') {
      await steps.takeBack(written).catch(() => undefined)
      steps.report(linked.message)
      return linked
    }
    await steps.relink(ids).catch((err) => steps.report(describeError(err)))
    return linked
  } catch (err) {
    const message = describeError(err)
    steps.report(message)
    return { status: 'refused', reason: 'unsupported', message }
  }
}

/** Trashes exactly the blocks a move wrote into `documentId`, so a refused source leaves one copy. */
async function takeBack(
  documentId: string,
  written: readonly string[],
  deps: PageDocumentDeps | undefined,
): Promise<void> {
  if (written.length === 0) return
  await editPageNote(
    documentId,
    'take back moved blocks',
    (session) => {
      for (const id of written) {
        if (session.doc.blocks[id] && !blockView(session.doc, id).trashed) {
          session.trashBlock(id)
        }
      }
    },
    deps,
  )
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

  const relinkTasks = useTaskRelink(documentId, {
    tasks: deps?.tasks,
    relinkTask: deps?.relinkTask,
  })
  // The actions below are built once; they must see the tasks as they are when one is run.
  const relinkRef = useRef(relinkTasks)
  useLayoutEffect(() => {
    relinkRef.current = relinkTasks
  })

  /** The blocks the target selects, as specs that keep their ids, or the refusal to give instead. */
  const selection = (
    doc: NotePageDocument,
    target: SelectionTarget | null,
    none: string,
  ):
    | { rootIds: string[]; specs: BlockSpec[]; allIds: string[] }
    | { refusal: ExecuteResult } => {
    const ordered = outline(doc.session.doc).ordered
    const rootIds = selectedTopBlockIds(doc.session.doc, ordered, target)
    const { specs, allIds } = specsFromBlocks(doc.session.doc, rootIds, ordered)
    if (specs.length > 0) return { rootIds, specs, allIds }
    return {
      refusal: { status: 'refused', reason: 'target-missing', message: none },
    }
  }

  const moveIntoExistingNote = async (
    target: SelectionTarget | null,
    into: { documentId: string; title: string },
  ): Promise<ExecuteResult> => {
    const doc = documentRef.current
    if (!doc) return NOT_READY
    const picked = selection(doc, target, 'Select a block to move')
    if ('refusal' in picked) return picked.refusal
    const targetDeps = latestDeps.current?.targetPageDeps?.(into.documentId)
    return settleMove({
      writeTarget: () =>
        editPageNote(
          into.documentId,
          'receive moved blocks',
          (session, capabilities) => {
            const { after, replace } = receivingPlace(session, capabilities)
            const { top, written, ids } = writeSpecs(
              sessionWriter(session),
              picked.specs,
              capabilities,
              { parent: null, after },
            )
            if (replace) takeOut(session, [replace], top.at(-1) ?? null, top)
            return { written, ids, title: into.title || pageTitle(session.doc) }
          },
          targetDeps,
        ),
      linkSource: (title) =>
        replaceBlocksWithLink(doc, picked.rootIds, into.documentId, title),
      takeBack: (written) => takeBack(into.documentId, written, targetDeps),
      relink: (ids) => relinkRef.current(ids, into.documentId),
      report: setMoveError,
    })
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
          if (!doc) return NOT_READY
          const picked = selection(
            doc,
            request.target ?? null,
            'Select a block to turn into a page',
          )
          if ('refusal' in picked) return picked.refusal
          const promoted = promotedPageSpecs(picked.specs)
          let created: Note | undefined
          const settled = await settleMove({
            writeTarget: async () => {
              created = await (latestDeps.current?.createPageNote ?? createNote)(
                promoted.specs,
              )
              primeNote(queryClient, created)
              void queryClient.invalidateQueries({ queryKey: noteLibraryKey })
              // A new note has nothing to take back: only the source can still refuse.
              return {
                written: [],
                // The new note is built from the specs with their ids, which it keeps.
                ids: new Map(picked.allIds.map((id) => [id, id])),
                title: created.title || promoted.title,
              }
            },
            linkSource: (title) =>
              replaceBlocksWithLink(doc, picked.rootIds, created!.documentId, title),
            takeBack: async () => undefined,
            relink: (ids) => relinkRef.current(ids, created!.documentId),
            report: setMoveError,
          })
          if (settled.status === 'accepted' && created) {
            const openFn =
              latestDeps.current?.openCreatedNote ??
              ((id: string) => useNoteView.getState().open(id))
            openFn(created.documentId)
          }
          return settled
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
