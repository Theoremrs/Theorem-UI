// SOURCING: coss ui Popover (the card, anchored to the link element and left unfocused), ui/dialog (the modal, whose Esc and focus handling Base UI owns), NoteExcerpt (the target's first blocks as the Notes page reads them), OpenNote (the editable note in the modal) and useNote, with the anchor request a followed link makes (commands/anchors) for the heading or block a peeked link names
import { useEffect } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverPopup } from '@/components/coss/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { useNote } from '@/lib/theorem/notes'
import { useAnchors, useAnchorScroll } from '../commands/anchors'
import { NoteExcerpt } from '../note-excerpt'
import { OpenNote } from '../open-note'
import { firstBlocks } from './link-target'
import { NoteLinks } from './note-links'
import { keepCard, releaseCard, usePeek } from './peek-state'

/** The card beside a hovered link: the target's first blocks. Pressing it opens the modal. */
function PeekCard() {
  const card = usePeek((s) => s.card)!
  const { openModal, hideCard } = usePeek.getState()
  const note = useNote(card.documentId)
  const open = () => openModal(card, card.anchor)
  return (
    <Popover open onOpenChange={(next) => !next && hideCard()}>
      <PopoverPopup
        anchor={card.anchor}
        side="bottom"
        align="start"
        initialFocus={false}
        finalFocus={false}
        className="max-h-72 w-96 max-w-[90vw] cursor-pointer"
      >
        <div
          role="button"
          tabIndex={0}
          aria-label={`Open ${note.data?.title ?? 'note'}`}
          onPointerEnter={keepCard}
          onPointerLeave={releaseCard}
          onClick={open}
          onKeyDown={(event) => {
            if (event.key === 'Enter') open()
          }}
          className="max-h-60 w-full overflow-hidden text-start outline-none"
        >
          {note.data ? (
            <NoteExcerpt
              markdown={firstBlocks(note.data.markdown, card.fragment)}
            />
          ) : (
            <Skeleton className="h-16 w-full" />
          )}
        </div>
      </PopoverPopup>
    </Popover>
  )
}

/** The pane id the modal's editor is found by, as a workspace pane's is. */
const MODAL_PANE = 'peek-modal'

/** Scrolls the modal's note to the heading or block the link named, once its document holds it. */
export function useModalAnchor(
  documentId: string,
  fragment: string | undefined,
) {
  useEffect(() => {
    if (fragment) useAnchors.getState().request(documentId, fragment)
    return () => useAnchors.getState().settle(documentId)
  }, [documentId, fragment])
  useAnchorScroll(documentId, MODAL_PANE)
}

/** The editable note in a modal; Esc closes it and focus returns to the link. */
function PeekModal() {
  const modal = usePeek((s) => s.modal)!
  const note = useNote(modal.documentId)
  useModalAnchor(modal.documentId, modal.fragment)
  return (
    <Dialog
      open
      onOpenChange={(next) => !next && usePeek.getState().closeModal()}
    >
      <DialogContent className="h-[80vh] overflow-hidden p-0 sm:max-w-3xl">
        <DialogTitle className="sr-only">
          {note.data?.title ?? 'Note'}
        </DialogTitle>
        <div data-note-pane={MODAL_PANE} className="h-full">
          <NoteLinks>
            <OpenNote documentId={modal.documentId} chrome="header" />
          </NoteLinks>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** The hover card and the modal, mounted once in the workspace. */
export function PeekLayer() {
  const card = usePeek((s) => s.card)
  const modal = usePeek((s) => s.modal)
  return (
    <>
      {card && !modal && <PeekCard key={card.documentId} />}
      {modal && <PeekModal key={modal.documentId} />}
    </>
  )
}
