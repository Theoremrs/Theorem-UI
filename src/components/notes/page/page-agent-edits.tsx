// SOURCING: lib/theorem/notes-index/ai (`useAgentEdits`, `isAgentActor`, `AgentBlockEdit`),
// crm/model `actorName`, ui/text-diff (`TextDiff`), ui/dialog and ui/button, and lib/pages/note-markdown
// (`importNoteBlocks`) + ./page-paste-write (`insertBlockSpecsInSession`).
import { blockView, marksOf } from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  PageDocument,
  PageSession,
} from '@theorem/automerge-editorjs'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { RefObject } from 'react'
import { actorName } from '@/components/crm/model'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { TextDiff } from '@/components/ui/text-diff'
import { markExpand } from '@/lib/pages/markdown-blocks'
import { markValue } from '@/lib/pages/write-specs'
import { importNoteBlocks } from '@/lib/pages/note-markdown'
import { isAgentActor, useAgentEdits } from '@/lib/theorem/notes-index/ai'
import type { AgentBlockEdit } from '@/lib/theorem/notes-index/ai'
import type { MarkSpan } from '@/lib/pages/markdown-blocks'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'
import { useBlockDecorations } from './page-decorations'
import { insertBlockSpecsInSession } from './page-paste-write'

/** One agent edit: who made it and what changed, with Undo for that block alone. */
export function AgentEditReview({
  edit,
  onUndo,
  onClose,
}: {
  edit: AgentBlockEdit
  onUndo?: (edit: AgentBlockEdit) => void
  onClose: () => void
}) {
  return (
    <section
      aria-label="Agent edit"
      data-agent-review={edit.blockId}
      className="flex flex-col gap-2 rounded-md border border-separator p-3"
    >
      <p className="text-xs text-ink-muted">
        {isAgentActor(edit.actorId) ? 'Agent' : actorName(edit.actorId)}
      </p>
      <TextDiff before={edit.before ?? ''} after={edit.after} />
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
        {onUndo && (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              onUndo(edit)
              onClose()
            }}
          >
            Undo
          </Button>
        )}
      </div>
    </section>
  )
}

/** What `session`'s block `id` should read for `spec`, as plain values the marks can be compared by. */
function wantedMarks(spec: { marks?: readonly MarkSpan[] }) {
  return (spec.marks ?? []).flatMap((mark) => {
    const value = markValue(mark)
    return value === null
      ? []
      : [{ name: mark.mark, value, start: mark.start, end: mark.end }]
  })
}

const markKey = (mark: { value: unknown; start: number; end: number }) =>
  `${mark.start}:${mark.end}:${JSON.stringify(mark.value)}`

/**
 * Puts block `id` back to `spec`: the characters that differ are replaced and the rest stay, so what
 * someone else wrote around the edit is kept; and each mark the agent's edit added, removed or changed is
 * set as it was, so a link or a reference the edit dropped comes back.
 */
function restoreBlockText(
  session: PageSession,
  capabilities: PageCapabilities,
  id: string,
  spec: { text: string; marks?: readonly MarkSpan[] },
): void {
  const now = blockView(session.doc, id).text
  const target = spec.text
  let head = 0
  while (
    head < now.length &&
    head < target.length &&
    now[head] === target[head]
  )
    head += 1
  let tail = 0
  while (
    tail < now.length - head &&
    tail < target.length - head &&
    now[now.length - 1 - tail] === target[target.length - 1 - tail]
  ) {
    tail += 1
  }
  if (now.length - head - tail > 0)
    session.deleteText(id, head, now.length - head - tail)
  if (target.length - head - tail > 0) {
    session.insertText(id, head, target.slice(head, target.length - tail))
  }
  const kind = blockView(session.doc, id).kind
  const want = wantedMarks(spec)
  const have = marksOf(session.doc, id)
  const names = new Set([
    ...want.map((m) => m.name),
    ...have.map((m) => m.name),
  ])
  for (const name of names) {
    const wanted = want.filter((m) => m.name === name)
    const held = have.filter((m) => m.name === name)
    const same =
      wanted.length === held.length &&
      wanted.map(markKey).sort().join('|') ===
        held.map(markKey).sort().join('|')
    if (same) continue
    if (held.length > 0)
      session.setMark(id, 0, target.length, name, null, 'none')
    for (const mark of wanted) {
      session.setMark(
        id,
        mark.start,
        mark.end,
        name,
        mark.value,
        markExpand(capabilities, kind, name),
      )
    }
  }
}

/**
 * Why an agent's edit cannot be undone on this page now, or undefined when it can. The block must still
 * read as the agent left it: a person who has typed in it since keeps their text.
 */
export function agentUndoBlocker(
  page: PageDocument,
  capabilities: PageCapabilities,
  edit: AgentBlockEdit,
): string | undefined {
  if (!page.blocks[edit.blockId] || blockView(page, edit.blockId).trashed) {
    return 'This block is no longer in the note.'
  }
  const written = importNoteBlocks(edit.after, capabilities)
  if (written.length !== 1) return undefined
  return blockView(page, edit.blockId).text === written[0]!.text
    ? undefined
    : 'This block changed after the agent edited it, so its edit is left in place.'
}

