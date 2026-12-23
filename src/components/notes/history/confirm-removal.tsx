// SOURCING: coss ui alert-dialog (the confirmation), ui/button, the Trash mutations in lib/theorem/notes-index/history. Owner decision D15: permanent deletion is never automatic, so each action here names what goes and waits for a person.
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from '@/components/coss/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  describeError,
  errorReference,
  isStorageLimit,
} from '@/lib/theorem/client'
import {
  useDeleteForever,
  useEmptyTrash,
} from '@/lib/theorem/notes-index/history'

/** Why the request was refused, when nothing is left to try it on. */
function spentError(error: unknown) {
  const message = isStorageLimit(error)
    ? 'Theorem reported that it has reached its storage limit, but the Trash was emptied.'
    : 'The request failed, but the Trash was emptied.'
  const reference = errorReference(error)
  return reference ? `${message} Reference: ${reference}` : message
}

function Confirm({
  open,
  onOpenChange,
  title,
  children,
  action,
  spent = false,
  pending,
  error,
  partial,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: ReactNode
  action: string
  /** Nothing is left for the action to remove, so only closing is offered. */
  spent?: boolean
  pending: boolean
  error: unknown
  /** What a removal refused for want of room may have done all the same. */
  partial: string
  onConfirm: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {/* Polite, so the change to "nothing is left" is read out. */}
          <AlertDialogDescription aria-live="polite">
            {children}
          </AlertDialogDescription>
          {Boolean(error) && (
            <p role="alert" className="text-xs text-error-ink">
              {spent
                ? spentError(error)
                : `${isStorageLimit(error) ? `${partial} ` : ''}${describeError(error, 'document')}`}
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose
            render={
              <Button variant="ghost">{spent ? 'Close' : 'Cancel'}</Button>
            }
          />
          {!spent && (
            <Button
              variant="destructive"
              disabled={pending}
              onClick={onConfirm}
            >
              {action}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  )
}

/** Delete forever for one note in the Trash; the dialog names it and says it cannot be undone. */
export function DeleteForeverDialog({
  documentId,
  title,
  open,
  onOpenChange,
  onDeleted,
}: {
  documentId: string
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted?: () => void
}) {
  const remove = useDeleteForever()
  return (
    <Confirm
      open={open}
      onOpenChange={onOpenChange}
      title="Delete forever?"
      action="Delete forever"
      pending={remove.isPending}
      error={remove.error}
      partial="The note may already be gone."
      onConfirm={() =>
        remove.mutate(documentId, {
          onSuccess: () => {
            onOpenChange(false)
            onDeleted?.()
          },
        })
      }
    >
      {`"${title}" will be removed for good, with its history. Links to it will no longer resolve. This cannot be undone.`}
    </Confirm>
  )
}

/**
 * Empty Trash: every note in it, named by count. Mount it in the Trash view and
 * leave it mounted: a refused request can have removed every note, and the
 * dialog that answers it has to outlast them. `count` is undefined while the
 * whole Trash is not listed, which is not the same as an empty one.
 */
export function EmptyTrashButton({ count }: { count: number | undefined }) {
  const empty = useEmptyTrash()
  const [open, setOpen] = useState(false)
  const offered = count !== undefined && count > 0
  if (!offered && !open) return null
  const emptied = count === 0 && !empty.isPending
  return (
    <>
      {offered && (
        <div className="mt-2 px-1">
          <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>
            <Trash2 aria-hidden="true" />
            Empty Trash
          </Button>
        </div>
      )}
      <Confirm
        open={open}
        onOpenChange={setOpen}
        title="Empty Trash?"
        action="Empty Trash"
        spent={emptied}
        pending={empty.isPending}
        error={empty.error}
        partial="Some notes may already be gone."
        onConfirm={() =>
          empty.mutate(undefined, { onSuccess: () => setOpen(false) })
        }
      >
        {emptied
          ? 'Nothing is left in the Trash.'
          : empty.error || count === undefined
            ? 'Notes still in the Trash will be removed for good, with their history. This cannot be undone.'
            : `${count} ${count === 1 ? 'note' : 'notes'} in the Trash will be removed for good, with their history. This cannot be undone.`}
      </Confirm>
    </>
  )
}

/** Delete forever as a button that owns its dialog (the Trash row and the open note's bar). */
export function DeleteForeverButton({
  documentId,
  title,
  onDeleted,
}: {
  documentId: string
  title: string
  onDeleted?: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>
        <Trash2 aria-hidden="true" />
        Delete forever
      </Button>
      <DeleteForeverDialog
        documentId={documentId}
        title={title}
        open={open}
        onOpenChange={setOpen}
        onDeleted={onDeleted}
      />
    </>
  )
}
