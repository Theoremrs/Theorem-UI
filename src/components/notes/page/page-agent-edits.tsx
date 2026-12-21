// SOURCING: lib/theorem/notes-index/ai (`useAgentEdits`, `isAgentActor`, `AgentBlockEdit`),
// crm/model `actorName`, ui/text-diff (`TextDiff`), ui/dialog and ui/button, and lib/pages/note-markdown
// (`importNoteBlocks`) + ./page-paste-write (`insertBlockSpecsInSession`).
import { blockView, marksOf } from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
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

/** Reverts a single block's agent edit inside `session` without touching any neighbouring block. */
export function undoAgentEditInSession(
  session: PageSession,
  capabilities: PageCapabilities,
  edit: AgentBlockEdit,
): void {
  if (!session.doc.blocks[edit.blockId]) return
  const current = blockView(session.doc, edit.blockId)
  if (current.trashed) return

  if (edit.before === null || edit.before.trim() === '') {
    session.trashBlock(edit.blockId)
    return
  }

  const specs = importNoteBlocks(edit.before, capabilities)
  if (specs.length === 1 && specs[0]!.kind === current.kind) {
    const [only] = specs
    for (const oldMark of marksOf(session.doc, edit.blockId)) {
      session.setMark(
        edit.blockId,
        oldMark.start,
        oldMark.end,
        oldMark.name,
        null,
        'none',
      )
    }
    if (current.text.length > 0) {
      session.deleteText(edit.blockId, 0, current.text.length)
    }
    if (only!.text.length > 0) {
      session.insertText(edit.blockId, 0, only!.text)
    }
    for (const mark of only!.marks ?? []) {
      const val = markValue(mark)
      if (val === null) continue
      session.setMark(
        edit.blockId,
        mark.start,
        mark.end,
        mark.mark,
        val,
        markExpand(capabilities, only!.kind, mark.mark),
      )
    }
    return
  }

  insertBlockSpecsInSession(session, specs, capabilities, {
    parent: current.parent,
    after: edit.blockId,
    replace: edit.blockId,
  })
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
                    const res = doc.owner.edit('undo agent edit', (session) => {
                      undoAgentEditInSession(session, doc.capabilities, edit)
                    })
                    if (res.status === 'accepted') {
                      setDismissedIds((prev) => new Set([...prev, edit.blockId]))
                    }
                  }
                : undefined
            }
          />
        )}
      </DialogContent>
    </Dialog>
  )

  return { element }
}