/** Reverts a single block's agent edit inside `session` without touching any neighbouring block. */
export function undoAgentEditInSession(
  session: PageSession,
  capabilities: PageCapabilities,
  edit: AgentBlockEdit,
): void {
  if (edit.before === null) {
    // The agent added this block: undoing it removes it.
    session.trashBlock(edit.blockId)
    return
  }
  const current = blockView(session.doc, edit.blockId)
  const specs = importNoteBlocks(edit.before, capabilities)
  if (specs.length === 0) {
    restoreBlockText(session, capabilities, edit.blockId, { text: '' })
  } else if (specs.length === 1 && specs[0]!.kind === current.kind) {
    restoreBlockText(session, capabilities, edit.blockId, specs[0]!)
  } else {
    insertBlockSpecsInSession(session, specs, capabilities, {
      parent: current.parent,
      after: edit.blockId,
      replace: edit.blockId,
    })
  }
}

export function usePageAgentEdits({
  documentId,
  editable,
  holderRef,
  documentRef,
  editsOverride,
}: {
  documentId: string
  editable: boolean
  holderRef: RefObject<HTMLDivElement | null>
  documentRef: RefObject<NotePageDocument | null>
  /** No longer read: badges redraw when the editor draws a block, not when a revision is read at render. */
  revision?: string | undefined
  editsOverride?: readonly AgentBlockEdit[]
}) {
  const fetched = useAgentEdits(documentId)
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [reviewing, setReviewing] = useState<AgentBlockEdit>()
  const [undoError, setUndoError] = useState<string>()

  const activeEdits = useMemo(() => {
    const raw = editsOverride ?? fetched.data?.edits ?? []
    return raw.filter((e) => !dismissedIds.has(e.blockId))
  }, [dismissedIds, editsOverride, fetched.data?.edits])

  const byBlock = useMemo(
    () => new Map(activeEdits.map((e) => [e.blockId, e] as const)),
    [activeEdits],
  )

  const drawBadges = useCallback(() => {
    const holder = holderRef.current
    if (!holder) return

    for (const stale of Array.from(
      holder.querySelectorAll<HTMLElement>('button.note-agent-badge'),
    )) {
      const bid = stale.dataset.agentBlock
      if (!bid || !byBlock.has(bid)) {
        stale.closest('.ce-block')?.classList.remove('note-agent-edited')
        stale.remove()
      }
    }

    for (const [blockId] of byBlock) {
      const blockEl = holder.querySelector<HTMLElement>(
        `.ce-block[data-id="${CSS.escape(blockId)}"]`,
      )
      if (!blockEl) continue
      blockEl.classList.add('note-agent-edited')
      const contentEl =
        blockEl.querySelector<HTMLElement>('.ce-block__content') ?? blockEl
      let badge = contentEl.querySelector<HTMLButtonElement>(
        `button.note-agent-badge[data-agent-block="${CSS.escape(blockId)}"]`,
      )
      if (!badge) {
        badge = document.createElement('button')
        badge.type = 'button'
        badge.dataset.pageAside = ''
        badge.className = 'note-agent-badge'
        badge.dataset.agentBlock = blockId
        badge.textContent = 'Agent edit'
        badge.setAttribute('aria-label', 'Review agent edit')
        contentEl.append(badge)
      }
    }
  }, [byBlock, holderRef])
  useBlockDecorations(holderRef, drawBadges)

  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return
    const onClick = (event: MouseEvent) => {
      const badge = (event.target as Element | null)?.closest<HTMLElement>(
        'button.note-agent-badge[data-agent-block]',
      )
      const blockId = badge?.dataset.agentBlock
      if (!blockId) return
      const edit = byBlock.get(blockId)
      if (!edit) return
      event.preventDefault()
      event.stopPropagation()
      setReviewing(edit)
    }
    holder.addEventListener('click', onClick)
    return () => holder.removeEventListener('click', onClick)
  }, [byBlock, holderRef])

  const element = (
    <Dialog
      open={reviewing !== undefined}
      onOpenChange={(open) => {
        if (!open) setReviewing(undefined)
      }}
    >
      <DialogContent className="gap-3 p-3 sm:max-w-xl">
        <DialogTitle className="sr-only">Agent edit</DialogTitle>
        {reviewing && (
          <AgentEditReview
            edit={reviewing}
            onClose={() => setReviewing(undefined)}
            onUndo={
              editable
                ? (edit) => {
                    const doc = documentRef.current
                    if (!doc) return
                    setUndoError(undefined)
                    const blocked = agentUndoBlocker(
                      doc.session.doc,
                      doc.capabilities,
                      edit,
                    )
                    if (blocked !== undefined) {
                      setUndoError(blocked)
                      return
                    }
                    const res = doc.owner.edit('undo agent edit', (session) => {
                      undoAgentEditInSession(session, doc.capabilities, edit)
                    })
                    if (res.status === 'refused') setUndoError(res.message)
                    else
                      setDismissedIds(
                        (prev) => new Set([...prev, edit.blockId]),
                      )
                  }
                : undefined
            }
          />
        )}
      </DialogContent>
    </Dialog>
  )

  return {
    element: (
      <>
        {element}
        {undoError !== undefined && (
          <p role="alert" className="text-xs text-error-ink">
            {undoError}
          </p>
        )}
      </>
    ),
  }
}
